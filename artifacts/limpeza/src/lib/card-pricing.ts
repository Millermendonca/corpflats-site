export type CardPricingMode = "auto" | "same_as_pix" | "custom";

export interface ResolvedCardPricing {
  cardPricingMode: CardPricingMode;
  customCardAmount: number | null;
  ignoreCardSurcharge: boolean;
  isCustomCardPricing: boolean;
  cardTotalAmount: number;
  cardPendingAmount: number;
  hasPixDiscount: boolean;
  isStandardMarkup: boolean;
  effectivePixDiscountPct: number;
  cardMarkupPercent: number;
}

export function round2Card(v: unknown): number {
  return Math.round((Number(v) || 0) * 100) / 100;
}

export function computeCardAmountFromPix(pixAmount: number, cardMarkupPercent = 5): number {
  const base = Number(pixAmount) || 0;
  if (base <= 0) return 0;
  const pct =
    Number.isFinite(Number(cardMarkupPercent)) && Number(cardMarkupPercent) >= 0
      ? Number(cardMarkupPercent)
      : 5;
  return round2Card(base * (1 + pct / 100));
}

export function normalizeCardPricingMode(
  rawMode?: string | null,
  customCardAmount?: number | string | null,
  ignoreCardSurcharge?: boolean
): CardPricingMode {
  const mode = String(rawMode || "").trim().toLowerCase();
  if (mode === "same_as_pix" || mode === "no_surcharge" || mode === "sem_acrescimo" || mode === "igual_pix") {
    return "same_as_pix";
  }
  if (mode === "custom" || mode === "manual" || mode === "exact" || mode === "exato") {
    const num = Number(customCardAmount);
    return Number.isFinite(num) && num > 0 ? "custom" : "auto";
  }
  if (mode === "auto" || mode === "default" || mode === "automatico" || mode === "automático") {
    return "auto";
  }
  if (ignoreCardSurcharge === true) {
    return "same_as_pix";
  }
  const num = Number(customCardAmount);
  if (
    customCardAmount !== null &&
    customCardAmount !== undefined &&
    customCardAmount !== "" &&
    Number.isFinite(num) &&
    num > 0
  ) {
    return "custom";
  }
  return "auto";
}

export function resolveReservationCardPricing(
  reservation: any,
  opts?: {
    totalAmount?: number;
    paidAmount?: number;
    pendingAmount?: number;
    cardMarkupPercent?: number;
    fallbackToTotalWhenZeroPending?: boolean;
  }
): ResolvedCardPricing {
  const r = reservation && typeof reservation === "object" ? reservation : {};
  const totalAmount = round2Card(
    opts?.totalAmount !== undefined ? opts.totalAmount : Number(r.totalAmount ?? r.totalPrice) || 0
  );
  const paidAmount = round2Card(
    opts?.paidAmount !== undefined ? opts.paidAmount : Number(r.paidAmount ?? r.amountPaid) || 0
  );
  const pendingAmount =
    opts?.pendingAmount !== undefined
      ? Math.max(0, round2Card(opts.pendingAmount))
      : Math.max(0, round2Card(totalAmount - paidAmount));

  const cardMarkupPercent =
    opts?.cardMarkupPercent !== undefined &&
    Number.isFinite(Number(opts.cardMarkupPercent)) &&
    Number(opts.cardMarkupPercent) >= 0
      ? Number(opts.cardMarkupPercent)
      : 5;

  const rawCustom =
    r.customCardAmount !== undefined && r.customCardAmount !== null && r.customCardAmount !== ""
      ? round2Card(Number(r.customCardAmount))
      : null;
  const validCustom = rawCustom !== null && Number.isFinite(rawCustom) && rawCustom > 0 ? rawCustom : null;
  const mode = normalizeCardPricingMode(r.cardPricingMode, validCustom, Boolean(r.ignoreCardSurcharge));

  const baseForPending =
    pendingAmount > 0.01 ? pendingAmount : opts?.fallbackToTotalWhenZeroPending ? totalAmount : 0;

  let cardTotalAmount = 0;
  let cardPendingAmount = 0;

  if (mode === "same_as_pix") {
    cardTotalAmount = totalAmount;
    cardPendingAmount = baseForPending;
  } else if (mode === "custom" && validCustom !== null) {
    cardTotalAmount = validCustom;
    if (pendingAmount <= 0.01) {
      cardPendingAmount = opts?.fallbackToTotalWhenZeroPending ? cardTotalAmount : 0;
    } else if (paidAmount <= 0.01) {
      cardPendingAmount = cardTotalAmount;
    } else {
      const diff = round2Card(cardTotalAmount - paidAmount);
      cardPendingAmount = diff > 0.01 ? diff : cardTotalAmount;
    }
  } else {
    cardTotalAmount = computeCardAmountFromPix(totalAmount, cardMarkupPercent);
    cardPendingAmount = computeCardAmountFromPix(baseForPending, cardMarkupPercent);
  }

  const refPix = pendingAmount > 0.01 ? pendingAmount : totalAmount;
  const refCard = pendingAmount > 0.01 ? cardPendingAmount : cardTotalAmount;
  const hasPixDiscount = refCard > refPix + 0.01;
  const defaultCardForRef = computeCardAmountFromPix(refPix, cardMarkupPercent);
  const isStandardMarkup = mode === "auto" || (hasPixDiscount && Math.abs(refCard - defaultCardForRef) <= 0.05);
  const effectivePixDiscountPct =
    hasPixDiscount && refCard > 0
      ? isStandardMarkup
        ? Math.round(cardMarkupPercent * 10) / 10
        : Math.round(((refCard - refPix) / refCard) * 1000) / 10
      : 0;

  return {
    cardPricingMode: mode,
    customCardAmount: mode === "custom" ? validCustom : null,
    ignoreCardSurcharge: mode === "same_as_pix",
    isCustomCardPricing: mode !== "auto",
    cardTotalAmount,
    cardPendingAmount,
    hasPixDiscount,
    isStandardMarkup,
    effectivePixDiscountPct,
    cardMarkupPercent,
  };
}

export function sanitizeCardDiscountLabelsInText(text: string, cardPricing: ResolvedCardPricing): string {
  if (!text || !cardPricing || cardPricing.isStandardMarkup) {
    return text;
  }
  let out = text
    .replace(/\bPIX\s*\(\s*-?5%\s*(?:OFF)?\s*\)/gi, "PIX")
    .replace(/\bCart[aã]o(?:\s+de\s+Cr[eé]dito)?\s*\(\s*\+?5%\s*\)/gi, (m) =>
      m.replace(/\s*\(\s*\+?5%\s*\)/i, "")
    );
  if (!cardPricing.hasPixDiscount) {
    out = out
      .replace(/Valor com Desconto no PIX/gi, "Valor no PIX")
      .replace(/no PIX\s*\(\s*com desconto\s*\)/gi, "no PIX")
      .replace(/com desconto no PIX/gi, "no PIX");
  }
  return out;
}
