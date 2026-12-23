import crypto from "crypto";
import fs from "fs";
import path from "path";
import { notifyPmsMutation } from "./wbp/ari-sync.mjs";
import {
  getSmtpConfig,
  sendEmailAsync,
  resendEmailAsync,
  wrapEmailTemplate,
  renderCheckinConfirmedEmail,
  renderReservationUpdateEmail,
  renderGarageAuthorizationEmail,
  renderReservationConfirmationEmail,
  renderPreCheckinReminderEmail,
  renderAccessInstructionsEmail,
  renderB2bAgencyCredentialRequestEmail,
  renderB2bAgencyBatchCredentialRequestEmail,
  renderManualEmail,
  resolveReservationAttachments,
  ensureReservationAttachmentsReady,
  validateGuestEmailAddress,
  isInternalOrThirdPartyOperationalEmail,
  notifyGuestInvalidEmailViaWhatsApp,
  reconcileFalsePositiveEmailAlerts,
  ensureReceptionEmailFallbackState,
  isReceptionEmailFallbackActive,
  isEmailAddressedToReception,
  getReceptionEmailAddresses,
  getCommBrasiliaDateStr,
  getBrasiliaTodayStr,
  recordReceptionEmailDeliveryIssue,
  evaluateReceptionEmailFallbackAutoRecovery,
  htmlToStructuredReceptionWhatsAppBody,
  forwardReceptionEmailToWhatsApp,
  dispatchRetroactiveTodayReceptionEmailsToWhatsApp
} from "./mail-service.mjs";
import { extractTextFromPdfBuffer } from "./pdf-extract-service.mjs";
import { createGeminiInteraction, GEMINI_FLASH_MODEL, GEMINI_LITE_MODEL } from "./gemini-interactions-client.mjs";
import {
  detectB2bEmailIntent,
  matchReservationForCancellation,
  executeAutonomousB2bCancellation,
  resolveB2bManagerWhatsApp
} from "./b2b-cancellation-service.mjs";
import {
  lookupCnpj,
  resolveKnownCnpjDirectory,
  isGenericPelincaCompanyAddress,
  enrichCrmEntityWithCnpjData
} from "./lookup.mjs";
import {
  isPendingGuestName,
  isMissingGuestDataForCredential,
  cancelPendingCredentialReminders,
  getReservationRecipients,
  resolveValidRequesterWhatsApp,
  dispatchRequesterGuestCredentialRequest,
  dispatchBatchRequesterGuestCredentialRequest,
  sendCredentialContingencyManagerAlert,
  sendZapiMessage
} from "./zapi-service.mjs";
import {
  extractNfseBodyInstructionsFromText,
  sanitizeNfseBodyInstructions
} from "./chat-service.mjs";

// ── Cache em memória para Ciclo de Vida OAuth2 Zoho ───────────────────────────
const zohoTokenCache = {
  accessToken: null,
  expiresAt: 0,
  accountId: null,
  primaryEmailAddress: null,
  accountDisplayName: null,
  lastSyncAt: null,
  lastWebhookAt: null,
  webhookEndpoint: "https://corpflats.com.br/api/webmail/zoho-webhook",
  lastError: null,
  lastFolderSyncAt: {},
  folderMapCache: null,
  folderMapExpiresAt: 0,
  syncInFlightByKey: {},
  lastB2bDispatchCheckAt: 0
};

// Cache curto em RAM (TTL 20s) para resumos de anexos de reservas, evitando milhares de fs.existsSync repetidos por listagem
const reservationAttSummaryCache = new Map();

function getCachedReservationAttSummary(reservation, db) {
  if (!reservation) return { count: 0, filenames: [] };
  const guestCountSig = Array.isArray(reservation.guests)
    ? reservation.guests.map(g => `${g?.index || ""}:${g?.hasCompletedCheckin ? 1 : 0}:${g?.fnrhDocumentUuid || ""}`).join(",")
    : "";
  const cacheKey = `${reservation.id}|${reservation.updatedAt || ""}|${reservation.fnrhSignedAt || ""}|${reservation.fnhrCompleted ? 1 : 0}|${reservation.fnrhDocumentUuid || ""}|${guestCountSig}`;
  const now = Date.now();
  const hit = reservationAttSummaryCache.get(reservation.id);
  if (hit && hit.sig === cacheKey && now - hit.ts < 20000) {
    return hit.val;
  }
  const atts = resolveReservationAttachments({ reservation, db });
  const val = {
    count: atts.length,
    filenames: atts.map(a => a.filename)
  };
  if (reservationAttSummaryCache.size > 500) {
    reservationAttSummaryCache.clear();
  }
  reservationAttSummaryCache.set(reservation.id, { sig: cacheKey, ts: now, val });
  return val;
}

const DEMO_SEED_IDS = new Set([
  "inb_welcome_portaria_1",
  "inb_guest_question_1",
  "inb_garage_confirm_1"
]);

const DEFAULT_SYSTEM_LABELS = [
  { id: "lbl_reserva", name: "Reservas & OTAs", color: "#10B981", system: true },
  { id: "lbl_hospede", name: "Hóspedes", color: "#06B6D4", system: true },
  { id: "lbl_portaria", name: "Portaria Soho", color: "#3B82F6", system: true },
  { id: "lbl_garagem", name: "Garagem PFB", color: "#F59E0B", system: true },
  { id: "lbl_urgente", name: "Alerta / Erro Entrega", color: "#EF4444", system: true },
  { id: "lbl_financeiro", name: "Financeiro", color: "#8B5CF6", system: true },
  { id: "lbl_codigos", name: "Códigos & Acessos", color: "#64748B", system: true }
];

const LEGACY_EMPTY_FOLDER_IDS = new Set([
  "fld_portaria",
  "fld_garagem",
  "fld_fornecedores"
]);

/**
 * Garante as coleções necessárias no banco em memória / persistido
 */
export function ensureWebmailCollections(db) {
  if (!db) return;
  if (!db.settings) db.settings = {};
  if (!db.settings.zohoOAuth) db.settings.zohoOAuth = {};
  if (!Array.isArray(db.emailDrafts)) db.emailDrafts = [];
  if (!db.emailStateMeta || typeof db.emailStateMeta !== "object") {
    db.emailStateMeta = {};
  }
  if (!Array.isArray(db.emailCustomFolders)) {
    db.emailCustomFolders = [];
  } else {
    // Remove pastas vazias legadas que duplicavam as etiquetas de Portaria e Garagem
    const usedFolders = new Set(
      Object.values(db.emailStateMeta)
        .map(m => m?.folder)
        .filter(Boolean)
    );
    db.emailCustomFolders = db.emailCustomFolders.filter(
      cf => !LEGACY_EMPTY_FOLDER_IDS.has(cf.id) || usedFolders.has(cf.id)
    );
  }
  if (!Array.isArray(db.emailLabels) || db.emailLabels.length === 0) {
    db.emailLabels = [...DEFAULT_SYSTEM_LABELS];
  } else {
    const defaultById = new Map(DEFAULT_SYSTEM_LABELS.map(l => [l.id, l]));
    // Atualiza nomes e cores das etiquetas de sistema e preserva etiquetas criadas pelo usuário
    const customUserLabels = db.emailLabels.filter(
      l => l && !defaultById.has(l.id) && l.id !== "lbl_vip"
    );
    db.emailLabels = [...DEFAULT_SYSTEM_LABELS, ...customUserLabels];
  }
  if (!Array.isArray(db.zohoMessagesCache)) {
    db.zohoMessagesCache = [];
  }
  if (!Array.isArray(db.webmailInboundMessages)) {
    db.webmailInboundMessages = [];
  }
  if (!Array.isArray(db.processedB2bCancelEmailKeys)) {
    db.processedB2bCancelEmailKeys = [];
  }
  if (!Array.isArray(db.processedB2bParsedEmailKeys)) {
    db.processedB2bParsedEmailKeys = [];
  }
  if (!Array.isArray(db.processedB2bAiEmailKeys)) {
    db.processedB2bAiEmailKeys = [];
  }

  // Semeia mensagens iniciais de demonstração operacional na Caixa de Entrada caso esteja vazia,
  // permitindo testar leitura em thread, resposta rápida, anexos e vínculo com reservas imediatamente.
  if (db.webmailInboundMessages.length === 0 && !db.settings.webmailSeededV1) {
    const sampleRes = (db.reservations || []).find(r => r.status !== "cancelada") || (db.reservations || [])[0];
    const flatNum = sampleRes?.flatNumber || "113";
    const guestName = sampleRes?.guestName || "Hóspede CorpFlats";
    const guestEmail = sampleRes?.guestEmail || "hospede.exemplo@empresa.com.br";
    const resCode = sampleRes?.code || `RES-${flatNum}`;
    const now = Date.now();

    db.webmailInboundMessages.push(
      {
        id: "inb_welcome_portaria_1",
        threadId: `thread_${resCode}`,
        folder: "inbox",
        direction: "inbound",
        fromName: "Recepção Soho Residence (Promenade)",
        fromEmail: db.settings?.receptionEmail || "soho@promenade.com.br",
        recipient: getSmtpConfig(db).fromEmail || "reservas@corpflats.com.br",
        cc: "",
        subject: `Re: Flat ${flatNum} - ${guestName} (Confirmação de Recebimento Portaria)`,
        snippet: `Recebemos a ficha FNRH e a liberação de entrada para o Flat ${flatNum} (${guestName}). Chaves separadas na recepção 24h.`,
        bodyHtml: `<div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; font-size: 14px; color: #1F2937; line-height: 1.6;">
          <p>Olá, equipe <strong>CorpFlats</strong>!</p>
          <p>Confirmamos o recebimento da documentação cadastral e da Ficha FNRH referente à reserva <strong>#${resCode}</strong> (<strong>Flat ${flatNum}</strong> — Hóspede: <strong>${guestName}</strong>).</p>
          <p>O acesso já encontra-se pré-autorizado na portaria 24h do Edifício Soho Residence Service.</p>
          <hr style="border:none;border-top:1px solid #E5E7EB;margin:16px 0;" />
          <p style="font-size:12px;color:#6B7280;">Atenciosamente,<br/><strong>Recepção & Portaria 24h • Edifício Soho Residence</strong></p>
        </div>`,
        bodyText: `Olá, equipe CorpFlats! Confirmamos o recebimento da documentação cadastral e da Ficha FNRH referente à reserva #${resCode} (Flat ${flatNum} - Hóspede: ${guestName}).`,
        isRead: false,
        isStarred: true,
        labels: ["lbl_portaria", "lbl_reserva"],
        reservation_id: String(sampleRes?.id || resCode),
        reservationCode: resCode,
        created_at: new Date(now - 25 * 60 * 1000).toISOString(),
        attachments: []
      },
      {
        id: "inb_guest_question_1",
        threadId: `thread_guest_${resCode}`,
        folder: "inbox",
        direction: "inbound",
        fromName: guestName,
        fromEmail: guestEmail,
        recipient: getSmtpConfig(db).fromEmail || "reservas@corpflats.com.br",
        cc: "",
        subject: `Dúvida sobre vaga de garagem e Early Check-in - Flat ${flatNum} (#${resCode})`,
        snippet: `Olá! Gostaria de confirmar se consigo entrar um pouco antes das 14h e cadastrar a placa do meu veículo para o estacionamento.`,
        bodyHtml: `<div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; font-size: 14px; color: #1F2937; line-height: 1.6;">
          <p>Bom dia, pessoal do <strong>CorpFlats</strong>!</p>
          <p>Estou com a reserva <strong>#${resCode}</strong> confirmada para o <strong>Flat ${flatNum}</strong>.</p>
          <p>Gostaria de saber se há possibilidade de <em>Early Check-in</em> por volta das 12h30 e se já posso informar a placa do carro por aqui para liberar o estacionamento PFB.</p>
          <p>Muito obrigado,<br/><strong>${guestName}</strong></p>
        </div>`,
        bodyText: `Bom dia, pessoal do CorpFlats! Estou com a reserva #${resCode} confirmada para o Flat ${flatNum}. Gostaria de saber sobre Early Check-in e liberação de garagem.`,
        isRead: false,
        isStarred: false,
        labels: ["lbl_reserva", "lbl_garagem"],
        reservation_id: String(sampleRes?.id || resCode),
        reservationCode: resCode,
        created_at: new Date(now - 2 * 3600 * 1000).toISOString(),
        attachments: []
      },
      {
        id: "inb_garage_confirm_1",
        threadId: `thread_garage_${flatNum}`,
        folder: "inbox",
        direction: "inbound",
        fromName: "PFB Estacionamentos - Soho",
        fromEmail: db.settings?.garageEmail || "promenadesoho@pfbestacionamentos.com.br",
        recipient: getSmtpConfig(db).fromEmail || "reservas@corpflats.com.br",
        cc: "",
        subject: `Re: Autorização de Garagem Liberada - Flat ${flatNum}`,
        snippet: `Veículo cadastrado na cancela eletrônica para o período da estadia do Flat ${flatNum}.`,
        bodyHtml: `<div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; font-size: 14px; color: #1F2937; line-height: 1.6;">
          <p>Prezada Administração CorpFlats,</p>
          <p>Informamos que a liberação de vaga de garagem referente ao <strong>Flat ${flatNum}</strong> foi registrada com sucesso no sistema da PFB Estacionamentos.</p>
          <p>Cordialmente,<br/><strong>Operação PFB Estacionamentos • Promenade Soho</strong></p>
        </div>`,
        bodyText: `Prezada Administração CorpFlats, Informamos que a liberação de vaga de garagem referente ao Flat ${flatNum} foi registrada com sucesso.`,
        isRead: true,
        isStarred: false,
        labels: ["lbl_garagem"],
        reservation_id: String(sampleRes?.id || resCode),
        reservationCode: resCode,
        created_at: new Date(now - 18 * 3600 * 1000).toISOString(),
        attachments: []
      }
    );
    db.settings.webmailSeededV1 = true;
  }
}

function buildZohoB2bCancelSignature(subject = "", from = "") {
  const normSubj = String(subject || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 140);
  const normFrom = String(from || "").trim().toLowerCase();
  return normSubj || normFrom ? `sig:${normFrom}|${normSubj}` : "";
}

function hasProcessedZohoB2bCancelKey(db, keys = []) {
  if (!db || !Array.isArray(db.processedB2bCancelEmailKeys)) return false;
  return keys.some(k => k && db.processedB2bCancelEmailKeys.includes(k));
}

function markProcessedZohoB2bCancelKey(db, keys = []) {
  if (!db) return;
  if (!Array.isArray(db.processedB2bCancelEmailKeys)) {
    db.processedB2bCancelEmailKeys = [];
  }
  for (const k of keys) {
    if (!k) continue;
    if (!db.processedB2bCancelEmailKeys.includes(k)) {
      db.processedB2bCancelEmailKeys.unshift(k);
    }
  }
  if (db.processedB2bCancelEmailKeys.length > 2000) {
    db.processedB2bCancelEmailKeys.length = 2000;
  }
}

export function hasProcessedZohoB2bParsedKey(db, keys = []) {
  if (!db || !Array.isArray(db.processedB2bParsedEmailKeys)) return false;
  return keys.some(k => k && db.processedB2bParsedEmailKeys.includes(k));
}

export function markProcessedZohoB2bParsedKey(db, keys = []) {
  if (!db) return;
  if (!Array.isArray(db.processedB2bParsedEmailKeys)) {
    db.processedB2bParsedEmailKeys = [];
  }
  for (const k of keys) {
    if (!k) continue;
    if (!db.processedB2bParsedEmailKeys.includes(k)) {
      db.processedB2bParsedEmailKeys.unshift(k);
    }
  }
  if (db.processedB2bParsedEmailKeys.length > 3000) {
    db.processedB2bParsedEmailKeys.length = 3000;
  }
}

export function hasProcessedZohoB2bAiKey(db, keys = []) {
  if (!db || !Array.isArray(db.processedB2bAiEmailKeys)) return false;
  return keys.some(k => k && db.processedB2bAiEmailKeys.includes(k));
}

export function markProcessedZohoB2bAiKey(db, keys = []) {
  if (!db) return;
  if (!Array.isArray(db.processedB2bAiEmailKeys)) {
    db.processedB2bAiEmailKeys = [];
  }
  for (const k of keys) {
    if (!k) continue;
    if (!db.processedB2bAiEmailKeys.includes(k)) {
      db.processedB2bAiEmailKeys.unshift(k);
    }
  }
  if (db.processedB2bAiEmailKeys.length > 3000) {
    db.processedB2bAiEmailKeys.length = 3000;
  }
}

function isNonB2bSystemSender(fromEmail = "") {
  const fromLower = String(fromEmail || "").toLowerCase();
  return (
    fromLower.includes("corpflats.com.br") ||
    fromLower.includes("@booking.com") ||
    fromLower.includes("@airbnb.com") ||
    fromLower.includes("@expedia.com") ||
    fromLower.includes("@decolar.com") ||
    fromLower.includes("@channex.io") ||
    fromLower.includes("mailer-daemon") ||
    fromLower.includes("postmaster@") ||
    fromLower.includes("pfbestacionamentos") ||
    fromLower.includes("@zoho.com") ||
    fromLower.includes("@zohocorp.com") ||
    fromLower.includes("@google.com") ||
    fromLower.includes("@accounts.google.com") ||
    fromLower.includes("@facebookmail.com") ||
    fromLower.includes("@instagram.com") ||
    fromLower.includes("@linkedin.com") ||
    fromLower.includes("@stone.com.br") ||
    fromLower.includes("@mercadopago") ||
    fromLower.includes("@bancointer") ||
    fromLower.includes("@inter.co") ||
    fromLower.includes("@render.com") ||
    fromLower.includes("@github.com")
  );
}

/**
 * Verifica se um número/código de reserva B2B já foi cancelado (manualmente ou via e-mail)
 * para impedir que sincronizações posteriores da caixa de entrada recriem clones da reserva.
 */
export function isB2bReservationCancelledInDb(db, rawResNum = "", extraCodes = []) {
  if (!db) return false;
  const cleanNum = String(rawResNum || "").replace(/^B2B-/i, "").trim();
  const candidates = new Set();
  if (cleanNum) {
    candidates.add(cleanNum);
    candidates.add(`B2B-${cleanNum}`);
  }
  for (const ex of extraCodes) {
    const s = String(ex || "").trim();
    if (!s) continue;
    candidates.add(s);
    const stripped = s.replace(/^B2B-/i, "").trim();
    if (/^\d{6,12}$/.test(stripped)) {
      candidates.add(stripped);
      candidates.add(`B2B-${stripped}`);
    }
  }
  if (candidates.size === 0) return false;

  if (Array.isArray(db.deletedB2bSeeds)) {
    for (const c of candidates) {
      if (db.deletedB2bSeeds.includes(c)) return true;
    }
  }

  if (Array.isArray(db.reservations)) {
    const hasCancelled = db.reservations.some(r => {
      if (!r) return false;
      const st = String(r.status || "").toLowerCase().trim();
      if (st !== "cancelada" && st !== "cancelled") return false;
      const b2bNum = String(r.b2bReservationNumber || "").replace(/^B2B-/i, "").trim();
      const extNum = String(r.externalReservationNumber || "").replace(/^B2B-/i, "").trim();
      const codeStr = String(r.code || "").trim();
      if (
        cleanNum &&
        (b2bNum === cleanNum ||
          extNum === cleanNum ||
          codeStr === `B2B-${cleanNum}` ||
          codeStr.endsWith(`-B2B-${cleanNum}`))
      ) {
        return true;
      }
      return (
        candidates.has(codeStr) ||
        (b2bNum && candidates.has(b2bNum)) ||
        (extNum && candidates.has(extNum))
      );
    });
    if (hasCancelled) return true;
  }

  return false;
}

/**
 * Obtém a configuração consolidada do Zoho OAuth2 (.env > db.settings.zohoOAuth)
 */
export function getZohoOAuthConfig(db, overrides = {}) {
  const saved = db?.settings?.zohoOAuth || {};
  const clientId = (overrides.clientId !== undefined ? overrides.clientId : (process.env.ZOHO_CLIENT_ID || saved.clientId || "")).trim();
  const clientSecret = (overrides.clientSecret !== undefined && overrides.clientSecret !== "••••••••"
    ? overrides.clientSecret
    : (process.env.ZOHO_CLIENT_SECRET || saved.clientSecret || "")).trim();
  const refreshToken = (overrides.refreshToken !== undefined && overrides.refreshToken !== "••••••••"
    ? overrides.refreshToken
    : (process.env.ZOHO_REFRESH_TOKEN || saved.refreshToken || "")).trim();
  const accountId = (overrides.accountId !== undefined
    ? overrides.accountId
    : (process.env.ZOHO_ACCOUNT_ID || saved.accountId || zohoTokenCache.accountId || "")).trim();
  const dc = (overrides.dc || process.env.ZOHO_DC || saved.dc || "com").replace(/^\./, "").trim();

  const accountsDomain = dc.startsWith("http") ? dc : `https://accounts.zoho.${dc}`;
  const mailApiBase = `https://mail.zoho.${dc}/api`;

  const isConfigured = Boolean(clientId && clientSecret && refreshToken);

  return {
    clientId,
    clientSecret,
    refreshToken,
    accountId,
    dc,
    accountsDomain,
    mailApiBase,
    isConfigured
  };
}

/**
 * Troca um Authorization Code temporário ("Self Client" do Zoho API Console) por um Refresh Token permanente
 */
export async function exchangeZohoGrantCode(db, saveDatabase, { grantCode, clientId, clientSecret, dc = "com" }) {
  const cfg = getZohoOAuthConfig(db, { clientId, clientSecret, dc });
  if (!cfg.clientId || !cfg.clientSecret || !grantCode) {
    return {
      ok: false,
      error: "Informe o Client ID, Client Secret e o Código de Autorização (Self Client Grant Code)."
    };
  }

  try {
    const params = new URLSearchParams({
      code: grantCode.trim(),
      grant_type: "authorization_code",
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret
    });

    const tokenUrl = `${cfg.accountsDomain}/oauth/v2/token`;
    const res = await fetch(tokenUrl, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: params.toString()
    });

    const data = await res.json();
    if (!res.ok || data.error) {
      return {
        ok: false,
        error: `Erro Zoho OAuth (${data.error || res.status}): Verifique se o Grant Code não expirou e se o Data Center (${cfg.dc}) corresponde à sua conta Zoho.`
      };
    }

    if (!db.settings) db.settings = {};
    if (!db.settings.zohoOAuth) db.settings.zohoOAuth = {};
    db.settings.zohoOAuth.clientId = cfg.clientId;
    db.settings.zohoOAuth.clientSecret = cfg.clientSecret;
    db.settings.zohoOAuth.dc = cfg.dc;
    if (data.refresh_token) {
      db.settings.zohoOAuth.refreshToken = data.refresh_token;
    }

    if (data.access_token) {
      zohoTokenCache.accessToken = data.access_token;
      zohoTokenCache.expiresAt = Date.now() + ((Number(data.expires_in) || 3600) - 300) * 1000;
    }

    // Descobre accountId imediatamente
    const accResult = await discoverZohoAccountId(db);
    if (accResult.accountId) {
      db.settings.zohoOAuth.accountId = accResult.accountId;
    }

    if (typeof saveDatabase === "function") saveDatabase();

    return {
      ok: true,
      refreshToken: data.refresh_token || db.settings.zohoOAuth.refreshToken,
      accountId: accResult.accountId || null,
      primaryEmailAddress: accResult.primaryEmailAddress || null,
      message: data.refresh_token
        ? "Refresh Token gerado e salvo automaticamente com sucesso!"
        : "Token de acesso obtido! (Obs: O Zoho só retorna refresh_token na primeira troca do código; se já possuir um, mantenha-o salvo)."
    };
  } catch (err) {
    return {
      ok: false,
      error: `Falha de rede ao contatar Zoho Accounts: ${err.message}`
    };
  }
}

/**
 * Obtém ou renova automaticamente o access_token do Zoho OAuth2 em memória
 */
export async function getZohoAccessToken(db, overrides = {}, forceRefresh = false) {
  const cfg = getZohoOAuthConfig(db, overrides);
  if (!cfg.isConfigured) {
    return { ok: false, error: "Credenciais Zoho OAuth2 não configuradas.", isConfigured: false };
  }

  const now = Date.now();
  if (!forceRefresh && zohoTokenCache.accessToken && zohoTokenCache.expiresAt > now) {
    return { ok: true, accessToken: zohoTokenCache.accessToken, config: cfg };
  }

  try {
    const params = new URLSearchParams({
      refresh_token: cfg.refreshToken,
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
      grant_type: "refresh_token"
    });

    const tokenUrl = `${cfg.accountsDomain}/oauth/v2/token`;
    const res = await fetch(tokenUrl, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: params.toString()
    });

    const data = await res.json();
    if (!res.ok || data.error || !data.access_token) {
      const errMsg = data.error || `HTTP ${res.status}`;
      zohoTokenCache.lastError = errMsg;
      return {
        ok: false,
        error: `Falha ao renovar access_token Zoho (${errMsg}). Verifique Client ID, Secret, Refresh Token e Data Center (${cfg.dc}).`
      };
    }

    const expiresInSec = Number(data.expires_in) || 3600;
    zohoTokenCache.accessToken = data.access_token;
    zohoTokenCache.expiresAt = now + Math.max(60, expiresInSec - 300) * 1000;
    zohoTokenCache.lastError = null;

    return { ok: true, accessToken: data.access_token, config: cfg };
  } catch (err) {
    zohoTokenCache.lastError = err.message;
    return { ok: false, error: `Erro de conexão com Zoho OAuth2: ${err.message}` };
  }
}

/**
 * Descobre e faz cache automático do accountId via GET /api/accounts
 */
export async function discoverZohoAccountId(db, overrides = {}) {
  const tokenRes = await getZohoAccessToken(db, overrides);
  if (!tokenRes.ok) return tokenRes;

  const { accessToken, config } = tokenRes;
  if (config.accountId && zohoTokenCache.accountId === config.accountId && zohoTokenCache.primaryEmailAddress) {
    return {
      ok: true,
      accountId: config.accountId,
      primaryEmailAddress: zohoTokenCache.primaryEmailAddress,
      accountDisplayName: zohoTokenCache.accountDisplayName
    };
  }

  try {
    const res = await fetch(`${config.mailApiBase}/accounts`, {
      method: "GET",
      headers: {
        Authorization: `Zoho-oauthtoken ${accessToken}`,
        Accept: "application/json"
      }
    });

    const data = await res.json();
    if (!res.ok || !Array.isArray(data?.data) || data.data.length === 0) {
      return {
        ok: false,
        error: data?.data?.moreInfo || data?.status?.description || `Não foi possível listar contas na Zoho Mail API (HTTP ${res.status}). Verifique se os escopos ZohoMail.accounts.READ e ZohoMail.messages.ALL estão ativos.`
      };
    }

    const primaryAcc = data.data[0];
    const discoveredId = String(primaryAcc.accountId || "").trim();
    const emailAddr = primaryAcc.primaryEmailAddress || primaryAcc.incomingUserName || "";
    const dispName = primaryAcc.accountDisplayName || primaryAcc.displayName || "CorpFlats";

    zohoTokenCache.accountId = discoveredId;
    zohoTokenCache.primaryEmailAddress = emailAddr;
    zohoTokenCache.accountDisplayName = dispName;

    if (db?.settings?.zohoOAuth && discoveredId) {
      db.settings.zohoOAuth.accountId = discoveredId;
      db.settings.zohoOAuth.primaryEmailAddress = emailAddr;
    }

    return {
      ok: true,
      accountId: discoveredId,
      primaryEmailAddress: emailAddr,
      accountDisplayName: dispName,
      accounts: data.data
    };
  } catch (err) {
    return {
      ok: false,
      error: `Erro ao consultar /api/accounts no Zoho Mail: ${err.message}`
    };
  }
}

/**
 * Helper genérico para chamadas autenticadas à Zoho Mail REST API
 */
export async function callZohoMailApi(db, endpointPath, options = {}) {
  const tokenRes = await getZohoAccessToken(db);
  if (!tokenRes.ok) return tokenRes;

  let accountId = tokenRes.config.accountId || zohoTokenCache.accountId;
  if (!accountId && endpointPath.includes("{accountId}")) {
    const accRes = await discoverZohoAccountId(db);
    if (!accRes.ok) return accRes;
    accountId = accRes.accountId;
  }

  const finalPath = endpointPath.replace("{accountId}", accountId || "");
  const url = `${tokenRes.config.mailApiBase}${finalPath.startsWith("/") ? "" : "/"}${finalPath}`;

  try {
    const headers = {
      Authorization: `Zoho-oauthtoken ${tokenRes.accessToken}`,
      Accept: options.responseType === "buffer" ? "*/*" : "application/json",
      ...(options.body && typeof options.body === "string" ? { "Content-Type": "application/json" } : {}),
      ...(options.headers || {})
    };

    let res = await fetch(url, {
      ...options,
      headers
    });

    // Se retornou 401, força renovação única do token e tenta novamente
    if (res.status === 401) {
      const retryToken = await getZohoAccessToken(db, {}, true);
      if (retryToken.ok) {
        headers.Authorization = `Zoho-oauthtoken ${retryToken.accessToken}`;
        res = await fetch(url, { ...options, headers });
      }
    }

    const contentType = res.headers.get("content-type") || "";
    let payload;
    if (options.responseType === "buffer" && res.ok) {
      const ab = await res.arrayBuffer();
      payload = Buffer.from(ab);
    } else {
      payload = contentType.includes("application/json") ? await res.json() : await res.text();
    }

    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error: payload?.data?.moreInfo || payload?.status?.description || `Erro Zoho API HTTP ${res.status}`,
        raw: payload
      };
    }

    zohoTokenCache.lastSyncAt = new Date().toISOString();
    return {
      ok: true,
      status: res.status,
      data: payload?.data !== undefined ? payload.data : payload,
      raw: payload
    };
  } catch (err) {
    return {
      ok: false,
      error: `Erro na requisição Zoho Mail API (${endpointPath}): ${err.message}`
    };
  }
}

/**
 * Sanitizador seguro de HTML de e-mail para proteger contra XSS mantendo layouts ricos
 */
export function sanitizeEmailHtml(rawHtml = "") {
  if (!rawHtml || typeof rawHtml !== "string") return "";
  return rawHtml
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, "")
    .replace(/<iframe\b[^<]*(?:(?!<\/iframe>)<[^<]*)*<\/iframe>/gi, "")
    .replace(/<object\b[^<]*(?:(?!<\/object>)<[^<]*)*<\/object>/gi, "")
    .replace(/<embed\b[^>]*>/gi, "")
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/javascript\s*:/gi, "blocked:");
}

/**
 * Extrai texto limpo para snippet a partir de HTML
 */
export function extractTextSnippet(htmlOrText = "", maxLen = 140) {
  if (!htmlOrText) return "";
  const noStyle = String(htmlOrText)
    .replace(/<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi, " ")
    .replace(/<head\b[^<]*(?:(?!<\/head>)<[^<]*)*<\/head>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/\s+/g, " ")
    .trim();
  return noStyle.length > maxLen ? noStyle.slice(0, maxLen).trim() + "…" : noStyle;
}

/**
 * Normaliza assunto para agrupamento inteligente de Threads (remove Re:, Fwd:, Enc:, etc.)
 */
export function normalizeThreadSubject(subject = "") {
  return String(subject || "")
    .replace(/^(\s*(re|fw|fwd|enc|resp)\s*:\s*)+/gi, "")
    .trim()
    .toLowerCase();
}

/**
 * Cruza automaticamente um e-mail com o banco de reservas e hóspedes do CorpFlats
 */
export function matchEmailWithReservation(db, item) {
  if (!db || !item) return null;
  const reservations = db.reservations || [];
  if (reservations.length === 0) return null;

  const explicitId = item.reservation_id || item.reservationId || item.reservationCode || item.metadata?.reservationCode;
  let matched = null;

  if (explicitId && explicitId !== "0" && explicitId !== "MANUAL" && explicitId !== "TEST") {
    const cleanExp = String(explicitId).trim().toUpperCase();
    matched = reservations.find(
      r => String(r.id).toUpperCase() === cleanExp || (r.code && String(r.code).toUpperCase() === cleanExp)
    );
  }

  // 2. Busca por código #RES-... ou #CORP-... no assunto, snippet ou corpo
  if (!matched) {
    const textToScan = `${item.subject || ""} ${item.snippet || ""} ${item.bodyText || ""}`;
    const codeMatch = textToScan.match(/\b(RES-[A-Z0-9-]+|CORP-[A-Z0-9-]+)\b/i);
    if (codeMatch) {
      const targetCode = codeMatch[1].toUpperCase();
      matched = reservations.find(r => r.code && String(r.code).toUpperCase() === targetCode);
    }
  }

  // 3. Busca por endereço de e-mail do remetente, destinatário ou e-mail citado em erro de entrega (Bounce)
  if (!matched) {
    const extractedFromBody = [];
    const scanText = `${item.snippet || ""} ${item.bodyText || ""}`;
    const emailRegex = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
    let emMatch;
    while ((emMatch = emailRegex.exec(scanText)) !== null) {
      extractedFromBody.push(emMatch[0]);
    }

    const candidateEmails = [item.fromEmail, item.recipient, ...extractedFromBody]
      .filter(Boolean)
      .flatMap(e => String(e).split(/[,;]/))
      .map(e => e.replace(/.*<([^>]+)>.*/, "$1").trim().toLowerCase())
      .filter(
        e =>
          e &&
          e.includes("@") &&
          !e.includes("corpflats") &&
          !e.includes("promenade") &&
          !e.includes("pfbestacionamentos") &&
          !e.includes("zoho") &&
          !e.includes("b2breservas")
      );

    if (candidateEmails.length > 0) {
      matched = reservations.find(r => {
        const rEmail = (r.guestEmail || "").trim().toLowerCase();
        if (rEmail && candidateEmails.includes(rEmail)) return true;
        if (Array.isArray(r.guests)) {
          return r.guests.some(g => g.email && candidateEmails.includes(String(g.email).trim().toLowerCase()));
        }
        return false;
      });
    }
  }

  // 4. Busca por "Flat XXX" no assunto
  if (!matched && item.subject) {
    const flatMatch = String(item.subject).match(/\bFlat\s+(\d+[A-Z]?)\b/i);
    if (flatMatch) {
      const flatNum = flatMatch[1];
      const candidates = reservations.filter(r => String(r.flatNumber) === flatNum && r.status !== "cancelada");
      if (candidates.length === 1) {
        matched = candidates[0];
      } else if (candidates.length > 1) {
        matched =
          candidates.find(
            r => r.guestName && item.subject.toLowerCase().includes(r.guestName.toLowerCase().split(" ")[0])
          ) || candidates[0];
      }
    }
  }

  // 5. Padrão B2B Reservas: Nº B2B (ex: 25055349, 25057926), RLOC (ex: ZYIK2X) ou "(SOBRENOME/NOME)"
  if (!matched && (item.subject || item.snippet || item.bodyText)) {
    const scanB2b = `${item.subject || ""} ${item.snippet || ""} ${item.bodyText || ""}`;
    const b2bNumMatch = scanB2b.match(/(?:Confirma[cç][aã]o\s+d[ae]\s+Reserva\s*[-:]?\s*|Reserva\s+B2B\s*#?\s*)(\d{7,10})\b/i);
    if (b2bNumMatch) {
      const targetNum = b2bNumMatch[1].trim();
      matched = reservations.find(
        r =>
          r &&
          r.status !== "cancelada" &&
          (String(r.b2bReservationNumber || "") === targetNum ||
            String(r.externalReservationNumber || "") === targetNum ||
            String(r.b2bLocatorRloc || "") === targetNum)
      );
    }

    if (!matched && item.subject) {
      const b2bMatch = String(item.subject).match(/\(([^/)]+)\/([^)]+)\)(?:.*Check-in:\s*(\d{2})\/(\d{2})\/(\d{4}))?/i);
      if (b2bMatch) {
        const lastToken = b2bMatch[1].trim().toLowerCase();
        const firstToken = b2bMatch[2].trim().toLowerCase().split(/\s+/)[0];
        const checkinIso =
          b2bMatch[3] && b2bMatch[4] && b2bMatch[5] ? `${b2bMatch[5]}-${b2bMatch[4]}-${b2bMatch[3]}` : null;

        matched = reservations.find(r => {
          if (!r || r.status === "cancelada") return false;
          const gName = String(r.guestName || "").toLowerCase();
          const nameMatches = gName.includes(firstToken) && gName.includes(lastToken);
          if (!nameMatches) return false;
          if (checkinIso && r.checkinDate && r.checkinDate !== checkinIso) return false;
          return true;
        });
      }
    }
  }

  if (!matched) return null;

  const flat = (db.flats || []).find(f => f.id === matched.flatId || String(f.number) === String(matched.flatNumber));
  const attSummary = getCachedReservationAttSummary(matched, db);

  return {
    id: matched.id,
    code: matched.code || `RES-${matched.flatNumber || "00"}-${matched.id}`,
    flatNumber: matched.flatNumber || flat?.number || "N/I",
    buildingName: flat?.buildingName || flat?.building || db.settings?.buildingName || "Edifício Soho Residence Service",
    guestName: matched.guestName || "Hóspede Titular",
    guestEmail: matched.guestEmail || "",
    guestPhone: matched.guestPhone || "",
    guestDocument: matched.guestDocument || "",
    checkinDate: matched.checkinDate || "",
    checkoutDate: matched.checkoutDate || "",
    status: matched.status || "confirmada",
    fnhrCompleted: Boolean(matched.fnhrCompleted || matched.fnrhDocumentUuid || matched.guests?.[0]?.hasCompletedCheckin),
    vehiclePlate: matched.vehicle?.plate || "",
    attachmentsAvailableCount: attSummary.count,
    attachmentsSummary: attSummary.filenames,
    receptionNotified: Boolean(matched.morningEmailSentDate || matched.receptionNotifiedAt)
  };
}

/**
 * Decodifica entidades HTML retornadas pela Zoho Mail API em campos de remetente, destinatário e assunto
 */
export function decodeZohoEntities(str = "") {
  if (!str || typeof str !== "string") return "";
  return str
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&amp;/gi, "&")
    .replace(/&nbsp;/gi, " ")
    .trim();
}

export function cleanAddressField(raw = "") {
  const decoded = decodeZohoEntities(raw);
  return decoded
    .replace(/"([^"]+)"\s*([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/g, "$1 <$2>")
    .replace(/<([^>]+)>/g, "$1")
    .trim();
}

/**
 * Descobre e classifica todas as pastas da conta Zoho Mail (incluindo Inbox principal, Notification e Newsletter)
 */
export async function resolveZohoFolders(db, forceRefresh = false) {
  const now = Date.now();
  if (!forceRefresh && zohoTokenCache.folderMapCache && zohoTokenCache.folderMapExpiresAt > now) {
    return zohoTokenCache.folderMapCache;
  }

  const zohoFolderMap = {
    inbox: null,
    inboxFolderIds: [],
    newsletters: null,
    sent: null,
    drafts: null,
    trash: null,
    spam: null,
    outbox: null,
    archive: null,
    folderCategoryById: {},
    folderNameById: {}
  };

  const foldersRes = await callZohoMailApi(db, "/accounts/{accountId}/folders");
  if (foldersRes.ok && Array.isArray(foldersRes.data)) {
    for (const zf of foldersRes.data) {
      const fId = String(zf.folderId || "").trim();
      if (!fId) continue;
      const fType = String(zf.folderType || "").trim().toLowerCase();
      const fName = String(zf.folderName || "").trim().toLowerCase();
      const fPath = String(zf.path || "").trim().toLowerCase();

      zohoFolderMap.folderNameById[fId] = zf.folderName || "";

      if (fType === "sent" || fName === "sent" || fName === "enviados" || fPath === "/sent") {
        zohoFolderMap.sent = fId;
        zohoFolderMap.folderCategoryById[fId] = "sent";
      } else if (fType.includes("draft") || fName.includes("draft") || fName.includes("rascunho")) {
        zohoFolderMap.drafts = fId;
        zohoFolderMap.folderCategoryById[fId] = "drafts";
      } else if (fType.includes("trash") || fName.includes("trash") || fName.includes("lixeira")) {
        zohoFolderMap.trash = fId;
        zohoFolderMap.folderCategoryById[fId] = "trash";
      } else if (fType.includes("spam") || fType.includes("junk") || fName.includes("spam") || fName.includes("lixo")) {
        zohoFolderMap.spam = fId;
        zohoFolderMap.folderCategoryById[fId] = "spam";
      } else if (fType.includes("outbox") || fName.includes("outbox") || fName.includes("saída") || fName.includes("saida")) {
        zohoFolderMap.outbox = fId;
        zohoFolderMap.folderCategoryById[fId] = "outbox";
      } else if (fType.includes("archive") || fName.includes("archive") || fName.includes("arquivo")) {
        zohoFolderMap.archive = fId;
        zohoFolderMap.folderCategoryById[fId] = "archive";
      } else if (fType.includes("template") || fType.includes("snooze") || fName.includes("template") || fName.includes("snooze")) {
        zohoFolderMap.folderCategoryById[fId] = "other";
      } else if (fName.includes("newsletter") || fPath.includes("newsletter")) {
        zohoFolderMap.newsletters = fId;
        if (!zohoFolderMap.inboxFolderIds.includes(fId)) {
          zohoFolderMap.inboxFolderIds.push(fId);
        }
        zohoFolderMap.folderCategoryById[fId] = "newsletters";
      } else if (fName === "inbox" || fName === "caixa de entrada" || fPath === "/inbox") {
        // Caixa de Entrada Principal sempre na primeira posição
        zohoFolderMap.inbox = fId;
        zohoFolderMap.inboxFolderIds = [fId, ...zohoFolderMap.inboxFolderIds.filter(x => x !== fId)];
        zohoFolderMap.folderCategoryById[fId] = "inbox";
      } else if (
        fType === "inbox" ||
        fName.includes("inbox") ||
        fName.includes("notification") ||
        fName.includes("notifica")
      ) {
        if (!zohoFolderMap.inboxFolderIds.includes(fId)) {
          zohoFolderMap.inboxFolderIds.push(fId);
        }
        if (!zohoFolderMap.inbox) {
          zohoFolderMap.inbox = fId;
        }
        zohoFolderMap.folderCategoryById[fId] = "inbox";
      } else {
        if (!zohoFolderMap.inboxFolderIds.includes(fId)) {
          zohoFolderMap.inboxFolderIds.push(fId);
        }
        zohoFolderMap.folderCategoryById[fId] = "inbox";
      }
    }

    zohoTokenCache.folderMapCache = zohoFolderMap;
    zohoTokenCache.folderMapExpiresAt = now + 5 * 60 * 1000;
  }

  return zohoFolderMap;
}

/**
 * Classifica com precisão a pasta e direção de uma mensagem Zoho com base no folderId real e nos endereços
 */
function classifyZohoMessageFolder(zm, zohoFolderMap, fallbackFolder = "inbox") {
  const zfId = String(zm.folderId || zm.zohoFolderId || "").trim();
  const fromLower = String(zm.fromAddress || zm.fromEmail || zm.sender || "").toLowerCase();
  const toLower = String(zm.toAddress || zm.recipient || "").toLowerCase();
  const subjLower = String(zm.subject || "").toLowerCase();

  const isOperationalSender =
    fromLower.includes("b2breservas") ||
    fromLower.includes("promenade.com.br") ||
    fromLower.includes("pfbestacionamentos") ||
    fromLower.includes("booking.com") ||
    fromLower.includes("airbnb") ||
    fromLower.includes("expedia") ||
    fromLower.includes("mailer-daemon") ||
    subjLower.includes("confirmacao de reserva") ||
    subjLower.includes("confirmação de reserva") ||
    subjLower.includes("confirmacao da reserva");

  if (zfId && zohoFolderMap?.folderCategoryById?.[zfId]) {
    const cat = zohoFolderMap.folderCategoryById[zfId];
    if (cat === "newsletters") {
      return isOperationalSender ? "inbox" : "newsletters";
    }
    if (cat && cat !== "other") return cat;
  }
  if (zfId === "7807358000000009011") {
    return isOperationalSender ? "inbox" : "newsletters";
  }
  if (zfId && zohoFolderMap?.sent && zfId === String(zohoFolderMap.sent)) return "sent";
  if (zfId && zohoFolderMap?.drafts && zfId === String(zohoFolderMap.drafts)) return "drafts";
  if (zfId && zohoFolderMap?.trash && zfId === String(zohoFolderMap.trash)) return "trash";
  if (zfId && zohoFolderMap?.spam && zfId === String(zohoFolderMap.spam)) return "spam";
  if (zfId && zohoFolderMap?.archive && zfId === String(zohoFolderMap.archive)) return "archive";

  const isFromOwnDomain = fromLower.includes("@corpflats.com.br");
  const isToOwnDomain = toLower.includes("@corpflats.com.br");

  if (isFromOwnDomain && !isToOwnDomain && fallbackFolder !== "drafts" && fallbackFolder !== "trash") {
    return "sent";
  }

  // Heurística para remetentes conhecidos de marketing/newsletter
  if (
    !isOperationalSender &&
    (fromLower.includes("v4company.com") ||
      fromLower.includes("gruposenses.com.br") ||
      fromLower.includes("agendor.com.br") ||
      fromLower.includes("relacionamento.stone.com.br"))
  ) {
    return "newsletters";
  }

  if (["sent", "drafts", "trash", "spam", "archive", "outbox", "newsletters"].includes(fallbackFolder) && !zfId) {
    return fallbackFolder;
  }
  return "inbox";
}

/**
 * Infere etiquetas automáticas inteligentes EXCLUSIVAMENTE para mensagens recebidas (inbound)
 */
function inferZohoSmartLabels(item, existingLabels = [], matchedReservation = null) {
  if (item.direction !== "inbound" || item.folder === "sent" || item.folder === "queue" || item.folder === "drafts") {
    return [];
  }

  const validSystemIds = new Set(DEFAULT_SYSTEM_LABELS.map(l => l.id));
  // Preserva etiquetas customizadas aplicadas manualmente pelo usuário, mas recalcula as de sistema com precisão
  const set = new Set(
    (Array.isArray(existingLabels) ? existingLabels : []).filter(
      id => id && !validSystemIds.has(id) && id !== "lbl_vip"
    )
  );

  const fromLower = String(item.fromEmail || item.fromName || "").toLowerCase();
  const subjLower = String(item.subject || "").toLowerCase();
  const hay = `${fromLower} ${item.recipient || ""} ${subjLower}`.toLowerCase();

  // 1. Códigos de Acesso / 2FA / Verificação (separados para não poluir a etiqueta Reserva!)
  const isAccessCode =
    subjLower.includes("código de acesso") ||
    subjLower.includes("codigo de acesso") ||
    subjLower.includes("código de autenticação") ||
    subjLower.includes("codigo de autenticacao") ||
    subjLower.includes("autenticação b2b") ||
    subjLower.includes("autenticacao b2b") ||
    subjLower.includes("código de verificação") ||
    subjLower.includes("codigo de verificacao") ||
    subjLower.includes("verification code") ||
    subjLower.includes("código de segurança") ||
    subjLower.includes("token de acesso");

  if (isAccessCode) {
    set.add("lbl_codigos");
  }

  // 2. Portaria Soho
  if (fromLower.includes("promenade.com.br") || subjLower.includes("portaria")) {
    set.add("lbl_portaria");
  }

  // 3. Garagem PFB
  if (fromLower.includes("pfbestacionamentos") || subjLower.includes("garagem")) {
    set.add("lbl_garagem");
  }

  // 4. Alerta / Erro de Entrega (Bounce mailer-daemon ou urgente)
  if (
    fromLower.includes("mailer-daemon") ||
    fromLower.includes("postmaster") ||
    subjLower.includes("undelivered") ||
    subjLower.includes("failure notice") ||
    subjLower.includes("falha na entrega") ||
    subjLower.includes("urgente")
  ) {
    set.add("lbl_urgente");
  }

  // 5. Reservas & OTAs (apenas confirmações, alterações ou assuntos reais de reserva — nunca códigos de login)
  if (
    !isAccessCode &&
    (fromLower.includes("b2breservas") ||
      fromLower.includes("booking.com") ||
      fromLower.includes("airbnb") ||
      fromLower.includes("expedia") ||
      fromLower.includes("omnibees") ||
      fromLower.includes("decolar") ||
      subjLower.includes("confirmacao de reserva") ||
      subjLower.includes("confirmação de reserva") ||
      subjLower.includes("confirmacao da reserva") ||
      subjLower.includes("confirmação da reserva") ||
      subjLower.includes("nova reserva") ||
      subjLower.includes("cancelamento de reserva") ||
      subjLower.includes("reserva res-"))
  ) {
    set.add("lbl_reserva");
  }

  // 6. Financeiro (boletos, notas fiscais, comprovantes, faturas, bancos)
  if (
    hay.includes("nota fiscal") ||
    hay.includes("nfs-e") ||
    hay.includes("nf-e") ||
    hay.includes("boleto") ||
    hay.includes("fatura") ||
    hay.includes("comprovante") ||
    hay.includes("financeiro") ||
    (fromLower.includes("stone.com.br") && !fromLower.includes("relacionamento.stone.com.br"))
  ) {
    set.add("lbl_financeiro");
  }

  // 7. Hóspedes (e-mails diretos enviados por hóspedes ou vinculados a reserva de hóspede)
  const isSystemOrPartner =
    fromLower.includes("b2breservas") ||
    fromLower.includes("promenade.com.br") ||
    fromLower.includes("pfbestacionamentos") ||
    fromLower.includes("mailer-daemon") ||
    fromLower.includes("zohocorp.com") ||
    fromLower.includes("zoho.com") ||
    fromLower.includes("v4company.com") ||
    fromLower.includes("gruposenses.com.br") ||
    fromLower.includes("agendor.com.br") ||
    fromLower.includes("stone.com.br");

  const isPersonalGuestDomain =
    fromLower.includes("@gmail.com") ||
    fromLower.includes("@hotmail.com") ||
    fromLower.includes("@icloud.com") ||
    fromLower.includes("@outlook.com") ||
    fromLower.includes("@yahoo.com") ||
    fromLower.includes("@live.com") ||
    fromLower.includes("@uol.com.br") ||
    fromLower.includes("@terra.com.br");

  if (!isSystemOrPartner && !isAccessCode && (matchedReservation || isPersonalGuestDomain)) {
    set.add("lbl_hospede");
  }

  return Array.from(set);
}

/**
 * Extrai o timestamp UTC real de uma mensagem da Zoho Mail API.
 * O campo sentDateInGMT da Zoho (.com / California PDT) retorna deslocado +7h no futuro,
 * enquanto receivedTime e os 13 primeiros dígitos do messageId representam o epoch UTC real em ms.
 */
export function resolveZohoTrueIsoDate(zm = {}) {
  const receivedMs = Number(zm.receivedTime || zm.receivedTimeMs || 0);
  if (receivedMs > 1500000000000 && receivedMs < 2500000000000) {
    return new Date(receivedMs).toISOString();
  }

  const rawMsgId = String(zm.zohoMessageId || zm.messageId || zm.id || "").replace(/^zoho_/, "").trim();
  if (/^\d{13,}/.test(rawMsgId)) {
    const idEpochMs = Number(rawMsgId.slice(0, 13));
    if (idEpochMs > 1500000000000 && idEpochMs < 2500000000000) {
      return new Date(idEpochMs).toISOString();
    }
  }

  const sentGmtMs = Number(zm.sentDateInGMT || 0);
  if (sentGmtMs > 1500000000000) {
    const correctedMs = sentGmtMs > Date.now() + 15 * 60 * 1000 ? sentGmtMs - 7 * 3600 * 1000 : sentGmtMs;
    return new Date(correctedMs).toISOString();
  }

  return zm.created_at || new Date().toISOString();
}

/**
 * Sincroniza mensagens da Zoho Mail API para o cache local quando OAuth2 está ativo
 */
export async function syncZohoMessagesToCache(db, { folder = "inbox", search = "", limit = 50, incremental = false, saveDatabase = null } = {}) {
  ensureWebmailCollections(db);
  const oauthCfg = getZohoOAuthConfig(db);
  if (!oauthCfg.isConfigured) {
    return { ok: false, synced: 0, mode: "local_smtp" };
  }

  try {
    const zohoFolderMap = await resolveZohoFolders(db);
    let rawZohoMessages = [];
    const lastFolderSyncMs = zohoTokenCache.lastFolderSyncAt?.[folder] || 0;
    const canUseIncrementalWindow =
      !search &&
      (incremental || (db.zohoMessagesCache.length > 0 && Date.now() - lastFolderSyncMs < 15 * 60 * 1000));
    const effectiveLimit = canUseIncrementalWindow ? Math.min(Number(limit) || 50, 25) : (Number(limit) || 50);

    if (search) {
      const endpoint = `/accounts/{accountId}/messages/search?searchKey=entire:${encodeURIComponent(search)}&limit=${limit}`;
      const msgRes = await callZohoMailApi(db, endpoint);
      if (msgRes.ok && Array.isArray(msgRes.data)) {
        rawZohoMessages.push(...msgRes.data);
      }
    } else if (folder === "inbox" || folder === "newsletters" || folder === "starred" || folder === "archive") {
      // Para sincronização da Caixa de Entrada principal, exclui pastas de newsletter/marketing/spam/lixeira e limita a 3 pastas
      // para evitar estouro/evicção do cache local zohoMessagesCache (que disparava reprocessamento infinito).
      const rawInboxIds = zohoFolderMap.inboxFolderIds.length > 0
        ? zohoFolderMap.inboxFolderIds
        : (zohoFolderMap.inbox ? [zohoFolderMap.inbox] : [null]);
      const filteredInboxIds =
        folder === "inbox"
          ? rawInboxIds
              .filter(fId => {
                const fName = String(zohoFolderMap.folderNameById?.[String(fId || "")] || "").toLowerCase();
                return !/newsletter|marketing|spam|trash|lixeira|junk|promo/i.test(fName);
              })
              .slice(0, 3)
          : rawInboxIds.slice(0, 6);
      const targetFolders = filteredInboxIds.length > 0
        ? filteredInboxIds
        : (zohoFolderMap.inbox ? [zohoFolderMap.inbox] : [null]);

      const requests = targetFolders.map(fId => {
        const qp = new URLSearchParams({ limit: String(effectiveLimit), includeto: "true" });
        if (fId) qp.set("folderId", String(fId));
        return callZohoMailApi(db, `/accounts/{accountId}/messages/view?${qp.toString()}`);
      });

      const results = await Promise.allSettled(requests);
      for (const r of results) {
        if (r.status === "fulfilled" && r.value?.ok && Array.isArray(r.value.data)) {
          rawZohoMessages.push(...r.value.data);
        }
      }
    } else {
      const qp = new URLSearchParams({ limit: String(effectiveLimit), includeto: "true" });
      if (zohoFolderMap[folder]) {
        qp.set("folderId", String(zohoFolderMap[folder]));
      }
      const msgRes = await callZohoMailApi(db, `/accounts/{accountId}/messages/view?${qp.toString()}`);
      if (msgRes.ok && Array.isArray(msgRes.data)) {
        rawZohoMessages.push(...msgRes.data);
      }
    }

    let addedOrUpdated = 0;
    let b2bCancelProcessedMutated = false;
    let b2bLedgerMutated = false;
    const nowSyncMs = Date.now();
    const MAX_AUTONOMOUS_CANCEL_AGE_MS = 24 * 60 * 60 * 1000; // 24 horas (evita disparar alertas retroativos de e-mails antigos)
    const MAX_BACKGROUND_B2B_AI_AGE_MS = 7 * 24 * 60 * 60 * 1000; // 7 dias (e-mails históricos antigos não acionam Gemini em background)

    // Ordena cronologicamente (mais antigos primeiro) para que confirmações cheguem ao banco antes de seus cancelamentos
    // quando ambos forem recebidos na mesma janela de sincronização, mantendo os mais novos no topo via unshift ao final.
    rawZohoMessages.sort((a, b) => (Number(a?.receivedTime) || 0) - (Number(b?.receivedTime) || 0));

    for (const zm of rawZohoMessages) {
      if (!zm || !zm.messageId) continue;
      const zId = `zoho_${zm.messageId}`;
      const existingIdx = db.zohoMessagesCache.findIndex(m => m.id === zId);
      const existingMsg = existingIdx >= 0 ? db.zohoMessagesCache[existingIdx] : null;
      const isoDate = resolveZohoTrueIsoDate(zm);

      const resolvedFolder = classifyZohoMessageFolder(zm, zohoFolderMap, folder);
      const resolvedDirection = resolvedFolder === "sent" ? "outbound" : (resolvedFolder === "drafts" ? "draft" : "inbound");
      const cleanFromName = decodeZohoEntities(zm.sender || zm.fromAddress || "Remetente");
      const cleanFromEmail = cleanAddressField(zm.fromAddress || zm.sender || "");
      const cleanRecipient = cleanAddressField(zm.toAddress || "");
      const cleanCc = cleanAddressField(zm.ccAddress || "");
      const cleanReplyTo = cleanAddressField(zm.replyTo || zm.replyToAddress || "");
      const cleanSubject = decodeZohoEntities(zm.subject || "(Sem assunto)");
      const cleanSnippet = decodeZohoEntities(zm.summary || "");

      const mapped = {
        id: zId,
        zohoMessageId: String(zm.messageId),
        zohoFolderId: String(zm.folderId || zohoFolderMap[resolvedFolder] || ""),
        zohoFolderName: zohoFolderMap.folderNameById?.[String(zm.folderId || "")] || "",
        threadId: zm.threadId ? `zthread_${zm.threadId}` : undefined,
        folder: resolvedFolder,
        direction: resolvedDirection,
        fromName: cleanFromName,
        fromEmail: cleanFromEmail,
        recipient: cleanRecipient,
        cc: cleanCc,
        replyTo: cleanReplyTo,
        subject: cleanSubject,
        snippet: cleanSnippet,
        bodyHtml: existingMsg ? existingMsg.bodyHtml : "",
        attachments: existingMsg && Array.isArray(existingMsg.attachments) ? existingMsg.attachments : [],
        isRead: String(zm.status) === "1" || Boolean(zm.isRead),
        isStarred: Boolean(zm.flagid && zm.flagid !== "flag_not_set"),
        hasAttachments: Boolean(
          zm.hasAttachment === "1" ||
            zm.hasAttachment === 1 ||
            zm.hasAttachment === true ||
            String(zm.hasAttachment || "").toLowerCase() === "true"
        ),
        receivedTimeMs: Number(zm.receivedTime || 0) || undefined,
        b2bCancelProcessed: Boolean(existingMsg?.b2bCancelProcessed || existingMsg?.b2bCancelled || existingMsg?.b2bCancelApprovalPending),
        b2bCancelled: Boolean(existingMsg?.b2bCancelled),
        b2bCancelApprovalPending: Boolean(existingMsg?.b2bCancelApprovalPending),
        b2bParseAttempts: Number(existingMsg?.b2bParseAttempts || 0),
        b2bLastParseAt: existingMsg?.b2bLastParseAt || null,
        b2bAiAttempted: Boolean(existingMsg?.b2bAiAttempted),
        created_at: isoDate,
        source: "zoho_api"
      };
      const fromLower = String(mapped.fromEmail || "").toLowerCase();
      const folderNameLower = String(mapped.zohoFolderName || "").toLowerCase();
      const isNonB2bSystemOrMarketing =
        resolvedFolder !== "inbox" ||
        /newsletter|marketing|spam|trash|lixeira|junk|sent|enviado/i.test(folderNameLower) ||
        isNonB2bSystemSender(mapped.fromEmail);

      const hasB2bContextCue =
        fromLower.includes("b2breservas") ||
        /\b(?:b2b\s*reservas|reserva|voucher|hospedagem|check-?in|hotel|tarifa|di[aá]ria|ag[eê]ncia|tour|viagens|travel|turismo|conf_reserva|ordem\s+de\s+hospedagem|faturado|h[oó]spede)\b/i.test(
          `${mapped.fromEmail || ""} ${mapped.subject || ""} ${mapped.snippet || ""}`
        );

      const subjResMatch =
        String(mapped.subject || "").match(/Confirma[cç][aã]o\s+(?:d[ae]\s+)?(?:Reserva\s*)?[\s:\-#]*(\d{7,10})/i) ||
        String(mapped.subject || "").match(/Cancelamento\s+(?:d[aeo]\s+)?(?:Reserva\s*)?[\s:\-#]*(\d{6,12})/i) ||
        String(mapped.subject || "").match(/Reserva(?:\s+B2B)?\s*[\s:\-#]+(\d{7,10})/i) ||
        (hasB2bContextCue ? String(mapped.subject || "").match(/\b(2[4-9]\d{6})\b/) : null);
      const subjResNum = subjResMatch ? String(subjResMatch[1] || "").trim() : "";

      const extractAttList = (attRes) => {
        if (!attRes || !attRes.ok) return [];
        if (Array.isArray(attRes.data?.attachments)) return attRes.data.attachments;
        if (Array.isArray(attRes.data)) return attRes.data;
        if (Array.isArray(attRes.raw?.data?.attachments)) return attRes.raw.data.attachments;
        if (Array.isArray(attRes.raw?.data)) return attRes.raw.data;
        return [];
      };

      const messagePreview = {
        subject: mapped.subject,
        text: mapped.snippet,
        html: mapped.bodyHtml,
        from: mapped.fromEmail
      };
      const previewIntent = detectB2bEmailIntent(messagePreview);
      const cancelSig = buildZohoB2bCancelSignature(mapped.subject, mapped.fromEmail);
      const msgTimeMs = Number(mapped.receivedTimeMs) || new Date(isoDate || 0).getTime() || 0;
      const isStaleHistoricalEmail = msgTimeMs > 0 && (nowSyncMs - msgTimeMs) > MAX_AUTONOMOUS_CANCEL_AGE_MS;

      const isB2bCancellationCandidate =
        mapped.direction === "inbound" &&
        !isNonB2bSystemOrMarketing &&
        (previewIntent.isCancellation || previewIntent.requiresApproval || /cancel/i.test(mapped.subject || ""));

      let alreadyCancelEvaluated =
        mapped.b2bCancelProcessed ||
        hasProcessedZohoB2bCancelKey(db, [zId, cancelSig]);

      // Se um e-mail recente (<24h) foi carimbado antes sem ter cancelado a reserva (ex: número 252xxxxx não extraído na versão anterior),
      // permite reavaliação cirúrgica SOMENTE se ele casar diretamente com uma reserva ainda ativa no banco (sem risco de spam sem correspondência).
      let isActiveMatchRetry = false;
      if (isB2bCancellationCandidate && alreadyCancelEvaluated && !mapped.b2bCancelled && !mapped.b2bCancelApprovalPending && !isStaleHistoricalEmail && previewIntent.isCancellation) {
        const retryMatch = matchReservationForCancellation(db, messagePreview);
        if (
          retryMatch.matched &&
          retryMatch.reservation &&
          retryMatch.reservation.status !== "cancelada" &&
          retryMatch.reservation.status !== "cancelled"
        ) {
          alreadyCancelEvaluated = false;
          isActiveMatchRetry = true;
        }
      }

      if (isB2bCancellationCandidate && alreadyCancelEvaluated && (previewIntent.isCancellation || previewIntent.requiresApproval)) {
        // Garante que e-mail de cancelamento (ou solicitação pendente de aprovação) já processado nunca caia no parser de voucher
        mapped.b2bCancelProcessed = true;
        if (previewIntent.isCancellation) mapped.b2bCancelled = true;
        if (previewIntent.requiresApproval) mapped.b2bCancelApprovalPending = true;
        mapped.b2bParsed = true;
      }

      if (isB2bCancellationCandidate && !alreadyCancelEvaluated) {
        // E-mails históricos (> 24h) são apenas carimbados como já avaliados sem disparar cancelamento retroativo nem spam WhatsApp
        if (isStaleHistoricalEmail) {
          mapped.b2bCancelProcessed = true;
          if (previewIntent.isCancellation) {
            mapped.b2bCancelled = true;
            mapped.b2bParsed = true;
          } else if (previewIntent.requiresApproval) {
            mapped.b2bCancelApprovalPending = true;
            mapped.b2bParsed = true;
          }
          markProcessedZohoB2bCancelKey(db, [zId, cancelSig]);
          b2bCancelProcessedMutated = true;
        } else {
          try {
            let fetchedHtml = mapped.bodyHtml || "";
            if (!fetchedHtml && mapped.zohoMessageId && mapped.zohoFolderId) {
              try {
                const contentRes = await callZohoMailApi(
                  db,
                  `/accounts/{accountId}/folders/${mapped.zohoFolderId}/messages/${mapped.zohoMessageId}/content`
                );
                if (contentRes.ok && contentRes.data?.content) {
                  fetchedHtml = contentRes.data.content;
                  mapped.bodyHtml = fetchedHtml;
                }
              } catch {}
            }

            let attachmentPdfText = "";
            if (mapped.hasAttachments && mapped.zohoMessageId && mapped.zohoFolderId) {
              try {
                const attRes = await callZohoMailApi(
                  db,
                  `/accounts/{accountId}/folders/${mapped.zohoFolderId}/messages/${mapped.zohoMessageId}/attachmentinfo`
                );
                const rawAtts = extractAttList(attRes);
                if (rawAtts.length > 0) {
                  mapped.attachments = rawAtts.map(a => ({
                    id: a.attachmentId || a.id,
                    filename: a.attachmentName || a.filename || "anexo.pdf",
                    size: a.attachmentSize || a.size || 0,
                    contentType: a.contentType || "application/octet-stream",
                    downloadUrl: `/api/webmail/attachments/${mapped.zohoFolderId}/${mapped.zohoMessageId}/${a.attachmentId || a.id}?name=${encodeURIComponent(a.attachmentName || a.filename || "anexo")}`
                  }));
                  for (const att of rawAtts) {
                    const attId = att?.attachmentId || att?.id;
                    const fname = String(att?.attachmentName || att?.filename || "");
                    const mime = String(att?.contentType || "");
                    if (attId && (fname.toLowerCase().endsWith(".pdf") || mime.toLowerCase() === "application/pdf")) {
                      try {
                        const fileRes = await callZohoMailApi(
                          db,
                          `/accounts/{accountId}/folders/${mapped.zohoFolderId}/messages/${mapped.zohoMessageId}/attachments/${attId}`,
                          { responseType: "buffer" }
                        );
                        if (fileRes.ok && Buffer.isBuffer(fileRes.data)) {
                          const pdfText = extractTextFromPdfBuffer(fileRes.data);
                          if (pdfText) attachmentPdfText += `\n${pdfText}`;
                        }
                      } catch {}
                    }
                  }
                }
              } catch {}
            }

            const combinedText = [mapped.snippet || "", attachmentPdfText].filter(Boolean).join("\n");
            const emailCancelData = {
              id: zId,
              zohoMessageId: mapped.zohoMessageId,
              subject: mapped.subject,
              text: combinedText,
              html: fetchedHtml,
              from: mapped.fromEmail
            };

            // Marca imediatamente como processado ANTES do disparo para impedir reprocessamento em loops/syncs concorrentes
            mapped.b2bCancelProcessed = true;
            markProcessedZohoB2bCancelKey(db, [zId, cancelSig]);
            b2bCancelProcessedMutated = true;

            const fullIntent = detectB2bEmailIntent(emailCancelData);
            if (fullIntent.isCancellation || fullIntent.requiresApproval) {
              mapped.b2bParsed = true;
              if (fullIntent.isCancellation) {
                mapped.b2bCancelled = true;
              } else if (fullIntent.requiresApproval) {
                mapped.b2bCancelApprovalPending = true;
              }
              const preMatch = matchReservationForCancellation(db, emailCancelData);
              const isExplicitB2bSender = fromLower.includes("b2breservas");
              // Na sincronização passiva de caixa de entrada, só executa se casar com reserva do PMS ou vier do portal B2B Reservas
              if (preMatch.matched || (!isActiveMatchRetry && (preMatch.candidatesCount > 0 || isExplicitB2bSender))) {
                const cancelRes = await executeAutonomousB2bCancellation(db, emailCancelData, {
                  saveDatabase
                });
                if (cancelRes.cancelled || cancelRes.requiresApproval) {
                  addedOrUpdated++;
                }
              }
            }
          } catch (cancelErr) {
            console.warn("[B2B Sync Cancel] Erro ao processar cancelamento:", cancelErr?.message || cancelErr);
          }
        }
      }

      const isB2bConfirmationEmail =
        mapped.direction === "inbound" &&
        !isNonB2bSystemOrMarketing &&
        !mapped.b2bCancelled &&
        !mapped.b2bCancelApprovalPending &&
        !previewIntent.isCancellation &&
        !previewIntent.requiresApproval &&
        !isB2bCancellationCandidate &&
        (fromLower.includes("b2breservas") ||
          Boolean(subjResNum) ||
          /\b(?:b2b\s*reservas|ordem\s+de\s+hospedagem|conf_reserva\.php)\b/i.test(`${mapped.subject || ""} ${mapped.snippet || ""}`));

      const isKnownCancelledB2b = subjResNum ? isB2bReservationCancelledInDb(db, subjResNum) : false;

      const hasCompleteB2bReservation =
        subjResNum &&
        (db.reservations || []).some(
          r =>
            r &&
            r.status !== "cancelada" &&
            r.status !== "cancelled" &&
            (String(r.b2bReservationNumber || "") === subjResNum ||
              String(r.externalReservationNumber || "") === subjResNum) &&
            Boolean(
              r.guestName &&
              r.checkinDate &&
              r.agencyName &&
              r.agencyCnpj &&
              (r.agencyAgentEmail || r.agencyAgentPhone) &&
              r.companyName &&
              r.companyCnpj &&
              Array.isArray(r.nfDeliveryEmails) &&
              r.nfDeliveryEmails.length > 0 &&
              (String(r.agencyName || "").trim().toUpperCase() !== String(r.companyName || "").trim().toUpperCase() ||
                String(r.agencyTradeName || "").trim().toUpperCase() !== String(r.companyName || "").trim().toUpperCase()) &&
              !String(r.companyName || "").includes("HOTEL CORPFLATS") &&
              Number(r.dailyRate) > 0 &&
              Number(r.dailyRate) < 10000
            )
        );

      const isStaleForBackgroundAi = msgTimeMs > 0 && (nowSyncMs - msgTimeMs) > MAX_BACKGROUND_B2B_AI_AGE_MS;
      if (existingMsg?.b2bParsed && !hasProcessedZohoB2bParsedKey(db, [zId])) {
        markProcessedZohoB2bParsedKey(db, [zId]);
        b2bLedgerMutated = true;
      }
      if (existingMsg?.b2bAiAttempted && !hasProcessedZohoB2bAiKey(db, [zId])) {
        markProcessedZohoB2bAiKey(db, [zId]);
        b2bLedgerMutated = true;
      }
      const alreadyParsedPersistently = Boolean(
        existingMsg?.b2bParsed || hasProcessedZohoB2bParsedKey(db, [zId])
      );
      const alreadyAiAttemptedPersistently = Boolean(
        existingMsg?.b2bAiAttempted || hasProcessedZohoB2bAiKey(db, [zId])
      );
      if (alreadyAiAttemptedPersistently) {
        mapped.b2bAiAttempted = true;
      }

      const prevParseAttempts = Number(existingMsg?.b2bParseAttempts || 0);
      const prevParseAtMs = existingMsg?.b2bLastParseAt ? new Date(existingMsg.b2bLastParseAt).getTime() : 0;
      const withinParseCooldown = prevParseAtMs > 0 && (Date.now() - prevParseAtMs) < 6 * 60 * 60 * 1000;
      const MAX_B2B_PARSE_ATTEMPTS = 5;
      const hasTerminalB2bReservation = Boolean(
        subjResNum &&
        (db.reservations || []).some(
          (r) =>
            r &&
            (String(r.b2bReservationNumber || "") === subjResNum ||
              String(r.externalReservationNumber || "") === subjResNum) &&
            ["cancelada", "cancelled", "no_show", "completed", "checked_out"].includes(
              String(r.status || "").toLowerCase().trim()
            )
        )
      );
      const exhaustedParseRetries = prevParseAttempts >= MAX_B2B_PARSE_ATTEMPTS;
      const blockedByUnparsedCooldown = prevParseAttempts >= 2 && withinParseCooldown;
      if (!alreadyParsedPersistently && (exhaustedParseRetries || hasTerminalB2bReservation)) {
        mapped.b2bParsed = true;
        if (!hasProcessedZohoB2bParsedKey(db, [zId])) {
          markProcessedZohoB2bParsedKey(db, [zId]);
          b2bLedgerMutated = true;
        }
      }
      const canRetryIncompleteB2b = Boolean(
        existingMsg &&
        subjResNum &&
        !isStaleForBackgroundAi &&
        !hasCompleteB2bReservation &&
        !hasTerminalB2bReservation &&
        prevParseAttempts < 2 &&
        !withinParseCooldown
      );

      const needsB2bParse =
        !mapped.b2bCancelled &&
        !mapped.b2bCancelApprovalPending &&
        !isKnownCancelledB2b &&
        !hasTerminalB2bReservation &&
        !exhaustedParseRetries &&
        !blockedByUnparsedCooldown &&
        isB2bConfirmationEmail &&
        (!alreadyParsedPersistently || canRetryIncompleteB2b);

      if (needsB2bParse) {
        mapped.b2bParseAttempts = prevParseAttempts + 1;
        mapped.b2bLastParseAt = new Date().toISOString();
        try {
          let fetchedHtml = mapped.bodyHtml || "";
          let contentFetchFailed = false;
          if (!fetchedHtml && mapped.zohoMessageId && mapped.zohoFolderId) {
            try {
              const contentRes = await callZohoMailApi(
                db,
                `/accounts/{accountId}/folders/${mapped.zohoFolderId}/messages/${mapped.zohoMessageId}/content`
              );
              if (contentRes.ok && contentRes.data?.content) {
                fetchedHtml = contentRes.data.content;
                mapped.bodyHtml = fetchedHtml;
              } else {
                contentFetchFailed = true;
              }
            } catch {
              contentFetchFailed = true;
            }
          }

          let attachmentPdfText = "";
          const attachmentPdfBuffers = [];
          let attFetchFailed = false;
          if (mapped.hasAttachments && mapped.zohoMessageId && mapped.zohoFolderId) {
            try {
              const attRes = await callZohoMailApi(
                db,
                `/accounts/{accountId}/folders/${mapped.zohoFolderId}/messages/${mapped.zohoMessageId}/attachmentinfo`
              );
              const rawAtts = extractAttList(attRes);
              if (!attRes.ok) attFetchFailed = true;
              if (rawAtts.length > 0) {
                mapped.attachments = rawAtts.map(a => ({
                  id: a.attachmentId || a.id,
                  filename: a.attachmentName || a.filename || "anexo.pdf",
                  size: a.attachmentSize || a.size || 0,
                  contentType: a.contentType || "application/octet-stream",
                  downloadUrl: `/api/webmail/attachments/${mapped.zohoFolderId}/${mapped.zohoMessageId}/${a.attachmentId || a.id}?name=${encodeURIComponent(a.attachmentName || a.filename || "anexo")}`
                }));
                for (const att of rawAtts) {
                  const attId = att?.attachmentId || att?.id;
                  const fname = String(att?.attachmentName || att?.filename || "");
                  const mime = String(att?.contentType || "").toLowerCase();
                  const isLikelyPdfAtt =
                    fname.toLowerCase().endsWith(".pdf") ||
                    mime.includes("pdf") ||
                    (mime === "application/octet-stream" && /(?:voucher|reserva|confirm|b2b|\d{7,10})/i.test(fname));
                  if (attId && isLikelyPdfAtt) {
                    try {
                      const fileRes = await callZohoMailApi(
                        db,
                        `/accounts/{accountId}/folders/${mapped.zohoFolderId}/messages/${mapped.zohoMessageId}/attachments/${attId}`,
                        { responseType: "buffer" }
                      );
                      if (fileRes.ok && Buffer.isBuffer(fileRes.data) && fileRes.data.length > 0) {
                        const isPdfMagic = fileRes.data.subarray(0, 8).toString("latin1").includes("%PDF-");
                        if (isPdfMagic || fname.toLowerCase().endsWith(".pdf") || mime.includes("pdf")) {
                          attachmentPdfBuffers.push(fileRes.data);
                          const pdfText = extractTextFromPdfBuffer(fileRes.data);
                          if (pdfText) attachmentPdfText += `\n${pdfText}`;
                        }
                      } else {
                        attFetchFailed = true;
                      }
                    } catch {
                      attFetchFailed = true;
                    }
                  }
                }
              }
            } catch {
              attFetchFailed = true;
            }
          }

          const combinedRawText = [mapped.snippet || "", attachmentPdfText].filter(Boolean).join("\n");
          const postFetchIntent = detectB2bEmailIntent({
            subject: mapped.subject,
            text: combinedRawText,
            html: fetchedHtml,
            from: mapped.fromEmail
          });

          // Proteção contra cancelamentos (ou solicitações pendentes de aprovação) em respostas/encaminhamentos ("Re: Confirmação de Reserva") cujo comando só aparece no corpo/PDF
          if (postFetchIntent.isCancellation || postFetchIntent.requiresApproval) {
            mapped.b2bCancelProcessed = true;
            if (postFetchIntent.isCancellation) {
              mapped.b2bCancelled = true;
            } else if (postFetchIntent.requiresApproval) {
              mapped.b2bCancelApprovalPending = true;
            }
            mapped.b2bParsed = true;
            mapped.b2bAiAttempted = true;
            markProcessedZohoB2bCancelKey(db, [zId, cancelSig]);
            markProcessedZohoB2bParsedKey(db, [zId]);
            markProcessedZohoB2bAiKey(db, [zId]);
            b2bCancelProcessedMutated = true;
            b2bLedgerMutated = true;
            if (!isStaleHistoricalEmail) {
              const cancelRes = await executeAutonomousB2bCancellation(
                db,
                {
                  id: zId,
                  zohoMessageId: mapped.zohoMessageId,
                  subject: mapped.subject,
                  text: combinedRawText,
                  html: fetchedHtml,
                  from: mapped.fromEmail
                },
                { saveDatabase }
              );
              if (cancelRes.cancelled || cancelRes.requiresApproval) addedOrUpdated++;
            }
          } else {
            const hasPayloadToParse = Boolean(combinedRawText || fetchedHtml || attachmentPdfBuffers.length > 0);
            const skipAiForThisMsg = Boolean(
              alreadyAiAttemptedPersistently ||
              isStaleForBackgroundAi ||
              hasCompleteB2bReservation ||
              !hasPayloadToParse
            );
            if (!skipAiForThisMsg) {
              mapped.b2bAiAttempted = true;
              if (!hasProcessedZohoB2bAiKey(db, [zId])) {
                markProcessedZohoB2bAiKey(db, [zId]);
                b2bLedgerMutated = true;
              }
            }
            const parsedB2b = await fetchAndParseB2bVoucher({
              rawText: combinedRawText,
              emailBodyText: mapped.snippet || "",
              pdfText: attachmentPdfText,
              htmlText: fetchedHtml || "",
              subject: mapped.subject || "",
              fromEmail: mapped.fromEmail || "",
              cc: mapped.cc || "",
              replyTo: mapped.replyTo || "",
              pdfBuffers: attachmentPdfBuffers,
              skipAi: skipAiForThisMsg,
              db
            });
            if (isStaleForBackgroundAi || !skipAiForThisMsg) {
              mapped.b2bAiAttempted = true;
              if (!hasProcessedZohoB2bAiKey(db, [zId])) {
                markProcessedZohoB2bAiKey(db, [zId]);
                b2bLedgerMutated = true;
              }
            }
            let b2bIngestOk = false;
            if (parsedB2b.b2bReservationNumber && parsedB2b.guestName && parsedB2b.checkinDate) {
              const ingestRes = ingestB2bVoucherIntoDb(db, parsedB2b, {
                saveDatabase,
                autoSendCredentialEmail: false
              });
              if (ingestRes?.ok) {
                b2bIngestOk = true;
                await enrichB2bIngestedEntitiesCnpj(db, { ...ingestRes, saveDatabase });
                addedOrUpdated++;
              }
            }
            const gotCompleteAgency = Boolean(
              parsedB2b.agencyName &&
              parsedB2b.agencyAgentName &&
              (parsedB2b.agencyAgentEmail || parsedB2b.agencyAgentPhone)
            );
            const shouldMarkParsed =
              (!contentFetchFailed && !attFetchFailed) ||
              gotCompleteAgency ||
              (b2bIngestOk && !attFetchFailed) ||
              mapped.b2bParseAttempts >= MAX_B2B_PARSE_ATTEMPTS ||
              (!parsedB2b.b2bReservationNumber && !contentFetchFailed) ||
              isStaleForBackgroundAi;
            if (shouldMarkParsed) {
              mapped.b2bParsed = true;
              if (!hasProcessedZohoB2bParsedKey(db, [zId])) {
                markProcessedZohoB2bParsedKey(db, [zId]);
                b2bLedgerMutated = true;
              }
            }
          }
        } catch (b2bErr) {
          console.warn("[B2B Sync Parse] Aviso ao processar voucher B2B:", b2bErr?.message || b2bErr);
        }
      } else if (alreadyParsedPersistently || isKnownCancelledB2b) {
        mapped.b2bParsed = true;
      }

      const isPotentialInboundBounce =
        !existingMsg?.guestBounceProcessed &&
        mapped.direction === "inbound" &&
        isLikelyInboundBounceEnvelope(mapped);

      if (isPotentialInboundBounce && !mapped.bodyHtml && mapped.zohoMessageId && mapped.zohoFolderId) {
        try {
          const bounceContentRes = await callZohoMailApi(
            db,
            `/accounts/{accountId}/folders/${mapped.zohoFolderId}/messages/${mapped.zohoMessageId}/content`
          );
          if (bounceContentRes.ok && bounceContentRes.data?.content) {
            mapped.bodyHtml = bounceContentRes.data.content;
          }
        } catch {
          // Segue com snippet caso o endpoint de conteúdo oscile
        }
      }

      const matchedRes = matchEmailWithReservation(db, mapped);
      mapped.labels = inferZohoSmartLabels(
        mapped,
        existingMsg ? existingMsg.labels : [],
        matchedRes
      );

      if (mapped.direction === "inbound" && isLikelyInboundBounceEnvelope(mapped)) {
        const msgTimeMs = Number(mapped.receivedTimeMs) || new Date(isoDate || 0).getTime() || 0;
        const isRecentBounceCandidate = !msgTimeMs || (nowSyncMs - msgTimeMs) <= 48 * 3600 * 1000;
        const needsGuestEval = !existingMsg?.guestBounceProcessed;
        const needsReceptionEval = !existingMsg?.receptionBounceProcessed;

        if (isRecentBounceCandidate && (needsGuestEval || needsReceptionEval) && !mapped.bodyHtml && mapped.zohoMessageId && mapped.zohoFolderId) {
          try {
            const dsnContentRes = await callZohoMailApi(
              db,
              `/accounts/{accountId}/folders/${mapped.zohoFolderId}/messages/${mapped.zohoMessageId}/content`
            );
            if (dsnContentRes.ok && dsnContentRes.data?.content) {
              mapped.bodyHtml = dsnContentRes.data.content;
            }
          } catch (_) {}
        }

        if (needsReceptionEval) {
          const recBounceHandled = await processInboundBounceOrDelayForReceptionEmail(db, saveDatabase, mapped);
          if (recBounceHandled?.isBounce) {
            mapped.receptionBounceProcessed = true;
          }
        } else {
          mapped.receptionBounceProcessed = true;
        }

        if (needsGuestEval) {
          const bounceHandled = await processInboundBounceForGuestEmail(db, saveDatabase, mapped, matchedRes);
          if (bounceHandled?.isBounce) {
            mapped.guestBounceProcessed = true;
          }
        } else {
          mapped.guestBounceProcessed = true;
        }
      } else {
        if (existingMsg?.guestBounceProcessed) mapped.guestBounceProcessed = true;
        if (existingMsg?.receptionBounceProcessed) mapped.receptionBounceProcessed = true;
        if (mapped.direction === "inbound") {
          evaluateReceptionEmailFallbackAutoRecovery(db, saveDatabase, {
            inboundFromEmail: mapped.fromEmail || mapped.from || "",
            inboundCreatedAt: mapped.created_at || isoDate || ""
          });
        }
      }

      if (existingIdx >= 0) {
        const changed =
          existingMsg.isRead !== mapped.isRead ||
          existingMsg.isStarred !== mapped.isStarred ||
          existingMsg.folder !== mapped.folder ||
          (!existingMsg.b2bParsed && mapped.b2bParsed) ||
          (!existingMsg.b2bAiAttempted && mapped.b2bAiAttempted) ||
          (!existingMsg.b2bCancelProcessed && mapped.b2bCancelProcessed) ||
          (!existingMsg.guestBounceProcessed && mapped.guestBounceProcessed) ||
          (!existingMsg.receptionBounceProcessed && mapped.receptionBounceProcessed);
        db.zohoMessagesCache[existingIdx] = { ...existingMsg, ...mapped };
        if (changed) addedOrUpdated++;
      } else {
        db.zohoMessagesCache.unshift(mapped);
        addedOrUpdated++;
      }
    }

    reconcileFalsePositiveEmailAlerts(db, saveDatabase);

    if ((b2bCancelProcessedMutated || b2bLedgerMutated) && typeof saveDatabase === "function") {
      saveDatabase(b2bCancelProcessedMutated ? "zoho_b2b_cancel_processed" : "zoho_b2b_ledger_sync");
    }

    zohoTokenCache.lastFolderSyncAt[folder] = Date.now();
    zohoTokenCache.lastSyncAt = new Date().toISOString();
    if (folder === "inbox") {
      evaluateReceptionEmailFallbackAutoRecovery(db, saveDatabase, {
        lastZohoInboxSyncMs: Date.now()
      });
    }
    return { ok: true, synced: addedOrUpdated, mode: "zoho_api" };
  } catch (err) {
    return { ok: false, error: err.message, mode: "hybrid_fallback" };
  }
}

function isLikelyInboundBounceEnvelope(msgItem = {}) {
  const fromLower = String(msgItem.fromEmail || msgItem.from || "").toLowerCase();
  const subjLower = String(msgItem.subject || "").toLowerCase();
  if (/dmarc|tlsrpt|aggregate\s+report|report\s+domain|automatic\s+reply|out\s+of\s+office|respostas?\s+autom[aá]ticas?/i.test(`${fromLower} ${subjLower}`)) {
    return false;
  }
  return (
    fromLower.includes("mailer-daemon") ||
    fromLower.includes("mail delivery") ||
    (fromLower.includes("postmaster") && /undeliver|delivery|failure|failed|returned|falha|entreg/i.test(subjLower)) ||
    subjLower.includes("undelivered") ||
    subjLower.includes("undeliverable") ||
    subjLower.includes("delivery status notification") ||
    subjLower.includes("delivery failure") ||
    subjLower.includes("mail delivery failed") ||
    subjLower.includes("returned mail") ||
    subjLower.includes("falha na entrega") ||
    subjLower.includes("não foi possível entregar") ||
    subjLower.includes("nao foi possivel entregar")
  );
}

/**
 * Detecta mensagens de devolução permanente (hard bounce / mailer-daemon / Undelivered Mail) recentes,
 * exige que o endereço de e-mail do hóspede esteja explicitamente citado no corpo da falha (sem suposição por horário/reserva),
 * marca a comunicação original como "bounced" e avisa o hóspede no WhatsApp para corrigir o e-mail.
 */
export async function processInboundBounceOrDelayForReceptionEmail(db, saveDatabase, msgItem = {}) {
  try {
    if (!db || !msgItem) return { isBounce: false };
    if (!isLikelyInboundBounceEnvelope(msgItem)) {
      return { isBounce: false };
    }

    const msgBrDate = getCommBrasiliaDateStr(msgItem);
    const todayBr = getBrasiliaTodayStr();
    if (!msgBrDate || msgBrDate < "2026-11-13" || msgBrDate < todayBr) {
      return { isBounce: true, ignoredReason: "dsn_before_today" };
    }

    const rawBodyPlain = String(msgItem.bodyHtml || "")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<[^>]+>/g, " ");
    const combinedText = `${msgItem.subject || ""}\n${msgItem.snippet || ""}\n${msgItem.bodyText || ""}\n${rawBodyPlain}`;
    const combinedLower = combinedText.toLowerCase();

    const receptionAddrs = getReceptionEmailAddresses(db);
    let matchedReceptionAddr = "";
    for (const addr of receptionAddrs) {
      if (addr && combinedLower.includes(addr)) {
        matchedReceptionAddr = addr;
        break;
      }
    }
    if (!matchedReceptionAddr && combinedLower.includes("@promenade.com.br")) {
      const m = combinedLower.match(/[a-z0-9._%+-]+@promenade\.com\.br/);
      if (m) matchedReceptionAddr = m[0];
    }

    if (!matchedReceptionAddr) {
      return { isBounce: true, ignoredReason: "not_reception_dsn" };
    }

    const isDelaySignal =
      /delivery\s+status\s+notification\s*\(\s*delay\s*\)/i.test(combinedText) ||
      /action\s*:\s*delayed\b/i.test(combinedText) ||
      /\b(?:45[012]|421|4\.[0-9]\.\d+)\b/.test(combinedText) ||
      /(?:temporary\s+server\s+error|delivery\s+is\s+delayed|will\s+be\s+retried|will\s+continue\s+trying|substrate-int\.office\.com|prod\.outlook\.com)/i.test(combinedText);

    const isPermanentBounceSignal =
      /action\s*:\s*failed\b/i.test(combinedText) ||
      /\b(?:55[0-4]|51[0-3]|5\.[0-9]\.\d+)\b/.test(combinedText) ||
      /(?:undelivered|undeliverable|delivery\s+failed|delivery\s+failure|mail\s+delivery\s+failed|returned\s+mail|recipient\s+address\s+rejected|mailbox\s+unavailable|falha\s+na\s+entrega|n[aã]o\s+foi\s+poss[ií]vel\s+entregar)/i.test(combinedText);

    if (!isDelaySignal && !isPermanentBounceSignal) {
      return { isBounce: true, ignoredReason: "no_delay_or_failure_signal" };
    }

    const diagMatch = combinedText.match(/Diagnostic-Code:\s*([^\r\n]+)/i);
    const reasonText = diagMatch
      ? `${msgItem.subject || "DSN"} — ${diagMatch[1].trim()}`
      : `${msgItem.subject || "Falha/Atraso de entrega"} (${matchedReceptionAddr})`;

    const dsnEventIso = msgItem.created_at || msgItem.date || new Date().toISOString();
    const dsnEventMs = new Date(dsnEventIso).getTime() || Date.now();
    const dsnMsgId = String(msgItem.id || msgItem.zohoMessageId || "").trim();

    const issueRes = recordReceptionEmailDeliveryIssue(db, saveDatabase, {
      source: isPermanentBounceSignal ? "zoho_dsn_bounce" : "zoho_dsn_delay",
      reason: reasonText,
      subject: msgItem.subject || "",
      recipient: matchedReceptionAddr,
      eventAt: dsnEventIso,
      messageId: dsnMsgId
    });

    if (!issueRes?.activated) {
      return {
        isBounce: true,
        isReceptionIssue: true,
        issueType: isPermanentBounceSignal ? "bounced" : "delayed",
        receptionEmail: matchedReceptionAddr,
        autoFallbackActivated: false,
        ignoredReason: issueRes?.ignoredReason || "inactive_or_stale"
      };
    }

    const nowIso = new Date().toISOString();
    if (Array.isArray(db.reservationCommunications)) {
      for (const c of db.reservationCommunications) {
        if (!c || !isEmailAddressedToReception(c, db)) continue;
        const cBrDate = getCommBrasiliaDateStr(c);
        if (!cBrDate || cBrDate < "2026-11-13" || cBrDate !== todayBr) continue;
        const cSentMs = new Date(c.metadata?.sentAt || c.created_at || c.createdAt || 0).getTime() || 0;
        if (cSentMs > 0 && cSentMs > dsnEventMs + 5 * 60 * 1000) continue;
        c.metadata = c.metadata || {};
        if (!c.metadata.deliveryIssue) {
          c.metadata.deliveryIssue = isPermanentBounceSignal ? "bounced" : "delayed";
          c.metadata.deliveryIssueAt = dsnEventIso || nowIso;
          c.metadata.deliveryIssueReason = reasonText.slice(0, 300);
        }
      }
    }

    let sweepResult = null;
    if (ensureReceptionEmailFallbackState(db).enabled !== false) {
      sweepResult = await dispatchRetroactiveTodayReceptionEmailsToWhatsApp(db, saveDatabase, {
        triggerSource: isPermanentBounceSignal ? "zoho_dsn_bounce_auto_sweep" : "zoho_dsn_delay_auto_sweep"
      });
    }

    return {
      isBounce: true,
      isReceptionIssue: true,
      issueType: isPermanentBounceSignal ? "bounced" : "delayed",
      receptionEmail: matchedReceptionAddr,
      autoFallbackActivated: true,
      retroactiveSentCount: sweepResult?.sentCount || 0,
      sweepResult
    };
  } catch (err) {
    console.warn("[Reception Bounce/Delay Handler] Aviso:", err?.message || err);
    return { isBounce: false, error: err?.message };
  }
}

export async function processInboundBounceForGuestEmail(db, saveDatabase, msgItem = {}, matchedResSummary = null) {
  try {
    if (!db || !msgItem) return { isBounce: false };
    if (!isLikelyInboundBounceEnvelope(msgItem)) {
      return { isBounce: false };
    }

    const msgMs = new Date(msgItem.created_at || msgItem.date || Date.now()).getTime();
    const nowMs = Date.now();
    if (!msgMs || Number.isNaN(msgMs) || nowMs - msgMs > 48 * 3600 * 1000) {
      return { isBounce: true, ignoredReason: "bounce_older_than_48h" };
    }

    const rawBodyPlain = String(msgItem.bodyHtml || "")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<[^>]+>/g, " ");
    const combinedText = `${msgItem.subject || ""}\n${msgItem.snippet || ""}\n${msgItem.bodyText || ""}\n${rawBodyPlain}`;

    // Ignora relatórios DMARC/TLS e DSNs meramente informativos ou de atraso temporário (Delay / Greylisting / Relay / Delivered)
    const isNonFailureDsn =
      /delivery\s+status\s+notification\s*\(\s*(?:delay|relay|success)\s*\)/i.test(combinedText) ||
      /action\s*:\s*(?:delayed|relayed|delivered|expanded)\b/i.test(combinedText) ||
      /(?:delivery\s+is\s+delayed|will\s+continue\s+trying|keep\s+trying\s+to\s+deliver|warning:\s+message\s+delayed)/i.test(combinedText);

    const hasPermanentFailureSignal =
      /action\s*:\s*failed\b/i.test(combinedText) ||
      /\b(?:55[0-4]|51[0-3]|5\.[1247]\.\d+)\b/i.test(combinedText) ||
      /(?:undelivered|undeliverable|delivery\s+failed|delivery\s+failure|mail\s+delivery\s+failed|returned\s+mail|permanent\s+error|permanently\s+failed|user\s+unknown|no\s+such\s+user|recipient\s+address\s+rejected|mailbox\s+unavailable|does\s+not\s+exist|domain\s+not\s+found|unrouteable|invalid\s+recipient|falha\s+na\s+entrega|n[aã]o\s+foi\s+poss[ií]vel\s+entregar)/i.test(
        combinedText
      );

    if (isNonFailureDsn && !/action\s*:\s*failed\b/i.test(combinedText)) {
      return { isBounce: true, ignoredReason: "non_permanent_delay_or_relay_dsn" };
    }
    if (!hasPermanentFailureSignal) {
      return { isBounce: true, ignoredReason: "missing_permanent_failure_signal" };
    }

    const ownEmailLower = String(getSmtpConfig(db)?.fromEmail || "contato@corpflats.com.br").trim().toLowerCase();
    const senderLower = String(msgItem.fromEmail || msgItem.from || "").replace(/.*<([^>]+)>.*/, "$1").trim().toLowerCase();
    const extractedEmails = new Set();
    const emailMatches = combinedText.match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,24}/gi) || [];
    for (const rawEm of emailMatches) {
      const em = String(rawEm).trim().toLowerCase().replace(/[.,;:!?)]+$/g, "");
      if (!em || em === ownEmailLower || em === senderLower) continue;
      if (
        em.includes("mailer-daemon") ||
        em.includes("postmaster") ||
        em.includes("noreply") ||
        em.includes("no-reply") ||
        em.includes("corpflats.com.br") ||
        em.includes("zoho.com") ||
        em.includes("zohomail.com")
      ) {
        continue;
      }
      if (isInternalOrThirdPartyOperationalEmail(em, null, db)) continue;
      extractedEmails.add(em);
    }

    // NUNCA adivinha nem assume o e-mail do hóspede da reserva se o endereço não constar explicitamente na mensagem de erro
    if (extractedEmails.size === 0) {
      return { isBounce: true, ignoredReason: "no_explicit_bounced_email_in_message" };
    }

    const reservations = Array.isArray(db.reservations) ? db.reservations : [];
    const comms = Array.isArray(db.reservationCommunications) ? db.reservationCommunications : [];
    let targetRes = null;
    let bouncedEmail = "";
    let matchedGuestIdx = 1;

    const reservationMatchesCandidate = (r, candidateEmail) => {
      if (!r || r.status === "cancelada" || r.status === "cancelled") return false;
      if (String(r.guestEmail || "").trim().toLowerCase() === candidateEmail) return true;
      if (Array.isArray(r.guests) && r.guests.some(g => String(g?.email || "").trim().toLowerCase() === candidateEmail)) return true;
      return false;
    };

    const hasRecentOutboundToEmail = (r, candidateEmail) => {
      if (comms.length === 0) return true;
      const rCodeUpper = String(r.code || "").trim().toUpperCase();
      const rIdStr = r.id != null ? String(r.id) : "";
      return comms.some(c => {
        if (!c || c.direction === "inbound") return false;
        if (String(c.recipient || "").trim().toLowerCase() !== candidateEmail) return false;
        const cResUpper = String(c.reservation_id || "").trim().toUpperCase();
        const sameRes = !cResUpper || cResUpper === "0" || (rCodeUpper && cResUpper === rCodeUpper) || (rIdStr && String(c.reservation_id) === rIdStr);
        if (!sameRes) return false;
        const cMs = new Date(c.created_at || c.createdAt || c.metadata?.sentAt || 0).getTime();
        return !cMs || nowMs - cMs <= 72 * 3600 * 1000;
      });
    };

    for (const candidateEmail of extractedEmails) {
      const matchingResList = reservations.filter(r => reservationMatchesCandidate(r, candidateEmail));
      if (matchingResList.length === 0) continue;

      const preferredFromSummary = matchedResSummary
        ? matchingResList.find(r => r.id === matchedResSummary.id || (r.code && r.code === matchedResSummary.code))
        : null;

      const chosen =
        (preferredFromSummary && hasRecentOutboundToEmail(preferredFromSummary, candidateEmail) ? preferredFromSummary : null) ||
        matchingResList.find(r => hasRecentOutboundToEmail(r, candidateEmail)) ||
        null;

      if (chosen) {
        targetRes = chosen;
        bouncedEmail = candidateEmail;
        if (Array.isArray(chosen.guests)) {
          const idx = chosen.guests.findIndex(g => String(g?.email || "").trim().toLowerCase() === candidateEmail);
          if (idx >= 0) matchedGuestIdx = Number(chosen.guests[idx]?.index) || idx + 1;
        }
        break;
      }
    }

    if (!targetRes || !bouncedEmail || isInternalOrThirdPartyOperationalEmail(bouncedEmail, targetRes, db)) {
      return { isBounce: true, ignoredReason: "no_matching_guest_reservation" };
    }

    const nowIso = new Date().toISOString();
    const resCodeUpper = String(targetRes.code || "").trim().toUpperCase();
    const resIdStr = targetRes.id != null ? String(targetRes.id) : "";

    if (Array.isArray(db.reservationCommunications)) {
      for (const c of db.reservationCommunications) {
        if (!c || c.direction === "inbound") continue;
        const cResUpper = String(c.reservation_id || "").trim().toUpperCase();
        const sameRes = (resCodeUpper && cResUpper === resCodeUpper) || (resIdStr && String(c.reservation_id) === resIdStr);
        if (!sameRes) continue;
        if (String(c.recipient || "").trim().toLowerCase() === bouncedEmail && (c.status === "sent" || c.status === "pending")) {
          c.status = "bounced";
          c.metadata = {
            ...(c.metadata || {}),
            bouncedAt: nowIso,
            bounceSubject: msgItem.subject || "Undelivered Mail"
          };
        }
      }
    }

    const notifyResult = await notifyGuestInvalidEmailViaWhatsApp({
      db,
      saveDatabase,
      reservation: targetRes,
      guestIndex: matchedGuestIdx,
      invalidEmail: bouncedEmail,
      reason: `E-mail devolvido pelo servidor de destino (${msgItem.subject || "Bounce"})`,
      source: "zoho_bounce",
      verifiedBounce: true,
      bounceMessageId: msgItem.id || msgItem.zohoMessageId || null
    });

    return { isBounce: true, notified: notifyResult?.notified || false, bouncedEmail, reservationCode: targetRes.code };
  } catch (err) {
    console.warn("[Zoho Bounce Handler] Aviso ao processar devolução de e-mail:", err?.message || err);
    return { isBounce: false, error: err?.message };
  }
}

/**
 * Constrói a lista unificada de mensagens do Webmail (Zoho Cache + Inbound + Comunicações Enviadas + Fila + Rascunhos)
 */
export function buildUnifiedMessagesList(db) {
  ensureWebmailCollections(db);
  const smtpCfg = getSmtpConfig(db);
  const defaultFromName = smtpCfg.fromName || "CorpFlats";
  const defaultFromEmail = smtpCfg.fromEmail || smtpCfg.user || "reservas@corpflats.com.br";
  const stateMeta = db.emailStateMeta || {};
  const folderMap = zohoTokenCache.folderMapCache;
  const hasRealZohoMessages = Array.isArray(db.zohoMessagesCache) && db.zohoMessagesCache.length > 0;

  const unified = [];
  const seenIds = new Set();

  // Pré-indexa os envios locais do motor CorpFlats para evitar duplicar o mesmo e-mail enviado via SMTP na pasta Enviados
  const engineSentSignatures = (db.reservationCommunications || [])
    .filter(c => c && c.type === "email" && c.direction !== "inbound")
    .map(c => ({
      subj: normalizeThreadSubject(c.subject || ""),
      recip: String(c.recipient || "").toLowerCase(),
      timeMs: new Date(c.created_at || 0).getTime()
    }));

  // 1. Mensagens da Zoho REST API cacheadas (com normalização de timestamp UTC real, pasta e entidades HTML)
  for (const zm of db.zohoMessagesCache || []) {
    if (seenIds.has(zm.id)) continue;
    const meta = stateMeta[zm.id] || {};
    if (meta.deletedForever) continue;

    const naturalFolder = classifyZohoMessageFolder(zm, folderMap, zm.folder || "inbox");
    const naturalDirection = naturalFolder === "sent" ? "outbound" : (naturalFolder === "drafts" ? "draft" : "inbound");
    const correctedIsoDate = resolveZohoTrueIsoDate(zm);

    zm.folder = naturalFolder;
    zm.direction = naturalDirection;
    zm.created_at = correctedIsoDate;
    zm.fromName = decodeZohoEntities(zm.fromName || zm.fromEmail || "Remetente");
    zm.fromEmail = cleanAddressField(zm.fromEmail || "");
    zm.recipient = cleanAddressField(zm.recipient || "");
    zm.cc = cleanAddressField(zm.cc || "");
    zm.subject = decodeZohoEntities(zm.subject || "(Sem assunto)");
    zm.snippet = decodeZohoEntities(zm.snippet || "");

    // Se for uma cópia na pasta Sent do Zoho de um disparo já registrado no motor local CorpFlats nos últimos 5 min, evita duplicar na lista
    if (naturalFolder === "sent") {
      const zSubj = normalizeThreadSubject(zm.subject);
      const zRecip = String(zm.recipient || "").toLowerCase();
      const zTimeMs = new Date(correctedIsoDate).getTime();
      const isDuplicateOfEngine = engineSentSignatures.some(sig =>
        sig.subj === zSubj &&
        (sig.recip.includes(zRecip) || zRecip.includes(sig.recip)) &&
        Math.abs(sig.timeMs - zTimeMs) < 5 * 60 * 1000
      );
      if (isDuplicateOfEngine) continue;
    }

    seenIds.add(zm.id);

    const item = {
      ...zm,
      folder: meta.folder || naturalFolder,
      direction: naturalDirection,
      created_at: correctedIsoDate,
      isRead: meta.isRead !== undefined ? meta.isRead : zm.isRead !== false,
      isStarred: meta.isStarred !== undefined ? meta.isStarred : Boolean(zm.isStarred),
      status: zm.status || (naturalDirection === "outbound" ? "sent" : "received")
    };
    item.matchedReservation = matchEmailWithReservation(db, item);
    item.labels = inferZohoSmartLabels(
      item,
      Array.isArray(meta.labels) ? meta.labels : (Array.isArray(zm.labels) ? zm.labels : []),
      item.matchedReservation
    );
    unified.push(item);
  }

  // 2. Mensagens recebidas locais / Webhooks (db.webmailInboundMessages)
  for (const inb of db.webmailInboundMessages || []) {
    // Oculta as 3 mensagens de demonstração iniciais assim que a conta real da Zoho Mail API estiver populada
    if (hasRealZohoMessages && DEMO_SEED_IDS.has(inb.id)) continue;
    if (seenIds.has(inb.id)) continue;
    seenIds.add(inb.id);
    const meta = stateMeta[inb.id] || {};
    if (meta.deletedForever) continue;

    const item = {
      ...inb,
      folder: meta.folder || inb.folder || "inbox",
      direction: "inbound",
      isRead: meta.isRead !== undefined ? meta.isRead : Boolean(inb.isRead),
      isStarred: meta.isStarred !== undefined ? meta.isStarred : Boolean(inb.isStarred),
      hasAttachments: Boolean((inb.attachments && inb.attachments.length > 0) || inb.hasAttachments),
      status: "received",
      source: inb.source || "local_inbound"
    };
    item.matchedReservation = matchEmailWithReservation(db, item);
    item.labels = inferZohoSmartLabels(
      item,
      Array.isArray(meta.labels) ? meta.labels : (Array.isArray(inb.labels) ? inb.labels : []),
      item.matchedReservation
    );
    unified.push(item);
  }

  // 3. Histórico de Comunicações e Disparos do Sistema (db.reservationCommunications)
  for (const comm of db.reservationCommunications || []) {
    if (!comm || comm.type !== "email") continue;
    const id = comm.id;
    if (seenIds.has(id)) continue;
    seenIds.add(id);
    const meta = stateMeta[id] || {};
    if (meta.deletedForever) continue;

    const isFailedOrPending = comm.status === "failed" || comm.status === "pending";
    const isInboundComm = comm.direction === "inbound";
    const defaultFolder = isFailedOrPending ? "outbox" : (isInboundComm ? "inbox" : "sent");

    const item = {
      id,
      communicationId: id,
      threadId: comm.threadId || undefined,
      folder: meta.folder || defaultFolder,
      direction: comm.direction || "outbound",
      fromName: isInboundComm ? (comm.fromName || comm.recipient) : defaultFromName,
      fromEmail: isInboundComm ? (comm.fromEmail || comm.recipient) : defaultFromEmail,
      recipient: comm.recipient || "",
      cc: comm.cc || comm.metadata?.cc || "",
      bcc: comm.bcc || comm.metadata?.bcc || "",
      subject: comm.subject || "(Sem assunto)",
      snippet: extractTextSnippet(comm.body || comm.subject),
      bodyHtml: comm.body || "",
      bodyText: extractTextSnippet(comm.body || "", 2000),
      isRead: meta.isRead !== undefined ? meta.isRead : true,
      isStarred: meta.isStarred !== undefined ? meta.isStarred : false,
      labels: [],
      status: comm.status || "sent",
      reservation_id: comm.reservation_id,
      metadata: comm.metadata || {},
      hasAttachments: Boolean(comm.metadata?.hasAttachments || (comm.attachments && comm.attachments.length > 0)),
      attachmentsCount: comm.metadata?.attachmentsCount || (comm.attachments ? comm.attachments.length : 0),
      created_at: comm.created_at || new Date().toISOString(),
      source: "corpflats_engine"
    };
    item.matchedReservation = matchEmailWithReservation(db, item);
    if (isInboundComm) {
      item.labels = inferZohoSmartLabels(item, meta.labels || comm.labels || [], item.matchedReservation);
    }
    unified.push(item);
  }

  // 4. Fila de E-mails Agendados (db.emailQueue -> pasta 'queue', sem poluir as etiquetas de Recebidos!)
  for (const q of db.emailQueue || []) {
    if (!q || q.status === "cancelled" || q.status === "sent") continue;
    const qId = q.id;
    if (seenIds.has(qId)) continue;
    seenIds.add(qId);
    const meta = stateMeta[qId] || {};
    if (meta.deletedForever) continue;

    const item = {
      id: qId,
      queueId: q.id,
      folder: meta.folder || "queue",
      direction: "scheduled",
      fromName: defaultFromName,
      fromEmail: defaultFromEmail,
      recipient: q.recipient || "",
      cc: q.cc || "",
      subject: q.subject || "(Agendado)",
      snippet: extractTextSnippet(q.bodyText || q.bodyHtml || q.subject),
      bodyHtml: q.bodyHtml || "",
      bodyText: q.bodyText || "",
      isRead: meta.isRead !== undefined ? meta.isRead : true,
      isStarred: meta.isStarred !== undefined ? meta.isStarred : false,
      labels: [],
      status: "scheduled",
      scheduledFor: q.scheduledFor,
      triggerEvent: q.triggerEvent,
      guestName: q.guestName,
      reservation_id: q.reservationId,
      reservationCode: q.reservationCode,
      hasAttachments: false,
      created_at: q.scheduledFor || q.createdAt || new Date().toISOString(),
      source: "email_queue"
    };
    item.matchedReservation = matchEmailWithReservation(db, item);
    unified.push(item);
  }

  // 5. Rascunhos Salvos (db.emailDrafts -> pasta 'drafts')
  for (const dr of db.emailDrafts || []) {
    if (!dr || !dr.id) continue;
    if (seenIds.has(dr.id)) continue;
    seenIds.add(dr.id);
    const meta = stateMeta[dr.id] || {};
    if (meta.deletedForever) continue;

    const item = {
      id: dr.id,
      draftId: dr.id,
      folder: meta.folder || "drafts",
      direction: "draft",
      fromName: defaultFromName,
      fromEmail: defaultFromEmail,
      recipient: Array.isArray(dr.to) ? dr.to.join(", ") : (dr.recipient || dr.to || ""),
      cc: Array.isArray(dr.cc) ? dr.cc.join(", ") : (dr.cc || ""),
      bcc: Array.isArray(dr.bcc) ? dr.bcc.join(", ") : (dr.bcc || ""),
      subject: dr.subject || "(Rascunho sem assunto)",
      snippet: extractTextSnippet(dr.bodyHtml || dr.bodyText || "Rascunho em edição..."),
      bodyHtml: dr.bodyHtml || "",
      bodyText: dr.bodyText || "",
      isRead: true,
      isStarred: meta.isStarred !== undefined ? meta.isStarred : Boolean(dr.isStarred),
      labels: Array.isArray(meta.labels) ? meta.labels : (Array.isArray(dr.labels) ? dr.labels : []),
      status: "draft",
      reservation_id: dr.reservationId || dr.reservationCode || null,
      reservationCode: dr.reservationCode || null,
      templateKey: dr.templateKey || "custom",
      attachReservationDocs: Boolean(dr.attachReservationDocs),
      attachments: Array.isArray(dr.attachments) ? dr.attachments : [],
      hasAttachments: Boolean((dr.attachments && dr.attachments.length > 0) || dr.attachReservationDocs),
      created_at: dr.updatedAt || dr.createdAt || new Date().toISOString(),
      updatedAt: dr.updatedAt || dr.createdAt || new Date().toISOString(),
      source: "drafts"
    };
    item.matchedReservation = matchEmailWithReservation(db, item);
    unified.push(item);
  }

  // Ordena por data decrescente (exceto fila que mostra próximos primeiro quando filtrada na UI)
  unified.sort((a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime());

  return unified;
}

/**
 * Calcula contadores dinâmicos de pastas e etiquetas
 */
export function getWebmailFoldersAndCounts(db, prebuiltAll = null) {
  ensureWebmailCollections(db);
  const all = Array.isArray(prebuiltAll) ? prebuiltAll : buildUnifiedMessagesList(db);

  const counts = {
    inbox: { total: 0, unread: 0 },
    newsletters: { total: 0, unread: 0 },
    starred: { total: 0, unread: 0 },
    drafts: { total: 0, unread: 0 },
    queue: { total: 0, unread: 0 },
    outbox: { total: 0, unread: 0 },
    sent: { total: 0, unread: 0 },
    archive: { total: 0, unread: 0 },
    spam: { total: 0, unread: 0 },
    trash: { total: 0, unread: 0 }
  };

  const customCounts = {};
  for (const cf of db.emailCustomFolders || []) {
    customCounts[cf.id] = { total: 0, unread: 0 };
  }

  const labelCounts = {};
  for (const lb of db.emailLabels || []) {
    labelCounts[lb.id] = { total: 0, unread: 0 };
  }

  for (const m of all) {
    const fld = m.folder || "inbox";
    if (counts[fld]) {
      counts[fld].total++;
      if (!m.isRead) counts[fld].unread++;
    } else if (customCounts[fld]) {
      customCounts[fld].total++;
      if (!m.isRead) customCounts[fld].unread++;
    }

    if (m.isStarred && fld !== "trash" && fld !== "spam") {
      counts.starred.total++;
      if (!m.isRead) counts.starred.unread++;
    }

    if (fld !== "trash" && fld !== "spam" && fld !== "drafts") {
      counts.archive.total++;
    }

    // Regra de ouro: etiquetas contam apenas e-mails recebidos (inbound) fora de lixeira/spam
    if (m.direction === "inbound" && Array.isArray(m.labels) && fld !== "trash" && fld !== "spam") {
      for (const lid of m.labels) {
        if (labelCounts[lid]) {
          labelCounts[lid].total++;
          if (!m.isRead) labelCounts[lid].unread++;
        }
      }
    }
  }

  const systemFolders = [
    { id: "inbox", name: "Caixa de Entrada", icon: "Inbox", total: counts.inbox.total, unread: counts.inbox.unread, badgeType: "unread" },
    { id: "newsletters", name: "Newsletters & Promoções", icon: "Sparkles", total: counts.newsletters.total, unread: counts.newsletters.unread, badgeType: "unread" },
    { id: "starred", name: "Com Estrela", icon: "Star", total: counts.starred.total, unread: counts.starred.unread, badgeType: "total" },
    { id: "drafts", name: "Rascunhos", icon: "FileEdit", total: counts.drafts.total, unread: counts.drafts.unread, badgeType: "total" },
    { id: "queue", name: "Fila Agendada", icon: "Clock", total: counts.queue.total, unread: counts.queue.unread, badgeType: "total", accent: "amber" },
    { id: "outbox", name: "Caixa de Saída", icon: "SendHorizontal", total: counts.outbox.total, unread: counts.outbox.unread, badgeType: "total", accent: counts.outbox.total > 0 ? "rose" : undefined },
    { id: "sent", name: "Enviados", icon: "Send", total: counts.sent.total, unread: 0, badgeType: "total" },
    { id: "archive", name: "Todos / Arquivo", icon: "Archive", total: counts.archive.total, unread: 0, badgeType: "none" },
    { id: "spam", name: "Spam", icon: "ShieldAlert", total: counts.spam.total, unread: counts.spam.unread, badgeType: "total" },
    { id: "trash", name: "Lixeira", icon: "Trash2", total: counts.trash.total, unread: 0, badgeType: "total" }
  ];

  const customFolders = (db.emailCustomFolders || []).map(cf => ({
    ...cf,
    total: customCounts[cf.id]?.total || 0,
    unread: customCounts[cf.id]?.unread || 0
  }));

  const labels = (db.emailLabels || []).map(lb => ({
    ...lb,
    total: labelCounts[lb.id]?.total || 0,
    unread: labelCounts[lb.id]?.unread || 0
  }));

  return { systemFolders, customFolders, labels };
}

function isNonThreadableGenericSubject(normSubj) {
  if (!normSubj || normSubj.length <= 4) return true;
  return (
    normSubj === "código de acesso" ||
    normSubj === "codigo de acesso" ||
    normSubj === "código de autenticação b2b" ||
    normSubj === "codigo de autenticacao b2b" ||
    normSubj === "undelivered mail returned to sender" ||
    normSubj === "delivery status notification (failure)"
  );
}

/**
 * Executa sincronização Zoho deduplicada em voo por pasta/busca (evita chamadas concorrentes repetidas)
 */
async function runZohoSyncDeduped(db, { folder = "inbox", search = "", incremental = false, saveDatabase = null } = {}) {
  const syncKey = `${folder}|${String(search || "").trim().toLowerCase()}`;
  if (zohoTokenCache.syncInFlightByKey[syncKey]) {
    return zohoTokenCache.syncInFlightByKey[syncKey];
  }

  const promise = (async () => {
    try {
      const syncRes = await syncZohoMessagesToCache(db, {
        folder,
        search,
        incremental,
        saveDatabase
      });
      if (syncRes.ok && syncRes.synced > 0 && typeof saveDatabase === "function") {
        saveDatabase("zoho_sync_incremental");
      }
      return syncRes;
    } finally {
      delete zohoTokenCache.syncInFlightByKey[syncKey];
    }
  })();

  zohoTokenCache.syncInFlightByKey[syncKey] = promise;
  return promise;
}

function triggerThrottledB2bCredentialCheck(db, saveDatabase) {
  const now = Date.now();
  if (now - (zohoTokenCache.lastB2bDispatchCheckAt || 0) < 30000) return;
  zohoTokenCache.lastB2bDispatchCheckAt = now;
  Promise.resolve()
    .then(() => ensurePendingB2bAgencyCredentialDispatches(db, saveDatabase))
    .catch(err => console.warn("[Webmail B2B Credential Background] Aviso:", err?.message || err));
}

function computeWebmailItemDigest(m) {
  const labelsSig = Array.isArray(m.labels) ? m.labels.join(",") : "";
  const resSig = m.matchedReservation
    ? `${m.matchedReservation.id}:${m.matchedReservation.fnhrCompleted ? 1 : 0}:${m.matchedReservation.attachmentsAvailableCount || 0}:${m.matchedReservation.vehiclePlate || ""}`
    : "";
  return [
    m.isRead ? "1" : "0",
    m.isStarred ? "1" : "0",
    m.folder || "",
    m.status || "",
    m.threadCount || 1,
    labelsSig,
    resSig,
    m.hasAttachments ? "1" : "0",
    m.scheduledFor || "",
    m.updatedAt || "",
    (m.subject || "").length,
    (m.snippet || "").slice(0, 32)
  ].join("|");
}

function stripHeavyWebmailFields(m) {
  const isDraft = m.folder === "drafts" || m.status === "draft";
  if (isDraft) return m;
  const { bodyHtml, bodyText, ...lightItem } = m;
  return {
    ...lightItem,
    hasCachedBody: Boolean(bodyHtml)
  };
}

/**
 * Filtra e pagina mensagens para a Coluna 2 (Lista de E-mails / Threads)
 * Suporta leitura em memória ultra-rápida (syncRemote=false), compactação de payload e Delta Incremental (knownDigests)
 */
export async function listWebmailMessages(db, {
  folder = "inbox",
  labelId = "",
  quickFilter = "all",
  search = "",
  syncRemote = false,
  compact = false,
  knownDigests = null,
  saveDatabase = null
} = {}) {
  ensureWebmailCollections(db);

  const oauthCfg = getZohoOAuthConfig(db);
  const syncTargetFolder = labelId ? "inbox" : folder;
  const effectiveZohoFolder = syncTargetFolder === "newsletters" ? "inbox" : syncTargetFolder;
  const lastFolderSync = zohoTokenCache.lastFolderSyncAt?.[effectiveZohoFolder] || 0;
  const canSyncFolder =
    oauthCfg.isConfigured &&
    syncTargetFolder !== "queue" &&
    syncTargetFolder !== "outbox";

  let syncMeta = { synced: 0, backgroundTriggered: false };

  if (canSyncFolder) {
    if (syncRemote) {
      // Quando o cliente pediu sync explícito (ex: botão Atualizar ou estágio 2 em background), aguarda o sync incremental deduplicado
      const syncRes = await runZohoSyncDeduped(db, {
        folder: effectiveZohoFolder,
        search,
        incremental: !search,
        saveDatabase
      });
      syncMeta.synced = Number(syncRes?.synced || 0);
    } else if (Date.now() - lastFolderSync > 30000) {
      // Leitura instantânea (syncRemote=false): NUNCA bloqueia a resposta HTTP! Dispara atualização Zoho em background
      syncMeta.backgroundTriggered = true;
      void runZohoSyncDeduped(db, {
        folder: effectiveZohoFolder,
        search: "",
        incremental: true,
        saveDatabase
      });
    }
  }

  // Dispara verificação B2B em background com throttle de 30s sem travar a listagem da UI
  triggerThrottledB2bCredentialCheck(db, saveDatabase);

  const all = buildUnifiedMessagesList(db);
  const cleanSearch = String(search || "").trim().toLowerCase();
  const todayBrStr = new Date().toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });

  let filtered = all.filter(m => {
    // 1. Filtro por Etiqueta (se selecionado na sidebar) -> estritamente apenas recebidos (inbound)
    if (labelId) {
      if (m.direction !== "inbound" || m.folder === "trash" || m.folder === "spam") return false;
      if (!Array.isArray(m.labels) || !m.labels.includes(labelId)) return false;
    } else {
      // 2. Filtro por Pasta
      if (folder === "starred") {
        if (!m.isStarred || m.folder === "trash") return false;
      } else if (folder === "archive") {
        if (m.folder === "trash" || m.folder === "spam" || m.folder === "drafts") return false;
      } else {
        if (m.folder !== folder) return false;
      }
    }

    // 3. Pílulas de Filtro Rápido Contextuais (Quick Toggles)
    if (quickFilter === "unread" && m.isRead) return false;
    if (quickFilter === "starred" && !m.isStarred) return false;
    if (quickFilter === "hasAttachment" && !m.hasAttachments && !(m.matchedReservation?.attachmentsAvailableCount > 0)) return false;
    if (quickFilter === "hasReservation" && !m.matchedReservation) return false;
    if (quickFilter === "failed" && m.status !== "failed") return false;

    if (quickFilter === "today") {
      const refIso = (folder === "queue" && !labelId) ? (m.scheduledFor || m.created_at) : m.created_at;
      const msgBrStr = new Date(refIso || 0).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
      if (msgBrStr !== todayBrStr) return false;
    }

    const toStr = Array.isArray(m.to) ? m.to.join(" ") : String(m.to || "");
    const ccStr = Array.isArray(m.cc) ? m.cc.join(" ") : String(m.cc || "");
    const recLow = `${m.recipient || ""} ${toStr} ${ccStr}`.toLowerCase();
    const subjLow = String(m.subject || "").toLowerCase();
    const tplLow = String(m.templateKey || "").toLowerCase();

    // Filtros contextuais de Enviados (sent)
    if (quickFilter === "sent_guests") {
      if (recLow.includes("promenade.com.br") || recLow.includes("pfbestacionamentos")) return false;
      if (!m.matchedReservation && (subjLow.includes("portaria") || subjLow.includes("garagem"))) return false;
    }
    if (quickFilter === "sent_portaria") {
      if (!recLow.includes("promenade.com.br") && !subjLow.includes("portaria") && !subjLow.includes("liberação de acesso")) return false;
    }
    if (quickFilter === "sent_garage") {
      if (!recLow.includes("pfbestacionamentos") && !subjLow.includes("garagem") && !subjLow.includes("vaga de estacionamento")) return false;
    }

    // Filtros contextuais da Fila Agendada (queue)
    if (quickFilter === "queue_24h") {
      const schedMs = new Date(m.scheduledFor || m.created_at || 0).getTime();
      if (schedMs > Date.now() + 24 * 3600 * 1000) return false;
    }
    if (quickFilter === "queue_checkin") {
      const isCheckin =
        tplLow.includes("checkin") ||
        tplLow.includes("arrival") ||
        subjLow.includes("check-in") ||
        subjLow.includes("instruções de chegada") ||
        subjLow.includes("liberação") ||
        subjLow.includes("garagem");
      if (!isCheckin) return false;
    }
    if (quickFilter === "queue_welcome") {
      const isWelcome =
        tplLow.includes("welcome") ||
        subjLow.includes("bem-vindo") ||
        subjLow.includes("boas-vindas") ||
        subjLow.includes("confirmação");
      if (!isWelcome) return false;
    }
    if (quickFilter === "queue_checkout") {
      const isCheckout =
        tplLow.includes("checkout") ||
        subjLow.includes("check-out") ||
        subjLow.includes("agradecimento");
      if (!isCheckout) return false;
    }

    // 4. Busca Instantânea
    if (cleanSearch) {
      const haystack = [
        m.subject,
        m.fromName,
        m.fromEmail,
        m.recipient,
        m.cc,
        m.snippet,
        m.reservation_id,
        m.reservationCode,
        m.matchedReservation?.code,
        m.matchedReservation?.guestName,
        m.matchedReservation?.flatNumber ? `flat ${m.matchedReservation.flatNumber}` : ""
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();

      if (!haystack.includes(cleanSearch)) return false;
    }

    return true;
  });

  // Se for a pasta de Fila Agendada, ordena pela próxima data programada
  if (folder === "queue" && !labelId) {
    filtered.sort((a, b) => new Date(a.scheduledFor || a.created_at).getTime() - new Date(b.scheduledFor || b.created_at).getTime());
  }

  // Calcula contagem de mensagens na mesma conversa (Thread Count)
  const subjectMap = new Map();
  for (const m of all) {
    if (m.folder === "trash" || m.folder === "drafts") continue;
    const normSubj = normalizeThreadSubject(m.subject);
    const key = m.threadId || (!isNonThreadableGenericSubject(normSubj) ? `subj_${normSubj}` : m.id);
    subjectMap.set(key, (subjectMap.get(key) || 0) + 1);
  }

  const itemsWithThreadCount = filtered.map(m => {
    const normSubj = normalizeThreadSubject(m.subject);
    const key = m.threadId || (!isNonThreadableGenericSubject(normSubj) ? `subj_${normSubj}` : m.id);
    const enriched = {
      ...m,
      threadCount: subjectMap.get(key) || 1
    };
    enriched._digest = computeWebmailItemDigest(enriched);
    return enriched;
  });

  const { systemFolders, customFolders, labels } = getWebmailFoldersAndCounts(db, all);
  const zohoStatus = getZohoStatusSummary(db);

  // Modo Delta Incremental: retorna APENAS mensagens novas/alteradas e IDs removidos!
  if (knownDigests && typeof knownDigests === "object" && !Array.isArray(knownDigests)) {
    const orderedIds = itemsWithThreadCount.map(m => m.id);
    const currentIdSet = new Set(orderedIds);
    const prevIds = Object.keys(knownDigests);

    const upserted = [];
    for (const item of itemsWithThreadCount) {
      if (knownDigests[item.id] !== item._digest) {
        upserted.push(compact ? stripHeavyWebmailFields(item) : item);
      }
    }

    const removedIds = [];
    for (const oldId of prevIds) {
      if (!currentIdSet.has(oldId)) {
        removedIds.push(oldId);
      }
    }

    const sameOrder =
      prevIds.length === orderedIds.length &&
      prevIds.every((id, idx) => id === orderedIds[idx]);
    const unchanged = upserted.length === 0 && removedIds.length === 0 && sameOrder;

    return {
      deltaMode: true,
      unchanged,
      upserted,
      removedIds,
      orderedIds,
      totalCount: orderedIds.length,
      syncMeta,
      systemFolders,
      customFolders,
      labels,
      zohoStatus
    };
  }

  const outputMessages = compact
    ? itemsWithThreadCount.map(stripHeavyWebmailFields)
    : itemsWithThreadCount;

  return {
    messages: outputMessages,
    syncMeta,
    systemFolders,
    customFolders,
    labels,
    zohoStatus
  };
}

/**
 * Obtém detalhes completos de uma mensagem + histórico da Thread em Acordeão + Anexos
 */
export async function getWebmailMessageDetail(db, saveDatabase, messageId, options = {}) {
  const markRead = options?.markRead !== false;
  ensureWebmailCollections(db);
  const all = buildUnifiedMessagesList(db);
  const target = all.find(m => m.id === messageId);
  if (!target) {
    return { ok: false, error: "Mensagem não encontrada." };
  }

  // Se for mensagem vinda da Zoho REST API e ainda não tiver o HTML ou lista de anexos carregados, busca na Zoho API
  let cacheMutated = false;
  if (target.source === "zoho_api" && target.zohoMessageId && target.zohoFolderId) {
    if (!target.bodyHtml) {
      const contentRes = await callZohoMailApi(
        db,
        `/accounts/{accountId}/folders/${target.zohoFolderId}/messages/${target.zohoMessageId}/content`
      );
      if (contentRes.ok && contentRes.data?.content) {
        target.bodyHtml = contentRes.data.content;
        const cached = (db.zohoMessagesCache || []).find(c => c.id === target.id);
        if (cached) {
          cached.bodyHtml = target.bodyHtml;
          cacheMutated = true;
        }
      }
    }

    if (target.hasAttachments && (!Array.isArray(target.attachments) || target.attachments.length === 0)) {
      const attRes = await callZohoMailApi(
        db,
        `/accounts/{accountId}/folders/${target.zohoFolderId}/messages/${target.zohoMessageId}/attachmentinfo`
      );
      const rawAtts = Array.isArray(attRes.data?.attachments)
        ? attRes.data.attachments
        : Array.isArray(attRes.data)
          ? attRes.data
          : Array.isArray(attRes.raw?.data?.attachments)
            ? attRes.raw.data.attachments
            : Array.isArray(attRes.raw?.data)
              ? attRes.raw.data
              : [];
      if (attRes.ok && rawAtts.length > 0) {
        target.attachments = rawAtts.map(a => ({
          id: a.attachmentId || a.id,
          filename: a.attachmentName || a.filename || "anexo.pdf",
          size: a.attachmentSize || a.size || 0,
          contentType: a.contentType || "application/octet-stream",
          downloadUrl: `/api/webmail/attachments/${target.zohoFolderId}/${target.zohoMessageId}/${a.attachmentId || a.id}?name=${encodeURIComponent(a.attachmentName || a.filename || "anexo")}`
        }));
        const cached = (db.zohoMessagesCache || []).find(c => c.id === target.id);
        if (cached) {
          cached.attachments = target.attachments;
          cacheMutated = true;
        }
      }
    }
  }

  // Se for confirmação de reserva B2B AINDA NÃO PROCESSADA, extrai dados do voucher e garante vínculo das 4 pontas no banco
  const detailAlreadyParsed = Boolean(target.b2bParsed || hasProcessedZohoB2bParsedKey(db, [target.id]));
  if (
    !detailAlreadyParsed &&
    !target.b2bCancelled &&
    !target.b2bCancelApprovalPending &&
    target.direction === "inbound" &&
    !isNonB2bSystemSender(target.fromEmail) &&
    (String(target.fromEmail || "").toLowerCase().includes("b2breservas") ||
      /Confirma[cç][aã]o\s+d[ae]\s+Reserva\s*[-:]?\s*\d{7,10}/i.test(target.subject || "") ||
      /\bVOUCHER\b/i.test(target.subject || ""))
  ) {
    let attachmentPdfText = "";
    const attachmentPdfBuffers = [];
    if (Array.isArray(target.attachments) && target.zohoFolderId && target.zohoMessageId) {
      for (const att of target.attachments) {
        const fname = String(att.filename || "");
        const mime = String(att.contentType || "");
        if (fname.toLowerCase().endsWith(".pdf") || mime.toLowerCase() === "application/pdf") {
          try {
            const fileRes = await callZohoMailApi(
              db,
              `/accounts/{accountId}/folders/${target.zohoFolderId}/messages/${target.zohoMessageId}/attachments/${att.id}`,
              { responseType: "buffer" }
            );
            if (fileRes.ok && Buffer.isBuffer(fileRes.data)) {
              attachmentPdfBuffers.push(fileRes.data);
              const pdfText = extractTextFromPdfBuffer(fileRes.data);
              if (pdfText) attachmentPdfText += `\n${pdfText}`;
            }
          } catch {}
        }
      }
    }

    const emailBodyPlain = target.bodyText || target.snippet || "";
    const combinedBody = [emailBodyPlain, attachmentPdfText].filter(Boolean).join("\n");
    const detailIntent = detectB2bEmailIntent({
      subject: target.subject || "",
      text: combinedBody,
      html: target.bodyHtml || "",
      from: target.fromEmail || ""
    });

    if (detailIntent.isCancellation || detailIntent.requiresApproval) {
      if (detailIntent.isCancellation) target.b2bCancelled = true;
      if (detailIntent.requiresApproval) target.b2bCancelApprovalPending = true;
      target.b2bParsed = true;
      target.b2bAiAttempted = true;
      markProcessedZohoB2bParsedKey(db, [target.id]);
      markProcessedZohoB2bAiKey(db, [target.id]);
      const cached = (db.zohoMessagesCache || []).find(c => c.id === target.id);
      if (cached) {
        if (detailIntent.isCancellation) cached.b2bCancelled = true;
        if (detailIntent.requiresApproval) cached.b2bCancelApprovalPending = true;
        cached.b2bParsed = true;
        cached.b2bAiAttempted = true;
        cacheMutated = true;
      }
    } else {
      const detailAlreadyAi = Boolean(
        target.b2bAiAttempted ||
        target.b2bParsed ||
        hasProcessedZohoB2bAiKey(db, [target.id])
      );
      target.b2bAiAttempted = true;
      markProcessedZohoB2bAiKey(db, [target.id]);
      const parsedB2b = await fetchAndParseB2bVoucher({
        rawText: combinedBody,
        emailBodyText: emailBodyPlain,
        pdfText: attachmentPdfText,
        htmlText: target.bodyHtml || "",
        subject: target.subject || "",
        fromEmail: target.fromEmail || "",
        cc: target.cc || "",
        replyTo: target.replyTo || "",
        pdfBuffers: attachmentPdfBuffers,
        skipAi: detailAlreadyAi,
        db
      });
      if (parsedB2b.b2bReservationNumber && parsedB2b.guestName && parsedB2b.checkinDate) {
        const ingestRes = ingestB2bVoucherIntoDb(db, parsedB2b, { saveDatabase, autoSendCredentialEmail: false });
        if (ingestRes?.ok) {
          await enrichB2bIngestedEntitiesCnpj(db, { ...ingestRes, saveDatabase });
        }
        if (!target.matchedReservation) {
          target.matchedReservation = matchEmailWithReservation(db, target);
        }
      }
      target.b2bParsed = true;
      markProcessedZohoB2bParsedKey(db, [target.id]);
      cacheMutated = true;
      const cached = (db.zohoMessagesCache || []).find(c => c.id === target.id);
      if (cached) {
        cached.b2bParsed = true;
        cached.b2bAiAttempted = true;
      }
    }
  }

  if (cacheMutated && typeof saveDatabase === "function") {
    saveDatabase("webmail_detail_cache");
  }

  // Resolve anexos da reserva se aplicável
  let resolvedAttachments = Array.isArray(target.attachments) ? [...target.attachments] : [];
  if (target.matchedReservation && resolvedAttachments.length === 0) {
    const resObj = (db.reservations || []).find(r => String(r.id) === String(target.matchedReservation.id));
    if (resObj) {
      const resAtts = resolveReservationAttachments({ reservation: resObj, db });
      resolvedAttachments = resAtts.map((a, idx) => ({
        id: `res_att_${idx}`,
        filename: a.filename,
        size: a.content ? a.content.length : 148000,
        contentType: a.contentType || (a.filename?.endsWith(".pdf") ? "application/pdf" : "image/jpeg"),
        downloadUrl: a.path && String(a.path).startsWith("http")
          ? a.path
          : `/api/webmail/reservation-attachment/${encodeURIComponent(String(resObj.code || resObj.id))}/${idx}`
      }));
    }
  }

  // Marca automaticamente como lido ao abrir (exceto em prefetch de segundo plano)
  if (markRead && !target.isRead) {
    if (!db.emailStateMeta[target.id]) db.emailStateMeta[target.id] = {};
    db.emailStateMeta[target.id].isRead = true;
    target.isRead = true;
    if (typeof saveDatabase === "function") saveDatabase("webmail_mark_read");
  }

  // Agrupa todas as mensagens da mesma conversa (Thread) e ordena da MAIS RECENTE (topo) para a mais antiga
  const normTargetSubj = normalizeThreadSubject(target.subject);
  const rawThreadMessages = all
    .filter(m => {
      if (m.id === target.id) return true;
      if (m.folder === "trash" || m.folder === "drafts") return false;
      if (target.threadId && m.threadId === target.threadId) return true;
      if (!isNonThreadableGenericSubject(normTargetSubj) && normalizeThreadSubject(m.subject) === normTargetSubj) {
        return true;
      }
      return false;
    })
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

  // Garante que a mensagem mais recente (topo do acordeão) tenha o HTML carregado caso seja da Zoho API
  const newestInThread = rawThreadMessages[0];
  if (
    newestInThread &&
    newestInThread.id !== target.id &&
    newestInThread.source === "zoho_api" &&
    !newestInThread.bodyHtml &&
    newestInThread.zohoMessageId &&
    newestInThread.zohoFolderId
  ) {
    const newestRes = await callZohoMailApi(
      db,
      `/accounts/{accountId}/folders/${newestInThread.zohoFolderId}/messages/${newestInThread.zohoMessageId}/content`
    );
    if (newestRes.ok && newestRes.data?.content) {
      newestInThread.bodyHtml = newestRes.data.content;
      const cachedNewest = (db.zohoMessagesCache || []).find(c => c.id === newestInThread.id);
      if (cachedNewest) cachedNewest.bodyHtml = newestInThread.bodyHtml;
      if (typeof saveDatabase === "function") saveDatabase();
    }
  }

  const threadMessages = rawThreadMessages.map(tm => ({
    ...tm,
    bodyHtml: sanitizeEmailHtml(tm.bodyHtml || `<p>${tm.bodyText || tm.snippet || ""}</p>`),
    attachments: tm.id === target.id ? resolvedAttachments : (tm.attachments || [])
  }));

  return {
    ok: true,
    message: {
      ...target,
      bodyHtml: sanitizeEmailHtml(target.bodyHtml || `<p>${target.bodyText || target.snippet || ""}</p>`),
      attachments: resolvedAttachments
    },
    threadMessages
  };
}

/**
 * Auto-Save ou Atualização de Rascunho (Draft)
 */
export async function saveWebmailDraft(db, saveDatabase, payload = {}) {
  ensureWebmailCollections(db);
  const draftId = payload.id || payload.draftId || `drf_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
  const now = new Date().toISOString();

  const toList = Array.isArray(payload.to)
    ? payload.to
    : String(payload.to || payload.recipient || "").split(/[,;]/).map(s => s.trim()).filter(Boolean);
  const ccList = Array.isArray(payload.cc)
    ? payload.cc
    : String(payload.cc || "").split(/[,;]/).map(s => s.trim()).filter(Boolean);
  const bccList = Array.isArray(payload.bcc)
    ? payload.bcc
    : String(payload.bcc || "").split(/[,;]/).map(s => s.trim()).filter(Boolean);

  const draftRecord = {
    id: draftId,
    to: toList,
    recipient: toList.join(", "),
    cc: ccList,
    bcc: bccList,
    subject: String(payload.subject || "").trim(),
    bodyHtml: payload.bodyHtml || "",
    bodyText: payload.bodyText || "",
    reservationId: payload.reservationId || null,
    reservationCode: payload.reservationCode || null,
    templateKey: payload.templateKey || "custom",
    useTransactionalLayout: payload.useTransactionalLayout !== false,
    attachReservationDocs: Boolean(payload.attachReservationDocs),
    attachments: Array.isArray(payload.attachments) ? payload.attachments : [],
    inReplyTo: payload.inReplyTo || null,
    updatedAt: now,
    createdAt: payload.createdAt || now
  };

  const existingIdx = db.emailDrafts.findIndex(d => d.id === draftId);
  if (existingIdx >= 0) {
    db.emailDrafts[existingIdx] = { ...db.emailDrafts[existingIdx], ...draftRecord };
  } else {
    db.emailDrafts.unshift(draftRecord);
  }

  // Se o Zoho OAuth2 estiver ativo, sincroniza o rascunho remotamente em background
  const oauthCfg = getZohoOAuthConfig(db);
  if (oauthCfg.isConfigured && (draftRecord.subject || draftRecord.bodyHtml || draftRecord.bodyText)) {
    const smtpCfg = getSmtpConfig(db);
    callZohoMailApi(db, "/accounts/{accountId}/messages", {
      method: "POST",
      body: JSON.stringify({
        fromAddress: zohoTokenCache.primaryEmailAddress || smtpCfg.fromEmail,
        toAddress: draftRecord.recipient,
        ccAddress: ccList.join(", "),
        bccAddress: bccList.join(", "),
        subject: draftRecord.subject || "(Rascunho)",
        content: draftRecord.bodyHtml || draftRecord.bodyText || "",
        mode: "draft",
        mailFormat: "html"
      })
    }).catch(() => {});
  }

  if (typeof saveDatabase === "function") saveDatabase();
  return { ok: true, draft: draftRecord };
}

/**
 * Exclui um rascunho
 */
export function deleteWebmailDraft(db, saveDatabase, draftId) {
  ensureWebmailCollections(db);
  const before = db.emailDrafts.length;
  db.emailDrafts = db.emailDrafts.filter(d => d.id !== draftId);
  if (db.emailStateMeta?.[draftId]) {
    delete db.emailStateMeta[draftId];
  }
  if (typeof saveDatabase === "function") saveDatabase();
  return { ok: true, removed: before !== db.emailDrafts.length };
}

/**
 * Envia e-mail pelo Webmail (Novo, Responder, Encaminhar, com Templates Hoteleiros e Anexos FNRH/Upload)
 */
export async function sendWebmailMessage(db, saveDatabase, payload = {}) {
  ensureWebmailCollections(db);
  const toList = Array.isArray(payload.to)
    ? payload.to
    : String(payload.to || payload.recipient || "").split(/[,;]/).map(s => s.trim()).filter(Boolean);
  const ccList = Array.isArray(payload.cc)
    ? payload.cc
    : String(payload.cc || "").split(/[,;]/).map(s => s.trim()).filter(Boolean);
  const bccList = Array.isArray(payload.bcc)
    ? payload.bcc
    : String(payload.bcc || "").split(/[,;]/).map(s => s.trim()).filter(Boolean);

  const recipientStr = toList.join(", ");
  const ccStr = ccList.join(", ");
  const bccStr = bccList.join(", ");
  const subjectStr = String(payload.subject || "").trim();
  const rawBodyHtml = payload.bodyHtml || "";
  const rawBodyText = payload.bodyText || extractTextSnippet(rawBodyHtml, 4000);

  if (!recipientStr || !subjectStr) {
    return { ok: false, error: "Destinatário (Para) e Assunto são obrigatórios." };
  }

  // Localiza reserva vinculada (se informada no compositor)
  const resIdentifier = payload.reservationCode || payload.reservationId;
  const reservation = resIdentifier
    ? (db.reservations || []).find(r => String(r.id) === String(resIdentifier) || r.code === resIdentifier)
    : null;
  const flat = reservation
    ? (db.flats || []).find(f => f.id === reservation.flatId || String(f.number) === String(reservation.flatNumber))
    : null;

  // Renderiza com o Template Transacional de 600px se solicitado
  let finalHtml = rawBodyHtml;
  if (payload.useTransactionalLayout !== false) {
    const rendered = renderManualEmail({
      subject: subjectStr,
      message: rawBodyHtml || rawBodyText,
      reservation,
      flat,
      settings: db.settings
    });
    finalHtml = rendered.bodyHtml;
  } else if (!finalHtml && rawBodyText) {
    finalHtml = `<div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; font-size: 14px; color: #1F2937; line-height: 1.6; white-space: pre-wrap;">${rawBodyText}</div>`;
  }

  // Prepara lista de anexos (Anexos da Reserva FNRH/Doc + Uploads do Compositor)
  const attachments = [];
  if (payload.attachReservationDocs && reservation) {
    const resAtts = await ensureReservationAttachmentsReady({ reservation, db });
    if (Array.isArray(resAtts)) {
      attachments.push(...resAtts);
    }
  }

  if (Array.isArray(payload.attachments)) {
    for (const att of payload.attachments) {
      if (!att) continue;
      if (att.dataUrl && String(att.dataUrl).startsWith("data:")) {
        const match = String(att.dataUrl).match(/^data:([^;]+);base64,(.+)$/);
        if (match) {
          attachments.push({
            filename: att.filename || att.name || "anexo.bin",
            content: Buffer.from(match[2], "base64"),
            contentType: match[1]
          });
        }
      } else if (att.path) {
        attachments.push({
          filename: att.filename || att.name || path.basename(att.path),
          path: att.path
        });
      }
    }
  }

  // Se havia um rascunho em edição, remove-o dos rascunhos ativos
  if (payload.draftId) {
    deleteWebmailDraft(db, null, payload.draftId);
  }

  // Tenta enviar via Zoho Mail REST API se OAuth2 estiver ativo e sem anexos locais em disco
  const oauthCfg = getZohoOAuthConfig(db);
  let sentViaZohoRest = false;
  let zohoMsgId = null;

  if (oauthCfg.isConfigured && attachments.length === 0) {
    const smtpCfg = getSmtpConfig(db);
    const resolvedFromAddress =
      zohoTokenCache.primaryEmailAddress ||
      db?.settings?.zohoOAuth?.primaryEmailAddress ||
      smtpCfg.fromEmail;
    const zohoRes = await callZohoMailApi(db, "/accounts/{accountId}/messages", {
      method: "POST",
      body: JSON.stringify({
        fromAddress: resolvedFromAddress,
        toAddress: recipientStr,
        ...(ccStr ? { ccAddress: ccStr } : {}),
        ...(bccStr ? { bccAddress: bccStr } : {}),
        subject: subjectStr,
        content: finalHtml,
        mailFormat: "html",
        ...(payload.replyType === "reply" ? { action: "reply", inReplyTo: payload.inReplyTo } : {}),
        ...(payload.replyType === "replyall" ? { action: "replyall", inReplyTo: payload.inReplyTo } : {}),
        ...(payload.replyType === "forward" ? { action: "forward", inReplyTo: payload.inReplyTo } : {})
      })
    });

    if (zohoRes.ok) {
      sentViaZohoRest = true;
      zohoMsgId = zohoRes.data?.messageId || `zoho_sent_${Date.now()}`;
    } else if (isEmailAddressedToReception({ recipient: recipientStr, cc: ccStr, bcc: bccStr, type: "email", direction: "outbound" }, db)) {
      recordReceptionEmailDeliveryIssue(db, saveDatabase, {
        source: "zoho_rest_error",
        reason: zohoRes.error || `Erro HTTP ${zohoRes.status || ""} na API Zoho Mail`,
        subject: subjectStr,
        recipient: recipientStr
      });
    }
  }

  if (sentViaZohoRest) {
    const now = new Date().toISOString();
    const cleanBodyText = htmlToStructuredReceptionWhatsAppBody(finalHtml, payload.bodyText || "");
    const commLog = {
      id: crypto.randomUUID(),
      reservation_id: String(reservation?.code || reservation?.id || payload.reservationCode || "MANUAL"),
      type: "email",
      direction: "outbound",
      recipient: recipientStr,
      cc: ccStr || null,
      bcc: bccStr || null,
      subject: subjectStr,
      body: finalHtml,
      status: "sent",
      metadata: {
        trigger: payload.trigger || "webmail_zoho_api",
        sentVia: "zoho_rest_api",
        messageId: zohoMsgId,
        sentAt: now,
        cleanBodyText: cleanBodyText ? cleanBodyText.slice(0, 3500) : undefined,
        reservationCode: reservation?.code || null,
        guestName: reservation?.guestName || null,
        hasAttachments: attachments.length > 0,
        attachmentsCount: attachments.length
      },
      created_at: now,
      createdAt: now
    };
    if (!db.reservationCommunications) db.reservationCommunications = [];
    db.reservationCommunications.unshift(commLog);
    if (typeof saveDatabase === "function") saveDatabase();
    if (isEmailAddressedToReception(commLog, db) && isReceptionEmailFallbackActive(db)) {
      setImmediate(() => {
        forwardReceptionEmailToWhatsApp({
          db,
          saveDatabase,
          comm: commLog,
          rawBodyHtml: finalHtml,
          rawAttachments: attachments,
          reservation,
          isRetroactive: false,
          triggerSource: "webmail_zoho_rest_fallback"
        }).catch(err => {
          console.warn("[ReceptionFallback Webmail] Aviso:", err?.message || err);
        });
      });
    }
    return {
      ok: true,
      method: "zoho_rest_api",
      communication: commLog
    };
  }

  // Fallback/Motor Principal Integrado: Dispara via sendEmailAsync (Nodemailer Zoho SMTP)
  const commLog = sendEmailAsync({
    db,
    saveDatabase,
    reservationId: reservation?.code || reservation?.id || payload.reservationCode || "MANUAL",
    recipient: recipientStr,
    cc: ccStr || undefined,
    bcc: bccStr || undefined,
    subject: subjectStr,
    bodyHtml: finalHtml,
    bodyText: rawBodyText,
    type: "email",
    direction: "outbound",
    attachments,
    metadata: {
      trigger: payload.trigger || "webmail_compose",
      replyType: payload.replyType || undefined,
      inReplyTo: payload.inReplyTo || undefined,
      reservationCode: reservation?.code || null,
      flatNumber: reservation?.flatNumber || flat?.number || null,
      guestName: reservation?.guestName || null
    }
  });

  return {
    ok: true,
    method: "smtp_engine",
    communication: commLog
  };
}

/**
 * Executa ações em massa ou individuais (Lido/Não lido, Estrela, Arquivar, Mover, Etiquetas, Lixeira)
 */
export async function performWebmailBulkAction(db, saveDatabase, {
  messageIds = [],
  action,
  targetFolderId,
  labelId
} = {}) {
  ensureWebmailCollections(db);
  if (!Array.isArray(messageIds) || messageIds.length === 0 || !action) {
    return { ok: false, error: "Selecione ao menos uma mensagem e uma ação válida." };
  }

  const zohoMsgIds = [];

  for (const id of messageIds) {
    if (!db.emailStateMeta[id]) db.emailStateMeta[id] = {};
    const meta = db.emailStateMeta[id];

    // Se for mensagem da Zoho API, coleta o ID numérico para sincronizar com PUT /updatemessage
    if (String(id).startsWith("zoho_")) {
      zohoMsgIds.push(String(id).replace(/^zoho_/, ""));
    }

    switch (action) {
      case "markAsRead":
        meta.isRead = true;
        break;
      case "markAsUnread":
        meta.isRead = false;
        break;
      case "star":
        meta.isStarred = true;
        break;
      case "unstar":
        meta.isStarred = false;
        break;
      case "archive":
        meta.folder = "archive";
        break;
      case "unarchive":
      case "moveToInbox":
        meta.folder = "inbox";
        break;
      case "moveToFolder":
        if (targetFolderId) meta.folder = targetFolderId;
        break;
      case "spam":
        meta.folder = "spam";
        break;
      case "trash":
        meta.folder = "trash";
        break;
      case "deleteForever":
        meta.deletedForever = true;
        if (String(id).startsWith("drf_")) {
          db.emailDrafts = (db.emailDrafts || []).filter(d => d.id !== id);
        }
        break;
      case "applyLabel":
        if (labelId) {
          const current = new Set(Array.isArray(meta.labels) ? meta.labels : []);
          current.add(labelId);
          meta.labels = Array.from(current);
        }
        break;
      case "removeLabel":
        if (labelId && Array.isArray(meta.labels)) {
          meta.labels = meta.labels.filter(l => l !== labelId);
        }
        break;
      default:
        break;
    }

    // Atualiza também diretamente em webmailInboundMessages se existir
    const inb = (db.webmailInboundMessages || []).find(m => m.id === id);
    if (inb) {
      if (meta.isRead !== undefined) inb.isRead = meta.isRead;
      if (meta.isStarred !== undefined) inb.isStarred = meta.isStarred;
      if (meta.folder) inb.folder = meta.folder;
      if (Array.isArray(meta.labels)) inb.labels = meta.labels;
    }
  }

  // Sincroniza em background com a Zoho Mail REST API caso haja mensagens remotas
  const oauthCfg = getZohoOAuthConfig(db);
  if (oauthCfg.isConfigured && zohoMsgIds.length > 0) {
    let zohoMode = null;
    const zohoPayload = { messageId: zohoMsgIds };
    if (action === "markAsRead") zohoMode = "markAsRead";
    else if (action === "markAsUnread") zohoMode = "markAsUnread";
    else if (action === "star") {
      zohoMode = "flagMails";
      zohoPayload.flagid = "important";
    } else if (action === "unstar") {
      zohoMode = "flagMails";
      zohoPayload.flagid = "flag_not_set";
    } else if (action === "moveToFolder" && targetFolderId) {
      zohoMode = "moveMessage";
      zohoPayload.destfolderId = targetFolderId;
    }

    if (zohoMode) {
      callZohoMailApi(db, "/accounts/{accountId}/updatemessage", {
        method: "PUT",
        body: JSON.stringify({ mode: zohoMode, ...zohoPayload })
      }).catch(() => {});
    }
  }

  if (typeof saveDatabase === "function") saveDatabase();
  return { ok: true, updatedCount: messageIds.length, action };
}

/**
 * Cria pasta personalizada (Zoho API + Banco Local)
 */
export async function createWebmailCustomFolder(db, saveDatabase, { name, color = "#6366F1" }) {
  ensureWebmailCollections(db);
  const cleanName = String(name || "").trim();
  if (!cleanName) return { ok: false, error: "Informe o nome da pasta." };

  const folderObj = {
    id: `fld_${Date.now()}_${Math.random().toString(36).substring(2, 5)}`,
    name: cleanName,
    color,
    createdAt: new Date().toISOString()
  };

  const oauthCfg = getZohoOAuthConfig(db);
  if (oauthCfg.isConfigured) {
    const zRes = await callZohoMailApi(db, "/accounts/{accountId}/folders", {
      method: "POST",
      body: JSON.stringify({ folderName: cleanName })
    });
    if (zRes.ok && zRes.data?.folderId) {
      folderObj.zohoFolderId = String(zRes.data.folderId);
    }
  }

  db.emailCustomFolders.push(folderObj);
  if (typeof saveDatabase === "function") saveDatabase();
  return { ok: true, folder: folderObj };
}

/**
 * Cria etiqueta colorida personalizada (Zoho API + Banco Local)
 */
export async function createWebmailLabel(db, saveDatabase, { name, color = "#10B981" }) {
  ensureWebmailCollections(db);
  const cleanName = String(name || "").trim();
  if (!cleanName) return { ok: false, error: "Informe o nome da etiqueta." };

  const labelObj = {
    id: `lbl_${Date.now()}_${Math.random().toString(36).substring(2, 5)}`,
    name: cleanName,
    color,
    system: false,
    createdAt: new Date().toISOString()
  };

  const oauthCfg = getZohoOAuthConfig(db);
  if (oauthCfg.isConfigured) {
    const zRes = await callZohoMailApi(db, "/accounts/{accountId}/labels", {
      method: "POST",
      body: JSON.stringify({ displayName: cleanName, color })
    });
    if (zRes.ok && zRes.data?.labelId) {
      labelObj.zohoLabelId = String(zRes.data.labelId);
    }
  }

  db.emailLabels.push(labelObj);
  if (typeof saveDatabase === "function") saveDatabase();
  return { ok: true, label: labelObj };
}

/**
 * Resumo de status do Zoho OAuth2 + Motor SMTP para a Topbar do Webmail
 */
export function getZohoStatusSummary(db) {
  const oauthCfg = getZohoOAuthConfig(db);
  const smtpCfg = getSmtpConfig(db);
  return {
    oauthConfigured: oauthCfg.isConfigured,
    oauthConnected: Boolean(oauthCfg.isConfigured && zohoTokenCache.accessToken && !zohoTokenCache.lastError),
    accountId: oauthCfg.accountId || zohoTokenCache.accountId || null,
    primaryEmailAddress: zohoTokenCache.primaryEmailAddress || smtpCfg.fromEmail || smtpCfg.user || "reservas@corpflats.com.br",
    dc: oauthCfg.dc || "com",
    lastSyncAt: zohoTokenCache.lastSyncAt,
    lastWebhookAt: zohoTokenCache.lastWebhookAt || db?.settings?.zohoOAuth?.lastWebhookAt || null,
    webhookEndpoint:
      db?.settings?.zohoOAuth?.webhookEndpoint ||
      zohoTokenCache.webhookEndpoint ||
      "https://corpflats.com.br/api/webmail/zoho-webhook",
    lastError: zohoTokenCache.lastError,
    smtpConfigured: smtpCfg.isConfigured,
    smtpHost: smtpCfg.host,
    smtpPort: smtpCfg.port,
    smtpUser: smtpCfg.user,
    fromName: smtpCfg.fromName,
    fromEmail: smtpCfg.fromEmail,
    engineEnabled: db?.settings?.emailSettings?.enabled !== false,
    receptionEmail: db?.settings?.receptionEmail || "soho@promenade.com.br",
    garageEmail: db?.settings?.garageEmail || "promenadesoho@pfbestacionamentos.com.br"
  };
}

/**
 * Gera preview preenchido de um template oficial do CorpFlats para uma reserva selecionada no Compositor
 */
export function buildComposerReservationTemplate(db, { templateKey, reservationId }) {
  const r = reservationId
    ? (db.reservations || []).find(x => String(x.id) === String(reservationId) || x.code === reservationId)
    : null;
  const flat = r
    ? (db.flats || []).find(f => f.id === r.flatId || String(f.number) === String(r.flatNumber))
    : null;

  const receptionEmail = flat?.receptionEmail || db.settings?.receptionEmail || "soho@promenade.com.br";
  const garageEmail = db.settings?.garageEmail || "promenadesoho@pfbestacionamentos.com.br";

  if (!r) {
    if (templateKey === "portaria") {
      return {
        to: receptionEmail,
        subject: "Flat [Número] - [Nome do Hóspede] ([Check-in] a [Check-out])",
        bodyText: "Prezada Recepção / Portaria,\n\nSolicitamos a liberação de entrada e acesso para o hóspede titular referente à estadia informada.\n\nAtenciosamente,\nEquipe CorpFlats",
        bodyHtml: ""
      };
    }
    if (templateKey === "garagem") {
      return {
        to: garageEmail,
        subject: "Flat [Número] - [Nome do Hóspede] ([Check-in] a [Check-out])",
        bodyText: "Prezada Equipe PFB Estacionamentos,\n\nSolicitamos a liberação de entrada e acesso à vaga de garagem para o veículo cadastrado.\n\nAtenciosamente,\nEquipe CorpFlats",
        bodyHtml: ""
      };
    }
    if (templateKey === "hospede_welcome") {
      return {
        to: "",
        subject: "[CONFIRMAÇÃO DE RESERVA] Bem-vindo(a) ao CorpFlats",
        bodyText: "Olá!\n\nSua reserva no CorpFlats está confirmada. Lembre-se de preencher seu Pré-Check-in Digital para liberação rápida na portaria 24h.\n\nAtenciosamente,\nEquipe CorpFlats",
        bodyHtml: ""
      };
    }
    return { to: "", subject: "", bodyText: "", bodyHtml: "" };
  }

  if (templateKey === "portaria") {
    const rendered = renderCheckinConfirmedEmail({ reservation: r, flat, settings: db.settings, db });
    return {
      to: receptionEmail,
      subject: rendered.subject,
      bodyHtml: rendered.bodyHtml,
      bodyText: `Informativo cadastral da reserva #${r.code || r.id} referente ao Flat ${r.flatNumber} (${r.guestName}).`,
      attachReservationDocs: true
    };
  }

  if (templateKey === "garagem") {
    const rendered = renderGarageAuthorizationEmail({ reservation: r, flat, vehicle: r.vehicle, settings: db.settings });
    return {
      to: garageEmail,
      subject: rendered.subject,
      bodyHtml: rendered.bodyHtml,
      bodyText: `Solicitação de liberação de garagem para o Flat ${r.flatNumber} - Hóspede: ${r.guestName}.`,
      attachReservationDocs: false
    };
  }

  if (templateKey === "hospede_welcome") {
    const rendered = renderReservationConfirmationEmail({ reservation: r, flat, settings: db.settings, db });
    return {
      to: r.guestEmail || "",
      subject: rendered.subject,
      bodyHtml: rendered.bodyHtml,
      bodyText: `Olá, ${r.guestName}! Sua reserva #${r.code || r.id} no Flat ${r.flatNumber} está confirmada.`,
      attachReservationDocs: false
    };
  }

  if (templateKey === "acesso_wifi") {
    const rendered = renderAccessInstructionsEmail({ reservation: r, flat, settings: db.settings, db });
    return {
      to: r.guestEmail || "",
      subject: rendered.subject,
      bodyHtml: rendered.bodyHtml,
      bodyText: `Olá, ${r.guestName}! Seguem as instruções de acesso e Wi-Fi para o Flat ${r.flatNumber}.`,
      attachReservationDocs: false
    };
  }

  if (templateKey === "lembrete_checkin") {
    const rendered = renderPreCheckinReminderEmail({ reservation: r, flat, settings: db.settings, db });
    return {
      to: r.guestEmail || "",
      subject: rendered.subject,
      bodyHtml: rendered.bodyHtml,
      bodyText: `Olá, ${r.guestName}! Lembrete de preenchimento da ficha digital para entrada no Flat ${r.flatNumber}.`,
      attachReservationDocs: false
    };
  }

  if (templateKey === "b2b_credenciamento") {
    const agency = (db.agencies || []).find(a => Number(a.id) === Number(r.agencyId));
    const company = (db.companies || []).find(c => Number(c.id) === Number(r.companyId));
    const rendered = renderB2bAgencyCredentialRequestEmail({
      reservation: r,
      flat,
      agency,
      company,
      settings: db.settings,
      db
    });
    const toEmail = resolveB2bCredentialTargetEmail(r, db, "");
    return {
      to: toEmail,
      cc: "",
      subject: rendered.subject,
      bodyHtml: rendered.bodyHtml,
      bodyText: rendered.bodyText,
      attachReservationDocs: false
    };
  }

  return {
    to: r.guestEmail || receptionEmail,
    subject: `Flat ${r.flatNumber} - ${r.guestName} (#${r.code || r.id})`,
    bodyText: `Olá, ${r.guestName}!\n\nReferente à sua reserva #${r.code || r.id} no Flat ${r.flatNumber}:\n\n`,
    bodyHtml: ""
  };
}

/**
 * Converte HTML em texto estruturado preservando quebras de linha de blocos e tabelas
 */
function htmlToStructuredLines(html = "") {
  if (!html) return "";
  return String(html)
    .replace(/<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi, " ")
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, " ")
    .replace(/<head\b[^<]*(?:(?!<\/head>)<[^<]*)*<\/head>/gi, " ")
    .replace(/[\r\n]+/g, " ")
    .replace(/<\/(?:td|th)\s*>\s*<(?:td|th)\b[^>]*>/gi, " : ")
    .replace(/<(?:br|hr)\b[^>]*>/gi, "\n")
    .replace(/<\/(?:tr|p|div|li|h[1-6]|table|section|article)\s*>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/[ \t]+/g, " ")
    .replace(/:\s*:/g, ":")
    .replace(/\n\s*\n+/g, "\n")
    .trim();
}

/**
 * Limpa valor extraído de um campo de voucher B2B removendo rótulos adjacentes na mesma linha
 */
function cleanB2bFieldValue(val = "") {
  return String(val || "")
    .split(/\s*(?:\||;\s+|\s+-\s+(?=(?:Unidade|Filial|Ponto\s+de\s+Venda|Emissor|Agente|Solicitante|Ag[eê\ufffd?]?ncia|Agencia|E-?mail|Telefone|Tel|Fone|Celular|WhatsApp|CNPJ|CPF|Empresa|Centro\s+de\s+Custo|Hotel|Apto|Apartamento|Per[ií]odo|H[oó]spede|Check-?in|Check-?out|Entrada|Sa[ií]da|Tarifa|Di[aá]ria|Valor|Cart[aã]o|Token|RLOC|Localizador)\b))/i)[0]
    .replace(/\s+(?:Status|Confirmad[ao]|Emiss[aã\ufffd?]?o|Unidade(?:\s*[\/\-]?\s*POS)?|Filial|Ponto\s+de\s+Venda|Emissor|Agente|Solicitante|Ag[eê\ufffd?]?ncia|Agencia|E-?mail|Telefone|Tel|Fone|Celular|WhatsApp|CNPJ|CPF|Empresa(?:\s+Cliente)?|Centro\s+de\s+Custo|Hotel|Apto|Apartamento|Reservado\s+para|Per[ií\ufffd?]?odo|H[oó\ufffd?]?spedes?|Hospedes?|Check-?in|Check-?out|Entrada|Sa[ií\ufffd?]?da|Garantia(?:\s+NO\s+SHOW)?|Forma\s+de\s+pagamento|Despesas(?:\s+autorizadas)?|Tarifa|Di[aá\ufffd?]?ria|Valor(?:\s+m[eé\ufffd?]?dio)?|Observa[cç\ufffd?][aã\ufffd?]?o|Cart[aã\ufffd?]?o|Token(?:\s+VCN)?|RLOC|Localizador)\s*[:\-].*$/i, "")
    .replace(/^[:\-\s]+|[:\-\s]+$/g, "")
    .trim();
}

/**
 * Extrai com precisão determinística se um voucher B2B inclui café da manhã ou não.
 * Prioridade:
 *  1. Campos estruturados de Pensão / Regime / Refeição / Meal Plan / Board
 *  2. Campos estruturados explícitos de Café da Manhã / Breakfast
 *  3. Campos estruturados de Tarifa / Plano / Acomodação / Categoria
 *  4. Varredura no corpo (removendo cláusulas condicionais de observação, ex: "CASO A TARIFA NÃO TENHA CAFÉ...")
 */
export function extractB2bBreakfastFromText(fullScan = "") {
  const raw = String(fullScan || "");
  const normText = raw
    .replace(/\r/g, "\n")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");

  const trimInlineFieldVal = (val = "") =>
    String(val || "")
      .split(/\s*(?:\||;\s+)/)[0]
      .replace(/\s{2,}(?:unidade|cnpj|emissor|telefone|fax|e-?mail|para|cidade|data|cliente|hospedes?|check-?in|check-?out|categoria|tipo\s+apto|tarifa|valor|politica|garantia|taxa|observac|pens[a\ufffd?]?o|regime|forma\s+de\s+pagamento|bandeira|cartao|token|despesas|dados|rloc|localizador|periodo|diarias?|noites?|comiss)\b.*$/i, "")
      .replace(/^[:\-\s]+|[:\-\s]+$/g, "")
      .trim();

  const extractFieldValues = (labelRegex) => {
    const out = [];
    const lines = normText.split("\n");
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const matches = [...line.matchAll(labelRegex)];
      for (const m of matches) {
        let val = trimInlineFieldVal(m[1] || "");
        if (/^[_\-=*•]{3,}$/.test(val)) val = "";
        if (!val && i + 1 < lines.length) {
          const nextLine = trimInlineFieldVal(lines[i + 1] || "");
          if (
            nextLine &&
            !/^[_\-=*•]{3,}$/.test(nextLine) &&
            !/^(?:unidade|cnpj|emissor|telefone|fax|e-?mail|para|cidade|data|cliente|hospedes?|check-?in|check-?out|categoria|tipo\s+apto|tarifa|valor|politica|garantia|taxa|observac|forma\s+de\s+pagamento|bandeira|cartao|token|despesas|dados|razao|nome|endereco|cep|rloc|localizador|periodo|diarias?|noites?|comiss)\b/i.test(nextLine) &&
            !/^[A-Za-z][A-Za-z0-9 /\-]{1,28}\s*:\s*\S/.test(nextLine)
          ) {
            val = nextLine;
          }
        }
        out.push(val);
      }
    }
    return out;
  };

  const isExplicitNegativeMealValue = (val) => {
    const v = String(val || "").trim();
    if (!v) return false;
    return (
      /\b(?:sem\s+pens[a\ufffd?]?o|sem\s+caf[e\ufffd?]|s\/\s*caf[e\ufffd?]|s\/\s*cm|s\/\s*pens[a\ufffd?]?o|sem\s+refei[c\ufffd?][a\ufffd?]?o|sem\s+refei[c\ufffd?][o\ufffd?]?es|sem\s+alimenta[c\ufffd?][a\ufffd?]?o|somente\s+hospedagem|apenas\s+hospedagem|s[o\ufffd?]\s+hospedagem|somente\s+di[a\ufffd?]?ria|apenas\s+di[a\ufffd?]?ria|s[o\ufffd?]\s+di[a\ufffd?]?ria|somente\s+acomoda[c\ufffd?][a\ufffd?]?o|apenas\s+acomoda[c\ufffd?][a\ufffd?]?o|somente\s+quarto|apenas\s+quarto|room\s+only|without\s+breakfast|no\s+breakfast|no\s+meal|breakfast\s+not\s+included|not\s+included|nenhum[a]?|none|n[a\ufffd?]?o\s+(?:est[a\ufffd?]\s+)?inclus[oa]|n[a\ufffd?]?o\s+inclu[i\ufffd?]?d[oa]|n[a\ufffd?]?o\s+inclui|n[a\ufffd?]?o\s+cont[e\ufffd?]?m|n[a\ufffd?]?o\s+possui|exclu[i\ufffd?]?d[oa]|por\s+conta\s+do\s+h[o\ufffd?]?spede|cobrad[oa]\s+[a\ufffd?]\s+parte|[a\ufffd?]\s+parte|opcional)\b/i.test(v) ||
      /^(?:n[a\ufffd?]?o|no|n|ro|ep|s\/cm|s\/c|-+|--+|n\/a|n\/d|n\/i)$/i.test(v) ||
      (/(?:^|[\s\-/(])(?:ro|ep|s\/cm|s\/c)(?:$|[\s\-/)])/i.test(v) && !/\b(?:com\s+caf[e\ufffd?]|caf[e\ufffd?]\s+da\s+manh[a\ufffd?]|breakfast|\bbb\b)\b/i.test(v))
    );
  };

  const isExplicitPositiveMealValue = (val) => {
    const v = String(val || "").trim();
    if (!v || isExplicitNegativeMealValue(v)) return false;
    return (
      /\b(?:caf[e\ufffd?](?:\s+da\s+manh[a\ufffd?]?)?|com\s+caf[e\ufffd?]|c\/\s*caf[e\ufffd?]|c\/\s*cm|breakfast|bed\s*(?:&|and)\s*breakfast|meia\s+pens[a\ufffd?]?o|pens[a\ufffd?]?o\s+completa|half\s+board|full\s+board|all\s+inclusive|inclus[oa]|inclu[i\ufffd?]?d[oa]|inclui|included|cortesia|sim|yes)\b/i.test(v) ||
      /^(?:s|bb|b&b|cp|mp|pc|hb|fb|ai|c\/cm|c\/c)$/i.test(v) ||
      /(?:^|[\s\-/(])(?:bb|b&b|cp)(?:$|[\s\-/)])/i.test(v)
    );
  };

  // 1. Prioridade máxima: Pensão / Regime / Regime Alimentar / Refeição / Meal Plan / Board
  const pensaoValues = extractFieldValues(
    /(?:^|[|;•]|\s{2,})\s*(?:pens[a\ufffd?]?o|regime(?:\s+(?:de\s+)?alimenta[c\ufffd?][a\ufffd?]?o|\s+alimentar)?|refei[c\ufffd?][a\ufffd?]?o|refei[c\ufffd?][o\ufffd?]?es|alimenta[c\ufffd?][a\ufffd?]?o|meal\s*plan|board(?:\s+basis)?)\s*[:\-]+\s*([^\n|;]*)/gi
  );
  for (const val of pensaoValues) {
    if (!val) continue;
    if (isExplicitNegativeMealValue(val)) {
      return { hasBreakfast: false, _explicitBreakfast: true, _breakfastSource: "pensao_field" };
    }
    if (isExplicitPositiveMealValue(val)) {
      return { hasBreakfast: true, _explicitBreakfast: true, _breakfastSource: "pensao_field" };
    }
  }

  // 2. Campo explícito "Café da Manhã:" / "Breakfast:"
  const cafeValues = extractFieldValues(
    /(?:^|[|;•]|\s{2,})\s*(?:caf[e\ufffd?]?\s+da\s+manh[a\ufffd?]?|caf[e\ufffd?]|breakfast)\s*[:\-]+\s*([^\n|;]*)/gi
  );
  for (const val of cafeValues) {
    if (!val) continue;
    if (isExplicitNegativeMealValue(val)) {
      return { hasBreakfast: false, _explicitBreakfast: true, _breakfastSource: "cafe_field" };
    }
    if (isExplicitPositiveMealValue(val)) {
      return { hasBreakfast: true, _explicitBreakfast: true, _breakfastSource: "cafe_field" };
    }
  }

  // 3. Campo de Tarifa / Plano / Categoria / Acomodação / Quarto
  const tarifaValues = extractFieldValues(
    /(?:^|[|;•]|\s{2,})\s*(?:tarifa|plano(?:\s+tarif[a\ufffd?]?rio|\s+de\s+tarifa)?|rate\s*plan|tipo\s+(?:de\s+)?tarifa|descri[c\ufffd?][a\ufffd?]?o\s+da\s+tarifa|categoria|acomoda[c\ufffd?][a\ufffd?]?o|quarto|room\s*type)\s*[:\-]+\s*([^\n|;]*)/gi
  );
  for (const val of tarifaValues) {
    if (!val) continue;
    if (/^(?:r\$|brl|\$)?\s*[\d.,]+/i.test(val)) continue;
    if (
      /\b(?:sem\s+caf[e\ufffd?]|s\/\s*caf[e\ufffd?]|s\/\s*cm|sem\s+pens[a\ufffd?]?o|sem\s+refei[c\ufffd?]|somente\s+hospedagem|apenas\s+hospedagem|s[o\ufffd?]\s+hospedagem|somente\s+di[a\ufffd?]?ria|apenas\s+di[a\ufffd?]?ria|s[o\ufffd?]\s+di[a\ufffd?]?ria|somente\s+acomoda[c\ufffd?][a\ufffd?]?o|apenas\s+acomoda[c\ufffd?][a\ufffd?]?o|somente\s+quarto|apenas\s+quarto|room\s+only|without\s+breakfast|no\s+breakfast|caf[e\ufffd?](?:\s+da\s+manh[a\ufffd?]?)?\s+n[a\ufffd?]?o\s+inclus[oa]|n[a\ufffd?]?o\s+inclui\s+caf[e\ufffd?])\b/i.test(val) ||
      /(?:^|[\s\-/(])(?:ro|ep|s\/cm|s\/c)(?:$|[\s\-/)])/i.test(val)
    ) {
      return { hasBreakfast: false, _explicitBreakfast: true, _breakfastSource: "tarifa_field" };
    }
    if (
      /\b(?:com\s+caf[e\ufffd?]|c\/\s*caf[e\ufffd?]|c\/\s*cm|caf[e\ufffd?](?:\s+da\s+manh[a\ufffd?]?)?\s+inclus[oa]|caf[e\ufffd?]\s+da\s+manh[a\ufffd?]|with\s+breakfast|breakfast\s+included|bed\s*(?:&|and)\s*breakfast)\b/i.test(val) ||
      /(?:^|[\s\-/(])(?:bb|b&b|c\/cm|c\/c)(?:$|[\s\-/)])/i.test(val)
    ) {
      return { hasBreakfast: true, _explicitBreakfast: true, _breakfastSource: "tarifa_field" };
    }
  }

  // Se o documento tem explicitamente o rótulo "Pensão:" vazio (e nenhuma tarifa disse COM CAFE), trata como Sem Café
  if (pensaoValues.length > 0 && pensaoValues.every(v => !v)) {
    return { hasBreakfast: false, _explicitBreakfast: true, _breakfastSource: "pensao_empty" };
  }

  // 4. Varredura no corpo completo — remove cláusulas condicionais de observação
  //    (ex: "CASO A TARIFA NAO TENHA CAFE DA MANHA INCLUSO DEBITRA NO CARTAO VCN")
  const bodyWithoutConditionals = normText
    .replace(/\b(?:caso|se)\s+(?:a\s+tarifa|o\s+hotel|a\s+reserva|esta\s+reserva)?[^\n.]{0,80}?(?:caf[e\ufffd?]|breakfast|pens[a\ufffd?]?o)[^\n.]*/gi, " ")
    .replace(/\bse\s+n[a\ufffd?]?o\s+(?:tiver|houver|incluir|possuir)[^\n.]{0,60}?(?:caf[e\ufffd?]|breakfast)[^\n.]*/gi, " ");

  const hasBodyNegative = /\b(?:sem\s+caf[e\ufffd?]|s\/\s*caf[e\ufffd?]|s\/\s*cm|sem\s+pens[a\ufffd?]?o|s\/\s*pens[a\ufffd?]?o|sem\s+refei[c\ufffd?][a\ufffd?]?o|sem\s+refei[c\ufffd?][o\ufffd?]?es|somente\s+hospedagem|apenas\s+hospedagem|s[o\ufffd?]\s+hospedagem|somente\s+acomoda[c\ufffd?][a\ufffd?]?o|apenas\s+acomoda[c\ufffd?][a\ufffd?]?o|somente\s+quarto|apenas\s+quarto|room\s+only|without\s+breakfast|no\s+breakfast|breakfast\s+not\s+included|caf[e\ufffd?](?:\s+da\s+manh[a\ufffd?]?)?\s+n[a\ufffd?]?o\s+(?:est[a\ufffd?]\s+)?inclus[oa]|caf[e\ufffd?](?:\s+da\s+manh[a\ufffd?]?)?\s+n[a\ufffd?]?o\s+inclu[i\ufffd?]?d[oa]|n[a\ufffd?]?o\s+inclui\s+caf[e\ufffd?]|n[a\ufffd?]?o\s+cont[e\ufffd?]?m\s+caf[e\ufffd?]|n[a\ufffd?]?o\s+possui\s+caf[e\ufffd?]|sem\s+inclus[a\ufffd?]?o\s+de\s+caf[e\ufffd?]|caf[e\ufffd?](?:\s+da\s+manh[a\ufffd?]?)?\s+(?:cobrad[oa]\s+)?[a\ufffd?]\s+parte|caf[e\ufffd?](?:\s+da\s+manh[a\ufffd?]?)?\s+por\s+conta\s+do\s+h[o\ufffd?]?spede)\b/i.test(bodyWithoutConditionals);

  if (hasBodyNegative) {
    return { hasBreakfast: false, _explicitBreakfast: true, _breakfastSource: "body_negative" };
  }

  const hasBodyPositive = /\b(?:com\s+caf[e\ufffd?]|c\/\s*caf[e\ufffd?]|c\/\s*cm|caf[e\ufffd?](?:\s+da\s+manh[a\ufffd?]?)?\s+(?:est[a\ufffd?]\s+)?inclus[oa]|caf[e\ufffd?](?:\s+da\s+manh[a\ufffd?]?)?\s+inclu[i\ufffd?]?d[oa]|inclui\s+caf[e\ufffd?]|contempla\s+caf[e\ufffd?]|with\s+breakfast|breakfast\s+included|bed\s*(?:&|and)\s*breakfast)\b/i.test(bodyWithoutConditionals);

  if (hasBodyPositive) {
    return { hasBreakfast: true, _explicitBreakfast: true, _breakfastSource: "body_positive" };
  }

  return { hasBreakfast: true, _explicitBreakfast: false, _breakfastSource: "default_unspecified" };
}

function parseB2bMoney(raw = "") {
  const s = String(raw || "").trim();
  if (!s) return 0;
  if (s.includes(".") && s.includes(",")) {
    return Number(s.replace(/\./g, "").replace(",", ".")) || 0;
  }
  if (s.includes(",")) {
    return Number(s.replace(",", ".")) || 0;
  }
  return Number(s) || 0;
}

/**
 * Faz o parse de um e-mail ou voucher PDF/HTML da B2B Reservas (BOOKING_WS e OTA_WS)
 * extraindo os dados das 4 pontas (B2B + Agência + Empresa + Hóspede), Cartão Virtual VCN,
 * Comissão, Centro de Custo e Regra de Nota Fiscal.
 * Aceita objeto `{ rawText, text, htmlText, html, subject }` ou argumentos posicionais `(rawText, htmlText, subject)`.
 */
function isNonAgencySystemEmailAddress(email = "") {
  const e = String(email || "").trim().toLowerCase();
  if (!e || !e.includes("@")) return true;
  return (
    e.includes("corpflats.com.br") ||
    e.includes("promenade.com.br") ||
    e.includes("b2breservas.com.br") ||
    e.includes("omnibees.com") ||
    e.includes("booking.com") ||
    e.includes("airbnb.com") ||
    e.includes("expedia.com") ||
    e.includes("decolar.com") ||
    e.includes("channex.io") ||
    e.includes("zoho.com") ||
    e.startsWith("no-reply@") ||
    e.startsWith("noreply@") ||
    e.startsWith("nao-responda@") ||
    e.startsWith("mailer-daemon@")
  );
}

function extractHeaderAgencyEmails(...headerValues) {
  const out = [];
  const seen = new Set();
  for (const val of headerValues) {
    if (!val) continue;
    const matches = String(val).match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g) || [];
    for (const m of matches) {
      const clean = m.trim().toLowerCase();
      if (isNonAgencySystemEmailAddress(clean)) continue;
      if (isPureBillingMailbox(clean)) continue;
      if (!seen.has(clean)) {
        seen.add(clean);
        out.push(clean);
      }
    }
  }
  return out;
}

/**
 * Identifica caixas de e-mail exclusivas de Nota Fiscal, Faturamento ou Conciliação,
 * que NUNCA devem receber solicitações de dados do hóspede (/credenciamento).
 */
export function isPureBillingMailbox(email = "") {
  const clean = String(email || "").trim().toLowerCase();
  if (!clean || !clean.includes("@")) return false;
  if (clean.endsWith("@b2breservas.com.br")) return true;
  const localPart = clean.split("@")[0] || "";
  return /^(?:conciliacao|faturamento|faturamentodpr|nf|nfe|nfse|notafiscal|notas?fiscais|nfebimbo[a-z0-9_.-]*|fiscal|financeiro|contasapagar|cobranca|envionf|envionotas|recebimentonf)(?:$|[._\-0-9])/i.test(
    localPart
  );
}

/**
 * Resolve de forma determinística e isolada o destinatário do e-mail de Credenciamento do Hóspede B2B.
 * REGRA DE OURO: Envia EXCLUSIVAMENTE ao e-mail do Solicitante ("Reservado por" / Emissor).
 * NUNCA faz fallback nem cópia (CC) para E-mails de Envio da NFS-e, Faturamento ou Conciliação.
 */
export function resolveB2bCredentialTargetEmail(reservation, db = null, explicitToEmail = "") {
  if (!reservation) return "";
  const cleanDigits = v => String(v || "").replace(/\D/g, "");
  const resAgCnpj = cleanDigits(reservation.agencyCnpj);
  const resAgNameLower = String(reservation.agencyTradeName || reservation.agencyName || "").trim().toLowerCase();
  const linkedAgency = Array.isArray(db?.agencies)
    ? db.agencies.find(a => {
        if (!a) return false;
        if (reservation.agencyId && String(a.id) === String(reservation.agencyId)) return true;
        if (resAgCnpj && resAgCnpj.length === 14 && cleanDigits(a.cnpj) === resAgCnpj) return true;
        if (
          resAgNameLower &&
          (String(a.tradeName || "").trim().toLowerCase() === resAgNameLower ||
            String(a.corporateName || "").trim().toLowerCase() === resAgNameLower)
        ) {
          return true;
        }
        return false;
      })
    : null;
  const resCompCnpj = cleanDigits(reservation.companyCnpj);
  const linkedCompany = Array.isArray(db?.companies)
    ? db.companies.find(c => {
        if (!c) return false;
        if (reservation.companyId && String(c.id) === String(reservation.companyId)) return true;
        if (resCompCnpj && resCompCnpj.length === 14 && cleanDigits(c.cnpj) === resCompCnpj) return true;
        return false;
      })
    : null;

  const norm = v => String(v || "").trim().toLowerCase();
  const explicitRequesterEmails = new Set(
    [reservation.agencyAgentEmail, reservation.requesterInfo?.email, reservation.requesterEmail]
      .map(norm)
      .filter(e => e && e.includes("@") && !isNonAgencySystemEmailAddress(e) && !isPureBillingMailbox(e))
  );

  const nfForbiddenSet = new Set(
    [
      ...(Array.isArray(reservation.nfDeliveryEmails) ? reservation.nfDeliveryEmails : []),
      linkedCompany?.financialEmail,
      linkedCompany?.emailFinanceiro,
      linkedCompany?.email
    ]
      .map(norm)
      .filter(Boolean)
  );

  const agFinancialNorm = norm(linkedAgency?.financialEmail || linkedAgency?.emailFinanceiro || "");

  const isAllowedSolicitanteEmail = (rawCand, { isFallbackCrm = false } = {}) => {
    const c = norm(rawCand);
    if (!c || !c.includes("@")) return false;
    if (isNonAgencySystemEmailAddress(c)) return false;
    if (isPureBillingMailbox(c)) return false;
    // Se estiver na lista de NF/empresa e NÃO for o e-mail explícito do solicitante na reserva, bloqueia!
    if (nfForbiddenSet.has(c) && !explicitRequesterEmails.has(c)) return false;
    if (isFallbackCrm) {
      if (nfForbiddenSet.has(c)) return false;
      // Se o e-mail operacional da agência for idêntico ao e-mail financeiro/documentação e não estiver salvo na reserva, bloqueia se houver e-mail financeiro dedicado distinto nos agentes
      if (agFinancialNorm && c === agFinancialNorm && /^atendimentonacional@/i.test(c)) return false;
    }
    return true;
  };

  if (explicitToEmail && isAllowedSolicitanteEmail(explicitToEmail)) {
    return norm(explicitToEmail);
  }

  for (const primary of [
    reservation.agencyAgentEmail,
    reservation.requesterInfo?.email,
    reservation.requesterEmail
  ]) {
    if (isAllowedSolicitanteEmail(primary)) {
      return norm(primary);
    }
  }

  // Fallback único permitido: e-mail operacional da agência no CRM (desde que NÃO seja financeiro/NF/conciliação)
  if (linkedAgency?.email && isAllowedSolicitanteEmail(linkedAgency.email, { isFallbackCrm: true })) {
    return norm(linkedAgency.email);
  }

  return "";
}

/**
 * Emite alerta imediato e deduplicado ao WhatsApp do gestor quando uma reserva B2B
 * entra sem e-mail do solicitante (e sem contato do hóspede) ou sem e-mail de envio da NFS-e,
 * evitando qualquer chute/invenção de endereço de e-mail.
 */
export async function notifyManagerB2bMissingDataAlert(db, reservation, missingFields = []) {
  if (!db || !reservation || !Array.isArray(missingFields) || missingFields.length === 0) {
    return { alerted: false };
  }
  const key = String(
    reservation.code || reservation.b2bReservationNumber || reservation.externalReservationNumber || reservation.id || ""
  )
    .trim()
    .toUpperCase();
  if (!key) return { alerted: false };

  if (!Array.isArray(db.processedB2bMissingDataAlerts)) db.processedB2bMissingDataAlerts = [];
  if (!Array.isArray(db.b2bMissingDataAlerts)) db.b2bMissingDataAlerts = [];

  const dedupeSig = `${key}:${missingFields.slice().sort().join(",")}`;
  if (db.processedB2bMissingDataAlerts.includes(dedupeSig)) {
    return { alerted: false, deduplicated: true };
  }
  db.processedB2bMissingDataAlerts.unshift(dedupeSig);
  if (db.processedB2bMissingDataAlerts.length > 500) {
    db.processedB2bMissingDataAlerts.length = 500;
  }

  const summaryMsg =
    `⚠️ * Revisão Manual B2B Necessária (${reservation.code || `#${reservation.b2bReservationNumber}`})*\n` +
    `Hóspede: *${reservation.guestName || "Não informado"}*\n` +
    `Período: ${reservation.checkinDate || "?"} a ${reservation.checkoutDate || "?"} (Flat ${reservation.flatNumber || "?"})\n` +
    `Agência / Empresa: ${reservation.agencyTradeName || reservation.agencyName || "—"} / ${reservation.companyName || "—"}\n` +
    `Campos ausentes no voucher: *${missingFields.join(", ")}*\n` +
    `A reserva foi confirmada no mapa para bloquear o flat, e o disparo automático foi retido com segurança (nenhum e-mail foi inventado).`;

  const alertRecord = {
    id: `b2b_missing_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    reservationCode: reservation.code || "",
    b2bReservationNumber: reservation.b2bReservationNumber || "",
    guestName: reservation.guestName || "",
    missingFields,
    message: summaryMsg,
    createdAt: new Date().toISOString(),
    whatsappSent: false
  };
  db.b2bMissingDataAlerts.unshift(alertRecord);
  if (db.b2bMissingDataAlerts.length > 200) {
    db.b2bMissingDataAlerts.length = 200;
  }

  const zapiReady = Boolean(
    db?.zapiConfig?.instanceId &&
    db?.zapiConfig?.token &&
    process.env.NODE_ENV !== "test"
  );
  if (zapiReady) {
    try {
      const managerPhone = resolveB2bManagerWhatsApp(db);
      if (managerPhone) {
        await sendZapiMessage(db.zapiConfig || {}, {
          phone: managerPhone,
          message: summaryMsg,
          channelId: "ai_agent",
          recipientRole: "developer",
          isAdminAlert: true,
          bypassTestMode: true,
          triggerEvent: "b2b_missing_data_manager_alert",
          db
        });
        alertRecord.whatsappSent = true;
      }
    } catch (err) {
      console.warn("[B2B Missing Data Alert] Falha ao enviar alerta WhatsApp ao gestor:", err?.message || err);
    }
  }

  return { alerted: true, alertRecord };
}

function formatB2bCnpjValue(str = "") {
  const digits = String(str || "").replace(/\D/g, "");
  if (digits.length === 14) {
    return `${digits.slice(0, 2)}.${digits.slice(2, 5)}.${digits.slice(5, 8)}/${digits.slice(8, 12)}-${digits.slice(12, 14)}`;
  }
  return str ? String(str).trim() : "";
}

function collectB2bExcludedPhoneDigits(scanText = "", reservationNumber = "") {
  const excluded = new Set();
  const text = String(scanText || "");
  if (reservationNumber) {
    const rd = String(reservationNumber).replace(/\D/g, "");
    if (rd.length >= 6) excluded.add(rd);
  }
  for (const m of text.matchAll(/\b\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}\b/g)) {
    const d = m[0].replace(/\D/g, "");
    if (d.length === 14) excluded.add(d);
  }
  for (const m of text.matchAll(/(?:CNPJ(?:\s*\/\s*CPF)?|CPF\s*\/\s*CNPJ)\s*[:\-\n]*\s*(\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2})/gi)) {
    const d = m[1].replace(/\D/g, "");
    if (d.length === 14) excluded.add(d);
  }
  for (const m of text.matchAll(/(?<!\d)(\d{14})(?!\d)/g)) {
    excluded.add(m[1]);
  }
  return excluded;
}

function isContaminatedPhoneDigits(rawDigits = "", excludeDigitsSet = new Set()) {
  const d = String(rawDigits || "").replace(/\D/g, "");
  if (!d) return true;
  if (d.length === 14) return true;
  for (const ex of excludeDigitsSet) {
    if (!ex) continue;
    if (d === ex) return true;
    if (ex.length === 14 && d.length >= 8 && ex.includes(d)) return true;
    if (d.length >= 12 && ex.length >= 10 && d.includes(ex)) return true;
  }
  return false;
}

function normalizeAndValidateB2bPhone(rawStr = "", excludeDigitsSet = new Set()) {
  const cleaned = String(rawStr || "")
    .replace(/[^\d+()-\s/.]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return "";

  const segments = cleaned
    .split(/\s*(?:\/|\be\b)\s*/i)
    .map(s => s.trim())
    .filter(Boolean);

  const formattedList = [];
  const seenDigits = new Set();

  for (const seg of segments) {
    const rawDigits = seg.replace(/\D/g, "");
    if (rawDigits.length < 10 || rawDigits.length > 13) continue;
    if (isContaminatedPhoneDigits(rawDigits, excludeDigitsSet)) continue;

    let d = rawDigits;
    if ((d.length === 12 || d.length === 13) && d.startsWith("55")) {
      d = d.slice(2);
    }
    if ((d.length === 11 || d.length === 12) && d.startsWith("0")) {
      d = d.slice(1);
    }
    if (d.length !== 10 && d.length !== 11) continue;
    if (isContaminatedPhoneDigits(d, excludeDigitsSet)) continue;
    if (!/^[1-9][1-9]/.test(d)) continue;
    if (d.length === 11 && d[2] !== "9") continue;

    if (seenDigits.has(d)) continue;
    seenDigits.add(d);

    const formatted =
      d.length === 11
        ? `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7, 11)}`
        : `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6, 10)}`;
    formattedList.push(formatted);
  }

  return formattedList.join(" / ");
}

function extractB2bPhoneFromText(text = "", { excludeDigitsSet = new Set(), allowUnlabeled = false } = {}) {
  const src = String(text || "");
  if (!src) return "";

  // 1. Telefone explicitamente rotulado (suporta mesma linha ou linha seguinte, e 10-11 dígitos crus ex: "Telefone: 1122734343")
  const labeledPhoneRe =
    /(?:Telefone|Tel\.?|Fone|Celular|WhatsApp|Contato)\s*[:\-\n]+\s*((?:\+?55\s*)?(?:\(?0?\d{2}\)?[\s.-]*)?(?:9\s*)?\d{4,5}[\s.-]?\d{4}(?:\s*[/e]\s*(?:\+?55\s*)?(?:\(?0?\d{2}\)?[\s.-]*)?(?:9\s*)?\d{4,5}[\s.-]?\d{4})?)(?!\d)/gi;
  for (const m of src.matchAll(labeledPhoneRe)) {
    const norm = normalizeAndValidateB2bPhone(m[1], excludeDigitsSet);
    if (norm) return norm;
  }

  if (!allowUnlabeled) return "";

  // 2. Telefone sem rótulo (com fronteira estrita de dígitos para jamais cortar pedaço de CNPJ)
  const unlabeledRe =
    /(?<!\d)((?:\+?55\s*)?(?:\(?0?[1-9][1-9]\)?[\s.-]*)?(?:9\s*)?\d{4,5}[\s.-]?\d{4}(?:\s*[/e]\s*(?:\+?55\s*)?(?:\(?0?[1-9][1-9]\)?[\s.-]*)?(?:9\s*)?\d{4,5}[\s.-]?\d{4})?)(?!\d)/gi;
  for (const m of src.matchAll(unlabeledRe)) {
    const startIdx = m.index || 0;
    const prefix = src.slice(Math.max(0, startIdx - 24), startIdx);
    if (/(?:CNPJ|CPF|CEP|Reserva|Cliente\s*Id|Token|RLOC|Pedido|Emiss[aã]o)\s*[:\-\n\s]*$/i.test(prefix)) {
      continue;
    }
    const norm = normalizeAndValidateB2bPhone(m[1], excludeDigitsSet);
    if (norm) return norm;
  }

  return "";
}

/**
 * Extrai valor de campo rotulado em um bloco (suporta "Rótulo: Valor" na mesma linha ou "Rótulo:\nValor" na linha seguinte).
 */
function extractLabeledBlockField(blockText = "", labelRegexSource = "", { rejectValueRe = null } = {}) {
  const src = String(blockText || "");
  if (!src || !labelRegexSource) return "";

  const pureLabelRe =
    /^(?:Emissor(?:\(a\))?|E-?mail|Telefone|Tel\.?|Fone|Celular|WhatsApp|Contato|Ag[eê\ufffd?]?ncia|Agencia|Ponto\s+de\s+venda|Unidade(?:\s*[\/\-]?\s*POS)?|Filial|CNPJ|CPF|Nome|Solicitante|Agente|Consultor(?:\(a\))?|Atendente|Reservado\s+(?:por|para)|Dados|Instru[cç][oõ\ufffd?]?es)$/i;

  // 1. Mesma linha: "Rótulo: Valor"
  const sameLineRe = new RegExp(`(?:^|[\\n\\s])${labelRegexSource}\\s*[:\\-]+[^\\S\\r\\n]*([^\\r\\n]+)`, "gi");
  for (const m of src.matchAll(sameLineRe)) {
    const cand = cleanB2bFieldValue(m[1] || "");
    if (!cand || pureLabelRe.test(cand)) continue;
    if (rejectValueRe && rejectValueRe.test(cand)) continue;
    return cand;
  }

  // 2. Linha seguinte: "Rótulo:\nValor"
  const nextLineRe = new RegExp(`(?:^|\\n)[^\\S\\r\\n]*${labelRegexSource}\\s*[:\\-]*[^\\S\\r\\n]*\\n+[^\\S\\r\\n]*([^\\r\\n]+)`, "gi");
  for (const m of src.matchAll(nextLineRe)) {
    const rawNext = String(m[1] || "").trim();
    if (!rawNext || /:\s*$/.test(rawNext)) continue;
    const cand = cleanB2bFieldValue(rawNext);
    if (!cand || pureLabelRe.test(cand)) continue;
    if (rejectValueRe && rejectValueRe.test(cand)) continue;
    return cand;
  }

  return "";
}

/**
 * Extrai dados específicos da seção "Reservado por" (Nome/Emissor, E-mail, Telefone, Agência, Ponto de venda e CNPJ)
 * em qualquer formato de voucher B2B Reservas (clássico, novo layout em card/fieldset, tabela HTML ou PDF multilinhas).
 * Varre TODAS as ocorrências de "Reservado por" e prioriza o bloco mais completo (ex: PDF anexado vs corpo parcial).
 */
function extractReservadoPorInfo(fullScan = "", { excludeDigitsSet = new Set() } = {}) {
  const empty = { name: "", email: "", phone: "", agencyName: "", agencyPosUnit: "", agencyCnpj: "" };
  if (!fullScan) return empty;

  const stopSectionRe =
    /^(?:Reservado\s+para\b|Dados\s+da\s+hospedagem\b|Observa[cç][oõ\ufffd?]?es|Pol[ií\ufffd?]?tica|Garantia|Forma\s+de\s+[Pp]agamento|Dados\s+para|Instru[cç][oõ\ufffd?]?es|Para\s*:|H[oó\ufffd?]?spedes?|Per[ií\ufffd?]?odo|Check-?in|Check-?out|Valor|Tarifa|Di[aá\ufffd?]?ria|Comiss[aã\ufffd?]?o|Powered\s+by|_{4,})/i;

  const isTechPlaceholder = (val = "") =>
    /^(?:sistema[_\s-]*integrador|integrador|b2b[_\s-]*reservas|portal[_\s-]*b2b|ota[_\s-]*ws|booking[_\s-]*ws|n\/?a|nao\s+informado|não\s+informado|-+)$/i.test(
      String(val || "").trim()
    );

  const parseSingleBlock = (rawBlockText = "") => {
    const out = { name: "", email: "", phone: "", agencyName: "", agencyPosUnit: "", agencyCnpj: "" };
    // Corta caso "Reservado para" apareça inline na mesma linha
    const trimmedInline = String(rawBlockText || "").split(/\bReservado\s+para\b/i)[0] || "";
    const rawLines = trimmedInline
      .split(/\n/)
      .map(l => l.trim())
      .filter(Boolean);

    const relevantLines = [];
    for (let idx = 0; idx < rawLines.length; idx++) {
      const ln = rawLines[idx];
      if (idx > 0 && stopSectionRe.test(ln)) break;
      if (idx === 0 && /^Reservado\s+para\b/i.test(ln)) break;
      relevantLines.push(ln);
    }

    const blockText = relevantLines.join("\n");
    if (!blockText) return out;

    const localExcluded = new Set(excludeDigitsSet);
    const cnpjRaw =
      extractLabeledBlockField(blockText, "CNPJ(?:\\s*\\/\\s*CPF)?") ||
      (blockText.match(/\b(\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2})\b/)?.[1] || "");
    const cnpjDigits = String(cnpjRaw || "").replace(/\D/g, "");
    if (cnpjDigits.length === 14) {
      out.agencyCnpj = formatB2bCnpjValue(cnpjDigits);
      localExcluded.add(cnpjDigits);
    }

    // E-mail explícito ou solto dentro do bloco "Reservado por"
    const labeledEmail = extractLabeledBlockField(blockText, "E-?mail");
    const emailCandidates = [
      ...(labeledEmail ? (labeledEmail.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g) || []) : []),
      ...(blockText.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g) || [])
    ];
    const validEmail = emailCandidates
      .map(e => e.trim().toLowerCase())
      .find(e => !isNonAgencySystemEmailAddress(e) && !isPureBillingMailbox(e));
    if (validEmail) {
      out.email = validEmail;
    }

    // Telefone rotulado ou não-rotulado dentro do bloco (blindado contra CNPJ)
    out.phone = extractB2bPhoneFromText(blockText, {
      excludeDigitsSet: localExcluded,
      allowUnlabeled: true
    });

    // Agência e Ponto de venda no bloco "Reservado por" (novo layout B2B Reservas)
    const agCand = extractLabeledBlockField(blockText, "Ag[eê\\ufffd?]?ncia(?:\\s+(?:Solicitante|de\\s+Viagens|Emissora))?", {
      rejectValueRe: /@/
    });
    if (agCand && !isTechPlaceholder(agCand)) {
      out.agencyName = agCand;
    }

    const posCand = extractLabeledBlockField(blockText, "(?:Ponto\\s+de\\s+venda|Unidade(?:\\s*[\\/\\-]?\\s*POS)?|Filial)", {
      rejectValueRe: /@/
    });
    if (posCand) {
      out.agencyPosUnit = posCand;
    }

    // Nome do Emissor / Solicitante (prioriza rótulo explícito "Emissor:", "Solicitante:", "Nome:", etc. na mesma linha ou linha seguinte)
    const labeledName = extractLabeledBlockField(
      blockText,
      "(?:Emissor(?:\\(a\\))?|Solicitante|Agente(?:\\s+Emissor)?|Consultor(?:\\(a\\))?|Atendente|Nome)",
      { rejectValueRe: /@|^\d+$/ }
    );
    if (labeledName && (!out.agencyName || labeledName.toLowerCase() !== out.agencyName.toLowerCase())) {
      out.name = labeledName;
    }

    // Fallback para formato clássico ("Reservado por: João Silva\nEmail: ...") sem rótulo Emissor:
    if (!out.name) {
      const skipLabeledValues = new Set(
        [out.agencyName, out.agencyPosUnit, out.agencyCnpj, cnpjDigits]
          .filter(Boolean)
          .map(s => String(s).trim().toLowerCase())
      );
      for (const ln of relevantLines) {
        if (/^(?:Ag[eê\ufffd?]?ncia|Agencia|Ponto\s+de\s+venda|Unidade|Filial|CNPJ|CPF|E-?mail|Telefone|Tel\.?|Fone|Celular|WhatsApp)\s*[:\-]/i.test(ln)) {
          continue;
        }
        const cleaned = cleanB2bFieldValue(
          ln
            .replace(/^(?:Emissor(?:\(a\))?|Nome|Solicitante|Consultor(?:\(a\))?|Agente|Atendente)\s*[:\-]+\s*/i, "")
            .replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, "")
            .replace(/(?:E-?mail|Telefone|Tel\.?|Fone|Celular|WhatsApp|Ag[eê\ufffd?]?ncia|Agencia|Ponto\s+de\s+venda|CNPJ|CPF)\s*[:\-]*.*/i, "")
            .replace(/(?<!\d)(?:\+?55\s*)?(?:\(?0?\d{2}\)?[\s.-]*)?(?:9\s*)?\d{4,5}[\s.-]?\d{4}(?!\d).*$/, "")
            .replace(/^[:\-\s|/]+|[:\-\s|/]+$/g, "")
        );
        if (
          cleaned &&
          cleaned.length >= 2 &&
          !cleaned.includes("@") &&
          !/^\d[\d.\-/\s]*$/.test(cleaned) &&
          !skipLabeledValues.has(cleaned.toLowerCase()) &&
          !/^(?:Emissor|E-?mail|Telefone|Tel\.?|Fone|CNPJ|CPF|Nome|Ag[eê\ufffd?]?ncia|Agencia|Ponto\s+de\s+venda|Unidade|Filial|Dados|Instru[cç][oõ]es)$/i.test(cleaned)
        ) {
          out.name = cleaned;
          break;
        }
      }
    }

    return out;
  };

  const candidates = [];
  const lineStartRe = /(?:^|\n)[^\S\r\n]*Reservado\s+por\b[^\S\r\n]*[:\-]?[^\S\r\n]*([^\r\n]*(?:\n[^\r\n]+){0,24})/gi;
  for (const m of fullScan.matchAll(lineStartRe)) {
    candidates.push(parseSingleBlock(m[1]));
  }
  if (candidates.length === 0) {
    const inlineRe = /\bReservado\s+por\b[^\S\r\n]*[:\-]?[^\S\r\n]*([^\r\n]*(?:\n[^\r\n]+){0,24})/gi;
    for (const m of fullScan.matchAll(inlineRe)) {
      candidates.push(parseSingleBlock(m[1]));
    }
  }
  if (candidates.length === 0) return empty;

  const scoreCandidate = (c) =>
    (c.email ? 4 : 0) +
    (c.phone ? 4 : 0) +
    (c.name ? 2 : 0) +
    (c.agencyName ? 1 : 0) +
    (c.agencyCnpj ? 1 : 0) +
    (c.agencyPosUnit ? 1 : 0);

  candidates.sort((a, b) => scoreCandidate(b) - scoreCandidate(a));

  const merged = { ...empty };
  for (const c of candidates) {
    if (!merged.name && c.name) merged.name = c.name;
    if (!merged.email && c.email) merged.email = c.email;
    if (!merged.phone && c.phone) merged.phone = c.phone;
    if (!merged.agencyName && c.agencyName) merged.agencyName = c.agencyName;
    if (!merged.agencyPosUnit && c.agencyPosUnit) merged.agencyPosUnit = c.agencyPosUnit;
    if (!merged.agencyCnpj && c.agencyCnpj) merged.agencyCnpj = c.agencyCnpj;
  }

  return merged;
}

const KNOWN_CITY_UF_IBGE = {
  "SAO PAULO": { city: "São Paulo", uf: "SP", ibge: "3550308", cepPrefix: "0" },
  "CAMPINAS": { city: "Campinas", uf: "SP", ibge: "3509502", cepPrefix: "1" },
  "BARUERI": { city: "Barueri", uf: "SP", ibge: "3505708", cepPrefix: "0" },
  "OSASCO": { city: "Osasco", uf: "SP", ibge: "3534401", cepPrefix: "0" },
  "SANTO ANDRE": { city: "Santo André", uf: "SP", ibge: "3547809", cepPrefix: "0" },
  "SAO BERNARDO DO CAMPO": { city: "São Bernardo do Campo", uf: "SP", ibge: "3548708", cepPrefix: "0" },
  "RIO DE JANEIRO": { city: "Rio de Janeiro", uf: "RJ", ibge: "3304557", cepPrefix: "2" },
  "MACAE": { city: "Macaé", uf: "RJ", ibge: "3302403", cepPrefix: "2" },
  "CAMPOS DOS GOYTACAZES": { city: "Campos dos Goytacazes", uf: "RJ", ibge: "3301009", cepPrefix: "2" },
  "SAO JOAO DA BARRA": { city: "São João da Barra", uf: "RJ", ibge: "3305000", cepPrefix: "2" },
  "NITEROI": { city: "Niterói", uf: "RJ", ibge: "3303302", cepPrefix: "2" },
  "CURITIBA": { city: "Curitiba", uf: "PR", ibge: "4106902", cepPrefix: "8" },
  "BELO HORIZONTE": { city: "Belo Horizonte", uf: "MG", ibge: "3106200", cepPrefix: "3" },
  "PORTO ALEGRE": { city: "Porto Alegre", uf: "RS", ibge: "4314902", cepPrefix: "9" },
  "SALVADOR": { city: "Salvador", uf: "BA", ibge: "2927408", cepPrefix: "4" },
  "BRASILIA": { city: "Brasília", uf: "DF", ibge: "5300108", cepPrefix: "7" },
  "ITAJAI": { city: "Itajaí", uf: "SC", ibge: "4208203", cepPrefix: "8" },
  "BLUMENAU": { city: "Blumenau", uf: "SC", ibge: "4202404", cepPrefix: "8" },
  "FLORIANOPOLIS": { city: "Florianópolis", uf: "SC", ibge: "4205407", cepPrefix: "8" },
  "RECIFE": { city: "Recife", uf: "PE", ibge: "2611606", cepPrefix: "5" },
  "FORTALEZA": { city: "Fortaleza", uf: "CE", ibge: "2304400", cepPrefix: "6" },
  "GOIANIA": { city: "Goiânia", uf: "GO", ibge: "5208707", cepPrefix: "7" },
  "VITORIA": { city: "Vitória", uf: "ES", ibge: "3205309", cepPrefix: "2" }
};

/**
 * Extrai endereço fiscal completo (logradouro, número, complemento, bairro, CEP de 7 ou 8 dígitos,
 * cidade, UF e IBGE) tanto de campos rotulados quanto da linha compacta padrão do B2B Reservas:
 * Ex: "RUA ERICO VERISSIMO, 342, 0, , Bairro: JARDIM CAMBARA, CEP: 0556000, SAO PAULO"
 */
function parseB2bFiscalAddressBlock(sectionText = "") {
  const out = {
    address: "",
    number: "",
    complement: "",
    neighborhood: "",
    cep: "",
    city: "",
    state: "",
    ibgeCode: "",
    found: false
  };
  if (!sectionText) return out;

  const normCityKey = (s = "") =>
    String(s || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toUpperCase()
      .replace(/\s+/g, " ")
      .trim();

  const toTitlePt = (s = "") =>
    String(s || "")
      .trim()
      .toLowerCase()
      .replace(/(?:^|\s)\S/g, m => m.toUpperCase())
      .replace(/\b(De|Da|Do|Dos|Das|E)\b/g, m => m.toLowerCase());

  // 1. Formato inline clássico B2B Reservas: "<RUA>, <NUM>, <COMPL>, Bairro: <BAIRRO>, CEP: <CEP>, <CIDADE>"
  const inlineB2bAddr = sectionText.match(
    /(?:^|\n)\s*(?:Endere[cç]o\s*[:\-]+\s*)?([A-Za-zÀ-ÿ0-9.'º°\-/\s]{4,90}?)\s*,\s*(?:n[º°.]?\s*)?(\d+[A-Za-z0-9/-]*|S\/N)\s*,\s*([^,\n]*?)\s*(?:,\s*)*Bairro\s*[:\-]*\s*([^,\n]+?)\s*,\s*CEP\s*[:\-]*\s*(\d{4,5}-?\d{3}|\d{7,8})\s*(?:,\s*([A-Za-zÀ-ÿ\s'.-]+?)(?:\s*[/\-]\s*([A-Z]{2}))?)?(?=\s*(?:\n|$))/i
  );

  if (inlineB2bAddr) {
    const rawStreet = inlineB2bAddr[1].trim();
    if (!/pelinca/i.test(rawStreet) && !/^(?:Nome|CNPJ|Raz[aã]o|Enviar|Instru[cç][oõ]es)/i.test(rawStreet)) {
      out.address = rawStreet === rawStreet.toUpperCase() ? toTitlePt(rawStreet) : rawStreet;
      out.number = inlineB2bAddr[2].trim();
      const rawCompl = String(inlineB2bAddr[3] || "").replace(/^[,;\s-]+|[,;\s-]+$/g, "").trim();
      if (rawCompl && !/^(?:0|00|s\/c|sem\s+complemento|-)$/i.test(rawCompl)) {
        out.complement = rawCompl;
      }
      const rawBairro = inlineB2bAddr[4].trim();
      out.neighborhood = rawBairro === rawBairro.toUpperCase() ? toTitlePt(rawBairro) : rawBairro;
      out.cep = inlineB2bAddr[5].replace(/\D/g, "");
      if (inlineB2bAddr[6]) {
        const rawCity = inlineB2bAddr[6].trim();
        out.city = rawCity === rawCity.toUpperCase() ? toTitlePt(rawCity) : rawCity;
      }
      if (inlineB2bAddr[7]) {
        out.state = inlineB2bAddr[7].trim().toUpperCase();
      }
      out.found = true;
    }
  }

  // 2. Campos rotulados individuais (fallback ou complemento)
  if (!out.address) {
    const addrMatch = sectionText.match(
      /(?:Endere[cç]o(?:\s+da\s+Empresa|\s+do\s+Tomador|\s+para\s+Faturamento)?|Logradouro)\s*[:\-]+\s*([^\n|]+)/i
    );
    if (addrMatch) {
      const rawAddr = cleanB2bFieldValue(addrMatch[1]);
      if (rawAddr && !/pelinca/i.test(rawAddr)) {
        const parts = rawAddr.match(/^([^,]+?)(?:,\s*(?:n[º°.]?\s*)?(\d+[A-Za-z0-9/-]*|S\/N))?(?:\s*[-,]\s*(.+))?$/i);
        out.address = (parts ? parts[1] : rawAddr).trim();
        if (parts?.[2]) out.number = parts[2].trim();
        if (parts?.[3] && !out.neighborhood) {
          const tail = parts[3].trim();
          if (!/^(?:0|Bairro)/i.test(tail)) out.neighborhood = tail;
        }
        out.found = true;
      }
    }
  }

  if (!out.neighborhood) {
    const bMatch = sectionText.match(/Bairro\s*[:\-]+\s*([^\n|,;]+)/i);
    if (bMatch) {
      const bVal = cleanB2bFieldValue(bMatch[1]);
      out.neighborhood = bVal === bVal.toUpperCase() ? toTitlePt(bVal) : bVal;
    }
  }

  if (!out.cep) {
    const cMatch = sectionText.match(/CEP\s*[:\-]*\s*(\d{5}-?\d{3}|\d{7,8})\b/i);
    if (cMatch) {
      out.cep = cMatch[1].replace(/\D/g, "");
    }
  }

  if (!out.city) {
    const csMatch = sectionText.match(
      /(?:Cidade|Munic[ií]pio)\s*[:\-]+\s*([A-Za-zÀ-ÿ\s'.-]+?)(?:\s*[/\-]\s*([A-Z]{2}))?(?=\s*(?:\n|\||CEP|CNPJ|$))/i
    );
    if (csMatch) {
      const cVal = cleanB2bFieldValue(csMatch[1]);
      out.city = cVal === cVal.toUpperCase() ? toTitlePt(cVal) : cVal;
      if (csMatch[2] && !out.state) out.state = csMatch[2].trim().toUpperCase();
    }
  }

  if (!out.state) {
    const ufMatch = sectionText.match(/\b(?:UF|Estado)\s*[:\-]+\s*([A-Z]{2})\b/i);
    if (ufMatch) out.state = ufMatch[1].trim().toUpperCase();
  }

  // Enriquecimento de UF, IBGE e normalização de CEP truncado de 7 dígitos (ex: "0556000" em São Paulo -> "05560000")
  const cityHit = out.city ? KNOWN_CITY_UF_IBGE[normCityKey(out.city)] : null;
  if (cityHit) {
    out.city = cityHit.city;
    if (!out.state) out.state = cityHit.uf;
    if (!out.ibgeCode) out.ibgeCode = cityHit.ibge;
  }

  if (out.cep.length === 7) {
    if (out.state === "SP" || cityHit?.uf === "SP") {
      out.cep = out.cep.startsWith("0") ? `${out.cep}0` : `0${out.cep}`;
    } else {
      out.cep = `${out.cep}0`;
    }
  }

  return out;
}

/**
 * Extrai instruções de Nota Fiscal, e-mails de envio da NF, tomador, CNPJ/empresa fiscal e centro de custo/pedido
 * a partir de uma única fonte textual (PDF anexado OU corpo do e-mail), permitindo fusão inteligente sem duplicidade.
 */
function extractB2bFiscalSignals(sourceText = "", { isEmailBody = false, solicitanteEmail = "" } = {}) {
  const src = String(sourceText || "").replace(/\r/g, "\n").trim();
  const empty = {
    instructionParts: [],
    invoicingInstructions: "",
    explicitTier1Emails: [],
    isExclusiveOverride: false,
    tier2Emails: [],
    explicitRecipientType: "",
    explicitNfHide: null,
    explicitCompanyName: "",
    explicitCompanyCnpj: "",
    explicitCostCenter: "",
    hasFreeTextEmailFiscalHint: false
  };
  if (!src) return empty;

  const extractValidDocEmailsLocal = (txt = "") =>
    Array.from(
      new Set(
        (String(txt || "").match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g) || [])
          .map(e => e.trim().toLowerCase())
          .filter(e => !isNonAgencySystemEmailAddress(e))
      )
    );

  const docForwardSectionMatch = src.match(
    /Dados\s+para\s+encaminhamento\s+da\s+documenta[cç][aã\ufffd?]?o[\s\S]*?(?=(?:Dados\s+para\s+emiss[aã\ufffd?]?o\s+d[aeo]\s+nota\s+fiscal|_{5,}|Powered\s+by|$))/i
  );
  const docForwardSectionText = docForwardSectionMatch ? docForwardSectionMatch[0] : "";

  const instrucoesEnvioDocMatch = src.match(
    /Instru[cç][oõ\ufffd?]?es\s+para\s+envio\s+da\s+documenta[cç][aã\ufffd?]?o[\s\S]*?(?=(?:Dados\s+para\s+emiss[aã\ufffd?]?o\s+d[aeo]\s+nota\s+fiscal|_{5,}|Powered\s+by|$))/i
  );
  const instrucoesEnvioDocText = instrucoesEnvioDocMatch ? instrucoesEnvioDocMatch[0] : "";

  const nfSectionMatch = src.match(
    /(?:Dados\s+para\s+emiss[aã\ufffd?]?o\s+d[aeo]\s+nota\s+fiscal|DADOS\s+PARA\s+NOTA\s+FISCAL)[\s\S]*?(?=(?:_{5,}|Powered\s+by|$))/i
  );
  const nfSectionText = nfSectionMatch ? nfSectionMatch[0] : "";

  const numberedFiscalRulesMatch = src.match(
    /1\.\s*Emitir\s+uma\s+nota\s+fiscal\s+para\s+cada\s+UH[\s\S]*?(?=(?:Dados\s+para\s+encaminhamento|Instru[cç][oõ\ufffd?]?es\s+para\s+envio|Dados\s+para\s+emiss[aã\ufffd?]?o|Powered\s+by|$))/i
  );
  const numberedFiscalRulesText = numberedFiscalRulesMatch
    ? numberedFiscalRulesMatch[0].replace(/\s+/g, " ").trim()
    : "";

  const instructionParts = [];
  const pushPart = (raw) => {
    const clean = String(raw || "").replace(/\s+/g, " ").trim();
    if (!clean || clean.length < 4) return;
    instructionParts.push(clean);
  };

  // 1. Blocos rotulados explícitos de instruções de faturamento/NF (matchAll para capturar múltiplas ocorrências)
  const labeledInstrRe =
    /(?:Instru[cç][oõ\ufffd?]?es\s+(?:de|para)\s+Faturamento|Instru[cç][oõ\ufffd?]?es\s+(?:de|para)\s+Emiss[aã\ufffd?]?o\s+de\s+(?:Nota\s+Fiscal|NF|NFS-e)|Regras\s+de\s+Faturamento|Observa[cç][oõ\ufffd?]?es\s+de\s+Faturamento|Dados\s+para\s+Faturamento|Informa[cç][oõ\ufffd?]?es\s+de\s+Faturamento|Faturamento\s*\/\s*Nota\s+Fiscal)\s*[:\-]+\s*([^]*?)(?=(?:\n\s*\n\s*[A-ZÁÉÍÓÚ][a-záéíóú\s]+:|\n\s*(?:Pol[ií\ufffd?]?tica|Cancelamento|Observa[cç][oõ\ufffd?]?es\s+Gerais|Termos|Contrato|Check-?in|Atenciosamente|Abs|Att\.?)|$))/gi;
  const labeledInstrMatches = [];
  for (const m of src.matchAll(labeledInstrRe)) {
    const val = (m[1] || m[0] || "").replace(/\s+/g, " ").trim();
    if (val) {
      labeledInstrMatches.push(val);
      pushPart(val);
    }
  }

  if (instructionParts.length === 0) {
    const directSentenceMatches = [
      ...src.matchAll(/(?:NF\s+emitida\s+para\s+o\s+H[oó\ufffd?]?spede[^.\n]+(?:\.[^\n]+)?)/gi),
      ...src.matchAll(/(?:N[AÃ\ufffd?]?O\s+ENTREGAR\s+(?:A\s+)?NOTA\s+FISCAL[^.\n]+(?:\.[^\n]+)?)/gi)
    ];
    for (const m of directSentenceMatches) {
      pushPart(m[0]);
    }
  }

  if (instructionParts.length === 0) {
    const obsMatch = src.match(
      /\bObserva[cç][aã\ufffd?]?o\s*[:\-]+\s*([\s\S]{5,500}?)(?=(?:\n\s*(?:Pens[aã\ufffd?]?o|FORMA\s+DE\s+PAGAMENTO|Garantia|Valor\s+m[eé\ufffd?]?dio|_{5,})|$))/i
    );
    const obsText = obsMatch ? cleanB2bFieldValue(obsMatch[1].replace(/\s+/g, " ")) : "";
    const envioDocClean = instrucoesEnvioDocText
      .replace(/^Instru[cç][oõ\ufffd?]?es\s+para\s+envio\s+da\s+documenta[cç][aã\ufffd?]?o\s*/i, "")
      .replace(/\s+/g, " ")
      .trim();
    const nfClean = nfSectionText
      .replace(/^(?:Dados\s+para\s+emiss[aã\ufffd?]?o\s+d[aeo]\s+nota\s+fiscal|DADOS\s+PARA\s+NOTA\s+FISCAL)\s*:?\s*/i, "")
      .replace(/\s+/g, " ")
      .trim();
    if (obsText && !/^GERACAO\s+DE\s+RESERVA$/i.test(obsText)) pushPart(obsText);
    if (numberedFiscalRulesText) pushPart(numberedFiscalRulesText);
    if (envioDocClean) pushPart(envioDocClean);
    if (nfClean) pushPart(nfClean);
  }

  // 2. Para o corpo do e-mail: captura também instruções fiscais em texto livre (ex: "Favor emitir NF para... e enviar PDF/XML para...")
  const freeTextFiscalLines = [];
  if (isEmailBody) {
    const fiscalKeywordRe =
      /\b(?:nota\s+fiscal|notas\s+fiscais|nfs-?e|\bnf\b|faturament\w*|faturar|tomador|emitir\s+(?:a\s+)?(?:nota|nf|nfs-?e)|pdf\s+e\s+xml|xml\s+e\s+pdf|xml|centro\s+de\s+custo|pedido\s*(?:de\s+compra)?|ordem\s+de\s+compra|\bpo\b|n[aã]o\s+(?:entregar|exibir)[^\n]{0,35}(?:nota|nf|valor)|ocultar\s+(?:valor|nota|nf)|discrimina[cç][aã]o)\b/i;
    const noisyLineRe =
      /^(?:https?:\/\/|powered\s+by|confirma[cç][aã]o\s+d[ae]\s+reserva|clique\s+aqui|acesse\s+o\s+voucher|visualizar\s+voucher|segue\s+em\s+anexo\s+(?:o\s+)?voucher\.?$|atenciosamente|att\.?|cordialmente|abs\.?)/i;

    for (const rawLine of src.split(/\n/)) {
      const ln = rawLine.replace(/\s+/g, " ").trim();
      if (!ln || ln.length < 10 || ln.length > 600) continue;
      if (noisyLineRe.test(ln)) continue;
      if (!fiscalKeywordRe.test(ln)) continue;
      freeTextFiscalLines.push(ln);
      pushPart(ln);
    }
  }

  // 3. E-mails de envio da NF (Camada 1 explícita vs Camada 2 escopo fiscal)
  const tier1Set = new Set();
  let isExclusiveOverride = false;
  const tier1Patterns = [
    /(?:Enviar|Encaminhar|Remeter|Mandar)\s+(?:as?\s+|os?\s+)?(?:notas?\s+fiscais?(?:\s+eletr[oô]nicas?)?|nfs?-?e|nf(?:\s+e\s+documenta[cç][aã]o|\s+com\s+[^\r\n]{1,35}|\s+e\s+boleto)?|faturamento|pdf\s+e\s+xml|xml\s+e\s+pdf|boleto\s+e\s+nf)\s+(?:exclusivamente\s+|somente\s+|apenas\s+)?(?:para(?:\s+o\s+e-?mail)?|ao\s+e-?mail|no\s+e-?mail)\s*[:\-]?\s*([^\r\n]+)/gi,
    /(?:E-?mails?\s+(?:para\s+|de\s+)?(?:envio\s+d[ae]s?\s+)?(?:notas?\s+fiscais?|nfs?-?e|faturamento)|Envio\s+d[ae]\s+(?:Nota\s+Fiscal|NF|NFS-?e|Faturamento))\s*[:\-]+\s*([^\r\n]+)/gi,
    /(?:NF\s+emitida\s+para\s+[^\r\n]*?\benvio\s+para)\s+([^\r\n]+)/gi,
    /(?:Enviar\s+PDF\s+e\s+XML\s+para)\s*[:\-]?\s*([^\r\n]+)/gi,
    /(?:Nota\s+Fiscal|Notas\s+Fiscais|NFS-?e|\bNF\b|Faturamento|PDF\s+e\s+XML|XML\s+e\s+PDF)[^\r\n]{0,45}?(?:enviar|encaminhar|remeter|mandar|destinar)\s+(?:exclusivamente\s+|somente\s+|apenas\s+)?(?:para(?:\s+o\s+e-?mail)?|ao\s+e-?mail|no\s+e-?mail)\s*[:\-]?\s*([^\r\n]+)/gi
  ];
  for (const pat of tier1Patterns) {
    for (const m of src.matchAll(pat)) {
      const matchedLine = m[0] || "";
      if (/\b(?:exclusivamente|somente|apenas|atualizad[oa]|novo\s+e-?mail|em\s+vez\s+de|n[aã]o\s+enviar\s+para)\b/i.test(matchedLine)) {
        isExclusiveOverride = true;
      }
      for (const em of extractValidDocEmailsLocal(m[1])) {
        tier1Set.add(em);
      }
    }
  }

  const fiscalScopes = [
    instrucoesEnvioDocText,
    docForwardSectionText,
    nfSectionText,
    ...labeledInstrMatches,
    ...freeTextFiscalLines
  ]
    .filter(Boolean)
    .join("\n");
  const rawTier2 = extractValidDocEmailsLocal(fiscalScopes);
  const tier2Emails =
    solicitanteEmail && rawTier2.length > 1
      ? rawTier2.filter(e => e !== solicitanteEmail)
      : rawTier2;

  // 4. Tomador, ocultar do hóspede, CNPJ/empresa fiscal explícita e centro de custo / pedido / PO
  let explicitNfHide = null;
  if (
    /N[AÃ\ufffd?]?O\s+(?:ENTREGAR|EXIBIR)\s+(?:(?:A\s+)?(?:NOTA\s+FISCAL|NF|VALORES)\s+)?(?:AO|PARA\s+O)\s+(?:H[OÓ\ufffd?]?SPEDE|HOSPEDE)/i.test(src) ||
    /Ocultar\s+(?:valores|nota|nf)\s+do\s+(?:h[oó\ufffd?]?spede|hospede)\s*[:\-]?\s*(?:sim|true|1)/i.test(src)
  ) {
    explicitNfHide = true;
  } else if (
    /Ocultar\s+(?:valores|nota|nf)\s+do\s+(?:h[oó\ufffd?]?spede|hospede)\s*[:\-]?\s*(?:n[aã]o|false|0)/i.test(src) ||
    /NF\s+emitida\s+para\s+o\s+H[oó\ufffd?]?spede/i.test(src)
  ) {
    explicitNfHide = false;
  }

  let explicitRecipientType = "";
  if (
    /EMITIR\s+(?:A\s+)?(?:NOTA(?:\s+FISCAL)?|NF|NFS-?E)\s+(?:EM\s+NOME\s+DA|PARA\s+A|CONTRA\s+A)\s+(?:AG[EÊ\ufffd?]?NCIA|AGENCIA)/i.test(src) ||
    /(?:FATURAR|FATURAD[AO])\s+(?:(?:A\s+)?(?:NFS-?e|NOTA(?:\s+FISCAL)?|NF)\s+)?(?:EM\s+NOME\s+DA|PARA\s+A|CONTRA\s+A)\s+(?:AG[EÊ\ufffd?]?NCIA|AGENCIA)/i.test(src) ||
    /Tomador(?:\s+da\s+Nota)?\s*[:\-]+\s*(?:Emitir\s+nota\s+para\s+a\s+)?(?:Ag[eê\ufffd?]?ncia|Agencia)/i.test(src)
  ) {
    explicitRecipientType = "agency";
  } else if (
    /NF\s+emitida\s+para\s+o\s+H[oó\ufffd?]?spede/i.test(src) ||
    /EMITIR\s+(?:A\s+)?(?:NOTA(?:\s+FISCAL)?|NF|NFS-?E)\s+(?:EM\s+NOME\s+DO|PARA\s+O)\s+(?:H[OÓ\ufffd?]?SPEDE|HOSPEDE)/i.test(src) ||
    /Tomador(?:\s+da\s+Nota)?\s*[:\-]+\s*(?:Emitir\s+nota\s+para\s+o\s+)?H[oó\ufffd?]?spede/i.test(src)
  ) {
    explicitRecipientType = "guest";
  } else if (
    explicitNfHide === true ||
    Boolean(nfSectionText && /\b\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}\b/.test(nfSectionText)) ||
    /EMITIR\s+(?:A\s+)?(?:NOTA(?:\s+FISCAL)?|NF|NFS-?E)?\s+(?:PARA|CONTRA|EM\s+NOME\s+(?:DA\s+EMPRESA|DO\s+CNPJ|DE))\b/i.test(src) ||
    /Tomador(?:\s+da\s+Nota)?\s*[:\-]+\s*(?:Emitir\s+nota\s+para\s+a\s+)?Empresa/i.test(src) ||
    /(?:EMITIR|FATURAR|FATURAD[AO])\s+(?:(?:A\s+)?(?:NFS-?e|NOTA(?:\s+FISCAL)?|NF)\s+)?(?:CONTRA|PARA\s+(?:A\s+)?EMPRESA)\b/i.test(src)
  ) {
    explicitRecipientType = "company";
  }

  let explicitCompanyCnpj = "";
  let explicitCompanyName = "";
  const fiscalTextForTomador = [nfSectionText, ...labeledInstrMatches, ...freeTextFiscalLines]
    .filter(Boolean)
    .join("\n");
  if (fiscalTextForTomador) {
    const tomadorCnpjMatch =
      fiscalTextForTomador.match(/(?:CNPJ\s+(?:da\s+Empresa|Cliente|Faturamento|Tomador)|Cnpj\s*\/\s*CPF|CNPJ)\s*[:\-]?\s*(\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2})/i) ||
      (isEmailBody ? fiscalTextForTomador.match(/\b(\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2})\b/) : null);
    if (tomadorCnpjMatch) {
      explicitCompanyCnpj = formatB2bCnpjValue(tomadorCnpjMatch[1]);
    }

    const tomadorNameMatch =
      fiscalTextForTomador.match(/(?:Raz[aã\ufffd?]?o\s+Social|Tomador(?:\s+da\s+Nota)?|Empresa(?:\s+Tomadora|\s+Cliente)?)\s*[:\-]+[^\S\r\n]*([^\r\n]+)/i) ||
      fiscalTextForTomador.match(
        /(?:Emitir|Faturar)\s+(?:a\s+)?(?:NFS-?e|Nota\s+Fiscal|NF)\s+(?:em\s+nome\s+d[aeo]\s+|para\s+(?:a\s+empresa\s+)?|contra\s+(?:a\s+empresa\s+)?)([A-ZÀ-ÿ][A-Za-zÀ-ÿ0-9&.\-\s]{2,70}?)(?=\s*(?:\(|,\s*CNPJ|\bCNPJ\b|\be\s+enviar\b|\benviar\b|\bcom\b|\.(?:\s+(?:Enviar|Encaminhar|Obs|N[aã]o|Favor|Caso|Aten[cç][aã]o|Por\s+favor)|$)|$|\n))/i
      );
    if (tomadorNameMatch) {
      const cand = cleanB2bFieldValue(tomadorNameMatch[1] || "");
      if (
        cand &&
        cand.length >= 3 &&
        !/^(?:o\s+h[oó]spede|h[oó]spede|a\s+ag[eê]ncia|ag[eê]ncia|a\s+empresa|empresa|abaixo|o\s+cnpj)$/i.test(cand) &&
        !cand.includes("@")
      ) {
        explicitCompanyName = cand;
      }
    }
  }

  const costCenterMatch = src.match(
    /(?:Centro\s+de\s+Custo|Cliente\s+Id|Pedido(?:\s+de\s+Compra)?|Ordem\s+de\s+Compra|\bPO\b)\s*[:\-#]+[^\S\r\n]*([A-Za-z0-9._/-]+)/i
  );
  const explicitCostCenter = costCenterMatch ? costCenterMatch[1].replace(/[.,;:]+$/g, "").trim() : "";

  const dedupedParts = mergeUniqueB2bInstructionParts(instructionParts);
  const hasFreeTextEmailFiscalHint = Boolean(
    isEmailBody &&
      freeTextFiscalLines.length > 0 &&
      (tier1Set.size === 0 || (!explicitCompanyCnpj && /\b(?:cnpj|tomador|em\s+nome|faturar|emitir)\b/i.test(freeTextFiscalLines.join(" "))))
  );

  return {
    instructionParts: dedupedParts,
    invoicingInstructions: dedupedParts.join(" | "),
    explicitTier1Emails: Array.from(tier1Set),
    isExclusiveOverride,
    tier2Emails,
    explicitRecipientType,
    explicitNfHide,
    explicitCompanyName,
    explicitCompanyCnpj,
    explicitCostCenter,
    hasFreeTextEmailFiscalHint
  };
}

function mergeUniqueB2bInstructionParts(...partLists) {
  const normKey = (s = "") =>
    String(s || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9@._-]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();

  const out = [];
  for (const list of partLists) {
    if (!Array.isArray(list)) continue;
    for (const raw of list) {
      const clean = String(raw || "").replace(/\s+/g, " ").trim();
      if (!clean || clean.length < 4) continue;
      const key = normKey(clean);
      if (!key) continue;
      let duplicate = false;
      for (let i = 0; i < out.length; i++) {
        const existingKey = normKey(out[i]);
        if (existingKey === key || existingKey.includes(key)) {
          duplicate = true;
          break;
        }
        if (key.includes(existingKey)) {
          out[i] = clean;
          duplicate = true;
          break;
        }
      }
      if (!duplicate) out.push(clean);
    }
  }
  return out;
}

export function parseB2bVoucherText(input = {}, htmlArg = "", subjectArg = "") {
  const extraMeta =
    typeof subjectArg === "object" && subjectArg !== null ? subjectArg : {};
  const opts =
    typeof input === "string"
      ? {
          rawText: input,
          htmlText: htmlArg || "",
          subject: typeof subjectArg === "string" ? subjectArg : (extraMeta.subject || ""),
          ...extraMeta
        }
      : (input || {});
  const rawText = opts.rawText || opts.text || "";
  const htmlText = opts.htmlText || opts.html || htmlArg || "";
  const subject = opts.subject || (typeof subjectArg === "string" ? subjectArg : "") || "";
  const headerAgencyEmails = extractHeaderAgencyEmails(
    opts.replyTo,
    opts.cc,
    opts.fromEmail || opts.fromAddress || opts.from
  );
  const combinedHtml = String(htmlText || "");
  const structuredHtmlLines = htmlToStructuredLines(combinedHtml);
  const normalizedPdfText = String(opts.pdfText || "").replace(/\r/g, "\n").trim();
  const normalizedEmailBodyText = String(opts.emailBodyText || "").replace(/\r/g, "\n").trim();
  const normalizedRawText = String(rawText || "").replace(/\r/g, "\n").trim();
  const emailOnlyText = [structuredHtmlLines, normalizedEmailBodyText]
    .filter(Boolean)
    .join("\n")
    .trim();
  const hasDistinctPdfAndEmail = Boolean(normalizedPdfText && emailOnlyText);

  const combinedParts = [];
  if (structuredHtmlLines) combinedParts.push(structuredHtmlLines);
  if (normalizedEmailBodyText && !structuredHtmlLines.includes(normalizedEmailBodyText.slice(0, 60))) {
    combinedParts.push(normalizedEmailBodyText);
  }
  if (normalizedRawText) combinedParts.push(normalizedRawText);
  if (normalizedPdfText && !normalizedRawText.includes(normalizedPdfText.slice(0, 60))) {
    combinedParts.push(normalizedPdfText);
  }
  const cleanText = combinedParts.filter(Boolean).join("\n");
  const fullScan = `${subject || ""}\n${cleanText}`;

  const dmyToIso = (dmy) => {
    const m = String(dmy || "").match(/(\d{1,2})\s*[/\-.]\s*(\d{1,2})\s*[/\-.]\s*(\d{4})/);
    return m ? `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}` : "";
  };

  const formatGuestName = (str = "") =>
    String(str || "")
      .trim()
      .toLowerCase()
      .replace(/(?:^|\s)\S/g, a => a.toUpperCase())
      .replace(/\b(De|Da|Do|Dos|Das|E)\b/g, m => m.toLowerCase());

  const formatCnpj = formatB2bCnpjValue;

  const formatPhone = (str = "", excludeSet = new Set()) => {
    const validated = normalizeAndValidateB2bPhone(str, excludeSet);
    return validated || "";
  };

  // 1. Número da Reserva B2B e RLOC
  const resNumMatch =
    fullScan.match(/Confirma[cç][aã]o\s+(?:d[ae]\s+)?(?:Reserva\s*)?[\s:\-#]*(\d{7,10})/i) ||
    fullScan.match(/N[uú°º]?(?:mero)?\s+d[ae]\s+(?:Reserva|Confirma[cç][aã]o)\s*[\s:\-#]*(\d{7,10})/i) ||
    fullScan.match(/Reserva(?:\s+B2B)?\s*[\s:\-#]+(\d{7,10})/i) ||
    fullScan.match(/C[oó]d(?:igo)?\.?\s+Reserva\s*[\s:\-#]*(\d{7,10})/i) ||
    fullScan.match(/\b(2[4-9]\d{6})\b/);
  const b2bReservationNumber = resNumMatch ? resNumMatch[1].trim() : "";

  const rlocMatch =
    fullScan.match(/(?:RLOC|Localizador(?:\s+da\s+Reserva)?)\s*[\s:\-#]+([A-Z0-9]{5,12})/i);
  const b2bLocatorRloc = rlocMatch ? rlocMatch[1].trim().toUpperCase() : b2bReservationNumber;

  // 2. Link do Voucher OTA_WS e Link de Conciliação
  const voucherUrlMatch =
    opts.voucherUrl ||
    opts.url ||
    combinedHtml.match(/https?:\/\/portal\.b2breservas\.com\.br\/content\/conf_reserva\.php\?cd_reserva=[^\s"'<>]+/i)?.[0] ||
    fullScan.match(/https?:\/\/portal\.b2breservas\.com\.br\/content\/conf_reserva\.php\?cd_reserva=[^\s"'<>]+/i)?.[0] ||
    combinedHtml.match(/https?:\/\/[^\s"'<>]+\/(?:voucher|conf_reserva|ordem_hospedagem|reserva\/voucher)[^\s"'<>]*/i)?.[0] ||
    fullScan.match(/https?:\/\/[^\s"'<>]+\/(?:voucher|conf_reserva|ordem_hospedagem|reserva\/voucher)[^\s"'<>]*/i)?.[0] ||
    fullScan.match(/(?:Voucher|Link(?:\s+do\s+Voucher)?|Acesse(?:\s+o\s+voucher)?|Ver\s+Reserva)\s*[:\-]?\s*(https?:\/\/[^\s"'<>]+)/i)?.[1] ||
    combinedHtml.match(/<a\s+[^>]*href=["'](https?:\/\/[^"']+)["'][^>]*>(?:[^<]*(?:voucher|visualizar\s+voucher|ver\s+reserva|acessar\s+voucher)[^<]*)<\/a>/i)?.[1] ||
    "";
  const voucherUrl = voucherUrlMatch ? String(voucherUrlMatch).replace(/&amp;/g, "&") : "";

  const conciliationUrlMatch =
    combinedHtml.match(/https?:\/\/portal\.b2breservas\.com\.br\/index\.php\?ds_destino=reserva\/conciliacao\/reserva_conciliacao\.php[^\s"'<>]+/i) ||
    fullScan.match(/https?:\/\/portal\.b2breservas\.com\.br\/index\.php\?ds_destino=reserva\/conciliacao\/reserva_conciliacao\.php[^\s"'<>]+/i);
  const b2bConciliationUrl = conciliationUrlMatch ? conciliationUrlMatch[0].replace(/&amp;/g, "&") : "";

  const b2bOriginType =
    voucherUrl || /Confirmacao\s+da\s+Reserva\s*:/i.test(subject) || /\bOTA_WS\b/i.test(fullScan)
      ? "OTA_WS"
      : "BOOKING_WS";

  // 3. Hóspede
  let guestName = "";
  const subjGuestMatch =
    String(subject || "").match(/\(([^/)]+)\/([^)]+)\)/) ||
    fullScan.match(/Confirma[çc][ãa\ufffd?]?o\s+d[ae]\s+Reserva\s*[:\-]*\s*\d+\s*-\s*\(([^/)]+)\/([^)]+)\)/i);
  if (subjGuestMatch) {
    const part1 = subjGuestMatch[1].trim();
    const part2 = subjGuestMatch[2].trim();
    // Se a segunda parte tiver preposição (DA/DE/DO/DOS) ou múltiplos sobrenomes enquanto a primeira é nome, preserva part1 + part2
    if (/\b(?:DE|DA|DO|DOS|DAS)\b/i.test(part2) && !/\b(?:DE|DA|DO|DOS|DAS)\b/i.test(part1)) {
      guestName = `${part1} ${part2}`.replace(/\s+/g, " ").trim();
    } else {
      guestName = `${part2} ${part1}`.replace(/\s+/g, " ").trim();
    }
  }
  const bodyGuestParenMatch = fullScan.match(
    /(?:H[oóô\ufffd?]?spedes?|Hospedes?)(?:\(s\))?(?:\s*\([^)]*\))?\s*[:\-]+\s*\(([^)]+)\)/i
  );
  const bodyGuestMatch =
    bodyGuestParenMatch ||
    fullScan.match(/(?:H[oóô\ufffd?]?spedes?|Hospedes?)(?:\(s\))?(?:\s*\([^)]*\))?\s*[:\-]+\s*([^\n|]+)/i) ||
    fullScan.match(/Passageiros?(?:\(s\))?\s*[:\-]+\s*([^\n|]+)/i) ||
    fullScan.match(/Pax\s*[:\-]+\s*([^\n|]+)/i);
  if (bodyGuestMatch) {
    const rawPax = cleanB2bFieldValue(bodyGuestMatch[1].replace(/\s+/g, " "))
      .replace(/^\(+|\)+$/g, "")
      .replace(/\s*\(\d*\s*ADT\).*$/i, "")
      .trim();
    if (rawPax.includes("/")) {
      const [last, first] = rawPax.split("/").map(s => s.replace(/^\(+|\)+$/g, "").trim());
      if (first && last) guestName = `${first} ${last}`.replace(/\s+/g, " ").trim();
    } else if (rawPax && rawPax.length >= 4) {
      guestName = rawPax;
    }
  }
  if (guestName && guestName === guestName.toUpperCase() && guestName.length > 3) {
    guestName = formatGuestName(guestName);
  }

  // 4. Datas Check-in / Check-out (DD/MM/YYYY, Período, até, -, ou datas separadas)
  let checkinDate = "";
  let checkoutDate = "";
  const checkinMatch =
    fullScan.match(/(?:Check-?in|Data\s+(?:d[ae]\s+)?Entrada|Entrada|Chegada)\s*[:\-]*\s*(\d{1,2}\s*[/\-.]\s*\d{1,2}\s*[/\-.]\s*\d{4})/i);
  const checkoutMatch =
    fullScan.match(/(?:Check-?out|Data\s+(?:d[ae]\s+)?Sa[ií\ufffd?]?da|Sa[ií\ufffd?]?da|Partida)\s*[:\-]*\s*(\d{1,2}\s*[/\-.]\s*\d{1,2}\s*[/\-.]\s*\d{4})/i);
  if (checkinMatch) checkinDate = dmyToIso(checkinMatch[1]);
  if (checkoutMatch) checkoutDate = dmyToIso(checkoutMatch[1]);

  if (!checkinDate || !checkoutDate) {
    // Formato com data completa: DD/MM/YYYY a/até/- DD/MM/YYYY
    const periodFullMatch = fullScan.match(
      /(?:Per[ií\ufffd?]?odo(?:\s+d[ae])?|Estadia(?:\s+d[ae])?)?\s*[:\-]*\s*(\d{1,2}\s*[/\-.]\s*\d{1,2}\s*[/\-.]\s*\d{4})\s*(?:a|at[eé]|[-–—])\s*(\d{1,2}\s*[/\-.]\s*\d{1,2}\s*[/\-.]\s*\d{4})/i
    );
    if (periodFullMatch) {
      if (!checkinDate) checkinDate = dmyToIso(periodFullMatch[1]);
      if (!checkoutDate) checkoutDate = dmyToIso(periodFullMatch[2]);
    }
  }

  if (!checkinDate || !checkoutDate) {
    // Formato abreviado de período: DD/MM a DD/MM/YYYY
    const periodShortMatch = fullScan.match(
      /(?:Per[ií\ufffd?]?odo(?:\s+d[ae])?|Estadia(?:\s+d[ae])?)?\s*[:\-]*\s*(\d{1,2})\s*[/\-.]\s*(\d{1,2})\s*(?:a|at[eé]|[-–—])\s*(\d{1,2})\s*[/\-.]\s*(\d{1,2})\s*[/\-.]\s*(\d{4})/i
    );
    if (periodShortMatch) {
      const year = Number(periodShortMatch[5]);
      const m1 = String(periodShortMatch[2]).padStart(2, "0");
      const d1 = String(periodShortMatch[1]).padStart(2, "0");
      const m2 = String(periodShortMatch[4]).padStart(2, "0");
      const d2 = String(periodShortMatch[3]).padStart(2, "0");
      const y1 = Number(m1) > Number(m2) ? year - 1 : year;
      if (!checkinDate) checkinDate = `${y1}-${m1}-${d1}`;
      if (!checkoutDate) checkoutDate = `${year}-${m2}-${d2}`;
    }
  }

  if (!checkinDate || !checkoutDate) {
    // Formato com nome de mês (ex: 26/out - 30/out)
    const periodMatch = fullScan.match(
      /Per[ií\ufffd?]?odo\s*[:\-]*\s*(\d{1,2})\s*\/\s*([a-zç]{3})\s*-\s*(\d{1,2})\s*\/\s*([a-zç]{3})/i
    );
    if (periodMatch) {
      const monthMap = {
        jan: "01", fev: "02", mar: "03", abr: "04", mai: "05", jun: "06",
        jul: "07", ago: "08", set: "09", out: "10", nov: "11", dez: "12"
      };
      const baseYear = checkinDate ? Number(checkinDate.slice(0, 4)) : new Date().getFullYear();
      const d1 = String(periodMatch[1]).padStart(2, "0");
      const m1 = monthMap[periodMatch[2].toLowerCase()] || "01";
      const d2 = String(periodMatch[3]).padStart(2, "0");
      const m2 = monthMap[periodMatch[4].toLowerCase()] || m1;
      const y2 = Number(m2) < Number(m1) ? baseYear + 1 : baseYear;
      if (!checkinDate) checkinDate = `${baseYear}-${m1}-${d1}`;
      if (!checkoutDate) checkoutDate = `${y2}-${m2}-${d2}`;
    }
  }

  // Extração explícita de quantidade de diárias / noites
  let explicitNights = 0;
  const nightsMatch =
    fullScan.match(/(?:Total\s+de\s+|Qtd\.?\s+de\s+|Qtd\.?\s+|N[uú\ufffd?]?mero\s+de\s+)?(?:Di[aá\ufffd?]?rias?|Noites?)\s*[:\-#]+\s*(\d+)\b/i) ||
    fullScan.match(/(?<!(?:R\$|BRL|\$)\s*)\b(\d{1,3})\s+(?:di[aá\ufffd?]?ria\(?s?\)?|noite\(?s?\)?)\b/i) ||
    fullScan.match(/(?:Di[aá\ufffd?]?rias?|Noites?)\s*[:\-#]*\s*(\d+)\b/i);
  if (nightsMatch) {
    const parsedN = parseInt(nightsMatch[1], 10);
    if (parsedN > 0 && parsedN <= 365) {
      explicitNights = parsedN;
    }
  }

  // 5. Tarifa, Comissão, Valor Total e Café da Manhã
  const breakfastInfo = extractB2bBreakfastFromText(fullScan);
  const hasBreakfast = breakfastInfo.hasBreakfast;
  const _explicitBreakfast = breakfastInfo._explicitBreakfast;
  const _breakfastSource = breakfastInfo._breakfastSource;
  const commPctMatch = fullScan.match(/(?:Comiss[aã\ufffd?]?o|COMISSIONAD[AO])[\s:\-(]*(\d+(?:[.,]\d+)?)\s*%/i);
  const hasExplicitCommKeyword = /\bCOMISSIONAD[AO]\b/i.test(fullScan);
  const hasExplicitNetKeyword =
    /\b(?:TARIFA\s+NET|NET\s+RATE|POL[IÍ]TICA\s*:\s*NET)\b/i.test(fullScan) ||
    /(?:\bTarifa\b|\bComiss[aã\ufffd?]?o\b)[^\n]{0,30}\bNET\b/i.test(fullScan);
  const _explicitRatePolicy = Boolean(commPctMatch || hasExplicitCommKeyword || hasExplicitNetKeyword);
  let b2bCommissionPct = commPctMatch ? Number(String(commPctMatch[1]).replace(",", ".")) : 0;
  if (!commPctMatch && hasExplicitCommKeyword) {
    b2bCommissionPct = 12;
  }
  const b2bRatePolicy = b2bCommissionPct > 0 || hasExplicitCommKeyword ? "COMISSIONADA" : "NET";

  const totalMatch =
    fullScan.match(/(?:Valor\s+Total|Total(?:\s+da\s+Reserva|\s+Geral|\s+dos\s+Servi[cç]os)?|Total(?:\s+em\s+(?:R\$|BRL))?)[\s:\-]*(?:R\$|BRL)\s*([\d.,]+)/i) ||
    fullScan.match(/\bTotal\s*[:\-]*\s*(?:R\$|BRL)\s*([\d.,]+)/i);
  let totalAmount = totalMatch ? parseB2bMoney(totalMatch[1]) : 0;

  const rateMatch =
    fullScan.match(/(?:Di[aá\ufffd?]?ria(?:\s+M[eé\ufffd?]?dia)?|Valor\s+(?:m[eé\ufffd?]?dio\s+)?da\s+Di[aá\ufffd?]?ria(?:\s+para\s+o\s+per[ií\ufffd?]?odo)?|Tarifa(?:\s+Di[aá\ufffd?]?ria)?)[\s:\-]*(?:R\$|BRL)\s*([\d.,]+)/i) ||
    fullScan.match(/(?:R\$|BRL)\s*(280[.,]00|300[.,]00|313[.,]00|347[.,]00|400[.,]00)/i);
  let dailyRate = 0;
  if (rateMatch) {
    dailyRate = parseB2bMoney(rateMatch[1]);
  }

  // Reconciliação determinística de noites, checkout, diária e valor total
  let nights = 0;
  let dateNights = 0;
  if (checkinDate && checkoutDate) {
    dateNights = Math.round(
      (new Date(`${checkoutDate}T12:00:00Z`).getTime() - new Date(`${checkinDate}T12:00:00Z`).getTime()) / 86400000
    );
  }

  let mathNights = 0;
  if (dailyRate > 0 && totalAmount > 0) {
    const rawN = Math.round(totalAmount / dailyRate);
    if (rawN >= 1 && Math.abs(totalAmount - dailyRate * rawN) < 0.05 * dailyRate) {
      mathNights = rawN;
    }
  }

  const _explicitCheckout = Boolean(dateNights > 0 || explicitNights > 0 || mathNights > 0);
  if (dateNights > 0) {
    nights = dateNights;
  } else if (explicitNights > 0) {
    nights = explicitNights;
  } else if (mathNights > 0) {
    nights = mathNights;
  } else {
    nights = 1;
  }

  if (checkoutDate && checkinDate && checkoutDate <= checkinDate) {
    checkoutDate = new Date(new Date(`${checkinDate}T12:00:00Z`).getTime() + (nights || 1) * 86400000).toISOString().slice(0, 10);
  }

  if (!checkoutDate && checkinDate && nights > 0) {
    checkoutDate = new Date(new Date(`${checkinDate}T12:00:00Z`).getTime() + nights * 86400000).toISOString().slice(0, 10);
  }

  if (dailyRate === 0 && totalAmount > 0 && nights > 0) {
    dailyRate = +(totalAmount / nights).toFixed(2);
  } else if (totalAmount === 0 && dailyRate > 0 && nights > 0) {
    totalAmount = +(dailyRate * nights).toFixed(2);
  }

  // Dígitos de CNPJs e número da reserva para blindar o extrator de telefone contra falsos positivos (ex: CNPJ sem máscara)
  const excludedPhoneDigits = collectB2bExcludedPhoneDigits(fullScan, b2bReservationNumber);

  // Blocos de cabeçalho superior do PDF da B2B Reservas ("Unidade: ... Para: HOTEL CORPFLATS") — varre todas as ocorrências
  const b2bPdfHeaderBlocks = [];
  for (const hm of fullScan.matchAll(
    /(?:^|\n)\s*Unidade\s*[:\-]+\s*[^\r\n]+[\s\S]{1,800}?(?=(?:\n\s*Para\s*[:\-]|\n\s*DADOS\s+DA\s+HOSPEDAGEM|\n\s*Reservado\s+para\b|$))/gi
  )) {
    if (hm[0]) b2bPdfHeaderBlocks.push(hm[0]);
  }
  const b2bPdfHeaderBlock = b2bPdfHeaderBlocks.join("\n");

  // Blocos completos de encaminhamento de documentação, instruções de envio e emissão de Nota Fiscal (sem truncamento de página)
  const docForwardMatch = fullScan.match(
    /Dados\s+para\s+encaminhamento\s+da\s+documenta[cç][aã\ufffd?]?o[^\r\n]*\n+\s*([^\r\n]+)/i
  );
  const docForwardLine = docForwardMatch ? cleanB2bFieldValue(docForwardMatch[1]) : "";
  const docForwardSectionMatch = fullScan.match(
    /Dados\s+para\s+encaminhamento\s+da\s+documenta[cç][aã\ufffd?]?o[\s\S]*?(?=(?:Dados\s+para\s+emiss[aã\ufffd?]?o\s+d[aeo]\s+nota\s+fiscal|_{5,}|Powered\s+by|$))/i
  );
  const docForwardSectionText = docForwardSectionMatch ? docForwardSectionMatch[0] : "";

  const instrucoesEnvioDocMatch = fullScan.match(
    /Instru[cç][oõ\ufffd?]?es\s+para\s+envio\s+da\s+documenta[cç][aã\ufffd?]?o[\s\S]*?(?=(?:Dados\s+para\s+emiss[aã\ufffd?]?o\s+d[aeo]\s+nota\s+fiscal|_{5,}|Powered\s+by|$))/i
  );
  const instrucoesEnvioDocText = instrucoesEnvioDocMatch ? instrucoesEnvioDocMatch[0] : "";

  const nfSectionMatch = fullScan.match(
    /(?:Dados\s+para\s+emiss[aã\ufffd?]?o\s+d[aeo]\s+nota\s+fiscal|DADOS\s+PARA\s+NOTA\s+FISCAL)[\s\S]*?(?=(?:_{5,}|Powered\s+by|$))/i
  );
  const nfSectionText = nfSectionMatch ? nfSectionMatch[0] : "";

  const isFieldLabelOnly = (val = "") =>
    /^(?:Emissor(?:\(a\))?|Telefone|Tel\.?|Fone|Celular|WhatsApp|E-?mail|CNPJ|CPF|Unidade|Filial|Ponto\s+de\s+Venda|Ag[eê\ufffd?]?ncia|Agencia|Empresa|Cliente|Nome|Raz[aã]o\s+Social|H[oó\ufffd?]?spede|Passageiro|Endere[cç]o|Cidade|CEP|Per[ií\ufffd?]?odo|Check-?in|Check-?out|Entrada|Sa[ií\ufffd?]?da|Tarifa|Valor|Total|Dados\s+(?:d[aeo]|para)|Instru[cç][oõ\ufffd?]?es|Enviar\s+notas|Reservado\s+(?:por|para))$/i.test(
      String(val || "").replace(/[:\-\s]+$/g, "").trim()
    );

  // Extração dedicada do bloco "Reservado por" (prioriza PDF quando PDF e corpo do e-mail são distintos, completando lacunas com o corpo)
  let reservadoPorInfo;
  if (hasDistinctPdfAndEmail) {
    const rpPdf = extractReservadoPorInfo(normalizedPdfText, { excludeDigitsSet: excludedPhoneDigits });
    const rpEmail = extractReservadoPorInfo(emailOnlyText, { excludeDigitsSet: excludedPhoneDigits });
    reservadoPorInfo = {
      name: rpPdf.name || rpEmail.name || "",
      email: rpPdf.email || rpEmail.email || "",
      phone: rpPdf.phone || rpEmail.phone || "",
      agencyName: rpPdf.agencyName || rpEmail.agencyName || "",
      agencyPosUnit: rpPdf.agencyPosUnit || rpEmail.agencyPosUnit || "",
      agencyCnpj: rpPdf.agencyCnpj || rpEmail.agencyCnpj || ""
    };
  } else {
    reservadoPorInfo = extractReservadoPorInfo(fullScan, { excludeDigitsSet: excludedPhoneDigits });
  }

  // 6. Agência, Unidade POS, Emissor, Empresa e Centro de Custo (suporta rótulo + valor na mesma linha ou na linha seguinte, e múltiplos blocos Agência)
  const isTechnicalIntegratorAgencyPlaceholder = (val = "") =>
    /^(?:sistema[_\s-]*integrador|integrador|b2b[_\s-]*reservas|portal[_\s-]*b2b|ota[_\s-]*ws|booking[_\s-]*ws|n\/?a|nao\s+informado|não\s+informado|-+)$/i.test(
      String(val || "").trim()
    );

  const extractBestAgencyName = (scanText) => {
    const candidates = [];
    const patterns = [
      {
        qualified: true,
        re: /(?<!Dados\s+da\s+)\b(?:Ag[eê\ufffd?]?ncia|Agencia)\s+(?:Solicitante|de\s+Viagens|Emissora)\s*[:\-]+[^\S\r\n]*([^\r\n]+)/gi
      },
      {
        qualified: true,
        re: /(?:^|\n)[^\S\r\n]*(?:Ag[eê\ufffd?]?ncia|Agencia)\s+(?:Solicitante|de\s+Viagens|Emissora)\s*[:\-]*\s*\n+\s*([^\r\n:]{3,90})/gi
      },
      {
        qualified: false,
        re: /(?:^|\n)[^\S\r\n]*(?:Ag[eê\ufffd?]?ncia|Agencia)\s*[:\-]+[^\S\r\n]*([^\r\n]+)/gi
      },
      {
        qualified: false,
        re: /(?<!Dados\s+da\s+)(?<!CNPJ\s+)(?<!CNPJ\s+da\s+)(?<!Telefone\s+)(?<!Telefone\s+da\s+)(?<!E-?mail\s+)(?<!E-?mail\s+da\s+)\b(?:Ag[eê\ufffd?]?ncia|Agencia)\s*[:\-]+[^\S\r\n]*([^\r\n]+)/gi
      },
      {
        qualified: false,
        re: /(?:^|\n)[^\S\r\n]*(?:Ag[eê\ufffd?]?ncia|Agencia)\s*[:\-]*\s*\n+\s*([^\r\n:]{3,90})/gi
      }
    ];
    for (const { qualified, re } of patterns) {
      for (const m of scanText.matchAll(re)) {
        let cleaned = cleanB2bFieldValue(m[1] || "");
        cleaned = cleaned
          .replace(/^(?:Ag[eê\ufffd?]?ncia|Agencia)(?:\s+(?:Solicitante|de\s+Viagens|Emissora))?\s*[:\-]+\s*/i, "")
          .trim();
        if (!cleaned || isFieldLabelOnly(cleaned) || isTechnicalIntegratorAgencyPlaceholder(cleaned)) {
          continue;
        }
        candidates.push({ value: cleaned, qualified });
      }
    }
    const qualifiedHit = candidates.find(c => c.qualified);
    return (qualifiedHit || candidates[0])?.value || "";
  };

  let agencyName =
    (hasDistinctPdfAndEmail ? extractBestAgencyName(normalizedPdfText) : "") ||
    reservadoPorInfo.agencyName ||
    extractBestAgencyName(fullScan);
  const posMatch =
    fullScan.match(/(?:Unidade(?:\s*[\/\-]?\s*POS)?|Filial|Ponto\s+de\s+Venda)\s*[:\-]+[^\S\r\n]*([^\r\n]+)/i) ||
    fullScan.match(/(?:^|\n)[^\S\r\n]*(?:Unidade(?:\s*[\/\-]?\s*POS)?|Filial|Ponto\s+de\s+Venda)\s*[:\-]*\s*\n+\s*([^\r\n:]{2,80})/i);
  const agentLabelPattern =
    "(?:Emissor(?:\\(a\\))?|Agente(?:\\s+(?:Emissor|Solicitante|de\\s+Viagens|Respons[aá]vel))?|Consultor(?:\\(a\\))?(?:\\s+(?:de\\s+Viagens|Respons[aá]vel|Solicitante|Comercial|Corporativo))?|Atendente(?:\\s+Respons[aá]vel)?|Reservado\\s+por|Emitido\\s+por|Solicitante(?:\\s+da\\s+Reserva|\\s+Respons[aá]vel)?)";
  const agentScanSource = hasDistinctPdfAndEmail ? `${normalizedPdfText}\n${emailOnlyText}` : fullScan;
  const agentSameLineMatch =
    agentScanSource.match(new RegExp(`(?:^|\\n)[^\\S\\r\\n]*${agentLabelPattern}\\s*[:\\-]+[^\\S\\r\\n]*([^\\r\\n]+)`, "i")) ||
    agentScanSource.match(
      new RegExp(
        `(?<!(?:Ag[eê\\ufffd?]?ncia|Agencia|Dados\\s+da\\s+Ag[eê\\ufffd?]?ncia|Dados\\s+do|CNPJ|Empresa|Telefone|Tel|Fone|Celular|WhatsApp|Contato|E-?mail)\\s+)\\b${agentLabelPattern}\\s*[:\\-]+[^\\S\\r\\n]*([^\\r\\n]+)`,
        "i"
      )
    );
  const agentNextLineMatch =
    agentScanSource.match(new RegExp(`(?:^|\\n)[^\\S\\r\\n]*${agentLabelPattern}\\s*[:\\-]*\\s*\\n+\\s*([^\\r\\n:]{2,70})`, "i"));
  const nfExplicitCompanyMatch = nfSectionText.match(/(?:Raz[aã\ufffd?]?o\s+Social|Nome(?:\s+Empresarial)?|Cliente)\s*[:\-]+[^\S\r\n]*([^\r\n]+)/i);
  const companyMatch =
    nfExplicitCompanyMatch ||
    fullScan.match(/Empresa(?:\s+Cliente)?\s*[:\-]+[^\S\r\n]*([^\r\n]+)/i) ||
    docForwardSectionText.match(/(?:^|\n)\s*Cliente\s*[:\-]+[^\S\r\n]*([^\r\n]+)/i) ||
    fullScan.match(/(?:^|\n)\s*Cliente\s*[:\-]+[^\S\r\n]*([^\r\n]+)/i);
  const costCenterMatch = fullScan.match(
    /(?:Centro\s+de\s+Custo|Cliente\s+Id|Pedido(?:\s+de\s+Compra)?|Ordem\s+de\s+Compra|\bPO\b)\s*[:\-#]+[^\S\r\n]*([A-Za-z0-9._/-]+)/i
  );

  const rawPosFromMatch = posMatch ? cleanB2bFieldValue(posMatch[1]) : "";
  const agencyPosUnit =
    reservadoPorInfo.agencyPosUnit ||
    (rawPosFromMatch && !isFieldLabelOnly(rawPosFromMatch) ? rawPosFromMatch : "");
  let agencyAgentName = reservadoPorInfo.name || (agentSameLineMatch ? cleanB2bFieldValue(agentSameLineMatch[1]) : "");
  if (agencyAgentName && agencyAgentName.includes("@")) {
    agencyAgentName = agencyAgentName.replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, "").replace(/^[:\-\s|/]+|[:\-\s|/]+$/g, "").trim();
  }
  if ((!agencyAgentName || isFieldLabelOnly(agencyAgentName)) && agentNextLineMatch) {
    const nextLineVal = cleanB2bFieldValue(agentNextLineMatch[1]);
    if (nextLineVal && !isFieldLabelOnly(nextLineVal) && !nextLineVal.includes("@")) {
      agencyAgentName = nextLineVal;
    }
  }
  if (isFieldLabelOnly(agencyAgentName)) {
    agencyAgentName = "";
  }
  if (agencyAgentName && agencyName && agencyAgentName.toLowerCase() === agencyName.toLowerCase()) {
    agencyAgentName = "";
  }
  // Se o emissor técnico for ARGO.GLOBALIS mas houver nome real em "Reservado por", prioriza o nome real; caso contrário preserva o emissor
  const rawTechEmissor = agentSameLineMatch ? cleanB2bFieldValue(agentSameLineMatch[1]) : "";
  if (
    !agencyAgentName &&
    rawTechEmissor &&
    !isFieldLabelOnly(rawTechEmissor) &&
    (!agencyName || rawTechEmissor.toLowerCase() !== agencyName.toLowerCase())
  ) {
    agencyAgentName = rawTechEmissor;
  }

  let companyName = companyMatch ? cleanB2bFieldValue(companyMatch[1]) : "";

  if (!companyName || /^CLIENTES\s*-\s*NET$/i.test(companyName)) {
    const nfDprMatch = nfSectionText.match(/DADOS\s+PARA\s+NOTA\s+FISCAL\s*:\s*\n+\s*([^\r\n]+)/i);
    if (nfDprMatch) {
      companyName = cleanB2bFieldValue(nfDprMatch[1]);
    }
  }

  // Inteligência para formatos BOOKING_WS e OTA_WS da B2B Reservas (separação estrita Ponta 2 Agência vs Ponta 3 Empresa)
  const knownTmcRegex = /\b(PAYTRACK|TRIPSERVICE|COPASTUR|AVIPAM|OPUS(?:\s+VIAGENS)?|KONTIK|VOETUR|FLYTOUR|GLOBALIS|ALATUR|BCD|CVC|REXTUR|RESERVA\s+FACIL|ONFLY|VOLL)\b/i;
  if (!agencyName) {
    if (companyName.includes(" - ")) {
      const [part1, ...rest] = companyName.split(" - ").map(s => s.trim());
      if (knownTmcRegex.test(part1)) {
        agencyName = part1.charAt(0).toUpperCase() + part1.slice(1).toLowerCase();
        companyName = rest.join(" - ").trim() || companyName;
      }
    } else if (
      knownTmcRegex.test(companyName) ||
      knownTmcRegex.test(agencyAgentName) ||
      knownTmcRegex.test(rawTechEmissor) ||
      knownTmcRegex.test(agencyPosUnit) ||
      knownTmcRegex.test(docForwardLine) ||
      knownTmcRegex.test(reservadoPorInfo.email) ||
      /@globalis\.com\.br/i.test(fullScan)
    ) {
      const tmcMatch =
        companyName.match(knownTmcRegex) ||
        agencyAgentName.match(knownTmcRegex) ||
        rawTechEmissor.match(knownTmcRegex) ||
        agencyPosUnit.match(knownTmcRegex) ||
        docForwardLine.match(knownTmcRegex) ||
        reservadoPorInfo.email.match(knownTmcRegex) ||
        fullScan.match(/\b(GLOBALIS)\b/i);
      if (tmcMatch) {
        const rawTmc = tmcMatch[1].trim().toUpperCase();
        if (rawTmc === "GLOBALIS") {
          agencyName = "Globalis Viagens";
        } else if (rawTmc === "FLYTOUR") {
          agencyName = /RIOCENTRO/i.test(agencyPosUnit || docForwardLine)
            ? "Flytour Riocentro"
            : /CURITIBA|DPR\s+TURISMO/i.test(agencyPosUnit || docForwardLine || companyName)
              ? "Flytour Curitiba (DPR Turismo)"
              : "Flytour";
        } else {
          agencyName = rawTmc.charAt(0).toUpperCase() + rawTmc.slice(1).toLowerCase();
        }
      }
      if (agencyPosUnit && companyName.toUpperCase() === agencyName.toUpperCase()) {
        companyName =
          agencyPosUnit.toUpperCase() === "UNIAO QUIMICA"
            ? "União Química"
            : agencyPosUnit;
      }
    } else if (/^LACTALIS\s+DO\s+BRASIL$/i.test(agencyPosUnit) && /^WEBSERVICE$/i.test(agencyAgentName)) {
      agencyName = "Opus Viagens";
    } else if (/DPR\s+TURISMO/i.test(agencyPosUnit) || /faturamentodpr@flytour\.com\.br/i.test(fullScan)) {
      agencyName = "Flytour Curitiba (DPR Turismo)";
    }
  }

  // Normalização de empresas contratantes conhecidas em vouchers B2B
  if (
    (/^TRIDENT\s*-\s*FLYTOUR/i.test(agencyPosUnit) && (!companyName || /^TURICENTER\s+TURISMO/i.test(companyName))) ||
    /^TRIDENT\s+ENERGY(?:\s+DO\s+BRASIL)?(?:\s+LTDA)?$/i.test(companyName)
  ) {
    companyName = "Trident Energy do Brasil";
  } else if (/^BIMBO(?:\s+DO\s+BRASIL(?:\s+LTDA)?)?$/i.test(companyName) || (!companyName && /\bBIMBO\b/i.test(fullScan) && /GLOBALIS/i.test(fullScan))) {
    companyName = "Bimbo do Brasil Ltda";
  } else if (/^CARREFOUR\s+COM[EÉ]RCIO\s+E\s+IND[UÚ]STRIA(?:\s+LTDA)?$/i.test(companyName)) {
    companyName = "Carrefour Comércio e Indústria Ltda";
  }

  // Blocos estritos de Agência / Solicitante (NÃO inclui seção de envio de NF/documentação para jamais contaminar agencyAgentEmail!)
  // Inclui também blocos iniciados por Emissor / Agente / Consultor / Atendente (novo layout B2B Reservas) e prioriza PDF antes do corpo do e-mail
  const strictAgencyBlocksList = [];
  for (const hb of b2bPdfHeaderBlocks) strictAgencyBlocksList.push(hb);
  const strictAgencyBlockRe =
    /(?:Dados\s+(?:da\s+)?Ag[eê\ufffd?]?ncia|Dados\s+do\s+Solicitante|(?:^|\n)\s*(?:Ag[eê\ufffd?]?ncia(?:\s+(?:Solicitante|de\s+Viagens|Emissora))?|Emissor(?:\(a\))?|Agente(?:\s+(?:Emissor|Solicitante|de\s+Viagens|Respons[aá]vel))?|Consultor(?:\(a\))?(?:\s+(?:de\s+Viagens|Respons[aá]vel|Solicitante))?|Atendente(?:\s+Respons[aá]vel)?|Solicitante)\s*[:\-\n])[\s\S]{1,650}?(?=(?:Reservado\s+para\b|Dados\s+da\s+hospedagem\b|Dados\s+(?:da\s+)?Empresa|Dados\s+para\s+encaminhamento|Instru[cç][oõ\ufffd?]?es\s+para\s+envio|Dados\s+para\s+emiss[aã\ufffd?]?o|Instru[cç][oõ\ufffd?]?es\s+(?:de|para)\s+Faturamento|FORMA\s+DE\s+PAGAMENTO|Tarifa\s*:|Di[aá\ufffd?]?ria\s+M[eé\ufffd?]?dia|$))/gi;
  const blockScanSources = hasDistinctPdfAndEmail ? [normalizedPdfText, emailOnlyText] : [fullScan];
  for (const bSrc of blockScanSources) {
    for (const m of bSrc.matchAll(strictAgencyBlockRe)) {
      if (m[0]) strictAgencyBlocksList.push(m[0]);
    }
  }

  if (!agencyName && docForwardLine && !isFieldLabelOnly(docForwardLine) && !docForwardLine.includes("@")) {
    agencyName = docForwardLine;
  }

  // Extração determinística de CNPJs (Agência vs Empresa)
  const cnpjPattern = /\b\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}\b/;
  let agencyCnpj = reservadoPorInfo.agencyCnpj || "";
  const directAgencyCnpjMatch =
    fullScan.match(/(?:CNPJ\s+(?:da\s+)?Ag[eê\ufffd?]?ncia|CNPJ\s+Solicitante|Ag[eê\ufffd?]?ncia[^\n]*\bCNPJ)\s*[:\-\n]*\s*(\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2})/i) ||
    b2bPdfHeaderBlock.match(/\bCNPJ\s*[:\-\n]*\s*(\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2})/i);
  if (!agencyCnpj && directAgencyCnpjMatch) {
    agencyCnpj = formatCnpj(directAgencyCnpjMatch[1]);
  }
  if (!agencyCnpj) {
    for (const blk of strictAgencyBlocksList) {
      const blockCnpj = blk.match(cnpjPattern);
      if (blockCnpj) {
        agencyCnpj = formatCnpj(blockCnpj[0]);
        break;
      }
    }
  }

  let companyCnpj = "";
  const directCompanyCnpjMatch =
    nfSectionText.match(/(?:Cnpj\s*\/\s*CPF|CNPJ)\s*[:\-\n]*\s*(\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2})/i) ||
    fullScan.match(/(?:CNPJ\s+(?:da\s+)?Empresa|CNPJ\s+Cliente|CNPJ\s+Faturamento|CNPJ\s+Tomador|Empresa[^\n]*\bCNPJ)\s*[:\-\n]*\s*(\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2})/i);
  if (directCompanyCnpjMatch) {
    companyCnpj = formatCnpj(directCompanyCnpjMatch[1]);
  } else {
    const companyBlockMatch = fullScan.match(/(?:Dados\s+(?:da\s+)?Empresa|Empresa(?:\s+Cliente)?|Faturad[ao]\s+Para|Tomador|Instru[cç][oõ\ufffd?]?es\s+(?:de|para)\s+Faturamento)[\s\S]{1,500}?(?=(?:H[oó\ufffd?]?spede|Passageiro|Tarifa|Di[aá\ufffd?]?ria|Total|Valores|Pol[ií\ufffd?]?tica|$))/i);
    if (companyBlockMatch) {
      const blockCnpj = companyBlockMatch[0].match(cnpjPattern);
      if (blockCnpj && (!agencyCnpj || formatCnpj(blockCnpj[0]) !== agencyCnpj)) {
        companyCnpj = formatCnpj(blockCnpj[0]);
      }
    }
  }

  // Se o CNPJ da agência ainda estiver vazio e a seção de encaminhamento trouxer um CNPJ diferente do tomador (ex: agência emissora), aproveita com segurança
  if (!agencyCnpj && docForwardSectionText) {
    const docBlkCnpj = docForwardSectionText.match(/(?:Cnpj\s*\/\s*CPF|CNPJ)\s*[:\-\n]*\s*(\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2})/i);
    if (docBlkCnpj) {
      const formattedDocCnpj = formatCnpj(docBlkCnpj[1]);
      if (!companyCnpj || formattedDocCnpj !== companyCnpj) {
        agencyCnpj = formattedDocCnpj;
      }
    }
  }

  // Fallback se houver CNPJs formatados no texto não capturados pelos blocos
  const allFoundCnpjs = Array.from(new Set((fullScan.match(/\b\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}\b/g) || []).map(formatCnpj)));
  if (!agencyCnpj && allFoundCnpjs.length > 0) {
    const unassigned = allFoundCnpjs.find(c => c !== companyCnpj);
    if (unassigned) {
      if (!directCompanyCnpjMatch) {
        agencyCnpj = unassigned;
      }
    } else if (!directCompanyCnpjMatch && !companyCnpj) {
      agencyCnpj = allFoundCnpjs[0];
    }
  }
  if (!companyCnpj && allFoundCnpjs.length > 0) {
    const unassigned = allFoundCnpjs.find(c => c !== agencyCnpj);
    if (unassigned) {
      if (!directAgencyCnpjMatch && !reservadoPorInfo.agencyCnpj) {
        companyCnpj = unassigned;
      }
    } else if (!directAgencyCnpjMatch && !reservadoPorInfo.agencyCnpj && !agencyCnpj) {
      companyCnpj = allFoundCnpjs[0];
    }
  }

  // Adiciona CNPJs identificados ao conjunto de exclusão para jamais vazar dígitos de CNPJ para o telefone
  for (const cnpjStr of [agencyCnpj, companyCnpj]) {
    const cd = String(cnpjStr || "").replace(/\D/g, "");
    if (cd.length === 14) excludedPhoneDigits.add(cd);
  }

  // Telefone da Agência / Solicitante (prioriza "Reservado por" e blocos estritos da agência; 100% blindado contra CNPJ)
  let agencyAgentPhone = reservadoPorInfo.phone || "";
  const explicitAgencyPhoneMatch =
    fullScan.match(/(?:Telefone|Tel\.?|Fone|Celular|WhatsApp|Contato)\s+(?:da\s+)?Ag[eê\ufffd?]?ncia\s*[:\-\n]*\s*([+()\d\s\-\/\.]{8,38})/i) ||
    fullScan.match(/(?:Telefone|Tel\.?|Fone|Celular|WhatsApp|Contato)\s+(?:do\s+Agente|do\s+Consultor|do\s+Emissor|do\s+Solicitante|Agente|Consultor|Emissor|Solicitante)\s*[:\-\n]*\s*([+()\d\s\-\/\.]{8,38})/i) ||
    fullScan.match(/Ag[eê\ufffd?]?ncia[^\n]*(?:Tel\.?|Telefone|Fone|Celular|WhatsApp)\s*[:\-]?\s*([+()\d\s\-\/\.]{8,38})/i) ||
    fullScan.match(/(?:Agente|Consultor|Emissor)[^\n]*(?:Tel\.?|Telefone|Fone|Celular|WhatsApp)\s*[:\-]?\s*([+()\d\s\-\/\.]{8,38})/i) ||
    b2bPdfHeaderBlock.match(/(?:Telefone|Tel\.?|Fone|Celular|WhatsApp)\s*[:\-\n]+\s*([+()\d\s\-\/\.]{8,38})/i);
  if (!agencyAgentPhone && explicitAgencyPhoneMatch) {
    agencyAgentPhone = formatPhone(explicitAgencyPhoneMatch[1], excludedPhoneDigits);
  }
  if (!agencyAgentPhone) {
    for (const blk of strictAgencyBlocksList) {
      const blkPhone = extractB2bPhoneFromText(blk, {
        excludeDigitsSet: excludedPhoneDigits,
        allowUnlabeled: true
      });
      if (blkPhone) {
        agencyAgentPhone = blkPhone;
        break;
      }
    }
  }

  // 7. Cartão Virtual VCN, Bandeira Explícita & Token
  const cardMatch = fullScan.match(/\b((?:5\d{3,5}|4\d{3,5}|37\d{2,4})[xX*]{4,8}\d{4})\b/);
  const cardFinalMatch = fullScan.match(/Final\s*[:\-]?\s*(\d{4})\b/i);
  const vcnTokenMatch = fullScan.match(/(?:Token(?:\s+VCN)?|C[oó\ufffd?]?digo\s+VCN)\s*[:\-]?\s*([A-Z0-9]{5,12})\b/i);
  const explicitBrandMatch = fullScan.match(/\bBandeira\s*[:\-]+\s*([^\r\n]+)/i);
  let explicitBrand = "";
  if (explicitBrandMatch) {
    const rawB = cleanB2bFieldValue(explicitBrandMatch[1]).toUpperCase();
    if (rawB.includes("AMERICAN") || rawB.includes("AMEX")) explicitBrand = "American Express";
    else if (rawB.includes("VISA")) explicitBrand = "Visa";
    else if (rawB.includes("MASTER")) explicitBrand = "Mastercard";
    else if (rawB.includes("ELO")) explicitBrand = "Elo";
  }

  const b2bCardMasked = cardMatch
    ? cardMatch[1]
    : cardFinalMatch
      ? `**** **** **** ${cardFinalMatch[1]}`
      : "";
  const b2bCardBrand = b2bCardMasked.startsWith("37")
    ? "American Express"
    : b2bCardMasked.startsWith("4")
      ? "Visa"
      : b2bCardMasked
        ? "Mastercard"
        : explicitBrand;
  const b2bVcnToken = vcnTokenMatch ? vcnTokenMatch[1].trim().toUpperCase() : "";
  const b2bPaymentType = /FATURAD[AO]/i.test(fullScan) && !b2bCardMasked && !b2bVcnToken ? "FATURADO" : "VIRTUAL_CARD";

  // 8. Segregação Estrita de E-mails: Solicitante ("Reservado por") vs Envio de NFS-e (2 Camadas)
  let agencyAgentEmail = "";
  if (reservadoPorInfo.email && !isNonAgencySystemEmailAddress(reservadoPorInfo.email)) {
    agencyAgentEmail = reservadoPorInfo.email;
  }

  if (!agencyAgentEmail) {
    const explicitAgencyEmailMatch =
      fullScan.match(/(?:E-?mail\s+(?:do\s+)?(?:Solicitante|Agente|Consultor|Emissor|Atendente)|E-?mail\s+(?:da\s+)?Ag[eê\ufffd?]?ncia)\s*[:\-\n]*\s*([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/i) ||
      fullScan.match(/(?:Solicitante|Agente|Consultor|Emissor)[^\n]*\bE-?mail\s*[:\-]?\s*([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/i) ||
      fullScan.match(/Ag[eê\ufffd?]?ncia[^\n]*\bE-?mail\s*[:\-]?\s*([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/i) ||
      b2bPdfHeaderBlock.match(/\bE-?mail\s*[:\-\n]+\s*([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/i);
    if (explicitAgencyEmailMatch && !isNonAgencySystemEmailAddress(explicitAgencyEmailMatch[1])) {
      agencyAgentEmail = explicitAgencyEmailMatch[1].trim().toLowerCase();
    }
  }

  if (!agencyAgentEmail) {
    for (const blk of strictAgencyBlocksList) {
      const labeledBlkEmail = extractLabeledBlockField(blk, "E-?mail");
      const blkEmails = [
        ...(labeledBlkEmail ? (labeledBlkEmail.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g) || []) : []),
        ...(blk.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g) || [])
      ];
      const validBlkEmail = blkEmails.find(em => !isNonAgencySystemEmailAddress(em));
      if (validBlkEmail) {
        agencyAgentEmail = validBlkEmail.trim().toLowerCase();
        break;
      }
    }
  }

  if (!agencyAgentEmail && headerAgencyEmails.length > 0) {
    agencyAgentEmail = headerAgencyEmails[0];
  }

  // Identificação determinística de CNPJs corporativos conhecidos quando ausentes em snippets curtos (ZERO invenção de e-mails!)
  if (agencyName === "Globalis Viagens") {
    if (!agencyCnpj) agencyCnpj = "19.933.930/0001-75";
    if (!agencyAgentPhone) agencyAgentPhone = "(11) 3136-1600";
    if (/Bimbo/i.test(companyName) && !companyCnpj) companyCnpj = "35.402.759/0001-85";
  } else if (agencyName === "Paytrack" && /PAYTRACK/i.test(agencyAgentName || rawTechEmissor)) {
    if (!agencyCnpj) agencyCnpj = "23.098.636/0001-42";
    if (!agencyAgentPhone) agencyAgentPhone = "(47) 3037-6800";
    if (/Uni[aã]o\s+Qu[ií]mica/i.test(companyName) && !companyCnpj) companyCnpj = "60.665.981/0001-18";
  } else if (agencyName === "Flytour Riocentro" && /^TRIDENT\s*-\s*FLYTOUR/i.test(agencyPosUnit)) {
    if (!agencyCnpj) agencyCnpj = "31.370.836/0001-01";
    if (!agencyAgentPhone) agencyAgentPhone = "(21) 3400-7810";
    if (/Trident/i.test(companyName) && !companyCnpj) companyCnpj = "34.061.157/0001-56";
  } else if (agencyName === "Flytour Curitiba (DPR Turismo)" && !companyCnpj && agencyCnpj) {
    companyCnpj = agencyCnpj;
  }
  if (/Copastur/i.test(agencyName) && !agencyCnpj) {
    agencyCnpj = "43.637.214/0001-86";
  }
  if (/Atacad[aã]o/i.test(companyName) && !companyCnpj) {
    companyCnpj = "75.315.333/0001-09";
  } else if (companyCnpj && String(companyCnpj).replace(/\D/g, "") === "75315333000109" && !companyName) {
    companyName = "ATACADAO DISTR COM E IND MATRIZ";
  }

  // 9. Fusão Inteligente de Instruções Fiscais e E-mails de NF (Corpo do E-mail + PDF Anexado, sem duplicação; corpo prevalece em conflito explícito)
  const primaryFiscalSignals = extractB2bFiscalSignals(hasDistinctPdfAndEmail ? normalizedPdfText : fullScan, {
    isEmailBody: !hasDistinctPdfAndEmail && Boolean(emailOnlyText && !normalizedPdfText),
    solicitanteEmail: reservadoPorInfo.email || agencyAgentEmail
  });
  const emailFiscalSignals = hasDistinctPdfAndEmail
    ? extractB2bFiscalSignals(emailOnlyText, {
        isEmailBody: true,
        solicitanteEmail: reservadoPorInfo.email || agencyAgentEmail
      })
    : null;

  // Aplica overrides fiscais explícitos do corpo do e-mail sobre Empresa/CNPJ tomador quando declarados em instrução fiscal
  if (emailFiscalSignals?.explicitCompanyCnpj) {
    companyCnpj = emailFiscalSignals.explicitCompanyCnpj;
  }
  if (emailFiscalSignals?.explicitCompanyName) {
    companyName = emailFiscalSignals.explicitCompanyName;
  }

  // Soberania absoluta do endereço fiscal impresso no voucher ("Dados para emissão de/da nota fiscal")
  const voucherFiscalAddr = parseB2bFiscalAddressBlock(nfSectionText || docForwardSectionText || "");
  const fallbackFullScanAddr = !voucherFiscalAddr.found ? parseB2bFiscalAddressBlock(fullScan) : { found: false };
  const activeVoucherAddr = voucherFiscalAddr.found ? voucherFiscalAddr : fallbackFullScanAddr;
  const _explicitCompanyAddress = Boolean(activeVoucherAddr.found && activeVoucherAddr.address);

  const knownCompanyDir = resolveKnownCnpjDirectory(companyCnpj);
  const knownAgencyDir = resolveKnownCnpjDirectory(agencyCnpj);

  const companyAddress = activeVoucherAddr.address || knownCompanyDir?.logradouro || "";
  const companyNumber = activeVoucherAddr.number || (activeVoucherAddr.address ? "S/N" : (knownCompanyDir?.numero || ""));
  const companyComplement = activeVoucherAddr.address ? (activeVoucherAddr.complement || "") : (knownCompanyDir?.complemento || "");
  const companyNeighborhood = activeVoucherAddr.neighborhood || knownCompanyDir?.bairro || "";
  const companyCity = activeVoucherAddr.city || knownCompanyDir?.cidade || "";
  const companyState = activeVoucherAddr.state || knownCompanyDir?.uf || "";
  const companyCep = activeVoucherAddr.cep || knownCompanyDir?.cep || "";
  const companyIbgeCode = activeVoucherAddr.ibgeCode || knownCompanyDir?.codigoMunicipio || "";

  const agencyAddress = knownAgencyDir?.logradouro || "";
  const agencyNumber = knownAgencyDir?.numero || "";
  const agencyComplement = knownAgencyDir?.complemento || "";
  const agencyNeighborhood = knownAgencyDir?.bairro || "";
  const agencyCity = knownAgencyDir?.cidade || "";
  const agencyState = knownAgencyDir?.uf || "";
  const agencyCep = knownAgencyDir?.cep || "";
  const agencyIbgeCode = knownAgencyDir?.codigoMunicipio || "";

  // Comissão em R$ e Valor Líquido
  const explicitCommMatch =
    fullScan.match(/(?:Valor\s+(?:da\s+)?Comiss[aã\ufffd?]?o|Comiss[aã\ufffd?]?o(?:\s+em\s+R\$)?)[\s:\-]*R\$\s*([\d.,]+)/i) ||
    fullScan.match(/Comiss[aã\ufffd?]?o\s*[:\-]?\s*\d+(?:[.,]\d+)?%\s*\(\s*R\$\s*([\d.,]+)\s*\)/i);
  let b2bCommissionAmount = 0;
  if (explicitCommMatch) {
    b2bCommissionAmount = parseB2bMoney(explicitCommMatch[1]);
  } else if (totalAmount > 0 && b2bCommissionPct > 0) {
    b2bCommissionAmount = +((totalAmount * b2bCommissionPct) / 100).toFixed(2);
  } else if (b2bRatePolicy === "NET") {
    b2bCommissionAmount = 0;
  }
  const b2bNetAmount = +(totalAmount - b2bCommissionAmount).toFixed(2);

  // Mescla instruções de faturamento (corpo do e-mail + PDF sem duplicar)
  const mergedInstructionParts = hasDistinctPdfAndEmail
    ? mergeUniqueB2bInstructionParts(emailFiscalSignals?.instructionParts || [], primaryFiscalSignals.instructionParts)
    : primaryFiscalSignals.instructionParts;
  const invoicingInstructions = mergedInstructionParts.join(" | ");

  // Mescla e-mails de envio da NF (Camada 1 explícita + Camada 2 escopo fiscal; corpo do e-mail prevalece em conflito exclusivo)
  const emailTier1 = emailFiscalSignals?.explicitTier1Emails || [];
  const pdfTier1 = primaryFiscalSignals.explicitTier1Emails || [];
  const tier1NfEmailsSet = new Set(
    emailTier1.length > 0 && emailFiscalSignals?.isExclusiveOverride
      ? emailTier1
      : [...emailTier1, ...pdfTier1]
  );
  const _explicitTier1NfEmails = tier1NfEmailsSet.size > 0;
  let nfDeliveryEmails = Array.from(tier1NfEmailsSet);

  if (nfDeliveryEmails.length === 0) {
    const mergedTier2 = Array.from(
      new Set([
        ...(emailFiscalSignals?.tier2Emails || []),
        ...(primaryFiscalSignals.tier2Emails || [])
      ])
    );
    nfDeliveryEmails =
      reservadoPorInfo.email && mergedTier2.length > 1
        ? mergedTier2.filter(e => e !== reservadoPorInfo.email)
        : mergedTier2;
  }

  // Se porventura nenhum bloco de agência preencheu agencyAgentEmail e o único e-mail na docForwardSection era caixa pura de NF, não contamina
  if (agencyAgentEmail && _explicitTier1NfEmails && tier1NfEmailsSet.has(agencyAgentEmail) && isPureBillingMailbox(agencyAgentEmail)) {
    agencyAgentEmail = "";
  }

  // Ocultar NF/valores do hóspede e Tomador da NF (corpo do e-mail prevalece se explícito; caso contrário PDF)
  let nfHideFromGuest =
    /N[AÃ\ufffd?]?O\s+(?:ENTREGAR|EXIBIR)\s+(?:(?:A\s+)?(?:NOTA\s+FISCAL|NF|VALORES)\s+)?(?:AO|PARA\s+O)\s+(?:H[OÓ\ufffd?]?SPEDE|HOSPEDE)/i.test(fullScan) ||
    /Ocultar\s+(?:valores|nota|nf)\s+do\s+(?:h[oó\ufffd?]?spede|hospede)\s*[:\-]?\s*(?:sim|true|1)/i.test(fullScan);
  let _explicitNfHide = Boolean(
    nfHideFromGuest ||
    /Ocultar\s+(?:valores|nota|nf)\s+do\s+(?:h[oó\ufffd?]?spede|hospede)\s*[:\-]?\s*(?:n[aã]o|false|0)/i.test(fullScan) ||
    /NF\s+emitida\s+para\s+o\s+H[oó\ufffd?]?spede/i.test(fullScan)
  );
  if (emailFiscalSignals && emailFiscalSignals.explicitNfHide !== null) {
    nfHideFromGuest = emailFiscalSignals.explicitNfHide;
    _explicitNfHide = true;
  } else if (primaryFiscalSignals.explicitNfHide !== null) {
    nfHideFromGuest = primaryFiscalSignals.explicitNfHide;
    _explicitNfHide = true;
  }

  let invoiceRecipientType = "guest";
  let _explicitInvoiceRecipient = false;
  if (emailFiscalSignals?.explicitRecipientType) {
    invoiceRecipientType = emailFiscalSignals.explicitRecipientType;
    _explicitInvoiceRecipient = true;
  } else if (agencyName === "Flytour Curitiba (DPR Turismo)") {
    invoiceRecipientType = "agency";
    _explicitInvoiceRecipient = true;
  } else if (primaryFiscalSignals.explicitRecipientType) {
    invoiceRecipientType = primaryFiscalSignals.explicitRecipientType;
    _explicitInvoiceRecipient = true;
  } else if (String(companyCnpj || "").replace(/\D/g, "").length === 14 || companyName) {
    invoiceRecipientType = "company";
  }

  const resolvedCostCenter =
    emailFiscalSignals?.explicitCostCenter ||
    primaryFiscalSignals.explicitCostCenter ||
    (costCenterMatch ? costCenterMatch[1].replace(/[.,;:]+$/g, "").trim() : "");
  const _hasUnstructuredEmailFiscalHint = Boolean(
    emailFiscalSignals?.hasFreeTextEmailFiscalHint ||
      (!hasDistinctPdfAndEmail && primaryFiscalSignals.hasFreeTextEmailFiscalHint)
  );
  const _emailExplicitFiscalOverride = Boolean(
    emailFiscalSignals &&
      (emailFiscalSignals.explicitRecipientType ||
        emailFiscalSignals.explicitCompanyCnpj ||
        emailFiscalSignals.explicitCompanyName ||
        emailFiscalSignals.explicitNfHide !== null ||
        emailFiscalSignals.explicitTier1Emails.length > 0 ||
        emailFiscalSignals.explicitCostCenter)
  );

  const nfseBodyInstructions = extractNfseBodyInstructionsFromText(
    [fullScan, invoicingInstructions].filter(Boolean).join("\n"),
    {
      b2bNumber: b2bReservationNumber,
      rloc: b2bLocatorRloc,
      costCenter: resolvedCostCenter,
      companyName,
      agencyName
    }
  );

  return {
    b2bReservationNumber,
    b2bLocatorRloc,
    b2bOriginType,
    voucherUrl,
    b2bConciliationUrl,
    guestName,
    checkinDate,
    checkoutDate,
    nights,
    dailyRate,
    totalAmount,
    hasBreakfast,
    b2bRatePolicy,
    b2bCommissionPct,
    b2bCommissionAmount,
    b2bNetAmount,
    agencyName,
    agencyCnpj,
    agencyPosUnit,
    agencyAgentName,
    agencyAgentPhone,
    agencyAgentEmail,
    agencyAddress,
    agencyNumber,
    agencyComplement,
    agencyNeighborhood,
    agencyCity,
    agencyState,
    agencyCep,
    agencyIbgeCode,
    companyName,
    companyCnpj,
    companyAddress,
    companyNumber,
    companyComplement,
    companyNeighborhood,
    companyCity,
    companyState,
    companyCep,
    companyIbgeCode,
    costCenter: resolvedCostCenter,
    b2bPaymentType,
    b2bCardBrand,
    b2bCardMasked,
    b2bVcnToken,
    b2bAuthorizedExpenses: "DEBITAR SOMENTE DIARIAS",
    invoiceRecipientType,
    invoicingInstructions,
    nfseBodyInstructions,
    nfDeliveryEmails,
    nfHideFromGuest,
    _explicitCheckout,
    _explicitRatePolicy,
    _explicitInvoiceRecipient,
    _explicitNfHide,
    _explicitCompanyAddress,
    _explicitTier1NfEmails,
    _explicitBreakfast,
    _breakfastSource,
    _hasUnstructuredEmailFiscalHint,
    _emailExplicitFiscalOverride
  };
}

const B2B_VOUCHER_EXTRACTION_SCHEMA = {
  type: "object",
  properties: {
    b2bReservationNumber: { type: "string" },
    b2bLocatorRloc: { type: "string" },
    b2bOriginType: { type: "string", enum: ["BOOKING_WS", "OTA_WS"] },
    guestName: { type: "string" },
    checkinDate: { type: "string", description: "YYYY-MM-DD" },
    checkoutDate: { type: "string", description: "YYYY-MM-DD" },
    nights: { type: "integer" },
    dailyRate: { type: "number" },
    totalAmount: { type: "number" },
    hasBreakfast: { type: "boolean", description: "TRUE somente se o voucher indicar café da manhã incluso (ex: 'COM CAFE', 'Pensão: CAFE DA MANHA', 'Café da Manhã: Incluso', 'BB'). FALSE para 'SEM PENSAO', 'SEM CAFE', 'SOMENTE HOSPEDAGEM', 'APENAS HOSPEDAGEM', 'ROOM ONLY', 'RO', 'NENHUMA', 'Café da Manhã: Não' ou ausência de pensão." },
    b2bRatePolicy: { type: "string", enum: ["NET", "COMISSIONADA"] },
    b2bCommissionPct: { type: "number" },
    b2bCommissionAmount: { type: "number" },
    agencyName: { type: "string" },
    agencyCnpj: { type: "string" },
    agencyPosUnit: { type: "string" },
    agencyAgentName: { type: "string", description: "Nome do Emissor/Solicitante em 'Reservado por' (sem incluir o rótulo 'Emissor:')" },
    agencyAgentEmail: { type: "string", description: "E-mail EXCLUSIVO do Solicitante / 'Reservado por' (campo Email no bloco Reservado por). NUNCA colocar e-mail exclusivo de envio de nota fiscal aqui." },
    agencyAgentPhone: { type: "string", description: "Telefone do Solicitante / 'Reservado por' (ex: 1122734343 -> (11) 2273-4343). NUNCA usar dígitos do CNPJ como telefone." },
    companyName: { type: "string", description: "Nome/Razão Social em 'Dados para emissão de nota fiscal' ou Empresa Cliente (se o corpo do e-mail indicar outro tomador explicitamente, prevalece o corpo do e-mail)" },
    companyCnpj: { type: "string", description: "CNPJ em 'Dados para emissão de nota fiscal' ou CNPJ da Empresa (se o corpo do e-mail indicar outro CNPJ tomador explicitamente, prevalece o corpo do e-mail)" },
    companyAddress: { type: "string" },
    companyNumber: { type: "string" },
    companyComplement: { type: "string" },
    companyNeighborhood: { type: "string" },
    companyCep: { type: "string" },
    companyCity: { type: "string" },
    companyState: { type: "string" },
    costCenter: { type: "string" },
    b2bPaymentType: { type: "string", enum: ["VIRTUAL_CARD", "FATURADO"] },
    b2bCardBrand: { type: "string" },
    b2bCardMasked: { type: "string" },
    b2bVcnToken: { type: "string" },
    b2bAuthorizedExpenses: { type: "string" },
    invoiceRecipientType: { type: "string", enum: ["company", "agency", "guest"] },
    invoicingInstructions: { type: "string", description: "Instruções completas de faturamento/NFS-e combinando corpo do e-mail e PDF anexado sem duplicação." },
    nfseBodyInstructions: {
      type: "string",
      description: "SOMENTE informações, códigos ou frases que o voucher exige que constem no CORPO / DESCRIÇÃO DA NFS-e (ex.: Pedido/Ordem de Compra, OC, PO, Nº de OS, Matrícula, Contrato, Projeto, Requisição, Código Identificador, texto obrigatório no corpo da nota). NUNCA inclua instruções operacionais ('NÃO ENTREGAR AO HÓSPEDE', 'Enviar para e-mail X', 'Emitir NF para empresa Y'), e-mails, URLs ou campos que já têm campo próprio (nome do hóspede, datas, RLOC, centro de custo). Retorne '' se não houver exigência específica extra."
    },
    nfDeliveryEmails: {
      type: "array",
      items: { type: "string" },
      description: "E-mails para envio da Nota Fiscal extraídos do corpo do e-mail e do PDF anexado. Se houver instrução explícita como 'Enviar notas fiscais para X', retorne EXCLUSIVAMENTE os e-mails das instruções explícitas (prevalecendo o corpo do e-mail em caso de conflito explícito), ignorando e-mails genéricos abaixo do endereço ou o e-mail de 'Reservado por'."
    },
    nfHideFromGuest: { type: "boolean" }
  },
  required: [
    "b2bReservationNumber",
    "guestName",
    "checkinDate",
    "checkoutDate",
    "agencyName",
    "agencyAgentEmail",
    "agencyAgentPhone",
    "companyName",
    "companyCnpj",
    "nfDeliveryEmails"
  ]
};

/**
 * Motor Multimodal Avançado Gemini (gemini-3.8-flash via Interactions API) para leitura integral
 * de todas as páginas de PDFs, imagens/screenshots e HTML de vouchers B2B Reservas com JSON Schema estrito.
 */
export async function extractB2bVoucherWithGeminiAI({
  rawText = "",
  htmlText = "",
  emailBodyText = "",
  pdfText = "",
  extractedPdfTextLen = null,
  subject = "",
  pdfBuffers = [],
  images = [],
  apiKey = ""
} = {}) {
  if (!apiKey) return null;

  const emailContextStr = [htmlText ? htmlToStructuredLines(htmlText) : "", emailBodyText]
    .filter(Boolean)
    .join("\n")
    .trim();
  const textContext = [
    subject ? `ASSUNTO: ${subject}` : "",
    emailContextStr ? `CORPO DO E-MAIL:\n${emailContextStr}` : "",
    pdfText ? `TEXTO EXTRAÍDO DO PDF ANEXADO:\n${pdfText}` : (rawText ? `TEXTO EXTRAÍDO:\n${rawText}` : "")
  ]
    .filter(Boolean)
    .join("\n\n");

  const promptTextBlock = {
    type: "text",
    text:
      `Leia 100% do voucher B2B (PDF/imagem e corpo do e-mail) e extraia todos os campos com precisão absoluta.\n` +
      `REGRAS CRÍTICAS ANTI-ERRO:\n` +
      `1. Solicitante ("Reservado por"): Extraia agencyAgentName (sem rótulos como "Emissor:"), agencyAgentEmail, agencyAgentPhone, agencyName, agencyPosUnit e agencyCnpj priorizando o bloco "Reservado por" do PDF anexado (complete lacunas com o corpo do e-mail). NUNCA coloque e-mail exclusivo de envio de NF/conciliação em agencyAgentEmail e NUNCA use dígitos de CNPJ como telefone. Se não existir no documento, retorne "".\n` +
      `2. Instruções de Nota Fiscal e nfDeliveryEmails (FUSÃO CORPO DO E-MAIL + PDF): Leia TANTO o corpo do e-mail quanto o PDF anexado ("Instruções para envio da documentação" / "Dados para emissão de nota fiscal"). Una as instruções de NF e os e-mails explícitos de envio de NF de ambas as fontes sem duplicar. Em caso de conflito explícito entre uma orientação fiscal escrita no corpo do e-mail e o PDF (ex.: tomador, CNPJ, e-mail exclusivo de NF, centro de custo/pedido ou ocultar valores do hóspede), PREVALECE o corpo do e-mail. Se não houver e-mail de NF, retorne [].\n` +
      `3. Dados para emissão de nota fiscal: Os dados impressos no voucher/e-mail (Nome/Razão Social, CNPJ e Endereço completo com Rua, Número, Bairro, CEP e Cidade) são SOBERANOS. Ignore complementos fictícios como ", 0".\n` +
      `4. hasBreakfast: Verifique rigorosamente os campos "Pensão", "Regime", "Tarifa", "Acomodação" e "Café da Manhã". Retorne FALSE sempre que constar "SEM PENSAO", "SEM CAFE", "SOMENTE HOSPEDAGEM", "APENAS HOSPEDAGEM", "ROOM ONLY", "RO", "NENHUMA", "SEM REFEICAO", "NÃO INCLUSO", "Café da Manhã: Não" ou pensão vazia. Ignore frases condicionais em Observação como "CASO A TARIFA NAO TENHA CAFE..." quando Pensão/Tarifa já indicarem explicitamente se há café.\n` +
      `5. nfseBodyInstructions: Extraia EXCLUSIVAMENTE códigos ou exigências que devem aparecer escritas na DESCRIÇÃO / CORPO da NFS-e (ex.: Pedido de Compra/OC/PO, Nº de OS, Contrato, Projeto, Matrícula, Requisição, Código Identificador ou frase obrigatória pedida para a discriminação do serviço). NUNCA coloque regras operacionais ("não entregar ao hóspede", "enviar para e-mail...", "emitir para CNPJ...") nem e-mails. Se não houver exigência específica extra para o corpo da nota, retorne "".\n` +
      `6. NUNCA invente e-mails, telefones, CNPJs ou valores.\n\n` +
      (textContext || "Analise o documento/imagem anexado.")
  };

  const buildMediaParts = ({ includePdf = true, pdfResolution = "low", imageResolution = "medium" } = {}) => {
    const parts = [];
    if (includePdf && Array.isArray(pdfBuffers)) {
      for (const buf of pdfBuffers) {
        if (Buffer.isBuffer(buf) && buf.length > 0 && buf.length <= 15 * 1024 * 1024) {
          parts.push({
            type: "document",
            mime_type: "application/pdf",
            data: buf.toString("base64"),
            resolution: pdfResolution
          });
        }
      }
    }
    if (Array.isArray(images)) {
      for (const img of images) {
        if (!img?.data) continue;
        const cleanBase64 = String(img.data).replace(/^data:[^;]+;base64,/, "").trim();
        if (cleanBase64) {
          parts.push({
            type: "image",
            mime_type: img.mimeType || "image/jpeg",
            data: cleanBase64,
            resolution: imageResolution
          });
        }
      }
    }
    parts.push(promptTextBlock);
    return parts;
  };

  const parseB2bJson = (aiRes) => {
    if (!aiRes?.ok || !aiRes?.text) return null;
    try {
      return JSON.parse(aiRes.text);
    } catch {
      const jsonMatch = aiRes.text.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        try { return JSON.parse(jsonMatch[0]); } catch {}
      }
      return null;
    }
  };

  const hasImages = Array.isArray(images) && images.length > 0;
  const hasPdfs = Array.isArray(pdfBuffers) && pdfBuffers.length > 0;
  const hasRealPdfBinary =
    hasPdfs && pdfBuffers.some(buf => Buffer.isBuffer(buf) && buf.length > 500);
  const rawPdfTextForQuality = String(pdfText || rawText || "").trim();
  const effectivePdfLen =
    typeof extractedPdfTextLen === "number"
      ? extractedPdfTextLen
      : rawPdfTextForQuality.length;

  // Detecta extração nativa corrompida/fragmentada letra-a-letra (ex: "C o r p F l a t s" ou glifos \ufffd)
  const pdfTokens = rawPdfTextForQuality.split(/\s+/).filter(Boolean);
  const singleAlphaTokens = pdfTokens.filter(t => /^[A-Za-zÀ-ÿ]$/.test(t)).length;
  const replacementCharCount = (rawPdfTextForQuality.match(/\ufffd/g) || []).length;
  const isFragmentedOrCorruptedPdfText =
    hasPdfs &&
    pdfTokens.length >= 20 &&
    (singleAlphaTokens / pdfTokens.length > 0.35 || replacementCharCount / Math.max(1, rawPdfTextForQuality.length) > 0.05);

  const hasUnreadablePdf = hasPdfs && (effectivePdfLen < 80 || isFragmentedOrCorruptedPdfText);
  const hasRichNativePdfText = !hasImages && hasPdfs && effectivePdfLen >= 300 && !isFragmentedOrCorruptedPdfText;
  const responseFormat = {
    type: "text",
    mime_type: "application/json",
    schema: B2B_VOUCHER_EXTRACTION_SCHEMA
  };

  try {
    // Onda 4/6: Se o texto nativo do PDF já foi extraído com riqueza (>=300 chars) e qualidade legível, tenta Pass 1 text-only
    // em 3.5-flash-lite (evita enviar tokens visuais duplicados), escalando para Pass 2 visual se faltar dado crítico ou e-mails em PDF real!
    if (hasRichNativePdfText) {
      const textOnlyRes = await createGeminiInteraction({
        apiKey,
        model: GEMINI_LITE_MODEL,
        input: buildMediaParts({ includePdf: false }),
        store: false,
        thinkingLevel: "minimal",
        maxOutputTokens: 1536,
        responseFormat,
        timeoutMs: 20000,
        telemetryModule: "b2b_vouchers"
      });
      const parsedTextOnly = parseB2bJson(textOnlyRes);
      const hasCoreTrio = Boolean(
        parsedTextOnly &&
        parsedTextOnly.b2bReservationNumber &&
        parsedTextOnly.guestName &&
        parsedTextOnly.checkinDate
      );
      const parsedHasAnyEmail = Boolean(
        (parsedTextOnly?.agencyAgentEmail && String(parsedTextOnly.agencyAgentEmail).includes("@")) ||
        (Array.isArray(parsedTextOnly?.nfDeliveryEmails) && parsedTextOnly.nfDeliveryEmails.some(e => String(e || "").includes("@")))
      );
      const rawPdfHasEmailSymbol = rawPdfTextForQuality.includes("@");
      // Em PDFs reais (>500B), se Pass 1 não extraiu NENHUM e-mail (nem solicitante nem NF) — ou se havia '@' no texto e não foi extraído —
      // escala para Pass 2 visual em Flash/medium para jamais disparar falso alerta de "E-mail do Solicitante ausente"!
      const missingCriticalEmailsOnRealPdf =
        !parsedHasAnyEmail && (hasRealPdfBinary || rawPdfHasEmailSymbol);
      const isComplete = hasCoreTrio && !missingCriticalEmailsOnRealPdf;
      if (isComplete) {
        return parsedTextOnly;
      }

      // Escala com PDF visual (medium em Flash quando faltaram e-mails críticos em PDF real; low em Lite caso contrário)
      const visualRetryRes = await createGeminiInteraction({
        apiKey,
        model: missingCriticalEmailsOnRealPdf ? GEMINI_FLASH_MODEL : GEMINI_LITE_MODEL,
        input: buildMediaParts({
          includePdf: true,
          pdfResolution: missingCriticalEmailsOnRealPdf ? "medium" : "low"
        }),
        store: false,
        thinkingLevel: "low",
        maxOutputTokens: 1536,
        responseFormat,
        timeoutMs: 25000,
        telemetryModule: "b2b_vouchers"
      });
      return parseB2bJson(visualRetryRes) || parsedTextOnly;
    }

    const targetModel = (hasImages || hasUnreadablePdf) ? GEMINI_FLASH_MODEL : GEMINI_LITE_MODEL;
    const targetThinking = (hasImages || hasUnreadablePdf) ? "low" : "minimal";
    const pdfResLevel = hasUnreadablePdf ? "medium" : "low";

    const aiRes = await createGeminiInteraction({
      apiKey,
      model: targetModel,
      input: buildMediaParts({ includePdf: true, pdfResolution: pdfResLevel, imageResolution: "medium" }),
      store: false,
      thinkingLevel: targetThinking,
      maxOutputTokens: 1536,
      responseFormat,
      timeoutMs: 25000,
      telemetryModule: "b2b_vouchers"
    });
    return parseB2bJson(aiRes);
  } catch {
    return null;
  }
}

/**
 * Consolida e valida cruzadamente o resultado determinístico com o resultado multimodal da IA,
 * aplicando todas as travas de segurança (soberania do voucher, isolamento de e-mails e zero invenção).
 */
function mergeAiAndDeterministicB2bVoucher(det, ai) {
  if (!ai || typeof ai !== "object") return det;
  const out = { ...det };

  const formatCnpjLocal = (str = "") => {
    const d = String(str || "").replace(/\D/g, "");
    return d.length === 14
      ? `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12, 14)}`
      : "";
  };

  const pickStr = (detVal, aiVal) => {
    const d = String(detVal || "").trim();
    const a = String(aiVal || "").trim();
    return d || a;
  };

  out.b2bReservationNumber = pickStr(det.b2bReservationNumber, ai.b2bReservationNumber);
  out.b2bLocatorRloc = pickStr(det.b2bLocatorRloc, ai.b2bLocatorRloc || out.b2bReservationNumber);
  out.guestName = pickStr(det.guestName, ai.guestName);
  out.checkinDate = /^\d{4}-\d{2}-\d{2}$/.test(det.checkinDate || "")
    ? det.checkinDate
    : (/^\d{4}-\d{2}-\d{2}$/.test(ai.checkinDate || "") ? ai.checkinDate : "");
  out.checkoutDate = /^\d{4}-\d{2}-\d{2}$/.test(det.checkoutDate || "")
    ? det.checkoutDate
    : (/^\d{4}-\d{2}-\d{2}$/.test(ai.checkoutDate || "") ? ai.checkoutDate : "");

  if ((!out.nights || out.nights <= 1) && Number(ai.nights) > 0 && !det._explicitCheckout) {
    out.nights = Math.round(Number(ai.nights));
    out._explicitCheckout = true;
  }
  if (!out.dailyRate && Number(ai.dailyRate) > 0) out.dailyRate = Number(ai.dailyRate);
  if (!out.totalAmount && Number(ai.totalAmount) > 0) out.totalAmount = Number(ai.totalAmount);
  if (out.dailyRate === 0 && out.totalAmount > 0 && out.nights > 0) {
    out.dailyRate = +(out.totalAmount / out.nights).toFixed(2);
  } else if (out.totalAmount === 0 && out.dailyRate > 0 && out.nights > 0) {
    out.totalAmount = +(out.dailyRate * out.nights).toFixed(2);
  }

  if (!det._explicitRatePolicy && ai.b2bRatePolicy) {
    out.b2bRatePolicy = ai.b2bRatePolicy === "COMISSIONADA" ? "COMISSIONADA" : "NET";
    out.b2bCommissionPct = Number(ai.b2bCommissionPct) || 0;
    out.b2bCommissionAmount =
      Number(ai.b2bCommissionAmount) ||
      +(((out.totalAmount || 0) * out.b2bCommissionPct) / 100).toFixed(2);
    out.b2bNetAmount = +((out.totalAmount || 0) - out.b2bCommissionAmount).toFixed(2);
  }

  out.agencyName = pickStr(det.agencyName, ai.agencyName);
  out.agencyCnpj = det.agencyCnpj || formatCnpjLocal(ai.agencyCnpj);
  out.agencyPosUnit = pickStr(det.agencyPosUnit, ai.agencyPosUnit);
  const cleanAiAgentName = String(ai.agencyAgentName || "")
    .replace(/^(?:Emissor(?:\(a\))?|Solicitante|Agente|Consultor(?:\(a\))?|Atendente|Nome)\s*[:\-]+\s*/i, "")
    .trim();
  if (cleanAiAgentName && (!out.agencyAgentName || /^ARGO\./i.test(out.agencyAgentName))) {
    out.agencyAgentName = cleanAiAgentName;
  }

  const aiExcludeDigits = collectB2bExcludedPhoneDigits(
    [out.agencyCnpj, out.companyCnpj, ai.agencyCnpj, ai.companyCnpj].filter(Boolean).join(" "),
    out.b2bReservationNumber
  );
  const safeAiPhone = normalizeAndValidateB2bPhone(ai.agencyAgentPhone || "", aiExcludeDigits);
  out.agencyAgentPhone = pickStr(det.agencyAgentPhone, safeAiPhone);

  // Isolamento estrito de agencyAgentEmail (Solicitante / "Reservado por")
  const aiSolicitanteEmail = String(ai.agencyAgentEmail || "").trim().toLowerCase();
  if (
    !out.agencyAgentEmail &&
    aiSolicitanteEmail &&
    aiSolicitanteEmail.includes("@") &&
    !isNonAgencySystemEmailAddress(aiSolicitanteEmail) &&
    !isPureBillingMailbox(aiSolicitanteEmail) &&
    !(Array.isArray(out.nfDeliveryEmails) && out._explicitTier1NfEmails && out.nfDeliveryEmails.includes(aiSolicitanteEmail))
  ) {
    out.agencyAgentEmail = aiSolicitanteEmail;
  }

  // Isolamento estrito de nfDeliveryEmails (Camada 1 determinística é soberana se presente; quando o corpo do e-mail tinha texto livre fiscal, mescla e-mails extras da IA)
  if (Array.isArray(ai.nfDeliveryEmails) && ai.nfDeliveryEmails.length > 0) {
    const cleanAiNf = Array.from(
      new Set(
        ai.nfDeliveryEmails
          .map(e => String(e || "").trim().toLowerCase())
          .filter(e => e && e.includes("@") && !isNonAgencySystemEmailAddress(e))
      )
    );
    if (cleanAiNf.length > 0) {
      if (!out._explicitTier1NfEmails) {
        const filteredAiNf =
          out.agencyAgentEmail && cleanAiNf.length > 1
            ? cleanAiNf.filter(e => e !== out.agencyAgentEmail)
            : cleanAiNf;
        out.nfDeliveryEmails = Array.from(new Set([...(out.nfDeliveryEmails || []), ...filteredAiNf]));
      } else if (det._hasUnstructuredEmailFiscalHint) {
        const extraFromEmailAi = cleanAiNf.filter(e => e !== out.agencyAgentEmail);
        if (extraFromEmailAi.length > 0) {
          out.nfDeliveryEmails = Array.from(new Set([...(out.nfDeliveryEmails || []), ...extraFromEmailAi]));
        }
      }
    }
  }

  // Soberania fiscal do voucher para Empresa Tomadora e Endereço (com suporte a instrução fiscal em texto livre no corpo do e-mail)
  const aiCompCnpjFormatted = formatCnpjLocal(ai.companyCnpj);
  if (ai.companyName && (!out.companyName || (det._hasUnstructuredEmailFiscalHint && !det._emailExplicitFiscalOverride))) {
    out.companyName = String(ai.companyName).trim();
  }
  if (aiCompCnpjFormatted && (!out.companyCnpj || (det._hasUnstructuredEmailFiscalHint && !det._emailExplicitFiscalOverride))) {
    out.companyCnpj = aiCompCnpjFormatted;
  }
  if (!out._explicitCompanyAddress && ai.companyAddress && !/pelinca/i.test(ai.companyAddress)) {
    out.companyAddress = String(ai.companyAddress).trim();
    if (ai.companyNumber) out.companyNumber = String(ai.companyNumber).trim();
    if (ai.companyComplement && !/^(?:0|00|-)$/i.test(String(ai.companyComplement).trim())) {
      out.companyComplement = String(ai.companyComplement).trim();
    }
    if (ai.companyNeighborhood) out.companyNeighborhood = String(ai.companyNeighborhood).trim();
    if (ai.companyCity) out.companyCity = String(ai.companyCity).trim();
    if (ai.companyState) out.companyState = String(ai.companyState).trim().toUpperCase();
    if (ai.companyCep) {
      let cepDigits = String(ai.companyCep).replace(/\D/g, "");
      if (cepDigits.length === 7) {
        cepDigits = out.companyState === "SP" && cepDigits.startsWith("0") ? `${cepDigits}0` : `${cepDigits}0`;
      }
      out.companyCep = cepDigits;
    }
    out._explicitCompanyAddress = true;
  }

  out.costCenter = pickStr(det.costCenter, ai.costCenter);
  out.b2bCardBrand = pickStr(det.b2bCardBrand, ai.b2bCardBrand);
  out.b2bCardMasked = pickStr(det.b2bCardMasked, ai.b2bCardMasked);
  out.b2bVcnToken = pickStr(det.b2bVcnToken, ai.b2bVcnToken);
  if (det._hasUnstructuredEmailFiscalHint && ai.invoicingInstructions) {
    out.invoicingInstructions = mergeUniqueB2bInstructionParts(
      det.invoicingInstructions ? det.invoicingInstructions.split(" | ") : [],
      [ai.invoicingInstructions]
    ).join(" | ");
  } else {
    out.invoicingInstructions = pickStr(det.invoicingInstructions, ai.invoicingInstructions);
  }
  const mergedBodyRaw = [det.nfseBodyInstructions, ai.nfseBodyInstructions].filter(Boolean).join(" | ");
  out.nfseBodyInstructions = sanitizeNfseBodyInstructions(mergedBodyRaw, {
    b2bNumber: out.b2bReservationNumber,
    rloc: out.b2bLocatorRloc,
    costCenter: out.costCenter,
    companyName: out.companyName,
    agencyName: out.agencyName
  });
  if ((!det._explicitInvoiceRecipient || (det._hasUnstructuredEmailFiscalHint && !det._emailExplicitFiscalOverride)) && ai.invoiceRecipientType) {
    out.invoiceRecipientType = ai.invoiceRecipientType;
  }
  if ((!det._explicitNfHide || (det._hasUnstructuredEmailFiscalHint && !det._emailExplicitFiscalOverride)) && typeof ai.nfHideFromGuest === "boolean") {
    out.nfHideFromGuest = ai.nfHideFromGuest;
  }
  if (!det._explicitBreakfast && typeof ai.hasBreakfast === "boolean") {
    out.hasBreakfast = ai.hasBreakfast;
    out._explicitBreakfast = true;
    out._breakfastSource = "gemini_ai";
  }

  return out;
}

/**
 * Faz o download integral do voucher (HTML ou todas as páginas do PDF) a partir do link web,
 * executa extração híbrida (Parser Determinístico Multi-Página + Gemini Multimodal JSON Schema quando disponível)
 * e consolida dados cadastrais das 4 pontas respeitando a soberania absoluta do voucher.
 */
export async function fetchAndParseB2bVoucher(input = {}, htmlArg = "", subjectArg = "") {
  const isStringInput = typeof input === "string";
  const baseOpts = isStringInput
    ? { rawText: input, htmlText: htmlArg || "", subject: subjectArg || "" }
    : { ...(input || {}) };

  const collectedPdfBuffers = Array.isArray(baseOpts.pdfBuffers) ? [...baseOpts.pdfBuffers] : [];
  if (Buffer.isBuffer(baseOpts.pdfBuffer)) {
    collectedPdfBuffers.push(baseOpts.pdfBuffer);
  }
  if (baseOpts.pdfBase64) {
    const cleanB64 = String(baseOpts.pdfBase64).replace(/^data:application\/pdf;base64,/i, "").trim();
    if (cleanB64) {
      collectedPdfBuffers.push(Buffer.from(cleanB64, "base64"));
    }
  }
  const extractedPdfTextChunks = [];
  if (baseOpts.pdfText) {
    extractedPdfTextChunks.push(String(baseOpts.pdfText).trim());
  }
  for (const pdfBuf of collectedPdfBuffers) {
    if (!Buffer.isBuffer(pdfBuf)) continue;
    const pdfTxt = extractTextFromPdfBuffer(pdfBuf);
    if (pdfTxt) {
      const sampleLine = pdfTxt.split("\n").map(l => l.trim()).find(l => l.length >= 12) || pdfTxt.trim().slice(0, 30);
      if (!extractedPdfTextChunks.some(ch => sampleLine && ch.includes(sampleLine))) {
        extractedPdfTextChunks.push(pdfTxt);
      }
      const curRaw = String(baseOpts.rawText || baseOpts.text || "");
      if (!sampleLine || !curRaw.includes(sampleLine)) {
        baseOpts.rawText = [curRaw, pdfTxt].filter(Boolean).join("\n");
      }
    }
  }
  if (extractedPdfTextChunks.length > 0) {
    baseOpts.pdfText = extractedPdfTextChunks.filter(Boolean).join("\n");
  }

  const collectedImages = [
    ...(Array.isArray(baseOpts.images) ? baseOpts.images : []),
    ...(Array.isArray(baseOpts.imageParts)
      ? baseOpts.imageParts.map(ip => ({
          data: ip?.data || ip?.dataBase64 || "",
          mimeType: ip?.mimeType || "image/jpeg"
        }))
      : [])
  ].filter(img => img && img.data);
  if (baseOpts.imageBase64) {
    collectedImages.push({
      data: baseOpts.imageBase64,
      mimeType: baseOpts.imageMimeType || baseOpts.mimeType || "image/jpeg"
    });
  }

  let parsed = parseB2bVoucherText(baseOpts, htmlArg, subjectArg);

  // SEMPRE lê o link completo do voucher (voucherUrl) quando presente para nunca perder páginas ou rodapés fiscais
  const shouldFetchVoucherUrl =
    Boolean(parsed.voucherUrl && /^https?:\/\//i.test(parsed.voucherUrl)) &&
    baseOpts.skipRemoteFetch !== true;

  if (shouldFetchVoucherUrl) {
    try {
      const resp = await fetch(parsed.voucherUrl, {
        headers: {
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36 CorpFlats-PMS/1.0",
          "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,application/pdf,*/*;q=0.8"
        },
        signal: AbortSignal.timeout(15000)
      });
      if (resp.ok) {
        const cType = String(resp.headers.get("content-type") || "").toLowerCase();
        let fetchedText = "";
        let fetchedHtml = "";
        const ab = await resp.arrayBuffer();
        const rawBuf = Buffer.from(ab);
        if (cType.includes("application/pdf") || parsed.voucherUrl.toLowerCase().endsWith(".pdf") || rawBuf.slice(0, 5).toString("latin1") === "%PDF-") {
          collectedPdfBuffers.push(rawBuf);
          fetchedText = extractTextFromPdfBuffer(rawBuf);
          if (fetchedText) {
            extractedPdfTextChunks.push(fetchedText);
            baseOpts.pdfText = extractedPdfTextChunks.filter(Boolean).join("\n");
          }
        } else {
          let decoded = new TextDecoder("utf-8", { fatal: false }).decode(ab);
          if (
            decoded.includes("\ufffd") ||
            cType.includes("iso-8859-1") ||
            cType.includes("windows-1252") ||
            cType.includes("latin1") ||
            /charset\s*=\s*["']?(?:iso-8859-1|windows-1252|latin1)/i.test(decoded)
          ) {
            try {
              decoded = new TextDecoder("windows-1252").decode(ab);
            } catch {}
          }
          fetchedHtml = decoded;
        }
        baseOpts.rawText = `${baseOpts.rawText || baseOpts.text || ""}\n${fetchedText}`.trim();
        baseOpts.htmlText = `${baseOpts.htmlText || baseOpts.html || ""}\n${fetchedHtml}`.trim();
        baseOpts.voucherUrl = parsed.voucherUrl;
        parsed = parseB2bVoucherText(baseOpts);
      }
    } catch {
      // Mantém dados extraídos localmente se o portal externo estiver inacessível
    }
  }

  // Motor Multimodal Gemini AI (acionado quando faltar e-mail OU telefone do solicitante, dados fiscais/base, instrução fiscal livre no e-mail ou PDF com pouco texto extraído)
  const resolvedGeminiKey = String(
    baseOpts.geminiApiKey ||
      baseOpts.db?.whatsappAiSettings?.geminiApiKey ||
      baseOpts.db?.settings?.geminiApiKey ||
      process.env.GEMINI_API_KEY ||
      ""
  ).trim();
  const allowAiCall =
    Boolean(resolvedGeminiKey) &&
    baseOpts.skipAi !== true &&
    (process.env.NODE_ENV !== "test" || baseOpts.forceAiInTest === true);

  const extractedPdfTextLen = String(baseOpts.pdfText || "").trim().length;
  const hasCoreDetFields = Boolean(
    parsed.b2bReservationNumber &&
    parsed.guestName &&
    parsed.checkinDate &&
    parsed.agencyName &&
    (parsed.agencyAgentEmail || parsed.agencyAgentPhone) &&
    parsed.companyName &&
    parsed.companyCnpj &&
    Number(parsed.dailyRate) > 0 &&
    parsed._explicitBreakfast === true &&
    !parsed._hasUnstructuredEmailFiscalHint
  );
  const hasUnreadableMedia =
    collectedImages.length > 0 ||
    (collectedPdfBuffers.length > 0 && extractedPdfTextLen < 80);
  const combinedHintHay = `${baseOpts.subject || subjectArg || ""} ${baseOpts.fromEmail || ""} ${baseOpts.rawText || baseOpts.text || ""}`.slice(0, 4000);
  const hasVoucherArtifactOrSignal = Boolean(
    baseOpts.forceAi === true ||
    collectedImages.length > 0 ||
    collectedPdfBuffers.length > 0 ||
    parsed.b2bReservationNumber ||
    parsed.voucherUrl ||
    String(baseOpts.fromEmail || "").toLowerCase().includes("b2breservas") ||
    /\b(?:b2b\s*reservas|confirma[cç][aã]o\s+d[ae]\s+reserva|ordem\s+de\s+hospedagem|voucher|check-?in|check-?out|di[aá]ria|h[oó]spede)\b/i.test(combinedHintHay)
  );
  const needsAiExtraction = Boolean(baseOpts.forceAi === true) || hasUnreadableMedia || !hasCoreDetFields;

  if (
    allowAiCall &&
    needsAiExtraction &&
    hasVoucherArtifactOrSignal &&
    (collectedImages.length > 0 || collectedPdfBuffers.length > 0 || baseOpts.rawText || baseOpts.htmlText)
  ) {
    const aiExtracted = await extractB2bVoucherWithGeminiAI({
      rawText: baseOpts.rawText || baseOpts.text || "",
      htmlText: baseOpts.htmlText || baseOpts.html || "",
      emailBodyText: baseOpts.emailBodyText || "",
      pdfText: baseOpts.pdfText || "",
      extractedPdfTextLen,
      subject: baseOpts.subject || subjectArg || "",
      pdfBuffers: collectedPdfBuffers,
      images: collectedImages,
      apiKey: resolvedGeminiKey
    });
    if (aiExtracted) {
      parsed = mergeAiAndDeterministicB2bVoucher(parsed, aiExtracted);
    }
  }

  // Enriquecimento complementar via CNPJ SOMENTE para campos ausentes no voucher (o voucher é 100% soberano!)
  const cleanCompCnpj = String(parsed.companyCnpj || "").replace(/\D/g, "");
  if (cleanCompCnpj.length === 14 && (!parsed.companyAddress || !parsed.companyCep || !parsed.companyCity)) {
    try {
      const cnpjInfo = await lookupCnpj(cleanCompCnpj, baseOpts.db);
      if (cnpjInfo && !cnpjInfo.error) {
        if (!parsed.companyName && (cnpjInfo.razaoSocial || cnpjInfo.nomeFantasia)) {
          parsed.companyName = cnpjInfo.razaoSocial || cnpjInfo.nomeFantasia;
        }
        if (!parsed.companyAddress && cnpjInfo.logradouro) parsed.companyAddress = cnpjInfo.logradouro;
        if (!parsed.companyNumber && cnpjInfo.numero) parsed.companyNumber = cnpjInfo.numero;
        if (!parsed.companyComplement && cnpjInfo.complemento) parsed.companyComplement = cnpjInfo.complemento;
        if (!parsed.companyNeighborhood && cnpjInfo.bairro) parsed.companyNeighborhood = cnpjInfo.bairro;
        if (!parsed.companyCity && cnpjInfo.cidade) parsed.companyCity = cnpjInfo.cidade;
        if (!parsed.companyState && cnpjInfo.uf) parsed.companyState = cnpjInfo.uf;
        if (!parsed.companyCep && cnpjInfo.cep) parsed.companyCep = String(cnpjInfo.cep).replace(/\D/g, "");
        if (!parsed.companyIbgeCode && cnpjInfo.codigoMunicipio) {
          parsed.companyIbgeCode = String(cnpjInfo.codigoMunicipio).replace(/\D/g, "");
        }
      }
    } catch {
      // Silencioso: fallback determinístico ou lookup posterior tratará se a API externa oscilar
    }
  }

  const cleanAgCnpj = String(parsed.agencyCnpj || "").replace(/\D/g, "");
  if (cleanAgCnpj.length === 14 && (!parsed.agencyAddress || !parsed.agencyCep || !parsed.agencyCity)) {
    try {
      const agCnpjInfo = await lookupCnpj(cleanAgCnpj, baseOpts.db);
      if (agCnpjInfo && !agCnpjInfo.error) {
        if (!parsed.agencyAddress && agCnpjInfo.logradouro) parsed.agencyAddress = agCnpjInfo.logradouro;
        if (!parsed.agencyNumber && agCnpjInfo.numero) parsed.agencyNumber = agCnpjInfo.numero;
        if (!parsed.agencyComplement && agCnpjInfo.complemento) parsed.agencyComplement = agCnpjInfo.complemento;
        if (!parsed.agencyNeighborhood && agCnpjInfo.bairro) parsed.agencyNeighborhood = agCnpjInfo.bairro;
        if (!parsed.agencyCity && agCnpjInfo.cidade) parsed.agencyCity = agCnpjInfo.cidade;
        if (!parsed.agencyState && agCnpjInfo.uf) parsed.agencyState = agCnpjInfo.uf;
        if (!parsed.agencyCep && agCnpjInfo.cep) parsed.agencyCep = String(agCnpjInfo.cep).replace(/\D/g, "");
        if (!parsed.agencyIbgeCode && agCnpjInfo.codigoMunicipio) {
          parsed.agencyIbgeCode = String(agCnpjInfo.codigoMunicipio).replace(/\D/g, "");
        }
      }
    } catch {
      // Silencioso
    }
  }

  return parsed;
}

/**
 * Interface unificada para extração de dados estruturados de voucher B2B
 * Suporta Buffer (PDF), Imagem, URL externa HTTP, objeto com múltiplos anexos ou texto bruto.
 */
export async function extractVoucherData(source = {}) {
  if (!source) return parseB2bVoucherText({});

  // 1. Entrada direta em Buffer ou objeto com { buffer }
  if (Buffer.isBuffer(source) || source?.buffer) {
    const buf = Buffer.isBuffer(source) ? source : source.buffer;
    const mime = String(source?.mimeType || "").toLowerCase();
    if (mime.startsWith("image/")) {
      return fetchAndParseB2bVoucher({
        ...source,
        images: [{ data: buf.toString("base64"), mimeType: mime }]
      });
    }
    const extractedText = extractTextFromPdfBuffer(buf);
    return fetchAndParseB2bVoucher({
      ...(Buffer.isBuffer(source) ? {} : source),
      rawText: extractedText,
      pdfBuffers: [buf]
    });
  }

  // 2. Entrada de string (texto de voucher ou base64)
  if (typeof source === "string") {
    const trimmed = source.trim();
    if (trimmed.startsWith("JVBER") || trimmed.startsWith("data:application/pdf;base64,")) {
      const cleanB64 = trimmed.replace(/^data:application\/pdf;base64,/i, "");
      const buf = Buffer.from(cleanB64, "base64");
      const extractedText = extractTextFromPdfBuffer(buf);
      return fetchAndParseB2bVoucher({ rawText: extractedText, pdfBuffers: [buf] });
    }
    if (trimmed.startsWith("data:image/")) {
      const mimeMatch = trimmed.match(/^data:(image\/[^;]+);base64,/i);
      return fetchAndParseB2bVoucher({
        images: [{ data: trimmed, mimeType: mimeMatch ? mimeMatch[1] : "image/jpeg" }]
      });
    }
    return fetchAndParseB2bVoucher(source);
  }

  // 3. Entrada com URL para crawling HTTP
  if (source.url || source.voucherUrl) {
    const url = source.url || source.voucherUrl;
    return fetchAndParseB2bVoucher({ ...source, voucherUrl: url, forceFetch: true });
  }

  // 4. Entrada com texto / html / anexos estruturados (lê TODOS os PDFs e imagens anexados)
  if (source.attachments && Array.isArray(source.attachments)) {
    const pdfTexts = [];
    const pdfBuffers = [];
    const images = [];
    for (const a of source.attachments) {
      if (!a) continue;
      const mime = String(a.contentType || a.mimeType || "").toLowerCase();
      const fname = String(a.filename || a.name || "").toLowerCase();
      const rawContent = a.content || a.buffer || a.data;
      if (!rawContent) continue;
      if (mime === "application/pdf" || fname.endsWith(".pdf")) {
        const buf = Buffer.isBuffer(rawContent)
          ? rawContent
          : Buffer.from(String(rawContent).replace(/^data:[^;]+;base64,/, ""), "base64");
        pdfBuffers.push(buf);
        const txt = extractTextFromPdfBuffer(buf);
        if (txt) pdfTexts.push(txt);
      } else if (mime.startsWith("image/") || /\.(?:png|jpe?g|webp)$/i.test(fname)) {
        const b64 = Buffer.isBuffer(rawContent) ? rawContent.toString("base64") : String(rawContent);
        images.push({ data: b64, mimeType: mime || "image/jpeg" });
      }
    }
    const emailPlain = source.text || source.rawText || "";
    const combinedPdfText = pdfTexts.filter(Boolean).join("\n").trim();
    const combined = [emailPlain, combinedPdfText].filter(Boolean).join("\n").trim();
    return fetchAndParseB2bVoucher({
      ...source,
      rawText: combined,
      emailBodyText: emailPlain,
      pdfText: combinedPdfText,
      htmlText: source.html || source.htmlText || "",
      pdfBuffers,
      images
    });
  }

  // 5. Fallback híbrido completo
  return fetchAndParseB2bVoucher(source);
}

/**
 * Localiza um Flat disponível sem conflito de datas no período informado
 */
function findAvailableFlatForPeriod(db, checkinDate, checkoutDate) {
  const flats = Array.isArray(db?.flats) ? db.flats.filter(f => f && f.status !== "inativo") : [];
  if (flats.length === 0) return { id: 1, number: "113" };
  const reservations = Array.isArray(db?.reservations) ? db.reservations : [];

  const isFlatOccupied = (flat) => {
    const fId = Number(flat.id);
    const fNum = String(flat.number || "").trim();
    return reservations.some(r => {
      if (!r || r.status === "cancelada" || r.status === "cancelled") return false;
      const sameFlat = (fId && Number(r.flatId) === fId) || (fNum && String(r.flatNumber || "").trim() === fNum);
      if (!sameFlat) return false;
      if (!r.checkinDate || !r.checkoutDate || !checkinDate || !checkoutDate) return false;
      return r.checkinDate < checkoutDate && r.checkoutDate > checkinDate;
    });
  };

  const available = flats.find(f => !isFlatOccupied(f));
  return available || flats.find(f => String(f.number) === "113") || flats[0];
}

/**
 * Registra/vincula automaticamente as 4 pontas (B2B + Agência + Empresa + Hóspede) no banco
 * a partir de um voucher B2B parseado.
 */
export function ingestB2bVoucherIntoDb(
  db,
  parsed,
  { saveDatabase, autoSendCredentialEmail = false, allowReactivateCancelled = false } = {}
) {
  if (!db || !parsed) return { ok: false, skipped: true };
  const resNum = String(parsed.b2bReservationNumber || parsed.b2bLocatorRloc || "").trim();
  if (!resNum || !parsed.guestName || !parsed.checkinDate) {
    return { ok: false, skipped: true };
  }

  if (!Array.isArray(db.agencies)) db.agencies = [];
  if (!Array.isArray(db.companies)) db.companies = [];
  if (!Array.isArray(db.guests)) db.guests = [];
  if (!Array.isArray(db.reservations)) db.reservations = [];

  const cleanResNum = resNum.replace(/^B2B-/i, "").trim();
  const alreadyCancelledInDb =
    !allowReactivateCancelled && isB2bReservationCancelledInDb(db, cleanResNum, [parsed.b2bLocatorRloc]);

  // Trava soberana anti-ressurreição: se o código B2B já foi cancelado (por e-mail ou manualmente),
  // bloqueia integralmente a recriação da reserva ao reler o voucher original na caixa de entrada.
  if (alreadyCancelledInDb) {
    const normGuestHelper = (s = "") =>
      String(s || "")
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toUpperCase()
        .replace(/[^A-Z0-9\s]/g, " ")
        .split(/\s+/)
        .filter(t => t.length >= 3 && !["DOS", "DAS", "DE", "DA", "DO", "FILHO", "NETO", "JUNIOR", "SRA", "SRTA", "SR"].includes(t));

    const parsedGuestToks = normGuestHelper(parsed.guestName);
    const hasSameGuestCancelled = db.reservations.some(r => {
      if (!r) return false;
      const st = String(r.status || "").toLowerCase().trim();
      if (st !== "cancelada" && st !== "cancelled") return false;
      const rB2b = String(r.b2bReservationNumber || r.externalReservationNumber || "").replace(/^B2B-/i, "").trim();
      if (rB2b !== cleanResNum && String(r.code || "").trim() !== `B2B-${cleanResNum}`) return false;
      const rToks = normGuestHelper(r.guestName);
      if (parsedGuestToks.length === 0 || rToks.length === 0) return true;
      return parsedGuestToks.every(t => rToks.includes(t)) || rToks.every(t => parsedGuestToks.includes(t));
    });

    const hasOtherActiveRoomOnSameB2b = db.reservations.some(r => {
      if (!r) return false;
      const st = String(r.status || "").toLowerCase().trim();
      if (st === "cancelada" || st === "cancelled") return false;
      const rB2b = String(r.b2bReservationNumber || r.externalReservationNumber || "").replace(/^B2B-/i, "").trim();
      return rB2b === cleanResNum;
    });

    if (hasSameGuestCancelled || !hasOtherActiveRoomOnSameB2b) {
      return { ok: false, skipped: true, skippedReason: "already_cancelled" };
    }
  }

  // Higieniza eventuais empresas ou reservas que capturaram snippet sem quebra de linha ou tarifa multiplicada por 100
  db.companies = db.companies.filter(
    c => c && !String(c.name || c.tradeName || "").includes("HOTEL CORPFLATS")
  );
  for (const r of db.reservations) {
    if (!r) continue;
    if (String(r.companyName || "").includes("HOTEL CORPFLATS")) {
      r.companyName = cleanB2bFieldValue(r.companyName);
    }
    if (r.channel === "b2b" && Number(r.dailyRate) >= 10000) {
      r.dailyRate = +(Number(r.dailyRate) / 100).toFixed(2);
      const n = Math.max(1, Number(r.nights) || 1);
      r.totalAmount = +(r.dailyRate * n).toFixed(2);
    }
  }

  const normStr = (s = "") =>
    String(s || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toUpperCase()
      .trim();

  const cleanCnpj = (cnpj) => String(cnpj || "").replace(/\D/g, "");

  const extractNameTokens = (s = "") =>
    normStr(s)
      .replace(/[^A-Z0-9\s]/g, " ")
      .split(/\s+/)
      .filter(t => t.length >= 3 && !["DOS", "DAS", "FILHO", "NETO", "JUNIOR", "SRA", "SRTA"].includes(t));

  // 1. Agência B2B (Deduplicação por CNPJ prioritária antes de nome/tokens)
  let agency = null;
  const cleanParsedAgencyCnpj = cleanCnpj(parsed.agencyCnpj);
  if (cleanParsedAgencyCnpj) {
    agency = db.agencies.find(a => cleanCnpj(a.cnpj) === cleanParsedAgencyCnpj);
  }

  if (!agency && !parsed.agencyName && parsed.agencyPosUnit) {
    const posNorm = normStr(parsed.agencyPosUnit);
    const matchedByPos = db.agencies.find(
      a =>
        Array.isArray(a?.posUnits) &&
        a.posUnits.some(u => normStr(typeof u === "string" ? u : u.name) === posNorm)
    );
    if (matchedByPos) {
      parsed.agencyName = matchedByPos.tradeName || matchedByPos.corporateName || matchedByPos.name || "";
      agency = matchedByPos;
    }
  }

  if (!agency && parsed.agencyName) {
    const targetAgNorm = normStr(parsed.agencyName);
    agency = db.agencies.find(a => {
      const tNorm = normStr(a.tradeName);
      const cNorm = normStr(a.corporateName);
      return (
        (tNorm && (tNorm === targetAgNorm || tNorm.includes(targetAgNorm) || targetAgNorm.includes(tNorm))) ||
        (cNorm && (cNorm === targetAgNorm || cNorm.includes(targetAgNorm) || targetCompOrAgMatch(targetAgNorm, cNorm)))
      );
    });
  }

  if (!agency && parsed.agencyAgentEmail) {
    const emLower = String(parsed.agencyAgentEmail).trim().toLowerCase();
    agency = db.agencies.find(a =>
      String(a.email || "").trim().toLowerCase() === emLower ||
      String(a.financialEmail || "").trim().toLowerCase() === emLower ||
      (Array.isArray(a.agents) && a.agents.some(ag => String(ag?.email || "").trim().toLowerCase() === emLower))
    );
  }

  if (parsed.agencyName || agency) {
    const knownAgDir = resolveKnownCnpjDirectory(parsed.agencyCnpj || agency?.cnpj || "");
    const agCnpjData = {
      logradouro: parsed.agencyAddress || knownAgDir?.logradouro || "",
      numero: parsed.agencyNumber || knownAgDir?.numero || "",
      complemento: parsed.agencyComplement || knownAgDir?.complemento || "",
      bairro: parsed.agencyNeighborhood || knownAgDir?.bairro || "",
      cep: parsed.agencyCep || knownAgDir?.cep || "",
      cidade: parsed.agencyCity || knownAgDir?.cidade || "",
      uf: parsed.agencyState || knownAgDir?.uf || "",
      codigoMunicipio: parsed.agencyIbgeCode || knownAgDir?.codigoMunicipio || ""
    };
    if (!agency) {
      const nextAgId = db.agencies.reduce((m, a) => Math.max(m, Number(a.id) || 0), 0) + 1;
      agency = {
        id: nextAgId,
        name: parsed.agencyName,
        corporateName: parsed.agencyName,
        tradeName: parsed.agencyName,
        cnpj: parsed.agencyCnpj || "",
        email: parsed.agencyAgentEmail || "",
        financialEmail:
          parsed.nfDeliveryEmails?.[0] ||
          (isPureBillingMailbox(parsed.agencyAgentEmail) ? parsed.agencyAgentEmail : ""),
        phone: parsed.agencyAgentPhone || "",
        address: agCnpjData.logradouro || "",
        logradouro: agCnpjData.logradouro || "",
        endereco: agCnpjData.logradouro || "",
        number: agCnpjData.numero || "",
        numero: agCnpjData.numero || "",
        complement: agCnpjData.complemento || "",
        complemento: agCnpjData.complemento || "",
        neighborhood: agCnpjData.bairro || "",
        bairro: agCnpjData.bairro || "",
        cep: agCnpjData.cep || "",
        city: agCnpjData.cidade || "São Paulo",
        cidade: agCnpjData.cidade || "São Paulo",
        state: agCnpjData.uf || "SP",
        uf: agCnpjData.uf || "SP",
        ibgeCode: agCnpjData.codigoMunicipio || "3550308",
        codigoMunicipio: agCnpjData.codigoMunicipio || "3550308",
        ratePolicy: parsed.b2bRatePolicy || "COMISSIONADA",
        commissionPct: parsed.b2bCommissionPct ?? (parsed.b2bRatePolicy === "NET" ? 0 : 12),
        defaultPaymentType: parsed.b2bPaymentType || "VIRTUAL_CARD",
        defaultRecipientType: parsed.invoiceRecipientType || "company",
        posUnits: parsed.agencyPosUnit ? [{ name: parsed.agencyPosUnit, city: "", state: "" }] : [],
        agents: parsed.agencyAgentName
          ? [{ name: parsed.agencyAgentName, email: parsed.agencyAgentEmail || "", phone: parsed.agencyAgentPhone || "", posUnit: parsed.agencyPosUnit || "" }]
          : [],
        clientCompanies: parsed.companyName ? [parsed.companyName] : [],
        notes: "Agência cadastrada automaticamente via leitura de voucher B2B.",
        status: "active",
        createdAt: new Date().toISOString()
      };
      db.agencies.push(agency);
    } else {
      if (parsed.agencyCnpj && !agency.cnpj) {
        agency.cnpj = parsed.agencyCnpj;
      }
      if (agCnpjData.logradouro || agCnpjData.cep || agCnpjData.cidade) {
        enrichCrmEntityWithCnpjData(agency, agCnpjData);
      }
      if (parsed.agencyAgentPhone && !agency.phone) {
        agency.phone = parsed.agencyAgentPhone;
      }
      if (parsed.agencyAgentEmail && !agency.email && !isPureBillingMailbox(parsed.agencyAgentEmail)) {
        agency.email = parsed.agencyAgentEmail;
      }
      if (parsed.nfDeliveryEmails?.[0] && !agency.financialEmail) {
        agency.financialEmail = parsed.nfDeliveryEmails[0];
      }
      if (parsed.agencyPosUnit) {
        if (!Array.isArray(agency.posUnits)) agency.posUnits = [];
        const hasPos = agency.posUnits.some(u => normStr(typeof u === "string" ? u : u.name) === normStr(parsed.agencyPosUnit));
        if (!hasPos) agency.posUnits.push({ name: parsed.agencyPosUnit, city: "", state: "" });
      }
      if (parsed.agencyAgentName) {
        if (!Array.isArray(agency.agents)) agency.agents = [];
        const existingAgent = agency.agents.find(ag => normStr(typeof ag === "string" ? ag : ag.name) === normStr(parsed.agencyAgentName));
        if (!existingAgent) {
          agency.agents.push({
            name: parsed.agencyAgentName,
            email: parsed.agencyAgentEmail || "",
            phone: parsed.agencyAgentPhone || "",
            posUnit: parsed.agencyPosUnit || ""
          });
        } else if (typeof existingAgent === "object") {
          if (parsed.agencyAgentPhone && !existingAgent.phone) existingAgent.phone = parsed.agencyAgentPhone;
          if (parsed.agencyAgentEmail && (!existingAgent.email || isPureBillingMailbox(existingAgent.email))) {
            existingAgent.email = parsed.agencyAgentEmail;
          }
        }
      }
      if (parsed.companyName) {
        if (!Array.isArray(agency.clientCompanies)) agency.clientCompanies = [];
        const hasComp = agency.clientCompanies.some(cc => normStr(typeof cc === "string" ? cc : cc.name) === normStr(parsed.companyName));
        if (!hasComp) agency.clientCompanies.push(parsed.companyName);
      }
    }
  }

  function targetCompOrAgMatch(a, b) {
    return Boolean(a && b && (a.includes(b) || b.includes(a)));
  }

  // 2. Empresa Cliente (Deduplicação por CNPJ prioritária antes de nome/tokens)
  let company = null;
  const cleanParsedCompanyCnpj = cleanCnpj(parsed.companyCnpj);
  if (cleanParsedCompanyCnpj) {
    company = db.companies.find(c => cleanCnpj(c.cnpj) === cleanParsedCompanyCnpj);
  }

  if (!company && parsed.companyName) {
    const targetCompNorm = normStr(parsed.companyName);
    company = db.companies.find(c => {
      const tNorm = normStr(c.tradeName);
      const cNorm = normStr(c.corporateName);
      return (
        (tNorm && (tNorm === targetCompNorm || tNorm.includes(targetCompNorm) || targetCompNorm.includes(tNorm))) ||
        (cNorm && (cNorm === targetCompNorm || cNorm.includes(targetCompNorm) || targetCompNorm.includes(cNorm)))
      );
    });
  }

  if (parsed.companyName || company) {
    const knownCompDir = resolveKnownCnpjDirectory(parsed.companyCnpj || company?.cnpj || "");
    const compCnpjData = {
      logradouro: parsed.companyAddress || knownCompDir?.logradouro || "",
      numero: parsed.companyNumber || knownCompDir?.numero || "",
      complemento: parsed.companyComplement || knownCompDir?.complemento || "",
      bairro: parsed.companyNeighborhood || knownCompDir?.bairro || "",
      cep: parsed.companyCep || knownCompDir?.cep || "",
      cidade: parsed.companyCity || knownCompDir?.cidade || "",
      uf: parsed.companyState || knownCompDir?.uf || "",
      codigoMunicipio: parsed.companyIbgeCode || knownCompDir?.codigoMunicipio || ""
    };
    if (!company) {
      const nextCompId = db.companies.reduce((m, c) => Math.max(m, Number(c.id) || 0), 0) + 1;
      company = {
        id: nextCompId,
        name: parsed.companyName,
        corporateName: parsed.companyName,
        razaoSocial: parsed.companyName,
        tradeName: knownCompDir?.nomeFantasia || parsed.companyName,
        nomeFantasia: knownCompDir?.nomeFantasia || parsed.companyName,
        cnpj: parsed.companyCnpj || "",
        email: parsed.nfDeliveryEmails?.[0] || "",
        financialEmail: parsed.nfDeliveryEmails?.[0] || "",
        emailFinanceiro: parsed.nfDeliveryEmails?.[0] || "",
        phone: parsed.agencyAgentPhone || "",
        address: compCnpjData.logradouro || "",
        logradouro: compCnpjData.logradouro || "",
        endereco: compCnpjData.logradouro || "",
        number: compCnpjData.numero || "",
        numero: compCnpjData.numero || "",
        complement: compCnpjData.complemento || "",
        complemento: compCnpjData.complemento || "",
        neighborhood: compCnpjData.bairro || "",
        bairro: compCnpjData.bairro || "",
        cep: compCnpjData.cep || "",
        city: compCnpjData.cidade || "",
        cidade: compCnpjData.cidade || "",
        state: compCnpjData.uf || "",
        uf: compCnpjData.uf || "",
        ibgeCode: compCnpjData.codigoMunicipio || "",
        codigoMunicipio: compCnpjData.codigoMunicipio || "",
        billingType: "faturado_b2b",
        billingTerms: parsed.invoicingInstructions || "",
        invoicingInstructions: parsed.invoicingInstructions || "",
        nfseBodyInstructions: parsed.nfseBodyInstructions || "",
        notes: "Empresa vinculada automaticamente via voucher B2B.",
        createdAt: new Date().toISOString()
      };
      db.companies.push(company);
    } else {
      if (parsed.companyCnpj && !company.cnpj) {
        company.cnpj = parsed.companyCnpj;
      }
      if (parsed._explicitCompanyAddress && parsed.companyAddress) {
        // Soberania absoluta do endereço fiscal impresso no voucher sobre dicionário/Receita anterior
        company.address = parsed.companyAddress;
        company.logradouro = parsed.companyAddress;
        company.endereco = parsed.companyAddress;
        company.number = parsed.companyNumber || "S/N";
        company.numero = parsed.companyNumber || "S/N";
        company.complement = parsed.companyComplement || "";
        company.complemento = parsed.companyComplement || "";
        if (parsed.companyNeighborhood) {
          company.neighborhood = parsed.companyNeighborhood;
          company.bairro = parsed.companyNeighborhood;
        }
        if (parsed.companyCep) company.cep = parsed.companyCep;
        if (parsed.companyCity) {
          company.city = parsed.companyCity;
          company.cidade = parsed.companyCity;
        }
        if (parsed.companyState) {
          company.state = parsed.companyState;
          company.uf = parsed.companyState;
        }
        if (parsed.companyIbgeCode) {
          company.ibgeCode = parsed.companyIbgeCode;
          company.codigoMunicipio = parsed.companyIbgeCode;
        }
      } else if (compCnpjData.logradouro || compCnpjData.cep || compCnpjData.cidade) {
        enrichCrmEntityWithCnpjData(company, compCnpjData);
      }
      if (parsed.invoicingInstructions) {
        company.billingTerms = parsed.invoicingInstructions;
        company.invoicingInstructions = parsed.invoicingInstructions;
      }
      if (parsed.agencyAgentPhone && !company.phone) {
        company.phone = parsed.agencyAgentPhone;
      }
      if (parsed.nfDeliveryEmails?.[0] && (!company.financialEmail || parsed._explicitTier1NfEmails)) {
        company.financialEmail = parsed.nfDeliveryEmails[0];
        company.emailFinanceiro = parsed.nfDeliveryEmails[0];
      }
    }
  }

  // 3. Hóspede Corporativo (busca por nome exato ou tokens equivalentes)
  const targetGuestNorm = normStr(parsed.guestName);
  const parsedGuestTokens = extractNameTokens(parsed.guestName);
  let guest = db.guests.find(g => {
    const gNorm = normStr(g.fullName || g.name);
    if (gNorm === targetGuestNorm) return true;
    const gTokens = extractNameTokens(g.fullName || g.name);
    return (
      parsedGuestTokens.length >= 2 &&
      gTokens.length >= 2 &&
      parsedGuestTokens.every(t => gTokens.includes(t)) &&
      gTokens.every(t => parsedGuestTokens.includes(t))
    );
  });
  if (!guest) {
    const nextGuestId = db.guests.reduce((m, g) => Math.max(m, Number(g.id) || 0), 0) + 1;
    guest = {
      id: nextGuestId,
      name: parsed.guestName,
      fullName: parsed.guestName,
      cpf: "",
      documentType: "CPF",
      documentNumber: "",
      phone: "",
      whatsapp: "",
      email: "",
      companyId: company?.id || null,
      companyName: company?.tradeName || parsed.companyName || "",
      agencyId: agency?.id || null,
      agencyName: agency?.tradeName || parsed.agencyName || "",
      category: "Corporativo B2B",
      notes: `Hóspede B2B Reserva #${resNum}`,
      createdAt: new Date().toISOString()
    };
    db.guests.push(guest);
  } else {
    if (company?.id && !guest.companyId) {
      guest.companyId = company.id;
      guest.companyName = company.tradeName || parsed.companyName;
    }
    if (agency?.id && !guest.agencyId) {
      guest.agencyId = agency.id;
      guest.agencyName = agency.tradeName || parsed.agencyName;
    }
  }

  // 4. Reserva B2B (Cria em flat disponível ou enriquece reserva existente/manual)
  let reservation = db.reservations.find(
    r =>
      r &&
      r.status !== "cancelada" &&
      r.status !== "cancelled" &&
      (String(r.b2bReservationNumber || "") === resNum ||
        String(r.externalReservationNumber || "") === resNum ||
        String(r.b2bLocatorRloc || "") === resNum)
  );

  // Fallback inteligente: vincula reserva manual já criada para o mesmo hóspede e mesma data de check-in (ex: RES-512-0530 Valtencir Soares no Flat 512)
  if (!reservation && parsedGuestTokens.length > 0 && parsed.checkinDate) {
    reservation = db.reservations.find(r => {
      if (!r || r.status === "cancelada" || r.status === "cancelled") return false;
      if (r.b2bReservationNumber && String(r.b2bReservationNumber) !== resNum) return false;
      if (r.checkinDate !== parsed.checkinDate) return false;
      const resTokens = extractNameTokens(r.guestName || "");
      if (resTokens.length === 0) return false;
      const allResInParsed = resTokens.every(t => parsedGuestTokens.includes(t));
      const allParsedInRes = parsedGuestTokens.every(t => resTokens.includes(t));
      const sharedCount = resTokens.filter(t => parsedGuestTokens.includes(t)).length;
      return (
        allResInParsed ||
        allParsedInRes ||
        sharedCount >= 2 ||
        (resTokens.length === 1 && resTokens[0].length >= 5 && parsedGuestTokens.includes(resTokens[0]))
      );
    });
  }

  const beforeInventorySnapshot = reservation
    ? {
        status: String(reservation.status || "").toLowerCase().trim(),
        checkinDate: String(reservation.checkinDate || "").slice(0, 10),
        checkoutDate: String(reservation.checkoutDate || "").slice(0, 10),
        flatId: reservation.flatId != null ? String(reservation.flatId) : "",
        flatNumber: reservation.flatNumber != null ? String(reservation.flatNumber) : "",
        twoSingleBeds: Boolean(reservation.twoSingleBeds || reservation.twinBeds || reservation.bedPreference === "two_single")
      }
    : null;

  const checkinDate = parsed.checkinDate || reservation?.checkinDate;
  let checkoutDate = (parsed._explicitCheckout === false && reservation?.checkoutDate) ? "" : (parsed.checkoutDate || "");
  const parsedDailyRate = Number(parsed.dailyRate) || 0;
  const parsedTotalAmount = Number(parsed.totalAmount) || 0;

  // Resolução segura de noites (4-tier):
  // 1. parsed.nights explícito > 0 (apenas quando _explicitCheckout !== false ou reserva nova)
  // 2. Ou diferença entre checkoutDate e checkinDate se checkoutDate fornecido
  // 3. Ou fallback matemático: parsed.totalAmount / parsed.dailyRate
  // 4. Ou reserva existente / fallback mínimo de 1 diária
  let nights = 0;
  if (parsed._explicitCheckout !== false && Number(parsed.nights) > 0) {
    nights = Math.round(Number(parsed.nights));
  } else if (checkoutDate && checkinDate) {
    const diffDays = Math.round(
      (new Date(`${checkoutDate}T12:00:00Z`).getTime() - new Date(`${checkinDate}T12:00:00Z`).getTime()) / 86400000
    );
    if (diffDays > 0) nights = diffDays;
  } else if (parsedTotalAmount > 0 && parsedDailyRate > 0) {
    const mathNights = Math.round(parsedTotalAmount / parsedDailyRate);
    if (mathNights > 0) nights = mathNights;
  } else if (reservation?.checkoutDate && checkinDate && reservation.checkoutDate > checkinDate) {
    const resDiff = Math.round(
      (new Date(`${reservation.checkoutDate}T12:00:00Z`).getTime() - new Date(`${checkinDate}T12:00:00Z`).getTime()) / 86400000
    );
    if (resDiff > 0) {
      checkoutDate = reservation.checkoutDate;
      nights = resDiff;
    }
  } else if (Number(parsed.nights) > 0) {
    nights = Math.round(Number(parsed.nights));
  }

  if (!nights || nights < 1) {
    nights = Number(reservation?.nights) > 0 ? Math.round(Number(reservation.nights)) : 1;
  }

  if (checkoutDate && checkinDate && checkoutDate <= checkinDate) {
    checkoutDate = new Date(new Date(`${checkinDate}T12:00:00Z`).getTime() + (nights || 1) * 86400000).toISOString().slice(0, 10);
  }

  // Se checkoutDate não foi informado, computa checkinDate + nights dias usando meio-dia UTC
  if (!checkoutDate && checkinDate) {
    checkoutDate = new Date(new Date(`${checkinDate}T12:00:00Z`).getTime() + nights * 86400000).toISOString().slice(0, 10);
  }

  let dailyRate = parsedDailyRate;
  if (!dailyRate && parsedTotalAmount > 0 && nights > 0) {
    dailyRate = +(parsedTotalAmount / nights).toFixed(2);
  }
  if (!dailyRate) {
    dailyRate = Number(reservation?.dailyRate) || 280;
  }

  const totalAmount = parsedTotalAmount > 0 ? +(parsedTotalAmount.toFixed(2)) : +(dailyRate * nights).toFixed(2);
  const hasExplicitPolicy =
    parsed._explicitRatePolicy !== false &&
    (parsed._explicitRatePolicy === true ||
      Number(parsed.b2bCommissionPct) > 0 ||
      parsed.b2bRatePolicy === "COMISSIONADA");
  const resolvedRatePolicy = hasExplicitPolicy
    ? (parsed.b2bRatePolicy || "COMISSIONADA")
    : (reservation?.b2bRatePolicy || agency?.defaultRatePolicy || parsed.b2bRatePolicy || "COMISSIONADA");
  const commPct = hasExplicitPolicy
    ? (Number(parsed.b2bCommissionPct) || (resolvedRatePolicy === "NET" ? 0 : 12))
    : Number(
        reservation?.b2bCommissionPct ??
          agency?.defaultCommissionPct ??
          parsed.b2bCommissionPct ??
          (resolvedRatePolicy === "NET" ? 0 : 12)
      ) || 0;
  const b2bCommissionAmount =
    hasExplicitPolicy && parsed.b2bCommissionAmount !== undefined && Number(parsed.b2bCommissionAmount) > 0
      ? Number(parsed.b2bCommissionAmount)
      : +((totalAmount * commPct) / 100).toFixed(2);
  const b2bNetRate = +(dailyRate * (1 - commPct / 100)).toFixed(2);
  const b2bNetAmount =
    hasExplicitPolicy && parsed.b2bNetAmount !== undefined && Number(parsed.b2bNetAmount) > 0
      ? Number(parsed.b2bNetAmount)
      : +(totalAmount - b2bCommissionAmount).toFixed(2);
  const hasExplicitRecipient =
    parsed._explicitInvoiceRecipient !== false &&
    (parsed._explicitInvoiceRecipient === true ||
      (parsed.invoiceRecipientType && parsed.invoiceRecipientType !== "guest"));
  const resolvedRecipientType = hasExplicitRecipient
    ? parsed.invoiceRecipientType
    : (reservation?.invoiceRecipientType ||
       agency?.defaultInvoiceRecipient ||
       agency?.defaultRecipientType ||
       parsed.invoiceRecipientType ||
       "company");

  // Geração determinística de dailyRates (F3) para todas as noites da estadia
  const dailyRates = [];
  if (checkinDate && nights > 0) {
    const startCheckinMs = new Date(`${checkinDate}T12:00:00Z`).getTime();
    for (let i = 0; i < nights; i++) {
      const nightDate = new Date(startCheckinMs + i * 86400000).toISOString().slice(0, 10);
      dailyRates.push({
        date: nightDate,
        rate: dailyRate,
        channel: "b2b"
      });
    }
  }

  const matchedCrmAgent =
    parsed.agencyAgentName && Array.isArray(agency?.agents)
      ? agency.agents.find(
          ag => ag && typeof ag === "object" && normStr(ag.name) === normStr(parsed.agencyAgentName)
        )
      : null;
  const firstCrmAgent =
    matchedCrmAgent ||
    (!parsed.agencyAgentName && Array.isArray(agency?.agents)
      ? agency.agents.find(ag => ag && typeof ag === "object" && (ag.name || ag.email || ag.phone || ag.whatsapp))
      : null);

  let created = false;
  const resolvedOperationalFirstAgentEmail =
    firstCrmAgent?.email && !isPureBillingMailbox(firstCrmAgent.email) ? firstCrmAgent.email : "";
  const resolvedOperationalAgencyEmail =
    agency?.email && !isPureBillingMailbox(agency.email) ? agency.email : "";

  if (!reservation) {
    if (alreadyCancelledInDb) {
      return { ok: false, skipped: true, skippedReason: "already_cancelled" };
    }
    const flat = findAvailableFlatForPeriod(db, checkinDate, checkoutDate);
    const nextResId = db.reservations.reduce((m, r) => Math.max(m, Number(r.id) || 0), 0) + 1;
    const initialSolicitanteEmail =
      parsed.agencyAgentEmail ||
      resolvedOperationalFirstAgentEmail ||
      resolvedOperationalAgencyEmail ||
      "";
    const initialAgentName = parsed.agencyAgentName || firstCrmAgent?.name || "";
    const initialAgentPhone =
      parsed.agencyAgentPhone ||
      firstCrmAgent?.whatsapp ||
      firstCrmAgent?.phone ||
      agency?.whatsapp ||
      agency?.phone ||
      "";

    reservation = {
      id: nextResId,
      code: `RES-${flat.number}-B2B-${resNum}`,
      flatId: flat.id,
      flatNumber: String(flat.number),
      guestId: guest.id,
      guestName: guest.fullName,
      guestEmail: guest.email || "",
      guestPhone: guest.phone || "",
      guestDocument: guest.cpf || "",
      companyId: company?.id || null,
      companyName: company?.tradeName || parsed.companyName || "",
      companyCnpj: parsed.companyCnpj || company?.cnpj || "",
      companyAddress: parsed._explicitCompanyAddress ? (parsed.companyAddress || "") : (company?.address || parsed.companyAddress || ""),
      companyNumber: parsed._explicitCompanyAddress ? (parsed.companyNumber || "S/N") : (company?.number || parsed.companyNumber || ""),
      companyComplement: parsed._explicitCompanyAddress ? (parsed.companyComplement || "") : (company?.complement || parsed.companyComplement || ""),
      companyNeighborhood: parsed._explicitCompanyAddress ? (parsed.companyNeighborhood || "") : (company?.neighborhood || parsed.companyNeighborhood || ""),
      companyCep: parsed._explicitCompanyAddress ? (parsed.companyCep || "") : (company?.cep || parsed.companyCep || ""),
      companyCity: parsed._explicitCompanyAddress ? (parsed.companyCity || "") : (company?.city || parsed.companyCity || ""),
      companyState: parsed._explicitCompanyAddress ? (parsed.companyState || "") : (company?.state || parsed.companyState || ""),
      companyIbgeCode: parsed._explicitCompanyAddress ? (parsed.companyIbgeCode || "") : (company?.ibgeCode || parsed.companyIbgeCode || ""),
      agencyId: agency?.id || null,
      agencyName: agency?.tradeName || parsed.agencyName || "",
      agencyTradeName: agency?.tradeName || parsed.agencyName || "",
      agencyCorporateName: agency?.corporateName || parsed.agencyName || "",
      agencyCnpj: parsed.agencyCnpj || agency?.cnpj || "",
      agencyPosUnit: parsed.agencyPosUnit || "",
      agencyAgentName: initialAgentName,
      agencyAgentEmail: initialSolicitanteEmail,
      agencyAgentPhone: initialAgentPhone,
      requesterInfo: {
        name: initialAgentName || agency?.tradeName || parsed.agencyName || "",
        phone: initialAgentPhone,
        email: initialSolicitanteEmail
      },
      invoicingInstructions: parsed.invoicingInstructions || "",
      nfseBodyInstructions: parsed.nfseBodyInstructions || "",
      checkinDate,
      checkoutDate,
      nights,
      dailyRate,
      totalAmount,
      dailyRates,
      status: "confirmada",
      channel: "b2b",
      requesterType: "agency_b2b",
      paymentStatus: "pendente",
      paymentMethod: parsed.b2bPaymentType === "FATURADO" ? "faturado_b2b" : "vcn_b2b",
      hasBreakfast: parsed.hasBreakfast !== false,
      includeBreakfast: parsed.hasBreakfast !== false,
      breakfastIncluded: parsed.hasBreakfast !== false,
      ratePlan: parsed.hasBreakfast !== false ? "with_breakfast" : "room_only",
      b2bReservationNumber: resNum,
      externalReservationNumber: resNum,
      b2bLocatorRloc: parsed.b2bLocatorRloc || resNum,
      b2bOriginType: parsed.b2bOriginType || "BOOKING_WS",
      b2bRatePolicy: resolvedRatePolicy,
      b2bCommissionPct: commPct,
      b2bCommissionAmount,
      b2bNetRate,
      b2bNetAmount,
      b2bPaymentType: parsed.b2bPaymentType || "VIRTUAL_CARD",
      isFaturadoBoleto: parsed.b2bPaymentType === "FATURADO",
      ...(() => {
        const expTxt = `${parsed.b2bAuthorizedExpenses || ""} ${parsed.invoicingInstructions || ""}`;
        const negatesExtras = /\b(?:somente\s+di[aá]rias|apenas\s+di[aá]rias|n[aã]o\s+inclui\s+(?:extras?|consumo|frigobar)|extras?\s+por\s+conta\s+do\s+h[oó]spede|sem\s+(?:extras?|consumo|frigobar))\b/i.test(expTxt);
        const authorizesExtras = !negatesExtras && /\b(?:di[aá]rias?\s*(?:\+|e|com)\s*(?:extras?|consumo|frigobar|despesas)|inclui(?:r|ndo)?\s*(?:extras?|consumo|frigobar)|todas?\s+as\s+despesas|extras?\s+faturad[oa]s?|consumo\s+faturad[oa])\b/i.test(expTxt);
        const crmDefault = company?.defaultBoletoConsumptionMode || agency?.defaultBoletoConsumptionMode || "not_billed";
        const resolvedConsMode = parsed.b2bPaymentType !== "FATURADO"
          ? "not_billed"
          : authorizesExtras
          ? (crmDefault === "separate" || crmDefault === "separate_boletos" ? "separate" : "single")
          : (crmDefault === "separate" || crmDefault === "separate_boletos" ? "separate" : (crmDefault === "single" || crmDefault === "single_boleto" ? "single" : "not_billed"));
        return {
          boletoConsumptionMode: resolvedConsMode,
          isConsumptionFaturado: Boolean(parsed.b2bPaymentType === "FATURADO" && resolvedConsMode !== "not_billed")
        };
      })(),
      b2bCardBrand: parsed.b2bCardBrand || "",
      b2bCardMasked: parsed.b2bCardMasked || "",
      b2bVcnToken: parsed.b2bVcnToken || "",
      b2bAuthorizedExpenses: parsed.b2bAuthorizedExpenses || "DEBITAR SOMENTE DIARIAS",
      b2bConciliationUrl: parsed.b2bConciliationUrl || "",
      voucherUrl: parsed.voucherUrl || "",
      b2bVoucherUrl: parsed.voucherUrl || "",
      costCenter: parsed.costCenter || "",
      invoiceRecipientType: resolvedRecipientType,
      nfRecipientType: resolvedRecipientType,
      nfDeliveryEmails: Array.isArray(parsed.nfDeliveryEmails) ? parsed.nfDeliveryEmails : [],
      nfHideFromGuest: parsed._explicitNfHide ? Boolean(parsed.nfHideFromGuest) : (resolvedRecipientType !== "guest"),
      preCheckinUnlocked: true,
      accessUnlocked: true,
      credentialToken: `B2B-${resNum}`,
      guestPending: isPendingGuestName(guest.fullName),
      credentialStatus:
        !isPendingGuestName(guest.fullName) && String(guest.phone || "").replace(/\D/g, "").length >= 10
          ? "completed"
          : "pending_agency",
      ...(!isPendingGuestName(guest.fullName) && String(guest.phone || "").replace(/\D/g, "").length >= 10
        ? { b2bCredentialCompletedAt: new Date().toISOString() }
        : {}),
      createdAt: new Date().toISOString()
    };
    db.reservations.push(reservation);
    created = true;
  } else {
    // Enriquece a reserva existente (ou manual, preservando Flat, código e telefone já lançados)
    reservation.channel = "b2b";
    reservation.requesterType = "agency_b2b";
    reservation.b2bReservationNumber = resNum;
    reservation.externalReservationNumber = reservation.externalReservationNumber || resNum;
    reservation.b2bLocatorRloc = parsed.b2bLocatorRloc || reservation.b2bLocatorRloc || resNum;
    reservation.b2bOriginType = parsed.b2bOriginType || reservation.b2bOriginType || "BOOKING_WS";

    if (guest?.id && !reservation.guestId) {
      reservation.guestId = guest.id;
    }
    if (reservation.guestPhone && guest && !guest.phone) {
      guest.phone = reservation.guestPhone;
      guest.whatsapp = reservation.guestPhone;
    }
    if (reservation.guestDocument && guest && !guest.cpf) {
      guest.cpf = reservation.guestDocument;
      guest.documentNumber = reservation.guestDocument;
    }
    if (reservation.guestEmail && guest && !guest.email) {
      guest.email = reservation.guestEmail;
    }

    if (agency?.id) {
      reservation.agencyId = agency.id;
      reservation.agencyName = agency.corporateName || agency.tradeName || parsed.agencyName || reservation.agencyName || "";
      reservation.agencyTradeName = agency.tradeName || parsed.agencyName || reservation.agencyTradeName || "";
      reservation.agencyCorporateName = agency.corporateName || parsed.agencyName || reservation.agencyCorporateName || "";
      reservation.agencyCnpj = parsed.agencyCnpj || agency.cnpj || reservation.agencyCnpj || "";
    } else if (
      parsed.agencyName &&
      (!reservation.agencyName || normStr(reservation.agencyName) === normStr(reservation.companyName))
    ) {
      reservation.agencyName = parsed.agencyName;
      reservation.agencyTradeName = parsed.agencyName;
    }
    if (parsed.agencyCnpj) {
      reservation.agencyCnpj = parsed.agencyCnpj;
    }
    if (parsed.agencyPosUnit) {
      reservation.agencyPosUnit = parsed.agencyPosUnit;
    }
    if (parsed.agencyAgentName) {
      const isGenericSystemAgent = /^(?:ARGO\.|WEBSERVICE|PAYTRACK|SISTEMA|B2B)/i.test(String(parsed.agencyAgentName).trim());
      if (
        !reservation.agencyAgentName ||
        !isGenericSystemAgent ||
        /^(?:ARGO\.|WEBSERVICE|PAYTRACK|SISTEMA|B2B)/i.test(String(reservation.agencyAgentName).trim())
      ) {
        reservation.agencyAgentName = parsed.agencyAgentName;
      }
    } else if (!reservation.agencyAgentName && firstCrmAgent?.name) {
      reservation.agencyAgentName = firstCrmAgent.name;
    }
    if (parsed.agencyAgentPhone) {
      reservation.agencyAgentPhone = parsed.agencyAgentPhone;
    } else if (!reservation.agencyAgentPhone) {
      const crmAgPhone = firstCrmAgent?.whatsapp || firstCrmAgent?.phone || agency?.whatsapp || agency?.phone || "";
      if (crmAgPhone) reservation.agencyAgentPhone = crmAgPhone;
    }
    const agentEmailCandidate =
      parsed.agencyAgentEmail ||
      resolvedOperationalFirstAgentEmail ||
      resolvedOperationalAgencyEmail ||
      "";
    if (agentEmailCandidate && (!reservation.agencyAgentEmail || parsed.agencyAgentEmail || isPureBillingMailbox(reservation.agencyAgentEmail))) {
      reservation.agencyAgentEmail = agentEmailCandidate;
    }
    reservation.requesterInfo = {
      name: reservation.agencyAgentName || reservation.agencyTradeName || reservation.agencyName || "",
      phone: reservation.agencyAgentPhone || "",
      email: reservation.agencyAgentEmail || ""
    };

    if (company?.id) {
      reservation.companyId = company.id;
      reservation.companyName = company.corporateName || company.tradeName || parsed.companyName || reservation.companyName || "";
      reservation.companyCnpj = parsed.companyCnpj || company.cnpj || reservation.companyCnpj || "";
    } else if (parsed.companyName) {
      reservation.companyName = parsed.companyName;
    }
    if (parsed.companyCnpj) {
      reservation.companyCnpj = parsed.companyCnpj;
    }
    const resolvedCompAddr = parsed._explicitCompanyAddress
      ? (parsed.companyAddress || "")
      : (company?.address || parsed.companyAddress || "");
    if (
      resolvedCompAddr &&
      (parsed._explicitCompanyAddress ||
        !reservation.companyAddress ||
        isGenericPelincaCompanyAddress({ address: reservation.companyAddress, cep: reservation.companyCep }))
    ) {
      reservation.companyAddress = resolvedCompAddr;
      reservation.companyNumber = parsed._explicitCompanyAddress
        ? (parsed.companyNumber || "S/N")
        : (company?.number || parsed.companyNumber || reservation.companyNumber || "");
      reservation.companyComplement = parsed._explicitCompanyAddress
        ? (parsed.companyComplement || "")
        : (company?.complement || parsed.companyComplement || reservation.companyComplement || "");
      reservation.companyNeighborhood = parsed._explicitCompanyAddress
        ? (parsed.companyNeighborhood || "")
        : (company?.neighborhood || parsed.companyNeighborhood || reservation.companyNeighborhood || "");
      reservation.companyCep = parsed._explicitCompanyAddress
        ? (parsed.companyCep || "")
        : (company?.cep || parsed.companyCep || reservation.companyCep || "");
      reservation.companyCity = parsed._explicitCompanyAddress
        ? (parsed.companyCity || "")
        : (company?.city || parsed.companyCity || reservation.companyCity || "");
      reservation.companyState = parsed._explicitCompanyAddress
        ? (parsed.companyState || "")
        : (company?.state || parsed.companyState || reservation.companyState || "");
      reservation.companyIbgeCode = parsed._explicitCompanyAddress
        ? (parsed.companyIbgeCode || "")
        : (company?.ibgeCode || parsed.companyIbgeCode || reservation.companyIbgeCode || "");
    }
    if (parsed.costCenter) {
      reservation.costCenter = parsed.costCenter;
    }
    if (parsed.invoicingInstructions) {
      reservation.invoicingInstructions = parsed.invoicingInstructions;
    }
    if (parsed.nfseBodyInstructions && !reservation._manualEditProtected) {
      reservation.nfseBodyInstructions = parsed.nfseBodyInstructions;
    } else if (parsed.nfseBodyInstructions && !reservation.nfseBodyInstructions) {
      reservation.nfseBodyInstructions = parsed.nfseBodyInstructions;
    }

    reservation.checkinDate = checkinDate;
    reservation.checkoutDate = checkoutDate;
    reservation.nights = nights;
    reservation.dailyRate = dailyRate;
    reservation.totalAmount = totalAmount;
    reservation.dailyRates = dailyRates;
    if (
      parsed.hasBreakfast !== undefined &&
      !reservation._manualBreakfastProtected &&
      !reservation._manualEditProtected &&
      (parsed._explicitBreakfast !== false || reservation.includeBreakfast === undefined)
    ) {
      const nextB2bBreakfast = parsed.hasBreakfast !== false;
      reservation.hasBreakfast = nextB2bBreakfast;
      reservation.includeBreakfast = nextB2bBreakfast;
      reservation.breakfastIncluded = nextB2bBreakfast;
      reservation.ratePlan = nextB2bBreakfast ? "with_breakfast" : "room_only";
    }

    reservation.b2bRatePolicy = resolvedRatePolicy;
    reservation.b2bCommissionPct = commPct;
    reservation.b2bCommissionAmount = b2bCommissionAmount;
    reservation.b2bNetRate = b2bNetRate;
    reservation.b2bNetAmount = b2bNetAmount;
    reservation.b2bPaymentType = parsed.b2bPaymentType || reservation.b2bPaymentType || "VIRTUAL_CARD";
    reservation.paymentMethod =
      reservation.b2bPaymentType === "FATURADO"
        ? "faturado_b2b"
        : !reservation.paymentMethod || reservation.paymentMethod === "pix"
          ? "vcn_b2b"
          : reservation.paymentMethod;
    if (reservation.b2bPaymentType === "FATURADO") {
      reservation.isFaturadoBoleto = true;
      if (!reservation._manualEditProtected && !reservation.boletoConsumptionMode) {
        const expTxt = `${parsed.b2bAuthorizedExpenses || reservation.b2bAuthorizedExpenses || ""} ${parsed.invoicingInstructions || reservation.invoicingInstructions || ""}`;
        const negatesExtras = /\b(?:somente\s+di[aá]rias|apenas\s+di[aá]rias|n[aã]o\s+inclui\s+(?:extras?|consumo|frigobar)|extras?\s+por\s+conta\s+do\s+h[oó]spede|sem\s+(?:extras?|consumo|frigobar))\b/i.test(expTxt);
        const authorizesExtras = !negatesExtras && /\b(?:di[aá]rias?\s*(?:\+|e|com)\s*(?:extras?|consumo|frigobar|despesas)|inclui(?:r|ndo)?\s*(?:extras?|consumo|frigobar)|todas?\s+as\s+despesas|extras?\s+faturad[oa]s?|consumo\s+faturad[oa])\b/i.test(expTxt);
        const crmDefault = company?.defaultBoletoConsumptionMode || agency?.defaultBoletoConsumptionMode || "not_billed";
        const resolvedConsMode = authorizesExtras
          ? (crmDefault === "separate" || crmDefault === "separate_boletos" ? "separate" : "single")
          : (crmDefault === "separate" || crmDefault === "separate_boletos" ? "separate" : (crmDefault === "single" || crmDefault === "single_boleto" ? "single" : "not_billed"));
        reservation.boletoConsumptionMode = resolvedConsMode;
        reservation.isConsumptionFaturado = resolvedConsMode !== "not_billed";
      }
    }

    if (parsed.b2bCardMasked) {
      reservation.b2bCardMasked = parsed.b2bCardMasked;
    }
    if (parsed.b2bCardBrand) {
      reservation.b2bCardBrand = parsed.b2bCardBrand;
    }
    if (parsed.b2bVcnToken) {
      reservation.b2bVcnToken = parsed.b2bVcnToken;
    }
    if (parsed.b2bAuthorizedExpenses && !reservation.b2bAuthorizedExpenses) {
      reservation.b2bAuthorizedExpenses = parsed.b2bAuthorizedExpenses;
    }
    if (parsed.b2bConciliationUrl) {
      reservation.b2bConciliationUrl = parsed.b2bConciliationUrl;
    }
    if (parsed.voucherUrl) {
      reservation.voucherUrl = parsed.voucherUrl;
      reservation.b2bVoucherUrl = parsed.voucherUrl;
    }

    reservation.invoiceRecipientType = resolvedRecipientType;
    reservation.nfRecipientType = resolvedRecipientType;
    if (Array.isArray(parsed.nfDeliveryEmails) && parsed.nfDeliveryEmails.length > 0) {
      if (parsed._explicitTier1NfEmails) {
        reservation.nfDeliveryEmails = Array.from(new Set(parsed.nfDeliveryEmails));
      } else {
        const existingCleanNf = (Array.isArray(reservation.nfDeliveryEmails) ? reservation.nfDeliveryEmails : []).filter(
          e => e && String(e).trim().toLowerCase() !== "conciliacao@b2breservas.com.br"
        );
        const mergedEmails = new Set([...existingCleanNf, ...parsed.nfDeliveryEmails]);
        reservation.nfDeliveryEmails = Array.from(mergedEmails);
      }
    }
    if (parsed.nfHideFromGuest === true || parsed._explicitNfHide === true || reservation.nfHideFromGuest === undefined) {
      reservation.nfHideFromGuest = Boolean(parsed.nfHideFromGuest);
    }
    if (!reservation.credentialToken) {
      reservation.credentialToken = `B2B-${resNum}`;
    }
    if (!isMissingGuestDataForCredential(reservation, db)) {
      reservation.guestPending = false;
      reservation.credentialStatus = "completed";
      reservation.b2bCredentialCompletedAt = reservation.b2bCredentialCompletedAt || new Date().toISOString();
      cancelPendingCredentialReminders(db, reservation);
    } else if (!reservation.credentialStatus) {
      reservation.credentialStatus = "pending_agency";
    }
    reservation.updatedAt = new Date().toISOString();
  }

  // Trava Anti-Erro (Decisão 3): Alerta imediato ao WhatsApp do gestor se faltar e-mail do solicitante ou de NFS-e (sem inventar e-mails!)
  const missingCriticalEmails = [];
  if (isMissingGuestDataForCredential(reservation, db) && !resolveB2bCredentialTargetEmail(reservation, db)) {
    missingCriticalEmails.push("E-mail do Solicitante (Reservado por)");
  }
  if (!Array.isArray(reservation.nfDeliveryEmails) || reservation.nfDeliveryEmails.length === 0) {
    missingCriticalEmails.push("E-mail p/ Envio da NFS-e");
  }
  if (missingCriticalEmails.length > 0) {
    notifyManagerB2bMissingDataAlert(db, reservation, missingCriticalEmails).catch(() => {});
  }

  // Se a reserva possuir confirmedFiscalData ou invoiceDetails poluídos com o fallback "Av. Pelinca" para um CNPJ real, corrige imediatamente
  if (company && company.address && !isGenericPelincaCompanyAddress(company)) {
    for (const overlayKey of ["confirmedFiscalData", "invoiceDetails"]) {
      const ov = reservation?.[overlayKey];
      if (!ov) continue;
      const ovDoc = cleanCnpj(ov.tomadorCpfCnpj || ov.doc || "");
      const compDoc = cleanCnpj(company.cnpj || "");
      if (
        (ovDoc.length === 14 && ovDoc === compDoc) ||
        (ov.tomadorTipo === "PJ" && isGenericPelincaCompanyAddress({
          address: ov.tomadorEndereco,
          cep: ov.tomadorCep,
          neighborhood: ov.tomadorBairro,
          city: ov.tomadorCidade
        }))
      ) {
        if (isGenericPelincaCompanyAddress({
          address: ov.tomadorEndereco,
          cep: ov.tomadorCep,
          neighborhood: ov.tomadorBairro,
          city: ov.tomadorCidade
        })) {
          ov.tomadorEndereco = company.address || company.logradouro;
          ov.tomadorNumero = company.number || company.numero || "S/N";
          ov.tomadorComplemento = company.complement || company.complemento || "";
          ov.tomadorBairro = company.neighborhood || company.bairro || "";
          ov.tomadorCep = String(company.cep || "").replace(/\D/g, "");
          ov.tomadorCidade = company.city || company.cidade || "";
          ov.tomadorUf = company.state || company.uf || "";
          ov.tomadorCodigoMunicipio = String(company.ibgeCode || company.codigoMunicipio || "").replace(/\D/g, "");
        }
      }
    }
  }

  // Disparo cordial automático (E-mail + WhatsApp validado) se a reserva B2B ainda estiver sem dados do hóspede.
  // Para reservas de agência elegíveis a agrupamento, aguarda a janela de consolidação (~10 min) no motor periódico
  // para unificar múltiplas reservas da mesma agência + mesmo e-mail do agente em 1 único envio.
  if (autoSendCredentialEmail && isMissingGuestDataForCredential(reservation, db)) {
    if (isGroupableAgencyReservation(reservation, db)) {
      reservation.credentialPendingSince = reservation.credentialPendingSince || reservation.createdAt || new Date().toISOString();
    } else {
      if (!hasB2bCredentialEmailAlreadyBeenSent(db, reservation, "initial")) {
        dispatchB2bAgencyCredentialEmail(db, saveDatabase, reservation, {
          trigger: "b2b_auto_credential_request",
          stageKey: "initial"
        }).catch(err => {
          console.warn("[B2B Auto Credential] Aviso ao disparar e-mail de credenciamento à agência:", err.message);
        });
      }
      if (!reservation.b2bCredentialWhatsappSentAt) {
        dispatchRequesterGuestCredentialRequest(db, saveDatabase, reservation, {
          stageKey: "initial",
          isReminder: false
        }).catch(err => {
          console.warn("[B2B Auto Credential] Aviso ao disparar WhatsApp de credenciamento à agência:", err.message);
        });
      }
    }
  }

  // Se a empresa ou agência possui CNPJ de 14 dígitos mas ainda está sem endereço real, consulta Receita Federal / BrasilAPI em background
  const needsCompanyLookup = Boolean(
    company &&
    cleanCnpj(company.cnpj).length === 14 &&
    (!company.address || isGenericPelincaCompanyAddress(company))
  );
  const needsAgencyLookup = Boolean(
    agency &&
    cleanCnpj(agency.cnpj).length === 14 &&
    (!agency.address || isGenericPelincaCompanyAddress(agency))
  );
  if ((needsCompanyLookup || needsAgencyLookup) && process.env.NODE_ENV !== "test") {
    enrichB2bIngestedEntitiesCnpj(db, { company, agency, reservation, saveDatabase }).catch(() => {});
  }

  if (typeof saveDatabase === "function") saveDatabase();
  try {
    if (reservation?.checkinDate && reservation?.checkoutDate && typeof notifyPmsMutation === "function") {
      const terminalStatuses = new Set(["cancelada", "cancelled", "no_show", "completed", "checked_out"]);
      const afterStatus = String(reservation.status || "").toLowerCase().trim();
      const afterCheckin = String(reservation.checkinDate || "").slice(0, 10);
      const afterCheckout = String(reservation.checkoutDate || "").slice(0, 10);
      const afterFlatId = reservation.flatId != null ? String(reservation.flatId) : "";
      const afterFlatNum = reservation.flatNumber != null ? String(reservation.flatNumber) : "";
      const afterTwin = Boolean(reservation.twoSingleBeds || reservation.twinBeds || reservation.bedPreference === "two_single");
      const inventoryChanged = Boolean(
        created ||
        !beforeInventorySnapshot ||
        beforeInventorySnapshot.status !== afterStatus ||
        beforeInventorySnapshot.checkinDate !== afterCheckin ||
        beforeInventorySnapshot.checkoutDate !== afterCheckout ||
        beforeInventorySnapshot.flatId !== afterFlatId ||
        beforeInventorySnapshot.flatNumber !== afterFlatNum ||
        beforeInventorySnapshot.twoSingleBeds !== afterTwin
      );
      const isStaticTerminal = Boolean(
        !created &&
        beforeInventorySnapshot &&
        terminalStatuses.has(beforeInventorySnapshot.status) &&
        terminalStatuses.has(afterStatus)
      );
      if (inventoryChanged && !isStaticTerminal) {
        notifyPmsMutation(db, {
          type: created ? "b2b_reservation_created" : "b2b_reservation_updated",
          checkinDate: reservation.checkinDate,
          checkoutDate: reservation.checkoutDate
        });
      }
    }
  } catch (_) {}
  return { ok: true, created, reservation, agency, company, guest };
}

export async function enrichB2bIngestedEntitiesCnpj(db, { company, agency, reservation, saveDatabase } = {}) {
  let updated = false;
  const cleanDigits = v => String(v || "").replace(/\D/g, "");
  if (company && cleanDigits(company.cnpj).length === 14 && (!company.address || isGenericPelincaCompanyAddress(company))) {
    try {
      const info = await lookupCnpj(company.cnpj, db);
      if (info && !info.error && (info.logradouro || info.cep || info.cidade)) {
        if (enrichCrmEntityWithCnpjData(company, info)) {
          updated = true;
        }
        if (reservation && company.address && !isGenericPelincaCompanyAddress(company)) {
          reservation.companyAddress = company.address;
          reservation.companyNumber = company.number || "S/N";
          reservation.companyComplement = company.complement || "";
          reservation.companyNeighborhood = company.neighborhood || "";
          reservation.companyCep = cleanDigits(company.cep);
          reservation.companyCity = company.city || "";
          reservation.companyState = company.state || "";
          reservation.companyIbgeCode = cleanDigits(company.ibgeCode);
          updated = true;
        }
        for (const overlayKey of ["confirmedFiscalData", "invoiceDetails"]) {
          const ov = reservation?.[overlayKey];
          if (!ov) continue;
          if (isGenericPelincaCompanyAddress({
            address: ov.tomadorEndereco,
            cep: ov.tomadorCep,
            neighborhood: ov.tomadorBairro,
            city: ov.tomadorCidade
          })) {
            ov.tomadorEndereco = company.address || company.logradouro;
            ov.tomadorNumero = company.number || company.numero || "S/N";
            ov.tomadorComplemento = company.complement || company.complemento || "";
            ov.tomadorBairro = company.neighborhood || company.bairro || "";
            ov.tomadorCep = cleanDigits(company.cep);
            ov.tomadorCidade = company.city || company.cidade || "";
            ov.tomadorUf = company.state || company.uf || "";
            ov.tomadorCodigoMunicipio = cleanDigits(company.ibgeCode || company.codigoMunicipio);
            updated = true;
          }
        }
      }
    } catch {
      // Silencioso
    }
  }
  if (agency && cleanDigits(agency.cnpj).length === 14 && (!agency.address || isGenericPelincaCompanyAddress(agency))) {
    try {
      const info = await lookupCnpj(agency.cnpj, db);
      if (info && !info.error && (info.logradouro || info.cep || info.cidade)) {
        if (enrichCrmEntityWithCnpjData(agency, info)) {
          updated = true;
        }
      }
    } catch {
      // Silencioso
    }
  }
  if (updated && typeof saveDatabase === "function") {
    saveDatabase();
  }
  return updated;
}

// Trava em memória contra disparos concorrentes de credenciamento para a mesma reserva
const inFlightB2bCredentialLocks = new Set();
let isRunningPendingB2bDispatches = false;
let lastPendingB2bDispatchCheckAt = 0;

function getB2bReservationLockKeys(reservation) {
  const keys = [];
  if (!reservation) return keys;
  const resId = String(reservation.id || "").trim();
  const resCode = String(reservation.code || "").trim().toUpperCase();
  const b2bNum = String(reservation.b2bReservationNumber || reservation.externalReservationNumber || "").trim();
  if (resId) keys.push(`ID:${resId}`);
  if (resCode) keys.push(`CODE:${resCode}`);
  if (b2bNum) keys.push(`B2B:${b2bNum}`);
  return keys;
}

function getCommCredentialStageKey(c, resCodeUpper = "") {
  if (resCodeUpper && c?.metadata?.batchStageMap && c.metadata.batchStageMap[resCodeUpper]) {
    return String(c.metadata.batchStageMap[resCodeUpper]).trim();
  }
  if (c?.metadata?.stageKey) return String(c.metadata.stageKey).trim();
  const trig = String(c?.metadata?.trigger || "").toLowerCase();
  if (trig.includes("reminder_")) {
    const idx = trig.indexOf("reminder_");
    return trig.slice(idx);
  }
  const subj = String(c?.subject || "").toLowerCase();
  if (subj.includes("check-in hoje")) return "reminder_checkin";
  if (subj.includes("lembrete")) return "reminder_legacy";
  return "initial";
}

function isB2bCredentialCommMatch(c, resCodeUpper, resIdStr, b2bNum) {
  if (!c || c.type !== "email") return false;
  if (c.direction && c.direction !== "outbound") return false;
  const cRes = String(c.reservation_id || "").trim().toUpperCase();
  const cMetaCode = String(c.metadata?.reservationCode || "").trim().toUpperCase();
  const cMetaB2b = String(c.metadata?.b2bReservationNumber || "").trim();
  const batchCodes = Array.isArray(c.metadata?.batchReservationCodes)
    ? c.metadata.batchReservationCodes.map(x => String(x || "").trim().toUpperCase())
    : [];
  const batchB2bNums = Array.isArray(c.metadata?.batchB2bNumbers)
    ? c.metadata.batchB2bNumbers.map(x => String(x || "").trim())
    : [];
  const subj = String(c.subject || "").toLowerCase();
  const trig = String(c.metadata?.trigger || "").toLowerCase();

  const matchesRes =
    (resCodeUpper &&
      (cRes === resCodeUpper ||
        cMetaCode === resCodeUpper ||
        batchCodes.includes(resCodeUpper) ||
        subj.includes(resCodeUpper.toLowerCase()))) ||
    (resIdStr && cRes === resIdStr) ||
    (b2bNum &&
      (cMetaB2b === b2bNum ||
        batchB2bNums.includes(b2bNum) ||
        subj.includes(b2bNum.toLowerCase())));

  if (!matchesRes) return false;

  return (
    trig.includes("b2b") ||
    trig.includes("credenciamento") ||
    trig.includes("credential") ||
    subj.includes("credenciamento") ||
    subj.includes("dados do hóspede") ||
    subj.includes("dados do hospede") ||
    subj.includes("dados dos hóspedes") ||
    subj.includes("dados dos hospedes") ||
    subj.includes("dados pendentes")
  );
}

/**
 * Verifica de forma determinística e por estágio (`stageKey`: "initial", "reminder_24h_1", etc.)
 * se o e-mail de Confirmação / Lembrete de Dados do Hóspede já foi enviado para esta reserva.
 */
export function hasB2bCredentialEmailAlreadyBeenSent(db, reservation, stageKey = "initial") {
  if (!reservation) return false;
  if (reservation.b2bCredentialCompletedAt || reservation.credentialStatus === "completed") return true;

  const targetStage = String(stageKey || "initial").trim();
  if (reservation.credentialSentStages?.[targetStage]?.emailSentAt) {
    return true;
  }

  const resCodeUpper = String(reservation.code || "").trim().toUpperCase();
  const resIdStr = String(reservation.id || "").trim();
  const b2bNum = String(reservation.b2bReservationNumber || reservation.externalReservationNumber || "").trim();

  if (targetStage !== "initial") {
    if (Array.isArray(db?.reservationCommunications)) {
      const stageComm = db.reservationCommunications.find(
        c =>
          c &&
          c.status !== "failed" &&
          isB2bCredentialCommMatch(c, resCodeUpper, resIdStr, b2bNum) &&
          getCommCredentialStageKey(c, resCodeUpper) === targetStage
      );
      if (stageComm) return true;
    }
    return false;
  }

  if (reservation.b2bCredentialEmailSentAt) return true;

  // 1. Verifica se alguma reserva irmã com o mesmo código ou número B2B já possui o carimbo inicial
  if (Array.isArray(db?.reservations) && (b2bNum || resCodeUpper)) {
    const siblingSent = db.reservations.find(
      other =>
        other &&
        other !== reservation &&
        other.b2bCredentialEmailSentAt &&
        ((b2bNum &&
          (String(other.b2bReservationNumber || "").trim() === b2bNum ||
            String(other.externalReservationNumber || "").trim() === b2bNum)) ||
          (resCodeUpper && String(other.code || "").trim().toUpperCase() === resCodeUpper))
    );
    if (siblingSent) {
      reservation.b2bCredentialEmailSentAt = siblingSent.b2bCredentialEmailSentAt;
      reservation.b2bCredentialEmailRecipient =
        reservation.b2bCredentialEmailRecipient || siblingSent.b2bCredentialEmailRecipient || "";
      return true;
    }
  }

    // 2. Verifica em db.reservationCommunications (estágio inicial)
  if (Array.isArray(db?.reservationCommunications)) {
    const comm = db.reservationCommunications.find(
      c =>
        c &&
        c.status !== "failed" &&
        isB2bCredentialCommMatch(c, resCodeUpper, resIdStr, b2bNum) &&
        getCommCredentialStageKey(c, resCodeUpper) === "initial"
    );
    if (comm) {
      reservation.b2bCredentialEmailSentAt =
        comm.created_at || comm.createdAt || comm.metadata?.sentAt || new Date().toISOString();
      reservation.b2bCredentialEmailRecipient =
        reservation.b2bCredentialEmailRecipient || comm.recipient || reservation.agencyAgentEmail || "";
      return true;
    }
  }

  // 3. Verifica em db.zohoMessagesCache (mensagens enviadas sincronizadas da pasta Sent do Zoho)
  if (Array.isArray(db?.zohoMessagesCache)) {
    const sentZoho = db.zohoMessagesCache.find(zm => {
      if (!zm || (zm.direction !== "outbound" && zm.folder !== "sent")) return false;
      const subj = String(zm.subject || "").toLowerCase();
      const isCredSubj =
        subj.includes("dados do hóspede") ||
        subj.includes("dados do hospede") ||
        subj.includes("credenciamento");
      if (!isCredSubj) return false;
      return (
        (b2bNum && subj.includes(b2bNum.toLowerCase())) ||
        (resCodeUpper && subj.includes(resCodeUpper.toLowerCase()))
      );
    });
    if (sentZoho) {
      reservation.b2bCredentialEmailSentAt = sentZoho.created_at || sentZoho.createdAt || new Date().toISOString();
      reservation.b2bCredentialEmailRecipient =
        reservation.b2bCredentialEmailRecipient || sentZoho.recipient || reservation.agencyAgentEmail || "";
      return true;
    }
  }

  return false;
}

/**
 * Remove registros duplicados de e-mails de credenciamento por estágio (`stageKey`),
 * preservando o envio inicial + cada lembrete legítimo (24h, manhã check-in, 12h check-in).
 */
export function deduplicateB2bCredentialCommunications(db) {
  if (!db || !Array.isArray(db.reservationCommunications)) return 0;
  const seenKeys = new Set();
  const filtered = [];
  let removed = 0;

  for (const c of db.reservationCommunications) {
    if (!c || c.type !== "email") {
      filtered.push(c);
      continue;
    }
    const trig = String(c.metadata?.trigger || "").toLowerCase();
    const subj = String(c.subject || "").toLowerCase();
    const isB2bCred =
      trig.includes("b2b") ||
      trig.includes("credenciamento") ||
      trig.includes("credential") ||
      subj.includes("credenciamento") ||
      subj.includes("dados do hóspede") ||
      subj.includes("dados do hospede");

    if (!isB2bCred) {
      filtered.push(c);
      continue;
    }

    const baseKey = String(
      c.metadata?.b2bReservationNumber ||
      c.metadata?.reservationCode ||
      c.reservation_id ||
      c.subject ||
      ""
    )
      .trim()
      .toUpperCase();

    if (!baseKey) {
      filtered.push(c);
      continue;
    }

    const stagePart = getCommCredentialStageKey(c).toUpperCase();
    const dedupKey = `${baseKey}::${stagePart}`;

    if (seenKeys.has(dedupKey)) {
      removed++;
      continue;
    }
    seenKeys.add(dedupKey);
    filtered.push(c);
  }

  if (removed > 0) {
    db.reservationCommunications = filtered;
  }
  return removed;
}

function resolveRequesterTargetEmail(db, reservation, toEmail = "") {
  const linkedAgency = reservation?.agencyId
    ? (db?.agencies || []).find(a => String(a.id) === String(reservation.agencyId))
    : null;
  const linkedCompany = reservation?.companyId
    ? (db?.companies || []).find(c => String(c.id) === String(reservation.companyId))
    : null;

  const isB2b =
    String(reservation?.channel || "").toLowerCase().includes("b2b") ||
    Boolean(reservation?.b2bReservationNumber) ||
    reservation?.requesterType === "agency_b2b";

  if (isB2b) {
    const strictTarget = resolveB2bCredentialTargetEmail(reservation, db, toEmail);
    return {
      targetEmail: strictTarget,
      linkedAgency,
      linkedCompany,
      agencyNfEmails: []
    };
  }

  const firstCompanyAgent = Array.isArray(linkedCompany?.agents)
    ? linkedCompany.agents.find(ag => ag && ag.email && String(ag.email).includes("@") && !isPureBillingMailbox(ag.email))
    : null;

  const rawCandidates = [
    toEmail,
    reservation?.requesterInfo?.email,
    reservation?.requesterEmail,
    reservation?.agencyAgentEmail,
    reservation?.companyData?.companyEmail,
    firstCompanyAgent?.email,
    linkedCompany?.email
  ];
  const validNonB2bTarget = rawCandidates
    .map(v => String(v || "").trim().toLowerCase())
    .find(e => e && e.includes("@") && !isNonAgencySystemEmailAddress(e) && !isPureBillingMailbox(e)) || "";

  return {
    targetEmail: validNonB2bTarget,
    linkedAgency,
    linkedCompany,
    agencyNfEmails: []
  };
}

/**
 * Dispara o e-mail cordial de Confirmação / Lembrete + Link Seguro de Credenciamento do Hóspede (/credenciamento/:code)
 * Prioriza Zoho Mail REST API (quando OAuth2 estiver conectado) e faz fallback automático para Nodemailer SMTP,
 * registrando imediatamente no Histórico de Comunicações da Reserva e na pasta Enviados do E-mail Hub.
 */
export async function dispatchB2bAgencyCredentialEmail(
  db,
  saveDatabase,
  reservation,
  {
    toEmail = "",
    baseUrl = "https://corpflats.com.br",
    trigger = "b2b_agency_credential_request",
    force = false,
    isReminder = false,
    reminderKind = "",
    reminderNumber = 1,
    stageKey = "",
    nowIsoOverride = ""
  } = {}
) {
  if (!db || !reservation) {
    return { ok: false, error: "Reserva não informada." };
  }

  const resolvedStageKey = String(
    stageKey || (isReminder ? `reminder_${reminderKind || reminderNumber}` : "initial")
  ).trim();

  const stLowerCred = String(reservation.status || "").toLowerCase().trim();
  if (
    !force &&
    (stLowerCred === "cancelada" ||
      stLowerCred === "cancelled" ||
      stLowerCred === "cancelado" ||
      stLowerCred === "expirada" ||
      stLowerCred === "expired" ||
      stLowerCred === "pre_reserva" ||
      stLowerCred === "pendente" ||
      stLowerCred === "pending_payment" ||
      stLowerCred === "no_show")
  ) {
    return {
      ok: true,
      skipped: true,
      reason: `status_${stLowerCred}`,
      stageKey: resolvedStageKey,
      sentTo: reservation.b2bCredentialEmailRecipient || ""
    };
  }

  if (!force && (reservation.b2bCredentialCompletedAt || reservation.credentialStatus === "completed" || !isMissingGuestDataForCredential(reservation, db))) {
    if (!isMissingGuestDataForCredential(reservation, db)) {
      reservation.guestPending = false;
      reservation.credentialStatus = "completed";
      reservation.b2bCredentialCompletedAt = reservation.b2bCredentialCompletedAt || nowIsoOverride || new Date().toISOString();
      cancelPendingCredentialReminders(db, reservation);
    }
    return {
      ok: true,
      skipped: true,
      alreadyCompleted: true,
      stageKey: resolvedStageKey,
      sentTo: reservation.b2bCredentialEmailRecipient || ""
    };
  }

  const lockKeys = getB2bReservationLockKeys(reservation);
  if (lockKeys.some(k => inFlightB2bCredentialLocks.has(k))) {
    return {
      ok: true,
      skipped: true,
      reason: "already_in_flight",
      stageKey: resolvedStageKey,
      sentTo: reservation.b2bCredentialEmailRecipient || ""
    };
  }

  if (!force && hasB2bCredentialEmailAlreadyBeenSent(db, reservation, resolvedStageKey)) {
    return {
      ok: true,
      skipped: true,
      alreadySent: true,
      stageKey: resolvedStageKey,
      sentAt:
        reservation.credentialSentStages?.[resolvedStageKey]?.emailSentAt ||
        reservation.b2bCredentialEmailSentAt,
      sentTo: reservation.b2bCredentialEmailRecipient || ""
    };
  }

  const { targetEmail, linkedAgency, linkedCompany } = resolveRequesterTargetEmail(
    db,
    reservation,
    toEmail
  );
  const flat = (db.flats || []).find(
    f => Number(f.id) === Number(reservation.flatId) || String(f.number) === String(reservation.flatNumber)
  );

  if (!targetEmail || !targetEmail.includes("@")) {
    await notifyManagerB2bMissingDataAlert(db, reservation, ["E-mail do Solicitante (Reservado por)"]).catch(() => {});
    return {
      ok: false,
      blockedMissingSolicitanteEmail: true,
      error:
        "E-mail do solicitante ('Reservado por') não informado no voucher/reserva. Por segurança, nunca enviamos solicitação de dados do hóspede para e-mails de NFS-e ou conciliação."
    };
  }

  // REGRA IMUTÁVEL: Zero cópia (CC) para e-mails de envio de NFS-e ou conciliação!
  const ccList = [];

  const hostBase = String(baseUrl || "https://corpflats.com.br")
    .replace(/https?:\/\/corpflats\.onrender\.com/gi, "https://corpflats.com.br")
    .replace(/\/+$/, "");
  const credentialUrl = `${hostBase}/credenciamento/${encodeURIComponent(String(reservation.code || reservation.id))}`;

  const rendered = renderB2bAgencyCredentialRequestEmail({
    reservation,
    flat,
    agency: linkedAgency,
    company: linkedCompany,
    settings: db.settings,
    baseUrl: hostBase,
    credentialUrl,
    db,
    isReminder,
    reminderKind,
    reminderNumber
  });

  // Marca lock em memória e carimbo na reserva ANTES do await de rede para impedir disparos paralelos
  for (const k of lockKeys) inFlightB2bCredentialLocks.add(k);
  const previousSentAt = reservation.b2bCredentialEmailSentAt || null;
  const previousStageEntry = reservation.credentialSentStages?.[resolvedStageKey]
    ? { ...reservation.credentialSentStages[resolvedStageKey] }
    : null;
  const preSendIso = nowIsoOverride || new Date().toISOString();
  if (!isReminder || !reservation.b2bCredentialEmailSentAt) {
    reservation.b2bCredentialEmailSentAt = preSendIso;
  }
  reservation.b2bCredentialEmailRecipient = targetEmail;

  try {
    // Remove apenas eventual tentativa anterior com falha (ou reenvio forçado) do MESMO estágio
    if (Array.isArray(db.reservationCommunications)) {
      const resCodeUpper = String(reservation.code || "").trim().toUpperCase();
      const resIdStr = String(reservation.id || "").trim();
      const b2bNum = String(reservation.b2bReservationNumber || reservation.externalReservationNumber || "").trim();
      db.reservationCommunications = db.reservationCommunications.filter(c => {
        if (!c || c.type !== "email") return true;
        if (!force && c.status !== "failed") return true;
        if (!isB2bCredentialCommMatch(c, resCodeUpper, resIdStr, b2bNum)) return true;
        return getCommCredentialStageKey(c) !== resolvedStageKey;
      });
    }

    const sendRes = await sendWebmailMessage(db, saveDatabase, {
      to: targetEmail,
      cc: ccList,
      subject: rendered.subject,
      bodyHtml: rendered.bodyHtml,
      bodyText: rendered.bodyText,
      reservationId: reservation.code || reservation.id,
      reservationCode: reservation.code,
      useTransactionalLayout: false,
      trigger
    });

    const nowIso = nowIsoOverride || new Date().toISOString();
    if (!sendRes?.ok || sendRes?.communication?.status === "failed") {
      reservation.b2bCredentialEmailSentAt = previousSentAt;
      if (reservation.credentialSentStages) {
        if (previousStageEntry) reservation.credentialSentStages[resolvedStageKey] = previousStageEntry;
        else delete reservation.credentialSentStages[resolvedStageKey];
      }
    } else {
      if (!isReminder || !previousSentAt) {
        reservation.b2bCredentialEmailSentAt = nowIso;
      } else {
        reservation.b2bCredentialEmailSentAt = previousSentAt;
      }
      reservation.credentialLastEmailSentAt = nowIso;
      reservation.credentialFirstRequestSentAt = reservation.credentialFirstRequestSentAt || nowIso;
      reservation.credentialLastRequestSentAt = nowIso;
      if (!reservation.credentialSentStages || typeof reservation.credentialSentStages !== "object") {
        reservation.credentialSentStages = {};
      }
      reservation.credentialSentStages[resolvedStageKey] = {
        ...(reservation.credentialSentStages[resolvedStageKey] || {}),
        sentAt: reservation.credentialSentStages[resolvedStageKey]?.sentAt || nowIso,
        emailSentAt: nowIso,
        recipient: targetEmail
      };
    }

    if (sendRes?.communication) {
      sendRes.communication.metadata = {
        ...(sendRes.communication.metadata || {}),
        trigger,
        stageKey: resolvedStageKey,
        isReminder: Boolean(isReminder),
        reminderKind: reminderKind || "",
        reminderNumber: Number(reminderNumber) || 0,
        credentialUrl: rendered.credentialUrl || credentialUrl,
        agencyName: reservation.agencyTradeName || reservation.agencyName || linkedAgency?.tradeName || "",
        b2bReservationNumber: reservation.b2bReservationNumber || reservation.externalReservationNumber || "",
        lastAutoRetryAt: nowIso
      };
    }

    if (typeof saveDatabase === "function") {
      saveDatabase(isReminder ? "b2b_credential_email_reminder_sent" : "b2b_credential_email_sent");
    }

    return {
      ok: Boolean(sendRes?.ok),
      success: Boolean(sendRes?.ok),
      stageKey: resolvedStageKey,
      isReminder: Boolean(isReminder),
      sentTo: reservation.b2bCredentialEmailRecipient,
      recipient: targetEmail,
      cc: ccList,
      credentialUrl: rendered.credentialUrl || credentialUrl,
      sentAt: nowIso,
      method: sendRes?.method || "smtp_engine",
      communicationId: sendRes?.communication?.id || null,
      communication: sendRes?.communication || null
    };
  } catch (err) {
    reservation.b2bCredentialEmailSentAt = previousSentAt;
    throw err;
  } finally {
    for (const k of lockKeys) inFlightB2bCredentialLocks.delete(k);
  }
}

export const INITIAL_BATCH_QUIET_WINDOW_MS = 10 * 60 * 1000; // 10 min após a última reserva da mesma agência/e-mail
export const INITIAL_BATCH_MAX_WAIT_MS = 20 * 60 * 1000;     // teto máximo de 20 min a partir da 1ª reserva do lote

export function isGroupableAgencyReservation(reservation, db = null) {
  if (!reservation) return false;
  const chan = String(reservation.channel || "").toLowerCase();
  const reqType = String(reservation.requesterType || "").toLowerCase();
  return Boolean(
    chan.includes("b2b") ||
    reservation.b2bReservationNumber ||
    reqType === "agency_b2b" ||
    reqType === "agency" ||
    reservation.agencyId ||
    String(reservation.agencyName || reservation.agencyTradeName || "").trim()
  );
}

/**
 * Gera a chave determinística de agrupamento para consolidar reservas da MESMA AGÊNCIA
 * e do MESMO E-MAIL DE CONTATO DO AGENTE (com fallback para o mesmo WhatsApp da agência quando sem e-mail).
 * Reservas que não pertencem a agências recebem chave individual (`SINGLE:...`).
 */
export function buildAgencyCredentialGroupKey(db, reservation) {
  if (!reservation) return "SINGLE:UNKNOWN";
  const singleFallback = `SINGLE:${reservation.id || reservation.code || Math.random()}`;
  if (!isGroupableAgencyReservation(reservation, db)) {
    return singleFallback;
  }

  const linkedAgency = reservation.agencyId
    ? (db?.agencies || []).find(a => a && String(a.id) === String(reservation.agencyId))
    : null;
  const cnpjDigits = String(reservation.agencyCnpj || linkedAgency?.cnpj || "").replace(/\D/g, "");
  const rawAgencyName = String(
    linkedAgency?.tradeName ||
    linkedAgency?.corporateName ||
    reservation.agencyTradeName ||
    reservation.agencyCorporateName ||
    reservation.agencyName ||
    ""
  )
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");

  const agencyIdentity = reservation.agencyId
    ? `ID_${reservation.agencyId}`
    : cnpjDigits.length === 14
      ? `CNPJ_${cnpjDigits}`
      : rawAgencyName
        ? `NAME_${rawAgencyName}`
        : "";

  if (!agencyIdentity) return singleFallback;

  const { targetEmail } = resolveRequesterTargetEmail(db, reservation);
  const cleanEmail = String(targetEmail || "").trim().toLowerCase();
  if (cleanEmail && cleanEmail.includes("@")) {
    return `AGENCY:${agencyIdentity}::EMAIL:${cleanEmail}`;
  }

  const recips = getReservationRecipients(reservation, db);
  const cleanReqPhone = String(recips?.requester?.phone || reservation.agencyAgentPhone || "").replace(/\D/g, "");
  if (cleanReqPhone.length >= 10) {
    return `AGENCY:${agencyIdentity}::WA:${cleanReqPhone}`;
  }

  return singleFallback;
}

/**
 * Dispara 1 único e-mail consolidado quando 2 ou mais reservas da mesma agência + mesmo e-mail de agente
 * atingem o momento de disparo juntas (Inicial após janela de consolidação, D-1 às 09h ou D0 às 09h).
 */
export async function dispatchB2bAgencyBatchCredentialEmail(
  db,
  saveDatabase,
  batchItems = [],
  {
    toEmail = "",
    baseUrl = "https://corpflats.com.br",
    trigger = "b2b_agency_batch_credential_request",
    force = false,
    nowIsoOverride = ""
  } = {}
) {
  if (!db || !Array.isArray(batchItems) || batchItems.length === 0) {
    return { ok: false, error: "Nenhuma reserva informada para envio em lote." };
  }

  const eligibleItems = [];
  for (const rawItem of batchItems) {
    const r = rawItem?.reservation || rawItem;
    if (!r) continue;
    const stItem = String(r.status || "").toLowerCase().trim();
    if (
      !force &&
      (stItem === "cancelada" ||
        stItem === "cancelled" ||
        stItem === "cancelado" ||
        stItem === "expirada" ||
        stItem === "expired" ||
        stItem === "pre_reserva" ||
        stItem === "pendente" ||
        stItem === "pending_payment" ||
        stItem === "no_show")
    ) {
      continue;
    }
    const stageKey = String(
      rawItem?.stageKey || (rawItem?.isReminder ? `reminder_${rawItem?.reminderKind || rawItem?.reminderNumber || 1}` : "initial")
    ).trim();
    if (!force && (r.b2bCredentialCompletedAt || r.credentialStatus === "completed" || !isMissingGuestDataForCredential(r, db))) {
      if (!isMissingGuestDataForCredential(r, db)) {
        r.guestPending = false;
        r.credentialStatus = "completed";
        r.b2bCredentialCompletedAt = r.b2bCredentialCompletedAt || nowIsoOverride || new Date().toISOString();
        cancelPendingCredentialReminders(db, r);
      }
      continue;
    }
    if (!force && hasB2bCredentialEmailAlreadyBeenSent(db, r, stageKey)) {
      continue;
    }
    eligibleItems.push({
      reservation: r,
      stageKey,
      isReminder: Boolean(rawItem?.isReminder),
      reminderKind: String(rawItem?.reminderKind || ""),
      reminderNumber: Number(rawItem?.reminderNumber) || 0
    });
  }

  if (eligibleItems.length === 0) {
    return { ok: true, skipped: true, alreadySent: true };
  }

  if (eligibleItems.length === 1) {
    const only = eligibleItems[0];
    return dispatchB2bAgencyCredentialEmail(db, saveDatabase, only.reservation, {
      toEmail,
      baseUrl,
      trigger: only.isReminder ? `b2b_credential_${only.stageKey}` : "b2b_auto_credential_request",
      force,
      isReminder: only.isReminder,
      reminderKind: only.reminderKind,
      reminderNumber: only.reminderNumber,
      stageKey: only.stageKey,
      nowIsoOverride
    });
  }

  const allLockKeys = [];
  for (const it of eligibleItems) {
    allLockKeys.push(...getB2bReservationLockKeys(it.reservation));
  }
  if (allLockKeys.some(k => inFlightB2bCredentialLocks.has(k))) {
    return { ok: true, skipped: true, reason: "already_in_flight" };
  }

  const firstRes = eligibleItems[0].reservation;
  const { targetEmail, linkedAgency, linkedCompany } = resolveRequesterTargetEmail(db, firstRes, toEmail);
  if (!targetEmail || !targetEmail.includes("@")) {
    return {
      ok: false,
      blockedMissingSolicitanteEmail: true,
      error: "E-mail do solicitante ('Reservado por') não informado."
    };
  }

  const ccList = [];
  const hostBase = String(baseUrl || "https://corpflats.com.br")
    .replace(/https?:\/\/corpflats\.onrender\.com/gi, "https://corpflats.com.br")
    .replace(/\/+$/, "");

  const codes = eligibleItems
    .map(it => String(it.reservation.code || it.reservation.id || "").trim())
    .filter(Boolean);
  const b2bNums = eligibleItems
    .map(it => String(it.reservation.b2bReservationNumber || it.reservation.externalReservationNumber || "").trim())
    .filter(Boolean);
  const batchCredentialUrl = `${hostBase}/credenciamento/${encodeURIComponent(codes[0])}?codes=${encodeURIComponent(codes.join(","))}`;
  const anyReminder = eligibleItems.some(it => it.isReminder);

  const rendered = renderB2bAgencyBatchCredentialRequestEmail({
    items: eligibleItems,
    agency: linkedAgency,
    company: linkedCompany,
    settings: db.settings,
    baseUrl: hostBase,
    batchCredentialUrl,
    isReminder: anyReminder,
    db
  });

  const previousSnapshots = eligibleItems.map(it => ({
    reservation: it.reservation,
    stageKey: it.stageKey,
    previousSentAt: it.reservation.b2bCredentialEmailSentAt || null,
    previousStageEntry: it.reservation.credentialSentStages?.[it.stageKey]
      ? { ...it.reservation.credentialSentStages[it.stageKey] }
      : null
  }));

  const preSendIso = nowIsoOverride || new Date().toISOString();
  for (const k of allLockKeys) inFlightB2bCredentialLocks.add(k);
  for (const it of eligibleItems) {
    if (!it.isReminder || !it.reservation.b2bCredentialEmailSentAt) {
      it.reservation.b2bCredentialEmailSentAt = preSendIso;
    }
    it.reservation.b2bCredentialEmailRecipient = targetEmail;
  }

  try {
    const sendRes = await sendWebmailMessage(db, saveDatabase, {
      to: targetEmail,
      cc: ccList,
      subject: rendered.subject,
      bodyHtml: rendered.bodyHtml,
      bodyText: rendered.bodyText,
      reservationId: codes[0],
      reservationCode: codes[0],
      useTransactionalLayout: false,
      trigger
    });

    const nowIso = nowIsoOverride || new Date().toISOString();
    const failed = !sendRes?.ok || sendRes?.communication?.status === "failed";

    if (failed) {
      for (const snap of previousSnapshots) {
        snap.reservation.b2bCredentialEmailSentAt = snap.previousSentAt;
        if (snap.reservation.credentialSentStages) {
          if (snap.previousStageEntry) snap.reservation.credentialSentStages[snap.stageKey] = snap.previousStageEntry;
          else delete snap.reservation.credentialSentStages[snap.stageKey];
        }
      }
    } else {
      for (let i = 0; i < eligibleItems.length; i++) {
        const it = eligibleItems[i];
        const snap = previousSnapshots[i];
        const r = it.reservation;
        if (!it.isReminder || !snap.previousSentAt) {
          r.b2bCredentialEmailSentAt = nowIso;
        } else {
          r.b2bCredentialEmailSentAt = snap.previousSentAt;
        }
        r.credentialLastEmailSentAt = nowIso;
        r.credentialFirstRequestSentAt = r.credentialFirstRequestSentAt || nowIso;
        r.credentialLastRequestSentAt = nowIso;
        if (!r.credentialSentStages || typeof r.credentialSentStages !== "object") {
          r.credentialSentStages = {};
        }
        r.credentialSentStages[it.stageKey] = {
          ...(r.credentialSentStages[it.stageKey] || {}),
          sentAt: r.credentialSentStages[it.stageKey]?.sentAt || nowIso,
          emailSentAt: nowIso,
          recipient: targetEmail,
          batchSize: eligibleItems.length,
          batchCodes: codes
        };
      }
    }

    if (sendRes?.communication) {
      const batchStageMap = {};
      for (const it of eligibleItems) {
        const cUp = String(it.reservation.code || "").trim().toUpperCase();
        if (cUp) batchStageMap[cUp] = it.stageKey;
      }
      sendRes.communication.metadata = {
        ...(sendRes.communication.metadata || {}),
        trigger,
        stageKey: eligibleItems[0].stageKey,
        batchStageMap,
        batchReservationCodes: codes.map(c => c.toUpperCase()),
        batchB2bNumbers: b2bNums,
        batchSize: eligibleItems.length,
        isReminder: anyReminder,
        credentialUrl: rendered.batchCredentialUrl || batchCredentialUrl,
        agencyName: firstRes.agencyTradeName || firstRes.agencyName || linkedAgency?.tradeName || "",
        lastAutoRetryAt: nowIso
      };
    }

    if (typeof saveDatabase === "function") {
      saveDatabase(anyReminder ? "b2b_credential_batch_email_reminder_sent" : "b2b_credential_batch_email_sent");
    }

    return {
      ok: Boolean(sendRes?.ok),
      success: Boolean(sendRes?.ok),
      batchSize: eligibleItems.length,
      batchCodes: codes,
      isReminder: anyReminder,
      sentTo: targetEmail,
      recipient: targetEmail,
      cc: ccList,
      credentialUrl: rendered.batchCredentialUrl || batchCredentialUrl,
      sentAt: nowIso,
      communicationId: sendRes?.communication?.id || null,
      communication: sendRes?.communication || null
    };
  } catch (err) {
    for (const snap of previousSnapshots) {
      snap.reservation.b2bCredentialEmailSentAt = snap.previousSentAt;
    }
    throw err;
  } finally {
    for (const k of allLockKeys) inFlightB2bCredentialLocks.delete(k);
  }
}

export function getBrtDateParts(dateInput = new Date()) {
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23"
  }).formatToParts(d);
  const map = {};
  for (const p of parts) {
    map[p.type] = p.value;
  }
  const hour = Number(map.hour || 0);
  const minute = Number(map.minute || 0);
  return {
    dateIso: `${map.year}-${map.month}-${map.day}`,
    hour,
    minute,
    minutesOfDay: hour * 60 + minute
  };
}

/**
 * Avalia deterministicamente qual ação da régua reduzida de credenciamento do hóspede deve ocorrer agora (em BRT):
 *  - Trava soberana: se já houver Nome válido + Telefone/WhatsApp do hóspede titular (ou credentialStatus === "completed"), retorna "none".
 *  - Etapa 1 (`stageKey: "initial"`): Envio inicial imediato na criação/confirmação da reserva (E-mail + WhatsApp).
 *  - Etapa 2 (`stageKey: "reminder_d_minus_1"`): 1 único lembrete na véspera do check-in (`D-1`) a partir das 09:00 BRT,
 *    SOMENTE se a reserva foi criada antes de `D-1` (nunca cobra 2x no mesmo dia).
 *  - Etapa 3 (`stageKey: "reminder_checkin_morning"`): 1 único lembrete na manhã do check-in (`D0`) a partir das 09:00 BRT,
 *    SOMENTE se a reserva foi criada antes de `D0` (nunca cobra 2x no mesmo dia).
 *  - Contingência Interna: Alerta exclusivo para o WhatsApp do Gestor às 12:00 BRT no `D0` (ou +2h após a criação em reservas
 *    same-day criadas a partir das 10:00 BRT), sem disparar nova cobrança para a agência.
 */
export function evaluateCredentialScheduleDecision(reservation, nowInput = new Date(), db = null, options = {}) {
  if (!reservation) return { action: "none", reason: "no_reservation" };
  const resSt = String(reservation.status || "").toLowerCase().trim();
  if (
    resSt === "cancelada" ||
    resSt === "cancelled" ||
    resSt === "cancelado" ||
    resSt === "checkout" ||
    resSt === "concluida" ||
    resSt === "no_show" ||
    resSt === "pre_reserva" ||
    resSt === "pendente" ||
    resSt === "pending_payment" ||
    resSt === "expirada" ||
    resSt === "expired"
  ) {
    return { action: "none", reason: `status_${resSt}` };
  }
  if (reservation.skipAgencyCredentialAuto) {
    return { action: "none", reason: "manual_skip_flag" };
  }
  if (reservation.b2bCredentialCompletedAt || reservation.credentialStatus === "completed") {
    return { action: "none", reason: "already_completed" };
  }
  const hasExplicitGuestFields =
    reservation.guestName !== undefined ||
    reservation.guestPhone !== undefined ||
    reservation.guestPending !== undefined ||
    Array.isArray(reservation.guests);
  if (hasExplicitGuestFields && !isMissingGuestDataForCredential(reservation, db)) {
    return { action: "none", reason: "minimum_guest_data_present" };
  }

  const nowDate = nowInput instanceof Date ? nowInput : new Date(nowInput);
  const nowMs = nowDate.getTime();
  const nowBrt = getBrtDateParts(nowDate);
  const checkinIso = String(reservation.checkinDate || "").slice(0, 10);
  const checkoutIso = String(reservation.checkoutDate || "").slice(0, 10);

  if (checkoutIso && checkoutIso < nowBrt.dateIso) {
    return { action: "none", reason: "past_checkout" };
  }

  const sentStages = reservation.credentialSentStages && typeof reservation.credentialSentStages === "object"
    ? reservation.credentialSentStages
    : {};

  const initialIso =
    reservation.credentialFirstRequestSentAt ||
    sentStages.initial?.sentAt ||
    sentStages.initial?.emailSentAt ||
    sentStages.initial?.whatsappSentAt ||
    reservation.b2bCredentialEmailSentAt ||
    reservation.b2bCredentialWhatsappSentAt ||
    "";

  if (!initialIso) {
    const rawCreatedIso = reservation.credentialPendingSince || reservation.createdAt || "";
    const createdMs = rawCreatedIso ? new Date(rawCreatedIso).getTime() : 0;
    const shouldHoldForBatch =
      !options?.skipInitialBatchWindow &&
      !reservation._skipInitialBatchWindow &&
      createdMs > 0 &&
      !Number.isNaN(createdMs) &&
      isGroupableAgencyReservation(reservation, db);

    if (shouldHoldForBatch) {
      let earliestMs = createdMs;
      let latestMs = createdMs;
      if (Array.isArray(db?.reservations)) {
        const myGroupKey = buildAgencyCredentialGroupKey(db, reservation);
        if (myGroupKey.startsWith("AGENCY:")) {
          for (const sib of db.reservations) {
            if (!sib || sib === reservation) continue;
            const sibSt = String(sib.status || "").toLowerCase().trim();
            if (
              sibSt === "cancelada" ||
              sibSt === "cancelled" ||
              sibSt === "cancelado" ||
              sibSt === "checkout" ||
              sibSt === "concluida" ||
              sibSt === "no_show" ||
              sibSt === "pre_reserva" ||
              sibSt === "pendente" ||
              sibSt === "pending_payment" ||
              sibSt === "expirada" ||
              sibSt === "expired"
            ) {
              continue;
            }
            if (sib.b2bCredentialCompletedAt || sib.credentialStatus === "completed") continue;
            const sibInit =
              sib.credentialFirstRequestSentAt ||
              sib.credentialSentStages?.initial?.sentAt ||
              sib.credentialSentStages?.initial?.emailSentAt ||
              sib.credentialSentStages?.initial?.whatsappSentAt ||
              sib.b2bCredentialEmailSentAt ||
              sib.b2bCredentialWhatsappSentAt ||
              "";
            if (sibInit) continue;
            if (!isMissingGuestDataForCredential(sib, db)) continue;
            if (buildAgencyCredentialGroupKey(db, sib) !== myGroupKey) continue;
            const sibCreatedMs = new Date(sib.credentialPendingSince || sib.createdAt || 0).getTime();
            if (sibCreatedMs > 0 && !Number.isNaN(sibCreatedMs)) {
              if (sibCreatedMs < earliestMs) earliestMs = sibCreatedMs;
              if (sibCreatedMs > latestMs) latestMs = sibCreatedMs;
            }
          }
        }
      }

      const quietElapsed = nowMs - latestMs;
      const totalElapsed = nowMs - earliestMs;
      if (quietElapsed < INITIAL_BATCH_QUIET_WINDOW_MS && totalElapsed < INITIAL_BATCH_MAX_WAIT_MS) {
        return { action: "none", reason: "waiting_initial_batch_window" };
      }
    }

    return {
      action: "send_stage",
      stageKey: "initial",
      isReminder: false,
      reminderKind: "",
      reminderNumber: 0
    };
  }

  const initialDate = new Date(initialIso);
  const initialMs = initialDate.getTime();
  const initialBrt = getBrtDateParts(initialDate);
  const isSameDayBooking = Boolean(checkinIso && initialBrt.dateIso >= checkinIso);
  const dMinus1Iso = checkinIso
    ? new Date(new Date(`${checkinIso}T12:00:00Z`).getTime() - 86400000).toISOString().slice(0, 10)
    : "";

  const nonInitialStages = Object.entries(sentStages).filter(
    ([k, v]) => k !== "initial" && (v?.sentAt || v?.emailSentAt || v?.whatsappSentAt)
  );
  const totalRemindersSent = nonInitialStages.length;

  const hasAnyReminderOnBrtDate = (targetDateIso) =>
    nonInitialStages.some(([, v]) => {
      const ts = v?.sentAt || v?.emailSentAt || v?.whatsappSentAt;
      if (!ts) return false;
      return getBrtDateParts(new Date(ts)).dateIso === targetDateIso;
    });

  // 1. Antes da véspera do check-in (hoje < D-1): silêncio total após o envio inicial (sem loop diário de 24h)
  if (checkinIso && dMinus1Iso && nowBrt.dateIso < dMinus1Iso) {
    if (!reservation.b2bCredentialWhatsappSentAt && !reservation.credentialInitialWaEvaluatedAt) {
      return { action: "catchup_initial_whatsapp", stageKey: "initial" };
    }
    return { action: "none", reason: "waiting_d_minus_1" };
  }

  // 2. Véspera do check-in (D-1): 1 único lembrete às 09:00 BRT, somente se a reserva foi criada antes de D-1
  if (checkinIso && dMinus1Iso && nowBrt.dateIso === dMinus1Iso) {
    const createdBeforeDMinus1 = initialBrt.dateIso < dMinus1Iso;
    const hasDMinus1 = Boolean(
      sentStages.reminder_d_minus_1?.sentAt ||
      sentStages.reminder_d_minus_1?.emailSentAt ||
      sentStages.reminder_d_minus_1?.whatsappSentAt ||
      hasAnyReminderOnBrtDate(dMinus1Iso)
    );

    if (createdBeforeDMinus1 && nowBrt.minutesOfDay >= 9 * 60 && !hasDMinus1) {
      return {
        action: "send_stage",
        stageKey: "reminder_d_minus_1",
        isReminder: true,
        reminderKind: "d_minus_1",
        reminderNumber: totalRemindersSent + 1
      };
    }

    if (!reservation.b2bCredentialWhatsappSentAt && !reservation.credentialInitialWaEvaluatedAt) {
      return { action: "catchup_initial_whatsapp", stageKey: "initial" };
    }
    return {
      action: "none",
      reason: createdBeforeDMinus1 ? "waiting_d_minus_1_09h" : "created_on_d_minus_1_no_same_day_reminder"
    };
  }

  // 3. Dia do check-in (D0): 1 único lembrete às 09:00 BRT (apenas se criada antes de D0) + Alerta ao Gestor às 12:00 BRT
  if (checkinIso && nowBrt.dateIso === checkinIso) {
    if (!isSameDayBooking) {
      const hasMorning = Boolean(
        sentStages.reminder_checkin_morning?.sentAt ||
        sentStages.reminder_checkin_morning?.emailSentAt ||
        sentStages.reminder_checkin_morning?.whatsappSentAt ||
        hasAnyReminderOnBrtDate(checkinIso)
      );

      if (nowBrt.minutesOfDay >= 9 * 60 && !hasMorning) {
        return {
          action: "send_stage",
          stageKey: "reminder_checkin_morning",
          isReminder: true,
          reminderKind: "checkin_morning",
          reminderNumber: totalRemindersSent + 1
        };
      }

      if (nowBrt.minutesOfDay >= 12 * 60 && !reservation.credentialCheckinUrgentAlertSentAt) {
        return { action: "manager_overdue_alert", reason: "checkin_12h_overdue" };
      }

      if (!reservation.b2bCredentialWhatsappSentAt && !reservation.credentialInitialWaEvaluatedAt) {
        return { action: "catchup_initial_whatsapp", stageKey: "initial" };
      }
      return { action: "none", reason: "waiting_checkin_day_slot" };
    }

    // Reserva criada no próprio dia do check-in (Same-Day D0): não envia 2ª cobrança à agência no mesmo dia;
    // apenas alerta o Gestor às 12:00 BRT (se criada antes das 10h) ou 2h após a criação (se criada >= 10h)
    if (!reservation.credentialCheckinUrgentAlertSentAt) {
      if (initialBrt.minutesOfDay < 10 * 60) {
        if (nowBrt.minutesOfDay >= 12 * 60) {
          return { action: "manager_overdue_alert", reason: "sameday_12h_overdue" };
        }
      } else if (nowMs - initialMs >= 2 * 60 * 60 * 1000) {
        return { action: "manager_overdue_alert", reason: "sameday_2h_overdue" };
      }
    }

    if (!reservation.b2bCredentialWhatsappSentAt && !reservation.credentialInitialWaEvaluatedAt) {
      return { action: "catchup_initial_whatsapp", stageKey: "initial" };
    }
    return { action: "none", reason: "waiting_sameday_manager_window" };
  }

  // 4. Após o dia do check-in (estadia em andamento ainda sem credenciamento)
  if (!reservation.credentialCheckinUrgentAlertSentAt) {
    return { action: "manager_overdue_alert", reason: "post_checkin_overdue" };
  }

  return { action: "none", reason: "completed_all_stages" };
}

/**
 * Motor unificado de disparos e lembretes de credenciamento (/credenciamento/:code) para TODAS as reservas
 * confirmadas aguardando preenchimento do hóspede (Agências B2B, Empresas e Solicitantes Terceiros),
 * operando simultaneamente via E-mail e WhatsApp validado + contingência para o Gestor.
 */
export async function ensurePendingB2bAgencyCredentialDispatches(
  db,
  saveDatabase,
  {
    baseUrl = "https://corpflats.com.br",
    forceCheck = false,
    nowOverride = null,
    allowSimulatedSend = false,
    phoneExistsChecker = null,
    skipInitialBatchWindow = false
  } = {}
) {
  if (!db || !Array.isArray(db.reservations)) return { dispatched: 0, remindersDispatched: 0, managerAlerts: 0, batchesDispatched: 0 };
  if (!Array.isArray(db.reservationCommunications)) db.reservationCommunications = [];

  if (isRunningPendingB2bDispatches) {
    return { dispatched: 0, remindersDispatched: 0, managerAlerts: 0, batchesDispatched: 0, skipped: true };
  }
  if (!forceCheck && !nowOverride && Date.now() - lastPendingB2bDispatchCheckAt < 55000) {
    return { dispatched: 0, remindersDispatched: 0, managerAlerts: 0, batchesDispatched: 0, throttled: true };
  }

  const canSendEmailReal = Boolean(
    getZohoOAuthConfig(db).isConfigured || getSmtpConfig(db).isConfigured || allowSimulatedSend
  );
  const canSendWaReal = Boolean(
    (db?.zapiConfig?.enabled !== false && db?.zapiConfig?.instanceId && db?.zapiConfig?.token) ||
    process.env.ZAPI_INSTANCE_ID ||
    allowSimulatedSend
  );

  if (!canSendEmailReal && !canSendWaReal) {
    return { dispatched: 0, remindersDispatched: 0, managerAlerts: 0, batchesDispatched: 0 };
  }

  isRunningPendingB2bDispatches = true;
  if (!nowOverride) {
    lastPendingB2bDispatchCheckAt = Date.now();
  }
  let dispatched = 0;
  let remindersDispatched = 0;
  let managerAlerts = 0;
  let batchesDispatched = 0;
  let didMutateState = false;

  const evalDate = nowOverride ? (nowOverride instanceof Date ? nowOverride : new Date(nowOverride)) : new Date();
  const evalIso = evalDate.toISOString();
  const todayBrIso = getBrtDateParts(evalDate).dateIso;

  try {
    const removedDups = deduplicateB2bCredentialCommunications(db);
    if (removedDups > 0) didMutateState = true;

    const pendingStageGroups = new Map();
    const pendingCatchupWaGroups = new Map();

    for (const r of db.reservations) {
      if (!r) continue;
      const st = String(r.status || "").toLowerCase().trim();
      if (
        st === "cancelada" ||
        st === "cancelled" ||
        st === "cancelado" ||
        st === "checkout" ||
        st === "concluida" ||
        st === "no_show" ||
        st === "pre_reserva" ||
        st === "pendente" ||
        st === "pending_payment" ||
        st === "expirada" ||
        st === "expired"
      ) {
        continue;
      }

      if (r.checkoutDate && String(r.checkoutDate).slice(0, 10) < todayBrIso) continue;
      if (r.b2bCredentialCompletedAt || r.credentialStatus === "completed") continue;

      // Hidrata eventual telefone já existente no CRM de hóspedes (db.guests) e aplica trava retroativa imediata
      // sempre que a reserva já possuir pelo menos Nome válido + Telefone/WhatsApp do hóspede titular
      if (r.guestId && !r.guestPhone && Array.isArray(db.guests)) {
        const crmGuest = db.guests.find(g => g && String(g.id) === String(r.guestId));
        const crmPhone = String(crmGuest?.whatsapp || crmGuest?.phone || "").trim();
        if (crmPhone && !isPendingGuestName(crmGuest?.fullName || crmGuest?.name || "")) {
          r.guestPhone = crmPhone;
          didMutateState = true;
        }
      }

      if (!isMissingGuestDataForCredential(r, db)) {
        if (r.credentialStatus !== "completed" || !r.b2bCredentialCompletedAt || r.guestPending) {
          r.guestPending = false;
          r.credentialStatus = "completed";
          r.b2bCredentialCompletedAt = r.b2bCredentialCompletedAt || evalIso;
          cancelPendingCredentialReminders(db, r);
          didMutateState = true;
        }
        continue;
      }

      const isB2b =
        String(r.channel || "").toLowerCase().includes("b2b") ||
        Boolean(r.b2bReservationNumber) ||
        r.requesterType === "agency_b2b";
      const recips = getReservationRecipients(r, db);
      const isSeparateRequester = Boolean(
        isB2b ||
        (r.requesterType && r.requesterType !== "guest") ||
        recips.requester?.isDifferentFromGuest
      );
      if (!isSeparateRequester) continue;

      // Sincroniza eventual envio inicial legado registrado apenas em communications/Zoho Sent
      const hadSentAtBefore = Boolean(r.b2bCredentialEmailSentAt);
      if (!hadSentAtBefore && hasB2bCredentialEmailAlreadyBeenSent(db, r, "initial") && r.b2bCredentialEmailSentAt) {
        r.credentialFirstRequestSentAt = r.credentialFirstRequestSentAt || r.b2bCredentialEmailSentAt;
        didMutateState = true;
      }

      const decision = evaluateCredentialScheduleDecision(r, evalDate, db, { skipInitialBatchWindow });
      if (decision.action === "none") continue;

      if (decision.action === "catchup_initial_whatsapp") {
        if (canSendWaReal) {
          const gKey = buildAgencyCredentialGroupKey(db, r);
          if (!pendingCatchupWaGroups.has(gKey)) pendingCatchupWaGroups.set(gKey, []);
          pendingCatchupWaGroups.get(gKey).push({
            reservation: r,
            stageKey: "initial",
            isReminder: false,
            reminderKind: "",
            reminderNumber: 0
          });
        }
        continue;
      }

      if (decision.action === "manager_overdue_alert") {
        const alertRes = await sendCredentialContingencyManagerAlert(
          db,
          saveDatabase,
          r,
          "checkin_day_overdue",
          { baseUrl, reason: decision.reason }
        );
        if (alertRes?.sent) managerAlerts++;
        continue;
      }

      if (decision.action === "send_stage") {
        const gKey = buildAgencyCredentialGroupKey(db, r);
        if (!pendingStageGroups.has(gKey)) pendingStageGroups.set(gKey, []);
        pendingStageGroups.get(gKey).push({
          reservation: r,
          stageKey: decision.stageKey,
          isReminder: decision.isReminder,
          reminderKind: decision.reminderKind,
          reminderNumber: decision.reminderNumber
        });
      }
    }

    // Executa eventuais catch-ups iniciais de WhatsApp agrupados por agência/contato
    for (const [, waItems] of pendingCatchupWaGroups.entries()) {
      for (const it of waItems) {
        it.reservation.credentialInitialWaEvaluatedAt = evalIso;
      }
      didMutateState = true;
      const waCatchup =
        waItems.length >= 2
          ? await dispatchBatchRequesterGuestCredentialRequest(db, saveDatabase, waItems, {
              baseUrl,
              ...(phoneExistsChecker ? { phoneExistsChecker } : {})
            })
          : await dispatchRequesterGuestCredentialRequest(db, saveDatabase, waItems[0].reservation, {
              baseUrl,
              stageKey: "initial",
              isReminder: false,
              ...(phoneExistsChecker ? { phoneExistsChecker } : {})
            });
      if (waCatchup?.dispatched) {
        for (const it of waItems) {
          const r = it.reservation;
          if (!r.credentialSentStages || typeof r.credentialSentStages !== "object") r.credentialSentStages = {};
          r.credentialSentStages.initial = {
            ...(r.credentialSentStages.initial || {}),
            sentAt: r.credentialSentStages.initial?.sentAt || r.b2bCredentialEmailSentAt || evalIso,
            whatsappSentAt: evalIso,
            whatsappRecipient: waCatchup.requesterPhone || ""
          };
        }
        dispatched++;
        if (waItems.length >= 2) batchesDispatched++;
      }
    }

    // Executa os estágios vencidos ("initial", "reminder_d_minus_1", "reminder_checkin_morning")
    // consolidando em 1 único E-mail + 1 único WhatsApp sempre que houver 2+ reservas da mesma agência + mesmo contato
    for (const [, groupItems] of pendingStageGroups.entries()) {
      if (!groupItems || groupItems.length === 0) continue;

      if (groupItems.length >= 2) {
        const firstRes = groupItems[0].reservation;
        const { targetEmail } = resolveRequesterTargetEmail(db, firstRes);
        const hasEmailTarget = Boolean(targetEmail && targetEmail.includes("@"));
        const anyReminder = groupItems.some(it => it.isReminder);

        let emailSucceeded = false;
        let waSucceeded = false;

        if (hasEmailTarget && canSendEmailReal) {
          try {
            const batchEmailRes = await dispatchB2bAgencyBatchCredentialEmail(db, saveDatabase, groupItems, {
              baseUrl,
              trigger: anyReminder ? "b2b_credential_batch_reminder" : "b2b_auto_credential_batch_request",
              force: false,
              nowIsoOverride: evalIso
            });
            if (batchEmailRes?.ok && !batchEmailRes?.skipped) {
              emailSucceeded = true;
            }
          } catch (err) {
            console.warn(`[Credential Batch Sync] Falha de e-mail em lote (${groupItems.length} reservas):`, err.message);
          }
        }

        let waRes = null;
        if (canSendWaReal) {
          try {
            waRes = await dispatchBatchRequesterGuestCredentialRequest(db, saveDatabase, groupItems, {
              baseUrl,
              ...(phoneExistsChecker ? { phoneExistsChecker } : {})
            });
            if (waRes?.dispatched) {
              waSucceeded = true;
              for (const it of groupItems) {
                const r = it.reservation;
                r.credentialInitialWaEvaluatedAt = r.credentialInitialWaEvaluatedAt || evalIso;
                if (!r.credentialSentStages || typeof r.credentialSentStages !== "object") {
                  r.credentialSentStages = {};
                }
                r.credentialSentStages[it.stageKey] = {
                  ...(r.credentialSentStages[it.stageKey] || {}),
                  sentAt: r.credentialSentStages[it.stageKey]?.sentAt || evalIso,
                  whatsappSentAt: evalIso,
                  whatsappRecipient: waRes.requesterPhone || "",
                  batchSize: groupItems.length
                };
                r.credentialFirstRequestSentAt = r.credentialFirstRequestSentAt || evalIso;
                r.credentialLastRequestSentAt = evalIso;
              }
              didMutateState = true;
            } else if (waRes?.reason === "no_valid_requester_whatsapp") {
              for (const it of groupItems) {
                it.reservation.credentialInitialWaEvaluatedAt = it.reservation.credentialInitialWaEvaluatedAt || evalIso;
              }
            }
          } catch (err) {
            console.warn(`[Credential Batch Sync] Falha de WhatsApp em lote (${groupItems.length} reservas):`, err.message);
          }
        }

        if (emailSucceeded || waSucceeded) {
          batchesDispatched++;
          if (anyReminder) remindersDispatched++;
          else dispatched++;
        } else if (!hasEmailTarget && (!waRes || !waRes.dispatched)) {
          const waCheck = waRes || (await resolveValidRequesterWhatsApp(db, firstRes, phoneExistsChecker ? { phoneExistsChecker } : {}));
          if (!waCheck?.valid) {
            for (const it of groupItems) {
              const alertRes = await sendCredentialContingencyManagerAlert(
                db,
                saveDatabase,
                it.reservation,
                "missing_contact",
                { baseUrl }
              );
              if (alertRes?.sent) managerAlerts++;
            }
          }
        }
        continue;
      }

      // Fluxo individual padrão (apenas 1 reserva neste grupo)
      const { reservation: r, stageKey, isReminder, reminderKind, reminderNumber } = groupItems[0];
      const { targetEmail } = resolveRequesterTargetEmail(db, r);
      const hasEmailTarget = Boolean(targetEmail && targetEmail.includes("@"));

      const resCode = String(r.code || "").trim().toUpperCase();
      const resId = String(r.id || "").trim();
      const b2bNum = String(r.b2bReservationNumber || r.externalReservationNumber || "").trim();
      const existingFailedComm = db.reservationCommunications.find(
        c =>
          c &&
          c.status === "failed" &&
          isB2bCredentialCommMatch(c, resCode, resId, b2bNum) &&
          getCommCredentialStageKey(c, resCode) === stageKey
      );
      const emailRetryThrottled = Boolean(
        existingFailedComm &&
        evalDate.getTime() -
          new Date(
            existingFailedComm.metadata?.lastAutoRetryAt ||
              existingFailedComm.created_at ||
              existingFailedComm.createdAt ||
              0
          ).getTime() <
          900000
      );

      let emailSucceeded = false;
      let waSucceeded = false;

      if (hasEmailTarget && canSendEmailReal && !emailRetryThrottled) {
        try {
          const emailRes = await dispatchB2bAgencyCredentialEmail(db, saveDatabase, r, {
            baseUrl,
            trigger: isReminder ? `b2b_credential_${stageKey}` : "b2b_auto_credential_request",
            force: false,
            isReminder,
            reminderKind,
            reminderNumber,
            stageKey,
            nowIsoOverride: evalIso
          });
          if (emailRes?.ok && !emailRes?.skipped) {
            emailSucceeded = true;
          }
        } catch (err) {
          console.warn(`[Credential Sync] Falha de e-mail (${stageKey}) na reserva ${r.code}:`, err.message);
        }
      }

      let waRes = null;
      if (canSendWaReal) {
        try {
          waRes = await dispatchRequesterGuestCredentialRequest(db, saveDatabase, r, {
            baseUrl,
            isReminder,
            reminderKind,
            reminderNumber,
            stageKey,
            ...(phoneExistsChecker ? { phoneExistsChecker } : {})
          });
          if (waRes?.dispatched) {
            waSucceeded = true;
            r.credentialInitialWaEvaluatedAt = r.credentialInitialWaEvaluatedAt || evalIso;
            if (!r.credentialSentStages || typeof r.credentialSentStages !== "object") {
              r.credentialSentStages = {};
            }
            r.credentialSentStages[stageKey] = {
              ...(r.credentialSentStages[stageKey] || {}),
              sentAt: r.credentialSentStages[stageKey]?.sentAt || evalIso,
              whatsappSentAt: evalIso,
              whatsappRecipient: waRes.requesterPhone || ""
            };
            r.credentialFirstRequestSentAt = r.credentialFirstRequestSentAt || evalIso;
            r.credentialLastRequestSentAt = evalIso;
            didMutateState = true;
          } else if (waRes?.reason === "no_valid_requester_whatsapp") {
            r.credentialInitialWaEvaluatedAt = r.credentialInitialWaEvaluatedAt || evalIso;
          }
        } catch (err) {
          console.warn(`[Credential Sync] Falha de WhatsApp (${stageKey}) na reserva ${r.code}:`, err.message);
        }
      }

      if (emailSucceeded || waSucceeded) {
        if (isReminder) remindersDispatched++;
        else dispatched++;
      } else if (!hasEmailTarget && (!waRes || !waRes.dispatched)) {
        const waCheck = waRes || (await resolveValidRequesterWhatsApp(db, r, phoneExistsChecker ? { phoneExistsChecker } : {}));
        if (!waCheck?.valid) {
          const alertRes = await sendCredentialContingencyManagerAlert(
            db,
            saveDatabase,
            r,
            "missing_contact",
            { baseUrl }
          );
          if (alertRes?.sent) managerAlerts++;
        }
      }
    }

    if (didMutateState && typeof saveDatabase === "function") {
      saveDatabase("b2b_credential_schedule_sync");
    }
  } finally {
    isRunningPendingB2bDispatches = false;
  }

  return { dispatched, remindersDispatched, managerAlerts, batchesDispatched };
}

/**
 * Auto-Reparo Pós-Hidratação para Reservas B2B Incompletas:
 * Localiza reservas B2B ativas que chegaram sem nome/e-mail/telefone da agência ou agente,
 * reprocessando mensagens em cache do Zoho (buscando corpo/PDF se ausentes), URL do voucher e CRM `db.agencies`.
 */
export async function repairIncompleteB2bReservations(db, saveDatabase) {
  if (!db || !Array.isArray(db.reservations)) return { repairedCount: 0, repairedCodes: [] };
  const repairedCodes = [];
  let metadataMutated = false;
  const oauthConfigured = Boolean(getZohoOAuthConfig(db).isConfigured);
  let resolvedInboxFolderId = "";
  const cutoffIso = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

  const extractAttListLocal = resObj => {
    if (!resObj?.ok || !resObj.data) return [];
    if (Array.isArray(resObj.data)) return resObj.data;
    if (Array.isArray(resObj.data.attachments)) return resObj.data.attachments;
    return [];
  };

  for (const r of db.reservations) {
    if (!r) continue;
    const st = String(r.status || "").toLowerCase().trim();
    if (st === "cancelada" || st === "cancelled") continue;

    const isB2b =
      String(r.channel || "").toLowerCase().includes("b2b") ||
      Boolean(r.b2bReservationNumber) ||
      r.requesterType === "agency_b2b";
    if (!isB2b) continue;

    const missingCoreAgencyData =
      !r.agencyName ||
      !r.agencyAgentName ||
      (!r.agencyAgentEmail && !r.agencyAgentPhone) ||
      (!r.agencyAgentEmail && isMissingGuestDataForCredential(r, db));
    if (!missingCoreAgencyData) continue;

    if (r.checkoutDate && String(r.checkoutDate).slice(0, 10) < cutoffIso) continue;
    const B2B_REPAIR_PARSER_VERSION = 2;
    const needsOneTimeParserUpgradeRetry =
      Number(r.b2bRepairParserVersion || 0) < B2B_REPAIR_PARSER_VERSION &&
      (!r.checkoutDate || String(r.checkoutDate).slice(0, 10) >= new Date().toISOString().slice(0, 10));
    if (!needsOneTimeParserUpgradeRetry) {
      if (Number(r.b2bRepairAttempts || 0) >= 2) continue;
      if (r.b2bRepairLastAttemptAt && (Date.now() - new Date(r.b2bRepairLastAttemptAt).getTime()) < 30 * 60 * 1000) continue;
    }

    r.b2bRepairParserVersion = B2B_REPAIR_PARSER_VERSION;
    r.b2bRepairAttempts = needsOneTimeParserUpgradeRetry ? 1 : Number(r.b2bRepairAttempts || 0) + 1;
    r.b2bRepairLastAttemptAt = new Date().toISOString();
    metadataMutated = true;
    const repairResKey = `repair_res_${r.id}`;
    const skipAiOnRepair = Boolean(
      r.b2bRepairAiAttempted || hasProcessedZohoB2bAiKey(db, [repairResKey])
    );

    const beforeSig = JSON.stringify([
      r.agencyId || "",
      r.agencyName || "",
      r.agencyCnpj || "",
      r.agencyAgentName || "",
      r.agencyAgentEmail || "",
      r.agencyAgentPhone || ""
    ]);

    const resNum = String(r.b2bReservationNumber || r.externalReservationNumber || "").trim();

    // 1. Procura mensagem original correspondente em db.zohoMessagesCache (máx 1 mensagem mais relevante)
    if (resNum && Array.isArray(db.zohoMessagesCache)) {
      const candidateMsgs = db.zohoMessagesCache.filter(m => {
        if (!m || m.direction === "outbound" || m.folder === "sent" || m.b2bCancelled || m.b2bCancelApprovalPending) return false;
        const hay = `${m.subject || ""} ${m.snippet || ""} ${m.bodyHtml || ""}`;
        if (!hay.includes(resNum)) return false;
        return !/cancelamento|cancelada|cancelled/i.test(String(m.subject || ""));
      }).slice(0, 1);

      for (const msg of candidateMsgs) {
        let htmlText = msg.bodyHtml || "";
        let pdfText = "";
        const pdfBuffers = [];

        if (oauthConfigured && msg.zohoMessageId) {
          if (!resolvedInboxFolderId) {
            try {
              const fMap = await resolveZohoFolders(db);
              resolvedInboxFolderId = fMap.inbox || fMap.inboxFolderIds?.[0] || "";
            } catch {}
          }
          const folderId = msg.zohoFolderId || resolvedInboxFolderId;
          if (!htmlText && folderId) {
            try {
              const cRes = await callZohoMailApi(
                db,
                `/accounts/{accountId}/folders/${folderId}/messages/${msg.zohoMessageId}/content`
              );
              if (cRes.ok && cRes.data?.content) {
                htmlText = cRes.data.content;
                msg.bodyHtml = htmlText;
              }
            } catch {}
          }
          if (msg.hasAttachments && folderId) {
            try {
              const attRes = await callZohoMailApi(
                db,
                `/accounts/{accountId}/folders/${folderId}/messages/${msg.zohoMessageId}/attachmentinfo`
              );
              const atts = extractAttListLocal(attRes);
              for (const att of atts) {
                const attId = att?.attachmentId || att?.id;
                const fname = String(att?.attachmentName || att?.filename || "");
                const mime = String(att?.contentType || "").toLowerCase();
                const isLikelyPdfAtt =
                  fname.toLowerCase().endsWith(".pdf") ||
                  mime.includes("pdf") ||
                  (mime === "application/octet-stream" && /(?:voucher|reserva|confirm|b2b|\d{7,10})/i.test(fname));
                if (attId && isLikelyPdfAtt) {
                  try {
                    const fileRes = await callZohoMailApi(
                      db,
                      `/accounts/{accountId}/folders/${folderId}/messages/${msg.zohoMessageId}/attachments/${attId}`,
                      { responseType: "buffer" }
                    );
                    if (fileRes.ok && Buffer.isBuffer(fileRes.data) && fileRes.data.length > 0) {
                      const isPdfMagic = fileRes.data.subarray(0, 8).toString("latin1").includes("%PDF-");
                      if (isPdfMagic || fname.toLowerCase().endsWith(".pdf") || mime.includes("pdf")) {
                        pdfBuffers.push(fileRes.data);
                        const extracted = extractTextFromPdfBuffer(fileRes.data);
                        if (extracted) pdfText += `\n${extracted}`;
                      }
                    }
                  } catch {}
                }
              }
            } catch {}
          }
        }

        try {
          const skipAiForRepairMsg = Boolean(
            skipAiOnRepair ||
            msg.b2bAiAttempted ||
            hasProcessedZohoB2bAiKey(db, [msg.id, repairResKey])
          );
          r.b2bRepairAiAttempted = true;
          msg.b2bAiAttempted = true;
          markProcessedZohoB2bAiKey(db, [msg.id, repairResKey]);
          const parsed = await fetchAndParseB2bVoucher({
            rawText: [msg.snippet || "", pdfText].filter(Boolean).join("\n"),
            emailBodyText: msg.snippet || "",
            pdfText,
            htmlText,
            subject: msg.subject || "",
            fromEmail: msg.fromEmail || msg.fromAddress || "",
            cc: msg.cc || msg.ccAddress || "",
            replyTo: msg.replyTo || msg.replyToAddress || "",
            voucherUrl: r.voucherUrl || r.b2bVoucherUrl || "",
            pdfBuffers,
            skipAi: skipAiForRepairMsg,
            db
          });
          if (parsed.b2bReservationNumber || resNum) {
            if (!parsed.b2bReservationNumber) parsed.b2bReservationNumber = resNum;
            if (!parsed.guestName) parsed.guestName = r.guestName;
            if (!parsed.checkinDate) parsed.checkinDate = r.checkinDate;
            ingestB2bVoucherIntoDb(db, parsed, {
              saveDatabase: null,
              autoSendCredentialEmail: false
            });
          }
        } catch {}
      }
    }

    // 2. Se ainda faltar contato e houver URL do voucher salva na reserva, tenta enriquecer pelo link web
    const stillMissingContact = !r.agencyName || !r.agencyAgentName || (!r.agencyAgentEmail && !r.agencyAgentPhone);
    const savedVoucherUrl = r.voucherUrl || r.b2bVoucherUrl || "";
    if (stillMissingContact && savedVoucherUrl && process.env.NODE_ENV !== "test") {
      try {
        const skipAiForUrl = Boolean(
          skipAiOnRepair ||
          r.b2bRepairAiAttempted ||
          hasProcessedZohoB2bAiKey(db, [repairResKey])
        );
        r.b2bRepairAiAttempted = true;
        markProcessedZohoB2bAiKey(db, [repairResKey]);
        const parsedFromUrl = await fetchAndParseB2bVoucher({
          rawText: "",
          voucherUrl: savedVoucherUrl,
          forceFetch: true,
          skipAi: skipAiForUrl,
          db
        });
        if (parsedFromUrl.agencyName && !r.agencyName) {
          r.agencyName = parsedFromUrl.agencyName;
          r.agencyTradeName = parsedFromUrl.agencyName;
        }
        if (parsedFromUrl.agencyCnpj && !r.agencyCnpj) r.agencyCnpj = parsedFromUrl.agencyCnpj;
        if (parsedFromUrl.agencyAgentName && !r.agencyAgentName) r.agencyAgentName = parsedFromUrl.agencyAgentName;
        if (parsedFromUrl.agencyAgentEmail && !r.agencyAgentEmail) r.agencyAgentEmail = parsedFromUrl.agencyAgentEmail;
        if (parsedFromUrl.agencyAgentPhone && !r.agencyAgentPhone) r.agencyAgentPhone = parsedFromUrl.agencyAgentPhone;
      } catch {}
    }

    // 3. Reconciliação final com CRM `db.agencies` (por ID, CNPJ, Nome ou E-mail de Agente)
    if (Array.isArray(db.agencies) && db.agencies.length > 0) {
      const rCnpjDigits = String(r.agencyCnpj || "").replace(/\D/g, "");
      const rAgNameLower = String(r.agencyName || r.agencyTradeName || "").trim().toLowerCase();
      const rAgEmailLower = String(r.agencyAgentEmail || "").trim().toLowerCase();

      const matchedAgency = db.agencies.find(a => {
        if (!a) return false;
        if (r.agencyId && String(a.id) === String(r.agencyId)) return true;
        if (rCnpjDigits && String(a.cnpj || "").replace(/\D/g, "") === rCnpjDigits) return true;
        if (
          rAgNameLower &&
          (String(a.tradeName || "").trim().toLowerCase() === rAgNameLower ||
            String(a.corporateName || "").trim().toLowerCase() === rAgNameLower)
        ) {
          return true;
        }
        if (
          rAgEmailLower &&
          (String(a.email || "").trim().toLowerCase() === rAgEmailLower ||
            String(a.financialEmail || "").trim().toLowerCase() === rAgEmailLower ||
            (Array.isArray(a.agents) && a.agents.some(ag => String(ag?.email || "").trim().toLowerCase() === rAgEmailLower)))
        ) {
          return true;
        }
        return false;
      });

      if (matchedAgency) {
        if (!r.agencyId) r.agencyId = matchedAgency.id;
        if (!r.agencyName) r.agencyName = matchedAgency.tradeName || matchedAgency.corporateName || "";
        if (!r.agencyTradeName) r.agencyTradeName = matchedAgency.tradeName || r.agencyName || "";
        if (!r.agencyCorporateName) r.agencyCorporateName = matchedAgency.corporateName || r.agencyName || "";
        if (!r.agencyCnpj && matchedAgency.cnpj) r.agencyCnpj = matchedAgency.cnpj;
        const currentEmailLower = String(r.agencyAgentEmail || "").trim().toLowerCase();
        const emailMatchedAg =
          currentEmailLower && Array.isArray(matchedAgency.agents)
            ? matchedAgency.agents.find(
                ag => ag && typeof ag === "object" && String(ag.email || "").trim().toLowerCase() === currentEmailLower
              )
            : null;
        const firstAg =
          emailMatchedAg ||
          (Array.isArray(matchedAgency.agents)
            ? matchedAgency.agents.find(ag => ag && typeof ag === "object" && (ag.name || ag.email || ag.phone || ag.whatsapp))
            : null);
        if (!r.agencyAgentName && firstAg?.name) r.agencyAgentName = firstAg.name;
        if (!r.agencyAgentEmail) {
          const candAgEmail = firstAg?.email || matchedAgency.email || "";
          if (candAgEmail && !isPureBillingMailbox(candAgEmail)) {
            r.agencyAgentEmail = candAgEmail;
          }
        }
        if (!r.agencyAgentPhone) {
          r.agencyAgentPhone = firstAg?.whatsapp || firstAg?.phone || matchedAgency.whatsapp || matchedAgency.phone || "";
        }
      }
    }

    const afterSig = JSON.stringify([
      r.agencyId || "",
      r.agencyName || "",
      r.agencyCnpj || "",
      r.agencyAgentName || "",
      r.agencyAgentEmail || "",
      r.agencyAgentPhone || ""
    ]);

    if (afterSig !== beforeSig) {
      r.updatedAt = new Date().toISOString();
      repairedCodes.push(r.code || String(r.id));
    }
  }

  if ((repairedCodes.length > 0 || metadataMutated) && typeof saveDatabase === "function") {
    saveDatabase("b2b_incomplete_reservations_repaired");
  }

  return { repairedCount: repairedCodes.length, repairedCodes };
}

/**
 * Processa notificação em tempo real (Webhook / Push) de novo e-mail recebido no Zoho Mail.
 * Sincroniza imediatamente a Caixa de Entrada, processa eventuais vouchers B2B e dispara credenciamento.
 */
export async function handleZohoIncomingWebhook(db, saveDatabase, payload = {}) {
  ensureWebmailCollections(db);
  const nowIso = new Date().toISOString();
  zohoTokenCache.lastWebhookAt = nowIso;
  if (db?.settings?.zohoOAuth) {
    db.settings.zohoOAuth.lastWebhookAt = nowIso;
  }

  let directIngest = null;
  const rawSubj = String(payload?.subject || payload?.Subject || payload?.data?.subject || "").trim();
  const rawFrom = String(payload?.fromAddress || payload?.sender || payload?.From || payload?.data?.fromAddress || "").trim();
  const rawCc = String(payload?.ccAddress || payload?.cc || payload?.Cc || payload?.data?.ccAddress || "").trim();
  const rawReplyTo = String(payload?.replyTo || payload?.replyToAddress || payload?.ReplyTo || payload?.data?.replyTo || "").trim();
  let rawHtml = String(payload?.content || payload?.html || payload?.bodyHtml || payload?.data?.content || "").trim();
  const rawText = String(payload?.summary || payload?.text || payload?.bodyText || payload?.data?.summary || "").trim();
  const rawWebhookMsgId = String(payload?.messageId || payload?.id || payload?.data?.messageId || "").trim();
  const rawWebhookFolderId = String(payload?.folderId || payload?.data?.folderId || "").trim();

  let attachmentPdfText = "";
  const attachmentPdfBuffers = [];
  const attachments = Array.isArray(payload?.attachments)
    ? payload.attachments
    : Array.isArray(payload?.data?.attachments)
      ? payload.data.attachments
      : [];
  for (const att of attachments) {
    const fname = String(att?.filename || att?.name || att?.attachmentName || "");
    const mime = String(att?.contentType || att?.mimeType || "");
    if (fname.toLowerCase().endsWith(".pdf") || mime.toLowerCase() === "application/pdf") {
      let pdfBuf = null;
      if (Buffer.isBuffer(att.content)) pdfBuf = att.content;
      else if (Buffer.isBuffer(att.data)) pdfBuf = att.data;
      else if (Buffer.isBuffer(att.buffer)) pdfBuf = att.buffer;
      else if (typeof att.content === "string") {
        pdfBuf = Buffer.from(att.content, att.isBase64 || att.encoding === "base64" ? "base64" : "binary");
      } else if (typeof att.data === "string") {
        pdfBuf = Buffer.from(att.data, "base64");
      }
      if (pdfBuf) {
        attachmentPdfBuffers.push(pdfBuf);
        const extracted = extractTextFromPdfBuffer(pdfBuf);
        if (extracted) attachmentPdfText += `\n${extracted}`;
      }
    }
  }

  // Quando o Webhook do Zoho envia apenas metadados/resumo (sem HTML completo ou sem bytes do PDF anexo),
  // busca o conteúdo integral e os PDFs via API antes da ingestão direta B2B (com fallback para outras pastas Inbox)
  const webhookHasAttachmentsHint = Boolean(
    payload?.hasAttachment === "1" ||
    payload?.hasAttachment === 1 ||
    payload?.hasAttachment === true ||
    String(payload?.hasAttachment || "").toLowerCase() === "true" ||
    payload?.data?.hasAttachment === "1" ||
    payload?.data?.hasAttachment === 1 ||
    payload?.data?.hasAttachment === true ||
    String(payload?.data?.hasAttachment || "").toLowerCase() === "true" ||
    attachments.length > 0
  );
  let webhookPdfFetchFailed = false;
  const oauthConfiguredForWebhook = Boolean(getZohoOAuthConfig(db).isConfigured);

  if (rawWebhookMsgId && oauthConfiguredForWebhook && (!rawHtml || attachmentPdfBuffers.length === 0)) {
    try {
      const candidateFolderIds = [];
      if (rawWebhookFolderId) candidateFolderIds.push(rawWebhookFolderId);
      const fMap = await resolveZohoFolders(db);
      if (fMap?.inbox && !candidateFolderIds.includes(String(fMap.inbox))) {
        candidateFolderIds.push(String(fMap.inbox));
      }
      if (Array.isArray(fMap?.inboxFolderIds)) {
        for (const fid of fMap.inboxFolderIds.slice(0, 3)) {
          const sFid = String(fid || "");
          if (sFid && !candidateFolderIds.includes(sFid)) candidateFolderIds.push(sFid);
        }
      }

      let resolvedFolderId = candidateFolderIds[0] || "";
      if (!rawHtml) {
        for (const fId of candidateFolderIds) {
          const contentRes = await callZohoMailApi(
            db,
            `/accounts/{accountId}/folders/${fId}/messages/${rawWebhookMsgId}/content`
          );
          if (contentRes.ok && contentRes.data?.content) {
            rawHtml = contentRes.data.content;
            resolvedFolderId = fId;
            break;
          }
        }
      }

      if (attachmentPdfBuffers.length === 0 && candidateFolderIds.length > 0) {
        const foldersToTryAtt = resolvedFolderId
          ? [resolvedFolderId, ...candidateFolderIds.filter(f => f !== resolvedFolderId)]
          : candidateFolderIds;
        let attInfoSucceeded = false;
        for (const fId of foldersToTryAtt) {
          const attInfoRes = await callZohoMailApi(
            db,
            `/accounts/{accountId}/folders/${fId}/messages/${rawWebhookMsgId}/attachmentinfo`
          );
          if (!attInfoRes.ok) continue;
          attInfoSucceeded = true;
          const attList = Array.isArray(attInfoRes?.data?.attachments)
            ? attInfoRes.data.attachments
            : Array.isArray(attInfoRes?.data)
              ? attInfoRes.data
              : Array.isArray(attInfoRes?.raw?.data?.attachments)
                ? attInfoRes.raw.data.attachments
                : Array.isArray(attInfoRes?.raw?.data)
                  ? attInfoRes.raw.data
                  : [];
          for (const att of attList) {
            const attId = att?.attachmentId || att?.id;
            const fname = String(att?.attachmentName || att?.filename || "");
            const mime = String(att?.contentType || "").toLowerCase();
            const isLikelyPdfAtt =
              fname.toLowerCase().endsWith(".pdf") ||
              mime.includes("pdf") ||
              (mime === "application/octet-stream" && /(?:voucher|reserva|confirm|b2b|\d{7,10})/i.test(fname));
            if (attId && isLikelyPdfAtt) {
              const fileRes = await callZohoMailApi(
                db,
                `/accounts/{accountId}/folders/${fId}/messages/${rawWebhookMsgId}/attachments/${attId}`,
                { responseType: "buffer" }
              );
              if (fileRes.ok && Buffer.isBuffer(fileRes.data) && fileRes.data.length > 0) {
                const isPdfMagic = fileRes.data.subarray(0, 8).toString("latin1").includes("%PDF-");
                if (isPdfMagic || fname.toLowerCase().endsWith(".pdf") || mime.includes("pdf")) {
                  attachmentPdfBuffers.push(fileRes.data);
                  const extracted = extractTextFromPdfBuffer(fileRes.data);
                  if (extracted) attachmentPdfText += `\n${extracted}`;
                }
              } else {
                webhookPdfFetchFailed = true;
              }
            }
          }
          break;
        }
        if (!attInfoSucceeded && webhookHasAttachmentsHint) {
          webhookPdfFetchFailed = true;
        }
      }
    } catch {
      if (webhookHasAttachmentsHint) webhookPdfFetchFailed = true;
    }
  }

  // Se o webhook sinalizou anexo mas o PDF ainda não foi baixado com sucesso (ex: atraso de indexação do Zoho ou pasta diferente),
  // delega a leitura completa ao syncZohoMessagesToCache imediatamente abaixo para não disparar falso alerta nem travar o ledger!
  const deferDirectB2bToSync = Boolean(
    rawWebhookMsgId &&
    oauthConfiguredForWebhook &&
    attachmentPdfBuffers.length === 0 &&
    (webhookPdfFetchFailed || webhookHasAttachmentsHint)
  );

  const combinedRawText = [rawText, attachmentPdfText].filter(Boolean).join("\n");

  const webhookZId = rawWebhookMsgId ? `zoho_${rawWebhookMsgId}` : "";
  const webhookCancelSig = buildZohoB2bCancelSignature(rawSubj, rawFrom);
  const webhookCancelKeys = [webhookZId, webhookCancelSig].filter(Boolean);

  const emailData = {
    ...(webhookZId ? { id: webhookZId, zohoMessageId: rawWebhookMsgId } : {}),
    subject: rawSubj,
    from: rawFrom,
    cc: rawCc,
    replyTo: rawReplyTo,
    html: rawHtml,
    text: combinedRawText,
    summary: rawText,
    attachments
  };

  let directCancelResult = null;
  const intent = detectB2bEmailIntent(emailData);

  if (intent.isCancellation || intent.requiresApproval) {
    if (!hasProcessedZohoB2bCancelKey(db, webhookCancelKeys)) {
      markProcessedZohoB2bCancelKey(db, webhookCancelKeys);
      if (webhookZId) {
        markProcessedZohoB2bParsedKey(db, [webhookZId]);
        markProcessedZohoB2bAiKey(db, [webhookZId]);
      }
      try {
        directCancelResult = await executeAutonomousB2bCancellation(db, emailData, {
          saveDatabase
        });
      } catch (cancelErr) {
        console.warn("[Zoho Webhook Direct B2B Cancel] Erro ao processar cancelamento:", cancelErr?.message || cancelErr);
      }
    }
  } else {
    const isB2bCandidate =
      !isNonB2bSystemSender(rawFrom) &&
      ((rawSubj &&
        (rawFrom.toLowerCase().includes("b2breservas") ||
          /(?:Confirma[cç][aã]o\s+d[ae]\s+Reserva|Reserva\s+Confirmada|\bVoucher\b)[\s\S]*?\b\d{6,12}\b/i.test(rawSubj))) ||
        /Confirma[cç][aã]o\s+d[ae]\s+Reserva|\bVOUCHER\b|b2breservas\.com\.br/i.test(`${combinedRawText}\n${rawHtml}`));

    const webhookAlreadyParsed = webhookZId ? hasProcessedZohoB2bParsedKey(db, [webhookZId]) : false;
    const webhookAlreadyAi = webhookZId ? hasProcessedZohoB2bAiKey(db, [webhookZId]) : false;

    if (isB2bCandidate && !webhookAlreadyParsed && !deferDirectB2bToSync) {
      if (webhookZId) {
        markProcessedZohoB2bAiKey(db, [webhookZId]);
      }
      try {
        const parsedB2b = await fetchAndParseB2bVoucher({
          rawText: combinedRawText,
          emailBodyText: rawText,
          pdfText: attachmentPdfText,
          htmlText: rawHtml,
          subject: rawSubj,
          fromEmail: rawFrom,
          cc: rawCc,
          replyTo: rawReplyTo,
          pdfBuffers: attachmentPdfBuffers,
          skipAi: webhookAlreadyAi,
          db
        });
        if (webhookZId) {
          markProcessedZohoB2bParsedKey(db, [webhookZId]);
        }
        if (parsedB2b.b2bReservationNumber && parsedB2b.guestName && parsedB2b.checkinDate) {
          directIngest = ingestB2bVoucherIntoDb(db, parsedB2b, {
            saveDatabase,
            autoSendCredentialEmail: false
          });
          if (directIngest?.ok) {
            await enrichB2bIngestedEntitiesCnpj(db, { ...directIngest, saveDatabase });
          }
        }
      } catch (err) {
        console.warn("[Zoho Webhook Direct B2B] Aviso:", err?.message || err);
      }
    }
  }

  const recWebhookBounce = await processInboundBounceOrDelayForReceptionEmail(db, saveDatabase, {
    id: payload?.messageId ? `zoho_${payload.messageId}` : "",
    fromEmail: rawFrom,
    from: rawFrom,
    subject: rawSubj,
    bodyHtml: rawHtml,
    bodyText: combinedRawText,
    snippet: rawText,
    direction: "inbound",
    created_at: nowIso
  });

  if (!recWebhookBounce?.isBounce) {
    evaluateReceptionEmailFallbackAutoRecovery(db, saveDatabase, {
      inboundFromEmail: rawFrom,
      inboundCreatedAt: nowIso
    });
  }

  await processInboundBounceForGuestEmail(db, saveDatabase, {
    fromEmail: rawFrom,
    from: rawFrom,
    subject: rawSubj,
    bodyHtml: rawHtml,
    bodyText: combinedRawText,
    snippet: rawText,
    direction: "inbound",
    created_at: nowIso
  });

  const syncRes = await syncZohoMessagesToCache(db, {
    folder: "inbox",
    limit: 25,
    incremental: true,
    saveDatabase
  });

  await ensurePendingB2bAgencyCredentialDispatches(db, saveDatabase, { forceCheck: true });

  if (typeof saveDatabase === "function") {
    saveDatabase("zoho_webhook_sync");
  }

  return {
    ok: true,
    synced: syncRes?.synced || 0,
    directIngestedReservation: directIngest?.reservation?.code || null,
    directCancelledReservation: directCancelResult?.cancelled ? (directCancelResult?.reservationCode || null) : null,
    directCancelled: directCancelResult?.cancelled || false,
    directCancelApprovalPending: Boolean(directCancelResult?.requiresApproval),
    directCancelApprovalReservation: directCancelResult?.requiresApproval ? (directCancelResult?.reservationCode || null) : null,
    lastWebhookAt: nowIso
  };
}

/**
 * Registra / assegura o endpoint de Webhook de entrada na conta Zoho Mail (quando suportado pelo escopo OAuth)
 * e realiza a sincronização imediata de inicialização para capturar e-mails recebidos recentemente.
 */
export async function ensureZohoWebhookRegistered(
  db,
  saveDatabase,
  { baseUrl = "https://corpflats.com.br" } = {}
) {
  ensureWebmailCollections(db);
  const hostBase = String(baseUrl || "https://corpflats.com.br")
    .replace(/https?:\/\/corpflats\.onrender\.com/gi, "https://corpflats.com.br")
    .replace(/\/+$/, "");
  const webhookUrl = `${hostBase}/api/webmail/zoho-webhook`;

  zohoTokenCache.webhookEndpoint = webhookUrl;
  if (db?.settings?.zohoOAuth) {
    db.settings.zohoOAuth.webhookEndpoint = webhookUrl;
  }

  const oauthCfg = getZohoOAuthConfig(db);
  if (!oauthCfg.isConfigured) {
    return { ok: false, reason: "oauth_not_configured", webhookUrl };
  }

  try {
    const existingRes = await callZohoMailApi(db, "/accounts/{accountId}/webhooks");
    const list = Array.isArray(existingRes?.data) ? existingRes.data : [];
    const alreadyRegistered = list.some(w =>
      String(w?.callbackUrl || w?.webhookUrl || w?.url || "").includes("/api/webmail/zoho-webhook")
    );
    if (!alreadyRegistered) {
      await callZohoMailApi(db, "/accounts/{accountId}/webhooks", {
        method: "POST",
        body: JSON.stringify({
          callbackUrl: webhookUrl,
          events: ["incoming_mail", "NEW_MAIL"]
        })
      }).catch(() => {});
    }
  } catch {
    // Escopo OAuth atual pode não incluir gerenciamento de webhooks; filtros do Zoho Mail podem postar diretamente no endpoint
  }

  const syncRes = await syncZohoMessagesToCache(db, {
    folder: "inbox",
    limit: 50,
    saveDatabase
  });

  if (syncRes.ok && syncRes.synced > 0 && typeof saveDatabase === "function") {
    saveDatabase("zoho_boot_sync");
  }

  return {
    ok: true,
    webhookUrl,
    synced: syncRes?.synced || 0
  };
}

export {
  detectB2bEmailIntent,
  matchReservationForCancellation,
  executeAutonomousB2bCancellation
};

