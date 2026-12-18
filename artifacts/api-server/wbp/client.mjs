import crypto from "node:crypto";
import https from "node:https";
import { getWbpConfig, getChannexConfig, updateChannexConfig, getIntegrationMode, WBP_MODES, isTestEnv } from "./config.mjs";
import { getCanonicalFlats, isConvertibleTwinFlat } from "./availability.mjs";

/**
 * Computes exact gross-up markup percent needed to net 100% after an OTA commission.
 * Example: 15% commission -> 17.65%; 16% -> 19.05%; 18% -> 21.95%.
 * Accepts either percentage (15) or decimal (0.15).
 *
 * @param {number} commissionPct
 * @returns {number}
 */
export function calculateGrossUpPercent(commissionPct = 15) {
  const raw = Number(commissionPct);
  if (!Number.isFinite(raw) || raw <= 0) return 0;
  const dec = raw >= 1 ? raw / 100 : raw;
  if (dec >= 1) return 0;
  return Number((((1 / (1 - dec)) - 1) * 100).toFixed(2));
}

/**
 * Builds chained Channex `settings.derived_option.rate` rules for Booking.com / OTA channels.
 * Example (Booking #1 13017905, 15% comm + 17.65% Genius):
 *   [["increase_by_percent", "17.65"], ["increase_by_percent", "17.65"]]
 * Example (Booking #2 7534145, 18% comm, 0% Genius):
 *   [["increase_by_percent", "21.95"]]
 *
 * @param {object} [params]
 * @param {number} [params.commissionPct=15]
 * @param {number} [params.geniusMarkupPct=17.65]
 * @returns {Array<[string, string]>}
 */
export function buildBookingChannelDerivedRateRules({ commissionPct = 15, geniusMarkupPct = 17.65 } = {}) {
  const rules = [];
  const commGrossUp = calculateGrossUpPercent(commissionPct);
  if (commGrossUp > 0) {
    rules.push(["increase_by_percent", commGrossUp.toFixed(2)]);
  }
  const rawGenius = Number(geniusMarkupPct ?? 0);
  if (Number.isFinite(rawGenius) && rawGenius > 0) {
    const geniusPctVal = rawGenius < 1 ? rawGenius * 100 : rawGenius;
    rules.push(["increase_by_percent", Number(geniusPctVal).toFixed(2)]);
  }
  return rules;
}

/**
 * Pure helper that computes Airbnb listing pricing_settings & availability_settings payloads
 * for Sem Café, Com Café, and Twin listings:
 * - Sem Café: Cleaning Fee = Math.ceil(cleaningNet / (1 - comm)) (50 -> 62 @ 18.21%), Pet = Math.ceil(petNet / (1 - comm)) (40 -> 49 @ 18.21%), 2 guests included, 0 extra.
 * - Com Café: Cleaning Fee = 0, Pet = 49, 1 guest included (when extra > 0), 2nd guest = Math.max(minExtraGuestBrl, Math.ceil(comCafeExtraGuestNet / (1 - comm))).
 * - Twin listings: booking_lead_time = 24 - twinCutoffHour (13h for 11:00 BRT) + allow_rtb_below_booking_lead_time = false.
 * - Weekly & Monthly discounts strictly 0% / 0% (factors 1 / 1).
 *
 * @param {object} [params]
 * @returns {{ summary: object, listings: Array<object> }}
 */
export function computeAirbnbListingFeesPayload({
  semCafeListingIds = [],
  comCafeListingIds = [],
  twinListingIds = [],
  cleaningNet = 50,
  petNet = 40,
  comCafeExtraGuestNet = 20,
  airbnbCommissionPct = 18.21,
  minExtraGuestBrl = 30,
  twinCutoffHour = 11
} = {}) {
  const rawComm = Number(airbnbCommissionPct ?? 18.21);
  const commDec = Number.isFinite(rawComm) && rawComm > 0 ? (rawComm >= 1 ? rawComm / 100 : rawComm) : 0.1821;
  const keepRatio = Math.max(0.01, 1 - commDec);

  const cleaningGrossSemCafe = Number(cleaningNet) > 0 ? Math.ceil(Number(cleaningNet) / keepRatio) : 0;
  const cleaningGrossComCafe = 0;
  const petGross = Number(petNet) > 0 ? Math.ceil(Number(petNet) / keepRatio) : 0;
  const extraNet = Math.max(0, Number(comCafeExtraGuestNet ?? 20));
  const minExtra = Math.max(0, Number(minExtraGuestBrl ?? 30));
  const extraGuestGrossComCafe = extraNet > 0 ? Math.max(minExtra, Math.ceil(extraNet / keepRatio)) : 0;
  const twinLeadTimeHours = Math.max(0, Math.min(24, 24 - Number(twinCutoffHour ?? 11)));

  const semSet = new Set((Array.isArray(semCafeListingIds) ? semCafeListingIds : []).map(String).filter(Boolean));
  const comSet = new Set((Array.isArray(comCafeListingIds) ? comCafeListingIds : []).map(String).filter(Boolean));
  const twinSet = new Set((Array.isArray(twinListingIds) ? twinListingIds : []).map(String).filter(Boolean));

  const allListingIds = Array.from(new Set([...semSet, ...comSet, ...twinSet]));
  const listings = allListingIds.map((listingId) => {
    const isComCafe = comSet.has(listingId);
    const isTwin = twinSet.has(listingId);

    const pricing_settings = {
      cleaning_fee: isComCafe ? cleaningGrossComCafe : cleaningGrossSemCafe,
      short_term_cleaning_fee: 0,
      pet_fee: petGross,
      guests_included: isComCafe && extraNet > 0 ? 1 : 2,
      price_per_extra_person: isComCafe ? extraGuestGrossComCafe : 0,
      weekly_price_factor: 1,
      monthly_price_factor: 1,
      weekly_discount_pct: 0,
      monthly_discount_pct: 0
    };

    const availability_settings = isTwin
      ? {
          booking_lead_time: twinLeadTimeHours,
          allow_rtb_below_booking_lead_time: false
        }
      : {
          booking_lead_time: 0,
          allow_rtb_below_booking_lead_time: true
        };

    return {
      listingId,
      planType: isComCafe ? "com_cafe" : "sem_cafe",
      isTwin,
      pricing_settings,
      availability_settings
    };
  });

  return {
    summary: {
      airbnbCommissionPct: commDec,
      cleaningGrossSemCafe,
      cleaningGrossComCafe,
      petGross,
      extraGuestGrossComCafe,
      weeklyDiscountPct: 0,
      monthlyDiscountPct: 0,
      twinBookingLeadTimeHours: twinLeadTimeHours,
      twinAllowRtbBelowBookingLeadTime: false
    },
    listings
  };
}

const CHANNEX_UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Extracts `{ mappings, pricingSettings, availabilitySettings }` keyed by Airbnb `listing_id`
 * from Channex API responses (`GET /channels/:id`, `GET /channels/:id/mappings`, and/or `GET /channels/:id/action/listings`).
 *
 * @param {object} [sources]
 * @returns {{ mappings: Record<string, string>, pricingSettings: Record<string, object>, availabilitySettings: Record<string, object> }}
 */
export function extractAirbnbListingMappingDetails({
  channelResponse = null,
  mappingsResponse = null,
  actionListingsResponse = null
} = {}) {
  const map = new Map();
  const pricingSettingsMap = new Map();
  const availabilitySettingsMap = new Map();
  const isUuid = (v) => CHANNEX_UUID_REGEX.test(String(v || "").trim());

  const recordPair = (rawListingId, rawMappingId, isActive = true, existingPricingSetting = null, existingAvailabilitySetting = null) => {
    const lid = String(rawListingId ?? "").trim();
    const mid = String(rawMappingId ?? "").trim();
    if (!lid || !mid) return;
    const existing = map.get(lid);
    const shouldReplace =
      !existing ||
      (!existing.isUuid && isUuid(mid)) ||
      (!existing.isActive && isActive && isUuid(mid));
    if (shouldReplace) {
      map.set(lid, { mappingId: mid, isActive: Boolean(isActive), isUuid: isUuid(mid) });
    }
    if (existingPricingSetting && typeof existingPricingSetting === "object" && (shouldReplace || !pricingSettingsMap.has(lid))) {
      pricingSettingsMap.set(lid, { ...existingPricingSetting });
      pricingSettingsMap.set(mid, { ...existingPricingSetting });
    }
    if (existingAvailabilitySetting && typeof existingAvailabilitySetting === "object" && (shouldReplace || !availabilitySettingsMap.has(lid))) {
      availabilitySettingsMap.set(lid, { ...existingAvailabilitySetting });
      availabilitySettingsMap.set(mid, { ...existingAvailabilitySetting });
    }
  };

  const inspectEntry = (entry, fallbackKey = "") => {
    if (!entry || typeof entry !== "object") return;
    const attrs = entry.attributes && typeof entry.attributes === "object" ? entry.attributes : entry;
    const settings =
      (attrs.settings && typeof attrs.settings === "object" ? attrs.settings : null) ||
      (entry.settings && typeof entry.settings === "object" ? entry.settings : null) ||
      {};
    const rateParams =
      (attrs.rate_params && typeof attrs.rate_params === "object" ? attrs.rate_params : null) ||
      (entry.rate_params && typeof entry.rate_params === "object" ? entry.rate_params : null) ||
      {};

    const existingPricingSetting =
      (settings.pricing_setting && typeof settings.pricing_setting === "object" ? settings.pricing_setting : null) ||
      (settings.pricing_settings && typeof settings.pricing_settings === "object" ? settings.pricing_settings : null) ||
      (attrs.pricing_setting && typeof attrs.pricing_setting === "object" ? attrs.pricing_setting : null) ||
      (attrs.pricing_settings && typeof attrs.pricing_settings === "object" ? attrs.pricing_settings : null) ||
      (entry.pricing_setting && typeof entry.pricing_setting === "object" ? entry.pricing_setting : null) ||
      (entry.pricing_settings && typeof entry.pricing_settings === "object" ? entry.pricing_settings : null) ||
      null;

    const existingAvailabilitySetting =
      (settings.availability_setting && typeof settings.availability_setting === "object" ? settings.availability_setting : null) ||
      (settings.availability_settings && typeof settings.availability_settings === "object" ? settings.availability_settings : null) ||
      (attrs.availability_setting && typeof attrs.availability_setting === "object" ? attrs.availability_setting : null) ||
      (attrs.availability_settings && typeof attrs.availability_settings === "object" ? attrs.availability_settings : null) ||
      (entry.availability_setting && typeof entry.availability_setting === "object" ? entry.availability_setting : null) ||
      (entry.availability_settings && typeof entry.availability_settings === "object" ? entry.availability_settings : null) ||
      null;

    const mappingId =
      entry.mapping_id ||
      attrs.mapping_id ||
      (isUuid(entry.id) ? entry.id : "") ||
      (isUuid(attrs.id) ? attrs.id : "") ||
      (isUuid(fallbackKey) ? fallbackKey : "") ||
      "";

    const isActive = attrs.is_active !== false && entry.is_active !== false;

    if (mappingId) {
      const listingCandidates = [
        settings.listing_id,
        settings.parent_listing_id,
        attrs.listing_id,
        attrs.parent_listing_id,
        entry.listing_id,
        entry.parent_listing_id,
        rateParams.listing_id,
        rateParams.parent_listing_id,
        rateParams.room_id
      ];
      for (const cand of listingCandidates) {
        if (cand !== undefined && cand !== null && String(cand).trim() !== "") {
          recordPair(cand, mappingId, isActive, existingPricingSetting, existingAvailabilitySetting);
        }
      }
    }

    // Handle action/listings items exposing `{ id: "738341871324660878", mapping_id: "<uuid>" }` or `mappings: [...]`
    if (entry.id && !isUuid(entry.id)) {
      if (entry.mapping_id) recordPair(entry.id, entry.mapping_id, isActive, existingPricingSetting, existingAvailabilitySetting);
      if (attrs.mapping_id) recordPair(entry.id, attrs.mapping_id, isActive, existingPricingSetting, existingAvailabilitySetting);
      const subMappings = Array.isArray(entry.mappings)
        ? entry.mappings
        : (Array.isArray(attrs.mappings) ? attrs.mappings : []);
      for (const sub of subMappings) {
        const subMid = typeof sub === "string" ? sub : (sub?.id || sub?.mapping_id || "");
        if (subMid && isUuid(subMid)) {
          recordPair(entry.id, subMid, sub?.is_active !== false, existingPricingSetting, existingAvailabilitySetting);
        }
      }
    }
  };

  const inspectCollection = (col) => {
    if (!col) return;
    if (Array.isArray(col)) {
      for (const item of col) inspectEntry(item);
    } else if (typeof col === "object") {
      for (const [k, v] of Object.entries(col)) {
        if (v && typeof v === "object") {
          inspectEntry(v, k);
        } else if (typeof v === "string" && isUuid(v)) {
          recordPair(k, v, true);
        }
      }
    }
  };

  if (channelResponse) {
    const chData = channelResponse?.data || channelResponse;
    const chAttrs = chData?.attributes || chData || {};
    inspectCollection(chAttrs.rate_plans);
    inspectCollection(chAttrs.mappings);
    inspectCollection(chAttrs.known_mappings);
    inspectCollection(chAttrs.settings?.mappings);
    inspectCollection(chAttrs.settings?.rate_plans);
    inspectCollection(chAttrs.settings?.listings);
    inspectCollection(chData?.relationships?.known_mappings?.data);
    inspectCollection(chData?.relationships?.mappings?.data);
    inspectCollection(channelResponse?.included);
  }

  if (mappingsResponse) {
    const mData = mappingsResponse?.data ?? mappingsResponse;
    inspectCollection(mData);
    inspectCollection(mappingsResponse?.included);
  }

  if (actionListingsResponse) {
    const aData = actionListingsResponse?.data ?? actionListingsResponse;
    inspectCollection(Array.isArray(aData) ? aData : (aData?.listings || aData?.data || aData));
  }

  const mappings = {};
  for (const [lid, info] of map.entries()) {
    mappings[lid] = info.mappingId;
  }
  const pricingSettings = {};
  for (const [k, v] of pricingSettingsMap.entries()) {
    pricingSettings[k] = v;
  }
  const availabilitySettings = {};
  for (const [k, v] of availabilitySettingsMap.entries()) {
    availabilitySettings[k] = v;
  }
  return { mappings, pricingSettings, availabilitySettings };
}

/**
 * Extracts a map of `{ [airbnbListingId]: channexMappingUuid }` from Channex API responses
 * (`GET /channels/:id`, `GET /channels/:id/mappings`, and/or `GET /channels/:id/action/listings`).
 *
 * @param {object} [sources]
 * @returns {Record<string, string>}
 */
export function extractAirbnbListingMappingMap(sources = {}) {
  return extractAirbnbListingMappingDetails(sources).mappings;
}

export const CHANNEX_REQUIRED_MESSAGE_WEBHOOK_EVENTS = [
  "message",
  "message_thread_booking_assigned"
];

/**
 * Checks whether a Channex webhook `event_mask` covers all required event names.
 * Accepts `"*"` (wildcard) or semicolon/comma-separated event lists.
 *
 * @param {string} mask
 * @param {string[]} [requiredEvents]
 * @returns {boolean}
 */
export function webhookEventMaskIncludes(mask, requiredEvents = CHANNEX_REQUIRED_MESSAGE_WEBHOOK_EVENTS) {
  const raw = String(mask || "").trim();
  if (!raw) return false;
  const tokens = new Set(
    raw
      .split(/[;,\s]+/)
      .map((t) => t.trim().toLowerCase())
      .filter(Boolean)
  );
  if (tokens.has("*")) return true;
  return (Array.isArray(requiredEvents) ? requiredEvents : []).every((ev) =>
    tokens.has(String(ev || "").trim().toLowerCase())
  );
}

/**
 * Merges required events into an existing Channex `event_mask` without dropping existing subscriptions.
 *
 * @param {string} existingMask
 * @param {string[]} [requiredEvents]
 * @returns {string}
 */
export function mergeWebhookEventMask(existingMask, requiredEvents = CHANNEX_REQUIRED_MESSAGE_WEBHOOK_EVENTS) {
  const raw = String(existingMask || "").trim();
  if (!raw) return "*";
  const ordered = [];
  const seen = new Set();
  for (const part of raw.split(/[;,\s]+/)) {
    const clean = part.trim().toLowerCase();
    if (!clean) continue;
    if (clean === "*") return "*";
    if (!seen.has(clean)) {
      seen.add(clean);
      ordered.push(clean);
    }
  }
  for (const reqEv of Array.isArray(requiredEvents) ? requiredEvents : []) {
    const clean = String(reqEv || "").trim().toLowerCase();
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      ordered.push(clean);
    }
  }
  return ordered.join(";");
}

const channexHttpsAgent = new https.Agent({
  keepAlive: true,
  maxSockets: 10,
  autoSelectFamily: true,
  autoSelectFamilyAttemptTimeout: 400
});

/**
 * Fast Happy-Eyeballs Keep-Alive HTTPS transport for external Channex.io endpoints.
 * Avoids Node/Undici 10s IPv6/Cloudflare connect stalls on Windows/mixed stacks.
 */
function channexHttpsRequest(urlStr, { method = "GET", headers = {}, body = undefined, timeoutMs = 15000 } = {}) {
  return new Promise((resolve, reject) => {
    const parsed = new URL(urlStr);
    const reqHeaders = { ...headers };
    const bodyBuf = body !== undefined && body !== null ? Buffer.from(body, "utf8") : null;
    if (bodyBuf && !reqHeaders["Content-Length"]) {
      reqHeaders["Content-Length"] = String(bodyBuf.length);
    }

    const req = https.request(
      {
        agent: channexHttpsAgent,
        protocol: parsed.protocol,
        hostname: parsed.hostname,
        port: parsed.port || 443,
        path: `${parsed.pathname}${parsed.search}`,
        method,
        headers: reqHeaders
      },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          const status = res.statusCode || 0;
          resolve({
            ok: status >= 200 && status < 300,
            status,
            statusText: res.statusMessage || "",
            text: async () => text
          });
        });
      }
    );

    const timer = setTimeout(() => {
      const abortErr = new Error(`Channex HTTPS request timed out after ${timeoutMs}ms`);
      abortErr.name = "AbortError";
      req.destroy(abortErr);
    }, timeoutMs);

    req.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    req.on("close", () => {
      clearTimeout(timer);
    });

    if (bodyBuf) {
      req.write(bodyBuf);
    }
    req.end();
  });
}

/**
 * Custom Error class for Channex.io REST API v1 errors.
 */
export class ChannexApiError extends Error {
  constructor(message, { status = 500, code = "internal_error", path = "", method = "GET", details = null, retryable = false } = {}) {
    super(message);
    this.name = "ChannexApiError";
    this.status = status;
    this.code = code;
    this.path = path;
    this.method = method;
    this.details = details;
    this.retryable = retryable;
  }
}

/**
 * Custom Error class for WebBookingPro API errors.
 */
export class WbpApiError extends Error {
  constructor(message, { code = null, verb = "", guid = "", details = null, retryable = false } = {}) {
    super(message);
    this.name = "WbpApiError";
    this.code = code;
    this.verb = verb;
    this.guid = guid;
    this.details = details;
    this.retryable = retryable;
  }
}

/**
 * Channex.io REST API v1 Client.
 *
 * Implements outbound communication from Guest-Flow-Manager PMS to Channex.io Channel Manager.
 * Compliant with Channex REST API v1 and all 14 PMS Certification Tests.
 */
export class ChannexClient {
  /**
   * @param {object} [options]
   * @param {string} [options.baseUrl]
   * @param {string} [options.appOrigin]
   * @param {string} [options.apiKey]
   * @param {string} [options.propertyId]
   * @param {string} [options.groupId]
   * @param {string} [options.roomTypeId]
   * @param {string} [options.ratePlanSemCafeId]
   * @param {string} [options.ratePlanComCafeId]
   * @param {string} [options.currency]
   * @param {string} [options.timezone]
   * @param {number} [options.timeoutMs]
   * @param {number} [options.maxRetries]
   * @param {number} [options.backoffBaseMs]
   * @param {number} [options.rateLimitPauseMs]
   * @param {object} [options.db]
   */
  constructor(options = {}) {
    const config = getChannexConfig(options.db);
    this._explicitOptions = { ...options };
    this._bootConfig = { ...config };
    this.baseUrl = options.baseUrl || config.baseUrl;
    this.appOrigin = options.appOrigin || config.appOrigin;
    this.apiKey = options.apiKey !== undefined ? options.apiKey : config.apiKey;
    this.propertyId = options.propertyId || config.propertyId;
    this.groupId = options.groupId || config.groupId;
    this.roomTypeId = options.roomTypeId || config.roomTypeId;
    this.ratePlanSemCafeId = options.ratePlanSemCafeId || config.ratePlanSemCafeId;
    this.ratePlanComCafeId = options.ratePlanComCafeId || config.ratePlanComCafeId;
    this.currency = options.currency || config.currency;
    this.timezone = options.timezone || config.timezone;
    this.timeoutMs = options.timeoutMs || config.timeoutMs;
    this.maxRetries = options.maxRetries !== undefined ? options.maxRetries : config.maxRetries;
    this.backoffBaseMs = options.backoffBaseMs || 100;
    this.rateLimitPauseMs = options.rateLimitPauseMs !== undefined ? options.rateLimitPauseMs : config.rateLimitPauseMs;
    this.db = options.db || null;
  }

  /**
   * Dynamically resolves current configuration from this instance and getChannexConfig(this.db)
   * so that credentials/IDs loaded asynchronously by loadDatabase() or updated at runtime are always active.
   */
  _resolveConfig() {
    const live = getChannexConfig(this.db);
    const rawSaved = this.db?.settings?.channex_config || {};
    const savedEnv = String(rawSaved.environment || "").trim().toLowerCase();
    const isSavedEnvMismatched = Boolean(
      (savedEnv === "staging" || savedEnv === "production") && savedEnv !== live.environment
    );
    const saved = isSavedEnvMismatched ? {} : rawSaved;
    const isProduction = live.environment === "production";
    const sameBootEnv = this._bootConfig?.environment === live.environment;

    const isUnsafeStagingUrl = (k, val) =>
      isProduction &&
      (k === "baseUrl" || k === "appOrigin") &&
      String(val || "").includes("staging.channex.io");

    const pickUrl = (k) => {
      const isCustomized =
        Boolean(this[k]) &&
        (Boolean(this._explicitOptions?.[k]) || this[k] !== this._bootConfig?.[k]);
      if (isCustomized && !isUnsafeStagingUrl(k, this[k])) {
        return this[k];
      }
      if (saved[k] && !isUnsafeStagingUrl(k, saved[k])) {
        return saved[k];
      }
      return live[k] || (!isUnsafeStagingUrl(k, this[k]) && sameBootEnv ? this[k] : "") || "";
    };

    const pick = (k) => {
      if (saved[k]) return saved[k];
      const isCustomized =
        Boolean(this[k]) &&
        (Boolean(this._explicitOptions?.[k]) || this[k] !== this._bootConfig?.[k]);
      if (isCustomized) return this[k];
      return live[k] || (sameBootEnv ? this[k] : "") || "";
    };

    return {
      environment: live.environment,
      baseUrl: pickUrl("baseUrl"),
      appOrigin: pickUrl("appOrigin"),
      apiKey: pick("apiKey"),
      propertyId: pick("propertyId"),
      groupId: pick("groupId"),
      roomTypeId: pick("roomTypeId"),
      ratePlanSemCafeId: pick("ratePlanSemCafeId"),
      ratePlanComCafeId: pick("ratePlanComCafeId"),
      roomTypes: saved.roomTypes || live.roomTypes || null,
      ratePlans: saved.ratePlans || live.ratePlans || null,
      ratePlanOptionIds: saved.ratePlanOptionIds || live.ratePlanOptionIds || null,
      bookingSemCafeChannelId: saved.bookingSemCafeChannelId || live.bookingSemCafeChannelId || "",
      bookingComCafeChannelId: saved.bookingComCafeChannelId || live.bookingComCafeChannelId || "",
      airbnbChannelId: saved.airbnbChannelId || live.airbnbChannelId || "",
      minStayType: saved.minStayType || live.minStayType || "arrival",
      currency: pick("currency"),
      timezone: pick("timezone")
    };
  }

  /**
   * Sends a REST request to Channex API v1 with `user-api-key` authentication,
   * master switch guard, HTTP 429 rate-limit pause, and transient retry.
   *
   * @param {"GET" | "POST" | "PUT" | "DELETE"} method
   * @param {string} path - e.g. "/properties" or "/availability"
   * @param {object|null} [body]
   * @param {object} [options]
   * @param {boolean} [options.bypassSwitch]
   * @param {number} [options.rateLimitPauseMs]
   * @returns {Promise<any>}
   */
  async request(method, path, body = null, options = {}) {
    const mode = getIntegrationMode(this.db);

    if (mode === WBP_MODES.OFF && !options.bypassSwitch) {
      throw new ChannexApiError(
        "Integração Channex.io desativada (wbp_integration_mode = 'off'). Nenhuma chamada de saída permitida.",
        {
          status: 403,
          code: "integration_disabled",
          path,
          method,
          retryable: false
        }
      );
    }

    const resolvedCfg = this._resolveConfig();
    const activeBaseUrl = resolvedCfg.baseUrl || this.baseUrl;
    const activeApiKey =
      options.apiKey !== undefined && options.apiKey !== ""
        ? options.apiKey
        : resolvedCfg.apiKey || this.apiKey || "";

    const normalizedPath = path.startsWith("/") ? path : `/${path}`;
    const url = `${activeBaseUrl.replace(/\/+$/, "")}${normalizedPath}`;
    let attempt = 0;
    const maxAttempts = 1 + (options.maxRetries ?? this.maxRetries);

    while (attempt < maxAttempts) {
      attempt++;
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), options.timeoutMs ?? this.timeoutMs);

      try {
        const headers = {
          "Accept": "application/json",
          "user-api-key": activeApiKey
        };
        if (body !== null && method !== "GET") {
          headers["Content-Type"] = "application/json; charset=utf-8";
        }

        const serializedBody = body !== null && method !== "GET" ? JSON.stringify(body) : undefined;
        const effectiveTimeoutMs = options.timeoutMs ?? this.timeoutMs;
        const useFastHttps = url.startsWith("https://") && typeof options.fetch !== "function";
        const response = useFastHttps
          ? await channexHttpsRequest(url, {
              method,
              headers,
              body: serializedBody,
              timeoutMs: effectiveTimeoutMs
            })
          : await (options.fetch || fetch)(url, {
              method,
              headers,
              body: serializedBody,
              signal: controller.signal
            });

        clearTimeout(timeoutId);

        const text = await response.text();
        let data = null;
        if (text) {
          try {
            data = JSON.parse(text);
          } catch (_) {
            throw new ChannexApiError(
              `Resposta Channex não é JSON válido (HTTP ${response.status}): ${text.slice(0, 200)}`,
              {
                status: response.status,
                code: "invalid_json",
                path: normalizedPath,
                method,
                retryable: attempt < maxAttempts
              }
            );
          }
        }

        if (!response.ok || (data && data.errors)) {
          const errObj = data?.errors || {};
          const errCode = errObj.code || (response.status === 429 ? "http_too_many_requests" : "api_error");
          const errTitle = errObj.title || response.statusText || "Erro retornado pela Channex API";
          let errDetailsSuffix = "";
          if (errObj.details !== undefined && errObj.details !== null) {
            try {
              const serializedDetails =
                typeof errObj.details === "string"
                  ? errObj.details.trim()
                  : JSON.stringify(errObj.details);
              if (serializedDetails && serializedDetails !== "{}" && serializedDetails !== "[]") {
                errDetailsSuffix = ` — details: ${serializedDetails}`;
              }
            } catch (_) {}
          }
          const isRateLimit = response.status === 429 || errCode === "http_too_many_requests";
          const isServerError = response.status >= 500;
          const isRetryable = isRateLimit || isServerError;

          if (isRetryable && attempt < maxAttempts) {
            const waitMs = isRateLimit
              ? (options.rateLimitPauseMs ?? this.rateLimitPauseMs)
              : this.backoffBaseMs * Math.pow(2, attempt - 1);
            await new Promise((r) => setTimeout(r, waitMs));
            continue;
          }

          throw new ChannexApiError(`Channex Erro [${response.status} ${errCode}]: ${errTitle}${errDetailsSuffix}`, {
            status: response.status,
            code: errCode,
            path: normalizedPath,
            method,
            details: data,
            retryable: isRetryable
          });
        }

        return data;
      } catch (err) {
        clearTimeout(timeoutId);

        if (err instanceof ChannexApiError && !err.retryable) {
          throw err;
        }

        if (attempt < maxAttempts) {
          const delay = this.backoffBaseMs * Math.pow(2, attempt - 1);
          await new Promise((r) => setTimeout(r, delay));
          continue;
        }

        const isTimeout = err.name === "AbortError";
        throw new ChannexApiError(
          `Falha na requisição Channex [${method} ${normalizedPath}] após ${attempt} tentativas: ${err.message}`,
          {
            status: isTimeout ? 504 : 503,
            code: isTimeout ? "timeout" : "network_error",
            path: normalizedPath,
            method,
            details: err,
            retryable: false
          }
        );
      }
    }
  }

  // ── Properties API ───────────────────────────────────────────────────────

  async listProperties(options = {}) {
    return this.request("GET", "/properties", null, options);
  }

  async getPropertyOptions(options = {}) {
    return this.request("GET", "/properties/options", null, options);
  }

  async getProperty(propertyId = this._resolveConfig().propertyId, options = {}) {
    if (!propertyId) throw new Error("propertyId é obrigatório para getProperty.");
    return this.request("GET", `/properties/${propertyId}`, null, options);
  }

  async createProperty(property = {}, options = {}) {
    return this.request("POST", "/properties", { property }, options);
  }

  async updateProperty(propertyId, property = {}, options = {}) {
    if (!propertyId) throw new Error("propertyId é obrigatório para updateProperty.");
    return this.request("PUT", `/properties/${propertyId}`, { property }, options);
  }

  // ── Room Types API ───────────────────────────────────────────────────────

  async listRoomTypes(propertyId = this._resolveConfig().propertyId, options = {}) {
    const query = propertyId ? `?filter[property_id]=${encodeURIComponent(propertyId)}` : "";
    return this.request("GET", `/room_types${query}`, null, options);
  }

  async getRoomTypeOptions(propertyId = this._resolveConfig().propertyId, options = {}) {
    const query = propertyId ? `?filter[property_id]=${encodeURIComponent(propertyId)}` : "";
    return this.request("GET", `/room_types/options${query}`, null, options);
  }

  async createRoomType(roomType = {}, options = {}) {
    return this.request("POST", "/room_types", { room_type: roomType }, options);
  }

  async updateRoomType(roomTypeId, roomType = {}, options = {}) {
    if (!roomTypeId) throw new Error("roomTypeId é obrigatório para updateRoomType.");
    return this.request("PUT", `/room_types/${roomTypeId}`, { room_type: roomType }, options);
  }

  async deleteRoomType(roomTypeId, options = {}) {
    if (!roomTypeId) throw new Error("roomTypeId é obrigatório para deleteRoomType.");
    return this.request("DELETE", `/room_types/${roomTypeId}`, null, options);
  }

  // ── Rate Plans API ───────────────────────────────────────────────────────

  async listRatePlans(propertyId = this._resolveConfig().propertyId, options = {}) {
    const limit = Math.max(1, Number(options.limit || 100));
    const query = propertyId
      ? `?filter[property_id]=${encodeURIComponent(propertyId)}&pagination[limit]=${limit}`
      : `?pagination[limit]=${limit}`;
    return this.request("GET", `/rate_plans${query}`, null, options);
  }

  async getRatePlanOptions(propertyId = this._resolveConfig().propertyId, options = {}) {
    const query = propertyId ? `?filter[property_id]=${encodeURIComponent(propertyId)}` : "";
    return this.request("GET", `/rate_plans/options${query}`, null, options);
  }

  async createRatePlan(ratePlan = {}, options = {}) {
    return this.request("POST", "/rate_plans", { rate_plan: ratePlan }, options);
  }

  async updateRatePlan(ratePlanId, ratePlan = {}, options = {}) {
    if (!ratePlanId) throw new Error("ratePlanId é obrigatório para updateRatePlan.");
    return this.request("PUT", `/rate_plans/${ratePlanId}`, { rate_plan: ratePlan }, options);
  }

  async deleteRatePlan(ratePlanId, options = {}) {
    if (!ratePlanId) throw new Error("ratePlanId é obrigatório para deleteRatePlan.");
    return this.request("DELETE", `/rate_plans/${ratePlanId}`, null, options);
  }

  // ── 1-Click CorpFlats Inventory Auto-Setup ───────────────────────────────

  /**
   * Automatically discovers or creates the CorpFlats Soho Residence inventory on Channex:
   * - Property: "CorpFlats Soho Residence" (BRL, America/Sao_Paulo, property_type: "apart_hotel", state_length: 500)
   * - Room Type: "Flat" (count_of_rooms: 19, occ_adults: 3, default_occupancy: 2)
   * - Rate Plan 1: "Sem Café" (sell_mode: per_person, occupancies 1, 2 [primary], 3, ui_read_only: true)
   * - Rate Plan 2: "Com Café" (sell_mode: per_person, occupancies 1, 2 [primary], 3, ui_read_only: true)
   * - Optional Webhook registration when options.callbackUrl is supplied.
   *
   * @param {object} [options]
   * @returns {Promise<object>}
   */
  async autoSetupCorpFlats(options = {}) {
    const reqOpts = { ...options };
    const resolvedCfg = this._resolveConfig();
    const isProduction = resolvedCfg.environment === "production";

    const useTwoRoomTypes =
      options.twoRoomTypes === true ||
      options.mode === "two_room_types" ||
      options.multiCategory === true ||
      (options.twoRoomTypes !== false && (isProduction || Boolean(resolvedCfg.roomTypes)));

    const extraBedEnabled = Boolean(this.db?.siteConfig?.extraBedConfig?.enabled);
    const maxAdults =
      options.maxAdults != null
        ? Math.max(2, Number(options.maxAdults) || 2)
        : extraBedEnabled
          ? Math.max(2, Number(this.db?.siteConfig?.extraBedConfig?.maxGuests || 3))
          : 2;

    const seedBase = Number(this.db?.tariffSettings?.baseDailyRate || 220);
    const seedBreakfast = Number(this.db?.tariffSettings?.breakfastSurchargePerGuest ?? 20);
    const seedComCafeBase = Number(this.db?.tariffSettings?.comCafeBaseRate || (seedBase + seedBreakfast));
    const seedComCafeExtra = Number(this.db?.tariffSettings?.comCafeExtraGuestNet ?? seedBreakfast);
    const seedTwinSurcharge = Number(this.db?.tariffSettings?.twinSurchargePerNight ?? 20);
    const seedExtraBed = Number(this.db?.tariffSettings?.extraBedFee ?? 60);

    const buildRatePlanOptions = (occ1Rate, occ2Rate, occ3Rate) => {
      const opts = [
        { occupancy: 1, is_primary: false, rate: Number(occ1Rate).toFixed(2) },
        { occupancy: 2, is_primary: true, rate: Number(occ2Rate).toFixed(2) }
      ];
      if (maxAdults >= 3 && occ3Rate != null) {
        opts.push({ occupancy: 3, is_primary: false, rate: Number(occ3Rate).toFixed(2) });
      }
      return opts;
    };

    const extractOptionIds = (planObj) =>
      (Array.isArray(planObj?.attributes?.options) ? planObj.attributes.options : [])
        .map((o) => o?.id)
        .filter(Boolean);

    const resolveCallbackUrl = () => {
      if (options.callbackUrl !== undefined) {
        return String(options.callbackUrl || "").trim();
      }
      if (isTestEnv()) {
        return "";
      }
      const serverBase = String(process.env.SERVER_BASE_URL || "").trim().replace(/\/+$/, "");
      if (!serverBase) return "";
      return `${serverBase}/api/callback/channex`;
    };

    const ensurePropertyWebhook = async (targetPropertyId) => {
      const callbackUrl = resolveCallbackUrl();
      if (!callbackUrl) return null;
      const normalizedTargetUrl = callbackUrl.replace(/\/+$/, "").toLowerCase();
      try {
        const existingWhRes = await this.listWebhooks(targetPropertyId, reqOpts);
        const whList = Array.isArray(existingWhRes?.data) ? existingWhRes.data : [];
        const existingMatch = whList.find((wh) => {
          const attrs = wh?.attributes || wh || {};
          const whUrl = String(attrs.callback_url || "").trim().replace(/\/+$/, "").toLowerCase();
          const whPropId = attrs.property_id || wh?.relationships?.property?.data?.id;
          const isActive = attrs.is_active !== false;
          const sameProperty = !whPropId || whPropId === targetPropertyId;
          return isActive && sameProperty && whUrl === normalizedTargetUrl;
        });
        if (existingMatch?.id) {
          const attrs = existingMatch.attributes || existingMatch || {};
          const hasMessageEvents = webhookEventMaskIncludes(attrs.event_mask, CHANNEX_REQUIRED_MESSAGE_WEBHOOK_EVENTS);
          const hasSendData = attrs.send_data !== false;
          if (!hasMessageEvents || !hasSendData) {
            const existingSigningKeyId =
              attrs.signing_key_id ||
              existingMatch.relationships?.signing_key?.data?.id ||
              resolvedCfg.signingKeyId ||
              "";
            const keepSigned = Boolean(attrs.is_signed && existingSigningKeyId);
            const nextMask = mergeWebhookEventMask(attrs.event_mask, CHANNEX_REQUIRED_MESSAGE_WEBHOOK_EVENTS);
            try {
              await this.updateWebhook(
                existingMatch.id,
                {
                  property_id: attrs.property_id || targetPropertyId,
                  callback_url: attrs.callback_url || callbackUrl,
                  event_mask: nextMask,
                  is_active: true,
                  send_data: true,
                  request_params: attrs.request_params || {},
                  headers: attrs.headers || {},
                  ...(keepSigned ? { is_signed: true, signing_key_id: existingSigningKeyId } : {})
                },
                reqOpts
              );
            } catch (_) {}
          }
          return existingMatch.id;
        }
      } catch (_) {
        // Fall back to createWebhook if listing fails
      }
      const signingKeyId = resolvedCfg.signingKeyId || "";
      const createdWh = await this.createWebhook(
        {
          property_id: targetPropertyId,
          callback_url: callbackUrl,
          event_mask: options.eventMask || "*",
          is_active: true,
          send_data: true,
          request_params: {},
          headers: {},
          ...(signingKeyId ? { is_signed: true, signing_key_id: signingKeyId } : {})
        },
        reqOpts
      );
      return createdWh?.data?.id || null;
    };

    // 1. Property
    let propertyId = resolvedCfg.propertyId || (isProduction ? "" : this.propertyId);
    let groupId = resolvedCfg.groupId || (isProduction ? "" : this.groupId);
    const existingProps = await this.getPropertyOptions(reqOpts);
    const propList = existingProps?.data || [];
    const foundProp = propList.find(
      (p) =>
        (propertyId && p.id === propertyId) ||
        (p.attributes?.title || "").toLowerCase().includes("corpflats")
    );
    if (foundProp) {
      propertyId = foundProp.id;
      if (Array.isArray(foundProp.attributes?.group_ids) && foundProp.attributes.group_ids[0]) {
        groupId = foundProp.attributes.group_ids[0];
      }
    } else {
      propertyId = "";
    }

    if (!propertyId) {
      const createdProp = await this.createProperty(
        {
          title: "CorpFlats Soho Residence",
          currency: resolvedCfg.currency || this.currency || "BRL",
          country: "BR",
          state: "RJ",
          city: "Campos dos Goytacazes",
          address: "Soho Residence",
          zip_code: "28010-140",
          timezone: resolvedCfg.timezone || this.timezone || "America/Sao_Paulo",
          property_type: "apart_hotel",
          meta: {
            pms: "Guest-Flow-Manager",
            property_code: "CORPFLATS-SOHO"
          },
          settings: {
            allow_availability_autoupdate_on_confirmation: true,
            allow_availability_autoupdate_on_modification: false,
            allow_availability_autoupdate_on_cancellation: false,
            min_stay_type: "arrival",
            state_length: 500
          }
        },
        reqOpts
      );
      propertyId = createdProp?.data?.id;
      const createdGroup = createdProp?.data?.relationships?.groups?.data?.[0]?.id;
      if (createdGroup) {
        groupId = createdGroup;
      }
    }

    // 2. Two Room Types (Flat Queen + Flat 2 Solteiro) + 6 Rate Plans Mode (V2.0 Production)
    if (useTwoRoomTypes) {
      const flats = getCanonicalFlats(this.db);
      const totalFlatsCount = Math.max(1, flats.length || 19);
      const convertibleCount = Math.max(1, flats.filter((f) => isConvertibleTwinFlat(f)).length || 10);

      const existingRooms = await this.getRoomTypeOptions(propertyId, reqOpts);
      const roomList = existingRooms?.data || [];

      const findOrCreateRoomType = async ({ existingId, title, code, countOfRooms }) => {
        const titleLower = title.toLowerCase();
        const found = roomList.find(
          (r) =>
            (existingId && r.id === existingId) ||
            (r.attributes?.title || "").toLowerCase() === titleLower
        );
        if (found) return found.id;
        const created = await this.createRoomType(
          {
            property_id: propertyId,
            title,
            count_of_rooms: countOfRooms,
            occ_adults: maxAdults,
            occ_children: extraBedEnabled ? 1 : 0,
            occ_infants: 1,
            default_occupancy: 2,
            room_kind: "room",
            meta: {
              pms: "Guest-Flow-Manager",
              room_code: code
            }
          },
          reqOpts
        );
        return created?.data?.id;
      };

      const queenRtId = await findOrCreateRoomType({
        existingId: resolvedCfg.roomTypes?.flat_queen?.roomTypeId || "",
        title: "Flat Queen",
        code: "flat_queen",
        countOfRooms: totalFlatsCount
      });
      const twinRtId = await findOrCreateRoomType({
        existingId: resolvedCfg.roomTypes?.flat_twin?.roomTypeId || "",
        title: "Flat 2 Solteiro",
        code: "flat_twin",
        countOfRooms: convertibleCount
      });

      let fullRateList = [];
      try {
        const listedRates = await this.listRatePlans(propertyId, reqOpts);
        fullRateList = listedRates?.data || [];
      } catch (_) {
        const existingRates = await this.getRatePlanOptions(propertyId, reqOpts);
        fullRateList = existingRates?.data || [];
      }

      const findOrCreateRatePlan = async ({ existingId, roomTypeId: rtId, title, mealType, planCode, occ1, occ2, occ3 }) => {
        const titleLower = String(title || "").trim().toLowerCase();
        const found = fullRateList.find((rp) => {
          if (existingId && rp.id === existingId) return true;
          const rpRtId = rp?.attributes?.room_type_id || rp?.relationships?.room_type?.data?.id || "";
          const rpTitleLower = String(rp?.attributes?.title || "").trim().toLowerCase();
          return rpTitleLower === titleLower && (!rpRtId || rpRtId === rtId);
        });
        if (found) {
          return { id: found.id, optionIds: extractOptionIds(found) };
        }
        const created = await this.createRatePlan(
          {
            property_id: propertyId,
            room_type_id: rtId,
            title,
            sell_mode: "per_person",
            rate_mode: "manual",
            currency: resolvedCfg.currency || this.currency || "BRL",
            meal_type: mealType,
            ui_read_only: true,
            meta: {
              pms: "Guest-Flow-Manager",
              plan_code: planCode
            },
            options: buildRatePlanOptions(occ1, occ2, occ3)
          },
          reqOpts
        );
        return {
          id: created?.data?.id,
          optionIds: extractOptionIds(created?.data)
        };
      };

      const savedRps = resolvedCfg.ratePlans || {};
      const qSem = await findOrCreateRatePlan({
        existingId: savedRps.queen_sem_cafe || resolvedCfg.roomTypes?.flat_queen?.ratePlans?.sem_cafe || "",
        roomTypeId: queenRtId,
        title: "Flat Queen - Sem Café",
        mealType: "none",
        planCode: "queen_sem_cafe",
        occ1: seedBase,
        occ2: seedBase,
        occ3: seedBase + seedExtraBed
      });
      const qCom = await findOrCreateRatePlan({
        existingId: savedRps.queen_com_cafe || resolvedCfg.roomTypes?.flat_queen?.ratePlans?.com_cafe || "",
        roomTypeId: queenRtId,
        title: "Flat Queen - Com Café",
        mealType: "breakfast",
        planCode: "queen_com_cafe",
        occ1: seedComCafeBase,
        occ2: seedComCafeBase + seedComCafeExtra,
        occ3: seedComCafeBase + 2 * seedComCafeExtra + seedExtraBed
      });
      const qAirCom = await findOrCreateRatePlan({
        existingId: savedRps.queen_airbnb_com_cafe || resolvedCfg.roomTypes?.flat_queen?.ratePlans?.airbnb_com_cafe || "",
        roomTypeId: queenRtId,
        title: "Flat Queen - Airbnb Com Café",
        mealType: "breakfast",
        planCode: "queen_airbnb_com_cafe",
        occ1: seedComCafeBase,
        occ2: seedComCafeBase + seedComCafeExtra,
        occ3: seedComCafeBase + 2 * seedComCafeExtra + seedExtraBed
      });

      const tSem = await findOrCreateRatePlan({
        existingId: savedRps.twin_sem_cafe || resolvedCfg.roomTypes?.flat_twin?.ratePlans?.sem_cafe || "",
        roomTypeId: twinRtId,
        title: "Flat 2 Solteiro - Sem Café",
        mealType: "none",
        planCode: "twin_sem_cafe",
        occ1: seedBase + seedTwinSurcharge,
        occ2: seedBase + seedTwinSurcharge,
        occ3: seedBase + seedTwinSurcharge + seedExtraBed
      });
      const tCom = await findOrCreateRatePlan({
        existingId: savedRps.twin_com_cafe || resolvedCfg.roomTypes?.flat_twin?.ratePlans?.com_cafe || "",
        roomTypeId: twinRtId,
        title: "Flat 2 Solteiro - Com Café",
        mealType: "breakfast",
        planCode: "twin_com_cafe",
        occ1: seedComCafeBase + seedTwinSurcharge,
        occ2: seedComCafeBase + seedTwinSurcharge + seedComCafeExtra,
        occ3: seedComCafeBase + seedTwinSurcharge + 2 * seedComCafeExtra + seedExtraBed
      });
      const tAirCom = await findOrCreateRatePlan({
        existingId: savedRps.twin_airbnb_com_cafe || resolvedCfg.roomTypes?.flat_twin?.ratePlans?.airbnb_com_cafe || "",
        roomTypeId: twinRtId,
        title: "Flat 2 Solteiro - Airbnb Com Café",
        mealType: "breakfast",
        planCode: "twin_airbnb_com_cafe",
        occ1: seedComCafeBase + seedTwinSurcharge,
        occ2: seedComCafeBase + seedTwinSurcharge + seedComCafeExtra,
        occ3: seedComCafeBase + seedTwinSurcharge + 2 * seedComCafeExtra + seedExtraBed
      });

      let webhookId = null;
      let webhookWarning = null;
      try {
        webhookId = await ensurePropertyWebhook(propertyId);
      } catch (whErr) {
        webhookWarning = whErr?.message || String(whErr);
        console.warn(`[Channex Auto-Setup] Aviso ao configurar webhook (UUIDs preservados): ${webhookWarning}`);
      }

      const roomTypes = {
        flat_queen: {
          roomTypeId: queenRtId,
          title: "Flat Queen",
          ratePlans: {
            sem_cafe: qSem.id,
            com_cafe: qCom.id,
            airbnb_com_cafe: qAirCom.id
          },
          optionIds: {
            sem_cafe: qSem.optionIds,
            com_cafe: qCom.optionIds,
            airbnb_com_cafe: qAirCom.optionIds
          }
        },
        flat_twin: {
          roomTypeId: twinRtId,
          title: "Flat 2 Solteiro",
          ratePlans: {
            sem_cafe: tSem.id,
            com_cafe: tCom.id,
            airbnb_com_cafe: tAirCom.id
          },
          optionIds: {
            sem_cafe: tSem.optionIds,
            com_cafe: tCom.optionIds,
            airbnb_com_cafe: tAirCom.optionIds
          }
        }
      };

      const ratePlans = {
        queen_sem_cafe: qSem.id,
        queen_com_cafe: qCom.id,
        queen_airbnb_com_cafe: qAirCom.id,
        twin_sem_cafe: tSem.id,
        twin_com_cafe: tCom.id,
        twin_airbnb_com_cafe: tAirCom.id
      };

      const ratePlanOptionIds = {
        queen_sem_cafe: qSem.optionIds,
        queen_com_cafe: qCom.optionIds,
        queen_airbnb_com_cafe: qAirCom.optionIds,
        twin_sem_cafe: tSem.optionIds,
        twin_com_cafe: tCom.optionIds,
        twin_airbnb_com_cafe: tAirCom.optionIds
      };

      const ratePlanSemCafeOptionIds = [...qSem.optionIds, ...tSem.optionIds];
      const ratePlanComCafeOptionIds = [
        ...qCom.optionIds,
        ...qAirCom.optionIds,
        ...tCom.optionIds,
        ...tAirCom.optionIds
      ];

      this.propertyId = propertyId;
      if (groupId) this.groupId = groupId;
      this.roomTypeId = queenRtId;
      this.ratePlanSemCafeId = qSem.id;
      this.ratePlanComCafeId = qCom.id;

      if (this.db) {
        updateChannexConfig(
          {
            environment: resolvedCfg.environment,
            baseUrl: resolvedCfg.baseUrl,
            appOrigin: resolvedCfg.appOrigin,
            propertyId,
            ...(groupId ? { groupId } : {}),
            roomTypeId: queenRtId,
            ratePlanSemCafeId: qSem.id,
            ratePlanComCafeId: qCom.id,
            ratePlanSemCafeOptionIds,
            ratePlanComCafeOptionIds,
            roomTypes,
            ratePlans,
            ratePlanOptionIds,
            ...(webhookId ? { webhookId } : {}),
            minStayType: "arrival"
          },
          this.db
        );
      }

      return {
        mode: "two_room_types",
        propertyId,
        groupId: groupId || null,
        roomTypeId: queenRtId,
        ratePlanSemCafeId: qSem.id,
        ratePlanComCafeId: qCom.id,
        ratePlanSemCafeOptionIds,
        ratePlanComCafeOptionIds,
        roomTypes,
        ratePlans,
        ratePlanOptionIds,
        webhookId,
        ...(webhookWarning ? { webhookWarning } : {})
      };
    }

    // Legacy 1 Room Type ("Flat", 19 units) + 2 Rate Plans ("Sem Café", "Com Café")
    let roomTypeId = resolvedCfg.roomTypeId || (isProduction ? "" : this.roomTypeId);
    const existingRooms = await this.getRoomTypeOptions(propertyId, reqOpts);
    const foundRoom = (existingRooms?.data || []).find(
      (r) =>
        (roomTypeId && r.id === roomTypeId) ||
        (r.attributes?.title || "").toLowerCase() === "flat"
    );
    if (foundRoom) {
      roomTypeId = foundRoom.id;
    } else {
      const createdRoom = await this.createRoomType(
        {
          property_id: propertyId,
          title: "Flat",
          count_of_rooms: 19,
          occ_adults: maxAdults,
          occ_children: extraBedEnabled ? 1 : 0,
          occ_infants: 1,
          default_occupancy: 2,
          room_kind: "room",
          meta: {
            pms: "Guest-Flow-Manager",
            room_code: "flat"
          }
        },
        reqOpts
      );
      roomTypeId = createdRoom?.data?.id;
    }

    // 3. Rate Plans: "Sem Café" and "Com Café"
    let rateList = [];
    try {
      const listedRates = await this.listRatePlans(propertyId, reqOpts);
      rateList = listedRates?.data || [];
    } catch (_) {
      const existingRates = await this.getRatePlanOptions(propertyId, reqOpts);
      rateList = existingRates?.data || [];
    }

    const matchesLegacyRoomType = (rp) => {
      const rpRtId = rp?.attributes?.room_type_id || rp?.relationships?.room_type?.data?.id || "";
      return !rpRtId || rpRtId === roomTypeId;
    };

    let ratePlanSemCafeId = resolvedCfg.ratePlanSemCafeId || (isProduction ? "" : this.ratePlanSemCafeId);
    let ratePlanSemCafeOptionIds = [];
    const foundSemCafe = rateList.find(
      (rp) =>
        (ratePlanSemCafeId && rp.id === ratePlanSemCafeId) ||
        (matchesLegacyRoomType(rp) &&
          ((rp.attributes?.title || "").toLowerCase().includes("sem café") ||
            (rp.attributes?.title || "").toLowerCase().includes("sem cafe")))
    );
    if (foundSemCafe) {
      ratePlanSemCafeId = foundSemCafe.id;
      ratePlanSemCafeOptionIds = extractOptionIds(foundSemCafe);
    } else {
      const createdSemCafe = await this.createRatePlan(
        {
          property_id: propertyId,
          room_type_id: roomTypeId,
          title: "Sem Café",
          sell_mode: "per_person",
          rate_mode: "manual",
          currency: resolvedCfg.currency || this.currency || "BRL",
          meal_type: "none",
          ui_read_only: true,
          meta: {
            pms: "Guest-Flow-Manager",
            plan_code: "sem_cafe"
          },
          options: buildRatePlanOptions(seedBase, seedBase, seedBase + seedExtraBed)
        },
        reqOpts
      );
      ratePlanSemCafeId = createdSemCafe?.data?.id;
      ratePlanSemCafeOptionIds = extractOptionIds(createdSemCafe?.data);
    }

    let ratePlanComCafeId = resolvedCfg.ratePlanComCafeId || (isProduction ? "" : this.ratePlanComCafeId);
    let ratePlanComCafeOptionIds = [];
    const foundComCafe = rateList.find(
      (rp) =>
        (ratePlanComCafeId && rp.id === ratePlanComCafeId) ||
        (matchesLegacyRoomType(rp) &&
          ((rp.attributes?.title || "").toLowerCase().includes("com café") ||
            (rp.attributes?.title || "").toLowerCase().includes("com cafe")))
    );
    if (foundComCafe) {
      ratePlanComCafeId = foundComCafe.id;
      ratePlanComCafeOptionIds = extractOptionIds(foundComCafe);
    } else {
      const createdComCafe = await this.createRatePlan(
        {
          property_id: propertyId,
          room_type_id: roomTypeId,
          title: "Com Café",
          sell_mode: "per_person",
          rate_mode: "manual",
          currency: resolvedCfg.currency || this.currency || "BRL",
          meal_type: "breakfast",
          ui_read_only: true,
          meta: {
            pms: "Guest-Flow-Manager",
            plan_code: "com_cafe"
          },
          options: buildRatePlanOptions(
            seedComCafeBase,
            seedComCafeBase + seedComCafeExtra,
            seedComCafeBase + 2 * seedComCafeExtra + seedExtraBed
          )
        },
        reqOpts
      );
      ratePlanComCafeId = createdComCafe?.data?.id;
      ratePlanComCafeOptionIds = extractOptionIds(createdComCafe?.data);
    }

    let webhookId = null;
    let webhookWarning = null;
    try {
      webhookId = await ensurePropertyWebhook(propertyId);
    } catch (whErr) {
      webhookWarning = whErr?.message || String(whErr);
      console.warn(`[Channex Auto-Setup] Aviso ao configurar webhook (UUIDs preservados): ${webhookWarning}`);
    }

    this.propertyId = propertyId;
    if (groupId) this.groupId = groupId;
    this.roomTypeId = roomTypeId;
    this.ratePlanSemCafeId = ratePlanSemCafeId;
    this.ratePlanComCafeId = ratePlanComCafeId;

    if (this.db) {
      updateChannexConfig(
        {
          environment: resolvedCfg.environment,
          baseUrl: resolvedCfg.baseUrl,
          appOrigin: resolvedCfg.appOrigin,
          propertyId,
          ...(groupId ? { groupId } : {}),
          roomTypeId,
          ratePlanSemCafeId,
          ratePlanComCafeId,
          ratePlanSemCafeOptionIds,
          ratePlanComCafeOptionIds,
          ...(webhookId ? { webhookId } : {})
        },
        this.db
      );
    }

    return {
      propertyId,
      groupId: groupId || null,
      roomTypeId,
      ratePlanSemCafeId,
      ratePlanComCafeId,
      ratePlanSemCafeOptionIds,
      ratePlanComCafeOptionIds,
      webhookId,
      ...(webhookWarning ? { webhookWarning } : {})
    };
  }

  // ── ARI (Availability & Restrictions) API ────────────────────────────────

  /**
   * GET /api/v1/availability
   */
  async getAvailability({ propertyId = this._resolveConfig().propertyId, dateFrom, dateTo } = {}, options = {}) {
    if (!propertyId) throw new Error("propertyId é obrigatório para getAvailability.");
    const params = new URLSearchParams();
    params.set("filter[property_id]", propertyId);
    if (dateFrom) params.set("filter[date][gte]", dateFrom);
    if (dateTo) params.set("filter[date][lte]", dateTo);
    return this.request("GET", `/availability?${params.toString()}`, null, options);
  }

  /**
   * POST /api/v1/availability
   * Updates availability per room type and returns the Channex task IDs and any warnings.
   *
   * @param {Array<object>} values
   * @param {object} [options]
   * @returns {Promise<{ data: Array, meta: object, warnings: Array, taskIds: Array<string> }>}
   */
  async updateAvailability(values = [], options = {}) {
    const res = await this.request("POST", "/availability", { values }, options);
    const taskIds = Array.isArray(res?.data)
      ? res.data.map((item) => item?.id).filter(Boolean)
      : [];
    const warnings = res?.meta?.warnings || res?.warnings || [];
    return {
      data: res?.data || [],
      meta: res?.meta || { message: "Success" },
      warnings,
      taskIds
    };
  }

  /**
   * GET /api/v1/restrictions
   */
  async getRestrictions(
    {
      propertyId = this._resolveConfig().propertyId,
      dateFrom,
      dateTo,
      restrictions = "rate,stop_sell,closed_to_arrival,closed_to_departure,min_stay_arrival,min_stay_through,max_stay"
    } = {},
    options = {}
  ) {
    if (!propertyId) throw new Error("propertyId é obrigatório para getRestrictions.");
    const params = new URLSearchParams();
    params.set("filter[property_id]", propertyId);
    if (dateFrom) params.set("filter[date][gte]", dateFrom);
    if (dateTo) params.set("filter[date][lte]", dateTo);
    if (restrictions) params.set("filter[restrictions]", restrictions);
    return this.request("GET", `/restrictions?${params.toString()}`, null, options);
  }

  /**
   * POST /api/v1/restrictions
   * Updates rates and restrictions per rate plan and returns Channex task IDs and any warnings.
   *
   * @param {Array<object>} values
   * @param {object} [options]
   * @returns {Promise<{ data: Array, meta: object, warnings: Array, taskIds: Array<string> }>}
   */
  async updateRestrictions(values = [], options = {}) {
    const res = await this.request("POST", "/restrictions", { values }, options);
    const taskIds = Array.isArray(res?.data)
      ? res.data.map((item) => item?.id).filter(Boolean)
      : [];
    const warnings = res?.meta?.warnings || res?.warnings || [];
    return {
      data: res?.data || [],
      meta: res?.meta || { message: "Success" },
      warnings,
      taskIds
    };
  }

  // ── Booking Revisions Feed & Acknowledge API ─────────────────────────────

  /**
   * GET /api/v1/booking_revisions/feed
   * Primary Channex endpoint to fetch unacknowledged booking revisions.
   */
  async getBookingRevisionsFeed({ propertyId = this._resolveConfig().propertyId, page = 1, limit = 100 } = {}, options = {}) {
    const params = new URLSearchParams();
    if (propertyId) params.set("filter[property_id]", propertyId);
    params.set("pagination[page]", String(page));
    params.set("pagination[limit]", String(limit));
    params.set("order[inserted_at]", "asc");
    return this.request("GET", `/booking_revisions/feed?${params.toString()}`, null, options);
  }

  /**
   * GET /api/v1/booking_revisions/:id
   */
  async getBookingRevisionById(revisionId, options = {}) {
    if (!revisionId) throw new Error("revisionId é obrigatório para getBookingRevisionById.");
    return this.request("GET", `/booking_revisions/${revisionId}`, null, options);
  }

  /**
   * Alias for getBookingRevisionById used by webhook callback handlers.
   */
  async getBookingRevision(revisionId, options = {}) {
    return this.getBookingRevisionById(revisionId, options);
  }

  /**
   * POST /api/v1/booking_revisions/:id/ack
   * Mandatory acknowledgement after a booking revision is durably persisted and processed.
   */
  async ackBookingRevision(revisionId, options = {}) {
    if (!revisionId) throw new Error("revisionId é obrigatório para ackBookingRevision.");
    return this.request("POST", `/booking_revisions/${revisionId}/ack`, {}, options);
  }

  /**
   * GET /api/v1/bookings/:id
   */
  async getBookingById(bookingId, options = {}) {
    if (!bookingId) throw new Error("bookingId é obrigatório para getBookingById.");
    return this.request("GET", `/bookings/${bookingId}`, null, options);
  }

  /**
   * GET /api/v1/bookings
   */
  async listBookings({ propertyId = this._resolveConfig().propertyId, page = 1, limit = 50 } = {}, options = {}) {
    const params = new URLSearchParams();
    if (propertyId) params.set("filter[property_id]", propertyId);
    params.set("pagination[page]", String(page));
    params.set("pagination[limit]", String(limit));
    return this.request("GET", `/bookings?${params.toString()}`, null, options);
  }

  // ── White-Label Headless IFrame One-Time Token API ───────────────────────

  /**
   * POST /api/v1/auth/one_time_token
   * Generates a 15-minute single-use token to open the Channex Channels IFrame inside CorpFlats PMS.
   */
  async createOneTimeToken(
    {
      propertyId,
      groupId,
      username = "Admin CorpFlats",
      redirectTo = "/channels",
      language = "pt",
      channels = "",
      channelsFilter = "",
      availableChannels = "",
      allowNotificationsEdit = false,
      messagesShowBooking,
      hideMessagesAttachBtn,
      readOnlyAvailability
    } = {},
    options = {}
  ) {
    const resolvedCfg = this._resolveConfig();
    const resolvedPropertyId = propertyId || resolvedCfg.propertyId || this.propertyId;
    const resolvedGroupId = groupId || resolvedCfg.groupId || this.groupId;
    if (!resolvedPropertyId) throw new Error("propertyId é obrigatório para createOneTimeToken.");
    const payload = {
      one_time_token: {
        property_id: resolvedPropertyId,
        username
      }
    };
    if (resolvedGroupId) payload.one_time_token.group_id = resolvedGroupId;
    const res = await this.request("POST", "/auth/one_time_token", payload, options);
    const token = res?.data?.token || "";
    const iframeUrl = token
      ? this.buildIframeUrl({
          token,
          propertyId: resolvedPropertyId,
          groupId: resolvedGroupId,
          redirectTo,
          language,
          channels,
          channelsFilter,
          availableChannels,
          allowNotificationsEdit,
          messagesShowBooking,
          hideMessagesAttachBtn,
          readOnlyAvailability
        })
      : "";
    return {
      token,
      iframeUrl,
      raw: res
    };
  }

  /**
   * Builds the Channex Headless IFrame URL in Portuguese with full parameter support.
   */
  buildIframeUrl({
    token,
    propertyId,
    groupId,
    redirectTo = "/channels",
    language = "pt",
    channels = "",
    channelsFilter = "",
    availableChannels = "",
    allowNotificationsEdit = false,
    messagesShowBooking,
    hideMessagesAttachBtn,
    readOnlyAvailability
  } = {}) {
    const resolvedCfg = this._resolveConfig();
    const resolvedPropertyId = propertyId !== undefined ? propertyId : (resolvedCfg.propertyId || this.propertyId);
    const resolvedGroupId = groupId !== undefined ? groupId : (resolvedCfg.groupId || this.groupId);
    const resolvedAppOrigin = resolvedCfg.appOrigin || this.appOrigin;
    const params = new URLSearchParams();
    params.set("oauth_session_key", token || "");
    params.set("app_mode", "headless");
    params.set("redirect_to", redirectTo);
    if (resolvedPropertyId) params.set("property_id", resolvedPropertyId);
    if (resolvedGroupId) params.set("group_id", resolvedGroupId);
    if (language) params.set("lng", language);
    if (channels) params.set("channels", channels);
    if (channelsFilter) params.set("channels_filter", channelsFilter);
    if (availableChannels) params.set("available_channels", availableChannels);
    params.set("allow_notifications_edit", allowNotificationsEdit ? "true" : "false");
    if (typeof messagesShowBooking === "boolean") {
      params.set("messages_show_booking", messagesShowBooking ? "true" : "false");
    }
    if (typeof hideMessagesAttachBtn === "boolean") {
      params.set("hide_messages_attach_btn", hideMessagesAttachBtn ? "true" : "false");
    }
    if (typeof readOnlyAvailability === "boolean") {
      params.set("read_only_availability", readOnlyAvailability ? "true" : "false");
    }
    return `${resolvedAppOrigin.replace(/\/+$/, "")}/auth/exchange?${params.toString()}`;
  }

  // ── Identity, Tasks, Health & Channels API ───────────────────────────────

  async getWhoAmI(options = {}) {
    return this.request("GET", "/whoami", null, options);
  }

  async listTasks({ propertyId = this._resolveConfig().propertyId, page = 1, limit = 50 } = {}, options = {}) {
    const params = new URLSearchParams();
    if (propertyId) params.set("filter[property_id]", propertyId);
    params.set("pagination[page]", String(page));
    params.set("pagination[limit]", String(limit));
    return this.request("GET", `/tasks?${params.toString()}`, null, options);
  }

  async getTask(taskId, options = {}) {
    if (!taskId) throw new Error("taskId é obrigatório para getTask.");
    return this.request("GET", `/tasks/${taskId}`, null, options);
  }

  async getPropertyHealth(propertyId = this._resolveConfig().propertyId, options = {}) {
    if (!propertyId) throw new Error("propertyId é obrigatório para getPropertyHealth.");
    return this.request("GET", `/health_check/${propertyId}`, null, options);
  }

  async listChannels(propertyId = this._resolveConfig().propertyId, options = {}) {
    const query = propertyId ? `?filter[property_id]=${encodeURIComponent(propertyId)}` : "";
    return this.request("GET", `/channels${query}`, null, options);
  }

  async getChannel(channelId, options = {}) {
    if (!channelId) throw new Error("channelId é obrigatório para getChannel.");
    return this.request("GET", `/channels/${channelId}`, null, options);
  }

  async updateChannel(channelId, channel = {}, options = {}) {
    if (!channelId) throw new Error("channelId é obrigatório para updateChannel.");
    return this.request("PUT", `/channels/${channelId}`, { channel }, options);
  }

  /**
   * Updates a Channex channel's `settings.derived_option.rate` safely via GET + PUT,
   * strictly omitting `rate_plans` so all existing room/rate mappings are preserved.
   *
   * @param {object} params
   * @param {string} params.channelId
   * @param {number} [params.commissionPct=15]
   * @param {number} [params.geniusMarkupPct=17.65]
   * @param {object} [options]
   * @returns {Promise<{ ok: boolean, channelId: string, derivedRateRules: Array<[string, string]>, response: any }>}
   */
  async updateBookingChannelDerivedMarkup(
    { channelId, commissionPct = 15, geniusMarkupPct = 17.65 } = {},
    options = {}
  ) {
    if (!channelId) throw new Error("channelId é obrigatório para updateBookingChannelDerivedMarkup.");
    const currentRes = await this.getChannel(channelId, options);
    const attrs = currentRes?.data?.attributes || {};
    const derivedRateRules = buildBookingChannelDerivedRateRules({ commissionPct, geniusMarkupPct });

    const nextSettings = {
      ...(attrs.settings && typeof attrs.settings === "object" ? attrs.settings : {}),
      derived_option: {
        ...(attrs.settings?.derived_option && typeof attrs.settings.derived_option === "object"
          ? attrs.settings.derived_option
          : {}),
        rate: derivedRateRules
      }
    };

    const channelPayload = {};
    if (attrs.title !== undefined) channelPayload.title = attrs.title;
    if (attrs.channel !== undefined) channelPayload.channel = attrs.channel;
    if (attrs.is_active !== undefined) channelPayload.is_active = attrs.is_active;
    if (attrs.properties !== undefined) channelPayload.properties = attrs.properties;
    if (attrs.group_id !== undefined) channelPayload.group_id = attrs.group_id;
    channelPayload.settings = nextSettings;
    // CRITICAL: NEVER include `rate_plans` in PUT /channels/:id so existing OTA mappings are preserved!
    delete channelPayload.rate_plans;

    const response = await this.updateChannel(channelId, channelPayload, options);
    return {
      ok: true,
      channelId,
      derivedRateRules,
      response
    };
  }

  async listChannelAvailabilityRules(propertyId = this._resolveConfig().propertyId, options = {}) {
    const query = propertyId ? `?filter[property_id]=${encodeURIComponent(propertyId)}` : "";
    return this.request("GET", `/channel_availability_rules${query}`, null, options);
  }

  async createChannelAvailabilityRule(rule = {}, options = {}) {
    return this.request("POST", "/channel_availability_rules", { channel_availability_rule: rule }, options);
  }

  async updateChannelAvailabilityRule(ruleId, rule = {}, options = {}) {
    if (!ruleId) throw new Error("ruleId é obrigatório para updateChannelAvailabilityRule.");
    return this.request("PUT", `/channel_availability_rules/${ruleId}`, { channel_availability_rule: rule }, options);
  }

  /**
   * Creates or updates Channex `channel_availability_rules` (availability_offset = 2 and optional max_availability)
   * exclusively on Booking Channel #2 (7534145 - Com Café) so the last 2 flats are protected 100% against Genius/overbooking.
   *
   * @param {object} params
   * @param {string} [params.propertyId]
   * @param {string} params.bookingComCafeChannelId
   * @param {string[]} [params.roomTypeIds]
   * @param {number} [params.offset=2]
   * @param {number|null} [params.maxAvailability=4]
   * @param {object} [options]
   * @returns {Promise<{ ok: boolean, offsetRule: any, maxAvailabilityRule: any }>}
   */
  async ensureBookingComCafeOffsetRule(
    {
      propertyId,
      bookingComCafeChannelId,
      roomTypeIds,
      offset = 2,
      maxAvailability = 4
    } = {},
    options = {}
  ) {
    const resolvedCfg = this._resolveConfig();
    const propId = propertyId || resolvedCfg.propertyId || this.propertyId;
    const channelId = bookingComCafeChannelId || resolvedCfg.bookingComCafeChannelId;
    if (!propId) throw new Error("propertyId é obrigatório para ensureBookingComCafeOffsetRule.");
    if (!channelId) throw new Error("bookingComCafeChannelId é obrigatório para ensureBookingComCafeOffsetRule.");

    const rtIds =
      Array.isArray(roomTypeIds) && roomTypeIds.length > 0
        ? roomTypeIds.filter(Boolean)
        : [
            resolvedCfg.roomTypes?.flat_queen?.roomTypeId,
            resolvedCfg.roomTypes?.flat_twin?.roomTypeId,
            resolvedCfg.roomTypeId
          ].filter(Boolean);
    const uniqueRoomTypeIds = Array.from(new Set(rtIds));

    let existingRules = [];
    try {
      const listRes = await this.listChannelAvailabilityRules(propId, options);
      existingRules = Array.isArray(listRes?.data) ? listRes.data : [];
    } catch (_) {
      existingRules = [];
    }

    const startDate = options.startDate || new Date().toISOString().substring(0, 10);

    const upsertRule = async (type, value, title) => {
      const payload = {
        property_id: propId,
        title,
        type,
        value: Math.max(0, Math.floor(Number(value))),
        affected_channels: [channelId],
        affected_room_types: uniqueRoomTypeIds,
        start_date: startDate
      };
      const match = existingRules.find((r) => {
        const a = r?.attributes || r || {};
        const chs = Array.isArray(a.affected_channels) ? a.affected_channels : [];
        return a.type === type && chs.includes(channelId);
      });
      if (match?.id) {
        return this.updateChannelAvailabilityRule(match.id, payload, options);
      }
      return this.createChannelAvailabilityRule(payload, options);
    };

    const offsetRule = await upsertRule(
      "availability_offset",
      offset,
      "Buffer Anti-Overbooking Booking Com Café (Offset 2)"
    );

    let maxAvailabilityRule = null;
    if (maxAvailability != null && Number(maxAvailability) > 0) {
      maxAvailabilityRule = await upsertRule(
        "max_availability",
        maxAvailability,
        "Teto de Inventário Booking Com Café"
      );
    }

    return {
      ok: true,
      propertyId: propId,
      bookingComCafeChannelId: channelId,
      roomTypeIds: uniqueRoomTypeIds,
      offset: Math.max(0, Math.floor(Number(offset))),
      maxAvailability: maxAvailability != null && Number(maxAvailability) > 0 ? Math.floor(Number(maxAvailability)) : null,
      offsetRule,
      maxAvailabilityRule
    };
  }

  async listChannelMappings(channelId, options = {}) {
    if (!channelId) throw new Error("channelId é obrigatório para listChannelMappings.");
    return this.request("GET", `/channels/${channelId}/mappings`, null, options);
  }

  async listAirbnbChannelListings(channelId, options = {}) {
    if (!channelId) throw new Error("channelId é obrigatório para listAirbnbChannelListings.");
    return this.request("GET", `/channels/${channelId}/action/listings`, null, options);
  }

  /**
   * Resolves Channex mapping UUIDs for Airbnb listing IDs via:
   * 1. Explicit overrides (`options.listingMappingIds` / `db.settings.channex_config.airbnbListingMappings`)
   * 2. `GET /api/v1/channels/{channelId}` (`rate_plans` / `known_mappings` / `mappings` / `included`)
   * 3. `GET /api/v1/channels/{channelId}/mappings` (when any target listingId is still unresolved)
   * 4. `GET /api/v1/channels/{channelId}/action/listings` (final fallback when still unresolved)
   *
   * @param {string} channelId
   * @param {string[]} [targetListingIds=[]]
   * @param {object} [options={}]
   * @returns {Promise<Record<string, string>>}
   */
  async resolveAirbnbListingMappings(channelId, targetListingIds = [], options = {}) {
    const resolvedMap = {};
    const pricingSettings = {};
    const availabilitySettings = {};
    const dbSavedMap = this.db?.settings?.channex_config?.airbnbListingMappings;
    if (dbSavedMap && typeof dbSavedMap === "object") {
      for (const [k, v] of Object.entries(dbSavedMap)) {
        if (k && v) resolvedMap[String(k).trim()] = String(v).trim();
      }
    }
    if (options.listingMappingIds && typeof options.listingMappingIds === "object") {
      for (const [k, v] of Object.entries(options.listingMappingIds)) {
        if (k && v) resolvedMap[String(k).trim()] = String(v).trim();
      }
    }

    const targets = (Array.isArray(targetListingIds) ? targetListingIds : [])
      .map((id) => String(id || "").trim())
      .filter(Boolean);

    const hasUnresolvedTargets = () =>
      targets.length === 0
        ? Object.keys(resolvedMap).length === 0
        : targets.some((id) => !CHANNEX_UUID_REGEX.test(id) && !resolvedMap[id]);

    const mergeDetails = (details) => {
      if (!details) return;
      Object.assign(resolvedMap, details.mappings || {});
      for (const [k, v] of Object.entries(details.pricingSettings || {})) {
        if (!pricingSettings[k] && v && typeof v === "object") pricingSettings[k] = v;
      }
      for (const [k, v] of Object.entries(details.availabilitySettings || {})) {
        if (!availabilitySettings[k] && v && typeof v === "object") availabilitySettings[k] = v;
      }
    };

    const needsChannelFetch = hasUnresolvedTargets() || options.includeDetails === true;
    if (needsChannelFetch) {
      try {
        const channelResponse = await this.getChannel(channelId, options);
        mergeDetails(extractAirbnbListingMappingDetails({ channelResponse }));
      } catch (_) {
        // Non-fatal: continue to fallback discovery endpoints
      }
    }

    const probeOpts = { ...options, maxRetries: 0 };

    if (hasUnresolvedTargets()) {
      try {
        const mappingsResponse = await this.listChannelMappings(channelId, probeOpts);
        mergeDetails(extractAirbnbListingMappingDetails({ mappingsResponse }));
      } catch (_) {
        // Non-fatal: some Channex environments/mocks do not expose GET /channels/:id/mappings
      }
    }

    if (hasUnresolvedTargets()) {
      try {
        const actionListingsResponse = await this.listAirbnbChannelListings(channelId, probeOpts);
        mergeDetails(extractAirbnbListingMappingDetails({ actionListingsResponse }));
      } catch (_) {
        // Non-fatal: continue cleanly with whatever mappings were resolved
      }
    }

    // Re-apply explicit overrides with highest precedence
    if (options.listingMappingIds && typeof options.listingMappingIds === "object") {
      for (const [k, v] of Object.entries(options.listingMappingIds)) {
        if (k && v) resolvedMap[String(k).trim()] = String(v).trim();
      }
    }

    if (options.includeDetails === true) {
      return { mappings: resolvedMap, pricingSettings, availabilitySettings };
    }
    return resolvedMap;
  }

  /**
   * Synchronizes Airbnb listing pricing_settings (cleaning/pet/extra guest/0% discounts)
   * and availability_settings (booking_lead_time=13 & allow_rtb_below_booking_lead_time=false on Twins)
   * through Channex channel mapping endpoints, resolving Airbnb numeric listing_id -> Channex mapping UUID first.
   *
   * @param {object} params
   * @param {object} [options]
   * @returns {Promise<{ ok: boolean, airbnbChannelId: string, summary: object, resolvedMappings: Record<string, string>, warnings: string[], results: Array<object> }>}
   */
  async syncAirbnbChannelListingFees(
    {
      airbnbChannelId,
      semCafeListingIds = [],
      comCafeListingIds = [],
      twinListingIds = [],
      cleaningNet = 50,
      petNet = 40,
      comCafeExtraGuestNet = 20,
      airbnbCommissionPct = 18.21,
      minExtraGuestBrl = 30,
      twinCutoffHour = 11
    } = {},
    options = {}
  ) {
    const resolvedCfg = this._resolveConfig();
    const channelId = airbnbChannelId || resolvedCfg.airbnbChannelId;
    if (!channelId) throw new Error("airbnbChannelId é obrigatório para syncAirbnbChannelListingFees.");

    const computed = computeAirbnbListingFeesPayload({
      semCafeListingIds,
      comCafeListingIds,
      twinListingIds,
      cleaningNet,
      petNet,
      comCafeExtraGuestNet,
      airbnbCommissionPct,
      minExtraGuestBrl,
      twinCutoffHour
    });

    const targetListingIds = computed.listings.map((item) => item.listingId);
    const discovery =
      targetListingIds.length > 0
        ? await this.resolveAirbnbListingMappings(channelId, targetListingIds, { ...options, includeDetails: true })
        : { mappings: {}, pricingSettings: {}, availabilitySettings: {} };
    const resolvedMappings = discovery.mappings || {};
    const existingPricingByKey = discovery.pricingSettings || {};
    const existingAvailByKey = discovery.availabilitySettings || {};

    const results = [];
    const warnings = [];
    let syncedCount = 0;

    for (const item of computed.listings) {
      const rawId = String(item.listingId || "").trim();
      const isAlreadyUuid = CHANNEX_UUID_REGEX.test(rawId);
      const isNumericAirbnbId = /^\d{5,}$/.test(rawId);
      const mappedUuid = resolvedMappings[rawId] || (isAlreadyUuid ? rawId : "");

      if (!mappedUuid && isNumericAirbnbId && options.allowRawNumericListingIdFallback !== true) {
        const warnMsg = `Airbnb listing_id ${rawId} não possui mapping_id UUID encontrado no canal ${channelId} (verifique o mapeamento do anúncio na Channex).`;
        warnings.push(warnMsg);
        results.push({
          listingId: rawId,
          mappingId: null,
          planType: item.planType,
          isTwin: item.isTwin,
          skipped: true,
          warning: warnMsg,
          pricing_settings: item.pricing_settings,
          availability_settings: item.availability_settings,
          pricingRes: null,
          availabilityRes: null
        });
        continue;
      }

      // Clean fallback: use resolved mapping UUID when available, or raw ID for non-numeric/custom test IDs
      const targetMappingId = mappedUuid || rawId;
      const existingPricingSetting = existingPricingByKey[rawId] || existingPricingByKey[targetMappingId] || null;
      const existingAvailabilitySetting = existingAvailByKey[rawId] || existingAvailByKey[targetMappingId] || null;

      const fallbackDailyPrice = item.planType === "com_cafe" ? 317 : 263;
      const resolvedDailyPrice =
        existingPricingSetting?.default_daily_price != null && Number(existingPricingSetting.default_daily_price) > 0
          ? existingPricingSetting.default_daily_price
          : fallbackDailyPrice;
      const resolvedWeekendPrice =
        existingPricingSetting?.default_weekend_price != null && Number(existingPricingSetting.default_weekend_price) > 0
          ? existingPricingSetting.default_weekend_price
          : resolvedDailyPrice;

      const pricingPayload = {
        ...(existingPricingSetting && typeof existingPricingSetting === "object" ? existingPricingSetting : {}),
        ...item.pricing_settings,
        currency: existingPricingSetting?.currency || "BRL",
        default_daily_price: resolvedDailyPrice,
        default_weekend_price: resolvedWeekendPrice
      };

      let fetchedAvailSetting = null;
      if (item.isTwin || options.syncAllAvailabilitySettings === true) {
        try {
          const curAvailRes = await this.request(
            "GET",
            `/channels/${channelId}/mappings/${encodeURIComponent(targetMappingId)}/availability_settings`,
            null,
            options
          );
          const curAvailData = curAvailRes?.data?.attributes || curAvailRes?.data || curAvailRes?.availability_settings || null;
          if (curAvailData && typeof curAvailData === "object") {
            fetchedAvailSetting =
              (curAvailData.availability_settings && typeof curAvailData.availability_settings === "object"
                ? curAvailData.availability_settings
                : curAvailData);
          }
        } catch (_) {}
      }

      const baseAvailSetting =
        (fetchedAvailSetting && typeof fetchedAvailSetting === "object" ? fetchedAvailSetting : null) ||
        (existingAvailabilitySetting && typeof existingAvailabilitySetting === "object" ? existingAvailabilitySetting : null) ||
        {};

      const availabilityPayload = {
        max_days_notice: 365,
        allow_rtb_beyond_max_days_notice: false,
        default_min_nights: 1,
        default_max_nights: 90,
        allow_rtb_above_max_nights: false,
        day_of_week_check_in: [true, true, true, true, true, true, true],
        day_of_week_check_out: [true, true, true, true, true, true, true],
        turnover_days: 0,
        ...baseAvailSetting,
        ...item.availability_settings
      };

      try {
        const pricingRes = await this.request(
          "PUT",
          `/channels/${channelId}/mappings/${encodeURIComponent(targetMappingId)}/pricing_settings`,
          { pricing_settings: pricingPayload },
          options
        );
        let availabilityRes = null;
        if (item.isTwin || options.syncAllAvailabilitySettings === true) {
          availabilityRes = await this.request(
            "PUT",
            `/channels/${channelId}/mappings/${encodeURIComponent(targetMappingId)}/availability_settings`,
            { availability_settings: availabilityPayload },
            options
          );
        }
        syncedCount += 1;
        results.push({
          listingId: rawId,
          mappingId: targetMappingId,
          planType: item.planType,
          isTwin: item.isTwin,
          pricing_settings: pricingPayload,
          availability_settings: availabilityPayload,
          pricingRes,
          availabilityRes
        });
      } catch (listingErr) {
        const errMsg = `Listing ${rawId} (mapping ${targetMappingId}): ${listingErr?.message || listingErr}`;
        warnings.push(errMsg);
        results.push({
          listingId: rawId,
          mappingId: targetMappingId,
          planType: item.planType,
          isTwin: item.isTwin,
          error: errMsg,
          pricing_settings: pricingPayload,
          availability_settings: availabilityPayload,
          pricingRes: null,
          availabilityRes: null
        });
      }
    }

    if (computed.listings.length > 0 && syncedCount === 0 && options.throwOnAllFailed !== false) {
      throw new Error(warnings.join(" | ") || `Nenhum anúncio Airbnb pôde ser sincronizado no canal ${channelId}.`);
    }

    return {
      ok: syncedCount > 0 || computed.listings.length === 0,
      ...(warnings.length > 0 && syncedCount > 0 ? { partial: true } : {}),
      airbnbChannelId: channelId,
      summary: computed.summary,
      resolvedMappings,
      warnings,
      results
    };
  }

  // ── Webhooks, Signing Keys, Messages, Reviews, Live Feed & Availability Rules ──

  async listWebhooks(propertyId = this._resolveConfig().propertyId, options = {}) {
    const query = propertyId ? `?filter[property_id]=${encodeURIComponent(propertyId)}` : "";
    return this.request("GET", `/webhooks${query}`, null, options);
  }

  async createWebhook(webhook = {}, options = {}) {
    return this.request("POST", "/webhooks", { webhook }, options);
  }

  async updateWebhook(webhookId, webhook = {}, options = {}) {
    if (!webhookId) throw new Error("webhookId é obrigatório para updateWebhook.");
    return this.request("PUT", `/webhooks/${webhookId}`, { webhook }, options);
  }

  /**
   * Ensures the active Channex webhook for this property has `send_data: true` and an `event_mask`
   * covering `message` and `message_thread_booking_assigned` (or `*`), so guest replies in
   * Airbnb / Booking.com chats arrive in real time at `/api/callback/channex`.
   *
   * @param {string} [propertyId]
   * @param {{ callbackUrl?: string, bypassSwitch?: boolean, apiKey?: string }} [options]
   */
  async ensureWebhookSupportsMessages(propertyId = this._resolveConfig().propertyId, options = {}) {
    const resolvedCfg = this._resolveConfig();
    const targetPropId = String(propertyId || resolvedCfg.propertyId || "").trim();
    const reqOpts = {
      bypassSwitch: options.bypassSwitch !== undefined ? Boolean(options.bypassSwitch) : true,
      ...(options.apiKey ? { apiKey: options.apiKey } : {})
    };
    const defaultBase = String(
      options.baseUrl ||
      process.env.SERVER_BASE_URL ||
      "https://corpflats.com.br"
    ).trim().replace(/\/+$/, "");
    const expectedCallback = String(options.callbackUrl || `${defaultBase}/api/callback/channex`).trim().replace(/\/+$/, "").toLowerCase();

    const listRes = await this.listWebhooks(targetPropId || undefined, reqOpts);
    const webhooks = Array.isArray(listRes?.data) ? listRes.data : [];
    const targetWh =
      webhooks.find((wh) => {
        const attrs = wh?.attributes || wh || {};
        const url = String(attrs.callback_url || "").trim().replace(/\/+$/, "").toLowerCase();
        return url === expectedCallback;
      }) ||
      webhooks.find((wh) => {
        const attrs = wh?.attributes || wh || {};
        const url = String(attrs.callback_url || "").trim().toLowerCase();
        return attrs.is_active !== false && url.includes("/api/callback/channex");
      }) ||
      null;

    if (!targetWh?.id) {
      return {
        found: false,
        updated: false,
        reason: "no_matching_webhook",
        webhooksCount: webhooks.length
      };
    }

    const attrs = targetWh.attributes || targetWh || {};
    const currentMask = String(attrs.event_mask || "").trim();
    const currentSendData = Boolean(attrs.send_data);
    const currentActive = attrs.is_active !== false;
    const coversMessages = webhookEventMaskIncludes(currentMask, CHANNEX_REQUIRED_MESSAGE_WEBHOOK_EVENTS);

    if (coversMessages && currentSendData && currentActive) {
      return {
        found: true,
        updated: false,
        alreadyConfigured: true,
        webhookId: targetWh.id,
        callbackUrl: attrs.callback_url,
        eventMask: currentMask,
        sendData: currentSendData
      };
    }

    const nextMask = mergeWebhookEventMask(currentMask, CHANNEX_REQUIRED_MESSAGE_WEBHOOK_EVENTS);
    const existingSigningKeyId =
      attrs.signing_key_id ||
      targetWh.relationships?.signing_key?.data?.id ||
      resolvedCfg.signingKeyId ||
      "";
    const keepSigned = Boolean(attrs.is_signed && existingSigningKeyId);
    const propIdForPut = attrs.property_id || targetWh.relationships?.property?.data?.id || targetPropId || null;

    const updatePayload = {
      property_id: propIdForPut,
      callback_url: attrs.callback_url,
      event_mask: nextMask,
      is_active: true,
      send_data: true,
      request_params: attrs.request_params || {},
      headers: attrs.headers || {},
      ...(keepSigned ? { is_signed: true, signing_key_id: existingSigningKeyId } : {})
    };

    const putRes = await this.updateWebhook(targetWh.id, updatePayload, reqOpts);
    const updatedAttrs = putRes?.data?.attributes || updatePayload;
    return {
      found: true,
      updated: true,
      webhookId: targetWh.id,
      callbackUrl: updatedAttrs.callback_url || attrs.callback_url,
      previousEventMask: currentMask,
      eventMask: updatedAttrs.event_mask || nextMask,
      previousSendData: currentSendData,
      sendData: updatedAttrs.send_data !== false
    };
  }

  async deleteWebhook(webhookId, options = {}) {
    if (!webhookId) throw new Error("webhookId é obrigatório para deleteWebhook.");
    return this.request("DELETE", `/webhooks/${webhookId}`, null, options);
  }

  async testWebhook(webhookIdOrPayload = {}, options = {}) {
    if (typeof webhookIdOrPayload === "string" && webhookIdOrPayload.trim()) {
      return this.request("POST", `/webhooks/${webhookIdOrPayload.trim()}/test`, {}, options);
    }
    const payload =
      webhookIdOrPayload && typeof webhookIdOrPayload === "object" && !webhookIdOrPayload.webhook
        ? { webhook: webhookIdOrPayload }
        : webhookIdOrPayload || {};
    return this.request("POST", "/webhooks/test", payload, options);
  }

  async getWebhookLogs(paramsOrWebhookId = {}, options = {}) {
    if (typeof paramsOrWebhookId === "string" && paramsOrWebhookId.trim()) {
      return this.request("GET", `/webhooks/${paramsOrWebhookId.trim()}/logs`, null, options);
    }
    const { propertyId = this._resolveConfig().propertyId, webhookId, page = 1, limit = 50 } = paramsOrWebhookId || {};
    const params = new URLSearchParams();
    if (propertyId) params.set("filter[property_id]", propertyId);
    if (webhookId) params.set("filter[webhook_id]", webhookId);
    params.set("pagination[page]", String(page));
    params.set("pagination[limit]", String(limit));
    return this.request("GET", `/webhook_logs?${params.toString()}`, null, options);
  }

  async listSigningKeys(billingAccountOrOptions = {}, options = {}) {
    if (typeof billingAccountOrOptions === "string" && billingAccountOrOptions.trim()) {
      return this.request(
        "GET",
        `/signing_keys?filter[billing_account_id]=${encodeURIComponent(billingAccountOrOptions.trim())}`,
        null,
        options
      );
    }
    const billingAccountId = billingAccountOrOptions?.billingAccountId || billingAccountOrOptions?.billing_account_id;
    const reqOpts = billingAccountId ? options : billingAccountOrOptions;
    const query = billingAccountId
      ? `?filter[billing_account_id]=${encodeURIComponent(billingAccountId)}`
      : "";
    return this.request("GET", `/signing_keys${query}`, null, reqOpts);
  }

  async createSigningKey(signingKey = {}, options = {}) {
    const payload = signingKey && signingKey.signing_key ? signingKey : { signing_key: signingKey };
    return this.request("POST", "/signing_keys", payload, options);
  }

  async generateSigningKeyVersion(keyId, options = {}) {
    if (!keyId) throw new Error("keyId é obrigatório para generateSigningKeyVersion.");
    return this.request("POST", `/signing_keys/${keyId}/generate`, {}, options);
  }

  async rotateSigningKey(keyId, options = {}) {
    if (!keyId) throw new Error("keyId é obrigatório para rotateSigningKey.");
    return this.request("POST", `/signing_keys/${keyId}/rotate`, {}, options);
  }

  async deleteSigningKey(keyId, options = {}) {
    if (!keyId) throw new Error("keyId é obrigatório para deleteSigningKey.");
    return this.request("DELETE", `/signing_keys/${keyId}`, null, options);
  }

  // ── Booking OTA Channel Actions ──────────────────────────────────────────

  async reportNoShow(bookingId, { waivedFees = true, penaltyAmount } = {}, options = {}) {
    if (!bookingId) throw new Error("bookingId é obrigatório para reportNoShow.");
    const noShowPayload = { waived_fees: Boolean(waivedFees) };
    if (penaltyAmount != null) noShowPayload.penalty_amount = String(penaltyAmount);
    return this.request("POST", `/bookings/${bookingId}/no_show`, { no_show_report: noShowPayload }, options);
  }

  async reportInvalidCard(bookingId, options = {}) {
    if (!bookingId) throw new Error("bookingId é obrigatório para reportInvalidCard.");
    return this.request("POST", `/bookings/${bookingId}/invalid_card`, {}, options);
  }

  async cancelDueInvalidCard(bookingId, options = {}) {
    if (!bookingId) throw new Error("bookingId é obrigatório para cancelDueInvalidCard.");
    return this.request("POST", `/bookings/${bookingId}/cancel_due_invalid_card`, {}, options);
  }

  async reportGuestMisconduct(bookingId, report = {}, options = {}) {
    if (!bookingId) throw new Error("bookingId é obrigatório para reportGuestMisconduct.");
    return this.request("POST", `/bookings/${bookingId}/guest_misconduct`, { misconduct_report: report }, options);
  }

  async requestStayChange(bookingId, stayChange = {}, options = {}) {
    if (!bookingId) throw new Error("bookingId é obrigatório para requestStayChange.");
    return this.request("POST", `/bookings/${bookingId}/change_stay`, { stay_change: stayChange }, options);
  }

  async getBookingPriceBreakdown(bookingId, options = {}) {
    if (!bookingId) throw new Error("bookingId é obrigatório para getBookingPriceBreakdown.");
    return this.request("GET", `/bookings/${bookingId}/price_breakdown`, null, options);
  }

  async getBookingPayoutDetails(bookingId, options = {}) {
    if (!bookingId) throw new Error("bookingId é obrigatório para getBookingPayoutDetails.");
    return this.request("GET", `/bookings/${bookingId}/payout_details`, null, options);
  }

  async getBookingMessages(bookingId, options = {}) {
    if (!bookingId) throw new Error("bookingId é obrigatório para getBookingMessages.");
    return this.request("GET", `/bookings/${bookingId}/messages`, null, options);
  }

  async listMessageThreads(propertyId = this._resolveConfig().propertyId, options = {}) {
    const params = new URLSearchParams();
    if (propertyId) params.set("filter[property_id]", propertyId);
    if (options.limit) params.set("pagination[limit]", String(options.limit));
    if (options.page) params.set("pagination[page]", String(options.page));
    const qs = params.toString();
    return this.request("GET", `/message_threads${qs ? `?${qs}` : ""}`, null, options);
  }

  async getMessageThread(threadId, options = {}) {
    if (!threadId) throw new Error("threadId é obrigatório para getMessageThread.");
    return this.request("GET", `/message_threads/${threadId}`, null, options);
  }

  async getThreadMessages(threadId, options = {}) {
    if (!threadId) throw new Error("threadId é obrigatório para getThreadMessages.");
    return this.request("GET", `/message_threads/${threadId}/messages`, null, options);
  }

  async sendThreadMessage(threadId, messageText, options = {}) {
    if (!threadId) throw new Error("threadId é obrigatório para sendThreadMessage.");
    return this.request(
      "POST",
      `/message_threads/${threadId}/messages`,
      { message: { message: String(messageText || "") } },
      options
    );
  }

  async sendBookingMessage(bookingId, messageText, options = {}) {
    if (!bookingId) throw new Error("bookingId é obrigatório para sendBookingMessage.");
    return this.request(
      "POST",
      `/bookings/${bookingId}/messages`,
      { message: { message: String(messageText || "") } },
      options
    );
  }

  async sendBookingAttachment(bookingId, attachment = {}, options = {}) {
    if (!bookingId) throw new Error("bookingId é obrigatório para sendBookingAttachment.");
    return this.request("POST", `/bookings/${bookingId}/messages`, { message: attachment }, options);
  }

  async closeMessageThread(threadId, options = {}) {
    if (!threadId) throw new Error("threadId é obrigatório para closeMessageThread.");
    return this.request("POST", `/message_threads/${threadId}/close`, {}, options);
  }

  async markThreadAsNoReplyNeeded(threadId, options = {}) {
    if (!threadId) throw new Error("threadId é obrigatório para markThreadAsNoReplyNeeded.");
    return this.request("POST", `/message_threads/${threadId}/no_reply_needed`, {}, options);
  }

  async listReviews(propertyId = this._resolveConfig().propertyId, options = {}) {
    const query = propertyId ? `?filter[property_id]=${encodeURIComponent(propertyId)}` : "";
    return this.request("GET", `/reviews${query}`, null, options);
  }

  async replyToReview(reviewId, replyText, options = {}) {
    if (!reviewId) throw new Error("reviewId é obrigatório para replyToReview.");
    return this.request(
      "POST",
      `/reviews/${reviewId}/reply`,
      { reply: { reply: String(replyText || "") } },
      options
    );
  }

  async listLiveFeed(propertyId = this._resolveConfig().propertyId, options = {}) {
    const query = propertyId ? `?filter[property_id]=${encodeURIComponent(propertyId)}` : "";
    return this.request("GET", `/live_feed${query}`, null, options);
  }

  async getLiveFeedEvent(eventId, options = {}) {
    if (!eventId) throw new Error("eventId é obrigatório para getLiveFeedEvent.");
    return this.request("GET", `/live_feed/${eventId}`, null, options);
  }

  async resolveLiveFeedEvent(eventId, resolution = {}, options = {}) {
    if (!eventId) throw new Error("eventId é obrigatório para resolveLiveFeedEvent.");
    return this.request("POST", `/live_feed/${eventId}/resolve`, { resolution }, options);
  }

  async listAvailabilityRules(propertyId = this._resolveConfig().propertyId, options = {}) {
    const query = propertyId ? `?filter[property_id]=${encodeURIComponent(propertyId)}` : "";
    return this.request("GET", `/availability_rules${query}`, null, options);
  }

  async createAvailabilityRule(availabilityRule = {}, options = {}) {
    return this.request("POST", "/availability_rules", { availability_rule: availabilityRule }, options);
  }

  async updateAvailabilityRule(ruleId, availabilityRule = {}, options = {}) {
    if (!ruleId) throw new Error("ruleId é obrigatório para updateAvailabilityRule.");
    return this.request("PUT", `/availability_rules/${ruleId}`, { availability_rule: availabilityRule }, options);
  }

  async deleteAvailabilityRule(ruleId, options = {}) {
    if (!ruleId) throw new Error("ruleId é obrigatório para deleteAvailabilityRule.");
    return this.request("DELETE", `/availability_rules/${ruleId}`, null, options);
  }

  // ── Billing Accounts & Applications API (Booking CRS / Channex PCI) ──────

  async listBillingAccounts(options = {}) {
    return this.request("GET", "/billing_accounts", null, options);
  }

  async listApplications(options = {}) {
    return this.request("GET", "/applications", null, options);
  }

  async listInstalledApplications(propertyId = this._resolveConfig().propertyId, options = {}) {
    const query = propertyId ? `?filter[property_id]=${encodeURIComponent(propertyId)}` : "";
    return this.request("GET", `/applications/installed${query}`, null, options);
  }

  async installApplication(
    { propertyId = this._resolveConfig().propertyId, applicationCode } = {},
    options = {}
  ) {
    if (!propertyId) throw new Error("propertyId é obrigatório para installApplication.");
    if (!applicationCode) throw new Error("applicationCode é obrigatório para installApplication.");
    return this.request(
      "POST",
      "/applications/install",
      {
        application_installation: {
          property_id: propertyId,
          application_code: applicationCode
        }
      },
      options
    );
  }

  async uninstallApplication(installationId, options = {}) {
    if (!installationId) throw new Error("installationId é obrigatório para uninstallApplication.");
    return this.request("DELETE", `/applications/${installationId}/uninstall`, null, options);
  }
}

/**
 * WebBookingPro API Client.
 *
 * Implements outbound communication from Guest-Flow-Manager PMS to WebBookingPro Channel Manager.
 * Compliant with Build-To-Us v1.0 specification and operational safety constraints.
 */
export class WBPClient {
  /**
   * @param {object} [options]
   * @param {string} [options.baseUrl]
   * @param {string} [options.pmsCid]
   * @param {string} [options.sharedSecret]
   * @param {string} [options.wbpPropertyId]
   * @param {string} [options.wbpPropertyPassword]
   * @param {string} [options.pmsPropertyId]
   * @param {string} [options.currency]
   * @param {number} [options.timeoutMs]
   * @param {number} [options.maxRetries]
   * @param {number} [options.backoffBaseMs]
   * @param {object} [options.db]
   */
  constructor(options = {}) {
    const config = getWbpConfig(options.db);
    this.baseUrl = options.baseUrl || config.baseUrl;
    this.pmsCid = options.pmsCid || config.pmsCid;
    this.sharedSecret = options.sharedSecret || config.sharedSecret;
    this.wbpPropertyId = options.wbpPropertyId || config.wbpPropertyId;
    this.wbpPropertyPassword = options.wbpPropertyPassword || config.wbpPropertyPassword;
    this.pmsPropertyId = options.pmsPropertyId || config.pmsPropertyId;
    this.currency = options.currency || config.currency;
    this.timeoutMs = options.timeoutMs || config.timeoutMs;
    this.maxRetries = options.maxRetries !== undefined ? options.maxRetries : config.maxRetries;
    this.backoffBaseMs = options.backoffBaseMs || 100; // Fast for testing, configurable
    this.db = options.db || null;
  }

  /**
   * Determines if a specific WBP error code is retryable.
   *
   * @param {number|string} code
   * @returns {boolean}
   */
  isRetryableError(code) {
    const num = Number(code);
    // Transient error codes:
    // 3: Communication failure with channel
    // 1003: Channel offline or temporary timeout
    // 1004: Service temporarily unable to update
    return [3, 1003, 1004].includes(num);
  }

  /**
   * Adjusts timestamp for GetBookingList:
   * "To ensure that no booking are skipped due to a time-offset between your and our servers,
   * make sure to always reduce 5 or more minutes from the time given."
   *
   * @param {string|null} version - "YYYY-MM-DD HH:MM:SS" or null
   * @returns {string|null}
   */
  adjustBookingVersion(version) {
    if (!version || typeof version !== "string") return null;

    try {
      // Normalize space or T separator
      const isoCandidate = version.trim().replace(" ", "T") + (version.includes("Z") ? "" : "Z");
      const date = new Date(isoCandidate);
      if (isNaN(date.getTime())) return version;

      // Subtract 5 minutes
      date.setMinutes(date.getMinutes() - 5);

      const pad = (n) => String(n).padStart(2, "0");
      const y = date.getUTCFullYear();
      const m = pad(date.getUTCMonth() + 1);
      const d = pad(date.getUTCDate());
      const hh = pad(date.getUTCHours());
      const mm = pad(date.getUTCMinutes());
      const ss = pad(date.getUTCSeconds());

      return `${y}-${m}-${d} ${hh}:${mm}:${ss}`;
    } catch (_) {
      return version;
    }
  }

  /**
   * Sends a request to the WBP API with automatic auth, UUID v4 GUID, retries, and general switch enforcement.
   *
   * @param {string} verb
   * @param {object} [params]
   * @param {object} [options]
   * @param {boolean} [options.bypassSwitch] - Allows explicit testing of client methods when integration mode is off
   * @returns {Promise<any>}
   */
  async request(verb, params = {}, options = {}) {
    const mode = getIntegrationMode(this.db);

    // Operational General Switch Guard:
    // When mode is 'off', 0 outbound requests are made to WebBookingPro.
    if (mode === WBP_MODES.OFF && !options.bypassSwitch) {
      throw new WbpApiError("Integração WBP desativada (wbp_integration_mode = 'off'). Nenhuma chamada de saída permitida.", {
        code: 1031,
        verb,
        retryable: false
      });
    }

    // Generate unique UUID v4 GUID for this logical call
    const guid = options.guid || crypto.randomUUID();

    // Prepare standard request envelope
    const payload = {
      verb,
      pms_cid: this.pmsCid,
      shared_secret: this.sharedSecret,
      guid,
      pms_property_id: this.pmsPropertyId,
      wbp_property_id: this.wbpPropertyId,
      wbp_property_password: this.wbpPropertyPassword,
      ...params
    };

    const url = `${this.baseUrl.replace(/\/+$/, "")}/${verb}`;
    let attempt = 0;
    const maxAttempts = 1 + (options.maxRetries ?? this.maxRetries);

    while (attempt < maxAttempts) {
      attempt++;
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), options.timeoutMs ?? this.timeoutMs);

      try {
        const response = await fetch(url, {
          method: "POST",
          headers: {
            "Content-Type": "application/json; charset=utf-8",
            "Accept": "application/json"
          },
          body: JSON.stringify(payload),
          signal: controller.signal
        });

        clearTimeout(timeoutId);

        let data;
        const text = await response.text();
        try {
          data = JSON.parse(text);
        } catch (_) {
          throw new WbpApiError(`Resposta WBP não é JSON válido (HTTP ${response.status}): ${text.slice(0, 200)}`, {
            code: 4,
            verb,
            guid,
            retryable: attempt < maxAttempts
          });
        }

        // Check if API returned success: false
        if (data && data.success === false) {
          const firstErr = Array.isArray(data.errors) ? data.errors[0] : null;
          const errorCode = firstErr?.id || data.ErrorCode || data.Error || 1000;
          const errorMsg = firstErr?.msg || data.Error || data.ErrorMsg || "Erro desconhecido retornado pela WBP";
          const isRetryable = this.isRetryableError(errorCode);

          if (isRetryable && attempt < maxAttempts) {
            const delay = this.backoffBaseMs * Math.pow(2, attempt - 1);
            await new Promise((r) => setTimeout(r, delay));
            continue; // Retry with EXACT SAME GUID!
          }

          throw new WbpApiError(`WBP Erro [${errorCode}]: ${errorMsg}`, {
            code: errorCode,
            verb,
            guid,
            details: data,
            retryable: isRetryable
          });
        }

        return data;
      } catch (err) {
        clearTimeout(timeoutId);

        // If it's already a non-retryable WbpApiError, rethrow immediately
        if (err instanceof WbpApiError && !err.retryable) {
          throw err;
        }

        const isTimeout = err.name === "AbortError";
        const isNetworkErr = err.code === "ECONNREFUSED" || err.code === "ENOTFOUND" || isTimeout;

        if (attempt < maxAttempts) {
          const delay = this.backoffBaseMs * Math.pow(2, attempt - 1);
          await new Promise((r) => setTimeout(r, delay));
          continue; // Retry with EXACT SAME GUID!
        }

        throw new WbpApiError(`Falha na requisição WBP [${verb}] após ${attempt} tentativas: ${err.message}`, {
          code: isTimeout ? 1003 : 3,
          verb,
          guid,
          details: err,
          retryable: false
        });
      }
    }
  }

  // ── Mandatory Outbound Endpoints ─────────────────────────────────────────

  async healthCheck(options = {}) {
    return this.request("HealthCheck", {}, options);
  }

  async setupProperty(params = {}, options = {}) {
    return this.request("SetupProperty", { RoomInfo: params.RoomInfo || [] }, options);
  }

  async getRoomTypes(options = {}) {
    return this.request("GetRoomTypes", {}, options);
  }

  async getRatePlans(options = {}) {
    return this.request("GetRatePlans", {}, options);
  }

  async sendARIUpdate(params = {}, options = {}) {
    const currency = params.currency || this.currency;
    const inventory = params.Inventory || [];

    const res = await this.request(
      "ARIUpdate",
      {
        currency,
        Inventory: inventory
      },
      options
    );

    return {
      success: res?.success === true,
      guid: options.guid || (res && res.guid)
    };
  }

  async getBookingList(params = {}, options = {}) {
    const adjustedVersion = this.adjustBookingVersion(params.wbp_booking_version ?? null);
    return this.request("GetBookingList", { wbp_booking_version: adjustedVersion }, options);
  }

  async getBookingId(params = {}, options = {}) {
    if (!params.booking_id) {
      throw new Error("booking_id é obrigatório para GetBookingId.");
    }
    return this.request("GetBookingId", { booking_id: String(params.booking_id) }, options);
  }

  async ackBooking(params = {}, options = {}) {
    if (!params.booking_id) {
      throw new Error("booking_id é obrigatório para AckBooking.");
    }
    return this.request("AckBooking", { booking_id: String(params.booking_id) }, options);
  }
}

/**
 * Standalone functional wrappers delegating to a provided ChannexClient instance (or creating one from `db`).
 */
export async function updateBookingChannelDerivedMarkup(clientOrParams = {}, maybeParams = null, maybeOptions = {}) {
  if (clientOrParams instanceof ChannexClient) {
    return clientOrParams.updateBookingChannelDerivedMarkup(maybeParams || {}, maybeOptions);
  }
  const { client, db, ...params } = clientOrParams || {};
  const activeClient = client || new ChannexClient({ db });
  return activeClient.updateBookingChannelDerivedMarkup(params, maybeParams || {});
}

export async function ensureBookingComCafeOffsetRule(clientOrParams = {}, maybeParams = null, maybeOptions = {}) {
  if (clientOrParams instanceof ChannexClient) {
    return clientOrParams.ensureBookingComCafeOffsetRule(maybeParams || {}, maybeOptions);
  }
  const { client, db, ...params } = clientOrParams || {};
  const activeClient = client || new ChannexClient({ db });
  return activeClient.ensureBookingComCafeOffsetRule(params, maybeParams || {});
}

export async function syncAirbnbChannelListingFees(clientOrParams = {}, maybeParams = null, maybeOptions = {}) {
  if (clientOrParams instanceof ChannexClient) {
    return clientOrParams.syncAirbnbChannelListingFees(maybeParams || {}, maybeOptions);
  }
  const { client, db, ...params } = clientOrParams || {};
  const activeClient = client || new ChannexClient({ db });
  return activeClient.syncAirbnbChannelListingFees(params, maybeParams || {});
}
