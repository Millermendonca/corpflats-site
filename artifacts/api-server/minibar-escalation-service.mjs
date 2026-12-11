/**
 * ============================================================================
 * CORPFLATS — MOTOR DE ESCALONAMENTO PÓS-NOTIFICAÇÃO FORMAL (FRIGOBAR)
 * ============================================================================
 * Responsabilidades:
 *  - Cálculo determinístico de encargos moratórios (Multa 2% + Juros 1% a.m.)
 *  - Avaliação de Restrição Cadastral Ativa (CPF/CNPJ, Telefone, E-mail, Guest ID)
 *  - Detector de Contestação via WhatsApp (trava automática para revisão humana)
 *  - Validação estrita de CPF/CNPJ real (nunca emitir Boleto Inter com CPF fictício)
 *  - Escalonamento corporativo discreto (CDC Art. 42 / LGPD — sem expor itens individuais)
 *  - Geração de Dossiê Probatório em PDF (Identidade Visual CorpFlats)
 *  - Geração de Carta de Quitação e Anuência em PDF (Identidade Visual CorpFlats / Súmula 548 STJ)
 *  - Templates WhatsApp e E-mail HTML institucionais (wrapEmailTemplate #0F3D4C / #C5A059)
 */

import PDFDocument from "pdfkit";
import fs from "fs";
import path from "path";
import crypto from "crypto";
import { fileURLToPath } from "url";
import { wrapEmailTemplate } from "./mail-service.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const MINIBAR_LEGAL_PDF_DIR = path.join(__dirname, "secure_uploads", "minibar_legal");

try {
  if (!fs.existsSync(MINIBAR_LEGAL_PDF_DIR)) {
    fs.mkdirSync(MINIBAR_LEGAL_PDF_DIR, { recursive: true });
  }
} catch (err) {
  console.warn("[Minibar Escalation] Aviso ao criar diretório de PDFs:", err?.message || err);
}

// ── Tags CRM oficiais ────────────────────────────────────────────────────────
export const MINIBAR_CRM_PENDING_TAG = "Pendência Frigobar";
export const MINIBAR_CRM_RESTRICTED_TAG = "Restrição Cadastral — Frigobar";
export const MINIBAR_CRM_JUDICIAL_TAG = "Encaminhado Jurídico/Protesto";

export const MINIBAR_ESCALATION_SETTINGS_DEFAULTS = {
  escalationEnabled: true,
  escalationStage1DelayHours: 48,
  escalationStage2DelayDays: 5,
  escalationIncludeAllRetroactive: true,
  escalationPauseOnWhatsAppReply: true,
  escalationFinePct: 2,
  escalationMonthlyInterestPct: 1,
  escalationBoletoDueDays: 5,
  escalationBoletoMinAmount: 2.5,
  escalationCorporateAutoNotify: true,
  escalationLegalEmails: ""
};

export const LEGAL_STATUS_LABELS = {
  none: "Sem escalonamento",
  restricted: "Etapa 1 — Restrição Cadastral Ativa",
  contestation_review: "Pausado — Contestação WhatsApp",
  dossier_sent: "Etapa 2 — Dossiê Enviado ao Jurídico",
  protesto_cartorio: "Em Protesto (Cartório / Cenprot)",
  negativado_spc_serasa: "Negativado (SPC / Serasa)",
  em_acordo: "Em Acordo / Negociação",
  incobravel: "Baixado / Incobrável",
  quitado: "Quitado e Reabilitado"
};

// Paleta Oficial CorpFlats (skill identidade-visual)
const BRAND = {
  deepPetrol: "#091E26",
  primary: "#0F3D4C",
  gold: "#C5A059",
  lightGold: "#E5C98B",
  slate: "#1E293B",
  muted: "#475569",
  softMuted: "#64748B",
  ice: "#F8FAFC",
  border: "#CBD5E1",
  borderLight: "#E2E8F0",
  emerald: "#059669",
  amber: "#B45309",
  danger: "#B91C1C"
};

const COMPANY_INFO = {
  razaoSocial: "CORP FLATS HOSPEDAGEM LTDA",
  cnpj: "47.964.813/0001-65",
  cadastur: "19.034.812/0001-90",
  building: "Edifício Soho Residence Service",
  address: "Rua Conselheiro Otaviano, 209 — Centro, Campos dos Goytacazes - RJ, CEP 28010-140",
  phone: "(22) 99712-4021",
  email: "reservas@corpflats.com.br",
  site: "https://corpflats.com.br"
};

export function round2(v) {
  return Math.round((Number(v) || 0) * 100) / 100;
}

export function formatBrl(v) {
  return Number(v || 0).toLocaleString("pt-BR", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
}

export function formatDateTimeBr(isoStr) {
  if (!isoStr) return "—";
  try {
    const d = new Date(isoStr);
    if (Number.isNaN(d.getTime())) return String(isoStr);
    return d.toLocaleString("pt-BR", {
      timeZone: "America/Sao_Paulo",
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit"
    });
  } catch {
    return String(isoStr);
  }
}

export function formatDateBr(ymdOrIso) {
  if (!ymdOrIso) return "—";
  const s = String(ymdOrIso).trim();
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[3]}/${m[2]}/${m[1]}`;
  try {
    const d = new Date(s);
    if (Number.isNaN(d.getTime())) return s;
    return d.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
  } catch {
    return s;
  }
}

export function onlyDigits(v = "") {
  return String(v || "").replace(/\D/g, "");
}

function escapeHtml(str = "") {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

// ── Validação Estrita de CPF e CNPJ (Módulo 11) ─────────────────────────────
export function isValidBrazilianCpf(raw) {
  const cpf = onlyDigits(raw);
  if (cpf.length !== 11) return false;
  if (/^(\d)\1{10}$/.test(cpf)) return false;
  if (cpf === "00000000191") return false; // fallback sintético do boleto
  let sum = 0;
  for (let i = 0; i < 9; i++) sum += Number(cpf[i]) * (10 - i);
  let d1 = 11 - (sum % 11);
  if (d1 >= 10) d1 = 0;
  if (d1 !== Number(cpf[9])) return false;

  sum = 0;
  for (let i = 0; i < 10; i++) sum += Number(cpf[i]) * (11 - i);
  let d2 = 11 - (sum % 11);
  if (d2 >= 10) d2 = 0;
  return d2 === Number(cpf[10]);
}

export function isValidBrazilianCnpj(raw) {
  const cnpj = onlyDigits(raw);
  if (cnpj.length !== 14) return false;
  if (/^(\d)\1{13}$/.test(cnpj)) return false;
  if (cnpj === "00000000000191") return false; // fallback sintético
  const w1 = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
  const w2 = [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += Number(cnpj[i]) * w1[i];
  let rem = sum % 11;
  const d1 = rem < 2 ? 0 : 11 - rem;
  if (d1 !== Number(cnpj[12])) return false;

  sum = 0;
  for (let i = 0; i < 13; i++) sum += Number(cnpj[i]) * w2[i];
  rem = sum % 11;
  const d2 = rem < 2 ? 0 : 11 - rem;
  return d2 === Number(cnpj[13]);
}

export function isValidRealCpfCnpj(raw) {
  const d = onlyDigits(raw);
  if (d.length === 11) return isValidBrazilianCpf(d);
  if (d.length === 14) return isValidBrazilianCnpj(d);
  return false;
}

export function formatCpfCnpj(raw) {
  const d = onlyDigits(raw);
  if (d.length === 11) return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`;
  if (d.length === 14) return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
  return String(raw || "").trim() || "Não informado";
}

export function ensureEscalationState(remState) {
  if (!remState || typeof remState !== "object") {
    return {
      stage: 0,
      stage1ExecutedAt: null,
      stage2ExecutedAt: null,
      legalStatus: "none",
      legalStatusUpdatedAt: null,
      legalStatusNotes: "",
      contestationHold: null,
      chargesWaived: false,
      chargesWaivedAt: null,
      chargesWaivedBy: null,
      chargesWaivedReason: "",
      corporateEscalatedAt: null,
      corporateRecipients: [],
      boletoId: null,
      boletoCode: null,
      boletoSkippedReason: null,
      dossierProtocol: null,
      dossierPdfUrl: null,
      dossierSentTo: [],
      dossierSentAt: null,
      clearanceProtocol: null,
      clearancePdfUrl: null,
      clearanceSentAt: null,
      events: []
    };
  }
  if (!remState.escalation || typeof remState.escalation !== "object") {
    remState.escalation = {
      stage: 0,
      stage1ExecutedAt: null,
      stage2ExecutedAt: null,
      legalStatus: "none",
      legalStatusUpdatedAt: null,
      legalStatusNotes: "",
      contestationHold: null,
      chargesWaived: false,
      chargesWaivedAt: null,
      chargesWaivedBy: null,
      chargesWaivedReason: "",
      corporateEscalatedAt: null,
      corporateRecipients: [],
      boletoId: null,
      boletoCode: null,
      boletoSkippedReason: null,
      dossierProtocol: null,
      dossierPdfUrl: null,
      dossierSentTo: [],
      dossierSentAt: null,
      clearanceProtocol: null,
      clearancePdfUrl: null,
      clearanceSentAt: null,
      events: []
    };
  }
  if (!Array.isArray(remState.escalation.events)) remState.escalation.events = [];
  if (!Array.isArray(remState.escalation.corporateRecipients)) remState.escalation.corporateRecipients = [];
  if (!Array.isArray(remState.escalation.dossierSentTo)) remState.escalation.dossierSentTo = [];
  return remState.escalation;
}

// ── Motor de Cálculo de Encargos Moratórios (CDC Art. 52 §1º / CC Art. 395 e 406) ──
export function computeMinibarLateCharges({
  principalAmount = 0,
  escalationState = null,
  settings = {},
  nowDate = null
} = {}) {
  const principal = round2(Math.max(0, Number(principalAmount) || 0));
  const finePct = Math.max(0, Math.min(10, Number(settings?.escalationFinePct ?? MINIBAR_ESCALATION_SETTINGS_DEFAULTS.escalationFinePct)));
  const monthlyInterestPct = Math.max(0, Math.min(10, Number(settings?.escalationMonthlyInterestPct ?? MINIBAR_ESCALATION_SETTINGS_DEFAULTS.escalationMonthlyInterestPct)));

  const stage = Number(escalationState?.stage || 0);
  const stage1Iso = escalationState?.stage1ExecutedAt || null;
  const waived = Boolean(escalationState?.chargesWaived);
  const active = stage >= 1 && Boolean(stage1Iso) && !waived && principal > 0.01;

  if (!active) {
    return {
      active: false,
      waived,
      waivedReason: escalationState?.chargesWaivedReason || "",
      principalAmount: principal,
      finePct,
      fineAmount: 0,
      monthlyInterestPct,
      daysInArrears: 0,
      interestAmount: 0,
      totalCharges: 0,
      totalWithCharges: principal,
      stage1ExecutedAt: stage1Iso,
      calculatedAt: (nowDate ? new Date(nowDate) : new Date()).toISOString()
    };
  }

  const nowMs = (nowDate ? new Date(nowDate) : new Date()).getTime();
  const baseMs = new Date(stage1Iso).getTime();
  const elapsedMs = Number.isFinite(baseMs) && nowMs > baseMs ? nowMs - baseMs : 0;
  // Mínimo 1 dia de mora a partir da ativação da Etapa 1 (após vencimento das 48h da Notificação Formal)
  const daysInArrears = Math.max(1, Math.floor(elapsedMs / 86400000) + 1);

  const fineAmount = round2(principal * (finePct / 100));
  const dailyRate = (monthlyInterestPct / 30) / 100;
  const interestAmount = round2(principal * dailyRate * daysInArrears);
  const totalCharges = round2(fineAmount + interestAmount);
  const totalWithCharges = round2(principal + totalCharges);

  return {
    active: true,
    waived: false,
    waivedReason: "",
    principalAmount: principal,
    finePct,
    fineAmount,
    monthlyInterestPct,
    daysInArrears,
    interestAmount,
    totalCharges,
    totalWithCharges,
    stage1ExecutedAt: stage1Iso,
    calculatedAt: new Date(nowMs).toISOString()
  };
}

// ── Detector de Contestação via WhatsApp ─────────────────────────────────────
export function findGuestWhatsAppReplySince(db, guestPhone, sinceIso) {
  const cleanTarget = onlyDigits(guestPhone);
  if (cleanTarget.length < 8 || !sinceIso) {
    return { hasReply: false };
  }
  const sinceMs = new Date(sinceIso).getTime();
  if (!Number.isFinite(sinceMs) || sinceMs <= 0) {
    return { hasReply: false };
  }
  const tail8 = cleanTarget.slice(-8);
  const convs = Array.isArray(db?.whatsappConversations) ? db.whatsappConversations : [];

  let latestMatch = null;

  for (const conv of convs) {
    if (!conv) continue;
    const convDigits = onlyDigits(conv.phone || conv.id || "");
    if (convDigits.length < 8) continue;
    if (!(convDigits.endsWith(tail8) || cleanTarget.endsWith(convDigits.slice(-8)))) continue;

    const msgs = Array.isArray(conv.messages) ? conv.messages : [];
    for (const m of msgs) {
      if (!m || m.fromMe === true || m.isBot === true) continue;
      const rawTs = m.timestamp || m.createdAt || m.date || null;
      if (!rawTs) continue;
      const msgMs = typeof rawTs === "number" ? (rawTs < 1e12 ? rawTs * 1000 : rawTs) : new Date(rawTs).getTime();
      if (!Number.isFinite(msgMs) || msgMs <= sinceMs) continue;

      if (!latestMatch || msgMs > latestMatch.msgMs) {
        const txt = String(m.text || m.caption || m.body || (m.type && m.type !== "text" ? `[${m.type}]` : "Mensagem recebida")).trim();
        latestMatch = {
          msgMs,
          replyAt: new Date(msgMs).toISOString(),
          previewText: txt.slice(0, 220),
          messageId: m.id || null
        };
      }
    }
  }

  if (!latestMatch) return { hasReply: false };
  return {
    hasReply: true,
    replyAt: latestMatch.replyAt,
    previewText: latestMatch.previewText,
    messageId: latestMatch.messageId
  };
}

// ── Consolidador de Identidade Jurídica (CPF/CNPJ, Endereço, FNRH) ───────────
export function resolveDebtorLegalIdentity(db, reservation, target = {}) {
  const guestIndex = Number(target.guestIndex || 1);
  const guestsArr = Array.isArray(reservation?.guests) ? reservation.guests : [];
  const slot = guestsArr.find(g => Number(g?.index || g?.order || 0) === guestIndex) || (guestIndex === 1 ? guestsArr[0] : null) || {};
  const preCheckin = reservation?.preCheckin || reservation?.checkinData || {};
  const fnrhTrail = reservation?.fnrhAuditTrail || slot?.fnrhAuditTrail || null;

  const candidateDocs = [
    target.guestDocument,
    slot?.cpf,
    slot?.document,
    slot?.documentNumber,
    guestIndex === 1 ? reservation?.guestDocument : null,
    guestIndex === 1 ? preCheckin?.cpf : null,
    guestIndex === 1 ? preCheckin?.document : null,
    fnrhTrail?.guestCpf
  ];

  // Tenta localizar no CRM (db.guests)
  const cleanPhone = onlyDigits(target.guestPhone || slot?.phone || (guestIndex === 1 ? reservation?.guestPhone : ""));
  const cleanEmail = String(target.guestEmail || slot?.email || (guestIndex === 1 ? reservation?.guestEmail : "") || "").trim().toLowerCase();
  const firstValidDoc = candidateDocs.map(onlyDigits).find(d => d.length >= 11) || "";

  const crmGuest = (db?.guests || []).find(g => {
    if (!g) return false;
    if (target.guestId && Number(g.id) === Number(target.guestId)) return true;
    if (guestIndex === 1 && reservation?.guestId && Number(g.id) === Number(reservation.guestId)) return true;
    const gDoc = onlyDigits(g.document || g.documentNumber || g.cpf || "");
    if (firstValidDoc && gDoc && gDoc === firstValidDoc) return true;
    const gPhone = onlyDigits(g.phone || g.whatsapp || "");
    if (cleanPhone.length >= 10 && gPhone.length >= 10 && gPhone.slice(-10) === cleanPhone.slice(-10)) return true;
    if (cleanEmail && String(g.email || "").trim().toLowerCase() === cleanEmail) return true;
    return false;
  }) || null;

  if (crmGuest) {
    candidateDocs.push(crmGuest.document, crmGuest.documentNumber, crmGuest.cpf);
  }

  // Busca também documentos FNRH em db.fnrhDocuments (se existir)
  const fnrhDocRecord = (db?.fnrhDocuments || []).find(doc =>
    doc &&
    ((reservation?.code && doc.reservationCode === reservation.code) ||
      (reservation?.id && String(doc.reservationId) === String(reservation.id))) &&
    (!doc.guestIndex || Number(doc.guestIndex) === guestIndex)
  ) || null;

  if (fnrhDocRecord?.guestCpf) candidateDocs.push(fnrhDocRecord.guestCpf);

  const validDoc = candidateDocs.map(onlyDigits).find(isValidRealCpfCnpj) || "";
  const rawDocFallback = candidateDocs.map(onlyDigits).find(d => d.length >= 11) || "";

  const name = String(
    target.guestName ||
    slot?.fullName ||
    slot?.name ||
    (guestIndex === 1 ? reservation?.guestName : "") ||
    crmGuest?.fullName ||
    crmGuest?.name ||
    "Hóspede"
  ).trim();

  const phone = String(
    target.guestPhone ||
    slot?.phone ||
    (guestIndex === 1 ? reservation?.guestPhone : "") ||
    crmGuest?.phone ||
    ""
  ).trim();

  const email = String(
    target.guestEmail ||
    slot?.email ||
    (guestIndex === 1 ? reservation?.guestEmail : "") ||
    crmGuest?.email ||
    ""
  ).trim();

  const addrSrc = {
    street: slot?.address || slot?.street || (guestIndex === 1 ? (reservation?.guestAddress || preCheckin?.address || preCheckin?.street) : "") || crmGuest?.address || crmGuest?.street || "",
    number: slot?.streetNumber || (guestIndex === 1 ? (preCheckin?.streetNumber || preCheckin?.number) : "") || crmGuest?.streetNumber || crmGuest?.number || "",
    complement: slot?.complement || (guestIndex === 1 ? preCheckin?.complement : "") || crmGuest?.complement || "",
    neighborhood: slot?.neighborhood || (guestIndex === 1 ? preCheckin?.neighborhood : "") || crmGuest?.neighborhood || "",
    city: slot?.city || (guestIndex === 1 ? (reservation?.guestCity || preCheckin?.city) : "") || crmGuest?.city || "",
    state: slot?.state || (guestIndex === 1 ? (reservation?.guestState || preCheckin?.state) : "") || crmGuest?.state || "",
    cep: onlyDigits(slot?.cep || slot?.zipCode || (guestIndex === 1 ? (reservation?.guestCep || preCheckin?.cep || preCheckin?.zipCode) : "") || crmGuest?.cep || crmGuest?.zipCode || "")
  };

  const fnrhInfo = {
    signed: Boolean(
      reservation?.fnrhSignedAt ||
      reservation?.fnrhDocumentUuid ||
      slot?.fnrhDocumentUuid ||
      fnrhDocRecord?.documentUuid ||
      fnrhTrail?.documentUuid
    ),
    documentUuid: fnrhDocRecord?.documentUuid || slot?.fnrhDocumentUuid || reservation?.fnrhDocumentUuid || fnrhTrail?.documentUuid || null,
    signedAt: fnrhDocRecord?.signedAt || slot?.fnrhSignedAt || reservation?.fnrhSignedAt || fnrhTrail?.signedAt || null,
    sha256Hash: fnrhDocRecord?.sha256Hash || reservation?.fnrhSha256Hash || fnrhTrail?.sha256Hash || null,
    filePath: fnrhDocRecord?.filePath || slot?.fnrhFilePath || reservation?.fnrhFilePath || null,
    r2Url: fnrhDocRecord?.r2Url || slot?.fnrhR2Url || reservation?.fnrhR2Url || reservation?.r2Url || null,
    pdfUrl: fnrhDocRecord?.fileUrl || slot?.fnrhPdfUrl || reservation?.fnrhPdfUrl || null
  };

  return {
    guestId: crmGuest?.id || target.guestId || (guestIndex === 1 ? reservation?.guestId : null) || null,
    crmGuest,
    name,
    phone,
    email,
    cpfCnpj: validDoc || rawDocFallback,
    formattedDocument: formatCpfCnpj(validDoc || rawDocFallback),
    isValidDocument: Boolean(validDoc),
    personType: validDoc.length === 14 ? "JURIDICA" : "FISICA",
    address: addrSrc,
    hasCompleteAddress: Boolean(addrSrc.street && addrSrc.city && addrSrc.state && addrSrc.cep.length === 8),
    fnrhInfo
  };
}

// ── Resolução de Contatos Corporativos / Solicitante / Agência ───────────────
export function resolveCorporateEscalationContacts(db, reservation, target = {}) {
  if (!reservation) return { hasCorporateLink: false, label: "", emails: [], phones: [] };

  const reqType = String(reservation.requesterType || "").trim().toLowerCase();
  const hasSeparateRequester = Boolean(
    (reqType && reqType !== "guest") ||
    reservation.companyId ||
    reservation.companyName ||
    reservation.agencyId ||
    reservation.agencyName ||
    reservation.agencyTradeName ||
    reservation.requesterInfo?.email ||
    reservation.requesterInfo?.phone ||
    reservation.requesterInfo?.whatsapp ||
    reservation.agencyAgentEmail ||
    reservation.agencyAgentPhone
  );

  if (!hasSeparateRequester) {
    return { hasCorporateLink: false, label: "", emails: [], phones: [] };
  }

  const company = reservation.companyId
    ? (db?.companies || []).find(c => c && Number(c.id) === Number(reservation.companyId))
    : null;
  const agency = reservation.agencyId
    ? (db?.agencies || []).find(a => a && Number(a.id) === Number(reservation.agencyId))
    : null;

  const guestEmailLower = String(target.guestEmail || reservation.guestEmail || "").trim().toLowerCase();
  const guestPhoneTail = onlyDigits(target.guestPhone || reservation.guestPhone || "").slice(-8);

  const rawEmails = [
    reservation.requesterInfo?.email,
    reservation.agencyAgentEmail,
    company?.financialEmail,
    company?.emailFinanceiro,
    company?.email,
    agency?.financialEmail,
    agency?.emailFinanceiro,
    agency?.email
  ];

  const rawPhones = [
    reservation.requesterInfo?.whatsapp,
    reservation.requesterInfo?.phone,
    reservation.agencyAgentPhone,
    company?.phone,
    company?.telefone,
    agency?.phone,
    agency?.telefone
  ];

  const emails = [];
  const seenEmails = new Set();
  for (const raw of rawEmails) {
    for (const part of String(raw || "").split(/[,;\s]+/)) {
      const clean = part.trim().toLowerCase();
      if (!clean || !clean.includes("@") || !clean.includes(".")) continue;
      if (guestEmailLower && clean === guestEmailLower) continue; // não duplicar para o próprio hóspede
      if (seenEmails.has(clean)) continue;
      seenEmails.add(clean);
      emails.push(clean);
    }
  }

  const phones = [];
  const seenPhones = new Set();
  for (const raw of rawPhones) {
    const digits = onlyDigits(raw);
    if (digits.length < 10) continue;
    const tail = digits.slice(-8);
    if (guestPhoneTail && tail === guestPhoneTail) continue; // não duplicar para o próprio hóspede
    if (seenPhones.has(tail)) continue;
    seenPhones.add(tail);
    phones.push(digits);
  }

  const label = String(
    company?.tradeName ||
    company?.corporateName ||
    reservation.companyName ||
    agency?.tradeName ||
    agency?.corporateName ||
    reservation.agencyTradeName ||
    reservation.agencyName ||
    reservation.requesterInfo?.name ||
    reservation.agencyAgentName ||
    "Solicitante / Responsável Corporativo"
  ).trim();

  return {
    hasCorporateLink: emails.length > 0 || phones.length > 0,
    label,
    companyName: company?.tradeName || company?.corporateName || reservation.companyName || "",
    agencyName: agency?.tradeName || agency?.corporateName || reservation.agencyTradeName || reservation.agencyName || "",
    requesterName: reservation.requesterInfo?.name || reservation.agencyAgentName || "",
    emails,
    phones
  };
}

// ── Avaliador Canônico de Restrição Cadastral Ativa ──────────────────────────
export function evaluateGuestMinibarRestriction(
  db,
  identity = {},
  { buildReservationMinibarStatement, isReservationConsumptionFaturado, serverBaseUrl = COMPANY_INFO.site } = {}
) {
  const queryGuestId = identity.guestId ? Number(identity.guestId) : null;
  const queryDoc = onlyDigits(identity.guestDocument || identity.cpf || identity.document || "");
  const queryDocValid = isValidRealCpfCnpj(queryDoc) ? queryDoc : (queryDoc.length >= 11 ? queryDoc : "");
  const queryPhone = onlyDigits(identity.guestPhone || identity.phone || "");
  const queryPhone10 = queryPhone.length >= 10 ? queryPhone.slice(-10) : "";
  const queryPhone8 = queryPhone.length >= 8 ? queryPhone.slice(-8) : "";
  const queryEmail = String(identity.guestEmail || identity.email || "").trim().toLowerCase();
  const queryNameNorm = String(identity.guestName || identity.name || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase();

  if (!queryGuestId && !queryDocValid && !queryPhone8 && !queryEmail) {
    return {
      restricted: false,
      totalPrincipal: 0,
      totalLateCharges: 0,
      totalWithCharges: 0,
      debts: [],
      primaryDebt: null,
      primaryPaymentUrl: null
    };
  }

  const baseUrl = String(serverBaseUrl || db?.settings?.baseUrl || COMPANY_INFO.site).replace(/\/+$/, "");
  const settings = db?.minibarSettings || {};
  const debts = [];

  for (const r of db?.reservations || []) {
    if (!r || r.isRoomMoveHistoricalSegment) continue;
    const stLower = String(r.status || "").toLowerCase();
    if (stLower === "cancelada" || stLower === "cancelled") continue;
    if (typeof isReservationConsumptionFaturado === "function" && isReservationConsumptionFaturado(r, db)) continue;
    if (!r.minibarReminderState || typeof r.minibarReminderState !== "object") continue;

    // Checa rapidamente se alguma cota desta reserva está em Etapa >= 1
    const escalatedEntries = Object.entries(r.minibarReminderState).filter(
      ([, st]) => st && Number(st?.escalation?.stage || 0) >= 1
    );
    if (escalatedEntries.length === 0) continue;

    const flatStr = String(r.flatNumber || r.flatId || "").trim();
    const statement = typeof buildReservationMinibarStatement === "function"
      ? buildReservationMinibarStatement(r, flatStr)
      : null;
    if (!statement || Number(statement.pendingBalance || 0) <= 0.01) continue;

    const shares = Array.isArray(statement.splitBreakdown?.shares) ? statement.splitBreakdown.shares : [];

    for (const [guestKey, remState] of escalatedEntries) {
      const guestIndex = Number(guestKey || 1);
      const share = shares.find(s => Number(s.guestIndex || 1) === guestIndex);
      const principal = round2(share ? Number(share.amount || 0) : (guestIndex === 1 ? Number(statement.pendingBalance || 0) : 0));
      if (principal <= 0.01) continue;

      const resolved = resolveDebtorLegalIdentity(db, r, {
        guestIndex,
        guestId: share?.guestId || (guestIndex === 1 ? r.guestId : null),
        guestName: share?.guestName || (guestIndex === 1 ? r.guestName : ""),
        guestPhone: share?.phone || (guestIndex === 1 ? r.guestPhone : ""),
        guestEmail: share?.email || (guestIndex === 1 ? r.guestEmail : ""),
        guestDocument: share?.document || share?.cpf || (guestIndex === 1 ? r.guestDocument : "")
      });

      const dDoc = onlyDigits(resolved.cpfCnpj);
      const dPhone = onlyDigits(resolved.phone);
      const dEmail = String(resolved.email || "").trim().toLowerCase();
      const dNameNorm = String(resolved.name || "")
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .trim()
        .toLowerCase();

      const matchedById = Boolean(queryGuestId && resolved.guestId && Number(resolved.guestId) === queryGuestId);
      const matchedByDoc = Boolean(queryDocValid && dDoc && queryDocValid === dDoc);
      const matchedByEmail = Boolean(queryEmail && dEmail && queryEmail === dEmail);
      const matchedByPhone10 = Boolean(queryPhone10 && dPhone.length >= 10 && dPhone.slice(-10) === queryPhone10);
      const matchedByPhone8WithName = Boolean(
        queryPhone8 &&
        dPhone.length >= 8 &&
        dPhone.slice(-8) === queryPhone8 &&
        (!queryNameNorm || !dNameNorm || dNameNorm.includes(queryNameNorm.split(/\s+/)[0]) || queryNameNorm.includes(dNameNorm.split(/\s+/)[0]))
      );

      if (!(matchedById || matchedByDoc || matchedByEmail || matchedByPhone10 || matchedByPhone8WithName)) {
        continue;
      }

      const lateCharges = computeMinibarLateCharges({
        principalAmount: principal,
        escalationState: remState.escalation,
        settings
      });

      const paymentUrl = `${baseUrl}/minha-reserva/${encodeURIComponent(r.code)}/frigobar?guestIndex=${guestIndex}`;

      debts.push({
        targetKey: `${r.code}::G${guestIndex}`,
        reservationId: r.id,
        reservationCode: r.code,
        flatNumber: flatStr,
        guestIndex,
        guestId: resolved.guestId,
        guestName: resolved.name,
        stage: Number(remState.escalation?.stage || 1),
        legalStatus: remState.escalation?.legalStatus || "restricted",
        stage1ExecutedAt: remState.escalation?.stage1ExecutedAt || null,
        stage2ExecutedAt: remState.escalation?.stage2ExecutedAt || null,
        principal,
        lateCharges,
        totalDue: lateCharges.totalWithCharges,
        boletoCode: remState.escalation?.boletoCode || null,
        paymentUrl
      });
    }
  }

  if (debts.length === 0) {
    return {
      restricted: false,
      totalPrincipal: 0,
      totalLateCharges: 0,
      totalWithCharges: 0,
      debts: [],
      primaryDebt: null,
      primaryPaymentUrl: null
    };
  }

  debts.sort((a, b) => (b.stage - a.stage) || (b.totalDue - a.totalDue));
  const totalPrincipal = round2(debts.reduce((s, d) => s + d.principal, 0));
  const totalLateCharges = round2(debts.reduce((s, d) => s + d.lateCharges.totalCharges, 0));
  const totalWithCharges = round2(debts.reduce((s, d) => s + d.totalDue, 0));

  return {
    restricted: true,
    guestId: debts[0].guestId || queryGuestId || null,
    guestName: debts[0].guestName || identity.guestName || "Hóspede",
    totalPrincipal,
    totalLateCharges,
    totalWithCharges,
    debts,
    primaryDebt: debts[0],
    primaryPaymentUrl: debts[0].paymentUrl
  };
}

// ── Construtores de Mensagens (WhatsApp + E-mail HTML CorpFlats) ─────────────
export function buildStage1GuestMessages(target, { lateCharges, stage2DelayDays = 5 } = {}) {
  const principalFmt = formatBrl(lateCharges.principalAmount);
  const fineFmt = formatBrl(lateCharges.fineAmount);
  const interestFmt = formatBrl(lateCharges.interestAmount);
  const totalFmt = formatBrl(lateCharges.totalWithCharges);
  const delayDays = Math.max(1, Number(stage2DelayDays) || 5);

  const chargesLinesWa = lateCharges.active
    ? `• Consumo principal: R$ ${principalFmt}\n` +
      `• Multa moratória (${lateCharges.finePct}%): R$ ${fineFmt}\n` +
      `• Juros de mora (${lateCharges.monthlyInterestPct}% a.m. — ${lateCharges.daysInArrears}d): R$ ${interestFmt}\n` +
      `💰 *Total atualizado para quitação:* R$ ${totalFmt}`
    : `💰 *Total em aberto:* R$ ${principalFmt}`;

  const whatsappText =
    `*COMUNICADO FINAL DE RESTRIÇÃO CADASTRAL E ENCAMINHAMENTO — CORPFLATS*\n\n` +
    `Prezado(a) ${target.guestName},\n\n` +
    `Encerrado o prazo de 48 horas concedido na Notificação Formal referente ao consumo de frigobar no *Flat ${target.flatNumber}* (Reserva *${target.reservationCode}*), confirmamos que o débito permanece em aberto após verificação bancária.\n\n` +
    `${chargesLinesWa}\n\n` +
    `Em razão do vencimento do prazo amigável, foram efetivadas nesta data:\n` +
    `1️⃣ *Restrição Cadastral Ativa* no sistema da CorpFlats (impedindo novas reservas diretas e liberação automática de acesso até a regularização);\n` +
    `2️⃣ *Incidência de encargos legais* (multa de ${lateCharges.finePct}% e juros de ${lateCharges.monthlyInterestPct}% a.m., nos termos do CDC Art. 52 §1º e Código Civil).\n\n` +
    `Caso não haja quitação no prazo derradeiro de *${delayDays} dias corridos*, será emitido *Boleto Bancário Registrado (Banco Inter)* e o *Dossiê Probatório completo* será encaminhado ao nosso departamento jurídico/cobrança para *protesto em cartório (Cenprot)* e eventual inclusão em órgãos de proteção ao crédito (*SPC/Serasa*).\n\n` +
    `✅ *Regularize agora e remova a restrição automaticamente na hora* (PIX ou Cartão, com emissão de Nota Fiscal e Carta de Quitação):\n` +
    `🔗 ${target.paymentUrl}\n\n` +
    `Caso o pagamento já tenha sido efetuado ou haja qualquer divergência, responda imediatamente a esta mensagem com o comprovante para suspensão imediata do processo.\n\n` +
    `Atenciosamente,\nDepartamento Financeiro — CorpFlats`;

  const chargesRowsHtml = lateCharges.active
    ? `
      <tr><td style="padding:6px 0;color:#475569;">Consumo principal (Frigobar)</td><td style="padding:6px 0;text-align:right;font-weight:600;color:#1E293B;">R$ ${principalFmt}</td></tr>
      <tr><td style="padding:6px 0;color:#475569;">Multa moratória (${lateCharges.finePct}%)</td><td style="padding:6px 0;text-align:right;font-weight:600;color:#B45309;">R$ ${fineFmt}</td></tr>
      <tr><td style="padding:6px 0;color:#475569;">Juros de mora (${lateCharges.monthlyInterestPct}% a.m. • ${lateCharges.daysInArrears} dia(s))</td><td style="padding:6px 0;text-align:right;font-weight:600;color:#B45309;">R$ ${interestFmt}</td></tr>
      <tr style="border-top:2px solid #0F3D4C;"><td style="padding:10px 0 4px;font-weight:800;color:#091E26;font-size:15px;">Total Atualizado</td><td style="padding:10px 0 4px;text-align:right;font-weight:800;color:#0F3D4C;font-size:16px;">R$ ${totalFmt}</td></tr>
    `
    : `
      <tr><td style="padding:8px 0;font-weight:800;color:#091E26;font-size:15px;">Total em Aberto</td><td style="padding:8px 0;text-align:right;font-weight:800;color:#0F3D4C;font-size:16px;">R$ ${principalFmt}</td></tr>
    `;

  const emailSubject = `Restrição Cadastral Ativada (Prazo ${delayDays}d antes de Protesto) — Flat ${target.flatNumber} (Reserva ${target.reservationCode})`;
  const emailHtml = wrapEmailTemplate({
    title: "Restrição Cadastral Ativada — Aviso Final de Encaminhamento",
    badge: `ETAPA 1 • RESERVA ${escapeHtml(target.reservationCode)}`,
    contentHtml: `
      <p style="margin:0 0 12px;color:#1E293B;">Prezado(a) <strong>${escapeHtml(target.guestName)}</strong>,</p>
      <p style="margin:0 0 14px;color:#334155;">Encerrado o prazo final de 48 horas concedido na Notificação Formal referente ao consumo de frigobar no <strong>Flat ${escapeHtml(target.flatNumber)}</strong> (Reserva <strong>${escapeHtml(target.reservationCode)}</strong>), confirmamos que o débito permanece pendente.</p>
      <div style="background:#F8FAFC;border:1px solid #E2E8F0;border-left:4px solid #C5A059;border-radius:10px;padding:14px 16px;margin:16px 0;">
        <table style="width:100%;border-collapse:collapse;font-size:13px;">${chargesRowsHtml}</table>
      </div>
      <div style="background:#FEF2F2;border:1px solid #FECACA;border-left:4px solid #B91C1C;border-radius:10px;padding:14px 16px;margin:16px 0;font-size:13px;color:#7F1D1D;">
        <strong>Medidas efetivadas nesta data:</strong>
        <ul style="margin:8px 0 0;padding-left:18px;line-height:1.6;">
          <li><strong>Restrição Cadastral Ativa</strong> na CorpFlats (bloqueio de novas reservas diretas e retenção de senha automática até regularização).</li>
          <li><strong>Encargos moratórios legais</strong> (multa de ${lateCharges.finePct}% + juros de ${lateCharges.monthlyInterestPct}% a.m., CDC Art. 52 §1º).</li>
          <li><strong>Prazo derradeiro de ${delayDays} dias corridos</strong> antes da emissão de Boleto Registrado (Banco Inter) e envio do Dossiê Probatório para Protesto em Cartório (Cenprot) e SPC/Serasa.</li>
        </ul>
      </div>
      <p style="margin:20px 0;text-align:center;">
        <a href="${escapeHtml(target.paymentUrl)}" style="background:#0F3D4C;color:#FFFFFF;border:1px solid #C5A059;padding:13px 26px;border-radius:10px;text-decoration:none;font-weight:700;font-size:14px;display:inline-block;">Regularizar Agora e Desbloquear Cadastro</a>
      </p>
      <p style="font-size:12px;color:#64748B;margin:0;">Assim que o pagamento via PIX ou Cartão for confirmado, a restrição cadastral é removida automaticamente em segundos. Em caso de dúvida ou comprovante, responda imediatamente a este e-mail.</p>
    `
  });

  return { whatsappText, emailSubject, emailHtml };
}

/**
 * Comunicado Corporativo / Solicitante / Agência — ESTRITAMENTE DISCRETO (CDC Art. 42 / LGPD)
 * Não lista itens individuais consumidos (protege privacidade do hóspede perante empregador/RH).
 */
export function buildStage1CorporateMessages(target, { corporateLabel, lateCharges } = {}) {
  const totalFmt = formatBrl(lateCharges.totalWithCharges);
  const label = corporateLabel || "Equipe Responsável";

  const whatsappText =
    `*COMUNICADO ADMINISTRATIVO — PENDÊNCIA DE CONSUMO EXTRA (CORPFLATS)*\n\n` +
    `Olá, ${label}.\n\n` +
    `Entramos em contato de forma reservada referente à reserva *${target.reservationCode}* (*Flat ${target.flatNumber}*), vinculada à hospedagem de *${target.guestName}*.\n\n` +
    `Após tentativas de contato direto e notificação formal ao hóspede sem retorno, permanece em aberto um saldo de consumo extra de frigobar não coberto pelo faturamento de diárias:\n` +
    `💰 *Valor atualizado em aberto:* R$ ${totalFmt}\n\n` +
    `Por gentileza, solicitamos apoio para intermediar o contato com o hóspede ou indicar caso a empresa/agência prefira realizar a regularização diretamente pelo link oficial abaixo (PIX ou Cartão, com emissão de Nota Fiscal):\n` +
    `🔗 ${target.paymentUrl}\n\n` +
    `A regularização evita o encaminhamento do débito para protesto em cartório/restrição cadastral após o prazo de 5 dias.\n\n` +
    `Atenciosamente,\nDepartamento Financeiro — CorpFlats`;

  const emailSubject = `Comunicado Administrativo — Pendência de Consumo Extra | Reserva ${target.reservationCode} (${target.guestName})`;
  const emailHtml = wrapEmailTemplate({
    title: "Comunicado Administrativo — Pendência de Consumo Extra",
    badge: `ATENDIMENTO CORPORATIVO • ${escapeHtml(target.reservationCode)}`,
    contentHtml: `
      <p style="margin:0 0 12px;color:#1E293B;">Prezado(a) <strong>${escapeHtml(label)}</strong>,</p>
      <p style="margin:0 0 14px;color:#334155;">Entramos em contato de forma administrativa e reservada referente à hospedagem de <strong>${escapeHtml(target.guestName)}</strong> no <strong>Flat ${escapeHtml(target.flatNumber)}</strong> (Reserva <strong>${escapeHtml(target.reservationCode)}</strong>).</p>
      <p style="margin:0 0 14px;color:#334155;">Após avisos amigáveis e notificação formal enviados diretamente ao hóspede sem regularização, permanece em aberto o saldo referente a consumo extra de frigobar (despesas extras por conta do hóspede):</p>
      <div style="background:#F8FAFC;border:1px solid #E2E8F0;border-left:4px solid #0F3D4C;border-radius:10px;padding:14px 16px;margin:16px 0;font-size:13px;color:#1E293B;">
        <div><strong>Reserva:</strong> ${escapeHtml(target.reservationCode)} • <strong>Flat:</strong> ${escapeHtml(target.flatNumber)}</div>
        <div style="margin-top:4px;"><strong>Hóspede:</strong> ${escapeHtml(target.guestName)}</div>
        <div style="margin-top:6px;font-size:15px;"><strong>Valor atualizado em aberto:</strong> <span style="color:#0F3D4C;font-weight:800;">R$ ${totalFmt}</span></div>
      </div>
      <p style="margin:0 0 16px;color:#334155;font-size:13px;">Solicitamos gentilmente seu apoio para contatar o hóspede ou, se preferirem, efetuar a quitação direta pelo portal oficial (com opção de PIX ou Cartão e emissão de Nota Fiscal), evitando o encaminhamento do processo administrativo/jurídico.</p>
      <p style="margin:20px 0;text-align:center;">
        <a href="${escapeHtml(target.paymentUrl)}" style="background:#0F3D4C;color:#FFFFFF;border:1px solid #C5A059;padding:12px 24px;border-radius:10px;text-decoration:none;font-weight:700;font-size:13px;display:inline-block;">Acessar Portal de Regularização</a>
      </p>
      <p style="font-size:11px;color:#64748B;margin:0;"><em>Nota de privacidade (LGPD/CDC): por discrição, este comunicado administrativo informa apenas o valor consolidado do consumo extra, sem discriminar itens individuais.</em></p>
    `
  });

  return { whatsappText, emailSubject, emailHtml };
}

export function buildStage2GuestMessages(target, { lateCharges, boleto = null, dossierProtocol = "" } = {}) {
  const totalFmt = formatBrl(lateCharges.totalWithCharges);
  const boletoBlockWa = boleto
    ? `\n🏦 *Boleto Registrado Banco Inter (BolePix):*\n` +
      `• Nº do Título: ${boleto.code || boleto.nossoNumero || "—"}\n` +
      `• Vencimento: ${formatDateBr(boleto.dueDate)}\n` +
      (boleto.linhaDigitavel ? `• Linha digitável: \`${boleto.linhaDigitavel}\`\n` : "") +
      (boleto.pixCopiaECola ? `• PIX Copia e Cola disponível no boleto/link\n` : "")
    : "";

  const whatsappText =
    `*NOTIFICAÇÃO DE ENCAMINHAMENTO AO DEPARTAMENTO JURÍDICO / PROTESTO — CORPFLATS*\n\n` +
    `Prezado(a) ${target.guestName},\n\n` +
    `Informamos que, decorrido o prazo derradeiro sem quitação do consumo de frigobar do *Flat ${target.flatNumber}* (Reserva *${target.reservationCode}*), o *Dossiê Probatório nº ${dossierProtocol}* foi formalmente encaminhado ao nosso departamento jurídico/cobrança para adoção das medidas cabíveis (protesto em cartório / Cenprot e registro em órgãos de proteção ao crédito).\n\n` +
    `💰 *Valor consolidado:* R$ ${totalFmt}\n` +
    `${boletoBlockWa}\n` +
    `Você ainda pode quitar imediatamente pelo link oficial (PIX ou Cartão) ou pelo Boleto Registrado acima. Confirmado o pagamento, o título é baixado automaticamente, a restrição é removida e a *Carta de Quitação e Anuência* é emitida na hora:\n` +
    `🔗 ${target.paymentUrl}\n\n` +
    `Atenciosamente,\nDepartamento Financeiro e Jurídico — CorpFlats`;

  const boletoHtml = boleto
    ? `
      <div style="background:#F8FAFC;border:1px solid #CBD5E1;border-left:4px solid #0F3D4C;border-radius:10px;padding:14px 16px;margin:16px 0;font-size:12.5px;color:#1E293B;">
        <div style="font-weight:800;color:#091E26;margin-bottom:6px;">🏦 Boleto Registrado Banco Inter (Anexo em PDF)</div>
        <div><strong>Título / Nosso Número:</strong> ${escapeHtml(boleto.code || boleto.nossoNumero || "—")} • <strong>Vencimento:</strong> ${escapeHtml(formatDateBr(boleto.dueDate))}</div>
        ${boleto.linhaDigitavel ? `<div style="margin-top:6px;font-family:monospace;background:#FFFFFF;padding:8px;border:1px solid #E2E8F0;border-radius:6px;word-break:break-all;">${escapeHtml(boleto.linhaDigitavel)}</div>` : ""}
      </div>
    `
    : "";

  const emailSubject = `Encaminhamento Jurídico / Protesto (Protocolo ${dossierProtocol}) — Reserva ${target.reservationCode}`;
  const emailHtml = wrapEmailTemplate({
    title: "Notificação de Encaminhamento ao Departamento Jurídico",
    badge: `PROTOCOLO ${escapeHtml(dossierProtocol)}`,
    contentHtml: `
      <p style="margin:0 0 12px;color:#1E293B;">Prezado(a) <strong>${escapeHtml(target.guestName)}</strong>,</p>
      <p style="margin:0 0 14px;color:#334155;">Informamos que o Dossiê Probatório <strong>${escapeHtml(dossierProtocol)}</strong> referente à pendência de frigobar no <strong>Flat ${escapeHtml(target.flatNumber)}</strong> (Reserva <strong>${escapeHtml(target.reservationCode)}</strong>), no valor consolidado de <strong>R$ ${totalFmt}</strong>, foi encaminhado nesta data ao nosso departamento jurídico/cobrança para protesto em cartório (Cenprot) e eventual registro em SPC/Serasa.</p>
      ${boletoHtml}
      <p style="margin:20px 0;text-align:center;">
        <a href="${escapeHtml(target.paymentUrl)}" style="background:#0F3D4C;color:#FFFFFF;border:1px solid #C5A059;padding:13px 26px;border-radius:10px;text-decoration:none;font-weight:700;font-size:14px;display:inline-block;">Quitar Agora e Emitir Carta de Anuência</a>
      </p>
      <p style="font-size:12px;color:#64748B;margin:0;">Efetuando o pagamento via link (PIX/Cartão) ou pelo Boleto Inter anexo, o sistema cancela automaticamente qualquer cobrança paralela, remove a restrição cadastral e envia sua Carta de Quitação e Anuência.</p>
    `
  });

  return { whatsappText, emailSubject, emailHtml };
}

export function buildStage2LegalEmail(target, { identity, lateCharges, boleto = null, dossierProtocol = "", boletoSkippedReason = null } = {}) {
  const totalFmt = formatBrl(lateCharges.totalWithCharges);
  const emailSubject = `[Dossiê Jurídico / Protesto] ${dossierProtocol} — ${target.guestName} (Flat ${target.flatNumber} • R$ ${totalFmt})`;

  const boletoStatusHtml = boleto
    ? `<span style="color:#059669;font-weight:700;">Emitido no Banco Inter</span> — Título <strong>${escapeHtml(boleto.code || boleto.nossoNumero || "—")}</strong>, Vencimento <strong>${escapeHtml(formatDateBr(boleto.dueDate))}</strong> (PDF anexo).`
    : `<span style="color:#B45309;font-weight:700;">Não emitido automaticamente</span> — Motivo: ${escapeHtml(boletoSkippedReason || "CPF/CNPJ válido ausente ou valor abaixo do mínimo")}.`;

  const emailHtml = wrapEmailTemplate({
    title: "Dossiê Probatório para Cobrança / Protesto em Cartório",
    badge: `PROTOCOLO ${escapeHtml(dossierProtocol)}`,
    contentHtml: `
      <p style="margin:0 0 12px;color:#1E293B;">Prezados(as) do <strong>Departamento Financeiro / Jurídico / Cobrança</strong>,</p>
      <p style="margin:0 0 14px;color:#334155;">Segue em anexo o <strong>Dossiê Probatório Completo (PDF)</strong> referente ao débito inadimplido de consumo de frigobar após esgotamento integral da régua amigável (D+1 a D+7), Notificação Formal (48h) e Aviso Final de Restrição (+5 dias).</p>
      <div style="background:#F8FAFC;border:1px solid #CBD5E1;border-left:4px solid #C5A059;border-radius:10px;padding:14px 16px;margin:16px 0;font-size:13px;color:#1E293B;line-height:1.65;">
        <div><strong>Protocolo:</strong> ${escapeHtml(dossierProtocol)}</div>
        <div><strong>Devedor:</strong> ${escapeHtml(identity.name)} • <strong>CPF/CNPJ:</strong> ${escapeHtml(identity.formattedDocument)} ${identity.isValidDocument ? "✅" : "⚠️ (Validar antes de protestar)"}</div>
        <div><strong>Contatos:</strong> ${escapeHtml(identity.phone || "—")} • ${escapeHtml(identity.email || "—")}</div>
        <div><strong>Reserva / Flat:</strong> ${escapeHtml(target.reservationCode)} • Flat ${escapeHtml(target.flatNumber)}</div>
        <div><strong>Memória de Cálculo:</strong> Principal R$ ${formatBrl(lateCharges.principalAmount)} + Multa (${lateCharges.finePct}%) R$ ${formatBrl(lateCharges.fineAmount)} + Juros (${lateCharges.monthlyInterestPct}% a.m.) R$ ${formatBrl(lateCharges.interestAmount)} = <strong>R$ ${totalFmt}</strong></div>
        <div><strong>Boleto Registrado Inter:</strong> ${boletoStatusHtml}</div>
        <div><strong>FNRH Assinada:</strong> ${identity.fnrhInfo?.signed ? `Assinada digitalmente (UUID ${escapeHtml(identity.fnrhInfo.documentUuid || "registrado")})` : "Não assinada digitalmente (verificar check-in na reserva)"}</div>
      </div>
      <p style="font-size:12.5px;color:#475569;margin:0;">Os arquivos probatórios (Dossiê PDF${boleto ? ", Boleto Inter PDF" : ""}${identity.fnrhInfo?.signed ? " e FNRH PDF" : ""}) acompanham este e-mail para protocolo imediato no Cenprot / Cartório de Protesto ou negativação em SPC/Serasa.</p>
    `
  });

  return { emailSubject, emailHtml };
}

export function buildClearanceMessages(target, { paymentInfo = {}, clearanceProtocol = "", wasStage2 = false } = {}) {
  const paidFmt = formatBrl(paymentInfo.amount || target.pendingAmount || 0);
  const methodLabel = paymentInfo.methodLabel || paymentInfo.paymentMethod || "PIX/Cartão";
  const paidAtBr = formatDateTimeBr(paymentInfo.paidAt || new Date().toISOString());

  const guestWhatsappText =
    `✅ *QUITAÇÃO CONFIRMADA E RESTRIÇÃO REMOVIDA — CORPFLATS*\n\n` +
    `Prezado(a) ${target.guestName},\n\n` +
    `Confirmamos o recebimento integral de *R$ ${paidFmt}* (${methodLabel}) referente ao consumo de frigobar da Reserva *${target.reservationCode}* (*Flat ${target.flatNumber}*).\n\n` +
    `• Protocolo de Quitação/Anuência: *${clearanceProtocol}*\n` +
    `• Restrição cadastral na CorpFlats: *REMOVIDA AUTOMATICAMENTE*\n` +
    (wasStage2
      ? `• Baixa jurídica/cartório: *Departamento jurídico notificado automaticamente* com Carta de Quitação e Anuência para baixa imediata de eventual apontamento (prazo máximo legal de 5 dias úteis — Súmula 548 STJ).\n`
      : "") +
    `\nAgradecemos a regularização e permanecemos à disposição para recebê-lo(a) novamente na CorpFlats!`;

  const guestEmailSubject = `Carta de Quitação e Anuência (${clearanceProtocol}) — Restrição Removida | CorpFlats`;
  const guestEmailHtml = wrapEmailTemplate({
    title: "Quitação Confirmada & Carta de Anuência",
    badge: `PROTOCOLO ${escapeHtml(clearanceProtocol)}`,
    contentHtml: `
      <p style="margin:0 0 12px;color:#1E293B;">Prezado(a) <strong>${escapeHtml(target.guestName)}</strong>,</p>
      <p style="margin:0 0 14px;color:#334155;">Confirmamos a quitação integral do saldo referente ao consumo de frigobar do <strong>Flat ${escapeHtml(target.flatNumber)}</strong> (Reserva <strong>${escapeHtml(target.reservationCode)}</strong>).</p>
      <div style="background:#ECFDF5;border:1px solid #A7F3D0;border-left:4px solid #059669;border-radius:10px;padding:14px 16px;margin:16px 0;font-size:13px;color:#065F46;line-height:1.6;">
        <div><strong>Valor quitado:</strong> R$ ${paidFmt} (${escapeHtml(methodLabel)})</div>
        <div><strong>Data da liquidação:</strong> ${escapeHtml(paidAtBr)}</div>
        <div><strong>Status cadastral CorpFlats:</strong> Restrição cadastral removida automaticamente ✅</div>
      </div>
      <p style="margin:0;font-size:13px;color:#334155;">Segue anexa sua <strong>Carta de Quitação e Anuência em PDF</strong> (Protocolo <strong>${escapeHtml(clearanceProtocol)}</strong>), válida para baixa de eventual protesto em cartório ou apontamento em órgãos de proteção ao crédito.</p>
    `
  });

  const legalEmailSubject = `[URGENTE — BAIXA DE DÉBITO / SÚMULA 548 STJ] Quitação Confirmada — ${target.guestName} (${target.reservationCode})`;
  const legalEmailHtml = wrapEmailTemplate({
    title: "URGENTE: Quitação Confirmada — Baixa de Protesto / Restrição",
    badge: `CARTA DE ANUÊNCIA • ${escapeHtml(clearanceProtocol)}`,
    contentHtml: `
      <p style="margin:0 0 12px;color:#1E293B;">Prezados(as) do <strong>Departamento Financeiro / Jurídico / Cobrança</strong>,</p>
      <div style="background:#FEF3C7;border:1px solid #FDE68A;border-left:4px solid #B45309;border-radius:10px;padding:14px 16px;margin:14px 0;font-size:13px;color:#78350F;">
        <strong>AÇÃO IMEDIATA NECESSÁRIA (Prazo legal máximo: 5 dias úteis — Súmula 548 STJ):</strong><br/>
        O devedor abaixo realizou a quitação integral do débito de frigobar. Caso haja protesto em cartório (Cenprot) ou apontamento em SPC/Serasa, providenciar o cancelamento/baixa imediata utilizando a <strong>Carta de Quitação e Anuência em PDF</strong> anexa.
      </div>
      <div style="background:#F8FAFC;border:1px solid #CBD5E1;border-left:4px solid #0F3D4C;border-radius:10px;padding:14px 16px;margin:16px 0;font-size:13px;color:#1E293B;line-height:1.6;">
        <div><strong>Protocolo de Quitação:</strong> ${escapeHtml(clearanceProtocol)}</div>
        <div><strong>Hóspede / Devedor:</strong> ${escapeHtml(target.guestName)}</div>
        <div><strong>Reserva / Flat:</strong> ${escapeHtml(target.reservationCode)} • Flat ${escapeHtml(target.flatNumber)}</div>
        <div><strong>Valor Liquidado:</strong> R$ ${paidFmt} • <strong>Meio:</strong> ${escapeHtml(methodLabel)}</div>
        <div><strong>Data/Hora:</strong> ${escapeHtml(paidAtBr)}</div>
        ${paymentInfo.endToEndId ? `<div><strong>Comprovante / E2E:</strong> ${escapeHtml(paymentInfo.endToEndId)}</div>` : ""}
      </div>
    `
  });

  return {
    guestWhatsappText,
    guestEmailSubject,
    guestEmailHtml,
    legalEmailSubject,
    legalEmailHtml
  };
}

// ── Desenho Padrão do Cabeçalho Institucional CorpFlats em PDFKit ────────────
function drawCorpFlatsPdfHeader(doc, { documentTitle, subtitle, protocolCode }) {
  const leftX = 36;
  const width = 523;
  const topY = 28;

  // Faixa superior Petróleo Noite + filete Bronze Champagne
  doc.rect(leftX, topY, width, 4).fill(BRAND.deepPetrol);
  doc.rect(leftX, topY + 4, width, 1.5).fill(BRAND.gold);

  // Monograma CF (#091E26 + moldura #C5A059 + C branco + F dourado)
  doc.roundedRect(leftX, topY + 12, 42, 42, 6).fill(BRAND.deepPetrol).lineWidth(1.2).stroke(BRAND.gold);
  doc.fillColor("#FFFFFF").font("Helvetica-Bold").fontSize(17).text("C", leftX + 8, topY + 23, { continued: true });
  doc.fillColor(BRAND.gold).text("F");

  // Wordmark e Dados Institucionais
  doc.fillColor(BRAND.deepPetrol).font("Helvetica-Bold").fontSize(13).text("CORP FL", leftX + 52, topY + 12, { continued: true });
  doc.fillColor(BRAND.gold).text("A", { continued: true });
  doc.fillColor(BRAND.deepPetrol).text("TS  —  " + COMPANY_INFO.razaoSocial);

  doc.font("Helvetica").fontSize(7.5).fillColor(BRAND.muted);
  doc.text(`CNPJ: ${COMPANY_INFO.cnpj}  |  Cadastur: ${COMPANY_INFO.cadastur}  |  ${COMPANY_INFO.building}`, leftX + 52, topY + 28);
  doc.text(`${COMPANY_INFO.address}`, leftX + 52, topY + 38);
  doc.text(`WhatsApp 24h: ${COMPANY_INFO.phone}  |  E-mail: ${COMPANY_INFO.email}  |  ${COMPANY_INFO.site}`, leftX + 52, topY + 48);

  // Banner título do documento
  const bannerY = topY + 64;
  doc.roundedRect(leftX, bannerY, width, 42, 6).fill(BRAND.primary);
  doc.rect(leftX, bannerY, 5, 42).fill(BRAND.gold);
  doc.fillColor(BRAND.lightGold).font("Helvetica-Bold").fontSize(7.5).text(subtitle.toUpperCase(), leftX + 14, bannerY + 7);
  doc.fillColor("#FFFFFF").font("Helvetica-Bold").fontSize(12).text(documentTitle, leftX + 14, bannerY + 18, { width: 350 });

  // Protocolo à direita
  doc.roundedRect(leftX + width - 155, bannerY + 8, 145, 26, 4).fill(BRAND.deepPetrol).lineWidth(0.8).stroke(BRAND.gold);
  doc.fillColor(BRAND.lightGold).font("Helvetica-Bold").fontSize(6.5).text("PROTOCOLO OFICIAL", leftX + width - 147, bannerY + 12);
  doc.fillColor("#FFFFFF").font("Courier-Bold").fontSize(8.5).text(protocolCode, leftX + width - 147, bannerY + 21, { width: 132 });

  return bannerY + 54;
}

function drawPdfSectionTitle(doc, y, numberLabel, title) {
  const leftX = 36;
  const width = 523;
  if (y > 720) {
    doc.addPage();
    y = 36;
  }
  doc.roundedRect(leftX, y, width, 20, 3).fill("#F1F5F9");
  doc.rect(leftX, y, 4, 20).fill(BRAND.gold);
  doc.fillColor(BRAND.primary).font("Helvetica-Bold").fontSize(9).text(`${numberLabel}. ${title.toUpperCase()}`, leftX + 10, y + 6);
  return y + 26;
}

// ── Gerador de Dossiê Probatório em PDF (Etapa 2) ────────────────────────────
export async function generateMinibarLegalDossierPdf({
  reservation = {},
  target = {},
  identity = {},
  lateCharges = {},
  boleto = null,
  inspections = [],
  reminderHistory = [],
  escalationEvents = [],
  boletoSkippedReason = null,
  uploadToR2 = true
} = {}) {
  const resCodeClean = String(target.reservationCode || reservation.code || "RES").replace(/[^A-Za-z0-9_-]/g, "");
  const guestIdx = Number(target.guestIndex || 1);
  const protocol = `DOS-MB-${resCodeClean}-G${guestIdx}`;
  const fileName = `${protocol}_${Date.now()}.pdf`;
  const filePath = path.join(MINIBAR_LEGAL_PDF_DIR, fileName);
  const generatedAt = new Date().toISOString();

  const doc = new PDFDocument({
    size: "A4",
    margins: { top: 32, bottom: 36, left: 36, right: 36 },
    info: {
      Title: `Dossiê Probatório de Inadimplência — ${protocol}`,
      Author: COMPANY_INFO.razaoSocial,
      Subject: `Dossiê Probatório de Consumo de Frigobar — Reserva ${target.reservationCode || ""}`,
      CreationDate: new Date()
    }
  });

  const chunks = [];
  doc.on("data", c => chunks.push(c));
  const bufferPromise = new Promise((resolve, reject) => {
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });

  const leftX = 36;
  const width = 523;
  let y = drawCorpFlatsPdfHeader(doc, {
    documentTitle: "DOSSIÊ PROBATÓRIO DE INADIMPLÊNCIA — FRIGOBAR",
    subtitle: "Instrução para Cobrança, Protesto em Cartório (Cenprot) e Birôs de Crédito",
    protocolCode: protocol
  });

  // 1. Qualificação do Devedor e Reserva
  y = drawPdfSectionTitle(doc, y, "1", "Qualificação do Devedor e Vínculo de Hospedagem");
  const addrParts = [
    identity.address?.street,
    identity.address?.number ? `nº ${identity.address.number}` : "",
    identity.address?.complement,
    identity.address?.neighborhood,
    identity.address?.city && identity.address?.state ? `${identity.address.city}/${identity.address.state}` : (identity.address?.city || ""),
    identity.address?.cep ? `CEP ${identity.address.cep}` : ""
  ].filter(Boolean);

  const qualLines = [
    `Nome Completo: ${identity.name || target.guestName || "—"} (${target.guestRole || "titular"} — Cota #${guestIdx})`,
    `CPF / CNPJ: ${identity.formattedDocument || "Não informado"} ${identity.isValidDocument ? "(Documento validado)" : "(ATENÇÃO: CPF/CNPJ válido pendente de complemento)"}`,
    `Contatos: Telefone/WhatsApp ${identity.phone || target.guestPhone || "—"}  |  E-mail: ${identity.email || target.guestEmail || "—"}`,
    `Endereço Cadastral: ${addrParts.length > 0 ? addrParts.join(", ") : "Não informado no check-in"}`,
    `Reserva: ${target.reservationCode || reservation.code || "—"}  |  Flat: ${target.flatNumber || reservation.flatNumber || "—"}  |  Canal: ${reservation.channel || "Direto"}`,
    `Período de Hospedagem: Check-in ${formatDateBr(reservation.checkinDate)}  →  Check-out ${formatDateBr(reservation.checkoutDate)} (Conferência final: ${target.referenceDateBr || formatDateBr(target.referenceDateYmd)})`,
    `Ficha Nacional de Registro de Hóspedes (FNRH): ${
      identity.fnrhInfo?.signed
        ? `Assinada digitalmente em ${formatDateTimeBr(identity.fnrhInfo.signedAt)} • UUID ${identity.fnrhInfo.documentUuid || "—"}`
        : "Sem assinatura digital FNRH vinculada (comprovação via registro de reserva e acesso)"
    }`
  ];

  doc.font("Helvetica").fontSize(8.5).fillColor(BRAND.slate);
  for (const line of qualLines) {
    doc.text(line, leftX + 6, y, { width: width - 12 });
    y = doc.y + 3;
  }
  y += 6;

  // 2. Relatório de Conferência e Consumo de Frigobar
  y = drawPdfSectionTitle(doc, y, "2", "Conferência Pós-Check-out e Itens Consumidos (Frigobar)");
  const inspSummary = Array.isArray(inspections) && inspections.length > 0
    ? inspections.slice(0, 4).map(ins =>
        `• Conferência em ${formatDateTimeBr(ins.inspectedAt || ins.createdAt || ins.launchDate)} — Responsável: ${ins.inspectorName || "Equipe de Conferência Anserve"} (${ins.type === "checkout" || ins.isFinalCheckout ? "Conferência Final Pós-Check-out" : "Conferência Diária"})`
      )
    : [`• Conferência final registrada em ${target.referenceDateBr || formatDateBr(target.referenceDateYmd)} (pós-check-out)`];

  doc.font("Helvetica").fontSize(8).fillColor(BRAND.muted);
  for (const line of inspSummary) {
    doc.text(line, leftX + 6, y, { width: width - 12 });
    y = doc.y + 2;
  }
  y += 4;

  // Tabela de itens
  const items = Array.isArray(target.items) && target.items.length > 0 ? target.items : [];
  doc.rect(leftX, y, width, 16).fill(BRAND.deepPetrol);
  doc.fillColor("#FFFFFF").font("Helvetica-Bold").fontSize(8);
  doc.text("Item / Produto", leftX + 8, y + 4, { width: 270 });
  doc.text("Qtd", leftX + 285, y + 4, { width: 45, align: "center" });
  doc.text("Unitário", leftX + 340, y + 4, { width: 80, align: "right" });
  doc.text("Subtotal", leftX + 430, y + 4, { width: 85, align: "right" });
  y += 18;

  doc.font("Helvetica").fontSize(8).fillColor(BRAND.slate);
  if (items.length === 0) {
    doc.text(target.itemsSummary || "Consumo consolidado de frigobar", leftX + 8, y, { width: 350 });
    doc.text(`R$ ${formatBrl(lateCharges.principalAmount)}`, leftX + 430, y, { width: 85, align: "right" });
    y += 16;
  } else {
    for (const it of items) {
      if (y > 740) { doc.addPage(); y = 36; }
      const itemLabel = `${it.productName || it.name || it.productId}${it.launchDateBr ? ` (${it.launchDateBr})` : ""}`;
      doc.text(itemLabel, leftX + 8, y, { width: 270 });
      doc.text(String(it.quantity || 1), leftX + 285, y, { width: 45, align: "center" });
      doc.text(`R$ ${formatBrl(it.unitPrice || 0)}`, leftX + 340, y, { width: 80, align: "right" });
      doc.text(`R$ ${formatBrl(it.totalPrice || 0)}`, leftX + 430, y, { width: 85, align: "right" });
      y += 14;
      doc.moveTo(leftX, y - 2).lineTo(leftX + width, y - 2).lineWidth(0.4).stroke(BRAND.borderLight);
    }
  }
  y += 8;

  // 3. Memória de Cálculo Atualizada
  y = drawPdfSectionTitle(doc, y, "3", "Memória de Cálculo Atualizada (CDC Art. 52 §1º e Código Civil)");
  const calcBoxY = y;
  doc.roundedRect(leftX, calcBoxY, width, 66, 5).fill(BRAND.ice).lineWidth(0.8).stroke(BRAND.border);
  doc.font("Helvetica").fontSize(8.5).fillColor(BRAND.slate);
  doc.text(`Valor Principal do Consumo de Frigobar:`, leftX + 12, calcBoxY + 9);
  doc.font("Helvetica-Bold").text(`R$ ${formatBrl(lateCharges.principalAmount)}`, leftX + 360, calcBoxY + 9, { width: 150, align: "right" });

  doc.font("Helvetica").text(`Multa Moratória (${lateCharges.finePct || 0}% — aplicação única):`, leftX + 12, calcBoxY + 23);
  doc.font("Helvetica-Bold").fillColor(BRAND.amber).text(`R$ ${formatBrl(lateCharges.fineAmount || 0)}`, leftX + 360, calcBoxY + 23, { width: 150, align: "right" });

  doc.font("Helvetica").fillColor(BRAND.slate).text(`Juros de Mora (${lateCharges.monthlyInterestPct || 0}% a.m. pro rata — ${lateCharges.daysInArrears || 0} dia(s)):`, leftX + 12, calcBoxY + 37);
  doc.font("Helvetica-Bold").fillColor(BRAND.amber).text(`R$ ${formatBrl(lateCharges.interestAmount || 0)}`, leftX + 360, calcBoxY + 37, { width: 150, align: "right" });

  doc.moveTo(leftX + 10, calcBoxY + 50).lineTo(leftX + width - 10, calcBoxY + 50).lineWidth(0.8).stroke(BRAND.primary);
  doc.font("Helvetica-Bold").fontSize(9.5).fillColor(BRAND.deepPetrol).text("VALOR TOTAL CONSOLIDADO DO DÉBITO:", leftX + 12, calcBoxY + 53);
  doc.font("Helvetica-Bold").fontSize(10).fillColor(BRAND.primary).text(`R$ ${formatBrl(lateCharges.totalWithCharges || lateCharges.principalAmount)}`, leftX + 360, calcBoxY + 53, { width: 150, align: "right" });
  y = calcBoxY + 76;

  // 4. Lastro de Título (Boleto Registrado Banco Inter)
  y = drawPdfSectionTitle(doc, y, "4", "Título de Cobrança Registrado (Banco Inter — BolePix)");
  doc.font("Helvetica").fontSize(8.5).fillColor(BRAND.slate);
  if (boleto) {
    doc.text(`Status: Registrado no Banco Inter  |  Código/Nosso Número: ${boleto.code || boleto.nossoNumero || "—"}  |  Vencimento: ${formatDateBr(boleto.dueDate)}`, leftX + 6, y, { width: width - 12 });
    y = doc.y + 3;
    doc.text(`Valor Nominal do Título: R$ ${formatBrl(boleto.amount || boleto.valorNominal)} (sem reincidência de multa moratória — proibição de bis in idem)`, leftX + 6, y, { width: width - 12 });
    y = doc.y + 3;
    if (boleto.linhaDigitavel) {
      doc.font("Courier-Bold").fontSize(8).fillColor(BRAND.primary).text(`Linha Digitável: ${boleto.linhaDigitavel}`, leftX + 6, y, { width: width - 12 });
      y = doc.y + 4;
    }
  } else {
    doc.fillColor(BRAND.amber).text(`Boleto não emitido automaticamente: ${boletoSkippedReason || "CPF/CNPJ válido ausente ou saldo abaixo do mínimo bancário."}`, leftX + 6, y, { width: width - 12 });
    y = doc.y + 4;
  }
  y += 6;

  // 5. Linha do Tempo Probatória das Tentativas Amigáveis
  y = drawPdfSectionTitle(doc, y, "5", "Linha do Tempo Probatória — Tentativas Amigáveis e Notificações");
  const timelineRows = [];
  for (const h of (Array.isArray(reminderHistory) ? reminderHistory : [])) {
    const ch = [h.whatsappSent ? "WhatsApp" : null, h.emailSent ? "E-mail" : null].filter(Boolean).join(" + ") || "Sistema";
    timelineRows.push({
      when: formatDateTimeBr(h.sentAt || h.date),
      event: h.formalNotice ? `Dia ${h.stepNumber || h.step || 7} — NOTIFICAÇÃO FORMAL (Prazo 48h)` : `Dia ${h.stepNumber || h.step || "?"} — Aviso de Regularização`,
      detail: `${ch} • R$ ${formatBrl(h.amount || lateCharges.principalAmount)}`
    });
  }
  for (const ev of (Array.isArray(escalationEvents) ? escalationEvents : [])) {
    timelineRows.push({
      when: formatDateTimeBr(ev.at),
      event: ev.title || ev.type || "Evento de Escalonamento",
      detail: ev.detail || ""
    });
  }

  doc.font("Helvetica").fontSize(7.8).fillColor(BRAND.slate);
  if (timelineRows.length === 0) {
    doc.text("Sem registros anteriores de envio.", leftX + 6, y);
    y = doc.y + 6;
  } else {
    for (const row of timelineRows.slice(0, 20)) {
      if (y > 750) { doc.addPage(); y = 36; }
      doc.font("Courier").fillColor(BRAND.muted).text(row.when, leftX + 6, y, { width: 105 });
      doc.font("Helvetica-Bold").fillColor(BRAND.deepPetrol).text(row.event, leftX + 114, y, { width: 225 });
      doc.font("Helvetica").fillColor(BRAND.slate).text(row.detail, leftX + 344, y, { width: 175 });
      y = Math.max(doc.y, y + 12) + 3;
      doc.moveTo(leftX, y - 2).lineTo(leftX + width, y - 2).lineWidth(0.3).stroke(BRAND.borderLight);
    }
  }

  // Rodapé Forense
  if (y > 755) { doc.addPage(); y = 36; }
  const footerY = Math.max(y + 12, 758);
  const contentHash = crypto
    .createHash("sha256")
    .update(`${protocol}|${identity.cpfCnpj || ""}|${lateCharges.totalWithCharges}|${generatedAt}`)
    .digest("hex");

  doc.moveTo(leftX, footerY).lineTo(leftX + width, footerY).lineWidth(0.8).stroke(BRAND.gold);
  doc.font("Helvetica").fontSize(7).fillColor(BRAND.softMuted);
  doc.text(
    `Documento gerado eletronicamente por ${COMPANY_INFO.razaoSocial} (CNPJ ${COMPANY_INFO.cnpj}) em ${formatDateTimeBr(generatedAt)} (Horário de Brasília).`,
    leftX,
    footerY + 5,
    { width, align: "center" }
  );
  doc.font("Courier").fontSize(6.5).text(`Protocolo: ${protocol}  |  Integridade SHA-256: ${contentHash}`, leftX, footerY + 15, { width, align: "center" });

  doc.end();
  const buffer = await bufferPromise;
  const sha256Hash = crypto.createHash("sha256").update(buffer).digest("hex");

  try {
    if (!fs.existsSync(MINIBAR_LEGAL_PDF_DIR)) fs.mkdirSync(MINIBAR_LEGAL_PDF_DIR, { recursive: true });
    fs.writeFileSync(filePath, buffer);
  } catch (fsErr) {
    console.warn("[Minibar Dossier PDF] Aviso ao gravar em disco:", fsErr?.message || fsErr);
  }

  let r2Url = null;
  if (uploadToR2) {
    try {
      const { uploadImageToStorage } = await import("./storage-service.mjs");
      const uploaded = await uploadImageToStorage(buffer, protocol, null, "minibar_legal");
      if (typeof uploaded === "string" && /^https?:\/\//i.test(uploaded)) {
        r2Url = uploaded;
      }
    } catch (_) {}
  }

  return {
    protocol,
    fileName,
    filePath,
    buffer,
    sha256Hash,
    r2Url,
    generatedAt
  };
}

// ── Gerador de Carta de Quitação e Anuência em PDF (Reabilitação) ────────────
export async function generateMinibarClearanceLetterPdf({
  reservation = {},
  target = {},
  identity = {},
  paymentInfo = {},
  boleto = null,
  uploadToR2 = true
} = {}) {
  const resCodeClean = String(target.reservationCode || reservation.code || "RES").replace(/[^A-Za-z0-9_-]/g, "");
  const guestIdx = Number(target.guestIndex || 1);
  const protocol = `QUIT-MB-${resCodeClean}-G${guestIdx}`;
  const fileName = `${protocol}_${Date.now()}.pdf`;
  const filePath = path.join(MINIBAR_LEGAL_PDF_DIR, fileName);
  const generatedAt = new Date().toISOString();

  const doc = new PDFDocument({
    size: "A4",
    margins: { top: 36, bottom: 36, left: 36, right: 36 },
    info: {
      Title: `Carta de Quitação e Anuência — ${protocol}`,
      Author: COMPANY_INFO.razaoSocial,
      Subject: `Carta de Quitação e Anuência para Cancelamento de Protesto / Restrição — ${target.reservationCode || ""}`,
      CreationDate: new Date()
    }
  });

  const chunks = [];
  doc.on("data", c => chunks.push(c));
  const bufferPromise = new Promise((resolve, reject) => {
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });

  const leftX = 36;
  const width = 523;
  let y = drawCorpFlatsPdfHeader(doc, {
    documentTitle: "CARTA DE QUITAÇÃO E ANUÊNCIA",
    subtitle: "Declaração Plena de Quitação e Autorização de Baixa em Cartório / Birôs de Crédito",
    protocolCode: protocol
  });

  const paidAmountFmt = formatBrl(paymentInfo.amount || target.pendingAmount || 0);
  const paidAtBr = formatDateTimeBr(paymentInfo.paidAt || generatedAt);
  const methodLabel = paymentInfo.methodLabel || paymentInfo.paymentMethod || "PIX / Cartão";

  y += 8;
  doc.font("Helvetica").fontSize(10).fillColor(BRAND.slate);
  doc.text(
    `A ${COMPANY_INFO.razaoSocial}, pessoa jurídica de direito privado inscrita no CNPJ sob o nº ${COMPANY_INFO.cnpj}, com sede na ${COMPANY_INFO.address}, declara para os devidos fins de direito que recebeu e dá plena, geral e irrevogável quitação ao débito abaixo identificado:`,
    leftX,
    y,
    { width, align: "justify", lineGap: 3 }
  );
  y = doc.y + 14;

  // Box de identificação da quitação
  doc.roundedRect(leftX, y, width, 118, 6).fill(BRAND.ice).lineWidth(1).stroke(BRAND.primary);
  doc.rect(leftX, y, 5, 118).fill(BRAND.emerald);
  const bx = leftX + 16;
  let by = y + 12;
  const boxRows = [
    ["Favorecido / Ex-Devedor:", identity.name || target.guestName || "—"],
    ["CPF / CNPJ:", identity.formattedDocument || "—"],
    ["Reserva / Unidade:", `${target.reservationCode || reservation.code || "—"}  •  Flat ${target.flatNumber || reservation.flatNumber || "—"}`],
    ["Objeto:", "Consumo de Frigobar (incluindo eventuais encargos moratórios)"],
    ["Valor Quitado:", `R$ ${paidAmountFmt}  (${methodLabel})`],
    ["Data/Hora da Liquidação:", paidAtBr],
    ["Identificador / Título:", paymentInfo.endToEndId || boleto?.code || boleto?.nossoNumero || paymentInfo.orderId || protocol]
  ];
  for (const [k, v] of boxRows) {
    doc.font("Helvetica-Bold").fontSize(8.5).fillColor(BRAND.deepPetrol).text(k, bx, by, { width: 155 });
    doc.font("Helvetica").fontSize(8.5).fillColor(BRAND.slate).text(String(v), bx + 158, by, { width: width - 185 });
    by += 14.5;
  }
  y += 134;

  // Cláusula expressa de Anuência
  y = drawPdfSectionTitle(doc, y, "1", "Autorização Expressa de Cancelamento de Protesto e Restrições");
  doc.font("Helvetica").fontSize(9.5).fillColor(BRAND.slate);
  doc.text(
    `1. Por força desta Carta de Quitação e Anuência, a ${COMPANY_INFO.razaoSocial} declara nada mais ter a reclamar quanto ao referido débito de frigobar, autorizando expressamente o cancelamento definitivo de eventual protesto lavrado perante qualquer Tabelionato de Protesto de Títulos (Cenprot) bem como a exclusão imediata de eventuais apontamentos perante órgãos de proteção ao crédito (SPC Brasil, Serasa Experian, Boa Vista SCPC e congêneres), nos termos da Lei nº 9.492/1997 e da Súmula nº 548 do Superior Tribunal de Justiça (prazo legal máximo de 5 dias úteis).`,
    leftX,
    y,
    { width, align: "justify", lineGap: 3 }
  );
  y = doc.y + 10;
  doc.text(
    `2. A restrição cadastral interna junto à rede CorpFlats foi igualmente removida nesta data, encontrando-se o(a) titular plenamente reabilitado(a) para novas reservas e hospedagens.`,
    leftX,
    y,
    { width, align: "justify", lineGap: 3 }
  );
  y = doc.y + 34;

  // Assinatura institucional
  doc.font("Helvetica").fontSize(9).fillColor(BRAND.muted).text(`Campos dos Goytacazes/RJ, ${formatDateBr(generatedAt)}.`, leftX, y, { width, align: "center" });
  y += 38;
  doc.moveTo(leftX + 140, y).lineTo(leftX + width - 140, y).lineWidth(0.9).stroke(BRAND.deepPetrol);
  doc.font("Helvetica-Bold").fontSize(9.5).fillColor(BRAND.deepPetrol).text(COMPANY_INFO.razaoSocial, leftX, y + 6, { width, align: "center" });
  doc.font("Helvetica").fontSize(8).fillColor(BRAND.muted).text(`Departamento Financeiro e Jurídico • CNPJ ${COMPANY_INFO.cnpj}`, leftX, y + 19, { width, align: "center" });
  doc.text(`${COMPANY_INFO.email}  |  ${COMPANY_INFO.phone}`, leftX, y + 30, { width, align: "center" });

  // Rodapé com hash
  const footerY = 758;
  const contentHash = crypto
    .createHash("sha256")
    .update(`${protocol}|${identity.cpfCnpj || ""}|${paidAmountFmt}|${generatedAt}`)
    .digest("hex");

  doc.moveTo(leftX, footerY).lineTo(leftX + width, footerY).lineWidth(0.8).stroke(BRAND.gold);
  doc.font("Helvetica").fontSize(7).fillColor(BRAND.softMuted).text(
    `Carta de Quitação e Anuência emitida eletronicamente em ${formatDateTimeBr(generatedAt)} (Horário de Brasília).`,
    leftX,
    footerY + 5,
    { width, align: "center" }
  );
  doc.font("Courier").fontSize(6.5).text(`Protocolo: ${protocol}  |  Integridade SHA-256: ${contentHash}`, leftX, footerY + 15, { width, align: "center" });

  doc.end();
  const buffer = await bufferPromise;
  const sha256Hash = crypto.createHash("sha256").update(buffer).digest("hex");

  try {
    if (!fs.existsSync(MINIBAR_LEGAL_PDF_DIR)) fs.mkdirSync(MINIBAR_LEGAL_PDF_DIR, { recursive: true });
    fs.writeFileSync(filePath, buffer);
  } catch (fsErr) {
    console.warn("[Minibar Clearance PDF] Aviso ao gravar em disco:", fsErr?.message || fsErr);
  }

  let r2Url = null;
  if (uploadToR2) {
    try {
      const { uploadImageToStorage } = await import("./storage-service.mjs");
      const uploaded = await uploadImageToStorage(buffer, protocol, null, "minibar_legal");
      if (typeof uploaded === "string" && /^https?:\/\//i.test(uploaded)) {
        r2Url = uploaded;
      }
    } catch (_) {}
  }

  return {
    protocol,
    fileName,
    filePath,
    buffer,
    sha256Hash,
    r2Url,
    generatedAt
  };
}
