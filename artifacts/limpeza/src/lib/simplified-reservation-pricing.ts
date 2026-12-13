export interface SimpleDailyRateItem {
  date: string;
  rate: number;
  baseRate?: number;
  channel: string;
  notes?: string;
}

export interface SimpleChargeItem {
  id: string;
  type: "cleaning" | "pet" | "extra_bed" | "breakfast" | "garage" | "damage" | "discount" | "other";
  title: string;
  amount: number;
  baseAmount?: number;
  notes?: string;
  autoOtaCleaning?: boolean;
}

export interface PmsTariffQuoteResponse {
  success: boolean;
  checkin: string;
  checkout: string;
  nights: number;
  channel: string;
  normalizedChannel: string;
  flatId: string | null;
  guests: number;
  includeBreakfast: boolean;
  extraMattress?: boolean;
  channelMarkupPct: number;
  stayDiscountPct: number;
  breakfastSurchargePerGuest: number;
  breakfastSurchargeBase: number;
  hasIndependentComCafeBase?: boolean;
  comCafeExtraGuestPerChannel?: number;
  semCafeCleaningFee?: number;
  extraBedFee: number;
  cleaningFee: number;
  cleaningFeeEnabled: boolean;
  cleaningFeeBaseAmount: number;
  cleaningFeeType: string;
  defaultCleaningFeeForChannel: number;
  nightsSubtotal: number;
  avgDailyRate: number;
  totalAmount: number;
  hasMixedNightRates: boolean;
  dailyRates: Array<{
    date: string;
    rate: number;
    channel: string;
    baseRoomRate?: number;
    semCafeRate?: number;
    comCafe1HRate?: number | null;
    breakfastAddon?: number;
    extraBedAddon?: number;
    hasOverride?: boolean;
  }>;
}

export function round2Money(value: number): number {
  return Math.round((Number(value) || 0) * 100 + Number.EPSILON) / 100;
}

export function getCleaningFeeSummary(charges: SimpleChargeItem[] = []) {
  const cleaningCharges = charges.filter((c) => c && c.type === "cleaning");
  const otherCharges = charges.filter((c) => c && c.type !== "cleaning");
  const cleaningFee = round2Money(
    cleaningCharges.reduce((acc, c) => acc + (Number(c.amount) || 0), 0)
  );
  const otherChargesSum = round2Money(
    otherCharges.reduce((acc, c) => acc + (Number(c.amount) || 0), 0)
  );
  const totalCharges = round2Money(cleaningFee + otherChargesSum);
  return {
    hasCleaningCharge: cleaningCharges.length > 0,
    cleaningFee,
    otherChargesSum,
    totalCharges,
    cleaningChargeId: cleaningCharges[0]?.id || null,
  };
}

export function applySimpleDailyRateEdit(
  dailyRates: SimpleDailyRateItem[],
  charges: SimpleChargeItem[],
  newDailyRate: number
) {
  const safeRate = Math.max(0, round2Money(newDailyRate));
  const updatedDailyRates = dailyRates.map((item) => {
    const { baseRate: _b, ...clean } = item;
    return { ...clean, rate: safeRate };
  });
  const nights = Math.max(1, updatedDailyRates.length);
  const nightsSubtotal = round2Money(
    updatedDailyRates.length > 0
      ? updatedDailyRates.reduce((acc, d) => acc + (Number(d.rate) || 0), 0)
      : safeRate * nights
  );
  const { totalCharges, cleaningFee, otherChargesSum } = getCleaningFeeSummary(charges);
  const totalAmount = Math.max(0, round2Money(nightsSubtotal + totalCharges));

  return {
    dailyRates: updatedDailyRates,
    avgDailyRate: safeRate,
    nightsSubtotal,
    cleaningFee,
    otherChargesSum,
    totalCharges,
    totalAmount,
  };
}

export function applySimpleTotalEdit(
  dailyRates: SimpleDailyRateItem[],
  charges: SimpleChargeItem[],
  newTotal: number
) {
  const safeTotal = Math.max(0, round2Money(newTotal));
  const nights = Math.max(1, dailyRates.length);
  const { totalCharges, cleaningFee, otherChargesSum } = getCleaningFeeSummary(charges);

  const targetTotalCents = Math.round(safeTotal * 100);
  const totalChargesCents = Math.round(totalCharges * 100);
  const isBelowCharges = targetTotalCents < totalChargesCents;
  const amountForNightsCents = Math.max(0, targetTotalCents - totalChargesCents);

  const baseNightCents = Math.floor(amountForNightsCents / nights);
  const remCents = amountForNightsCents - baseNightCents * nights;

  const updatedDailyRates = dailyRates.map((item, idx) => {
    const { baseRate: _b, ...clean } = item;
    const cents = idx === dailyRates.length - 1 ? baseNightCents + remCents : baseNightCents;
    return { ...clean, rate: round2Money(cents / 100) };
  });

  const nightsSubtotal = round2Money(amountForNightsCents / 100);
  const avgDailyRate = nights > 0 ? round2Money(nightsSubtotal / nights) : 0;
  const effectiveTotal = round2Money(nightsSubtotal + totalCharges);

  return {
    dailyRates: updatedDailyRates,
    avgDailyRate,
    nightsSubtotal,
    cleaningFee,
    otherChargesSum,
    totalCharges,
    effectiveTotal,
    typedTotal: safeTotal,
    isBelowCharges,
  };
}

export function applySimpleCleaningFeeEdit(
  dailyRates: SimpleDailyRateItem[],
  charges: SimpleChargeItem[],
  newCleaningAmount: number,
  chargeIdFactory: () => string = () => `charge_${Date.now()}_clean`,
  preservedTotalDraft: number | null = null
) {
  const safeCleaning = Math.max(0, round2Money(newCleaningAmount));
  const nonCleaning = charges.filter((c) => c && c.type !== "cleaning");
  const existingCleaning = charges.find((c) => c && c.type === "cleaning");
  const updatedCleaningCharge: SimpleChargeItem = existingCleaning
    ? {
        id: existingCleaning.id,
        type: "cleaning",
        title: existingCleaning.title || "Taxa de Limpeza",
        amount: safeCleaning,
        notes: existingCleaning.notes || "",
        autoOtaCleaning: false,
      }
    : {
        id: chargeIdFactory(),
        type: "cleaning",
        title: "Taxa de Limpeza",
        amount: safeCleaning,
        notes: "",
        autoOtaCleaning: false,
      };

  const nextCharges = [...nonCleaning, updatedCleaningCharge];
  if (preservedTotalDraft !== null && preservedTotalDraft >= 0) {
    const totRes = applySimpleTotalEdit(dailyRates, nextCharges, preservedTotalDraft);
    return {
      charges: nextCharges,
      dailyRates: totRes.dailyRates,
      avgDailyRate: totRes.avgDailyRate,
      cleaningFee: safeCleaning,
      otherChargesSum: totRes.otherChargesSum,
      nightsSubtotal: totRes.nightsSubtotal,
      totalAmount: totRes.effectiveTotal,
      nextTotalDraft: totRes.isBelowCharges ? preservedTotalDraft : null,
    };
  }

  const nightsSubtotal = round2Money(
    dailyRates.reduce((acc, d) => acc + (Number(d.rate) || 0), 0)
  );
  const avgDailyRate =
    dailyRates.length > 0 ? round2Money(nightsSubtotal / dailyRates.length) : 0;
  const { totalCharges, otherChargesSum } = getCleaningFeeSummary(nextCharges);
  const totalAmount = Math.max(0, round2Money(nightsSubtotal + totalCharges));

  return {
    charges: nextCharges,
    dailyRates,
    avgDailyRate,
    cleaningFee: safeCleaning,
    otherChargesSum,
    nightsSubtotal,
    totalAmount,
    nextTotalDraft: null as number | null,
  };
}

export function applySimpleCleaningFeeRemove(
  dailyRates: SimpleDailyRateItem[],
  charges: SimpleChargeItem[],
  preservedTotalDraft: number | null = null
) {
  const nextCharges = charges.filter((c) => c && c.type !== "cleaning");
  if (preservedTotalDraft !== null && preservedTotalDraft >= 0) {
    const totRes = applySimpleTotalEdit(dailyRates, nextCharges, preservedTotalDraft);
    return {
      charges: nextCharges,
      dailyRates: totRes.dailyRates,
      avgDailyRate: totRes.avgDailyRate,
      cleaningFee: 0,
      otherChargesSum: totRes.otherChargesSum,
      nightsSubtotal: totRes.nightsSubtotal,
      totalAmount: totRes.effectiveTotal,
      nextTotalDraft: totRes.isBelowCharges ? preservedTotalDraft : null,
    };
  }

  const nightsSubtotal = round2Money(
    dailyRates.reduce((acc, d) => acc + (Number(d.rate) || 0), 0)
  );
  const avgDailyRate =
    dailyRates.length > 0 ? round2Money(nightsSubtotal / dailyRates.length) : 0;
  const { totalCharges, otherChargesSum } = getCleaningFeeSummary(nextCharges);
  const totalAmount = Math.max(0, round2Money(nightsSubtotal + totalCharges));

  return {
    charges: nextCharges,
    dailyRates,
    avgDailyRate,
    cleaningFee: 0,
    otherChargesSum,
    nightsSubtotal,
    totalAmount,
    nextTotalDraft: null as number | null,
  };
}

export function deriveFlatTariffQuoteForOccupancy(
  quote: PmsTariffQuoteResponse,
  guestCount?: number | string,
  includeBreakfast?: boolean,
  extraMattress?: boolean
): PmsTariffQuoteResponse {
  const targetGuests = Math.min(3, Math.max(1, Math.round(Number(guestCount) || 1)));
  const targetBreakfast =
    includeBreakfast === undefined ? Boolean(quote.includeBreakfast) : Boolean(includeBreakfast);
  const targetExtraMattress =
    targetGuests >= 3
      ? true
      : extraMattress === undefined
        ? false
        : Boolean(extraMattress);
  const quoteHasExtraMattress =
    quote.extraMattress !== undefined
      ? Boolean(quote.extraMattress)
      : quote.guests >= 3 || (quote.dailyRates || []).some((d) => Number(d.extraBedAddon || 0) > 0);

  if (
    targetGuests === quote.guests &&
    targetBreakfast === Boolean(quote.includeBreakfast) &&
    targetExtraMattress === quoteHasExtraMattress
  ) {
    return quote;
  }
  const bfPerGuest = Number(quote.breakfastSurchargePerGuest) || 0;
  const comCafeExtra = Number(quote.comCafeExtraGuestPerChannel ?? quote.breakfastSurchargePerGuest) || 0;
  const hasIndepComCafe = Boolean(
    quote.hasIndependentComCafeBase ||
    (quote.dailyRates || []).some((d) => d.comCafe1HRate !== undefined && d.comCafe1HRate !== null && Number(d.comCafe1HRate) > 0)
  );
  const extraBedFee = Number(quote.extraBedFee) || 0;
  const adjustedDailyRates = (quote.dailyRates || []).map((item) => {
    const semCafeBase =
      item.semCafeRate !== undefined && item.semCafeRate !== null
        ? Number(item.semCafeRate)
        : item.baseRoomRate !== undefined && item.baseRoomRate !== null
          ? Number(item.baseRoomRate)
          : Math.max(
              0,
              round2Money(
                Number(item.rate || 0) -
                  Number(item.breakfastAddon || 0) -
                  Number(item.extraBedAddon || 0)
              )
            );
    const hasItemComCafe1H =
      item.comCafe1HRate !== undefined && item.comCafe1HRate !== null && Number(item.comCafe1HRate) > 0;
    const useIndepForItem = targetBreakfast && (hasItemComCafe1H || (hasIndepComCafe && Boolean(quote.includeBreakfast)));
    let baseRoom: number;
    let breakfastAddon: number;
    if (useIndepForItem) {
      baseRoom = hasItemComCafe1H ? Number(item.comCafe1HRate) : semCafeBase;
      breakfastAddon = round2Money(Math.max(0, targetGuests - 1) * comCafeExtra);
    } else {
      baseRoom = semCafeBase;
      breakfastAddon = targetBreakfast ? round2Money(bfPerGuest * targetGuests) : 0;
    }
    const extraBedAddon = targetExtraMattress ? extraBedFee : 0;
    const rate = round2Money(baseRoom + breakfastAddon + extraBedAddon);
    return {
      ...item,
      baseRoomRate: baseRoom,
      semCafeRate: semCafeBase,
      breakfastAddon,
      extraBedAddon,
      rate,
    };
  });
  const nightsSubtotal = round2Money(
    adjustedDailyRates.reduce((acc, d) => acc + (Number(d.rate) || 0), 0)
  );
  const avgDailyRate =
    adjustedDailyRates.length > 0 ? round2Money(nightsSubtotal / adjustedDailyRates.length) : 0;
  const nextCleaningFee = targetBreakfast && hasIndepComCafe
    ? 0
    : !targetBreakfast
      ? Number(quote.semCafeCleaningFee ?? quote.defaultCleaningFeeForChannel ?? quote.cleaningFee ?? 0)
      : Number(quote.cleaningFee || 0);
  const totalAmount = round2Money(nightsSubtotal + nextCleaningFee);
  return {
    ...quote,
    guests: targetGuests,
    includeBreakfast: targetBreakfast,
    extraMattress: targetExtraMattress,
    cleaningFee: nextCleaningFee,
    cleaningFeeEnabled: nextCleaningFee > 0,
    dailyRates: adjustedDailyRates,
    nightsSubtotal,
    avgDailyRate,
    totalAmount,
  };
}

export function applyTariffQuoteToFlatState<
  TFlat extends {
    dailyRate: string;
    dailyRates: SimpleDailyRateItem[];
    charges: SimpleChargeItem[];
    rateioTargetInput: string;
  }
>(
  flat: TFlat,
  quote: PmsTariffQuoteResponse,
  chargeIdFactory: () => string = () => `charge_${Date.now()}_clean`
): { nextFlat: TFlat; totalAmount: number } {
  const quotedDailyRates: SimpleDailyRateItem[] = (quote.dailyRates || []).map((item) => ({
    date: item.date,
    rate: round2Money(item.rate),
    channel: item.channel || quote.channel,
  }));

  const nonCleaningCharges = (flat.charges || []).filter((c) => c && c.type !== "cleaning");
  const existingCleaning = (flat.charges || []).find((c) => c && c.type === "cleaning");
  const nextCharges: SimpleChargeItem[] =
    quote.cleaningFee > 0
      ? [
          ...nonCleaningCharges,
          {
            id: existingCleaning?.id || chargeIdFactory(),
            type: "cleaning",
            title: existingCleaning?.title || "Taxa de Limpeza",
            amount: round2Money(quote.cleaningFee),
            notes: existingCleaning?.notes || "",
            autoOtaCleaning: true,
          },
        ]
      : nonCleaningCharges;

  const nightsSubtotal = round2Money(
    quotedDailyRates.reduce((acc, d) => acc + (Number(d.rate) || 0), 0)
  );
  const chargesSum = round2Money(
    nextCharges.reduce((acc, c) => acc + (Number(c.amount) || 0), 0)
  );
  const totalAmount = Math.max(0, round2Money(nightsSubtotal + chargesSum));
  const avgDailyRate =
    quotedDailyRates.length > 0
      ? round2Money(nightsSubtotal / quotedDailyRates.length)
      : round2Money(quote.avgDailyRate);

  return {
    nextFlat: {
      ...flat,
      dailyRate: String(avgDailyRate),
      dailyRates: quotedDailyRates,
      charges: nextCharges,
      rateioTargetInput: String(totalAmount),
    },
    totalAmount,
  };
}

export type FixedRateMode = "flat" | "duration_tiers" | "first_night_extra";

export interface FixedDurationTier {
  minNights: number;
  rate: number;
}

export interface FixedTariffEntityLike {
  id?: number | string | null;
  corporateName?: string | null;
  tradeName?: string | null;
  name?: string | null;
  fullName?: string | null;
  hasFixedRate?: boolean | null;
  fixedRateMode?: FixedRateMode | string | null;
  fixedDailyRate?: number | string | null;
  fixedAdditionalDailyRate?: number | string | null;
  fixedDurationTiers?: Array<{ minNights: number | string; rate: number | string }> | null;
  fixedCleaningFee?: number | string | null;
  fixedDailyRateDouble?: number | string | null;
  fixedBreakfastAddon?: number | string | null;
  fixedExtraBedFee?: number | string | null;
}

export interface ResolvedFixedTariff {
  active: true;
  sourceKind: "company" | "guest";
  sourceLabel: string;
  mode: FixedRateMode;
  nights: number;
  dailyRate: number;
  nightRates: number[];
  cleaningFee: number;
  baseDailyRate: number;
  additionalDailyRate: number | null;
  appliedTierMinNights: number | null;
  summaryLabel: string;
  usedDoubleRate: boolean;
  usedBreakfastAddon: boolean;
  usedExtraBedFee?: boolean;
  extraBedAddon?: number;
}

function parseOptionalNonNeg(val: unknown): number | null {
  if (val === undefined || val === null || val === "") return null;
  const n = Number(String(val).replace(",", "."));
  if (Number.isNaN(n) || n < 0) return null;
  return round2Money(n);
}

export function normalizeFixedDurationTiers(
  rawTiers: Array<{ minNights: number | string; rate: number | string }> | null | undefined
): FixedDurationTier[] {
  if (!Array.isArray(rawTiers)) return [];
  const byMin = new Map<number, number>();
  for (const item of rawTiers) {
    if (!item || typeof item !== "object") continue;
    const minN = Math.round(Number(item.minNights));
    const rate = parseOptionalNonNeg(item.rate);
    if (!Number.isFinite(minN) || minN < 1 || rate === null) continue;
    byMin.set(minN, rate);
  }
  return Array.from(byMin.entries())
    .map(([minNights, rate]) => ({ minNights, rate }))
    .sort((a, b) => a.minNights - b.minNights);
}

export function resolveEntityFixedRateMode(entity: FixedTariffEntityLike | null | undefined): FixedRateMode {
  if (!entity) return "flat";
  const raw = String(entity.fixedRateMode || "").trim().toLowerCase();
  if (raw === "duration_tiers" || raw === "first_night_extra" || raw === "flat") {
    return raw;
  }
  if (normalizeFixedDurationTiers(entity.fixedDurationTiers).length > 0) {
    return "duration_tiers";
  }
  if (parseOptionalNonNeg(entity.fixedAdditionalDailyRate) !== null) {
    return "first_night_extra";
  }
  return "flat";
}

function countNightsBetweenIso(cin?: string, cout?: string): number {
  if (!cin || !cout || cout <= cin) return 1;
  const start = new Date(`${cin}T12:00:00Z`);
  const end = new Date(`${cout}T12:00:00Z`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) return 1;
  return Math.max(1, Math.round((end.getTime() - start.getTime()) / 86400000));
}

function fmtCompactMoney(val: number): string {
  return Number.isInteger(val) ? String(val) : val.toFixed(2).replace(".", ",");
}

export function formatEntityTariffBadge(entity: FixedTariffEntityLike | null | undefined): string {
  if (!entity || !entity.hasFixedRate) return "";
  const mode = resolveEntityFixedRateMode(entity);
  const tiers = normalizeFixedDurationTiers(entity.fixedDurationTiers);
  const baseDaily = parseOptionalNonNeg(entity.fixedDailyRate) ?? (tiers[0]?.rate ?? null);
  if (baseDaily === null) return "";
  const cleaning = parseOptionalNonNeg(entity.fixedCleaningFee) ?? 0;
  const cleanSuffix = cleaning > 0 ? ` + R$ ${fmtCompactMoney(cleaning)} limp.` : "";

  if (mode === "duration_tiers" && tiers.length > 0) {
    const effTiers = tiers.some((t) => t.minNights === 1)
      ? tiers
      : [{ minNights: 1, rate: baseDaily }, ...tiers];
    const parts = effTiers.map((t) =>
      t.minNights === 1 ? `1d R$ ${fmtCompactMoney(t.rate)}` : `${t.minNights}+d R$ ${fmtCompactMoney(t.rate)}`
    );
    return `${parts.join(" • ")}${cleanSuffix}`;
  }
  if (mode === "first_night_extra") {
    const addRate = parseOptionalNonNeg(entity.fixedAdditionalDailyRate) ?? baseDaily;
    if (addRate !== baseDaily) {
      return `1ª R$ ${fmtCompactMoney(baseDaily)} • Demais R$ ${fmtCompactMoney(addRate)}${cleanSuffix}`;
    }
  }
  return `R$ ${fmtCompactMoney(baseDaily)}/d${cleanSuffix}`;
}

export function resolveEntityFixedTariff(
  entity: FixedTariffEntityLike | null | undefined,
  sourceKind: "company" | "guest",
  opts: {
    guestCount?: number | string;
    includeBreakfast?: boolean;
    extraMattress?: boolean;
    defaultExtraBedFee?: number;
    nights?: number;
    checkinDate?: string;
    checkoutDate?: string;
  } = {}
): ResolvedFixedTariff | null {
  if (!entity || !entity.hasFixedRate) return null;
  const mode = resolveEntityFixedRateMode(entity);
  const normalizedTiers = normalizeFixedDurationTiers(entity.fixedDurationTiers);
  const baseDaily = parseOptionalNonNeg(entity.fixedDailyRate) ?? (normalizedTiers[0]?.rate ?? null);
  if (baseDaily === null) return null;

  const nights =
    opts.nights !== undefined && Number.isFinite(Number(opts.nights)) && Number(opts.nights) >= 1
      ? Math.round(Number(opts.nights))
      : countNightsBetweenIso(opts.checkinDate, opts.checkoutDate);

  const occ = Math.max(1, Number(opts.guestCount || 1) || 1);
  const doubleRate = parseOptionalNonNeg(entity.fixedDailyRateDouble);
  const usedDoubleRate = occ >= 2 && doubleRate !== null;

  const bfAddon = parseOptionalNonNeg(entity.fixedBreakfastAddon);
  const usedBreakfastAddon = Boolean(opts.includeBreakfast && bfAddon !== null && bfAddon > 0);
  const bfExtra = usedBreakfastAddon && bfAddon !== null ? bfAddon : 0;

  const needsExtraBed = occ >= 3 || Boolean(opts.extraMattress);
  const configuredExtraBedFee =
    parseOptionalNonNeg(entity.fixedExtraBedFee) ??
    (opts.defaultExtraBedFee !== undefined ? parseOptionalNonNeg(opts.defaultExtraBedFee) : 60);
  const usedExtraBedFee = Boolean(needsExtraBed && configuredExtraBedFee !== null && configuredExtraBedFee > 0);
  const extraBedExtra = usedExtraBedFee && configuredExtraBedFee !== null ? configuredExtraBedFee : 0;

  let nightRates: number[] = [];
  let appliedTierMinNights: number | null = null;
  let additionalDailyRate: number | null = parseOptionalNonNeg(entity.fixedAdditionalDailyRate);
  let summaryLabel = `R$ ${fmtCompactMoney(baseDaily)}/d`;

  if (mode === "duration_tiers" && normalizedTiers.length > 0) {
    const effTiers = normalizedTiers.some((t) => t.minNights === 1)
      ? normalizedTiers
      : [{ minNights: 1, rate: baseDaily }, ...normalizedTiers];
    let matchedTier = effTiers[0];
    for (const t of effTiers) {
      if (t.minNights <= nights) {
        matchedTier = t;
      }
    }
    appliedTierMinNights = matchedTier.minNights;
    const chosenRate = usedDoubleRate && doubleRate !== null ? doubleRate : matchedTier.rate;
    const perNight = round2Money(chosenRate + bfExtra + extraBedExtra);
    nightRates = Array.from({ length: nights }, () => perNight);
    summaryLabel = effTiers
      .map((t) => (t.minNights === 1 ? `1d R$ ${fmtCompactMoney(t.rate)}` : `${t.minNights}+d R$ ${fmtCompactMoney(t.rate)}`))
      .join(" • ");
  } else if (mode === "first_night_extra") {
    const extraRate = additionalDailyRate ?? baseDaily;
    additionalDailyRate = extraRate;
    const firstBase = usedDoubleRate && doubleRate !== null ? doubleRate : baseDaily;
    const restBase = usedDoubleRate && doubleRate !== null ? doubleRate : extraRate;
    nightRates = Array.from({ length: nights }, (_, idx) =>
      round2Money((idx === 0 ? firstBase : restBase) + bfExtra + extraBedExtra)
    );
    summaryLabel =
      extraRate !== baseDaily
        ? `1ª R$ ${fmtCompactMoney(baseDaily)} • Demais R$ ${fmtCompactMoney(extraRate)}`
        : `R$ ${fmtCompactMoney(baseDaily)}/d`;
  } else {
    const chosenRate = usedDoubleRate && doubleRate !== null ? doubleRate : baseDaily;
    const perNight = round2Money(chosenRate + bfExtra + extraBedExtra);
    nightRates = Array.from({ length: nights }, () => perNight);
    summaryLabel = `R$ ${fmtCompactMoney(chosenRate)}/d`;
  }

  if (usedExtraBedFee) {
    summaryLabel = `${summaryLabel} + R$ ${fmtCompactMoney(extraBedExtra)} colchão`;
  }

  const dailyRate =
    nightRates.length > 0
      ? round2Money(nightRates.reduce((acc, r) => acc + r, 0) / nightRates.length)
      : round2Money(baseDaily + bfExtra + extraBedExtra);

  const cleaningFee = parseOptionalNonNeg(entity.fixedCleaningFee) ?? 0;
  const sourceLabel =
    (sourceKind === "company"
      ? entity.tradeName || entity.corporateName
      : entity.fullName || entity.name) ||
    (sourceKind === "company" ? "Empresa" : "Cliente");

  return {
    active: true,
    sourceKind,
    sourceLabel: String(sourceLabel).trim(),
    mode,
    nights,
    dailyRate,
    nightRates,
    cleaningFee,
    baseDailyRate: baseDaily,
    additionalDailyRate,
    appliedTierMinNights,
    summaryLabel,
    usedDoubleRate,
    usedBreakfastAddon,
    usedExtraBedFee,
    extraBedAddon: extraBedExtra,
  };
}

export function applyPerNightRateEdit(
  dailyRates: SimpleDailyRateItem[],
  charges: SimpleChargeItem[],
  nightIndex: number,
  nextRate: number
): {
  dailyRates: SimpleDailyRateItem[];
  avgDailyRate: number;
  nightsSubtotal: number;
  totalAmount: number;
} {
  const safeRate = Math.max(0, round2Money(nextRate));
  const nextDailyRates = (dailyRates || []).map((d, idx) =>
    idx === nightIndex ? { ...d, rate: safeRate } : d
  );
  const nightsSubtotal = round2Money(
    nextDailyRates.reduce((acc, d) => acc + (Number(d.rate) || 0), 0)
  );
  const avgDailyRate =
    nextDailyRates.length > 0 ? round2Money(nightsSubtotal / nextDailyRates.length) : safeRate;
  const { totalCharges } = getCleaningFeeSummary(charges);
  return {
    dailyRates: nextDailyRates,
    avgDailyRate,
    nightsSubtotal,
    totalAmount: Math.max(0, round2Money(nightsSubtotal + totalCharges)),
  };
}

export function applyAllNightsDelta(
  dailyRates: SimpleDailyRateItem[],
  charges: SimpleChargeItem[],
  delta: number
): {
  dailyRates: SimpleDailyRateItem[];
  avgDailyRate: number;
  nightsSubtotal: number;
  totalAmount: number;
} {
  const nextDailyRates = (dailyRates || []).map((d) => ({
    ...d,
    rate: Math.max(0, round2Money((Number(d.rate) || 0) + delta)),
  }));
  const nightsSubtotal = round2Money(
    nextDailyRates.reduce((acc, d) => acc + (Number(d.rate) || 0), 0)
  );
  const avgDailyRate =
    nextDailyRates.length > 0 ? round2Money(nightsSubtotal / nextDailyRates.length) : 0;
  const { totalCharges } = getCleaningFeeSummary(charges);
  return {
    dailyRates: nextDailyRates,
    avgDailyRate,
    nightsSubtotal,
    totalAmount: Math.max(0, round2Money(nightsSubtotal + totalCharges)),
  };
}

function defaultBuildDailyRates(
  cin: string,
  cout: string,
  rate: number,
  chan: string
): SimpleDailyRateItem[] {
  if (!cin || !cout || cout <= cin) return [];
  const start = new Date(`${cin}T12:00:00Z`);
  const end = new Date(`${cout}T12:00:00Z`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) return [];
  const items: SimpleDailyRateItem[] = [];
  const cur = new Date(start);
  let guard = 0;
  while (cur < end && guard < 400) {
    items.push({
      date: cur.toISOString().slice(0, 10),
      rate: round2Money(rate),
      channel: chan || "whatsapp",
    });
    cur.setUTCDate(cur.getUTCDate() + 1);
    guard++;
  }
  return items;
}

export function applyFixedTariffToFlatState<
  TFlat extends {
    checkinDate: string;
    checkoutDate: string;
    dailyRate: string;
    dailyRates: SimpleDailyRateItem[];
    charges: SimpleChargeItem[];
    rateioTargetInput: string;
  }
>(
  flat: TFlat,
  tariff: ResolvedFixedTariff,
  channel: string = "whatsapp",
  buildDailyRatesFn: (
    cin: string,
    cout: string,
    rate: number,
    chan: string
  ) => SimpleDailyRateItem[] = defaultBuildDailyRates,
  chargeIdFactory: () => string = () => `charge_${Date.now()}_${Math.random().toString(36).slice(2, 6)}_clean`
): { nextFlat: TFlat; totalAmount: number } {
  const baseRebuiltRates = buildDailyRatesFn(
    flat.checkinDate,
    flat.checkoutDate,
    tariff.dailyRate,
    channel || "whatsapp"
  );
  const rebuiltRates = baseRebuiltRates.map((item, idx) => {
    const expected =
      Array.isArray(tariff.nightRates) && tariff.nightRates.length > 0
        ? (tariff.nightRates[idx] ?? tariff.nightRates[tariff.nightRates.length - 1] ?? tariff.dailyRate)
        : tariff.dailyRate;
    return {
      ...item,
      rate: round2Money(expected),
    };
  });
  const nonCleaningCharges = (flat.charges || []).filter((c) => c && c.type !== "cleaning");
  const existingCleaning = (flat.charges || []).find((c) => c && c.type === "cleaning");
  const nextCharges: SimpleChargeItem[] =
    tariff.cleaningFee > 0
      ? [
          ...nonCleaningCharges,
          {
            id: existingCleaning?.id || chargeIdFactory(),
            type: "cleaning",
            title: existingCleaning?.title || "Taxa de Limpeza",
            amount: round2Money(tariff.cleaningFee),
            notes: existingCleaning?.notes || "",
            autoOtaCleaning: false,
          },
        ]
      : nonCleaningCharges;

  const nightsSubtotal = round2Money(
    rebuiltRates.reduce((acc, d) => acc + (Number(d.rate) || 0), 0)
  );
  const avgDailyRate =
    rebuiltRates.length > 0 ? round2Money(nightsSubtotal / rebuiltRates.length) : tariff.dailyRate;
  const chargesSum = round2Money(
    nextCharges.reduce((acc, c) => acc + (Number(c.amount) || 0), 0)
  );
  const totalAmount = Math.max(0, round2Money(nightsSubtotal + chargesSum));

  return {
    nextFlat: {
      ...flat,
      dailyRate: String(avgDailyRate),
      dailyRates: rebuiltRates,
      charges: nextCharges,
      rateioTargetInput: String(totalAmount),
    },
    totalAmount,
  };
}
