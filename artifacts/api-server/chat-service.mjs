import {
  lookupCep,
  lookupCnpj,
  resolveKnownCnpjDirectory,
  isGenericPelincaCompanyAddress,
  enrichCrmEntityWithCnpjData
} from "./lookup.mjs";
import { isValidCpf, isValidCnpj, normalizeTomadorAddressFields } from "./national-nfse.mjs";
import { parseEmailList, getPrimaryEmail } from "./mail-service.mjs";

export function onlyDigits(str = "") {
  return String(str || "").replace(/\D/g, "");
}

function round2Fiscal(v) {
  return Math.round((Number(v) || 0) * 100) / 100;
}

export function isFaturadoReservationBasic(r) {
  if (!r || typeof r !== "object") return false;
  const pm = String(r.paymentMethod || "").trim().toLowerCase();
  return Boolean(
    r.isFaturadoBoleto ||
    pm === "boleto_faturado" ||
    pm === "faturado_boleto" ||
    pm === "boleto" ||
    pm === "faturado_pj" ||
    pm === "faturado_b2b" ||
    String(r.b2bPaymentType || "").trim().toUpperCase() === "FATURADO"
  );
}

/**
 * Retorna o valor efetivamente pago registrado na reserva (considerando paidAmount,
 * amountPaid e soma dos lançamentos válidos em payments, ignorando entradas sintéticas
 * não verificadas em boletos faturados em aberto).
 */
export function resolveReservationEffectivePaidAmount(r) {
  if (!r || typeof r !== "object") return 0;
  const isFat = isFaturadoReservationBasic(r);
  const rawPayments = Array.isArray(r.payments) ? r.payments : [];
  const validPayments = rawPayments.filter((p) => {
    if (!p) return false;
    const amt = Number(p.amount) || 0;
    if (amt <= 0) return false;
    if (isFat && !r.pixEndToEndId && !r.mpPaymentId) {
      const isSynthetic =
        !p.endToEndId &&
        !p.mpPaymentId &&
        !String(p.id || "").startsWith("pay_bol_") &&
        /^(pagamento integral|pagamento inicial|complemento de quita[cç][aã]o)$/i.test(String(p.notes || "").trim());
      if (isSynthetic) return false;
    }
    return true;
  });
  const paymentsSum = round2Fiscal(validPayments.reduce((s, p) => s + Math.max(0, Number(p.amount) || 0), 0));
  const hasRealPaymentEvidence = Boolean(r.pixEndToEndId || r.mpPaymentId || validPayments.length > 0);
  const rawPaidField = round2Fiscal(Math.max(0, Number(r.paidAmount ?? r.amountPaid) || 0));
  const safePaidField = (isFat && !hasRealPaymentEvidence) ? 0 : rawPaidField;
  return round2Fiscal(Math.max(safePaidField, paymentsSum));
}

export function computePaidBoletoConsumptionForReservation(r, db = null) {
  if (!r || !db || !Array.isArray(db.boletos)) return 0;
  const isBolPaid = (st) => {
    const s = String(st || "").trim().toLowerCase();
    return s === "pago" || s === "paid" || s === "liquidado" || s === "quitado" || s === "recebido";
  };
  let totalPaidMbCons = 0;
  for (const b of db.boletos) {
    if (!b || !isBolPaid(b.status)) continue;
    const covers =
      (b.reservationId != null && Number(b.reservationId) === Number(r.id)) ||
      (b.reservationCode && r.code && String(b.reservationCode) === String(r.code));
    if (!covers) continue;
    const consAmt = Number(b.consumptionAmount || 0);
    if (consAmt > 0) {
      totalPaidMbCons = round2Fiscal(totalPaidMbCons + consAmt);
    } else if (Array.isArray(b.minibarOrderIds) && b.minibarOrderIds.length > 0 && Array.isArray(db.minibarOrders)) {
      const sumMb = b.minibarOrderIds.reduce((s, id) => {
        const ord = db.minibarOrders.find((o) => o && String(o.id) === String(id));
        return s + (Number(ord?.totalAmount || ord?.amount || 0));
      }, 0);
      totalPaidMbCons = round2Fiscal(totalPaidMbCons + sumMb);
    }
  }
  return totalPaidMbCons;
}

/**
 * Regra canônica de valor fiscal da NFS-e de Hospedagem:
 * A NFS-e deve refletir SEMPRE o valor efetivamente pago pelo cliente pela hospedagem
 * (ex.: pagamento em cartão com acréscimo de 5%: R$ 252 em vez de R$ 240; valor exato
 * personalizado no cartão; desconto aplicado na quitação), excluindo consumo de frigobar
 * (Anserve) quando embutido, e respeitando aprovação explícita do gestor quando houver.
 */
export function resolveReservationFiscalValue(r, opts = {}) {
  const respectManagerApproved = opts.respectManagerApproved !== false;
  const confFiscal = r?.confirmedFiscalData || null;
  if (respectManagerApproved && confFiscal?.managerApprovedValue && Number(confFiscal.valorServico) > 0) {
    return round2Fiscal(Number(confFiscal.valorServico));
  }

  const diarias = Math.max(1, Number(opts.diarias || r?.quantidadeDiarias || r?.diarias || r?.nights || 1));
  const chargesArr = Array.isArray(r?.charges) ? r.charges : [];
  const inferredConsumptionFromCharges = chargesArr
    .filter((c) => c && /minibar|frigobar|consumo|consumption|anserve/i.test(String(c.type || c.category || c.title || c.description || "")))
    .reduce((s, c) => s + (Number(c.amount) || 0), 0);
  const consumptionFromCharges = Math.max(
    0,
    round2Fiscal(opts.consumptionFromCharges !== undefined ? opts.consumptionFromCharges : inferredConsumptionFromCharges)
  );
  const paidBoletoConsumption = Math.max(
    0,
    round2Fiscal(
      opts.paidBoletoConsumption !== undefined
        ? opts.paidBoletoConsumption
        : (opts.db ? computePaidBoletoConsumptionForReservation(r, opts.db) : 0)
    )
  );

  let baseAccomm = opts.baseAccommodationAmount !== undefined && opts.baseAccommodationAmount !== null
    ? round2Fiscal(Number(opts.baseAccommodationAmount) || 0)
    : 0;
  if (baseAccomm <= 0 && r) {
    const rawTot = round2Fiscal(Number(r.totalAmount || r.valorTotal || r.totalPrice || r.price || 0));
    if (rawTot > 0) {
      baseAccomm = Math.max(0, round2Fiscal(rawTot - consumptionFromCharges));
    } else if (Number(r.dailyRate || opts.fallbackDailyRate || 0) > 0) {
      baseAccomm = round2Fiscal(Number(r.dailyRate || opts.fallbackDailyRate) * diarias);
    }
  }
  if (baseAccomm <= 0 && Number(opts.fallbackValor || 0) > 0) {
    baseAccomm = round2Fiscal(Number(opts.fallbackValor));
  }

  if (!r || typeof r !== "object") return baseAccomm;

  const rawPaid = resolveReservationEffectivePaidAmount(r);
  if (rawPaid <= 0) return baseAccomm;

  let consumoEmbutidoNoPago = 0;
  if (paidBoletoConsumption > 0) {
    consumoEmbutidoNoPago = Math.min(rawPaid, paidBoletoConsumption);
  } else if (consumptionFromCharges > 0 && rawPaid >= baseAccomm + consumptionFromCharges - 0.05) {
    consumoEmbutidoNoPago = consumptionFromCharges;
  }
  const paidForAccommodation = Math.max(0, round2Fiscal(rawPaid - consumoEmbutidoNoPago));
  if (paidForAccommodation <= 0) return baseAccomm;

  const paySt = String(r.paymentStatus || "").trim().toLowerCase();
  const isSettledStatus = ["pago_total", "pago", "paid", "pago_integralmente"].includes(paySt);
  const hasPendingExt = Boolean(r.pendingStayExtension && r.pendingStayExtension.status === "pending_payment");

  // 1) Se o valor efetivamente pago em hospedagem excede a tarifa base (ex.: Cartão +5%: 252 vs 240),
  //    a NFS-e SEMPRE reflete o valor pago.
  if (paidForAccommodation > baseAccomm + 0.01) {
    return paidForAccommodation;
  }

  // 2) Se a reserva está quitada sem extensão pendente, a NFS-e reflete exatamente o valor pago
  //    (cobrindo também descontos ou valor exato no cartão abaixo da tarifa PIX).
  if (isSettledStatus && !hasPendingExt) {
    return paidForAccommodation;
  }

  return baseAccomm;
}

function toTitleCaseLocal(str = "") {
  return String(str || "")
    .trim()
    .replace(/\s+/g, " ");
}

export function formatCpfCnpj(doc = "") {
  const d = onlyDigits(doc);
  if (d.length === 11) {
    return d.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, "$1.$2.$3-$4");
  }
  if (d.length === 14) {
    return d.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, "$1.$2.$3/$4-$5");
  }
  return doc;
}

export function artigoParaNome(nome = "") {
  const primeiroNome = String(nome).trim().split(" ")[0].toLowerCase();
  const nomesFemininos = ["maria", "ana", "patricia", "camila", "juliana", "alessandra", "mariana", "fernanda", "carolina", "claudia", "luciana", "amanda", "gabriela", "beatriz", "larissa", "vanessa", "bruna", "jessica", "aline", "leticia"];
  if (nomesFemininos.includes(primeiroNome) || primeiroNome.endsWith("a")) {
    return "da";
  }
  return "do";
}

// ─── Extrator & Higienizador de Exigências de Corpo da NFS-e (Vouchers B2B) ──
function normCompareToken(v = "") {
  return String(v || "")
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]/g, "");
}

function buildExistingIdTokenSet(existingIds = {}) {
  const set = new Set();
  for (const val of [
    existingIds?.b2bNumber,
    existingIds?.b2bReservationNumber,
    existingIds?.externalReservationNumber,
    existingIds?.rloc,
    existingIds?.b2bLocatorRloc,
    existingIds?.costCenter,
    existingIds?.companyName,
    existingIds?.agencyName
  ]) {
    const t = normCompareToken(val);
    if (t && t.length >= 2) set.add(t);
  }
  return set;
}

const OPERATIONAL_ONLY_CLAUSE_REGEX = new RegExp(
  [
    // Regras de privacidade / sigilo com o hóspede
    "\\bn[aã]o\\s+(?:entregar|exibir|mostrar|repassar|informar|enviar)\\s+(?:a\\s+)?(?:nota(?:\\s+fiscal)?|nfs?-?e|nf|valores?)\\b",
    "\\bocultar\\s+(?:valores?|nota|nf)\\s+do\\s+h[oó]spede\\b",
    // Regras de envio/encaminhamento de e-mail ou portal
    "^\\s*(?:enviar|encaminhar|remeter|mandar|disponibilizar|subir|anexar|postar|protocolar)\\s+(?:as?\\s+|os?\\s+)?(?:notas?\\s+fiscais?|nfs?-?e|nf|boletos?|pdf|xml|documenta[cç][aã]o|faturamento)\\b",
    "\\b(?:enviar|encaminhar|remeter)\\s+(?:exclusivamente\\s+|somente\\s+|apenas\\s+)?para\\b",
    "\\binstru[cç][oõ]es\\s+para\\s+envio\\s+da\\s+documenta[cç][aã]o\\b",
    "\\bdados\\s+para\\s+(?:emiss[aã]o\\s+d[aeo]\\s+nota\\s+fiscal|encaminhamento\\s+da\\s+documenta[cç][aã]o)\\b",
    // Instruções de tomador/emissão operacional que já vão na tag Tomador
    "^\\s*(?:\\d+\\.\\s*)?emitir\\s+(?:uma\\s+)?(?:nota(?:\\s+fiscal)?|nfs?-?e|nf)\\s+(?:para\\s+cada\\s+uh|para\\b|contra\\b|em\\s+nome\\b)",
    "^\\s*(?:\\d+\\.\\s*)?faturar\\s+(?:para|contra|em\\s+nome)\\b",
    "^\\s*nf\\s+emitida\\s+para\\s+o\\s+h[oó]spede\\b",
    // Metadados operacionais internos / tarifa / pagamento
    "^\\s*(?:tarifa\\s+(?:net|comissionada)|debitar\\s+somente|geracao\\s+de\\s+reserva|pagamento\\s+(?:faturado|cart[aã]o)|cart[aã]o\\s+virtual|vcn)\\b",
    "^\\s*(?:ag[eê]ncia|cliente|empresa|cnpj|endere[cç]o|cep|telefone|e-?mail)\\s*[:\\-]",
    // Lembretes genéricos sobre campos que o padrão já imprime
    "^(?:informar|constar|incluir|mencionar)\\s+(?:obrigatoriamente\\s+)?(?:o\\s+|a\\s+|os\\s+|as\\s+)?(?:nome\\s+do\\s+h[oó]spede|per[ií]odo|datas?\\s+de\\s+check-?in|check-?in|check-?out|di[aá]rias|rloc|centro\\s+de\\s+custo)(?:\\s*(?:,|e|\\/)\\s*(?:nome\\s+do\\s+h[oó]spede|per[ií]odo|datas?\\s+de\\s+check-?in|check-?in|check-?out|quantidade\\s+de\\s+di[aá]rias|di[aá]rias|rloc|localizador|centro\\s+de\\s+custo|n[uú]mero\\s+da\\s+reserva|apartamento|flat|valor))+\\s*(?:no\\s+corpo|na\\s+nota(?:\\s+fiscal)?|na\\s+nfs?-?e|na\\s+descri[cç][aã]o)?\\.?$",
    "^\\s*(?:rloc|centro\\s+de\\s+custo|nome\\s+do\\s+h[oó]spede|per[ií]odo)\\s+obrigat[oó]ri[oa]\\s+(?:no\\s+corpo|na\\s+nota|na\\s+nfs?-?e|na\\s+descri[cç][aã]o)\\.?$"
  ].join("|"),
  "i"
);

export function sanitizeNfseBodyInstructions(rawText = "", existingIds = {}, options = {}) {
  const input = String(rawText || "").replace(/\r\n/g, "\n").trim();
  if (!input) return "";

  const preserveManual = Boolean(options?.preserveManual);
  const existingTokens = buildExistingIdTokenSet(existingIds);

  const rawClauses = input
    .split(/\n+|\s*\|\s*|\s*;\s*|(?<=[.!?])\s+(?=[A-ZÁÉÍÓÚÀÂÊÔÃÕÇ0-9])/)
    .map(c => c.replace(/\s+/g, " ").trim())
    .filter(Boolean);

  const kept = [];
  const seenKeys = new Set();

  for (let clause of rawClauses) {
    // Remove e-mails e URLs soltos para nunca vazarem na NFS-e
    clause = clause
      .replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, "")
      .replace(/https?:\/\/\S+/gi, "")
      .replace(/\(\s*\)/g, "")
      .replace(/\s+/g, " ")
      .replace(/^[\s\-•·,:;.|]+|[\s\-•·,:;|]+$/g, "")
      .trim();

    if (!clause || clause.length < 3) continue;

    if (!preserveManual && OPERATIONAL_ONLY_CLAUSE_REGEX.test(clause)) {
      continue;
    }

    // Evita repetir isoladamente "Centro de Custo: X" ou "RLOC: X" já presentes na linha Identificadores
    const kvMatch = clause.match(/^(?:Centro\s+de\s+Custo|CC|Cliente\s+Id|Localizador\s+RLOC|RLOC|Reserva\s+B2B(?:\s+N[º°o.]*)?|Empresa|Ag[eê]ncia)\s*[:\-]+\s*(.+)$/i);
    if (kvMatch) {
      const valToken = normCompareToken(kvMatch[1]);
      if (valToken && existingTokens.has(valToken)) continue;
    }

    const dedupKey = normCompareToken(clause);
    if (!dedupKey || seenKeys.has(dedupKey) || existingTokens.has(dedupKey)) continue;
    seenKeys.add(dedupKey);
    kept.push(clause);
  }

  return kept.join(" | ").slice(0, 450).trim();
}

export function extractNfseBodyInstructionsFromText(rawText = "", existingIds = {}) {
  const text = String(rawText || "").replace(/\r\n/g, "\n").trim();
  if (!text) return "";

  const existingTokens = buildExistingIdTokenSet(existingIds);
  const collected = [];
  const seenTokens = new Set();

  const pushUnique = (label, value) => {
    const cleanVal = String(value || "")
      .replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, "")
      .replace(/https?:\/\/\S+/gi, "")
      .replace(/\s+/g, " ")
      .replace(/^[:\-\s.,;|/]+|[:\-\s.,;|/]+$/g, "")
      .trim();
    if (!cleanVal || cleanVal.length < 2) return;
    if (/^(?:sim|nao|não|n\/?a|obrigat[oó]ri[oa]|constar|informar|nota|fiscal|envio|enviar|para|com|sem)$/i.test(cleanVal)) return;
    const valTok = normCompareToken(cleanVal);
    if (!valTok || existingTokens.has(valTok) || seenTokens.has(valTok)) return;
    seenTokens.add(valTok);
    collected.push(label ? `${label}: ${cleanVal}` : cleanVal);
  };

  // 1. Campos estruturados comuns em vouchers corporativos que não estão nos campos B2B padrão
  const structuredPatterns = [
    {
      label: "Pedido de Compra",
      re: /\b(?:Pedido\s+de\s+Compra|Ordem\s+de\s+Compra|N[º°o.]*\s*(?:do\s+)?Pedido(?:\s+de\s+Compra)?|Purchase\s+Order|\bO\.?C\.?\b|\bP\.?O\.?\b)\s*(?:n[º°o.]*\s*)?[:\-]+[^\S\r\n]*([A-Za-z0-9][A-Za-z0-9._\/-]{1,40})/gi
    },
    {
      label: "OS",
      re: /\b(?:Ordem\s+de\s+Servi[cç]o|N[º°o.]*\s*(?:da\s+)?O\.?S\.?|\bO\.?S\.?\b)\s*(?:n[º°o.]*\s*)?[:\-]+[^\S\r\n]*([A-Za-z0-9][A-Za-z0-9._\/-]{1,40})/gi
    },
    {
      label: "Requisição",
      re: /\b(?:Requisi[cç][aã]o|Solicita[cç][aã]o\s+de\s+Viagem|N[º°o.]*\s*(?:da\s+)?Requisi[cç][aã]o|\bR\.?C\.?\b|\bS\.?R\.?\b)\s*(?:n[º°o.]*\s*)?[:\-]+[^\S\r\n]*([A-Za-z0-9][A-Za-z0-9._\/-]{1,40})/gi
    },
    {
      label: "Contrato",
      re: /\b(?:N[º°o.]*\s*(?:do\s+)?)?Contrato\s*(?:n[º°o.]*\s*)?[:\-]+[^\S\r\n]*([A-Za-z0-9][A-Za-z0-9._\/-]{1,40})/gi
    },
    {
      label: "Projeto",
      re: /\b(?:C[oó]digo\s+do\s+Projeto|Projeto|PEP|Elemento\s+PEP|WBS)\s*(?:n[º°o.]*\s*)?[:\-]+[^\S\r\n]*([A-Za-z0-9][A-Za-z0-9._\/ -]{1,45}?)(?=(?:\s*[|,;.\r\n]|\s+(?:Centro|C[oó]digo|CNPJ|CPF|E-?mail|Enviar|Emitir|H[oó]spede|Check-?in)|$))/gi
    },
    {
      label: "Matrícula",
      re: /\b(?:Matr[ií]cula|Registro\s+Funcional|ID\s+Colaborador|C[oó]digo\s+Colaborador)\s*(?:n[º°o.]*\s*)?[:\-]+[^\S\r\n]*([A-Za-z0-9][A-Za-z0-9._\/-]{1,32})/gi
    },
    {
      label: "Código Identificador",
      re: /\b(?:C[oó]digo\s+Identificador|C[oó]d\.?\s*Identificador|Protocolo(?:\s+de\s+Viagem)?|N[º°o.]*\s*(?:da\s+)?Autoriza[cç][aã]o)\s*(?:n[º°o.]*\s*)?[:\-]+[^\S\r\n]*([A-Za-z0-9][A-Za-z0-9._\/-]{1,40})/gi
    },
    {
      label: "Conta Contábil",
      re: /\b(?:Conta\s+Cont[aá]bil|Unidade\s+de\s+Neg[oó]cio|Aprovador)\s*[:\-]+[^\S\r\n]*([A-Za-z0-9ÁÉÍÓÚÀÂÊÔÃÕÇáéíóúàâêôãõç][A-Za-z0-9ÁÉÍÓÚÀÂÊÔÃÕÇáéíóúàâêôãõç._\/ -]{1,45}?)(?=(?:\s*[|,;.\r\n]|\s+(?:Centro|C[oó]digo|CNPJ|CPF|E-?mail|Enviar|Emitir)|$))/gi
    }
  ];

  for (const { label, re } of structuredPatterns) {
    for (const m of text.matchAll(re)) {
      pushUnique(label, m[1]);
    }
  }

  // 2. Diretivas explícitas mandando constar texto/dado no corpo ou discriminação da NFS-e
  const bodyDirectivePatterns = [
    /(?:informar|constar|inserir|incluir|mencionar|destacar|discriminar|descrever|especificar|colocar|citar|indicar)\s+(?:obrigatoriamente\s+)?(?:no\s+corpo|na\s+descri[cç][aã]o|na\s+discrimina[cç][aã]o|nas\s+observa[cç][oõ]es|no\s+campo\s+de\s+(?:descri[cç][aã]o|discrimina[cç][aã]o|observa[cç][oõ]es))\s+(?:d[ae]\s+(?:nota(?:\s+fiscal)?|nfs?-?e|servi[cç]os?)\s*)?[:\-]+[^\S\r\n]*([^\r\n;|]+)/gi,
    /(?:observa[cç][aã]o|observa[cç][oõ]es|texto|informa[cç][oõ]es?)\s+(?:obrigat[oó]ri[ao]s?\s+)?(?:para\s+(?:o\s+)?corpo|no\s+corpo|na\s+descri[cç][aã]o|na\s+discrimina[cç][aã]o)\s+d[ae]\s+(?:nota(?:\s+fiscal)?|nfs?-?e)\s*[:\-]+[^\S\r\n]*([^\r\n;|]+)/gi
  ];

  for (const pat of bodyDirectivePatterns) {
    for (const m of text.matchAll(pat)) {
      const cleanedDirective = sanitizeNfseBodyInstructions(m[1], existingIds);
      if (cleanedDirective) {
        const dTok = normCompareToken(cleanedDirective);
        if (dTok && !seenTokens.has(dTok) && !Array.from(seenTokens).some(st => dTok.includes(st) && st.length >= 4 && cleanedDirective.length <= 60)) {
          seenTokens.add(dTok);
          collected.push(cleanedDirective);
        }
      }
    }
  }

  return sanitizeNfseBodyInstructions(collected.join(" | "), existingIds);
}

// ─── Construtores Oficiais do Studio /notas (Padrão, Corporativo & Consolidado) ─
export function buildStandardDescription(
  guestName = "Hóspede",
  flat = "",
  checkin = "",
  checkout = "",
  diarias = 1,
  extra = {}
) {
  let desc = `Nota relativa à hospedagem de ${guestName || "Hóspede"}`;
  if (flat) desc += `, no Flat ${flat}`;
  desc += ".\nLocal: CorpFlats.";
  desc += "\nRua Conselheiro Otaviano, 209 - Centro, Campos dos Goytacazes - RJ";
  if (diarias) desc += `\nQuantidade de diárias: ${diarias}`;
  if (checkin) desc += `\nCheck-in: ${checkin}`;
  if (checkout) desc += `\nCheck-out: ${checkout}`;
  const idParts = [];
  if (extra?.b2bNumber) idParts.push(`Reserva B2B Nº ${extra.b2bNumber}`);
  if (extra?.rloc) idParts.push(`RLOC: ${extra.rloc}`);
  if (extra?.costCenter) idParts.push(`CC: ${extra.costCenter}`);
  if (idParts.length > 0) {
    desc += `\nRef.: ${idParts.join(" | ")}`;
  }
  const explicitBody = String(extra?.nfseBodyInstructions || "").trim();
  const resolvedBody = explicitBody
    ? sanitizeNfseBodyInstructions(explicitBody, extra, { preserveManual: true })
    : (extra?.invoicingInstructions ? extractNfseBodyInstructionsFromText(extra.invoicingInstructions, extra) : "");
  if (resolvedBody) {
    desc += `\nObservações: ${resolvedBody}`;
  }
  return desc;
}

export function buildCorporateDescription(
  guestName = "Hóspede",
  flat = "",
  checkin = "",
  checkout = "",
  diarias = 1,
  extra = {}
) {
  let desc = `Nota fiscal de prestação de serviços de hospedagem corporativa referente ao hóspede/colaborador ${guestName || "Hóspede"}`;
  if (flat) desc += `, no Flat ${flat}`;
  desc += ".\nLocal: CorpFlats.";
  desc += "\nRua Conselheiro Otaviano, 209 - Centro, Campos dos Goytacazes - RJ";
  if (diarias) desc += `\nQuantidade de diárias: ${diarias}`;
  if (checkin) desc += `\nCheck-in: ${checkin}`;
  if (checkout) desc += `\nCheck-out: ${checkout}`;
  const idParts = [];
  if (extra?.b2bNumber) idParts.push(`Reserva B2B Nº ${extra.b2bNumber}`);
  if (extra?.rloc) idParts.push(`Localizador RLOC: ${extra.rloc}`);
  if (extra?.costCenter) idParts.push(`Centro de Custo: ${extra.costCenter}`);
  if (extra?.companyName) idParts.push(`Empresa: ${extra.companyName}`);
  if (extra?.agencyName) idParts.push(`Agência: ${extra.agencyName}`);
  if (idParts.length > 0) {
    desc += `\nIdentificadores: ${idParts.join(" | ")}`;
  }
  const explicitBody = String(extra?.nfseBodyInstructions || "").trim();
  const resolvedBody = explicitBody
    ? sanitizeNfseBodyInstructions(explicitBody, extra, { preserveManual: true })
    : (extra?.invoicingInstructions ? extractNfseBodyInstructionsFromText(extra.invoicingInstructions, extra) : "");
  if (resolvedBody) {
    desc += `\nObservações: ${resolvedBody}`;
  }
  return desc;
}

export function buildConsolidatedNfseDescription(reservations = [], options = {}) {
  const list = (Array.isArray(reservations) ? reservations : []).filter(Boolean);
  const isCorporate = options?.isCorporate !== undefined
    ? Boolean(options.isCorporate)
    : ["company", "agency", "pj"].includes(String(options?.recipientType || options?.tomadorType || "").trim().toLowerCase());

  const formatBrl = (v) =>
    Number(v || 0).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  // Deduplica segmentos históricos de troca de flat quando presentes
  const filteredItems = list.filter(item => !item?.isRoomMoveHistoricalSegment);
  const effectiveItems = filteredItems.length > 0 ? filteredItems : list;

  const lines = [
    isCorporate
      ? "Faturamento consolidado referente aos serviços de hospedagem corporativa para os seguintes hóspedes/colaboradores:"
      : "Faturamento consolidado referente aos serviços de hospedagem para os seguintes hóspedes:"
  ];

  let computedTotal = 0;
  const bodyNotesSet = new Set();
  const bodyNotesList = [];

  for (const item of effectiveItems) {
    const checkIn = item.checkinDate ? String(item.checkinDate).substring(0, 10) : "";
    const rawCheckout = (item.earlyCheckout && item.originalCheckoutDate)
      ? item.originalCheckoutDate
      : item.checkoutDate;
    const checkOut = rawCheckout ? String(rawCheckout).substring(0, 10) : "";
    let diarias = Number(item.quantidadeDiarias || item.diarias || item.nights) || 1;
    if (checkIn && checkOut) {
      const t1 = new Date(checkIn).getTime();
      const t2 = new Date(checkOut).getTime();
      if (!isNaN(t1) && !isNaN(t2) && t2 > t1) {
        diarias = Math.max(1, Math.round((t2 - t1) / 86400000));
      }
    }
    const itemVal = typeof options?.getItemAmount === "function"
      ? Number(options.getItemAmount(item) || 0)
      : resolveReservationFiscalValue(item, {
          baseAccommodationAmount: item.accommodationAmount != null ? Number(item.accommodationAmount) : undefined,
          diarias
        });
    computedTotal += itemVal;

    const guestLabel = item.guestName || item.guest?.fullName || (isCorporate ? "Colaborador" : "Hóspede");
    const flatLabel = item.flatNumber ? `Flat ${item.flatNumber}` : "Flat N/D";
    const idTags = [
      (item.b2bReservationNumber || item.externalReservationNumber)
        ? `B2B #${item.b2bReservationNumber || item.externalReservationNumber}`
        : "",
      item.b2bLocatorRloc ? `RLOC ${item.b2bLocatorRloc}` : "",
      item.costCenter ? `CC ${item.costCenter}` : ""
    ].filter(Boolean).join(" | ");

    const periodPart = checkIn && checkOut ? `, ${checkIn} a ${checkOut}` : "";
    const diariasPart = ` - ${diarias} ${diarias === 1 ? "diária" : "diárias"}`;
    const tagsPart = idTags ? ` [${idTags}]` : "";
    lines.push(`• ${guestLabel} (${flatLabel}${periodPart}${diariasPart}${tagsPart}): R$ ${formatBrl(itemVal)}`);

    const itemExtra = {
      b2bNumber: item.b2bReservationNumber || item.externalReservationNumber || undefined,
      rloc: item.b2bLocatorRloc || undefined,
      costCenter: item.costCenter || undefined,
      companyName: item.companyName || undefined,
      agencyName: item.agencyTradeName || item.agencyName || undefined
    };
    const explicitBody = String(item.nfseBodyInstructions || "").trim();
    const resolvedItemBody = explicitBody
      ? sanitizeNfseBodyInstructions(explicitBody, itemExtra, { preserveManual: true })
      : (item.invoicingInstructions ? extractNfseBodyInstructionsFromText(item.invoicingInstructions, itemExtra) : "");
    if (resolvedItemBody) {
      const k = normCompareToken(resolvedItemBody);
      if (k && !bodyNotesSet.has(k)) {
        bodyNotesSet.add(k);
        bodyNotesList.push(resolvedItemBody);
      }
    }
  }

  const finalTotal = options?.totalAmount !== undefined && Number(options.totalAmount) > 0
    ? Number(options.totalAmount)
    : Math.round(computedTotal * 100) / 100;

  lines.push(`Valor Total: R$ ${formatBrl(finalTotal)}.`);
  lines.push("Local: CorpFlats.");
  lines.push("Rua Conselheiro Otaviano, 209 - Centro, Campos dos Goytacazes - RJ");

  if (bodyNotesList.length > 0) {
    lines.push(`Observações: ${bodyNotesList.join(" | ").slice(0, 450)}`);
  }

  return lines.join("\n");
}

export function extractNormalizedGuestAddress(src = {}, fallbackDoc = "") {
  const docDigits = onlyDigits(src?.documentNumber || src?.document || src?.cpf || src?.guestDocument || src?.tomadorCpfCnpj || fallbackDoc || "");
  let rawEnd = String(src?.street || src?.logradouro || src?.guestStreet || src?.address || src?.guestAddress || src?.endereco || src?.tomadorEndereco || "").trim();
  let rawNum = String(src?.streetNumber || src?.number || src?.numero || src?.guestStreetNumber || src?.tomadorNumero || "").trim();
  let rawComp = String(src?.complement || src?.complemento || src?.guestComplement || src?.tomadorComplemento || "").trim();
  let rawBairro = String(src?.neighborhood || src?.bairro || src?.guestNeighborhood || src?.tomadorBairro || "").trim();
  let rawCidade = String(src?.city || src?.cidade || src?.guestCity || src?.tomadorCidade || "").trim();
  let rawUf = String(src?.state || src?.uf || src?.guestState || src?.tomadorUf || "").trim().toUpperCase();
  let rawCep = onlyDigits(src?.cep || src?.zipCode || src?.guestCep || src?.tomadorCep || "");
  let rawIbge = onlyDigits(src?.ibgeCode || src?.codigoMunicipio || src?.tomadorCodigoMunicipio || "");

  if (rawCidade.includes("/")) {
    const parts = rawCidade.split("/").map(s => s.trim()).filter(Boolean);
    if (parts.length >= 2 && parts[parts.length - 1].length === 2) {
      rawUf = parts[parts.length - 1].toUpperCase();
      rawCidade = parts.slice(0, -1).join(" / ");
    }
  }
  if (rawEnd.includes(" - ")) {
    const dashParts = rawEnd.split(" - ").map(s => s.trim()).filter(Boolean);
    if (dashParts.length >= 2) {
      if (!rawBairro || rawBairro.toLowerCase() === "pelinca") {
        rawBairro = dashParts[dashParts.length - 1];
      }
      rawEnd = dashParts.slice(0, -1).join(" - ");
    }
  }
  const commaMatch = rawEnd.match(/^(.+?),\s*(\d+[A-Za-z0-9\/-]*|S\/?N)$/i);
  if (commaMatch) {
    rawEnd = commaMatch[1].trim();
    if (!rawNum || rawNum === "100") rawNum = commaMatch[2].trim();
  }

  const isGenericPelinca = isGenericPelincaCompanyAddress({
    address: rawEnd,
    number: rawNum,
    cep: rawCep
  });
  if (isGenericPelinca && docDigits === "12585736792") {
    return {
      logradouro: "Rua Sebastião Rangel",
      numero: "26",
      complemento: rawComp,
      bairro: "Parque Turf Club",
      cidade: "Campos dos Goytacazes",
      uf: "RJ",
      cep: "28024030",
      ibge: "3301009"
    };
  }
  if (isGenericPelinca && docDigits.length === 14) {
    const knownPj = resolveKnownCnpjDirectory(docDigits);
    if (knownPj) {
      return {
        logradouro: knownPj.logradouro,
        numero: knownPj.numero || "S/N",
        complemento: rawComp || knownPj.complemento || "",
        bairro: knownPj.bairro || "Centro",
        cidade: knownPj.cidade || "São Paulo",
        uf: knownPj.uf || "SP",
        cep: knownPj.cep || "",
        ibge: knownPj.codigoMunicipio || "3550308"
      };
    }
  }

  if (isGenericPelinca && (!rawCep || rawCep === "28035000")) {
    const hasRealNonCamposCity = Boolean(rawCidade && !/^campos(\s+dos\s+go[yi]tacazes)?$/i.test(rawCidade));
    return {
      logradouro: "",
      numero: "",
      complemento: rawComp || "",
      bairro: "",
      cidade: hasRealNonCamposCity ? rawCidade : "",
      uf: hasRealNonCamposCity ? rawUf : "",
      cep: "",
      ibge: hasRealNonCamposCity ? rawIbge : ""
    };
  }

  const norm = normalizeTomadorAddressFields({
    tomadorStreet: rawEnd,
    tomadorEndereco: rawEnd,
    tomadorNumero: rawNum,
    tomadorComplemento: rawComp,
    tomadorBairro: rawBairro,
    tomadorCep: rawCep,
    tomadorCidade: rawCidade,
    tomadorUf: rawUf,
    tomadorCodigoMunicipio: rawIbge
  });

  return {
    logradouro: (!isGenericPelinca && rawEnd) ? (norm.logradouro || rawEnd) : "",
    numero: (!isGenericPelinca && (rawNum || norm.numero !== "100")) ? (rawNum || norm.numero) : "",
    complemento: norm.complemento || rawComp || "",
    bairro: (!isGenericPelinca && (rawBairro || norm.bairro !== "Pelinca")) ? (rawBairro || norm.bairro) : "",
    cidade: rawCidade || (rawCep && rawCep !== "28035000" ? norm.cidade : "") || "",
    uf: rawUf || (rawCidade || (rawCep && rawCep !== "28035000") ? norm.uf : "") || "",
    cep: (rawCep && rawCep !== "28035000") ? rawCep : ((!isGenericPelinca && norm.cep && norm.cep !== "28035000") ? norm.cep : ""),
    ibge: rawIbge || (rawCidade || (rawCep && rawCep !== "28035000") ? norm.ibge : "") || ""
  };
}

/**
 * Motor Oficial Unificado da Plataforma /notas:
 * Monta exatamente os mesmos dados de Tomador, Endereço, Discriminação e Valores
 * que o painel /notas pré-carrega para uma reserva.
 * Tanto o painel /notas quanto a Sofia (WhatsApp) consomem esta mesma fonte oficial.
 */
export function buildOfficialNfseDraftForReservation(db, options = {}) {
  const isResObject = options && typeof options === "object" && ("checkinDate" in options || "flatNumber" in options || "guestName" in options) && !("reservation" in options);
  const r = isResObject ? options : (options?.reservation || null);
  const preferType = isResObject ? null : (options?.preferType || options?.invoiceRecipientType || null);

  const firstResSlot = Array.isArray(r?.guests) && r.guests.length > 0 ? r.guests[0] : null;
  const checkinInfo = r?.checkinData || r?.fnrh || null;

  const callerPhoneNum = onlyDigits(options?.cleanTarget || options?.phone || "");
  const resGuestPhoneNum = onlyDigits(r?.guestPhone || r?.phone || r?.whatsapp || firstResSlot?.phone || "");
  const reqPhoneNum = onlyDigits(r?.requesterInfo?.phone || r?.requesterInfo?.whatsapp || r?.requesterPhone || "");
  const reqPhoneLast8 = reqPhoneNum.length >= 8 ? reqPhoneNum.slice(-8) : "";
  const resGuestPhoneLast8 = resGuestPhoneNum.length >= 8 ? resGuestPhoneNum.slice(-8) : "";
  const callerPhoneLast8 = callerPhoneNum.length >= 8 ? callerPhoneNum.slice(-8) : "";

  const normPersonName = (val = "") =>
    String(val || "").trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const resRealGuestName = (r?.guestName && !/^(h[oó]spede(\s*\d+|\s+a\s+definir|\s+titular|\s+b2b)?|a\s+definir.*)$/i.test(String(r.guestName).trim()))
    ? String(r.guestName).trim()
    : "";
  const reqPersonName = String(r?.requesterInfo?.name || "").trim();
  const isRequesterDifferentPerson = Boolean(
    r &&
    (r.requesterType === "other_person" || r.requesterType === "company" || r.requesterType === "agency_b2b" || reqPersonName) &&
    (
      (resRealGuestName && reqPersonName && normPersonName(resRealGuestName) !== normPersonName(reqPersonName)) ||
      (reqPhoneLast8 && resGuestPhoneLast8 && reqPhoneLast8 !== resGuestPhoneLast8) ||
      (r.requesterType && r.requesterType !== "guest" && !resRealGuestName)
    )
  );
  const isCallerThirdPartyRequester = Boolean(
    callerPhoneLast8 &&
    reqPhoneLast8 &&
    callerPhoneLast8 === reqPhoneLast8 &&
    (!resGuestPhoneLast8 || resGuestPhoneLast8 !== callerPhoneLast8 || isRequesterDifferentPerson)
  );

  // Para buscar o HÓSPEDE da reserva, prioriza estritamente o telefone do hóspede (nunca o telefone do solicitante terceiro)
  const cleanPhoneNum = resGuestPhoneNum || (!isCallerThirdPartyRequester ? callerPhoneNum : "");
  const phoneLast8 = cleanPhoneNum.length >= 8 ? cleanPhoneNum.slice(-8) : "";

  const allGuests = Array.isArray(db?.guests) ? db.guests : [];
  const allCompanies = Array.isArray(db?.companies) ? db.companies : [];
  const allAgencies = Array.isArray(db?.agencies) ? db.agencies : [];
  const allAccounts = Array.isArray(db?.guestAccounts) ? db.guestAccounts : [];
  const allInvoices = Array.isArray(db?.invoices) ? db.invoices : [];

  const resDocDigits = onlyDigits(
    r?.guestDocument || r?.guestCpf || r?.document || r?.cpf ||
    firstResSlot?.cpf || firstResSlot?.document || ""
  );

  // Localiza hóspede(s) no CRM blindando contra colisão com Solicitante Terceiro (other_person)
  const matchingGuests = allGuests.filter(g => {
    if (!g) return false;
    if (options?.guest && (g === options.guest || (options.guest.id && String(g.id) === String(options.guest.id)))) return true;
    if (r?.guestId && String(g.id) === String(r.guestId)) return true;

    // Se este registro de CRM é exclusivamente o Solicitante Terceiro desta reserva (e não o hóspede), exclui do pool do hóspede
    const isThisRecordThirdPartyRequester = Boolean(
      isRequesterDifferentPerson && (
        (r?.requesterInfo?.guestId && String(g.id) === String(r.requesterInfo.guestId) && String(g.id) !== String(r?.guestId || "")) ||
        (Array.isArray(g.tags) && g.tags.includes("solicitante_terceiro") && resRealGuestName && normPersonName(g.fullName || g.name) !== normPersonName(resRealGuestName))
      )
    );
    if (isThisRecordThirdPartyRequester) return false;

    const gDoc = onlyDigits(g.documentNumber || g.document || g.cpf || g.cpfCnpj || "");
    if (resDocDigits && resDocDigits.length >= 11 && gDoc === resDocDigits) return true;
    if (resRealGuestName && normPersonName(g.fullName || g.name) === normPersonName(resRealGuestName)) return true;

    const gPhone = onlyDigits(g.phone || g.whatsapp || "");
    // Só casa por telefone se não houver conflito de nome com o hóspede titular da reserva
    if (phoneLast8 && gPhone && (gPhone === cleanPhoneNum || gPhone.endsWith(phoneLast8) || cleanPhoneNum.endsWith(gPhone.slice(-8)))) {
      if (resRealGuestName && (g.fullName || g.name) && normPersonName(g.fullName || g.name) !== normPersonName(resRealGuestName)) {
        return false;
      }
      return true;
    }
    return false;
  });

  matchingGuests.sort((a, b) => {
    const score = (g) => {
      let s = 0;
      const d = onlyDigits(g.documentNumber || g.document || g.cpf || "");
      if (d.length >= 11) s += 100;
      if (g.street || g.logradouro || g.address || g.endereco) s += 30;
      if (g.email || g.financialEmail) s += 20;
      if (g.cep || g.zipCode) s += 10;
      if (r?.guestId && String(g.id) === String(r.guestId)) s += 15;
      return s;
    };
    return score(b) - score(a);
  });

  if (options?.guest && !matchingGuests.includes(options.guest)) {
    matchingGuests.unshift(options.guest);
  }

  const primaryGuest = matchingGuests[0] || options?.guest || null;
  const primaryGuestDoc = onlyDigits(
    primaryGuest?.documentNumber || primaryGuest?.document || primaryGuest?.cpf || resDocDigits || ""
  );

  const matchingAccounts = allAccounts.filter(a => {
    if (!a) return false;
    if (primaryGuest?.id && a.guestId && String(a.guestId) === String(primaryGuest.id)) return true;
    const aDoc = onlyDigits(a.document || a.documentNumber || a.cpf || "");
    if (primaryGuestDoc && primaryGuestDoc.length >= 11 && aDoc === primaryGuestDoc) return true;
    const aPhone = onlyDigits(a.phone || "");
    return Boolean(phoneLast8 && aPhone && aPhone.endsWith(phoneLast8));
  });

  const reqDocForFilter = onlyDigits(r?.requesterInfo?.cpf || r?.requesterInfo?.document || r?.requesterDocument || "");
  const prevInvoices = allInvoices.filter(inv => {
    if (!inv || inv.status === "cancelada" || inv.status === "cancelled") return false;
    const invRecType = String(inv.invoiceRecipientType || "").trim().toLowerCase();
    if (["requester", "requester_pf", "other_person", "third_party", "company", "agency"].includes(invRecType)) return false;
    const iDoc = onlyDigits(inv.tomadorCpfCnpj || "");
    if (iDoc.length === 14) return false;
    if (reqDocForFilter && !r?.requesterIsGuest1 && iDoc && iDoc === reqDocForFilter && iDoc !== primaryGuestDoc) return false;
    if (primaryGuestDoc && primaryGuestDoc.length >= 11 && iDoc && iDoc !== primaryGuestDoc) return false;
    if (primaryGuest?.id && inv.guestId && String(inv.guestId) === String(primaryGuest.id)) return true;
    if (primaryGuestDoc && primaryGuestDoc.length >= 11 && iDoc === primaryGuestDoc) return true;
    const iPhone = onlyDigits(inv.tomadorTelefone || "");
    return Boolean(phoneLast8 && iPhone && iPhone.endsWith(phoneLast8));
  });

  const pickNonEmpty = (...vals) => {
    for (const v of vals) {
      if (v !== undefined && v !== null) {
        const s = String(v).trim();
        if (s !== "" && !/^h[oó]spede(\s+\d+)?$/i.test(s)) return s;
      }
    }
    return "";
  };

  const isNonGenericStreet = (v) => {
    const s = String(v || "").trim();
    return Boolean(s && !/^(av\.?\s*pelinca|avenida\s*pelinca)(\s*,\s*100)?(\s*-\s*pelinca)?$/i.test(s));
  };
  const isNonGenericBairro = (v) => {
    const s = String(v || "").trim();
    return Boolean(s && !/^pelinca$/i.test(s));
  };
  const isNonGenericCep = (v) => {
    const s = onlyDigits(v || "");
    return Boolean(s && s !== "28035000");
  };
  const pickNonGeneric = (pred, ...vals) => {
    for (const v of vals) {
      if (pred(v)) return String(v).trim();
    }
    return "";
  };

  // Consolida objeto do Hóspede (idêntico a foundGuest em populateStayFromReservation no /notas)
  const mergedStreet = pickNonGeneric(
    isNonGenericStreet,
    r?.street, r?.guestStreet, r?.guestAddress, r?.address, firstResSlot?.street, checkinInfo?.street, checkinInfo?.address,
    ...matchingGuests.flatMap(g => [g.street, g.logradouro, g.address, g.endereco]),
    ...matchingAccounts.flatMap(a => [a.street, a.logradouro, a.address, a.endereco]),
    ...prevInvoices.map(i => i.tomadorEndereco)
  );
  const mergedCep = pickNonGeneric(
    isNonGenericCep,
    r?.cep, r?.guestCep, firstResSlot?.cep, checkinInfo?.cep,
    ...matchingGuests.flatMap(g => [g.cep, g.zipCode]),
    ...matchingAccounts.flatMap(a => [a.cep, a.zipCode]),
    ...prevInvoices.map(i => i.tomadorCep)
  );
  const mergedGuestSource = {
    street: mergedStreet,
    streetNumber: mergedStreet ? pickNonEmpty(
      r?.streetNumber, r?.guestStreetNumber, firstResSlot?.streetNumber, checkinInfo?.streetNumber,
      ...matchingGuests.flatMap(g => [g.streetNumber, g.number, g.numero]),
      ...matchingAccounts.flatMap(a => [a.streetNumber, a.number, a.numero]),
      ...prevInvoices.map(i => i.tomadorNumero)
    ) : "",
    complement: pickNonEmpty(
      r?.complement, r?.guestComplement, firstResSlot?.complement,
      ...matchingGuests.flatMap(g => [g.complement, g.complemento]),
      ...prevInvoices.map(i => i.tomadorComplemento)
    ),
    neighborhood: pickNonGeneric(
      isNonGenericBairro,
      r?.neighborhood, r?.guestNeighborhood, firstResSlot?.neighborhood, checkinInfo?.neighborhood,
      ...matchingGuests.flatMap(g => [g.neighborhood, g.bairro]),
      ...matchingAccounts.flatMap(a => [a.neighborhood, a.bairro]),
      ...prevInvoices.map(i => i.tomadorBairro)
    ),
    cep: mergedCep,
    city: (mergedStreet || mergedCep) ? pickNonEmpty(
      r?.city, r?.guestCity, firstResSlot?.city, checkinInfo?.city,
      ...matchingGuests.flatMap(g => [g.city, g.cidade, g.municipio]),
      ...matchingAccounts.flatMap(a => [a.city, a.cidade]),
      ...prevInvoices.map(i => i.tomadorCidade)
    ) : "",
    state: (mergedStreet || mergedCep) ? pickNonEmpty(
      r?.state, r?.guestState, firstResSlot?.state, checkinInfo?.state,
      ...matchingGuests.flatMap(g => [g.state, g.uf]),
      ...matchingAccounts.flatMap(a => [a.state, a.uf]),
      ...prevInvoices.map(i => i.tomadorUf)
    ) : "",
    ibgeCode: (mergedStreet || mergedCep) ? pickNonEmpty(
      ...matchingGuests.flatMap(g => [g.ibgeCode, g.codigoMunicipio]),
      ...prevInvoices.map(i => i.tomadorCodigoMunicipio)
    ) : ""
  };

  let guestDoc = "";
  const guestDocCandidates = [
    primaryGuest?.documentNumber, primaryGuest?.document, primaryGuest?.cpf, primaryGuest?.cpfCnpj,
    ...matchingGuests.flatMap(g => [g.documentNumber, g.document, g.cpf, g.cpfCnpj]),
    r?.guestDocument, r?.guestCpf, r?.document, r?.cpf,
    firstResSlot?.cpf, firstResSlot?.document,
    checkinInfo?.cpf, checkinInfo?.document,
    ...matchingAccounts.flatMap(a => [a.cpf, a.document, a.documentNumber]),
    ...prevInvoices.filter(i => onlyDigits(i.tomadorCpfCnpj).length === 11).map(i => i.tomadorCpfCnpj)
  ];
  for (const cand of guestDocCandidates) {
    const d = onlyDigits(cand || "");
    if (d.length === 11 || d.length === 14) {
      guestDoc = d;
      break;
    }
  }

  const guestName = pickNonEmpty(
    options?.guestName,
    resRealGuestName,
    firstResSlot?.name,
    checkinInfo?.fullName, checkinInfo?.name,
    primaryGuest?.fullName, primaryGuest?.name,
    ...matchingGuests.flatMap(g => [g.fullName, g.name]),
    r?.guestName,
    ...matchingAccounts.flatMap(a => [a.fullName, a.name]),
    !isCallerThirdPartyRequester ? options?.senderName : "",
    "Hóspede"
  );

  const guestEmail = pickNonEmpty(
    primaryGuest?.email, primaryGuest?.financialEmail,
    ...matchingGuests.flatMap(g => [g.email, g.financialEmail]),
    r?.guestEmail, firstResSlot?.email,
    checkinInfo?.email,
    ...matchingAccounts.map(a => a.email),
    ...prevInvoices.map(i => i.tomadorEmail),
    guestDoc === "12585736792" ? "millerpessanha@gmail.com" : ""
  ).toLowerCase();

  const guestPhone = onlyDigits(pickNonEmpty(
    r?.guestPhone, r?.phone, r?.whatsapp, firstResSlot?.phone,
    primaryGuest?.phone, primaryGuest?.whatsapp,
    ...matchingGuests.flatMap(g => [g.phone, g.whatsapp]),
    cleanPhoneNum,
    guestDoc === "12585736792" ? "22998505276" : ""
  ));

  const hideFromGuest = Boolean(r?.nfHideFromGuest || options?.nfHideFromGuest);

  const guestPersonalEmailSources = [
    r?.guestEmail,
    r?.email,
    firstResSlot?.email,
    checkinInfo?.email,
    primaryGuest?.email,
    primaryGuest?.financialEmail,
    ...matchingGuests.flatMap(g => [g.email, g.guestEmail, g.financialEmail]),
    ...matchingAccounts.flatMap(a => [a.email, a.guestEmail]),
    ...prevInvoices.filter(i => onlyDigits(i.tomadorCpfCnpj).length === 11).map(i => i.tomadorEmail),
    guestDoc === "12585736792" ? "millerpessanha@gmail.com" : ""
  ];
  const guestPersonalPhoneSet = new Set();
  const guestPersonalPhoneTails = new Set();
  const addGuestPersonalPhone = (raw) => {
    const p = onlyDigits(raw || "");
    if (!p || p.length < 8) return;
    guestPersonalPhoneSet.add(p);
    if (p.length >= 12 && p.startsWith("55")) guestPersonalPhoneSet.add(p.slice(2));
    guestPersonalPhoneTails.add(p.slice(-8));
  };
  const isGuestPersonalPhoneLocal = (raw) => {
    const p = onlyDigits(raw || "");
    if (!p || p.length < 8) return false;
    const localP = (p.length >= 12 && p.startsWith("55")) ? p.slice(2) : p;
    return guestPersonalPhoneSet.has(p) || guestPersonalPhoneSet.has(localP) || guestPersonalPhoneTails.has(p.slice(-8));
  };

  const gpIds = new Set();
  const gpDocs = new Set();
  const addGuestPersonalDoc = (raw) => {
    const d = onlyDigits(raw || "");
    if (d && d.length !== 14) gpDocs.add(d);
  };
  if (r?.guestId) gpIds.add(Number(r.guestId));
  if (primaryGuest?.id) gpIds.add(Number(primaryGuest.id));
  addGuestPersonalDoc(resDocDigits);
  addGuestPersonalDoc(primaryGuestDoc);
  addGuestPersonalPhone(resGuestPhoneNum);
  addGuestPersonalPhone(guestPhone);
  addGuestPersonalPhone(checkinInfo?.phone || checkinInfo?.telefone);
  for (const g of matchingGuests) {
    if (g.id) gpIds.add(Number(g.id));
    addGuestPersonalDoc(g.documentNumber || g.document || g.cpf || g.cpfCnpj);
    addGuestPersonalPhone(g.phone || g.phoneNumber || g.whatsapp);
  }
  for (const a of matchingAccounts) {
    if (a.guestId) gpIds.add(Number(a.guestId));
    addGuestPersonalDoc(a.documentNumber || a.document || a.cpf);
    addGuestPersonalPhone(a.phone || a.phoneNumber || a.whatsapp);
  }
  if (r?.requesterIsGuest1) {
    if (r.requesterEmail) guestPersonalEmailSources.push(r.requesterEmail);
    if (r.requesterInfo?.email) guestPersonalEmailSources.push(r.requesterInfo.email);
    if (r.requesterInfo?.guestId) gpIds.add(Number(r.requesterInfo.guestId));
    addGuestPersonalDoc(r.requesterInfo?.cpf || r.requesterInfo?.document || r.requesterDocument);
    addGuestPersonalPhone(r.requesterPhone || r.requesterInfo?.phone || r.requesterInfo?.whatsapp);
  }
  if (Array.isArray(r?.guests)) {
    for (const rg of r.guests) {
      if (!rg) continue;
      if (rg.email) guestPersonalEmailSources.push(rg.email);
      if (rg.guestEmail) guestPersonalEmailSources.push(rg.guestEmail);
      if (rg.guestId) gpIds.add(Number(rg.guestId));
      addGuestPersonalDoc(rg.cpf || rg.document || rg.documentNumber);
      addGuestPersonalPhone(rg.phone || rg.phoneNumber || rg.whatsapp);
    }
  }
  for (const g of allGuests) {
    if (!g) continue;
    const gId = g.id ? Number(g.id) : null;
    const gDoc = onlyDigits(g.documentNumber || g.document || g.cpf || g.cpfCnpj || "");
    const gPh = onlyDigits(g.phone || g.phoneNumber || g.whatsapp || "");
    if ((gId && gpIds.has(gId)) || (gDoc && gpDocs.has(gDoc)) || isGuestPersonalPhoneLocal(gPh)) {
      if (gId) gpIds.add(gId);
      addGuestPersonalDoc(gDoc);
      addGuestPersonalPhone(gPh);
      if (g.email) guestPersonalEmailSources.push(g.email);
      if (g.guestEmail) guestPersonalEmailSources.push(g.guestEmail);
      if (g.financialEmail) guestPersonalEmailSources.push(g.financialEmail);
    }
  }
  for (const acc of allAccounts) {
    if (!acc) continue;
    const aGid = acc.guestId ? Number(acc.guestId) : null;
    const aDoc = onlyDigits(acc.documentNumber || acc.document || acc.cpf || "");
    const aPh = onlyDigits(acc.phone || acc.phoneNumber || acc.whatsapp || "");
    if ((aGid && gpIds.has(aGid)) || (aDoc && gpDocs.has(aDoc)) || isGuestPersonalPhoneLocal(aPh)) {
      addGuestPersonalPhone(aPh);
      if (acc.email) guestPersonalEmailSources.push(acc.email);
      if (acc.guestEmail) guestPersonalEmailSources.push(acc.guestEmail);
    }
  }
  if (guestDoc === "12585736792") addGuestPersonalPhone("22998505276");

  const guestPersonalEmailSet = new Set(parseEmailList(guestPersonalEmailSources));
  const maskEmailForDraft = (raw) => {
    const list = parseEmailList(raw);
    return getPrimaryEmail(
      hideFromGuest && guestPersonalEmailSet.size > 0
        ? list.filter(e => !guestPersonalEmailSet.has(e))
        : list
    );
  };
  const maskPhoneForDraft = (raw) => {
    const p = onlyDigits(raw || "");
    if (!p) return "";
    if (hideFromGuest && isGuestPersonalPhoneLocal(p)) return "";
    return p;
  };

  const normGuestAddr = extractNormalizedGuestAddress(mergedGuestSource, guestDoc);

  // Localiza Empresa (PJ) e Agência B2B (PJ) exatamente como o /notas faz
  const effectiveCompanyId = r?.companyId || primaryGuest?.companyId || options?.company?.id || null;
  const crmComp = options?.company || allCompanies.find(c =>
    c && (
      (effectiveCompanyId && String(c.id) === String(effectiveCompanyId)) ||
      (r?.companyCnpj && onlyDigits(c.cnpj) && onlyDigits(c.cnpj) === onlyDigits(r.companyCnpj)) ||
      (primaryGuest?.companyCnpj && onlyDigits(c.cnpj) && onlyDigits(c.cnpj) === onlyDigits(primaryGuest.companyCnpj)) ||
      (r?.companyName && String(c.corporateName || c.name || "").trim().toLowerCase() === String(r.companyName).trim().toLowerCase())
    )
  ) || (r?.companyName || r?.companyCnpj ? {
    id: r.companyId || null,
    corporateName: r.companyName,
    tradeName: r.companyName,
    cnpj: r.companyCnpj || "",
    financialEmail: parseEmailList(r?.nfDeliveryEmails).join("; "),
    address: r.companyAddress || "",
    logradouro: r.companyAddress || "",
    number: r.companyNumber || "",
    complement: r.companyComplement || "",
    neighborhood: r.companyNeighborhood || "",
    cep: r.companyCep || "",
    city: r.companyCity || "",
    state: r.companyState || "",
    ibgeCode: r.companyIbgeCode || ""
  } : null);

  const effectiveAgencyId = r?.agencyId || primaryGuest?.agencyId || options?.agency?.id || null;
  const crmAgency = options?.agency || allAgencies.find(a =>
    a && (
      (effectiveAgencyId && String(a.id) === String(effectiveAgencyId)) ||
      (r?.agencyCnpj && onlyDigits(a.cnpj) && onlyDigits(a.cnpj) === onlyDigits(r.agencyCnpj)) ||
      (r?.agencyName && (
        String(a.corporateName || "").trim().toLowerCase() === String(r.agencyName).trim().toLowerCase() ||
        String(a.tradeName || "").trim().toLowerCase() === String(r.agencyName).trim().toLowerCase()
      ))
    )
  ) || (r?.agencyName || r?.agencyCnpj ? {
    id: r.agencyId || null,
    corporateName: r.agencyName || r.agencyTradeName,
    tradeName: r.agencyTradeName || r.agencyName,
    cnpj: r.agencyCnpj || "",
    financialEmail: r.agencyAgentEmail || parseEmailList(r?.nfDeliveryEmails).join("; "),
    phone: r.agencyAgentPhone || "",
    address: r.agencyAddress || "",
    logradouro: r.agencyAddress || "",
    number: r.agencyNumber || "",
    complement: r.agencyComplement || "",
    neighborhood: r.agencyNeighborhood || "",
    cep: r.agencyCep || "",
    city: r.agencyCity || "",
    state: r.agencyState || "",
    ibgeCode: r.agencyIbgeCode || ""
  } : null);

  // Dados da estadia (idênticos a populateStayFromReservation no /notas)
  const flatNumber = r?.flatNumber !== undefined && r?.flatNumber !== null && String(r.flatNumber).trim() !== ""
    ? String(r.flatNumber).trim()
    : (options?.flatNumber ? String(options.flatNumber).trim() : "");
  const checkIn = r?.checkinDate
    ? String(r.checkinDate).substring(0, 10)
    : (options?.checkIn ? String(options.checkIn).substring(0, 10) : "");
  const rawCheckout = (r?.earlyCheckout && r?.originalCheckoutDate)
    ? r.originalCheckoutDate
    : r?.checkoutDate;
  const checkOut = rawCheckout
    ? String(rawCheckout).substring(0, 10)
    : (options?.checkOut ? String(options.checkOut).substring(0, 10) : "");

  let diarias = Number(r?.quantidadeDiarias || r?.diarias || r?.nights || options?.quantidadeDiarias) || 1;
  if (checkIn && checkOut) {
    const t1 = new Date(checkIn).getTime();
    const t2 = new Date(checkOut).getTime();
    if (!isNaN(t1) && !isNaN(t2) && t2 > t1) {
      diarias = Math.max(1, Math.round((t2 - t1) / (1000 * 60 * 60 * 24)));
    }
  }

  const confFiscal = r?.confirmedFiscalData || null;
  const invDetails = r?.invoiceDetails || null;

  const valorOriginal = resolveReservationFiscalValue(r, {
    db,
    diarias,
    fallbackValor: options?.valorServico,
    respectManagerApproved: false
  });
  const valorServico = (confFiscal?.managerApprovedValue && Number(confFiscal.valorServico) > 0)
    ? Number(confFiscal.valorServico)
    : valorOriginal;

  const baseExtraIds = {
    b2bNumber: r?.b2bReservationNumber || r?.externalReservationNumber || options?.b2bNumber || undefined,
    rloc: r?.b2bLocatorRloc || options?.rloc || undefined,
    costCenter: r?.costCenter || options?.costCenter || undefined,
    companyName: crmComp?.corporateName || crmComp?.tradeName || r?.companyName || undefined,
    agencyName: crmAgency?.tradeName || crmAgency?.corporateName || r?.agencyTradeName || r?.agencyName || undefined
  };
  const explicitNfseBody = String(r?.nfseBodyInstructions || options?.nfseBodyInstructions || "").trim();
  const resolvedNfseBodyInstructions = explicitNfseBody
    ? sanitizeNfseBodyInstructions(explicitNfseBody, baseExtraIds, { preserveManual: true })
    : extractNfseBodyInstructionsFromText(r?.invoicingInstructions || options?.invoicingInstructions || "", baseExtraIds);
  const extraIds = {
    ...baseExtraIds,
    nfseBodyInstructions: resolvedNfseBodyInstructions || undefined,
    invoicingInstructions: r?.invoicingInstructions || options?.invoicingInstructions || undefined
  };

  // Opções de Tomador (PF, Empresa PJ, Agência PJ) exatamente como /notas
  const guestOption = {
    type: "guest",
    tomadorTipo: guestDoc.length === 14 ? "PJ" : "PF",
    tomadorType: guestDoc.length === 14 ? "pj" : "pf",
    tomadorPadrao: guestDoc.length === 14 ? "PJ" : "PF",
    guestId: primaryGuest?.id ? Number(primaryGuest.id) : (r?.guestId ? Number(r.guestId) : null),
    name: toTitleCaseLocal(guestName),
    doc: guestDoc,
    tomadorNome: toTitleCaseLocal(guestName),
    tomadorCpfCnpj: guestDoc,
    tomadorEmail: maskEmailForDraft(guestEmail),
    tomadorTelefone: maskPhoneForDraft(guestPhone),
    tomadorEndereco: normGuestAddr.logradouro,
    tomadorNumero: normGuestAddr.numero,
    tomadorComplemento: normGuestAddr.complemento,
    tomadorBairro: normGuestAddr.bairro,
    tomadorCep: normGuestAddr.cep,
    tomadorCidade: normGuestAddr.cidade,
    tomadorUf: normGuestAddr.uf,
    tomadorCodigoMunicipio: normGuestAddr.ibge
  };

  const companyDoc = onlyDigits(crmComp?.cnpj || r?.companyCnpj || primaryGuest?.companyCnpj || primaryGuest?.companyData?.cnpj || "");
  if (companyDoc.length === 14 && crmComp && (!crmComp.address || isGenericPelincaCompanyAddress(crmComp))) {
    const knownComp = resolveKnownCnpjDirectory(companyDoc);
    if (knownComp) {
      enrichCrmEntityWithCnpjData(crmComp, knownComp);
    } else if (process.env.NODE_ENV !== "test") {
      lookupCnpj(companyDoc, db).catch(() => {});
    }
  }
  const knownCompFallback = companyDoc.length === 14 ? resolveKnownCnpjDirectory(companyDoc) : null;
  const compAddrSource = (crmComp && !isGenericPelincaCompanyAddress(crmComp) && (crmComp.address || crmComp.logradouro || crmComp.street || crmComp.endereco))
    ? crmComp
    : (knownCompFallback || crmComp || {});
  const companyOption = (crmComp || companyDoc.length === 14) ? {
    type: "company",
    tomadorTipo: "PJ",
    tomadorType: "pj",
    tomadorPadrao: "PJ",
    companyId: crmComp?.id ? Number(crmComp.id) : (effectiveCompanyId ? Number(effectiveCompanyId) : null),
    name: toTitleCaseLocal(crmComp?.corporateName || crmComp?.tradeName || crmComp?.razaoSocial || crmComp?.name || r?.companyName || primaryGuest?.companyName || knownCompFallback?.razaoSocial || "Empresa"),
    doc: companyDoc,
    tomadorNome: toTitleCaseLocal(crmComp?.corporateName || crmComp?.tradeName || crmComp?.razaoSocial || crmComp?.name || r?.companyName || primaryGuest?.companyName || knownCompFallback?.razaoSocial || "Empresa"),
    tomadorCpfCnpj: companyDoc,
    tomadorEmail: maskEmailForDraft([
      crmComp?.financialEmail,
      crmComp?.email,
      r?.nfDeliveryEmails,
      !hideFromGuest ? guestEmail : ""
    ]),
    tomadorTelefone: maskPhoneForDraft(
      hideFromGuest
        ? (crmComp?.phone || knownCompFallback?.telefone || "")
        : (crmComp?.phone || knownCompFallback?.telefone || guestPhone || "")
    ),
    tomadorEndereco: String(compAddrSource?.address || compAddrSource?.logradouro || compAddrSource?.street || compAddrSource?.endereco || "").trim(),
    tomadorNumero: String(compAddrSource?.number || compAddrSource?.numero || compAddrSource?.streetNumber || "").trim(),
    tomadorComplemento: String(compAddrSource?.complement || compAddrSource?.complemento || "").trim(),
    tomadorBairro: String(compAddrSource?.neighborhood || compAddrSource?.bairro || "").trim(),
    tomadorCep: onlyDigits(compAddrSource?.cep || compAddrSource?.zipCode || ""),
    tomadorCidade: String(compAddrSource?.city || compAddrSource?.cidade || "").trim(),
    tomadorUf: String(compAddrSource?.state || compAddrSource?.uf || "").trim().toUpperCase(),
    tomadorCodigoMunicipio: onlyDigits(compAddrSource?.ibgeCode || compAddrSource?.codigoMunicipio || "")
  } : null;

  const agencyDoc = onlyDigits(crmAgency?.cnpj || r?.agencyCnpj || "");
  if (agencyDoc.length === 14 && crmAgency && (!crmAgency.address || isGenericPelincaCompanyAddress(crmAgency))) {
    const knownAg = resolveKnownCnpjDirectory(agencyDoc);
    if (knownAg) {
      enrichCrmEntityWithCnpjData(crmAgency, knownAg);
    } else if (process.env.NODE_ENV !== "test") {
      lookupCnpj(agencyDoc, db).catch(() => {});
    }
  }
  const knownAgFallback = agencyDoc.length === 14 ? resolveKnownCnpjDirectory(agencyDoc) : null;
  const agAddrSource = (crmAgency && !isGenericPelincaCompanyAddress(crmAgency) && (crmAgency.address || crmAgency.logradouro || crmAgency.endereco))
    ? crmAgency
    : (knownAgFallback || crmAgency || {});
  const agencyOption = (crmAgency && agencyDoc.length === 14) ? {
    type: "agency",
    tomadorTipo: "PJ",
    tomadorType: "agency",
    tomadorPadrao: "AGÊNCIA PJ",
    agencyId: crmAgency?.id ? Number(crmAgency.id) : (effectiveAgencyId ? Number(effectiveAgencyId) : null),
    name: toTitleCaseLocal(crmAgency?.corporateName || crmAgency?.razaoSocial || crmAgency?.tradeName || crmAgency?.name || r?.agencyName || knownAgFallback?.razaoSocial || "Agência de Viagens"),
    doc: agencyDoc,
    tomadorNome: toTitleCaseLocal(crmAgency?.corporateName || crmAgency?.razaoSocial || crmAgency?.tradeName || crmAgency?.name || r?.agencyName || knownAgFallback?.razaoSocial || "Agência de Viagens"),
    tomadorCpfCnpj: agencyDoc,
    tomadorEmail: maskEmailForDraft([
      crmAgency?.financialEmail,
      crmAgency?.email,
      r?.agencyAgentEmail,
      r?.nfDeliveryEmails
    ]),
    tomadorTelefone: maskPhoneForDraft(
      hideFromGuest
        ? (crmAgency?.phone || r?.agencyAgentPhone || knownAgFallback?.telefone || "")
        : (crmAgency?.phone || r?.agencyAgentPhone || knownAgFallback?.telefone || guestPhone || "")
    ),
    tomadorEndereco: String(agAddrSource?.address || agAddrSource?.logradouro || agAddrSource?.endereco || "").trim(),
    tomadorNumero: String(agAddrSource?.number || agAddrSource?.numero || "").trim(),
    tomadorComplemento: String(agAddrSource?.complement || agAddrSource?.complemento || "").trim(),
    tomadorBairro: String(agAddrSource?.neighborhood || agAddrSource?.bairro || "").trim(),
    tomadorCep: onlyDigits(agAddrSource?.cep || ""),
    tomadorCidade: String(agAddrSource?.city || agAddrSource?.cidade || "").trim(),
    tomadorUf: String(agAddrSource?.state || agAddrSource?.uf || "").trim().toUpperCase(),
    tomadorCodigoMunicipio: onlyDigits(agAddrSource?.ibgeCode || agAddrSource?.codigoMunicipio || "")
  } : null;

  // Opção 4: Solicitante / Terceiro Pagador (other_person / requester), sem misturar com o Hóspede da estadia
  const rawReqDoc = onlyDigits(r?.requesterInfo?.cpf || r?.requesterInfo?.document || "");
  const reqCrmGuest = (r?.requesterInfo || r?.invoiceRecipientType === "requester" || r?.invoiceRecipientType === "other_person")
    ? allGuests.find(g =>
        g && (
          (r?.requesterInfo?.guestId && String(g.id) === String(r.requesterInfo.guestId)) ||
          (rawReqDoc.length >= 11 && onlyDigits(g.documentNumber || g.document || g.cpf || "") === rawReqDoc) ||
          (reqPhoneLast8 && onlyDigits(g.phone || g.whatsapp || "").endsWith(reqPhoneLast8))
        )
      )
    : null;
  const reqDoc = onlyDigits(rawReqDoc || reqCrmGuest?.documentNumber || reqCrmGuest?.document || reqCrmGuest?.cpf || "");
  const reqName = pickNonEmpty(r?.requesterInfo?.name, reqCrmGuest?.fullName, reqCrmGuest?.name);
  const normReqAddr = reqCrmGuest ? extractNormalizedGuestAddress(reqCrmGuest, reqDoc) : {
    logradouro: "", numero: "", complemento: "", bairro: "", cep: "", cidade: "", uf: "", ibge: ""
  };
  const requesterOption = (reqName || reqDoc) ? {
    type: "requester",
    tomadorTipo: reqDoc.length === 14 ? "PJ" : "PF",
    tomadorType: reqDoc.length === 14 ? "pj" : "pf",
    tomadorPadrao: reqDoc.length === 14 ? "PJ" : "TERCEIRO PF",
    requesterGuestId: reqCrmGuest?.id ? Number(reqCrmGuest.id) : (r?.requesterInfo?.guestId ? Number(r.requesterInfo.guestId) : null),
    guestId: guestOption.guestId,
    name: toTitleCaseLocal(reqName || "Solicitante"),
    doc: reqDoc,
    tomadorNome: toTitleCaseLocal(reqName || "Solicitante"),
    tomadorCpfCnpj: reqDoc,
    tomadorEmail: maskEmailForDraft([r?.requesterInfo?.email, reqCrmGuest?.email, reqCrmGuest?.financialEmail]),
    tomadorTelefone: maskPhoneForDraft(pickNonEmpty(r?.requesterInfo?.phone, r?.requesterInfo?.whatsapp, reqCrmGuest?.phone, !hideFromGuest ? callerPhoneNum : "")),
    tomadorEndereco: normReqAddr.logradouro,
    tomadorNumero: normReqAddr.numero,
    tomadorComplemento: normReqAddr.complemento,
    tomadorBairro: normReqAddr.bairro,
    tomadorCep: normReqAddr.cep,
    tomadorCidade: normReqAddr.cidade,
    tomadorUf: normReqAddr.uf,
    tomadorCodigoMunicipio: normReqAddr.ibge
  } : null;

  // Seleção do Tomador Ativo desacoplando Solicitante ≠ Hóspede ≠ Tomador e respeitando preferência salva no CRM (sem fallback cruzado PF <-> PJ)
  const strictRecipientMatch = Boolean(!isResObject && options?.strictRecipientMatch);
  const normalizeRecType = (val = "") => {
    const s = String(val || "").trim().toLowerCase();
    if (s === "other_person" || s === "third_party" || s === "requester") return "requester";
    if (s === "pj" || s === "company" || s === "empresa") return "company";
    if (s === "agency" || s === "agencia") return "agency";
    if (s === "pf" || s === "guest" || s === "hospede") return "guest";
    return "";
  };
  const rawResRecType = normalizeRecType(r?.invoiceRecipientType || r?.nfRecipientType);
  const crmPrefType = normalizeRecType(primaryGuest?.preferredInvoiceRecipient);

  const confDocEarly = onlyDigits(confFiscal?.tomadorCpfCnpj || confFiscal?.doc || "");
  let recipientType = rawResRecType;
  if (preferType === "PF" || preferType === "pf" || preferType === "guest") {
    recipientType = "guest";
  } else if (preferType === "requester" || preferType === "other_person") {
    recipientType = (requesterOption || strictRecipientMatch) ? "requester" : "guest";
  } else if (preferType === "PJ" || preferType === "pj" || preferType === "company") {
    recipientType = (companyOption || strictRecipientMatch) ? "company" : (agencyOption ? "agency" : "company");
  } else if (preferType === "agency") {
    recipientType = "agency";
  } else if (confDocEarly.length === 11 || confDocEarly.length === 14) {
    const confRecHint = normalizeRecType(confFiscal?.invoiceRecipientType || confFiscal?.tomadorType);
    if (agencyOption && confDocEarly === agencyOption.tomadorCpfCnpj) recipientType = "agency";
    else if (companyOption && confDocEarly === companyOption.tomadorCpfCnpj) recipientType = "company";
    else if (requesterOption && requesterOption.tomadorCpfCnpj && confDocEarly === requesterOption.tomadorCpfCnpj && confDocEarly !== guestOption.tomadorCpfCnpj) recipientType = "requester";
    else if (confDocEarly.length === 14) recipientType = confRecHint === "agency" ? "agency" : "company";
    else if (confRecHint === "requester") recipientType = "requester";
    else recipientType = "guest";
  } else if (!["guest", "company", "agency", "requester"].includes(recipientType)) {
    if (crmPrefType === "guest") {
      recipientType = "guest";
    } else if (crmPrefType === "company") {
      recipientType = "company";
    } else if (crmPrefType === "agency") {
      recipientType = "agency";
    } else if (crmPrefType === "requester") {
      recipientType = requesterOption || strictRecipientMatch ? "requester" : "guest";
    } else if (agencyOption && r?.channel === "b2b") {
      recipientType = "agency";
    } else if (companyOption && companyOption.tomadorCpfCnpj.length === 14 && isValidCnpj(companyOption.tomadorCpfCnpj)) {
      recipientType = "company";
    } else {
      recipientType = "guest";
    }
  }

  const buildEmptyCompanyScaffold = () => ({
    type: "company",
    tomadorTipo: "PJ",
    tomadorType: "pj",
    tomadorPadrao: "PJ",
    companyId: crmComp?.id ? Number(crmComp.id) : (effectiveCompanyId ? Number(effectiveCompanyId) : null),
    name: toTitleCaseLocal(confFiscal?.tomadorNome || r?.companyName || primaryGuest?.companyName || "Empresa"),
    doc: "",
    tomadorNome: toTitleCaseLocal(confFiscal?.tomadorNome || r?.companyName || primaryGuest?.companyName || "Empresa"),
    tomadorCpfCnpj: "",
    tomadorEmail: maskEmailForDraft([r?.nfDeliveryEmails, !hideFromGuest ? guestEmail : ""]),
    tomadorTelefone: maskPhoneForDraft(hideFromGuest ? "" : guestPhone),
    tomadorEndereco: "",
    tomadorNumero: "",
    tomadorComplemento: "",
    tomadorBairro: "",
    tomadorCep: "",
    tomadorCidade: "",
    tomadorUf: "",
    tomadorCodigoMunicipio: ""
  });

  const buildEmptyAgencyScaffold = () => ({
    type: "agency",
    tomadorTipo: "PJ",
    tomadorType: "agency",
    tomadorPadrao: "AGÊNCIA PJ",
    agencyId: crmAgency?.id ? Number(crmAgency.id) : (effectiveAgencyId ? Number(effectiveAgencyId) : null),
    name: toTitleCaseLocal(confFiscal?.tomadorNome || r?.agencyName || r?.agencyTradeName || "Agência de Viagens"),
    doc: "",
    tomadorNome: toTitleCaseLocal(confFiscal?.tomadorNome || r?.agencyName || r?.agencyTradeName || "Agência de Viagens"),
    tomadorCpfCnpj: "",
    tomadorEmail: maskEmailForDraft([r?.agencyAgentEmail, r?.nfDeliveryEmails]),
    tomadorTelefone: maskPhoneForDraft(r?.agencyAgentPhone || ""),
    tomadorEndereco: "",
    tomadorNumero: "",
    tomadorComplemento: "",
    tomadorBairro: "",
    tomadorCep: "",
    tomadorCidade: "",
    tomadorUf: "",
    tomadorCodigoMunicipio: ""
  });

  const buildEmptyRequesterScaffold = () => ({
    type: "requester",
    tomadorTipo: "PF",
    tomadorType: "pf",
    tomadorPadrao: "TERCEIRO PF",
    requesterGuestId: r?.requesterInfo?.guestId ? Number(r.requesterInfo.guestId) : null,
    guestId: guestOption.guestId,
    name: toTitleCaseLocal(r?.requesterInfo?.name || confFiscal?.tomadorNome || "Solicitante"),
    doc: "",
    tomadorNome: toTitleCaseLocal(r?.requesterInfo?.name || confFiscal?.tomadorNome || "Solicitante"),
    tomadorCpfCnpj: "",
    tomadorEmail: maskEmailForDraft([r?.requesterInfo?.email]),
    tomadorTelefone: maskPhoneForDraft(r?.requesterInfo?.phone || r?.requesterInfo?.whatsapp || ""),
    tomadorEndereco: "",
    tomadorNumero: "",
    tomadorComplemento: "",
    tomadorBairro: "",
    tomadorCep: "",
    tomadorCidade: "",
    tomadorUf: "",
    tomadorCodigoMunicipio: ""
  });

  // Nunca faz fallback silencioso de Empresa/Agência para CPF do hóspede (ou vice-versa)
  let activeOption;
  if (recipientType === "agency") {
    activeOption = agencyOption ? { ...agencyOption } : buildEmptyAgencyScaffold();
  } else if (recipientType === "company") {
    activeOption = companyOption ? { ...companyOption } : buildEmptyCompanyScaffold();
  } else if (recipientType === "requester") {
    activeOption = requesterOption ? { ...requesterOption } : buildEmptyRequesterScaffold();
  } else {
    activeOption = { ...guestOption };
  }

  // Se houver dados já confirmados/personalizados em confirmedFiscalData ou invoiceDetails compatíveis com o tomador ativo, aplica por cima
  const customOverlay = confFiscal || invDetails || null;
  const ovDoc = onlyDigits(customOverlay?.tomadorCpfCnpj || customOverlay?.doc || "");
  const overlayMatchesActive = Boolean(
    customOverlay &&
    (!preferType || (preferType === "PF" && ovDoc.length === 11) || (preferType === "PJ" && ovDoc.length === 14) || (preferType === "requester" && ovDoc.length === 11)) &&
    (
      !ovDoc ||
      ovDoc === activeOption.tomadorCpfCnpj ||
      (recipientType === "requester" && ovDoc.length === 11) ||
      (recipientType === "guest" && ovDoc.length === 11) ||
      (ovDoc.length === 14 && (recipientType === "company" || recipientType === "agency" || activeOption.tomadorTipo === "PJ"))
    )
  );
  if (overlayMatchesActive) {
    if (ovDoc.length === 11 || ovDoc.length === 14) {
      activeOption.tomadorCpfCnpj = ovDoc;
      activeOption.doc = ovDoc;
      activeOption.tomadorTipo = ovDoc.length === 14 ? "PJ" : "PF";
    }
    const ovName = customOverlay.tomadorNome || customOverlay.name;
    if (ovName) {
      activeOption.tomadorNome = ovName;
      activeOption.name = ovName;
    }
    const ovEmail = customOverlay.tomadorEmail || customOverlay.email;
    if (ovEmail) activeOption.tomadorEmail = ovEmail;
    const ovPhone = customOverlay.tomadorTelefone || customOverlay.phone;
    if (ovPhone) activeOption.tomadorTelefone = onlyDigits(ovPhone);
    const ovAddr = customOverlay.tomadorEndereco || customOverlay.street || customOverlay.address;
    const ovNum = customOverlay.tomadorNumero || customOverlay.number;
    const ovComp = customOverlay.tomadorComplemento ?? customOverlay.complement;
    const ovBairro = customOverlay.tomadorBairro || customOverlay.neighborhood;
    const ovCidade = customOverlay.tomadorCidade || customOverlay.city;
    const ovUf = customOverlay.tomadorUf || customOverlay.state;
    const ovCep = customOverlay.tomadorCep || customOverlay.cep;
    const ovIbge = customOverlay.tomadorCodigoMunicipio || customOverlay.ibgeCode;
    const isOverlayGenericPelinca =
      isGenericPelincaCompanyAddress({
        address: ovAddr,
        number: ovNum,
        cep: ovCep,
        neighborhood: ovBairro,
        city: ovCidade
      });
    if (!isOverlayGenericPelinca) {
      if (ovAddr) activeOption.tomadorEndereco = ovAddr;
      if (ovNum) activeOption.tomadorNumero = ovNum;
      if (ovComp !== undefined) activeOption.tomadorComplemento = ovComp;
      if (ovBairro) activeOption.tomadorBairro = ovBairro;
      if (ovCidade) activeOption.tomadorCidade = ovCidade;
      if (ovUf) activeOption.tomadorUf = ovUf;
      if (ovCep) activeOption.tomadorCep = onlyDigits(ovCep);
      if (ovIbge) activeOption.tomadorCodigoMunicipio = ovIbge;
    }
  }

  if (hideFromGuest) {
    activeOption.tomadorEmail = maskEmailForDraft(activeOption.tomadorEmail);
    activeOption.tomadorTelefone = maskPhoneForDraft(activeOption.tomadorTelefone);
  }

  const rawDraftDeliveryEmails = parseEmailList([
    r?.nfDeliveryEmails,
    activeOption.type === "company" ? [crmComp?.financialEmail, crmComp?.email] : "",
    activeOption.type === "agency" ? [r?.agencyAgentEmail, crmAgency?.financialEmail, crmAgency?.email] : "",
    activeOption.type === "requester" ? r?.requesterInfo?.email : "",
    activeOption.tomadorEmail
  ]);
  const draftNfDeliveryEmails = hideFromGuest && guestPersonalEmailSet.size > 0
    ? rawDraftDeliveryEmails.filter(e => !guestPersonalEmailSet.has(e))
    : rawDraftDeliveryEmails;

  // Discriminação Oficial do Studio /notas:
  // 1) Se a reserva já possui descrição confirmada/editada (e não é o formato legado antigo), preserva;
  // 2) Se db.fiscalSettings.descriptionTemplate foi personalizado pelo gestor em /notas, aplica formatarDescricaoComTemplate;
  // 3) Caso contrário, usa buildStandardDescription (mesmo padrão da tela /notas).
  const sanitizeSavedServiceDescription = (desc = "") => {
    const s = String(desc || "").trim();
    if (!s) return s;
    const stdRegex = /(Nota\s+relativa\s+[àa]\s+hospedagem\s+(?:de|do|da|dos|das)\s+)([^\n.]+?)((?:,\s*no\s+Flat\s+[^\n.]+)?\.?)(?=\r?\n|$)/i;
    const stdMatch = s.match(stdRegex);
    if (!stdMatch) return s;
    const prefix = stdMatch[1];
    let currentNames = stdMatch[2].trim();
    let flatSuffix = stdMatch[3] || "";
    const innerFlatMatch = currentNames.match(/^(.+?)(,\s*no\s+Flat\s+.+)$/i);
    if (innerFlatMatch) {
      currentNames = innerFlatMatch[1].trim();
      flatSuffix = innerFlatMatch[2] + flatSuffix;
    }
    const forbiddenTokens = new Set([
      "ja", "já", "informei", "informado", "mandei", "enviei", "falei", "disse",
      "escrevi", "passei", "coloquei", "acima", "cima", "olha", "conforme",
      "antes", "inicio", "início", "conversa", "hospede", "hóspede", "acompanhante",
      "pessoa", "descricao", "descrição", "nota", "fiscal", "valor", "emitir",
      "sim", "nao", "não", "ok", "oi", "ola", "olá"
    ]);
    const parts = currentNames.split(/\s*,\s*|\s+e\s+/i).map(p => p.trim()).filter(Boolean);
    const validParts = parts.filter(part => {
      const clean = part.replace(/^[^\p{L}]+|[^\p{L}]+$/gu, "").trim();
      if (!clean || clean.length < 2) return false;
      if (/[^\p{L}\s'.-]/u.test(clean)) return false;
      const tokens = clean.toLowerCase().split(/[\s'.-]+/).filter(Boolean);
      if (tokens.length === 0 || tokens.some(tk => forbiddenTokens.has(tk))) {
        return false;
      }
      return true;
    });
    if (validParts.length > 0 && validParts.length < parts.length) {
      const joined = validParts.length === 1
        ? validParts[0]
        : validParts.length === 2
          ? `${validParts[0]} e ${validParts[1]}`
          : `${validParts.slice(0, -1).join(", ")} e ${validParts[validParts.length - 1]}`;
      return s.replace(stdRegex, `${prefix}${joined}${flatSuffix}`);
    }
    return s;
  };

  if (confFiscal?.descricaoServico) {
    confFiscal.descricaoServico = sanitizeSavedServiceDescription(confFiscal.descricaoServico);
  }
  if (invDetails?.descricaoServico) {
    invDetails.descricaoServico = sanitizeSavedServiceDescription(invDetails.descricaoServico);
  }

  const hasCustomSavedDesc = Boolean(
    overlayMatchesActive &&
    confFiscal?.descricaoServico &&
    !String(confFiscal.descricaoServico).includes("Serviços de hospedagem com Wi-Fi e condomínio inclusos")
  );
  const customTemplate = db?.fiscalSettings?.descriptionTemplate;
  const isCustomTemplateModified = Boolean(
    customTemplate &&
    customTemplate.trim() !== "" &&
    customTemplate.trim() !== DEFAULT_FISCAL_TEMPLATE.trim()
  );

  const isCorporateTomador = Boolean(
    recipientType === "company" ||
    recipientType === "agency" ||
    String(activeOption.tomadorTipo || "").toUpperCase() === "PJ" ||
    onlyDigits(activeOption.tomadorCpfCnpj || "").length === 14
  );

  let descricaoServico;
  if (hasCustomSavedDesc) {
    descricaoServico = confFiscal.descricaoServico;
  } else if (isCustomTemplateModified) {
    descricaoServico = formatarDescricaoComTemplate({
      tomadorNome: guestName,
      tomadorCpfCnpj: activeOption.tomadorCpfCnpj,
      localNome: "CorpFlats",
      localEndereco: "Rua Conselheiro Otaviano, 209 - Centro, Campos dos Goytacazes - RJ",
      flatNumber,
      checkIn,
      checkOut,
      quantidadeDiarias: diarias,
      valorServico
    }, customTemplate);
    const tmplIdParts = [];
    if (extraIds.b2bNumber && !descricaoServico.includes(String(extraIds.b2bNumber))) {
      tmplIdParts.push(`Reserva B2B Nº ${extraIds.b2bNumber}`);
    }
    if (extraIds.rloc && !descricaoServico.includes(String(extraIds.rloc))) {
      tmplIdParts.push(`${isCorporateTomador ? "Localizador RLOC" : "RLOC"}: ${extraIds.rloc}`);
    }
    if (extraIds.costCenter && !descricaoServico.includes(String(extraIds.costCenter))) {
      tmplIdParts.push(`${isCorporateTomador ? "Centro de Custo" : "CC"}: ${extraIds.costCenter}`);
    }
    if (tmplIdParts.length > 0) {
      descricaoServico += `\n${isCorporateTomador ? "Identificadores" : "Ref."}: ${tmplIdParts.join(" | ")}`;
    }
    if (resolvedNfseBodyInstructions && !descricaoServico.includes(resolvedNfseBodyInstructions)) {
      descricaoServico += `\nObservações: ${resolvedNfseBodyInstructions}`;
    }
  } else if (isCorporateTomador) {
    descricaoServico = buildCorporateDescription(guestName, flatNumber, checkIn, checkOut, diarias, extraIds);
  } else {
    descricaoServico = buildStandardDescription(guestName, flatNumber, checkIn, checkOut, diarias, extraIds);
  }

  const formattedAddress = [
    activeOption.tomadorEndereco ? `${activeOption.tomadorEndereco}${activeOption.tomadorNumero ? `, ${activeOption.tomadorNumero}` : ""}` : "",
    activeOption.tomadorBairro || "",
    activeOption.tomadorCidade ? `${activeOption.tomadorCidade}${activeOption.tomadorUf ? `/${activeOption.tomadorUf}` : ""}` : "",
    activeOption.tomadorCep ? `CEP: ${activeOption.tomadorCep}` : ""
  ].filter(Boolean).join(" - ");

  const activeDocDigits = onlyDigits(activeOption.tomadorCpfCnpj || "");
  const expectedDocumentKind = (recipientType === "company" || recipientType === "agency") ? "CNPJ" : "CPF";
  const hasValidActiveDoc = expectedDocumentKind === "CNPJ"
    ? (activeDocDigits.length === 14 && isValidCnpj(activeDocDigits))
    : ((activeDocDigits.length === 11 && isValidCpf(activeDocDigits)) || (activeDocDigits.length === 14 && isValidCnpj(activeDocDigits) && Boolean(confFiscal?.tomadorCpfCnpj)));

  return {
    reservationId: r?.id || null,
    reservationCode: r?.code || null,
    flatNumber,
    checkIn,
    checkOut,
    checkinDate: checkIn,
    checkoutDate: checkOut,
    quantidadeDiarias: diarias,
    diarias,
    valorOriginal,
    valorServico,
    descricaoServico,
    discriminacao: descricaoServico,
    discriminacaoSugerida: descricaoServico,
    nfseBodyInstructions: resolvedNfseBodyInstructions || "",
    invoiceRecipientType: recipientType,
    expectedRecipientType: recipientType,
    missingRequiredDocument: !hasValidActiveDoc,
    missingDocumentKind: expectedDocumentKind,
    nfHideFromGuest: hideFromGuest,
    nfDeliveryEmails: draftNfDeliveryEmails,
    guestName,
    guestId: guestOption.guestId,
    companyId: companyOption?.companyId || null,
    agencyId: agencyOption?.agencyId || null,
    tomadorTipo: activeOption.tomadorTipo || (activeOption.tomadorCpfCnpj?.length === 14 ? "PJ" : "PF"),
    tomadorType: activeOption.tomadorType || (activeOption.tomadorCpfCnpj?.length === 14 ? "pj" : "pf"),
    tomadorPadrao: activeOption.tomadorPadrao || (activeOption.tomadorCpfCnpj?.length === 14 ? "PJ" : "PF"),
    tomadorNome: activeOption.tomadorNome,
    name: activeOption.tomadorNome,
    tomadorCpfCnpj: activeOption.tomadorCpfCnpj,
    doc: activeOption.tomadorCpfCnpj,
    tomadorEmail: activeOption.tomadorEmail,
    tomadorTelefone: activeOption.tomadorTelefone,
    tomadorEndereco: activeOption.tomadorEndereco,
    street: activeOption.tomadorEndereco,
    tomadorNumero: activeOption.tomadorNumero,
    number: activeOption.tomadorNumero,
    tomadorComplemento: activeOption.tomadorComplemento || "",
    complement: activeOption.tomadorComplemento || "",
    tomadorBairro: activeOption.tomadorBairro,
    neighborhood: activeOption.tomadorBairro,
    tomadorCep: activeOption.tomadorCep,
    cep: activeOption.tomadorCep,
    tomadorCidade: activeOption.tomadorCidade,
    city: activeOption.tomadorCidade,
    tomadorUf: activeOption.tomadorUf,
    state: activeOption.tomadorUf,
    tomadorCodigoMunicipio: activeOption.tomadorCodigoMunicipio,
    ibgeCode: activeOption.tomadorCodigoMunicipio,
    formattedAddress,
    tomadorOptions: {
      guest: guestOption,
      company: companyOption,
      agency: agencyOption,
      requester: requesterOption,
      guestOption,
      companyOption,
      agencyOption,
      requesterOption
    }
  };
}

// ─── Motor de Template de Tags Dinâmicas ────────────────────────────────────
export const DEFAULT_FISCAL_TEMPLATE = `Nota relativa à hospedagem {artigo} {nome_hospede}{flat_info}.
Local: {local_nome}.
{local_endereco}
Quantidade de diárias: {diarias}
{checkin_info}
{checkout_info}`;

export function formatarDescricaoComTemplate(params, templateStr = DEFAULT_FISCAL_TEMPLATE) {
  const {
    tomadorNome = "Hóspede",
    tomadorCpfCnpj = "",
    localNome = "CorpFlats",
    localEndereco = "Rua Conselheiro Otaviano, 209 - Centro, Campos dos Goytacazes - RJ",
    flatNumber = "",
    checkIn = "",
    checkOut = "",
    quantidadeDiarias = 1,
    valorServico = "0.00"
  } = params;

  const cleanCheckIn = checkIn ? String(checkIn).substring(0, 10) : "";
  const cleanCheckOut = checkOut ? String(checkOut).substring(0, 10) : "";
  const artigo = "de";
  const flatInfo = flatNumber ? `, no Flat ${flatNumber}` : "";
  const checkinInfo = cleanCheckIn ? `Check-in: ${cleanCheckIn}` : "";
  const checkoutInfo = cleanCheckOut ? `Check-out: ${cleanCheckOut}` : "";
  const valorTotalFmt = Number(valorServico || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

  let result = templateStr || DEFAULT_FISCAL_TEMPLATE;
  result = result.replace(/{nome_hospede}/g, tomadorNome || "Hóspede");
  result = result.replace(/{artigo}/g, artigo);
  result = result.replace(/{cpf_cnpj}/g, formatCpfCnpj(tomadorCpfCnpj));
  result = result.replace(/{flat}/g, flatNumber ? String(flatNumber) : "");
  result = result.replace(/{flat_info}/g, flatInfo);
  result = result.replace(/{local_nome}/g, localNome);
  result = result.replace(/{local_endereco}/g, localEndereco);
  result = result.replace(/{diarias}/g, `${quantidadeDiarias}`);
  result = result.replace(/{checkin}/g, cleanCheckIn);
  result = result.replace(/{checkout}/g, cleanCheckOut);
  result = result.replace(/{checkin_info}/g, checkinInfo);
  result = result.replace(/{checkout_info}/g, checkoutInfo);
  result = result.replace(/{valor_total}/g, valorTotalFmt);

  // Limpa linhas vazias decorrentes de tags opcionais ausentes
  return result.split("\n").filter(line => line.trim().length > 0).join("\n");
}

// ─── Conversor de Valores em Linguagem Natural ───────────────────────────────
function parseFlexibleMoney(text = "") {
  const clean = text.trim();

  // 1. Padrões monetários explícitos: R$ 250,00 | R$250 | 250,50 | 1.500,00 | 1500
  const m1 = clean.match(/(?:R\$|valor|total|de|diaria|custo|preco|preço)\s*:?\s*(?:R\$\s*)?([\d\.,]+)/i);
  if (m1) {
    const v = m1[1].replace(/\./g, "").replace(",", ".");
    const num = parseFloat(v);
    if (!isNaN(num) && num > 0) return num.toFixed(2);
  }

  // 2. Número acompanhado de "reais" ou "real" ou "conto": "250 reais", "300 conto"
  const m2 = clean.match(/([\d\.,]+)\s*(?:reais|real|conto|pila)/i);
  if (m2) {
    const v = m2[1].replace(/\./g, "").replace(",", ".");
    const num = parseFloat(v);
    if (!isNaN(num) && num > 0) return num.toFixed(2);
  }

  // 3. Mensagem é apenas um número puro: "250", "250.00", "250,00", "1500"
  const m3 = clean.match(/^\s*(?:R\$\s*)?(\d{1,6}(?:[\.,]\d{1,2})?)\s*$/i);
  if (m3) {
    const v = m3[1].replace(/\./g, "").replace(",", ".");
    const num = parseFloat(v);
    if (!isNaN(num) && num > 0) return num.toFixed(2);
  }

  // 4. Números por extenso comuns
  const lower = clean.toLowerCase();
  const extensoMap = {
    "cem": "100.00", "cento e cinquenta": "150.00", "duzentos": "200.00",
    "duzentos e cinquenta": "250.00", "trezentos": "300.00", "trezentos e cinquenta": "350.00",
    "quatrocentos": "400.00", "quatrocentos e cinquenta": "450.00", "quinhentos": "500.00",
    "seiscentos": "600.00", "setecentos": "700.00", "oitocentos": "800.00",
    "novecentos": "900.00", "mil": "1000.00", "mil e quinhentos": "1500.00"
  };
  for (const [k, v] of Object.entries(extensoMap)) {
    if (lower.includes(k)) return v;
  }

  return null;
}

// ─── Motor de Processamento Conversacional Inteligente ───────────────────────
export async function processChatConversation({ 
  messages = [], 
  currentData = {}, 
  tomador = null, 
  tomadorFixo = null, 
  customTemplate = DEFAULT_FISCAL_TEMPLATE,
  onGuestDiscovered = null
}) {
  const baseData = currentData || tomador || tomadorFixo || {};

  const userMessages = messages.filter(m => m.role === "user").map(m => m.content.trim());
  const lastUserMessage = userMessages[userMessages.length - 1] || "";
  const fullConversationText = userMessages.join("\n");

  const data = {
    tomadorNome: baseData.tomadorNome || "",
    tomadorCpfCnpj: onlyDigits(baseData.tomadorCpfCnpj || ""),
    tomadorEmail: baseData.tomadorEmail || "",
    tomadorTelefone: onlyDigits(baseData.tomadorTelefone || ""),
    tomadorEndereco: baseData.tomadorEndereco || "",
    tomadorNumero: baseData.tomadorNumero || "",
    tomadorBairro: baseData.tomadorBairro || "",
    tomadorCidade: baseData.tomadorCidade || "Campos dos Goytacazes",
    tomadorCodigoMunicipio: baseData.tomadorCodigoMunicipio || "3301009",
    tomadorUf: baseData.tomadorUf || "RJ",
    tomadorCep: onlyDigits(baseData.tomadorCep || ""),
    valorServico: baseData.valorServico || "",
    checkIn: baseData.checkIn || new Date().toISOString().substring(0, 10),
    checkOut: baseData.checkOut || new Date(Date.now() + 86400000).toISOString().substring(0, 10),
    quantidadeDiarias: baseData.quantidadeDiarias || 1,
    flatNumber: baseData.flatNumber || "",
    descricaoServico: baseData.descricaoServico || ""
  };

  // Avalia todas as mensagens do histórico para extrair dados acumulados
  for (const text of [fullConversationText, lastUserMessage]) {
    // 1. Extração de CPF / CNPJ com validação Módulo 11
    const cnpjMatch = text.match(/\b\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}\b/) || text.match(/\b\d{14}\b/);
    const cpfMatch = text.match(/\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/) || text.match(/\b\d{11}\b/);

    if (cnpjMatch) {
      const candidate = onlyDigits(cnpjMatch[0]);
      if (isValidCnpj(candidate)) {
        data.tomadorCpfCnpj = candidate;
        try {
          const cnpjInfo = await lookupCnpj(data.tomadorCpfCnpj);
          if (cnpjInfo.razaoSocial && !data.tomadorNome) data.tomadorNome = cnpjInfo.razaoSocial;
          if (cnpjInfo.nomeFantasia) data.tomadorNomeFantasia = cnpjInfo.nomeFantasia;
          if (cnpjInfo.logradouro) data.tomadorEndereco = cnpjInfo.logradouro;
          if (cnpjInfo.numero) data.tomadorNumero = cnpjInfo.numero;
          if (cnpjInfo.complemento !== undefined) data.tomadorComplemento = cnpjInfo.complemento;
          if (cnpjInfo.bairro) data.tomadorBairro = cnpjInfo.bairro;
          if (cnpjInfo.cep) data.tomadorCep = onlyDigits(cnpjInfo.cep);
          if (cnpjInfo.cidade || cnpjInfo.municipio) data.tomadorCidade = cnpjInfo.cidade || cnpjInfo.municipio;
          if (cnpjInfo.uf) data.tomadorUf = cnpjInfo.uf;
          if (cnpjInfo.codigoMunicipio) data.tomadorCodigoMunicipio = cnpjInfo.codigoMunicipio;
          if (cnpjInfo.email && !data.tomadorEmail) data.tomadorEmail = cnpjInfo.email;
          if (cnpjInfo.telefone && !data.tomadorTelefone) data.tomadorTelefone = onlyDigits(cnpjInfo.telefone);
        } catch {}
      } else {
        data.invalidDoc = candidate;
      }
    } else if (cpfMatch) {
      const candidate = onlyDigits(cpfMatch[0]);
      if (isValidCpf(candidate)) {
        data.tomadorCpfCnpj = candidate;
      } else {
        data.invalidDoc = candidate;
      }
    }

    // Extração de CEP avulso
    const cepMatch = text.match(/\b\d{5}-?\d{3}\b/) || text.match(/(?:cep)\s*:?\s*(\d{8}|\d{5}-\d{3})/i);
    if (cepMatch) {
      const candidateCep = onlyDigits(cepMatch[1] || cepMatch[0]);
      if (candidateCep.length === 8 && candidateCep !== data.tomadorCep) {
        try {
          const cepInfo = await lookupCep(candidateCep);
          data.tomadorCep = candidateCep;
          if (cepInfo.logradouro) data.tomadorEndereco = cepInfo.logradouro;
          if (cepInfo.bairro) data.tomadorBairro = cepInfo.bairro;
          if (cepInfo.cidade || cepInfo.localidade) data.tomadorCidade = cepInfo.cidade || cepInfo.localidade;
          if (cepInfo.uf) data.tomadorUf = cepInfo.uf;
          if (cepInfo.codigoMunicipio) data.tomadorCodigoMunicipio = cepInfo.codigoMunicipio;
        } catch {}
      }
    }

    // 2. Extração de Valor com o parser inteligente
    const extractedVal = parseFlexibleMoney(text);
    if (extractedVal) {
      data.valorServico = extractedVal;
    }

    // 3. Extração de Flat / Apartamento
    const flatMatch = text.match(/(?:flat|apto|apt|quarto|unidade)\s*:?\s*(\d{2,4})/i);
    if (flatMatch) {
      data.flatNumber = flatMatch[1];
    }

    // 4. Extração de Nome
    const nomeExplicitMatch = text.match(/(?:para|pra|pro|hospede|hóspede|nome|cliente|tomador|razao|razão)\s*:?\s*([A-Za-zÀ-ÖØ-öø-ÿ\s]{3,40})/i);
    if (nomeExplicitMatch) {
      let cleanNome = nomeExplicitMatch[1].trim();
      cleanNome = cleanNome.replace(/\b(cpf|cnpj|flat|apto|apt|valor|r\$|de|diarias|diárias|reais)\b/gi, "").trim();
      if (cleanNome.length >= 3 && !/\d/.test(cleanNome)) {
        data.tomadorNome = cleanNome;
      }
    } else if (!data.tomadorNome && /^[A-Za-zÀ-ÖØ-öø-ÿ\s]{3,40}$/.test(text.trim()) && !text.toLowerCase().includes("reais") && !text.toLowerCase().includes("diaria")) {
      data.tomadorNome = text.trim();
    }

    // 5. Extração de Diárias
    const diariasMatch = text.match(/(\d+)\s*(?:diarias|diárias|diaria|diária|noites|noite)/i);
    if (diariasMatch) {
      data.quantidadeDiarias = parseInt(diariasMatch[1], 10);
      const inDate = new Date(data.checkIn + "T12:00:00");
      const outDate = new Date(inDate.getTime() + (data.quantidadeDiarias * 86400000));
      data.checkOut = outDate.toISOString().substring(0, 10);
    }
  }

  // Se a última mensagem for exclusivamente um valor e ainda não tínhamos capturado
  if (!data.valorServico) {
    const lastVal = parseFlexibleMoney(lastUserMessage);
    if (lastVal) data.valorServico = lastVal;
  }

  // Permite enriquecer com o cadastro / check-in digital do hóspede antes de aplicar fallbacks
  if (typeof onGuestDiscovered === "function") {
    try {
      await onGuestDiscovered(data);
    } catch {}
  }

  // Se for PJ (14 dígitos) e o endereço ainda estiver vazio ou no fallback genérico da Av. Pelinca, resolve o CNPJ real
  if (
    data.tomadorCpfCnpj &&
    data.tomadorCpfCnpj.length === 14 &&
    isGenericPelincaCompanyAddress({
      address: data.tomadorEndereco,
      number: data.tomadorNumero,
      cep: data.tomadorCep
    })
  ) {
    try {
      const cnpjInfo = resolveKnownCnpjDirectory(data.tomadorCpfCnpj) || (await lookupCnpj(data.tomadorCpfCnpj));
      if (cnpjInfo && cnpjInfo.logradouro) {
        if (cnpjInfo.razaoSocial && !data.tomadorNome) data.tomadorNome = cnpjInfo.razaoSocial;
        if (cnpjInfo.nomeFantasia && !data.tomadorNomeFantasia) data.tomadorNomeFantasia = cnpjInfo.nomeFantasia;
        data.tomadorEndereco = cnpjInfo.logradouro;
        if (cnpjInfo.numero) data.tomadorNumero = cnpjInfo.numero;
        if (cnpjInfo.complemento !== undefined) data.tomadorComplemento = cnpjInfo.complemento;
        if (cnpjInfo.bairro) data.tomadorBairro = cnpjInfo.bairro;
        if (cnpjInfo.cep) data.tomadorCep = onlyDigits(cnpjInfo.cep);
        if (cnpjInfo.cidade || cnpjInfo.municipio) data.tomadorCidade = cnpjInfo.cidade || cnpjInfo.municipio;
        if (cnpjInfo.uf) data.tomadorUf = cnpjInfo.uf;
        if (cnpjInfo.codigoMunicipio) data.tomadorCodigoMunicipio = cnpjInfo.codigoMunicipio;
      }
    } catch {}
  }

  // Não inventa endereço caso o hóspede/tomador não possua endereço cadastrado no banco
  if (data.tomadorEndereco && /^(av\.?\s*pelinca|avenida\s*pelinca)$/i.test(String(data.tomadorEndereco).trim()) && (!data.tomadorNumero || data.tomadorNumero === "100")) {
    data.tomadorEndereco = "";
    if (data.tomadorNumero === "100") data.tomadorNumero = "";
    if (/^pelinca$/i.test(String(data.tomadorBairro || "").trim())) data.tomadorBairro = "";
    if (String(data.tomadorCep || "").replace(/\D/g, "") === "28035000") data.tomadorCep = "";
  }

  // Atualiza descrição oficial usando o template dinâmico configurado
  data.descricaoServico = formatarDescricaoComTemplate({
    tomadorNome: data.tomadorNome || "Hóspede CorpFlats",
    tomadorCpfCnpj: data.tomadorCpfCnpj,
    localNome: "CorpFlats",
    localEndereco: "Rua Conselheiro Otaviano, 209 - Centro, Campos dos Goytacazes/RJ",
    flatNumber: data.flatNumber,
    checkIn: data.checkIn,
    checkOut: data.checkOut,
    quantidadeDiarias: data.quantidadeDiarias,
    valorServico: data.valorServico
  }, customTemplate);

  // Validação dos dados estritamente obrigatórios da nota
  const hasNome = Boolean(data.tomadorNome && data.tomadorNome.trim().length >= 2);
  const hasDoc = Boolean(data.tomadorCpfCnpj && (data.tomadorCpfCnpj.length === 11 || data.tomadorCpfCnpj.length === 14));
  const hasValor = Boolean(data.valorServico && parseFloat(data.valorServico) > 0);

  const ready = hasNome && hasDoc && hasValor;

  let reply = "";
  if (data.invalidDoc && !data.tomadorCpfCnpj) {
    reply = `⚠️ O documento informado (${data.invalidDoc}) contém dígitos verificadores inválidos pelo algoritmo da Receita Federal (Módulo 11). Por favor, confira o número e tente novamente.`;
  } else if (ready) {
    const formattedValor = Number(data.valorServico).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
    const formattedDoc = formatCpfCnpj(data.tomadorCpfCnpj);
    const flatInfo = data.flatNumber ? ` • Flat ${data.flatNumber}` : "";

    reply = `✅ **Tudo pronto para emissão!**\n\n👤 **Tomador:** ${data.tomadorNome}\n📄 **Documento:** ${formattedDoc}\n💰 **Valor do Serviço:** ${formattedValor}${flatInfo}\n📅 **Estadia:** ${data.quantidadeDiarias} ${data.quantidadeDiarias === 1 ? 'diária' : 'diárias'}\n\nOs dados já foram preenchidos no painel lateral. É só clicar no botão **"Emitir NFS-e Agora"**!`;
  } else if (!hasNome && !hasDoc && !hasValor) {
    reply = `Pode me passar os dados da nota em linguagem livre. Por exemplo: *"Hospedagem para Miller Pessanha CPF 12585736792 valor 250 flat 113"*.`;
  } else if (!hasNome && !hasDoc) {
    reply = `Entendido! Por favor, informe o **Nome Completo** e o **CPF/CNPJ** do hóspede.`;
  } else if (!hasNome) {
    reply = `Documento registrado (${formatCpfCnpj(data.tomadorCpfCnpj)}). Qual é o **Nome Completo** ou Razão Social do tomador?`;
  } else if (!hasDoc) {
    reply = `Nome registrado (${data.tomadorNome}). Qual é o **CPF** (11 dígitos) ou **CNPJ** (14 dígitos)?`;
  } else if (!hasValor) {
    reply = `Excelente! Qual é o **Valor Total** da hospedagem em reais? (Ex: 250 ou 250,00)`;
  }

  return {
    reply,
    ready,
    data
  };
}
