/**
 * artifacts/api-server/wbp/ari-sync.mjs
 *
 * Milestone 3: ARI Mapping, 7 Restrictions & Synchronizer (Channex.io v1 + WebBookingPro).
 *
 * Features:
 * - Room & Rate Mapping + ARI Payload Builder (Channex /availability & /restrictions + WBP ARIUpdate)
 *   - 19 physical flats mapped to 1 commercial room type ("Flat").
 *   - 2 commercial rate plans: "sem_cafe" (base room rate) and "com_cafe" (base + R$ 25/guest/night).
 *   - Shared inventory pool math: units = max(0, min(planCeiling ?? 19, canonicalFreeFlats)).
 *   - Occupancy-Based Pricing (OBP): occupancies 1, 2 (primary), and 3.
 *   - Contiguous multi-day block compression for full 500-day push (~85% payload reduction).
 *   - Zero null fields on Channex /restrictions payloads.
 *   - Rate limit compliance: max 10 req/min on /availability and max 10 req/min on /restrictions.
 *   - Task ID logging in db.channexTaskLogs for Channex PMS Certification.
 *
 * Mirrors byte-for-byte in scripts/wbp/ari-sync.mjs.
 */

import crypto from "node:crypto";
import { WBPClient, ChannexClient } from "./client.mjs";
import { getIntegrationMode, getChannexConfig, getActiveProvider, isWbpEnabled, isTestEnv, WBP_MODES } from "./config.mjs";
import {
  calculateCanonicalAvailability,
  calculateCanonicalAvailabilityByCategory,
  getBrasiliaDateTime,
  CORPFLATS_19_FLATS
} from "./availability.mjs";
import {
  WbpPricingManager,
  calculateRatePlanPrices,
  calculateSebraeRate,
  calculateHistoricalSeasonality,
  resolveChannelEffectiveMarkupPct,
  calculateChannelAdjustedFees,
  round2,
  DEFAULT_SEBRAE_CONFIG
} from "./pricing.mjs";

export const ALL_SIX_RATE_PLAN_KEYS = [
  "queen_sem_cafe",
  "queen_com_cafe",
  "queen_airbnb_com_cafe",
  "twin_sem_cafe",
  "twin_com_cafe",
  "twin_airbnb_com_cafe"
];

export const DEFAULT_WBP_MAPPING = {
  room: {
    pms_category_id: "flat",
    wbp_room_id: "flat",
    channex_room_type_id: "888b5a90-09cd-40e9-81fb-087127663233",
    name: "Flat",
    maxOccupancy: 3,
    baseOccupancy: 2,
    flats: CORPFLATS_19_FLATS.map((f) => f.id)
  },
  ratePlans: [
    {
      pms_plan_id: "sem_cafe",
      wbp_rate_id: "sem_cafe",
      channex_rate_plan_id: "4269b8b7-d443-4522-a8ed-0c9f0153ae51",
      name: "Sem café",
      breakfastIncluded: false,
      ceiling: null
    },
    {
      pms_plan_id: "com_cafe",
      wbp_rate_id: "com_cafe",
      channex_rate_plan_id: "2c43ec3b-0cdc-45ed-8dde-210af7d6aa26",
      name: "Com café",
      breakfastIncluded: true,
      ceiling: null
    }
  ]
};

export const DEFAULT_RESTRICTIONS = {
  min_los_weekday: 1, // Sun-Thu nights
  min_los_weekend: 1, // Fri-Sat nights (V2.0: min 1 night)
  max_los: 90,        // V2.0: max 90 nights
  close: false,
  closearr: false,
  closedep: false,
  min_advanced_offset: 0,
  max_advanced_offset: 0
};

/**
 * Adds N days to a YYYY-MM-DD date string using UTC noon to prevent timezone shifts.
 * @param {string} dateStr - YYYY-MM-DD
 * @param {number} [n=1]
 * @returns {string} - YYYY-MM-DD
 */
export function addDays(dateStr, n = 1) {
  const d = new Date(dateStr + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().substring(0, 10);
}

/**
 * Checks if date2 is exactly the day after date1.
 * @param {string} date1 - YYYY-MM-DD
 * @param {string} date2 - YYYY-MM-DD
 * @returns {boolean}
 */
export function isNextDay(date1, date2) {
  return addDays(date1, 1) === date2;
}

/**
 * Returns a list of all stay dates between startDate and endDate (inclusive).
 * @param {string} startDate - YYYY-MM-DD
 * @param {string} endDate - YYYY-MM-DD
 * @returns {string[]}
 */
export function getNightsList(startDate, endDate) {
  const list = [];
  let curr = startDate;
  while (curr <= endDate) {
    list.push(curr);
    curr = addDays(curr, 1);
  }
  return list;
}

/**
 * Calculates full push date horizon: today through Dec 31 of next calendar year.
 * @param {Date|string} [refDate=new Date()]
 * @returns {{ startDate: string, endDate: string }}
 */
export function calculateFullPushHorizon(refDate = new Date()) {
  const ref = typeof refDate === "string"
    ? new Date(refDate.substring(0, 10) + "T12:00:00Z")
    : new Date(refDate);

  const startStr = ref.toISOString().substring(0, 10);
  const nextYear = ref.getUTCFullYear() + 1;
  const endStr = `${nextYear}-12-31`;

  return {
    startDate: startStr,
    endDate: endStr
  };
}

/**
 * Calculates Channex 500-day full sync horizon.
 * @param {Date|string} [refDate=new Date()]
 * @param {number} [days=500]
 * @returns {{ startDate: string, endDate: string, days: number }}
 */
export function calculateChannex500DayHorizon(refDate = new Date(), days = 500) {
  const ref = typeof refDate === "string"
    ? new Date(refDate.substring(0, 10) + "T12:00:00Z")
    : new Date(refDate);
  const startDate = ref.toISOString().substring(0, 10);
  const endDate = addDays(startDate, Math.max(1, Number(days) || 500) - 1);
  return { startDate, endDate, days: Math.max(1, Number(days) || 500) };
}

/**
 * Retrieves or initializes WBP/Channex mapping configuration in database state.
 * @param {object} db
 * @returns {object}
 */
export function getWbpMapping(db) {
  if (!db) return DEFAULT_WBP_MAPPING;
  if (!db.wbpMapping) {
    db.wbpMapping = JSON.parse(JSON.stringify(DEFAULT_WBP_MAPPING));
  }
  return db.wbpMapping;
}

/**
 * Resolves Channex UUIDs for property, room_type(s), and rate_plan(s) from config + mapping.
 * Strictly blocks Staging UUID fallbacks when environment === "production" (P0-3).
 * Supports both 2 Room Types + 6 Rate Plans (V2.0) and legacy 1 Room Type + 2 Rate Plans.
 *
 * @param {object} db
 * @returns {object}
 */
export function resolveChannexEntityIds(db) {
  const cfg = getChannexConfig(db);
  const isProd = cfg.environment === "production";
  const mapping = getWbpMapping(db);
  const semCafePlan = (mapping.ratePlans || []).find((rp) => rp.pms_plan_id === "sem_cafe");
  const comCafePlan = (mapping.ratePlans || []).find((rp) => rp.pms_plan_id === "com_cafe");

  const propertyId = cfg.propertyId || (isProd ? "" : "0f29f1e1-b970-456c-9950-6f11f7a535b8");

  const hasTwoRoomTypes = Boolean(
    cfg.roomTypes &&
    (cfg.roomTypes.flat_queen?.roomTypeId || cfg.roomTypes.flat_twin?.roomTypeId)
  );

  if (hasTwoRoomTypes) {
    const qRt = cfg.roomTypes.flat_queen?.roomTypeId || "";
    const tRt = cfg.roomTypes.flat_twin?.roomTypeId || "";
    const rps = cfg.ratePlans || {};
    const qSem = rps.queen_sem_cafe || cfg.roomTypes.flat_queen?.ratePlans?.sem_cafe || "";
    const qCom = rps.queen_com_cafe || cfg.roomTypes.flat_queen?.ratePlans?.com_cafe || "";
    const qAirCom = rps.queen_airbnb_com_cafe || cfg.roomTypes.flat_queen?.ratePlans?.airbnb_com_cafe || "";
    const tSem = rps.twin_sem_cafe || cfg.roomTypes.flat_twin?.ratePlans?.sem_cafe || "";
    const tCom = rps.twin_com_cafe || cfg.roomTypes.flat_twin?.ratePlans?.com_cafe || "";
    const tAirCom = rps.twin_airbnb_com_cafe || cfg.roomTypes.flat_twin?.ratePlans?.airbnb_com_cafe || "";

    if (isProd && (!propertyId || !qRt || !tRt || !qSem || !qCom || !tSem || !tCom)) {
      throw new Error(
        `[Channex Production] IDs de produção (2 Room Types) incompletos (propertyId=${!!propertyId}, flat_queen=${!!qRt}, flat_twin=${!!tRt}, queen_sem=${!!qSem}, queen_com=${!!qCom}, twin_sem=${!!tSem}, twin_com=${!!tCom}). Configure CHANNEX_* ou execute Auto-Setup em produção.`
      );
    }

    return {
      propertyId,
      mode: "two_room_types",
      isTwoRoomTypes: true,
      roomTypeId: qRt,
      roomTypes: {
        flat_queen: {
          roomTypeId: qRt,
          ratePlanIds: {
            sem_cafe: qSem,
            com_cafe: qCom,
            airbnb_com_cafe: qAirCom
          }
        },
        flat_twin: {
          roomTypeId: tRt,
          ratePlanIds: {
            sem_cafe: tSem,
            com_cafe: tCom,
            airbnb_com_cafe: tAirCom
          }
        }
      },
      ratePlanIds: {
        sem_cafe: qSem,
        com_cafe: qCom,
        queen_sem_cafe: qSem,
        queen_com_cafe: qCom,
        queen_airbnb_com_cafe: qAirCom,
        twin_sem_cafe: tSem,
        twin_com_cafe: tCom,
        twin_airbnb_com_cafe: tAirCom
      }
    };
  }

  const roomTypeId =
    cfg.roomTypeId ||
    mapping.room?.channex_room_type_id ||
    (isProd ? "" : "888b5a90-09cd-40e9-81fb-087127663233");
  const semCafeId =
    cfg.ratePlanSemCafeId ||
    semCafePlan?.channex_rate_plan_id ||
    (isProd ? "" : "4269b8b7-d443-4522-a8ed-0c9f0153ae51");
  const comCafeId =
    cfg.ratePlanComCafeId ||
    comCafePlan?.channex_rate_plan_id ||
    (isProd ? "" : "2c43ec3b-0cdc-45ed-8dde-210af7d6aa26");

  if (isProd && (!propertyId || !roomTypeId || !semCafeId || !comCafeId)) {
    throw new Error(
      `[Channex Production] IDs de produção incompletos (propertyId=${!!propertyId}, roomTypeId=${!!roomTypeId}, semCafe=${!!semCafeId}, comCafe=${!!comCafeId}). Configure CHANNEX_* ou execute Auto-Setup em produção.`
    );
  }

  return {
    propertyId,
    mode: "single_room_type",
    isTwoRoomTypes: false,
    roomTypeId,
    roomTypes: null,
    ratePlanIds: {
      sem_cafe: semCafeId,
      com_cafe: comCafeId
    }
  };
}

/**
 * Retrieves or initializes WBP 7 Restrictions configuration in database state.
 * Keeps legacy calculateDailyRate completely untouched.
 * @param {object} db
 * @returns {object}
 */
export function getWbpRestrictionsState(db) {
  if (!db) {
    return {
      defaults: { ...DEFAULT_RESTRICTIONS },
      planDefaults: { sem_cafe: {}, com_cafe: {} },
      overrides: {}
    };
  }
  if (!db.wbpRestrictions) {
    db.wbpRestrictions = {
      defaults: { ...DEFAULT_RESTRICTIONS },
      planDefaults: {
        sem_cafe: {},
        com_cafe: {}
      },
      overrides: {}
    };
  }
  return db.wbpRestrictions;
}

/**
 * Resolves effective 7 restrictions for a given date and rate plan.
 * Resolution hierarchy:
 * Specific Override (date_plan) -> Date Override -> Plan Defaults -> Global Defaults -> Legacy minNights fallback.
 *
 * @param {object} db
 * @param {string} dateStr - YYYY-MM-DD
 * @param {string} [planId="sem_cafe"]
 */
export function resolveRestrictions(db, dateStr, planId = "sem_cafe") {
  const state = getWbpRestrictionsState(db);
  const defaults = { ...DEFAULT_RESTRICTIONS, ...(state.defaults || {}) };

  // Weekend stays: Friday night (5) and Saturday night (6) in UTC noon
  const d = new Date(dateStr + "T12:00:00Z");
  const dayOfWeek = d.getUTCDay();
  const isWeekend = dayOfWeek === 5 || dayOfWeek === 6;

  let defaultMinLos = isWeekend ? defaults.min_los_weekend : defaults.min_los_weekday;
  if (!isWeekend && db?.tariffSettings?.minNights && Number(db.tariffSettings.minNights) > 1 && !state.defaults?.min_los_weekday) {
    defaultMinLos = Number(db.tariffSettings.minNights);
  }

  const resolved = {
    min_los: defaultMinLos,
    min_stay_arrival: null,
    min_stay_through: null,
    max_los: defaults.max_los,
    close: Boolean(defaults.close),
    closearr: Boolean(defaults.closearr),
    closedep: Boolean(defaults.closedep),
    min_advanced_offset: defaults.min_advanced_offset,
    max_advanced_offset: defaults.max_advanced_offset
  };

  const basePlanId = String(planId || "sem_cafe").includes("com_cafe") ? "com_cafe" : "sem_cafe";
  let hasExplicitMinStayThrough = false;
  const checkExplicitThrough = (obj) => {
    if (obj && typeof obj === "object" && (obj.min_stay_through != null || obj.minStayThrough != null)) {
      hasExplicitMinStayThrough = true;
    }
  };

  if (state.planDefaults?.[basePlanId]) {
    Object.assign(resolved, state.planDefaults[basePlanId]);
    checkExplicitThrough(state.planDefaults[basePlanId]);
  }
  if (planId !== basePlanId && state.planDefaults?.[planId]) {
    Object.assign(resolved, state.planDefaults[planId]);
    checkExplicitThrough(state.planDefaults[planId]);
  }

  if (state.overrides?.[dateStr]) {
    Object.assign(resolved, state.overrides[dateStr]);
    checkExplicitThrough(state.overrides[dateStr]);
  }

  const baseSpecificKey = `${dateStr}_${basePlanId}`;
  if (state.overrides?.[baseSpecificKey]) {
    Object.assign(resolved, state.overrides[baseSpecificKey]);
    checkExplicitThrough(state.overrides[baseSpecificKey]);
  }

  const specificKey = `${dateStr}_${planId}`;
  if (planId !== basePlanId && state.overrides?.[specificKey]) {
    Object.assign(resolved, state.overrides[specificKey]);
    checkExplicitThrough(state.overrides[specificKey]);
  }

  resolved.min_los = Math.max(1, Number(resolved.min_los) || 1);
  resolved.min_stay_arrival = Math.max(
    1,
    Number(resolved.min_stay_arrival ?? resolved.minStayArrival ?? resolved.min_los) || resolved.min_los
  );
  resolved.min_stay_through = Math.max(
    1,
    Number(resolved.min_stay_through ?? resolved.minStayThrough ?? resolved.min_los) || resolved.min_los
  );
  resolved.max_los = Math.max(0, Number(resolved.max_los ?? resolved.maxStay ?? 0) || 0);
  resolved.close = Boolean(resolved.close ?? resolved.stopSell);
  resolved.closearr = Boolean(resolved.closearr ?? resolved.closedToArrival);
  resolved.closedep = Boolean(resolved.closedep ?? resolved.closedToDeparture);
  resolved.min_advanced_offset = Math.max(0, Number(resolved.min_advanced_offset) || 0);
  resolved.max_advanced_offset = Math.max(0, Number(resolved.max_advanced_offset) || 0);
  resolved._hasExplicitMinStayThrough = hasExplicitMinStayThrough;

  return resolved;
}

/**
 * Evaluates Stop-Sell restrictions across all stay nights [checkinDate, checkoutDate)
 * for both commercial plans ("sem_cafe" and "com_cafe").
 * Shared canonical source of truth for Site Direto, WhatsApp AI (Sofia), Bot Actions, and Channex.
 *
 * @param {object} db
 * @param {string} checkinDate - YYYY-MM-DD
 * @param {string} checkoutDate - YYYY-MM-DD
 * @returns {{
 *   nights: string[],
 *   semCafeClosed: boolean,
 *   comCafeClosed: boolean,
 *   allPlansClosed: boolean,
 *   semCafeAvailable: boolean,
 *   comCafeAvailable: boolean,
 *   semCafeBlockedDates: string[],
 *   comCafeBlockedDates: string[],
 *   roomOnlyClosed: boolean,
 *   withBreakfastClosed: boolean,
 *   roomOnlyAvailable: boolean,
 *   withBreakfastAvailable: boolean,
 *   isPlanClosed: (ratePlan: string) => boolean
 * }}
 */
export function evaluateStayPlanStopSell(db, checkinDate, checkoutDate) {
  const inStr = String(checkinDate || "").trim().slice(0, 10);
  const outStr = String(checkoutDate || "").trim().slice(0, 10);
  const nights = [];

  if (/^\d{4}-\d{2}-\d{2}$/.test(inStr) && /^\d{4}-\d{2}-\d{2}$/.test(outStr)) {
    const start = new Date(`${inStr}T12:00:00Z`);
    const end = new Date(`${outStr}T12:00:00Z`);
    if (!isNaN(start.getTime()) && !isNaN(end.getTime()) && start < end) {
      const cur = new Date(start);
      while (cur < end && nights.length < 366) {
        nights.push(cur.toISOString().slice(0, 10));
        cur.setUTCDate(cur.getUTCDate() + 1);
      }
    } else {
      nights.push(inStr);
    }
  } else if (/^\d{4}-\d{2}-\d{2}$/.test(inStr)) {
    nights.push(inStr);
  }

  const semCafeBlockedDates = [];
  const comCafeBlockedDates = [];

  for (const night of nights) {
    const semR = resolveRestrictions(db, night, "sem_cafe");
    const comR = resolveRestrictions(db, night, "com_cafe");
    if (Boolean(semR.close)) semCafeBlockedDates.push(night);
    if (Boolean(comR.close)) comCafeBlockedDates.push(night);
  }

  const semCafeClosed = semCafeBlockedDates.length > 0;
  const comCafeClosed = comCafeBlockedDates.length > 0;
  const allPlansClosed = semCafeClosed && comCafeClosed;

  return {
    nights,
    semCafeClosed,
    comCafeClosed,
    allPlansClosed,
    semCafeAvailable: !semCafeClosed,
    comCafeAvailable: !comCafeClosed,
    semCafeBlockedDates,
    comCafeBlockedDates,
    roomOnlyClosed: semCafeClosed,
    withBreakfastClosed: comCafeClosed,
    roomOnlyAvailable: !semCafeClosed,
    withBreakfastAvailable: !comCafeClosed,
    isPlanClosed(ratePlan) {
      const p = String(ratePlan || "").toLowerCase().trim();
      const isCom = p === "with_breakfast" || p === "com_cafe" || p === "breakfast";
      return isCom ? comCafeClosed : semCafeClosed;
    }
  };
}

/**
 * Summarizes contiguous active Stop-Sell date ranges from db.wbpRestrictions
 * for visual display and 1-click unblock in /tarifas.
 *
 * @param {object} db
 * @param {{ fromDate?: string|null, toDate?: string|null }} [options]
 * @returns {Array<{
 *   id: string,
 *   startDate: string,
 *   endDate: string,
 *   daysCount: number,
 *   scope: "all"|"com_cafe"|"sem_cafe",
 *   planId: "all"|"com_cafe"|"sem_cafe",
 *   label: string,
 *   dates: string[]
 * }>}
 */
export function summarizeActiveStopSellRanges(db, options = {}) {
  const state = getWbpRestrictionsState(db);
  const overrides = state?.overrides || {};
  const fromDate = options.fromDate ? String(options.fromDate).slice(0, 10) : null;
  const toDate = options.toDate ? String(options.toDate).slice(0, 10) : null;

  const candidateDates = new Set();
  for (const rawKey of Object.keys(overrides)) {
    const m = String(rawKey).match(/^(\d{4}-\d{2}-\d{2})(?:$|_)/);
    if (!m) continue;
    const dStr = m[1];
    if (fromDate && dStr < fromDate) continue;
    if (toDate && dStr > toDate) continue;
    candidateDates.add(dStr);
  }

  const sortedDates = Array.from(candidateDates).sort();
  const dailyStates = [];

  for (const dStr of sortedDates) {
    const semClosed = Boolean(resolveRestrictions(db, dStr, "sem_cafe").close);
    const comClosed = Boolean(resolveRestrictions(db, dStr, "com_cafe").close);
    if (!semClosed && !comClosed) continue;
    const scope = semClosed && comClosed ? "all" : comClosed ? "com_cafe" : "sem_cafe";
    dailyStates.push({ date: dStr, scope });
  }

  if (dailyStates.length === 0) return [];

  const labelForScope = (scope) =>
    scope === "all"
      ? "Ambos os Planos (Sem + Com Café)"
      : scope === "com_cafe"
        ? "Apenas Com Café"
        : "Apenas Sem Café";

  const ranges = [];
  let current = {
    startDate: dailyStates[0].date,
    endDate: dailyStates[0].date,
    scope: dailyStates[0].scope,
    dates: [dailyStates[0].date]
  };

  for (let i = 1; i < dailyStates.length; i++) {
    const next = dailyStates[i];
    if (next.scope === current.scope && isNextDay(current.endDate, next.date)) {
      current.endDate = next.date;
      current.dates.push(next.date);
    } else {
      ranges.push({
        id: `${current.scope}_${current.startDate}_${current.endDate}`,
        startDate: current.startDate,
        endDate: current.endDate,
        daysCount: current.dates.length,
        scope: current.scope,
        planId: current.scope,
        label: labelForScope(current.scope),
        dates: current.dates
      });
      current = {
        startDate: next.date,
        endDate: next.date,
        scope: next.scope,
        dates: [next.date]
      };
    }
  }

  ranges.push({
    id: `${current.scope}_${current.startDate}_${current.endDate}`,
    startDate: current.startDate,
    endDate: current.endDate,
    daysCount: current.dates.length,
    scope: current.scope,
    planId: current.scope,
    label: labelForScope(current.scope),
    dates: current.dates
  });

  return ranges;
}

/**
 * Builds Channex POST /api/v1/availability `values` array with contiguous date-range compression.
 * Supports either a single [startDate..endDate] span or multiple disjoint `options.availabilityRanges`.
 * Never includes null fields.
 *
 * @param {string} startDate - YYYY-MM-DD
 * @param {string} endDate - YYYY-MM-DD
 * @param {object} db
 * @param {object} [options]
 * @returns {Array<{ property_id: string, room_type_id: string, date_from?: string, date_to?: string, date?: string, availability: number }>}
 */
export function buildChannexAvailabilityValues(startDate, endDate, db, options = {}) {
  const cfg = getChannexConfig(db);
  const isProd = cfg.environment === "production";
  const ids = resolveChannexEntityIds(db);
  const propertyId = options.propertyId || ids.propertyId;
  const contiguous = options.contiguous !== false;
  const useTwoRoomTypes = ids.isTwoRoomTypes && !options.roomTypeId && !options.forceSingleRoomType;

  const ranges =
    Array.isArray(options.availabilityRanges) && options.availabilityRanges.length > 0
      ? options.availabilityRanges
      : startDate && endDate
        ? [{ startDate, endDate }]
        : [];

  const uniqueNightsSet = new Set();
  for (const r of ranges) {
    if (!r?.startDate || !r?.endDate) continue;
    const s = r.startDate <= r.endDate ? r.startDate : r.endDate;
    const e = r.startDate <= r.endDate ? r.endDate : r.startDate;
    for (const n of getNightsList(s, e)) {
      uniqueNightsSet.add(n);
    }
  }
  const nights = Array.from(uniqueNightsSet).sort();
  if (nights.length === 0) return [];

  const restrState = getWbpRestrictionsState(db);
  const overrides = restrState?.overrides || {};
  const defaultStopSell = Boolean(restrState?.defaults?.stopSell || restrState?.defaults?.close);
  const strictBoolClose = isProd || useTwoRoomTypes || options.enforceCloseoutZeroAvailability === true;

  const isNightGloballyClosed = (night) => {
    const ovAll = overrides[night];
    let allFlag;
    if (ovAll && typeof ovAll === "object") {
      if (ovAll.stopSell !== undefined) {
        allFlag = Boolean(ovAll.stopSell);
      } else if (ovAll.close !== undefined) {
        if (ovAll.close === 1 || ovAll.close === "1") allFlag = true;
        else if ((strictBoolClose || ovAll.planId === "all") && ovAll.close === true) allFlag = true;
        else if (ovAll.close === 0 || ovAll.close === "0" || ovAll.close === false) allFlag = false;
      }
    }
    const ovSem = overrides[`${night}_sem_cafe`];
    const ovCom = overrides[`${night}_com_cafe`];
    const semHasFlag = ovSem && (ovSem.stopSell !== undefined || ovSem.close !== undefined);
    const comHasFlag = ovCom && (ovCom.stopSell !== undefined || ovCom.close !== undefined);
    const fallbackFlag = allFlag !== undefined ? allFlag : defaultStopSell;
    const semClosed = semHasFlag
      ? Boolean(ovSem.stopSell ?? (Number(ovSem.close) === 1 || ovSem.close === true))
      : fallbackFlag;
    const comClosed = comHasFlag
      ? Boolean(ovCom.stopSell ?? (Number(ovCom.close) === 1 || ovCom.close === true))
      : fallbackFlag;
    return semClosed && comClosed;
  };

  const compressRoomDaily = (dailyList) => {
    if (dailyList.length === 0) return [];
    if (!contiguous) {
      return dailyList.map((item) => ({
        property_id: item.property_id,
        room_type_id: item.room_type_id,
        date: item.date,
        availability: item.availability
      }));
    }
    const compressed = [];
    let current = {
      property_id: dailyList[0].property_id,
      room_type_id: dailyList[0].room_type_id,
      date_from: dailyList[0].date,
      date_to: dailyList[0].date,
      availability: dailyList[0].availability
    };
    for (let i = 1; i < dailyList.length; i++) {
      const next = dailyList[i];
      if (
        isNextDay(current.date_to, next.date) &&
        current.availability === next.availability &&
        current.room_type_id === next.room_type_id
      ) {
        current.date_to = next.date;
      } else {
        compressed.push({ ...current });
        current = {
          property_id: next.property_id,
          room_type_id: next.room_type_id,
          date_from: next.date,
          date_to: next.date,
          availability: next.availability
        };
      }
    }
    compressed.push({ ...current });
    return compressed;
  };

  if (useTwoRoomTypes) {
    const categories =
      Array.isArray(options.categories) && options.categories.length > 0
        ? options.categories
        : ["flat_queen", "flat_twin"];
    const queenRtId = ids.roomTypes?.flat_queen?.roomTypeId || "";
    const twinRtId = ids.roomTypes?.flat_twin?.roomTypeId || "";
    const queenDaily = [];
    const twinDaily = [];

    for (const night of nights) {
      const closed = isNightGloballyClosed(night);
      const cat = calculateCanonicalAvailabilityByCategory(db, night, {
        nowBrasilia: options.nowBrasilia,
        twinCutoffHour: options.twinCutoffHour,
        cutoffPhase: options.cutoffPhase
      });

      if (categories.includes("flat_queen") && queenRtId) {
        queenDaily.push({
          property_id: propertyId,
          room_type_id: queenRtId,
          date: night,
          availability: closed ? 0 : Math.max(0, Math.min(19, Math.floor(Number(cat.queen) || 0)))
        });
      }
      if (categories.includes("flat_twin") && twinRtId) {
        twinDaily.push({
          property_id: propertyId,
          room_type_id: twinRtId,
          date: night,
          availability: closed ? 0 : Math.max(0, Math.min(19, Math.floor(Number(cat.twin) || 0)))
        });
      }
    }

    return [...compressRoomDaily(queenDaily), ...compressRoomDaily(twinDaily)];
  }

  const roomTypeId = options.roomTypeId || ids.roomTypeId;
  const minNight = nights[0];
  const maxNight = nights[nights.length - 1];
  const availMap = calculateCanonicalAvailability(minNight, addDays(maxNight, 1), { db });

  const daily = nights.map((night) => {
    const rawFree = availMap.get(night) ?? 19;
    const availability = isNightGloballyClosed(night)
      ? 0
      : Math.max(0, Math.min(19, Math.floor(Number(rawFree) || 0)));
    return {
      property_id: propertyId,
      room_type_id: roomTypeId,
      date: night,
      availability
    };
  });

  return compressRoomDaily(daily);
}

/**
 * Builds Channex POST /api/v1/restrictions `values` array with contiguous date-range compression.
 * Strictly omits any null or undefined fields per Channex v1 validation rules.
 *
 * @param {string} startDate - YYYY-MM-DD
 * @param {string} endDate - YYYY-MM-DD
 * @param {object} db
 * @param {object} [options]
 * @returns {Array<object>}
 */
export function buildOtaFeeSyncSchedule(db) {
  const pricingState = WbpPricingManager.getPricingState(db);
  const settings = pricingState.settings || DEFAULT_SEBRAE_CONFIG;
  const siteCfg = db?.siteConfig || {};
  const tarSettings = db?.tariffSettings || {};
  const baseFees = {
    breakfastSurchargePerGuest: Number(
      settings.breakfastSurchargePerGuest ??
      tarSettings.breakfastSurchargePerGuest ??
      siteCfg.pricing?.breakfastSurchargePerGuest ??
      20
    ),
    cleaningFee: Number(siteCfg.ratePlans?.room_only?.cleaningFeeAmount ?? 50),
    petFee: Number(siteCfg.petPolicy?.feeAmount ?? 40),
    extraBedFee: Number(
      settings.extraBedFee ??
      tarSettings.extraBedFee ??
      siteCfg.extraBedConfig?.feeAmount ??
      60
    ),
    twinFee: Number(
      tarSettings.twinSurchargePerNight ??
      settings.twinSurchargePerNight ??
      siteCfg.bedConfig?.twinFeeAmount ??
      20
    ),
    lateCheckoutFee: 50
  };
  return calculateChannelAdjustedFees(baseFees, tarSettings.channelMarkups || {});
}

const RESTRICTION_FIELD_ALIASES = {
  rate: ["rate"],
  rates: ["rate"],
  min_stay: ["min_stay_arrival", "min_stay_through"],
  minStay: ["min_stay_arrival", "min_stay_through"],
  min_los: ["min_stay_arrival", "min_stay_through"],
  min_stay_arrival: ["min_stay_arrival"],
  minStayArrival: ["min_stay_arrival"],
  min_stay_through: ["min_stay_through"],
  minStayThrough: ["min_stay_through"],
  max_stay: ["max_stay"],
  maxStay: ["max_stay"],
  max_los: ["max_stay"],
  closed_to_arrival: ["closed_to_arrival"],
  closedToArrival: ["closed_to_arrival"],
  cta: ["closed_to_arrival"],
  closearr: ["closed_to_arrival"],
  closed_to_departure: ["closed_to_departure"],
  closedToDeparture: ["closed_to_departure"],
  ctd: ["closed_to_departure"],
  closedep: ["closed_to_departure"],
  stop_sell: ["stop_sell"],
  stopSell: ["stop_sell"],
  close: ["stop_sell"]
};

/**
 * Normalizes an optional array of changed restriction/rate field names into a Set of canonical
 * Channex keys. Returns null when omitted/empty (meaning full snapshot for Full Sync).
 *
 * @param {string[]|Set<string>|null|undefined} rawFields
 * @returns {Set<string>|null}
 */
export function normalizeChannexRestrictionFields(rawFields) {
  if (rawFields == null) return null;
  const list = rawFields instanceof Set ? Array.from(rawFields) : Array.isArray(rawFields) ? rawFields : null;
  if (!list || list.length === 0) return null;
  const normalized = new Set();
  for (const item of list) {
    if (!item || typeof item !== "string") continue;
    const trimmed = item.trim();
    const mapped = RESTRICTION_FIELD_ALIASES[trimmed] || RESTRICTION_FIELD_ALIASES[trimmed.toLowerCase()];
    if (mapped) {
      for (const k of mapped) normalized.add(k);
    }
  }
  return normalized.size > 0 ? normalized : null;
}

export function buildChannexRestrictionsValues(startDate, endDate, db, options = {}) {
  const chxCfg = getChannexConfig(db);
  const isProd = chxCfg.environment === "production";
  const ids = resolveChannexEntityIds(db);
  const propertyId = options.propertyId || ids.propertyId;
  const isTwoRoomTypes = ids.isTwoRoomTypes && !options.forceSingleRoomType;

  const configuredSixPlans = ALL_SIX_RATE_PLAN_KEYS.filter(
    (k) => Boolean(options.ratePlanIds?.[k] || ids.ratePlanIds?.[k])
  );

  const expandPlanList = (rawList) => {
    if (!isTwoRoomTypes) {
      return (Array.isArray(rawList) ? rawList : ["sem_cafe", "com_cafe"]).filter(
        (p) => p === "sem_cafe" || p === "com_cafe"
      );
    }
    const baseList = Array.isArray(rawList) && rawList.length > 0 ? rawList : configuredSixPlans;
    const expanded = [];
    const addIfConfigured = (k) => {
      if ((options.ratePlanIds?.[k] || ids.ratePlanIds?.[k]) && !expanded.includes(k)) {
        expanded.push(k);
      }
    };
    for (const p of baseList) {
      if (p === "all") {
        configuredSixPlans.forEach(addIfConfigured);
      } else if (p === "sem_cafe") {
        ["queen_sem_cafe", "twin_sem_cafe"].forEach(addIfConfigured);
      } else if (p === "com_cafe") {
        ["queen_com_cafe", "queen_airbnb_com_cafe", "twin_com_cafe", "twin_airbnb_com_cafe"].forEach(addIfConfigured);
      } else if (p === "flat_queen") {
        ["queen_sem_cafe", "queen_com_cafe", "queen_airbnb_com_cafe"].forEach(addIfConfigured);
      } else if (p === "flat_twin") {
        ["twin_sem_cafe", "twin_com_cafe", "twin_airbnb_com_cafe"].forEach(addIfConfigured);
      } else if (ALL_SIX_RATE_PLAN_KEYS.includes(p)) {
        addIfConfigured(p);
      }
    }
    return expanded;
  };

  const planIds = expandPlanList(options.planIds);
  const contiguous = options.contiguous !== false;
  const sellMode = options.sellMode || "per_person";
  const defaultFieldsSet = normalizeChannexRestrictionFields(options.fields);

  const explicitMinStayType = options.minStayType || db?.settings?.channex_config?.minStayType || null;
  const propertyMinStayType = explicitMinStayType || "arrival";
  const airbnbComCafeStopSellThreshold = Number(
    options.airbnbComCafeStopSellThreshold ??
    db?.tariffSettings?.airbnbComCafeStopSellThreshold ??
    2
  );
  const airbnbComCafeStopSellScope = String(
    options.airbnbComCafeStopSellScope ||
    db?.tariffSettings?.airbnbComCafeStopSellScope ||
    "category"
  ).toLowerCase().trim();

  let maxAdults;
  if (options.maxAdults != null) {
    maxAdults = Math.max(2, Number(options.maxAdults) || 2);
  } else if (db?.siteConfig?.extraBedConfig !== undefined) {
    maxAdults = db.siteConfig.extraBedConfig?.enabled
      ? Math.max(2, Number(db.siteConfig.extraBedConfig?.maxGuests || 3))
      : 2;
  } else if (isProd || isTwoRoomTypes) {
    maxAdults = 2;
  } else {
    maxAdults = 3;
  }

  const pricingState = WbpPricingManager.getPricingState(db);
  const settings = pricingState.settings || DEFAULT_SEBRAE_CONFIG;
  const sebraeBase = calculateSebraeRate(settings);
  const reservations = Array.isArray(db?.reservations) ? db.reservations : [];
  const seasonality = calculateHistoricalSeasonality(reservations, {
    manualOverrides: pricingState.seasonalityOverrides || {}
  });

  const applyPlatformCommission = Boolean(
    options.otaChannelMarkupPct != null || db?.tariffSettings?.applyPlatformCommissionToOtaSync
  );
  const otaMarkupPct =
    options.otaChannelMarkupPct != null
      ? Number(options.otaChannelMarkupPct)
      : applyPlatformCommission
        ? resolveChannelEffectiveMarkupPct(
            db?.tariffSettings?.channelMarkups || {},
            options.targetChannel || "booking"
          )
        : 0;
  const otaMult = 1 + otaMarkupPct;

  // Map<planId, Map<nightDate, Set<string> | null>> where null = full snapshot (all fields)
  const planDateFieldsMap = new Map();
  const segments =
    Array.isArray(options.restrictionSegments) && options.restrictionSegments.length > 0
      ? options.restrictionSegments
      : startDate && endDate
        ? [{ startDate, endDate, planIds, fields: options.fields }]
        : [];

  for (const seg of segments) {
    const sRaw = seg?.startDate || seg?.date || startDate;
    const eRaw = seg?.endDate || seg?.date || sRaw;
    if (!sRaw || !eRaw) continue;
    const s = sRaw <= eRaw ? sRaw : eRaw;
    const e = sRaw <= eRaw ? eRaw : sRaw;
    const segPlansRaw =
      Array.isArray(seg?.planIds) && seg.planIds.length > 0
        ? seg.planIds
        : seg?.planId && seg.planId !== "all"
          ? [seg.planId]
          : planIds;
    const segPlans = expandPlanList(segPlansRaw);
    const segFields =
      seg && Object.prototype.hasOwnProperty.call(seg, "fields")
        ? normalizeChannexRestrictionFields(seg.fields)
        : defaultFieldsSet;
    const segNights = getNightsList(s, e);
    for (const pid of segPlans) {
      if (!planDateFieldsMap.has(pid)) planDateFieldsMap.set(pid, new Map());
      const dateFieldsMap = planDateFieldsMap.get(pid);
      for (const n of segNights) {
        if (!dateFieldsMap.has(n)) {
          dateFieldsMap.set(n, segFields ? new Set(segFields) : null);
        } else {
          const existing = dateFieldsMap.get(n);
          if (existing === null || segFields === null) {
            dateFieldsMap.set(n, null);
          } else {
            for (const f of segFields) existing.add(f);
          }
        }
      }
    }
  }

  if (planDateFieldsMap.size === 0) return [];

  const catAvailCache = new Map();
  const getCatAvail = (night) => {
    if (!catAvailCache.has(night)) {
      catAvailCache.set(
        night,
        calculateCanonicalAvailabilityByCategory(db, night, {
          nowBrasilia: options.nowBrasilia,
          twinCutoffHour: options.twinCutoffHour,
          cutoffPhase: options.cutoffPhase
        })
      );
    }
    return catAvailCache.get(night);
  };

  const result = [];

  for (const [planId, dateFieldsMap] of planDateFieldsMap.entries()) {
    const nights = Array.from(dateFieldsMap.keys()).sort();
    if (nights.length === 0) continue;
    const channexRatePlanId = options.ratePlanIds?.[planId] || ids.ratePlanIds[planId] || planId;
    const isTwinPlan = planId.startsWith("twin_");
    const isComCafePlan = planId.includes("com_cafe");
    const isAirbnbComCafePlan = planId.endsWith("airbnb_com_cafe");
    const basePlanKey = isComCafePlan ? "com_cafe" : "sem_cafe";
    const planDaily = [];

    for (const night of nights) {
      const activeFields = dateFieldsMap.get(night); // null = all fields (Full Sync)
      const wantsField = (fieldName) => activeFields === null || activeFields.has(fieldName);

      // Construct Channex restriction entry with ZERO null keys and ONLY requested delta fields
      const entry = {
        property_id: propertyId,
        rate_plan_id: channexRatePlanId,
        date: night
      };

      const needsAnyRestriction =
        wantsField("min_stay_arrival") ||
        wantsField("min_stay_through") ||
        wantsField("max_stay") ||
        wantsField("closed_to_arrival") ||
        wantsField("closed_to_departure") ||
        wantsField("stop_sell");

      if (needsAnyRestriction) {
        const restrictions = resolveRestrictions(db, night, planId);
        if (wantsField("min_stay_arrival")) {
          entry.min_stay_arrival = Math.max(1, Number(restrictions.min_stay_arrival ?? restrictions.min_los) || 1);
        }
        const allowLegacyExplicitThrough =
          !isProd && !isTwoRoomTypes && !explicitMinStayType && Boolean(restrictions._hasExplicitMinStayThrough);
        if ((propertyMinStayType === "both" || allowLegacyExplicitThrough) && wantsField("min_stay_through")) {
          entry.min_stay_through = Math.max(1, Number(restrictions.min_stay_through ?? restrictions.min_los) || 1);
        }
        if (wantsField("max_stay")) {
          entry.max_stay = Math.max(0, Number(restrictions.max_los) || 0);
        }
        if (wantsField("closed_to_arrival")) {
          entry.closed_to_arrival = Boolean(restrictions.closearr);
        }
        if (wantsField("closed_to_departure")) {
          entry.closed_to_departure = Boolean(restrictions.closedep);
        }
        if (wantsField("stop_sell")) {
          entry.stop_sell = Boolean(restrictions.close);
        }

        // V2.0 Category guards: Airbnb Com Café stop_sell when avail <= threshold + Twin 11h cutoff
        if (isAirbnbComCafePlan || isTwinPlan) {
          const catAvail = getCatAvail(night);
          const categoryFree = isTwinPlan ? catAvail.twin : catAvail.queen;
          const airbnbGuardFree =
            airbnbComCafeStopSellScope === "total"
              ? Number(catAvail.totalFree ?? 0)
              : categoryFree;
          if (isAirbnbComCafePlan && wantsField("stop_sell") && airbnbComCafeStopSellThreshold > 0 && airbnbGuardFree <= airbnbComCafeStopSellThreshold) {
            entry.stop_sell = true;
          }
          if (isTwinPlan && catAvail.twinClosed) {
            if (wantsField("stop_sell")) entry.stop_sell = true;
            if (wantsField("closed_to_arrival")) entry.closed_to_arrival = true;
          }
        }
      }

      if (wantsField("rate")) {
        const d = new Date(night + "T12:00:00Z");
        const monthIdx = d.getUTCMonth();
        const seasonInfo = seasonality[monthIdx] || { factor: 1.0, season: "Média" };

        const baseDailyFromMode =
          db?.tariffSettings?.mode === "manual" && Number(db?.tariffSettings?.baseDailyRate) > 0
            ? round2(Number(db.tariffSettings.baseDailyRate))
            : round2(sebraeBase.tarifaMinima * seasonInfo.factor);
        const dayOfWeek = d.getUTCDay();
        const isWeekend = dayOfWeek === 5 || dayOfWeek === 6;
        const weekendPct = Number(db?.tariffSettings?.weekendMarkupPct ?? settings.weekendMarkupPct ?? 0.15);
        const weekendMultiplier = isWeekend ? (1 + weekendPct) : 1.0;
        let candidateBaseRate = round2(baseDailyFromMode * weekendMultiplier);

        // Respect plan-specific override first, then global calendar override in db.tariffOverrides
        let directPlanOverride = null;
        let globalOverride = null;
        if (Array.isArray(db?.tariffOverrides) && db.tariffOverrides.length > 0) {
          const targetChan = String(options.targetChannel || "booking").toLowerCase();
          const matchesGlobalFlat = (o) => !o.flatId || String(o.flatId).toLowerCase() === "all";
          const channelRank = (o) => {
            const ch = String(o.channel || "all").toLowerCase();
            if (ch === targetChan) return 1;
            if (ch === "all") return 2;
            if (ch === "direct") return 3;
            return 99;
          };
          const dayCandidates = db.tariffOverrides
            .filter((o) => o && o.date === night && matchesGlobalFlat(o) && Number(o.rate) > 0 && channelRank(o) < 99)
            .sort((a, b) => channelRank(a) - channelRank(b));

          directPlanOverride =
            dayCandidates.find((o) => o.planId === planId) ||
            dayCandidates.find((o) => o.planId === basePlanKey) ||
            null;
          if (!directPlanOverride) {
            globalOverride = dayCandidates.find((o) => !o.planId || String(o.planId).toLowerCase() === "all") || null;
          }
          if (globalOverride) {
            candidateBaseRate = round2(Number(globalOverride.rate));
          }
        }

        // Independent Com Café daily base rate (100% decoupled from Sem Café when configured)
        const rawComCafeDailyOverride =
          db?.tariffSettings?.comCafeOverrides?.[night] ??
          db?.tariffSettings?.planOverrides?.com_cafe?.[night] ??
          null;
        const rawComCafeBase = db?.tariffSettings?.comCafeBaseRate;
        const hasComCafeDailyOverride =
          rawComCafeDailyOverride != null &&
          Number.isFinite(Number(rawComCafeDailyOverride)) &&
          Number(rawComCafeDailyOverride) > 0;
        const hasIndependentComCafeBase =
          hasComCafeDailyOverride ||
          (rawComCafeBase != null && Number.isFinite(Number(rawComCafeBase)) && Number(rawComCafeBase) > 0);

        const resolvedComCafeBase1H = hasComCafeDailyOverride
          ? round2(Number(rawComCafeDailyOverride))
          : hasIndependentComCafeBase
            ? round2(Number(rawComCafeBase) * weekendMultiplier)
            : null;

        const rawBSurcharge = Number(
          db?.tariffSettings?.breakfastSurchargePerGuest ??
          settings.breakfastSurchargePerGuest ??
          DEFAULT_SEBRAE_CONFIG.breakfastSurchargePerGuest ??
          20.00
        );
        const rawComCafeExtraGuest = Number(
          db?.tariffSettings?.comCafeExtraGuestNet ??
          settings.comCafeExtraGuestNet ??
          rawBSurcharge
        );
        const rawTwinSurcharge = isTwinPlan
          ? Number(db?.tariffSettings?.twinSurchargePerNight ?? settings.twinSurchargePerNight ?? 20.00)
          : 0;
        const rawExtraBed = Number(
          db?.tariffSettings?.extraBedFee ??
          settings.extraBedFee ??
          DEFAULT_SEBRAE_CONFIG.extraBedFee ??
          60.00
        );

        const calculatedPlans = calculateRatePlanPrices(candidateBaseRate, {
          ...settings,
          breakfastSurchargePerGuest: rawBSurcharge,
          comCafeBaseRate: resolvedComCafeBase1H,
          comCafeExtraGuestNet: rawComCafeExtraGuest,
          twinSurchargePerNight: rawTwinSurcharge,
          extraBedFee: rawExtraBed,
          channelMarkupPct: otaMarkupPct
        });
        const calculated = calculatedPlans[basePlanKey] || calculatedPlans.sem_cafe;

        const bSurcharge = round2(rawComCafeExtraGuest * otaMult);
        const extraBed = round2(rawExtraBed * otaMult);
        const twinAddScaled = round2(rawTwinSurcharge * otaMult);

        const key = `${night}_${planId}`;
        const baseKey = `${night}_${basePlanKey}`;
        let effectiveRate = calculated.rate;
        if (directPlanOverride) {
          const ovTwinBonus = directPlanOverride.planId === planId ? 0 : rawTwinSurcharge;
          effectiveRate = round2((Number(directPlanOverride.rate) + ovTwinBonus) * (otaMarkupPct !== 0 ? otaMult : 1));
        } else if (isComCafePlan && hasIndependentComCafeBase) {
          effectiveRate = calculated.rate;
        } else if (globalOverride) {
          effectiveRate = calculated.rate;
        } else if (pricingState.lastPublishedRates?.[key] != null) {
          effectiveRate = round2(Number(pricingState.lastPublishedRates[key]) * (otaMarkupPct !== 0 ? otaMult : 1));
        } else if (pricingState.lastPublishedRates?.[baseKey] != null) {
          effectiveRate = round2((Number(pricingState.lastPublishedRates[baseKey]) + rawTwinSurcharge) * (otaMarkupPct !== 0 ? otaMult : 1));
        } else if (pricingState.stagedModifications?.[key] != null) {
          effectiveRate = round2(Number(pricingState.stagedModifications[key]) * (otaMarkupPct !== 0 ? otaMult : 1));
        } else if (pricingState.stagedModifications?.[baseKey] != null) {
          effectiveRate = round2((Number(pricingState.stagedModifications[baseKey]) + rawTwinSurcharge) * (otaMarkupPct !== 0 ? otaMult : 1));
        }

        // Enforce SEBRAE minimum floor safety (unless explicit manual mode, independent Com Café, or calendar override)
        const hasManualOverride =
          db?.tariffSettings?.mode === "manual" ||
          Boolean(directPlanOverride) ||
          Boolean(globalOverride) ||
          (isComCafePlan && hasIndependentComCafeBase);
        if (!hasManualOverride) {
          const minAllowed = isComCafePlan
            ? round2((sebraeBase.tarifaMinima + rawBSurcharge + rawComCafeExtraGuest + rawTwinSurcharge) * otaMult)
            : round2((sebraeBase.tarifaMinima + rawTwinSurcharge) * otaMult);
          if (effectiveRate < minAllowed) {
            effectiveRate = minAllowed;
          }
        }

        let rdefSingle = calculated.rdef_single;
        let adult3 = calculated.adult_3;
        if (effectiveRate !== calculated.rate) {
          if (!isComCafePlan) {
            rdefSingle = effectiveRate;
            adult3 = round2(effectiveRate + extraBed);
          } else {
            rdefSingle = round2(Math.max(0, effectiveRate - bSurcharge));
            adult3 = round2(effectiveRate + bSurcharge + extraBed);
          }
        }
        // Keep lint happy if twinAddScaled unused
        void twinAddScaled;

        if (sellMode === "per_room") {
          entry.rate = Number(effectiveRate).toFixed(2);
        } else {
          const ratesArr = [
            { occupancy: 1, rate: Number(rdefSingle).toFixed(2) },
            { occupancy: 2, rate: Number(effectiveRate).toFixed(2) }
          ];
          if (maxAdults >= 3) {
            ratesArr.push({ occupancy: 3, rate: Number(adult3).toFixed(2) });
          }
          entry.rates = ratesArr;
        }
      }

      planDaily.push(entry);
    }

    if (!contiguous) {
      result.push(...planDaily);
      continue;
    }

    const entrySignature = (obj) => {
      const { date: _d, date_from: _df, date_to: _dt, ...rest } = obj;
      return JSON.stringify(rest);
    };

    let current = {
      ...planDaily[0],
      date_from: planDaily[0].date,
      date_to: planDaily[0].date
    };
    delete current.date;
    let currentSig = entrySignature(current);

    for (let i = 1; i < planDaily.length; i++) {
      const next = planDaily[i];
      const nextSig = entrySignature(next);

      if (isNextDay(current.date_to, next.date) && currentSig === nextSig) {
        current.date_to = next.date;
      } else {
        result.push({ ...current });
        current = {
          ...next,
          date_from: next.date,
          date_to: next.date
        };
        delete current.date;
        currentSig = nextSig;
      }
    }
    result.push({ ...current });
  }

  // Optional channel-specific Channex rate plans (Booking.com / Airbnb / Expedia) with automatic platform commission
  const channelRatePlans = options.channelRatePlans || db?.settings?.channex_config?.channelRatePlans;
  if (channelRatePlans && typeof channelRatePlans === "object") {
    const channelMarkups = db?.tariffSettings?.channelMarkups || {};
    for (const [channelKey, rpMap] of Object.entries(channelRatePlans)) {
      if (!rpMap || typeof rpMap !== "object") continue;
      const chMarkupPct = resolveChannelEffectiveMarkupPct(channelMarkups, channelKey);
      for (const planId of ["sem_cafe", "com_cafe"]) {
        const chRatePlanId = rpMap[planId];
        if (!chRatePlanId) continue;
        const filteredSegments = Array.isArray(options.restrictionSegments)
          ? options.restrictionSegments
              .filter((seg) => !seg?.planIds || seg.planIds.includes(planId))
              .map((seg) => ({ ...seg, planIds: [planId] }))
          : undefined;
        const baseEntries = buildChannexRestrictionsValues(startDate, endDate, db, {
          ...options,
          forceSingleRoomType: true,
          planIds: [planId],
          restrictionSegments: filteredSegments,
          ratePlanIds: { [planId]: chRatePlanId },
          otaChannelMarkupPct: chMarkupPct,
          channelRatePlans: null
        });
        for (const item of baseEntries) {
          result.push(item);
        }
      }
    }
  }

  return result;
}

/**
 * Compresses daily ARI blocks into contiguous date ranges where all attributes match.
 * WBP wire format specifies that end_date is strictly INCLUSIVE.
 *
 * @param {Array<object>} dailyItems
 * @returns {Array<object>}
 */
export function compressContiguousBlocks(dailyItems) {
  if (!Array.isArray(dailyItems) || dailyItems.length === 0) return [];

  const byPlan = new Map();
  for (const item of dailyItems) {
    const plan = item.wbp_rate_id || "sem_cafe";
    if (!byPlan.has(plan)) byPlan.set(plan, []);
    byPlan.get(plan).push(item);
  }

  const result = [];

  for (const [, items] of byPlan.entries()) {
    items.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

    let current = {
      ...items[0],
      start_date: items[0].date,
      end_date: items[0].date
    };
    delete current.date;

    for (let i = 1; i < items.length; i++) {
      const next = items[i];
      const isAdjacent = isNextDay(current.end_date, next.date);

      const isIdentical =
        current.wbp_room_id === next.wbp_room_id &&
        current.wbp_rate_id === next.wbp_rate_id &&
        current.units === next.units &&
        current.rate === next.rate &&
        current.rdef_single === next.rdef_single &&
        current.adult_3 === next.adult_3 &&
        current.num_adults_included === next.num_adults_included &&
        current.min_los === next.min_los &&
        current.max_los === next.max_los &&
        current.close === next.close &&
        current.closearr === next.closearr &&
        current.closedep === next.closedep &&
        current.min_advanced_offset === next.min_advanced_offset &&
        current.max_advanced_offset === next.max_advanced_offset;

      if (isAdjacent && isIdentical) {
        current.end_date = next.date;
      } else {
        result.push({ ...current });
        current = {
          ...next,
          start_date: next.date,
          end_date: next.date
        };
        delete current.date;
      }
    }

    result.push({ ...current });
  }

  result.sort((a, b) => {
    if (a.start_date !== b.start_date) return a.start_date < b.start_date ? -1 : 1;
    return a.wbp_rate_id < b.wbp_rate_id ? -1 : 1;
  });

  return result;
}

/**
 * WbpAriSynchronizer:
 * Coordinates Canonical Availability, SEBRAE Pricing, and 7 Restrictions
 * into Channex.io v1 (/availability & /restrictions) and WebBookingPro ARIUpdate wire transmissions.
 */
export class WbpAriSynchronizer {
  constructor(options = {}) {
    this.db = options.db || (typeof global !== "undefined" && global.db ? global.db : {});
    this.explicitWbpClient = Boolean(options.client);
    this.explicitChannexClient = Boolean(options.channexClient);
    this.client = options.client || new WBPClient({ db: this.db, ...options });
    this.channexClient = options.channexClient || new ChannexClient({ db: this.db, ...options });

    this.debounceMs = Number(options.debounceMs || 2000);
    this.maxWaitMs = Number(options.maxWaitMs || 6000);
    this.batchSizeDays = Number(options.batchSizeDays || 60);
    this.batchItemCeiling = Number(options.batchItemCeiling || 120);
    this.alertThresholdMs = Number(options.alertThresholdMs || 15 * 60 * 1000);

    this.onAlert = typeof options.onAlert === "function" ? options.onAlert : null;
    this.onTaskLogged = typeof options.onTaskLogged === "function" ? options.onTaskLogged : null;

    // Incremental debouncing state
    this.debounceTimer = null;
    this.maxWaitTimer = null;
    this.rateLimitRetryTimer = null;
    this.pendingMinDate = null;
    this.pendingMaxDate = null;
    this.pendingNeedsAvailability = false;
    this.pendingNeedsRestrictions = false;
    this.pendingRestrictionSegments = [];
    this.pendingAvailabilityRanges = [];
    this.pendingDirtyIntervals = [];

    // Channex per-property sliding-window rate limiter state (max 10 req/min per endpoint)
    this.availabilityCallTimestamps = [];
    this.restrictionsCallTimestamps = [];

    // Health & status tracking
    this.failureStartTime = null;
    this.persistentAlertSent = false;
    this.lastSyncTimestamp = null;
    this.lastSyncResult = null;
    this.syncHistory = [];
  }

  /**
   * Checks Channex rate limit for a specific endpoint ("availability" | "restrictions").
   * @param {"availability" | "restrictions"} endpoint
   * @param {number} [nowMs=Date.now()]
   * @returns {{ allowed: boolean, remaining: number, usedInLastMinute: number, limit: number, retryAfterMs: number }}
   */
  checkChannexRateLimit(endpoint, nowMs = Date.now()) {
    const cfg = getChannexConfig(this.db);
    const limit =
      endpoint === "availability"
        ? Number(cfg.availabilityRateLimitPerMin || 10)
        : Number(cfg.restrictionsRateLimitPerMin || 10);

    const list =
      endpoint === "availability"
        ? this.availabilityCallTimestamps
        : this.restrictionsCallTimestamps;

    const cutoff = nowMs - 60_000;
    while (list.length > 0 && list[0] <= cutoff) {
      list.shift();
    }

    const retryAfterMs = list.length >= limit ? Math.max(50, (list[0] + 60_000) - nowMs + 50) : 0;

    return {
      allowed: list.length < limit,
      remaining: Math.max(0, limit - list.length),
      usedInLastMinute: list.length,
      limit,
      retryAfterMs
    };
  }

  /**
   * Re-queues a rate-limited Channex delta interval so it automatically flushes
   * as soon as the 60-second sliding window frees a slot.
   */
  _scheduleRateLimitRetry(startDate, endDate, options = {}, retryAfterMs = 60000) {
    if (startDate && endDate) {
      this.pendingMinDate = this.pendingMinDate
        ? (startDate < this.pendingMinDate ? startDate : this.pendingMinDate)
        : startDate;
      this.pendingMaxDate = this.pendingMaxDate
        ? (endDate > this.pendingMaxDate ? endDate : this.pendingMaxDate)
        : endDate;
    }
    if (options.includeAvailability !== false) {
      this.pendingNeedsAvailability = true;
      if (Array.isArray(options.availabilityRanges) && options.availabilityRanges.length > 0) {
        this.pendingAvailabilityRanges.push(...options.availabilityRanges);
      } else if (startDate && endDate) {
        this.pendingAvailabilityRanges.push({ startDate, endDate });
      }
    }
    if (options.includeRestrictions !== false) {
      this.pendingNeedsRestrictions = true;
      if (Array.isArray(options.restrictionSegments) && options.restrictionSegments.length > 0) {
        this.pendingRestrictionSegments.push(...options.restrictionSegments);
      } else if (startDate && endDate) {
        this.pendingRestrictionSegments.push({
          startDate,
          endDate,
          planIds: Array.isArray(options.planIds) && options.planIds.length > 0 ? options.planIds : ["sem_cafe", "com_cafe"],
          ...(Array.isArray(options.fields) && options.fields.length > 0 ? { fields: options.fields } : {})
        });
      }
    }
    if (this.rateLimitRetryTimer) {
      clearTimeout(this.rateLimitRetryTimer);
    }
    const waitMs = Math.max(50, Number(retryAfterMs) || 60000);
    this.rateLimitRetryTimer = setTimeout(() => {
      this.rateLimitRetryTimer = null;
      this.flushIncrementalSync().catch((err) => {
        console.warn("[Channex ARI Sync] Falha ao reexecutar delta após rate limit:", err.message);
      });
    }, waitMs);
    if (this.rateLimitRetryTimer?.unref) this.rateLimitRetryTimer.unref();
    return { queuedForRetry: true, retryAfterMs: waitMs };
  }

  /**
   * Records a Channex API call timestamp and appends the returned task IDs to db.channexTaskLogs.
   */
  recordChannexTaskLog(entry = {}) {
    const nowMs = Date.now();
    if (entry.endpoint === "availability") {
      this.availabilityCallTimestamps.push(nowMs);
    } else if (entry.endpoint === "restrictions") {
      this.restrictionsCallTimestamps.push(nowMs);
    }

    const logItem = {
      id: crypto.randomUUID(),
      timestamp: new Date(nowMs).toISOString(),
      endpoint: entry.endpoint || "unknown",
      taskIds: Array.isArray(entry.taskIds) ? entry.taskIds : [],
      valuesCount: Number(entry.valuesCount || 0),
      dateFrom: entry.dateFrom || null,
      dateTo: entry.dateTo || null,
      trigger: entry.trigger || "manual",
      status: entry.status || "success",
      warnings: Array.isArray(entry.warnings) ? entry.warnings : []
    };

    if (this.db) {
      if (!Array.isArray(this.db.channexTaskLogs)) {
        this.db.channexTaskLogs = [];
      }
      this.db.channexTaskLogs.unshift(logItem);
      if (this.db.channexTaskLogs.length > 200) {
        this.db.channexTaskLogs.length = 200;
      }
    }

    if (typeof this.onTaskLogged === "function") {
      try {
        this.onTaskLogged(logItem);
      } catch (_) {}
    }

    return logItem;
  }

  /**
   * Performs a Channex 500-Day Full Sync in strictly 2 API calls:
   * 1) POST /api/v1/availability
   * 2) POST /api/v1/restrictions
   *
   * Complies with Channex PMS Certification Test #1.
   *
   * @param {object} [options]
   * @param {string} [options.startDate]
   * @param {string} [options.endDate]
   * @param {number} [options.days=500]
   * @param {boolean} [options.bypassSwitch=false]
   * @param {string} [options.trigger="full_sync_500d"]
   * @returns {Promise<object>}
   */
  async performChannexFullSync(options = {}) {
    const mode = getIntegrationMode(this.db);
    if (mode === WBP_MODES.OFF && !options.bypassSwitch) {
      return {
        success: false,
        skipped: true,
        reason: "integration_off",
        mode
      };
    }

    const horizon = calculateChannex500DayHorizon(
      options.referenceDate || options.startDate || new Date(),
      options.days || 500
    );
    const startDate = options.startDate || horizon.startDate;
    const endDate = options.endDate || horizon.endDate;

    const availabilityValues = buildChannexAvailabilityValues(startDate, endDate, this.db, options);
    const restrictionsValues = buildChannexRestrictionsValues(startDate, endDate, this.db, options);

    if (mode === WBP_MODES.OBSERVE && !options.bypassSwitch) {
      this.lastSyncTimestamp = new Date().toISOString();
      return {
        success: true,
        mode: "observe",
        apiCallsCount: 0,
        startDate,
        endDate,
        availabilityValuesCount: availabilityValues.length,
        restrictionsValuesCount: restrictionsValues.length,
        availabilityTaskIds: [],
        restrictionsTaskIds: []
      };
    }

    const reqOpts = { bypassSwitch: Boolean(options.bypassSwitch) };

    // Call 1: POST /api/v1/availability
    const availRes = await this.channexClient.updateAvailability(availabilityValues, reqOpts);
    this.recordChannexTaskLog({
      endpoint: "availability",
      taskIds: availRes.taskIds,
      valuesCount: availabilityValues.length,
      dateFrom: startDate,
      dateTo: endDate,
      trigger: options.trigger || "full_sync_500d",
      status: "success"
    });

    // Call 2: POST /api/v1/restrictions
    const restRes = await this.channexClient.updateRestrictions(restrictionsValues, reqOpts);
    this.recordChannexTaskLog({
      endpoint: "restrictions",
      taskIds: restRes.taskIds,
      valuesCount: restrictionsValues.length,
      dateFrom: startDate,
      dateTo: endDate,
      trigger: options.trigger || "full_sync_500d",
      status: "success",
      warnings: restRes.warnings
    });

    this.lastSyncTimestamp = new Date().toISOString();
    this.lastSyncResult = {
      success: true,
      provider: "channex",
      mode,
      apiCallsCount: 2,
      startDate,
      endDate,
      availabilityTaskIds: availRes.taskIds,
      restrictionsTaskIds: restRes.taskIds,
      availabilityValuesCount: availabilityValues.length,
      restrictionsValuesCount: restrictionsValues.length
    };

    if (this.db) {
      if (!this.db.wbp_sync_status) this.db.wbp_sync_status = {};
      this.db.wbp_sync_status.lastFullPush = this.lastSyncTimestamp;
      this.db.wbp_sync_status.provider = "channex";
      this.db.wbp_sync_status.mode = mode;
      this.db.wbp_sync_status.lastAvailabilityTaskIds = availRes.taskIds;
      this.db.wbp_sync_status.lastRestrictionsTaskIds = restRes.taskIds;
    }

    return {
      success: true,
      provider: "channex",
      mode,
      apiCallsCount: 2,
      startDate,
      endDate,
      availabilityTaskIds: availRes.taskIds,
      restrictionsTaskIds: restRes.taskIds,
      warnings: restRes.warnings || [],
      availabilityValuesCount: availabilityValues.length,
      restrictionsValuesCount: restrictionsValues.length
    };
  }

  /**
   * Pushes a targeted date-range delta to Channex /availability and/or /restrictions,
   * enforcing the 10 req/min rate limit per endpoint and automatically re-queuing
   * rate-limited deltas so no updates are dropped.
   *
   * @param {string} startDate - YYYY-MM-DD
   * @param {string} endDate - YYYY-MM-DD
   * @param {object} [options]
   * @returns {Promise<object>}
   */
  async performChannexDeltaSync(startDate, endDate, options = {}) {
    const mode = getIntegrationMode(this.db);
    if (mode === WBP_MODES.OFF && !options.bypassSwitch) {
      return { success: false, skipped: true, reason: "integration_off", mode };
    }

    const includeAvailability = options.includeAvailability !== false;
    const includeRestrictions = options.includeRestrictions !== false;

    const availabilityValues = includeAvailability
      ? buildChannexAvailabilityValues(startDate, endDate, this.db, options)
      : [];
    const restrictionsValues = includeRestrictions
      ? buildChannexRestrictionsValues(startDate, endDate, this.db, options)
      : [];

    if (mode === WBP_MODES.OBSERVE && !options.bypassSwitch) {
      return {
        success: true,
        mode: "observe",
        startDate,
        endDate,
        availabilityValuesCount: availabilityValues.length,
        restrictionsValuesCount: restrictionsValues.length,
        availabilityTaskIds: [],
        restrictionsTaskIds: []
      };
    }

    const reqOpts = { bypassSwitch: Boolean(options.bypassSwitch) };
    let availabilityTaskIds = [];
    let restrictionsTaskIds = [];
    let warnings = [];

    if (includeAvailability && availabilityValues.length > 0) {
      const availLimit = this.checkChannexRateLimit("availability");
      if (!availLimit.allowed && !options.ignoreRateLimit) {
        const retryMeta = this._scheduleRateLimitRetry(
          startDate,
          endDate,
          {
            ...options,
            includeAvailability: true,
            includeRestrictions
          },
          availLimit.retryAfterMs
        );
        return {
          success: false,
          rateLimited: true,
          endpoint: "availability",
          reason: "local_rate_limit_10_per_min",
          retryAfterMs: availLimit.retryAfterMs,
          queuedForRetry: retryMeta.queuedForRetry,
          limitInfo: availLimit
        };
      }
      const availRes = await this.channexClient.updateAvailability(availabilityValues, reqOpts);
      availabilityTaskIds = availRes.taskIds;
      this.recordChannexTaskLog({
        endpoint: "availability",
        taskIds: availabilityTaskIds,
        valuesCount: availabilityValues.length,
        dateFrom: startDate,
        dateTo: endDate,
        trigger: options.trigger || "delta_sync",
        status: "success"
      });
    }

    if (includeRestrictions && restrictionsValues.length > 0) {
      const restLimit = this.checkChannexRateLimit("restrictions");
      if (!restLimit.allowed && !options.ignoreRateLimit) {
        const retryMeta = this._scheduleRateLimitRetry(
          startDate,
          endDate,
          {
            ...options,
            includeAvailability: false,
            includeRestrictions: true
          },
          restLimit.retryAfterMs
        );
        return {
          success: false,
          rateLimited: true,
          endpoint: "restrictions",
          reason: "local_rate_limit_10_per_min",
          retryAfterMs: restLimit.retryAfterMs,
          queuedForRetry: retryMeta.queuedForRetry,
          limitInfo: restLimit
        };
      }
      const restRes = await this.channexClient.updateRestrictions(restrictionsValues, reqOpts);
      restrictionsTaskIds = restRes.taskIds;
      warnings = restRes.warnings || [];
      this.recordChannexTaskLog({
        endpoint: "restrictions",
        taskIds: restrictionsTaskIds,
        valuesCount: restrictionsValues.length,
        dateFrom: startDate,
        dateTo: endDate,
        trigger: options.trigger || "delta_sync",
        status: "success",
        warnings
      });
    }

    this.lastSyncTimestamp = new Date().toISOString();
    return {
      success: true,
      provider: "channex",
      mode,
      startDate,
      endDate,
      availabilityTaskIds,
      restrictionsTaskIds,
      warnings,
      availabilityValuesCount: availabilityValues.length,
      restrictionsValuesCount: restrictionsValues.length
    };
  }

  /**
   * Retrieves administrative ceiling for a rate plan on a specific date.
   * @param {string} planId
   * @param {string} dateStr
   * @returns {number|null}
   */
  getPlanCeiling(planId, dateStr) {
    const mapping = getWbpMapping(this.db);
    const planConfig = (mapping.ratePlans || []).find((p) => p.wbp_rate_id === planId);
    if (planConfig?.ceiling != null && Number.isFinite(Number(planConfig.ceiling))) {
      return Number(planConfig.ceiling);
    }
    const restrictions = getWbpRestrictionsState(this.db);
    const planDefault = restrictions.planDefaults?.[planId]?.ceiling;
    if (planDefault != null && Number.isFinite(Number(planDefault))) {
      return Number(planDefault);
    }
    return null;
  }

  /**
   * Generates ARI blocks for a specified date range (WBP wire format).
   * Combines canonical availability, SEBRAE rate plans, and 7 restrictions.
   */
  generateAriBlocks(startDate, endDate, { contiguous = true, planIds = ["sem_cafe", "com_cafe"], otaChannelMarkupPct = null, targetChannel = "booking" } = {}) {
    const availMap = calculateCanonicalAvailability(startDate, addDays(endDate, 1), { db: this.db });
    const pricingState = WbpPricingManager.getPricingState(this.db);
    const settings = pricingState.settings || DEFAULT_SEBRAE_CONFIG;
    const sebraeBase = calculateSebraeRate(settings);
    const reservations = Array.isArray(this.db?.reservations) ? this.db.reservations : [];
    const seasonality = calculateHistoricalSeasonality(reservations, {
      manualOverrides: pricingState.seasonalityOverrides || {}
    });

    const applyPlatformCommission = Boolean(
      otaChannelMarkupPct != null || this.db?.tariffSettings?.applyPlatformCommissionToOtaSync
    );
    const otaMarkupPct =
      otaChannelMarkupPct != null
        ? Number(otaChannelMarkupPct)
        : applyPlatformCommission
          ? resolveChannelEffectiveMarkupPct(this.db?.tariffSettings?.channelMarkups || {}, targetChannel)
          : 0;
    const otaMult = 1 + otaMarkupPct;
    const otaFeeSchedule = applyPlatformCommission ? buildOtaFeeSyncSchedule(this.db) : null;
    if (this.db && otaFeeSchedule) {
      if (!this.db.wbp_sync_status) this.db.wbp_sync_status = {};
      this.db.wbp_sync_status.otaFeeSchedule = otaFeeSchedule;
    }

    const dailyBlocks = [];
    const nights = getNightsList(startDate, endDate);

    for (const night of nights) {
      const d = new Date(night + "T12:00:00Z");
      const monthIdx = d.getUTCMonth();
      const seasonInfo = seasonality[monthIdx] || { factor: 1.0, season: "Média" };

      const baseDailyFromMode =
        this.db?.tariffSettings?.mode === "manual" && Number(this.db?.tariffSettings?.baseDailyRate) > 0
          ? round2(Number(this.db.tariffSettings.baseDailyRate))
          : round2(sebraeBase.tarifaMinima * seasonInfo.factor);
      const dayOfWeek = d.getUTCDay();
      const isWeekend = dayOfWeek === 5 || dayOfWeek === 6;
      const weekendMultiplier = isWeekend ? (1 + Number(settings.weekendMarkupPct || 0.15)) : 1.0;
      let candidateBaseRate = round2(baseDailyFromMode * weekendMultiplier);

      if (Array.isArray(this.db?.tariffOverrides) && this.db.tariffOverrides.length > 0) {
        const globalOverride = this.db.tariffOverrides.find(
          (o) =>
            o &&
            o.date === night &&
            (!o.flatId || String(o.flatId).toLowerCase() === "all") &&
            (!o.channel || String(o.channel).toLowerCase() === "all") &&
            Number(o.rate) > 0
        );
        if (globalOverride) {
          candidateBaseRate = round2(Number(globalOverride.rate));
        }
      }

      const calculatedPlans = calculateRatePlanPrices(candidateBaseRate, {
        ...settings,
        channelMarkupPct: otaMarkupPct
      });
      const freeCanonical = availMap.get(night) ?? 19;

      for (const planId of planIds) {
        const key = `${night}_${planId}`;
        const calculated = calculatedPlans[planId] || calculatedPlans.sem_cafe;

        let effectiveRate = calculated.rate;
        if (pricingState.lastPublishedRates?.[key] != null) {
          effectiveRate = round2(Number(pricingState.lastPublishedRates[key]) * (otaMarkupPct !== 0 ? otaMult : 1));
        } else if (pricingState.stagedModifications?.[key] != null) {
          effectiveRate = round2(Number(pricingState.stagedModifications[key]) * (otaMarkupPct !== 0 ? otaMult : 1));
        }

        const restrictions = resolveRestrictions(this.db, night, planId);
        const ceiling = this.getPlanCeiling(planId, night);
        const units = Math.max(0, Math.min(ceiling != null ? Number(ceiling) : 19, freeCanonical));

        const bSurcharge = round2(Number(settings.breakfastSurchargePerGuest ?? DEFAULT_SEBRAE_CONFIG.breakfastSurchargePerGuest ?? 20.00) * otaMult);
        const extraBed = round2(Number(settings.extraBedFee ?? DEFAULT_SEBRAE_CONFIG.extraBedFee ?? 60.00) * otaMult);

        let rdefSingle = calculated.rdef_single;
        let adult3 = calculated.adult_3;

        if (effectiveRate !== calculated.rate) {
          if (planId === "sem_cafe") {
            rdefSingle = effectiveRate;
            adult3 = round2(effectiveRate + extraBed);
          } else {
            rdefSingle = round2(effectiveRate - bSurcharge);
            adult3 = round2(effectiveRate + bSurcharge + extraBed);
          }
        }

        dailyBlocks.push({
          wbp_room_id: "flat",
          wbp_rate_id: planId,
          date: night,
          units,
          rate: Number(effectiveRate).toFixed(2),
          rdef_single: Number(rdefSingle).toFixed(2),
          num_adults_included: 2,
          num_children_included: 0,
          adult_3: Number(adult3).toFixed(2),
          min_los: restrictions.min_los,
          max_los: restrictions.max_los,
          close: restrictions.close,
          closearr: restrictions.closearr,
          closedep: restrictions.closedep,
          min_advanced_offset: restrictions.min_advanced_offset,
          max_advanced_offset: restrictions.max_advanced_offset
        });
      }
    }

    if (contiguous) {
      return compressContiguousBlocks(dailyBlocks);
    }

    return dailyBlocks.map((b) => {
      const copy = { ...b, start_date: b.date, end_date: b.date };
      delete copy.date;
      return copy;
    });
  }

  /**
   * Performs an Initial Full Push covering from today through Dec 31 of next calendar year
   * (or delegating to performChannexFullSync when activeProvider === "channex").
   */
  async performFullPush(options = {}) {
    const mode = getIntegrationMode(this.db);

    if (mode === WBP_MODES.OFF && !options.bypassSwitch) {
      return {
        success: false,
        skipped: true,
        reason: "integration_off",
        mode
      };
    }

    const activeProvider = getActiveProvider(this.db);
    const channexCfg = getChannexConfig(this.db);
    const hasChannexCredentials = Boolean(
      this.channexClient?._resolveConfig?.()?.apiKey ||
        this.channexClient?.apiKey ||
        channexCfg.apiKey ||
        this.explicitChannexClient
    );

    if (
      activeProvider === "channex" &&
      hasChannexCredentials &&
      !(this.explicitWbpClient && !this.explicitChannexClient) &&
      options.provider !== "wbp"
    ) {
      return this.performChannexFullSync(options);
    }

    const horizon = calculateFullPushHorizon(options.referenceDate || new Date());
    const startDate = options.startDate || horizon.startDate;
    const endDate = options.endDate || horizon.endDate;

    const batches = [];
    let batchStart = startDate;

    while (batchStart <= endDate) {
      const potentialEnd = addDays(batchStart, this.batchSizeDays - 1);
      const batchEnd = potentialEnd > endDate ? endDate : potentialEnd;
      batches.push({ start: batchStart, end: batchEnd });
      batchStart = addDays(batchEnd, 1);
    }

    let totalBlocksCount = 0;
    const transmittedBatches = [];

    for (let i = 0; i < batches.length; i++) {
      const { start, end } = batches[i];
      const blocks = this.generateAriBlocks(start, end, { contiguous: true });
      totalBlocksCount += blocks.length;

      if (mode === WBP_MODES.OBSERVE) {
        transmittedBatches.push({
          batchIndex: i,
          startDate: start,
          endDate: end,
          blocksCount: blocks.length,
          transmitted: false,
          mode: "observe"
        });
      } else if (mode === WBP_MODES.AUTO || options.bypassSwitch) {
        const batchGuid = options.guid ? `${options.guid}-${i}` : crypto.randomUUID();
        const res = await this.client.sendARIUpdate(
          {
            currency: "BRL",
            Inventory: blocks
          },
          { guid: batchGuid, bypassSwitch: Boolean(options.bypassSwitch) }
        );

        transmittedBatches.push({
          batchIndex: i,
          startDate: start,
          endDate: end,
          blocksCount: blocks.length,
          guid: res.guid,
          transmitted: true,
          mode: "auto"
        });
      }

      await new Promise((resolve) => setImmediate(resolve));
    }

    this.lastSyncTimestamp = new Date().toISOString();
    this.lastSyncResult = {
      success: true,
      mode,
      startDate,
      endDate,
      totalBlocks: totalBlocksCount,
      batchesCount: batches.length
    };

    if (this.db) {
      if (!this.db.wbp_sync_status) this.db.wbp_sync_status = {};
      this.db.wbp_sync_status.lastFullPush = this.lastSyncTimestamp;
      this.db.wbp_sync_status.mode = mode;
      this.db.wbp_sync_status.totalBlocks = totalBlocksCount;
    }

    return {
      success: true,
      mode,
      startDate,
      endDate,
      totalBlocks: totalBlocksCount,
      batchesCount: batches.length,
      transmittedBatches
    };
  }

  async initialFullPush(options = {}) {
    return this.performFullPush(options);
  }

  /**
   * Triggers an incremental push with debouncing (<10s window: 2s debounce, 6s max-wait).
   * Tracks whether availability, restrictions/rates, or both were mutated.
   */
  triggerIncrementalSync(dateRange, metadata = {}, thirdArg = {}) {
    const mode = getIntegrationMode(this.db);
    if (mode === WBP_MODES.OFF) {
      return { scheduled: false, skipped: true, reason: "integration_off" };
    }

    let minDate, maxDate;
    let effectiveMeta = metadata;

    if (
      typeof dateRange === "string" &&
      typeof metadata === "string" &&
      /^\d{4}-\d{2}-\d{2}$/.test(metadata.trim())
    ) {
      minDate = dateRange.trim();
      maxDate = metadata.trim();
      effectiveMeta = thirdArg;
    } else if (typeof dateRange === "string") {
      minDate = dateRange;
      maxDate = dateRange;
    } else if (Array.isArray(dateRange)) {
      minDate = dateRange[0];
      maxDate = dateRange[dateRange.length - 1];
    } else if (dateRange && typeof dateRange === "object") {
      minDate = dateRange.minDate || dateRange.startDate || dateRange.checkinDate;
      maxDate = dateRange.maxDate || dateRange.endDate || dateRange.checkoutDate;
    }

    if (!minDate || !maxDate) {
      return { scheduled: false, error: "invalid_date_range" };
    }

    const metaObj =
      typeof effectiveMeta === "string"
        ? { type: effectiveMeta }
        : effectiveMeta && typeof effectiveMeta === "object"
          ? effectiveMeta
          : {};

    const rawType = String(
      metaObj?.type || metaObj?.reason || dateRange?.type || dateRange?.reason || ""
    ).toLowerCase().trim();

    let wantsAvail = false;
    let wantsRest = false;

    if (
      typeof metaObj?.includeAvailability === "boolean" ||
      typeof metaObj?.includeRestrictions === "boolean"
    ) {
      if (metaObj.includeAvailability) wantsAvail = true;
      if (metaObj.includeRestrictions) wantsRest = true;
    } else if (
      rawType.startsWith("reservation") ||
      rawType.startsWith("block") ||
      rawType.startsWith("maintenance") ||
      rawType.startsWith("availability") ||
      rawType.includes("ota_") ||
      rawType.includes("quarantine") ||
      rawType.includes("booking") ||
      rawType.includes("pre_reservation") ||
      rawType.includes("b2b_reservation") ||
      rawType.includes("csv_reservation") ||
      rawType.includes("flat_tag") ||
      rawType.includes("bed_type")
    ) {
      wantsAvail = true;
    } else if (
      rawType.startsWith("pricing") ||
      rawType.startsWith("restriction") ||
      rawType.startsWith("rate") ||
      rawType.startsWith("tariff")
    ) {
      wantsRest = true;
    } else {
      wantsAvail = true;
      wantsRest = true;
    }

    if (wantsAvail) {
      this.pendingNeedsAvailability = true;
      const addedAvailRanges = [];
      if (Array.isArray(metaObj?.availabilityRanges) && metaObj.availabilityRanges.length > 0) {
        for (const r of metaObj.availabilityRanges) {
          if (r?.checkinDate && r?.checkoutDate) {
            const s = String(r.checkinDate).substring(0, 10);
            const lastStay = addDays(String(r.checkoutDate).substring(0, 10), -1);
            const rangeObj = { startDate: s, endDate: lastStay < s ? s : lastStay };
            this.pendingAvailabilityRanges.push(rangeObj);
            addedAvailRanges.push(rangeObj);
          } else if (r?.startDate && r?.endDate) {
            const rangeObj = { startDate: r.startDate, endDate: r.endDate };
            this.pendingAvailabilityRanges.push(rangeObj);
            addedAvailRanges.push(rangeObj);
          }
        }
      } else {
        const rangeObj = { startDate: minDate, endDate: maxDate };
        this.pendingAvailabilityRanges.push(rangeObj);
        addedAvailRanges.push(rangeObj);
      }

      // #INS-123: Em modo V2.0 (2 Room Types), deltas de reserva/cancelamento/bloqueio precisam atualizar
      // stop_sell nos planos *_airbnb_com_cafe quando a disponibilidade cruza airbnbComCafeStopSellThreshold.
      if (!wantsRest && this.db && metaObj?.includeRestrictions !== false) {
        const chxIds = resolveChannexEntityIds(this.db);
        const airbnbThreshold = Number(this.db?.tariffSettings?.airbnbComCafeStopSellThreshold ?? 2);
        const airbnbScope = String(this.db?.tariffSettings?.airbnbComCafeStopSellScope || "category").toLowerCase().trim();
        const airbnbGuardPlans = ["queen_airbnb_com_cafe", "twin_airbnb_com_cafe"].filter((k) =>
          Boolean(chxIds.ratePlanIds?.[k])
        );
        if (chxIds.isTwoRoomTypes && airbnbGuardPlans.length > 0 && Number.isFinite(airbnbThreshold) && airbnbThreshold > 0) {
          if (!this._lastAirbnbStopSellState) {
            this._lastAirbnbStopSellState = new Map();
          }
          for (const rng of addedAvailRanges) {
            const nightsInRange = getNightsList(rng.startDate, rng.endDate);
            for (const night of nightsInRange) {
              const catAvail = calculateCanonicalAvailabilityByCategory(this.db, night);
              const plansToPush = [];
              for (const planKey of airbnbGuardPlans) {
                const isTwin = planKey.startsWith("twin_");
                const freeCount =
                  airbnbScope === "total"
                    ? Number(catAvail.totalFree ?? 0)
                    : (isTwin ? Number(catAvail.twin ?? 0) : Number(catAvail.queen ?? 0));
                const nextStopSell = freeCount <= airbnbThreshold || (isTwin && Boolean(catAvail.twinClosed));
                const stateKey = `${planKey}|${night}`;
                const prevStopSell = this._lastAirbnbStopSellState.get(stateKey);
                // Empurra stop_sell quando: fecha (<= threshold), cruza zona de fronteira (threshold + 1 -> reabertura),
                // ou muda em relação ao último estado conhecido em memória.
                const crossedBoundary =
                  nextStopSell ||
                  prevStopSell === true ||
                  (prevStopSell !== undefined && prevStopSell !== nextStopSell) ||
                  freeCount === airbnbThreshold + 1;
                this._lastAirbnbStopSellState.set(stateKey, nextStopSell);
                if (crossedBoundary) {
                  plansToPush.push(planKey);
                }
              }
              if (plansToPush.length > 0) {
                this.pendingNeedsRestrictions = true;
                this.pendingRestrictionSegments.push({
                  startDate: night,
                  endDate: night,
                  planIds: plansToPush,
                  fields: ["stop_sell"]
                });
              }
            }
          }
        }
      }
    }

    if (wantsRest) {
      this.pendingNeedsRestrictions = true;
      const topFields = Array.isArray(metaObj?.fields) && metaObj.fields.length > 0 ? metaObj.fields : undefined;
      if (Array.isArray(metaObj?.restrictionSegments) && metaObj.restrictionSegments.length > 0) {
        for (const seg of metaObj.restrictionSegments) {
          const s = seg?.startDate || seg?.date || minDate;
          const e = seg?.endDate || seg?.date || maxDate;
          if (!s || !e) continue;
          const segPlans =
            Array.isArray(seg?.planIds) && seg.planIds.length > 0
              ? seg.planIds
              : seg?.planId && seg.planId !== "all"
                ? [seg.planId]
                : ["sem_cafe", "com_cafe"];
          const segFields =
            Array.isArray(seg?.fields) && seg.fields.length > 0
              ? seg.fields
              : topFields;
          this.pendingRestrictionSegments.push({
            startDate: s,
            endDate: e,
            planIds: segPlans,
            ...(segFields ? { fields: segFields } : {})
          });
        }
      } else {
        const validPlanId = (p) =>
          p === "sem_cafe" || p === "com_cafe" || ALL_SIX_RATE_PLAN_KEYS.includes(p);
        const resolvedPlanIds =
          Array.isArray(metaObj?.planIds) && metaObj.planIds.length > 0
            ? metaObj.planIds.filter(validPlanId)
            : metaObj?.planId && validPlanId(metaObj.planId)
              ? [metaObj.planId]
              : ["sem_cafe", "com_cafe"];
        this.pendingRestrictionSegments.push({
          startDate: minDate,
          endDate: maxDate,
          planIds: resolvedPlanIds.length > 0 ? resolvedPlanIds : ["sem_cafe", "com_cafe"],
          ...(topFields ? { fields: topFields } : {})
        });
      }
    }

    this.pendingMinDate = this.pendingMinDate
      ? (minDate < this.pendingMinDate ? minDate : this.pendingMinDate)
      : minDate;
    this.pendingMaxDate = this.pendingMaxDate
      ? (maxDate > this.pendingMaxDate ? maxDate : this.pendingMaxDate)
      : maxDate;

    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
    }

    if (!this.maxWaitTimer) {
      this.maxWaitTimer = setTimeout(() => {
        this.flushIncrementalSync().catch((err) => {
          console.warn("[ARI Sync] Falha em flushIncrementalSync assíncrono:", err.message);
        });
      }, this.maxWaitMs);
      if (this.maxWaitTimer?.unref) this.maxWaitTimer.unref();
    }

    this.debounceTimer = setTimeout(() => {
      this.flushIncrementalSync().catch((err) => {
        console.warn("[ARI Sync] Falha em flushIncrementalSync assíncrono:", err.message);
      });
    }, this.debounceMs);
    if (this.debounceTimer?.unref) this.debounceTimer.unref();

    return {
      scheduled: true,
      minDate: this.pendingMinDate,
      maxDate: this.pendingMaxDate,
      includeAvailability: this.pendingNeedsAvailability,
      includeRestrictions: this.pendingNeedsRestrictions
    };
  }

  requestIncrementalPush(mutationInfo = {}) {
    return this.triggerIncrementalSync(mutationInfo, mutationInfo);
  }

  /**
   * Flushes the pending debounced incremental bounding interval.
   * Supports both Channex v1 (when activeProvider === "channex") and WBP.
   */
  async flushIncrementalSync() {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    if (this.maxWaitTimer) {
      clearTimeout(this.maxWaitTimer);
      this.maxWaitTimer = null;
    }

    if (!this.pendingMinDate || !this.pendingMaxDate) {
      return { flushed: false, reason: "no_pending_dates" };
    }

    const minDate = this.pendingMinDate;
    const maxDate = this.pendingMaxDate;
    const hasSpecificTarget = this.pendingNeedsAvailability || this.pendingNeedsRestrictions;
    const includeAvailability = hasSpecificTarget ? Boolean(this.pendingNeedsAvailability) : true;
    const includeRestrictions = hasSpecificTarget ? Boolean(this.pendingNeedsRestrictions) : true;
    const availabilityRanges = this.pendingAvailabilityRanges.slice();
    const restrictionSegments = this.pendingRestrictionSegments.slice();

    this.pendingMinDate = null;
    this.pendingMaxDate = null;
    this.pendingNeedsAvailability = false;
    this.pendingNeedsRestrictions = false;
    this.pendingAvailabilityRanges = [];
    this.pendingRestrictionSegments = [];

    const mode = getIntegrationMode(this.db);
    if (mode === WBP_MODES.OFF) {
      return { flushed: false, skipped: true, reason: "integration_off" };
    }

    const blocks = this.generateAriBlocks(minDate, maxDate, { contiguous: false });

    if (mode === WBP_MODES.OBSERVE) {
      this.lastSyncTimestamp = new Date().toISOString();
      return {
        flushed: true,
        mode: "observe",
        minDate,
        maxDate,
        includeAvailability,
        includeRestrictions,
        blocksCount: blocks.length
      };
    }

    const activeProvider = getActiveProvider(this.db);
    const channexCfg = getChannexConfig(this.db);
    const shouldPushChannex = Boolean(
      this.channexClient?.apiKey || channexCfg.apiKey || this.explicitChannexClient
    );
    const isChannexOnly =
      activeProvider === "channex" &&
      shouldPushChannex &&
      !(this.explicitWbpClient && !this.explicitChannexClient);

    const guid = crypto.randomUUID();
    try {
      let channexResult = null;
      if (shouldPushChannex) {
        try {
          channexResult = await this.performChannexDeltaSync(minDate, maxDate, {
            trigger: "debounced_incremental",
            includeAvailability,
            includeRestrictions,
            availabilityRanges: availabilityRanges.length > 0 ? availabilityRanges : undefined,
            restrictionSegments: restrictionSegments.length > 0 ? restrictionSegments : undefined
          });
        } catch (chxErr) {
          if (isChannexOnly) throw chxErr;
          console.warn("[Channex ARI Sync] Aviso durante delta incremental:", chxErr.message);
        }
      }

      if (isChannexOnly) {
        this.lastSyncTimestamp = new Date().toISOString();
        if (this.persistentAlertSent) {
          this.triggerRecoveryAlert();
          this.persistentAlertSent = false;
        }
        this.failureStartTime = null;

        return {
          flushed: true,
          success: Boolean(channexResult?.success),
          provider: "channex",
          mode: "auto",
          guid,
          minDate,
          maxDate,
          includeAvailability,
          includeRestrictions,
          blocksCount: blocks.length,
          channexResult
        };
      }

      const res = await this.client.sendARIUpdate(
        {
          currency: "BRL",
          Inventory: blocks
        },
        { guid }
      );

      this.lastSyncTimestamp = new Date().toISOString();

      if (this.persistentAlertSent) {
        this.triggerRecoveryAlert();
        this.persistentAlertSent = false;
      }
      this.failureStartTime = null;

      return {
        flushed: true,
        success: true,
        mode: "auto",
        guid: res.guid || guid,
        minDate,
        maxDate,
        includeAvailability,
        includeRestrictions,
        blocksCount: blocks.length,
        channexResult
      };
    } catch (err) {
      this.handleSyncFailure(err, minDate, maxDate);
      throw err;
    }
  }

  handleSyncFailure(err, minDate, maxDate) {
    if (!this.failureStartTime) {
      this.failureStartTime = Date.now();
    }

    this.pendingDirtyIntervals.push({
      minDate,
      maxDate,
      error: err.message,
      timestamp: Date.now()
    });

    const elapsedMs = Date.now() - this.failureStartTime;

    if (elapsedMs >= this.alertThresholdMs && !this.persistentAlertSent) {
      this.triggerPersistentFailureAlert(err, elapsedMs);
      this.persistentAlertSent = true;
    }
  }

  triggerPersistentFailureAlert(err, elapsedMs) {
    const elapsedMinutes = Math.round(elapsedMs / 60000);
    const alertPayload = {
      type: "persistent_failure",
      severity: "critical",
      elapsedMinutes,
      error: err.message,
      timestamp: new Date().toISOString()
    };

    if (this.onAlert) {
      this.onAlert(alertPayload);
    }
  }

  triggerRecoveryAlert() {
    const alertPayload = {
      type: "recovery",
      severity: "info",
      message: "Sincronização ARI restabelecida.",
      timestamp: new Date().toISOString()
    };

    if (this.onAlert) {
      this.onAlert(alertPayload);
    }
  }

  getStatus() {
    const availLimit = this.checkChannexRateLimit("availability");
    const restLimit = this.checkChannexRateLimit("restrictions");
    return {
      lastSyncTimestamp: this.lastSyncTimestamp,
      lastSyncResult: this.lastSyncResult,
      mode: getIntegrationMode(this.db),
      pendingMinDate: this.pendingMinDate,
      pendingMaxDate: this.pendingMaxDate,
      isPending: Boolean(this.debounceTimer || this.maxWaitTimer),
      dirtyIntervalsCount: this.pendingDirtyIntervals.length,
      failureStartTime: this.failureStartTime,
      persistentAlertSent: this.persistentAlertSent,
      channexRateLimits: {
        availability: availLimit,
        restrictions: restLimit
      },
      channexTaskLogsCount: Array.isArray(this.db?.channexTaskLogs) ? this.db.channexTaskLogs.length : 0
    };
  }

  getSyncStatus() {
    return this.getStatus();
  }
}

export const ARISynchronizer = WbpAriSynchronizer;

let singletonSynchronizer = null;

export function getAriSynchronizer(db, options = {}) {
  if (!singletonSynchronizer || options.forceNew) {
    singletonSynchronizer = new WbpAriSynchronizer({ db, ...options });
  } else if (db && !singletonSynchronizer.db) {
    singletonSynchronizer.db = db;
  }
  return singletonSynchronizer;
}

export function notifyPmsMutation(db, mutationInfo = {}) {
  const mode = getIntegrationMode(db);
  if (mode === WBP_MODES.OFF) {
    return null;
  }

  let minDate = mutationInfo.minDate || mutationInfo.startDate || mutationInfo.checkinDate;
  let maxDate = mutationInfo.maxDate || mutationInfo.endDate || mutationInfo.checkoutDate;

  if (mutationInfo.checkinDate && mutationInfo.checkoutDate) {
    minDate = mutationInfo.checkinDate;
    const lastStay = addDays(mutationInfo.checkoutDate, -1);
    maxDate = lastStay < minDate ? minDate : lastStay;
  }

  if ((!minDate || !maxDate) && Array.isArray(mutationInfo.availabilityRanges) && mutationInfo.availabilityRanges.length > 0) {
    for (const r of mutationInfo.availabilityRanges) {
      let s = null;
      let e = null;
      if (r?.checkinDate && r?.checkoutDate) {
        s = String(r.checkinDate).substring(0, 10);
        const lastStay = addDays(String(r.checkoutDate).substring(0, 10), -1);
        e = lastStay < s ? s : lastStay;
      } else if (r?.startDate && r?.endDate) {
        s = String(r.startDate).substring(0, 10);
        e = String(r.endDate).substring(0, 10);
      }
      if (s && (!minDate || s < minDate)) minDate = s;
      if (e && (!maxDate || e > maxDate)) maxDate = e;
    }
  }

  if ((!minDate || !maxDate) && Array.isArray(mutationInfo.restrictionSegments) && mutationInfo.restrictionSegments.length > 0) {
    for (const seg of mutationInfo.restrictionSegments) {
      const s = seg?.startDate || seg?.date;
      const e = seg?.endDate || seg?.date || s;
      if (s && (!minDate || s < minDate)) minDate = s;
      if (e && (!maxDate || e > maxDate)) maxDate = e;
    }
  }

  if (!minDate || !maxDate) return null;

  const synchronizer = getAriSynchronizer(db);
  return synchronizer.triggerIncrementalSync({ minDate, maxDate }, mutationInfo);
}

// ── Daily 10:59:30 / 11:00:00 BRT Same-Day Twin Cutoff Scheduler ─────────────

let _twinCutoffSchedulerTimer = null;

/**
 * Executes a single phase of the daily same-day Twin cutoff ONLY for `todayBrasilia`:
 * - phase === "close_twin" (10:59:30 BRT): sets Flat 2 Solteiro availability = 0 + stop_sell = true + closed_to_arrival = true
 *   while preserving pre-transfer Flat Queen availability.
 * - phase === "transfer_queen" (11:00:00 BRT): keeps Flat 2 Solteiro = 0 and transfers 100% of free flats
 *   (including convertible Twins) to Flat Queen.
 *
 * @param {object} db
 * @param {"close_twin" | "transfer_queen"} phase
 * @param {object} [options]
 * @returns {Promise<object>}
 */
export async function runTwinCutoffStep(db, phase, options = {}) {
  if (phase !== "close_twin" && phase !== "transfer_queen") {
    throw new Error(`Fase de corte Twin inválida: '${phase}'. Use 'close_twin' ou 'transfer_queen'.`);
  }

  const brNow = getBrasiliaDateTime(options.nowBrasilia || new Date());
  const todayBrasilia = options.todayBrasilia || brNow.dateStr;
  const twinCutoffHour = Number(
    options.twinCutoffHour ?? db?.tariffSettings?.twinCutoffHour ?? 11
  );

  // Anchor synthetic Brasília clock to todayBrasilia so dateStr === todayBrasilia always holds in tests
  const effectiveNowBrasilia =
    options.nowBrasilia ||
    {
      dateStr: todayBrasilia,
      hours: phase === "close_twin" ? Math.max(0, twinCutoffHour - 1) : twinCutoffHour,
      minutes: phase === "close_twin" ? 59 : 0,
      seconds: phase === "close_twin" ? 30 : 0
    };

  const categoryAvailability = calculateCanonicalAvailabilityByCategory(db, todayBrasilia, {
    nowBrasilia: effectiveNowBrasilia,
    twinCutoffHour,
    cutoffPhase: phase
  });

  const mode = getIntegrationMode(db);
  if (mode === WBP_MODES.OFF && !options.bypassSwitch) {
    return {
      executed: false,
      skipped: true,
      reason: "integration_off",
      phase,
      date: todayBrasilia,
      categoryAvailability,
      availabilityValues: [],
      restrictionsValues: []
    };
  }

  const ids = resolveChannexEntityIds(db);
  const availOpts = {
    nowBrasilia: effectiveNowBrasilia,
    twinCutoffHour,
    cutoffPhase: phase,
    contiguous: true
  };
  const availabilityValues = buildChannexAvailabilityValues(todayBrasilia, todayBrasilia, db, availOpts);

  let restrictionsValues = [];
  if (phase === "close_twin" && ids.isTwoRoomTypes) {
    const twinPlanKeys = ["twin_sem_cafe", "twin_com_cafe", "twin_airbnb_com_cafe"].filter(
      (k) => Boolean(ids.ratePlanIds?.[k])
    );
    if (twinPlanKeys.length > 0) {
      restrictionsValues = buildChannexRestrictionsValues(todayBrasilia, todayBrasilia, db, {
        nowBrasilia: effectiveNowBrasilia,
        twinCutoffHour,
        cutoffPhase: "close_twin",
        planIds: twinPlanKeys,
        fields: ["stop_sell", "closed_to_arrival"]
      });
    }
  }

  if (mode === WBP_MODES.OBSERVE && !options.bypassSwitch) {
    return {
      executed: true,
      mode: "observe",
      phase,
      date: todayBrasilia,
      categoryAvailability,
      availabilityValues,
      restrictionsValues,
      syncResult: null
    };
  }

  const sync = options.synchronizer || getAriSynchronizer(db);
  const activeClient = options.channexClient || sync?.channexClient;
  const reqOpts = { bypassSwitch: Boolean(options.bypassSwitch) };

  let availabilityTaskIds = [];
  let restrictionsTaskIds = [];

  if (activeClient && availabilityValues.length > 0) {
    const availRes = await activeClient.updateAvailability(availabilityValues, reqOpts);
    availabilityTaskIds = availRes?.taskIds || [];
    if (sync && typeof sync.recordChannexTaskLog === "function") {
      sync.recordChannexTaskLog({
        endpoint: "availability",
        taskIds: availabilityTaskIds,
        valuesCount: availabilityValues.length,
        dateFrom: todayBrasilia,
        dateTo: todayBrasilia,
        trigger: `twin_cutoff_${phase}`,
        status: "success"
      });
    }
  }

  if (activeClient && restrictionsValues.length > 0) {
    const restRes = await activeClient.updateRestrictions(restrictionsValues, reqOpts);
    restrictionsTaskIds = restRes?.taskIds || [];
    if (sync && typeof sync.recordChannexTaskLog === "function") {
      sync.recordChannexTaskLog({
        endpoint: "restrictions",
        taskIds: restrictionsTaskIds,
        valuesCount: restrictionsValues.length,
        dateFrom: todayBrasilia,
        dateTo: todayBrasilia,
        trigger: `twin_cutoff_${phase}`,
        status: "success",
        warnings: restRes?.warnings || []
      });
    }
  }

  if (db) {
    if (!db.wbpState) db.wbpState = {};
    if (!db.wbpState.twinCutoffLastRun) db.wbpState.twinCutoffLastRun = {};
    db.wbpState.twinCutoffLastRun[phase] = todayBrasilia;
    db.wbpState.twinCutoffLastRun.updatedAt = new Date().toISOString();
  }

  if (typeof options.saveDatabase === "function") {
    try {
      await Promise.resolve(options.saveDatabase(`twin_cutoff_${phase}`));
    } catch (_) {}
  }

  return {
    executed: true,
    mode,
    phase,
    date: todayBrasilia,
    categoryAvailability,
    availabilityValues,
    restrictionsValues,
    syncResult: {
      availabilityTaskIds,
      restrictionsTaskIds
    }
  };
}

/**
 * Starts the daily Brasília (America/Sao_Paulo) Twin cutoff scheduler:
 * - 10:59:30 BRT: executes `close_twin` (zeroes Flat 2 Solteiro + stop_sell/CTA for today)
 * - 11:00:00 BRT: executes `transfer_queen` (transfers 100% of free flats to Flat Queen for today)
 *
 * @param {object} db
 * @param {object} [options]
 * @returns {{ stop: () => void, tick: (nowOverride?: Date|string|object) => Promise<object> }}
 */
export function startTwinCutoffScheduler(db, options = {}) {
  if (_twinCutoffSchedulerTimer && !options.forceNew) {
    clearInterval(_twinCutoffSchedulerTimer);
    _twinCutoffSchedulerTimer = null;
  }

  let inProgress = false;
  const runState = {
    lastCloseTwinDate: db?.wbpState?.twinCutoffLastRun?.close_twin || null,
    lastTransferQueenDate: db?.wbpState?.twinCutoffLastRun?.transfer_queen || null
  };

  const tick = async (nowOverride = null) => {
    if (inProgress) return { skipped: true, reason: "in_progress" };
    if (!isWbpEnabled(db) && !options.bypassSwitch) {
      return { skipped: true, reason: "integration_off" };
    }

    const brNow = getBrasiliaDateTime(nowOverride || new Date());
    const todayBrasilia = brNow.dateStr;
    const twinCutoffHour = Number(
      options.twinCutoffHour ?? db?.tariffSettings?.twinCutoffHour ?? 11
    );
    const cutoffSec = Math.max(0, Math.min(24, twinCutoffHour)) * 3600;
    const closeTwinStartSec = Math.max(0, cutoffSec - 30);

    inProgress = true;
    try {
      const results = [];
      if (
        brNow.totalSecondsOfDay >= closeTwinStartSec &&
        brNow.totalSecondsOfDay < cutoffSec &&
        runState.lastCloseTwinDate !== todayBrasilia
      ) {
        const res = await runTwinCutoffStep(db, "close_twin", {
          ...options,
          nowBrasilia: brNow,
          todayBrasilia,
          twinCutoffHour
        });
        runState.lastCloseTwinDate = todayBrasilia;
        results.push(res);
      } else if (
        brNow.totalSecondsOfDay >= cutoffSec &&
        runState.lastTransferQueenDate !== todayBrasilia
      ) {
        if (runState.lastCloseTwinDate !== todayBrasilia) {
          const closeRes = await runTwinCutoffStep(db, "close_twin", {
            ...options,
            nowBrasilia: brNow,
            todayBrasilia,
            twinCutoffHour
          });
          runState.lastCloseTwinDate = todayBrasilia;
          results.push(closeRes);
        }
        const transferRes = await runTwinCutoffStep(db, "transfer_queen", {
          ...options,
          nowBrasilia: brNow,
          todayBrasilia,
          twinCutoffHour
        });
        runState.lastTransferQueenDate = todayBrasilia;
        results.push(transferRes);
      }
      return { checkedAt: brNow, results };
    } finally {
      inProgress = false;
    }
  };

  const shouldRegisterTimer = (!isTestEnv() || options.allowInTest === true) && options.noTimer !== true;
  if (shouldRegisterTimer) {
    const intervalMs = Math.max(1000, Number(options.intervalMs || 10000));
    _twinCutoffSchedulerTimer = setInterval(() => {
      tick().catch((err) => {
        console.warn("[Twin Cutoff Scheduler] Erro no tick diário:", err?.message || err);
      });
    }, intervalMs);
    if (_twinCutoffSchedulerTimer?.unref) {
      _twinCutoffSchedulerTimer.unref();
    }
  }

  return {
    tick,
    stop: () => {
      if (_twinCutoffSchedulerTimer) {
        clearInterval(_twinCutoffSchedulerTimer);
        _twinCutoffSchedulerTimer = null;
      }
    }
  };
}

export function stopTwinCutoffScheduler() {
  if (_twinCutoffSchedulerTimer) {
    clearInterval(_twinCutoffSchedulerTimer);
    _twinCutoffSchedulerTimer = null;
  }
}
