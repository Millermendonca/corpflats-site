import { validateCompanyRequesterSelection } from "./company-requesters.ts";
import { round2Money, type SimpleChargeItem, type SimpleDailyRateItem } from "./simplified-reservation-pricing.ts";

export interface GatewayBannerState {
  showConfirmedBanner: boolean;
  showPendingPixBanner: boolean;
  confirmedTitle: string;
  confirmedIcon: "card" | "pix";
  paidAt: string | null;
  pixTxId: string | null;
  pixEndToEndId: string | null;
  mpPaymentId: string | null;
}

export function isValidRealE2eString(val?: string | null): boolean {
  const s = String(val || "").trim();
  return s.length >= 10;
}

/**
 * Avalia de forma honesta o banner de conciliação bancária:
 * - Só exibe banner VERDE de pagamento confirmado quando há pagamento realmente liquidado
 *   (paymentStatus pago/sinal ou paidAmount > 0) aliado a evidência real (E2E, mpPaymentId ou paidAt não-faturado).
 * - Se existir apenas `pixTxId` gerado em uma reserva/pacote ainda PENDENTE, exibe banner neutro/âmbar
 *   de "Cobrança PIX Pendente (Aguardando Pagamento)" em vez de afirmar que já foi pago via Inter.
 */
export function evaluateReservationGatewayBannerState(
  selectedRes: any | null,
  packageSiblings: any[] = [],
  opts: { isFaturadoBoleto?: boolean } = {}
): GatewayBannerState {
  if (!selectedRes) {
    return {
      showConfirmedBanner: false,
      showPendingPixBanner: false,
      confirmedTitle: "",
      confirmedIcon: "pix",
      paidAt: null,
      pixTxId: null,
      pixEndToEndId: null,
      mpPaymentId: null,
    };
  }

  const activeItems = (Array.isArray(packageSiblings) && packageSiblings.length > 0 ? packageSiblings : [selectedRes]).filter(
    (r) => r && !["cancelada", "cancelled", "cancelado", "expirada"].includes(String(r.status || "").toLowerCase())
  );
  const scope = activeItems.length > 0 ? activeItems : [selectedRes];

  const isFaturado = Boolean(
    opts.isFaturadoBoleto ||
      scope.some((r) => Boolean(r?.isFaturadoBoleto)) ||
      ["boleto", "boleto_faturado", "faturado_boleto", "faturado_pj", "faturado_b2b"].includes(
        String(selectedRes.paymentMethod || "").toLowerCase()
      )
  );

  const e2e =
    scope.find((r) => isValidRealE2eString(r?.pixEndToEndId))?.pixEndToEndId ||
    scope
      .flatMap((r) => (Array.isArray(r?.payments) ? r.payments : []))
      .find((p) => isValidRealE2eString(p?.endToEndId))?.endToEndId ||
    null;

  const mpId =
    scope.find((r) => Boolean(r?.mpPaymentId))?.mpPaymentId ||
    scope
      .flatMap((r) => (Array.isArray(r?.payments) ? r.payments : []))
      .find((p) => Boolean(p?.mpPaymentId))?.mpPaymentId ||
    null;

  const txId =
    scope.find((r) => Boolean(r?.packagePixTxId))?.packagePixTxId ||
    scope.find((r) => Boolean(r?.pixTxId))?.pixTxId ||
    null;

  const paidAt = scope.find((r) => Boolean(r?.paidAt))?.paidAt || null;

  const totalPaidAmt = scope.reduce((acc, r) => acc + (Number(r?.paidAmount) || 0), 0);
  const anySettledStatus = scope.some(
    (r) => r?.paymentStatus === "pago_total" || r?.paymentStatus === "pago" || r?.paymentStatus === "sinal_pago"
  );
  const hasRealPaidState = totalPaidAmt > 0.01 || anySettledStatus;

  const hasConfirmedPixE2e = Boolean(e2e && hasRealPaidState);
  const hasConfirmedMp = Boolean(mpId && hasRealPaidState);
  const hasConfirmedPaidAt = Boolean(paidAt && hasRealPaidState && !isFaturado);

  if (hasConfirmedPixE2e || hasConfirmedMp || hasConfirmedPaidAt) {
    const pmLower = String(selectedRes.paymentMethod || "").toLowerCase();
    const isCard = Boolean(hasConfirmedMp || (!hasConfirmedPixE2e && pmLower.includes("cartao")));
    const confirmedTitle = hasConfirmedPixE2e
      ? "PIX Confirmado pelo Banco Central (Inter)"
      : hasConfirmedMp
        ? "Cartão Liquidado Mercado Pago"
        : isCard
          ? "Cartão de Crédito Liquidado"
          : "Pagamento Confirmado";

    return {
      showConfirmedBanner: true,
      showPendingPixBanner: false,
      confirmedTitle,
      confirmedIcon: isCard ? "card" : "pix",
      paidAt,
      pixTxId: isCard ? null : txId,
      pixEndToEndId: e2e,
      mpPaymentId: mpId ? String(mpId) : null,
    };
  }

  const hasPendingPix = Boolean(txId && !isFaturado && !hasRealPaidState);
  return {
    showConfirmedBanner: false,
    showPendingPixBanner: hasPendingPix,
    confirmedTitle: "",
    confirmedIcon: "pix",
    paidAt: null,
    pixTxId: txId,
    pixEndToEndId: null,
    mpPaymentId: null,
  };
}

export interface ConsolidatedPackagePayment {
  id: string;
  amount: number;
  method: string;
  category?: string;
  date: string;
  notes?: string;
  endToEndId?: string | null;
  txId?: string | null;
  mpPaymentId?: string | null;
}

/**
 * Consolida os lançamentos de pagamento rateados entre os flats ativos de um pacote
 * de volta para linhas unificadas do pacote (evitando fragmentação ou perda de centavos na edição).
 */
export function consolidatePackageSiblingPayments(
  activeSiblings: any[],
  fallbackMethod = "pix",
  fallbackDateIso = new Date().toISOString().slice(0, 16)
): ConsolidatedPackagePayment[] {
  const grouped = new Map<string, ConsolidatedPackagePayment>();

  for (const sib of activeSiblings || []) {
    if (!sib) continue;
    const stLow = String(sib.status || "").toLowerCase();
    const sibIsFaturado = Boolean(sib.isFaturadoBoleto);
    const sibIsUnpaidPre = stLow === "pre_reserva" && !sib.pixEndToEndId && !sib.mpPaymentId;
    if (sibIsUnpaidPre) continue;

    const rawPays = Array.isArray(sib.payments) ? sib.payments : [];
    const usablePays = rawPays.filter((p: any) => {
      if (!p || Number(p.amount) <= 0) return false;
      if (
        sibIsFaturado &&
        !p.endToEndId &&
        !p.mpPaymentId &&
        !String(p.id || "").startsWith("pay_bol_") &&
        /^(pagamento integral|pagamento inicial|complemento de quita[cç][aã]o)$/i.test(String(p.notes || "").trim())
      ) {
        return false;
      }
      return true;
    });

    if (usablePays.length > 0) {
      for (let i = 0; i < usablePays.length; i++) {
        const p = usablePays[i];
        const amt = round2Money(Number(p.amount) || 0);
        if (amt <= 0) continue;
        const rawDate = String(p.date || p.paidAt || sib.paidAt || fallbackDateIso);
        const dateNorm = rawDate.includes("T") ? rawDate.substring(0, 16) : rawDate;
        const methodNorm = String(p.method || sib.paymentMethod || fallbackMethod || "pix");
        const baseId = String(p.id || "").replace(/_f\d+$/i, "");

        let groupKey = "";
        if (p.endToEndId) {
          groupKey = `e2e:${String(p.endToEndId).trim()}`;
        } else if (p.mpPaymentId) {
          groupKey = `mp:${String(p.mpPaymentId).trim()}`;
        } else if (baseId && /_f\d+$/i.test(String(p.id || ""))) {
          groupKey = `split:${baseId}`;
        } else if (p.packageBatchPaid && p.packageCode) {
          groupKey = `batch:${p.packageCode}:${methodNorm}:${dateNorm.slice(0, 10)}`;
        } else {
          groupKey = `flat:${sib.id}:${p.id || i}`;
        }

        const existing = grouped.get(groupKey);
        if (existing) {
          existing.amount = round2Money(existing.amount + amt);
        } else {
          grouped.set(groupKey, {
            id: baseId || `pay_pkg_${sib.id}_${i}`,
            amount: amt,
            method: methodNorm,
            category: p.category || undefined,
            date: dateNorm,
            notes: p.notes
              ? String(p.notes).replace(/\s*\(rateado p\/ Flat [^)]+\)/i, "").trim()
              : "",
            endToEndId: p.endToEndId || null,
            txId: p.txId || null,
            mpPaymentId: p.mpPaymentId || null,
          });
        }
      }
    } else if (!sibIsFaturado && (Number(sib.paidAmount) > 0.01 || sib.paymentStatus === "pago_total" || sib.paymentStatus === "pago")) {
      const amt = round2Money(Number(sib.paidAmount) > 0 ? Number(sib.paidAmount) : Number(sib.totalAmount) || 0);
      if (amt > 0) {
        const key = sib.pixEndToEndId
          ? `e2e:${sib.pixEndToEndId}`
          : sib.mpPaymentId
            ? `mp:${sib.mpPaymentId}`
            : `settled:${sib.paymentMethod || fallbackMethod}`;
        const existing = grouped.get(key);
        if (existing) {
          existing.amount = round2Money(existing.amount + amt);
        } else {
          const rawDate = String(sib.paidAt || fallbackDateIso);
          grouped.set(key, {
            id: `pay_pkg_reconciled_${sib.id}`,
            amount: amt,
            method: sib.pixEndToEndId ? "pix" : sib.mpPaymentId ? "cartao_credito" : String(sib.paymentMethod || fallbackMethod),
            category: "quitacao",
            date: rawDate.includes("T") ? rawDate.substring(0, 16) : rawDate,
            notes: sib.pixEndToEndId || sib.mpPaymentId ? "Pagamento liquidado via Gateway" : "Pagamento integral",
            endToEndId: sib.pixEndToEndId || null,
            txId: sib.pixTxId || null,
            mpPaymentId: sib.mpPaymentId || null,
          });
        }
      }
    }
  }

  return Array.from(grouped.values());
}

export interface MultiFlatDefaultState {
  status: "confirmada" | "pre_reserva";
  paymentStatus: "pendente" | "pago_total";
  paymentMethod: string;
  clearSyntheticPayments: boolean;
  holdPreset?: "2h";
}

/**
 * Regra padrão segura ao montar reservas em lote (2+ flats):
 * - WhatsApp / Direta / Site (sem Faturado nem Cobrar no Check-in) -> Pré-Reserva (Pendente, gera PIX único do pacote).
 * - Empresa Faturada (Boleto) -> Confirmada + Pendente (Boleto a Prazo).
 * - Booking / Airbnb -> Confirmada + Pago Integralmente (OTA).
 * - B2B Agência -> Confirmada + Pendente (VCN / Faturado B2B).
 */
export function resolveMultiFlatCreationDefaults({
  channel,
  isFaturadoBoleto = false,
  collectAtCheckin = false,
  b2bPaymentType = "VIRTUAL_CARD",
}: {
  channel: string;
  isFaturadoBoleto?: boolean;
  collectAtCheckin?: boolean;
  b2bPaymentType?: "VIRTUAL_CARD" | "FATURADO";
}): MultiFlatDefaultState {
  const ch = String(channel || "").toLowerCase();
  if (ch === "booking" || ch === "airbnb") {
    return {
      status: "confirmada",
      paymentStatus: "pago_total",
      paymentMethod: ch,
      clearSyntheticPayments: false,
    };
  }
  if (ch === "b2b") {
    return {
      status: "confirmada",
      paymentStatus: "pendente",
      paymentMethod: b2bPaymentType === "FATURADO" ? "faturado_b2b" : "vcn_b2b",
      clearSyntheticPayments: true,
    };
  }
  if (isFaturadoBoleto) {
    return {
      status: "confirmada",
      paymentStatus: "pendente",
      paymentMethod: "boleto_faturado",
      clearSyntheticPayments: true,
    };
  }
  if (collectAtCheckin) {
    return {
      status: "confirmada",
      paymentStatus: "pendente",
      paymentMethod: "pix",
      clearSyntheticPayments: true,
    };
  }
  return {
    status: "pre_reserva",
    paymentStatus: "pendente",
    paymentMethod: "pix",
    clearSyntheticPayments: true,
    holdPreset: "2h",
  };
}

export interface SimpleMultiFlatValidationFlat {
  uid: string;
  flatId: string;
  sameDatesAsPrimary: boolean;
  checkinDate: string;
  checkoutDate: string;
  guest1: { name: string };
  dailyRates: SimpleDailyRateItem[];
  charges: SimpleChargeItem[];
}

export function validateSimplifiedMultiFlatSubmit({
  channel,
  requesterType,
  companyId,
  selectedCompany,
  companyRequesterId,
  requesterName,
  flats,
  flatsList,
}: {
  channel: string;
  requesterType: "guest" | "other_person" | "company" | "agency_b2b";
  companyId: string;
  selectedCompany: any;
  companyRequesterId: string;
  requesterName: string;
  flats: SimpleMultiFlatValidationFlat[];
  flatsList: any[];
}): { title: string; description: string; focusTarget: string } | null {
  if (!channel || !["whatsapp", "booking", "airbnb"].includes(channel)) {
    return {
      title: "Origem do pacote obrigatória",
      description: "Selecione WhatsApp Direto, Empresa (PJ), Booking.com ou Airbnb no topo do Pacote Multi-Flat.",
      focusTarget: "channel",
    };
  }
  if (!Array.isArray(flats) || flats.length < 2) {
    return {
      title: "Informe ao menos 2 flats",
      description: "Um Pacote Multi-Flat exige 2 ou mais apartamentos. Para 1 flat, use os canais individuais acima.",
      focusTarget: "flatCount",
    };
  }
  if (requesterType === "company") {
    if (!String(companyId || "").trim()) {
      return {
        title: "Empresa obrigatória",
        description: "Selecione a Empresa Parceira (ex: Goal Prime) ou clique em + Nova Empresa.",
        focusTarget: "channel",
      };
    }
    if (selectedCompany) {
      const reqCheck = validateCompanyRequesterSelection({
        requesterType,
        company: selectedCompany,
        selectedRequesterId: companyRequesterId,
        requesterName,
      });
      if (!reqCheck.valid) {
        return {
          title: "Selecione o solicitante da empresa",
          description: reqCheck.message,
          focusTarget: "companyRequester",
        };
      }
    }
  } else {
    const hasSolOrGuest =
      Boolean(String(requesterName || "").trim()) ||
      Boolean(String(flats[0]?.guest1?.name || "").trim());
    if (!hasSolOrGuest) {
      return {
        title: "Informe o responsável pelo pacote",
        description: "Preencha o nome do Solicitante / Titular do pacote para gerar o localizador único.",
        focusTarget: "requesterName",
      };
    }
  }

  const pFlat = flats[0];
  for (let i = 0; i < flats.length; i++) {
    const fl = flats[i];
    const cin = i > 0 && fl.sameDatesAsPrimary ? pFlat.checkinDate : fl.checkinDate;
    const cout = i > 0 && fl.sameDatesAsPrimary ? pFlat.checkoutDate : fl.checkoutDate;
    if (!cin || !cout || cout <= cin) {
      return {
        title: `Período inválido no Flat ${i + 1}`,
        description: "A data de check-out deve ser posterior à data de check-in.",
        focusTarget: "checkin",
      };
    }
  }

  // Valida duplicidade de flat com datas sobrepostas dentro do lote
  for (let a = 0; a < flats.length; a++) {
    for (let b = a + 1; b < flats.length; b++) {
      const flA = flats[a];
      const flB = flats[b];
      if (!flA.flatId || flA.flatId === "auto" || !flB.flatId || flB.flatId === "auto") continue;
      if (String(flA.flatId) !== String(flB.flatId)) continue;
      const cinA = a > 0 && flA.sameDatesAsPrimary ? pFlat.checkinDate : flA.checkinDate;
      const coutA = a > 0 && flA.sameDatesAsPrimary ? pFlat.checkoutDate : flA.checkoutDate;
      const cinB = b > 0 && flB.sameDatesAsPrimary ? pFlat.checkinDate : flB.checkinDate;
      const coutB = b > 0 && flB.sameDatesAsPrimary ? pFlat.checkoutDate : flB.checkoutDate;
      if (cinA < coutB && coutA > cinB) {
        const flatNum = flatsList.find((f) => String(f.id) === String(flA.flatId))?.number || flA.flatId;
        return {
          title: `Apt ${flatNum} duplicado no lote`,
          description: `O Apt ${flatNum} foi escolhido no Flat ${a + 1} e no Flat ${b + 1} no mesmo período. Troque um deles ou use Automático.`,
          focusTarget: "flats",
        };
      }
    }
  }

  return null;
}
