/**
 * artifacts/api-server/wbp/inbox.mjs
 *
 * Milestone 4: OTA Inbox, Fair-Share Flat Allocation, Quarantine & Mutations (Channex.io v1 + WBP).
 * Features 19, 20, 21, 23.
 *
 * Responsibilities:
 * - Feature 19: Payload normalization (Channex booking_revision & WBP), Fair-Share allocation across 19 Soho flats,
 *   multi-room Channex booking allocation, Virtual Card metadata extraction, and strict PaymentCollect handling.
 * - Feature 20: Quarantine Management Engine (including UNMAPPED_ROOM_OR_RATE for Channex Test #10).
 * - Feature 21: OTA Mutations (Cancellations with in-house/check-in safety guard, Modifications with 3-tier reallocation).
 * - Feature 23: Automations & Strict PIX Suppression (zero PIX for OTAs, WhatsApp welcome, SERPRO, Housekeeping, Reception email).
 *
 * Mirrors byte-for-byte in scripts/wbp/inbox.mjs.
 */

import crypto from "node:crypto";
import {
  CORPFLATS_19_FLATS,
  getCanonicalFlats,
  checkFlatBlockedOnNight,
  calculateCanonicalAvailability,
  isConvertibleTwinFlat,
  normalizeDateStr,
  getNightsBetween
} from "./availability.mjs";
import { notifyPmsMutation } from "./ari-sync.mjs";
import { findBestManualMatch, applySafeReconciliationLink } from "./reconciler.mjs";
import { getAlertsManager } from "./alerts.mjs";
import { isWbpAutoMode, isWbpEnabled, WBP_MODES, getIntegrationMode, getChannexConfig, DEFAULT_CHANNEX_CONFIG } from "./config.mjs";
import { getCardVault } from "./vault.mjs";
import { ChannexClient } from "./client.mjs";
import {
  generatePackageCode,
  ensureRequesterPortalToken,
  isOtaRelayEmailAddress,
  mergeReservationsIntoPackage,
  getPackageReservations
} from "../package-reservations-service.mjs";

const CHANNEX_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function formatIsoDateBrOta(isoStr) {
  const s = String(isoStr || "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const [y, m, d] = s.split("-");
  return `${d}/${m}/${y}`;
}

function resolveOtaGuestCount(resObj) {
  if (!resObj || typeof resObj !== "object") return 1;
  const raw =
    Number(resObj.guestCount) ||
    Number(resObj.guestsCount) ||
    Number(resObj.numGuests) ||
    Number(resObj.adults) ||
    (Array.isArray(resObj.guests) && resObj.guests.length > 0 ? resObj.guests.length : 0) ||
    1;
  return Math.max(1, Math.round(raw));
}

function resolveOtaBedConfigLabel(resObj) {
  if (!resObj || typeof resObj !== "object") return "Cama de Casal";
  if (resObj.bedConfigLabel && String(resObj.bedConfigLabel).trim()) {
    return String(resObj.bedConfigLabel).trim();
  }
  const pref = String(resObj.bedPreference || "").toLowerCase().trim();
  const bt = String(resObj.bedType || "").toLowerCase().trim();
  const isTwin = Boolean(
    resObj.twoSingleBeds === true ||
    resObj.twinBeds === true ||
    pref === "two_single" ||
    pref === "twin" ||
    pref === "solteiro_duplo" ||
    pref.includes("solteiro") ||
    bt === "solteiro_duplo" ||
    bt === "twin" ||
    bt === "two_single" ||
    bt.includes("solteiro") ||
    bt.includes("twin")
  );
  const gCount = resolveOtaGuestCount(resObj);
  const hasExtra = Boolean(resObj.extraMattress || resObj.extraBed || resObj.hasExtraBed || gCount >= 3);
  const base = isTwin ? "2 Camas de Solteiro" : "Cama de Casal";
  return hasExtra ? `${base} + Colchão Extra` : base;
}

/**
 * Monta a mensagem oficial de boas-vindas pós-reserva para envio automático no chat da OTA
 * (Airbnb / Booking.com) via Channex Messages API, já contendo o link exclusivo do Pré-Check-in Digital.
 *
 * @param {object|object[]} reservationsOrSingle
 * @param {{ baseUrl?: string, officialWhatsApp?: string }} [opts]
 * @returns {string}
 */
export function buildOtaWelcomeChatMessage(reservationsOrSingle, opts = {}) {
  const list = Array.isArray(reservationsOrSingle)
    ? reservationsOrSingle.filter(Boolean)
    : (reservationsOrSingle ? [reservationsOrSingle] : []);
  const primary = list[0];
  if (!primary) return "";

  const baseUrl = String(
    opts.baseUrl ||
      (typeof process !== "undefined" && (process.env?.SERVER_BASE_URL || process.env?.APP_BASE_URL)) ||
      "https://corpflats.com.br"
  ).replace(/\/+$/, "");
  const officialWa = String(opts.officialWhatsApp || "(22) 99712-4021").trim();

  const rawName = String(primary.requesterName || primary.otaBookerName || primary.guestName || "").trim();
  const firstName = rawName && !/^h[oó]spede\s*ota$/i.test(rawName) && !/a\s*definir/i.test(rawName)
    ? rawName.split(/\s+/)[0]
    : "";
  const greeting = firstName ? `Olá, ${firstName}!` : "Olá!";

  const chRaw = String(primary.channel || "").toLowerCase();
  const channelLabel = chRaw.includes("airbnb")
    ? "Airbnb"
    : (chRaw.includes("booking") ? "Booking.com" : "OTA");
  const otaCode = String(primary.otaReservationCode || primary.ota_reservation_code || "").trim();
  const displayCode = otaCode || primary.code || "";
  const checkinBr = formatIsoDateBrOta(primary.checkinDate);
  const checkoutBr = formatIsoDateBrOta(primary.checkoutDate);

  const pkgCode = String(primary.packageCode || primary.packageId || "").trim().toUpperCase();
  const pkgToken = String(primary.requesterPortalToken || list.find((r) => r?.requesterPortalToken)?.requesterPortalToken || "").trim();
  const isMultiFlatPkg = Boolean(list.length > 1 || (pkgCode && /^PKG-/i.test(pkgCode)));

  if (isMultiFlatPkg && pkgCode) {
    const portalUrl = `${baseUrl}/solicitante/${encodeURIComponent(pkgCode)}${pkgToken ? `?t=${encodeURIComponent(pkgToken)}` : ""}#hospedes`;
    const flatsCount = Math.max(list.length, Number(primary.packageActiveFlats || primary.packageTotalFlats) || list.length || 2);
    const totalPkgGuests = list.reduce((acc, it) => acc + resolveOtaGuestCount(it), 0) || resolveOtaGuestCount(primary);
    const distinctBeds = Array.from(new Set(list.map((it) => resolveOtaBedConfigLabel(it))));
    const pkgBedSummary = distinctBeds.length === 1 ? distinctBeds[0] : "Casal / 2 Solteiro (ver por flat)";
    return [
      `${greeting}`,
      `Obrigado por sua reserva de ${flatsCount} flats na CorpFlats (Edifício Soho Residence Service)! Será um prazer receber seu grupo.`,
      ``,
      `📋 Reserva ${channelLabel}${displayCode ? ` #${displayCode}` : ""} • Pacote ${pkgCode} (${flatsCount} flats)${checkinBr && checkoutBr ? ` | ${checkinBr} a ${checkoutBr}` : ""}`,
      `👥 Hóspedes: ${totalPkgGuests} ${totalPkgGuests === 1 ? "pessoa" : "pessoas"} • 🛏️ Configuração: ${pkgBedSummary}`,
      ``,
      `⚠️ AÇÃO OBRIGATÓRIA — IDENTIFICAÇÃO DOS HÓSPEDES DE CADA FLAT`,
      `Como sua reserva possui ${flatsCount} flats, é OBRIGATÓRIO acessar o Portal do Solicitante abaixo para identificar quem ficará hospedado em cada flat e liberar a entrada na portaria 24h:`,
      ``,
      `🔗 ${portalUrl}`,
      ``,
      `Pelo link único acima você:`,
      `• Informa apenas o Nome Completo e WhatsApp dos hóspedes de cada um dos ${flatsCount} flats — e pode marcar em qual flat você mesmo(a) ficará, caso se hospede;`,
      `• Libera automaticamente o link de Pré-Check-in Digital e as instruções individuais de chegada (nº do flat, portaria 24h e Wi-Fi) no WhatsApp de cada hóspede — sem exibir valores financeiros para os demais ocupantes.`,
      ``,
      `📱 Telefone / WhatsApp do responsável:`,
      `Se ainda não puder abrir o link agora, por favor responda esta mensagem informando um número de WhatsApp válido (com DDD). Assim cadastramos seu contato no pacote ${pkgCode} e enviamos o link de identificação dos hóspedes por lá também.`,
      `Você também pode enviar "${channelLabel}${displayCode ? ` ${displayCode}` : ""}" para nosso WhatsApp oficial ${officialWa}.`,
      ``,
      `🏨 Edifício Soho Residence Service:`,
      `• Check-in: a partir das 14:00 | Check-out: até às 12:00.`,
      `• As instruções individuais de chegada de cada flat são enviadas automaticamente SOMENTE após a identificação dos hóspedes e conclusão do Pré-Check-in Digital.`,
      ``,
      `Qualquer dúvida, estamos à disposição!`
    ].join("\n");
  }

  const linkBlock =
    list.length > 1
      ? list
          .map((r, idx) => `• Unidade ${idx + 1} (${r.code}): ${baseUrl}/pre-checkin/${r.code}`)
          .join("\n")
      : `🔗 ${baseUrl}/pre-checkin/${primary.code}`;

  const singleGuestCount = resolveOtaGuestCount(primary);
  const singleBedLabel = resolveOtaBedConfigLabel(primary);

  return [
    `${greeting}`,
    `Obrigado por sua reserva na CorpFlats (Edifício Soho Residence Service)! Será um prazer receber você.`,
    ``,
    `📋 Reserva ${channelLabel}${displayCode ? ` #${displayCode}` : ""}${checkinBr && checkoutBr ? ` | ${checkinBr} a ${checkoutBr}` : ""}`,
    `👥 Hóspedes: ${singleGuestCount} ${singleGuestCount === 1 ? "pessoa" : "pessoas"} • 🛏️ Configuração: ${singleBedLabel}`,
    ``,
    `⚠️ AÇÃO OBRIGATÓRIA — PRÉ-CHECK-IN DIGITAL`,
    `O preenchimento do Pré-Check-in Digital abaixo é OBRIGATÓRIO para liberar sua entrada na portaria 24h do condomínio.`,
    `Todas as instruções de chegada (número do seu flat, liberação de acesso, senha do Wi-Fi e Manual do Hóspede) são enviadas automaticamente SOMENTE após a conclusão do preenchimento:`,
    ``,
    linkBlock,
    ``,
    `Pelo link seguro acima (leva menos de 2 minutos):`,
    `• Você preenche os dados obrigatórios dos hóspedes (FNRH) com privacidade — não é necessário enviar fotos de documentos no chat;`,
    `• Cadastra seu WhatsApp para receber automaticamente a liberação do flat, Wi-Fi e Manual do Hóspede;`,
    `• Informa seu veículo (1 vaga gratuita de estacionamento rotativo), caso venha de carro, e solicita Nota Fiscal (NFS-e) se precisar.`,
    ``,
    `📱 Telefone / WhatsApp para contato:`,
    `Se ainda não puder preencher o link agora, por favor responda esta mensagem informando um número de telefone/WhatsApp válido (com DDD). Assim já cadastramos na sua reserva e enviamos o link e suas orientações por lá também.`,
    `Você também pode enviar "${channelLabel}${displayCode ? ` ${displayCode}` : ""}" para nosso WhatsApp oficial ${officialWa}.`,
    ``,
    `🏨 Edifício Soho Residence Service:`,
    `• Check-in: a partir das 14:00 | Check-out: até às 12:00.`,
    `• A liberação na portaria 24h ocorre após o envio do Pré-Check-in Digital.`,
    ``,
    `Qualquer dúvida, estamos à disposição!`
  ].join("\n");
}

/**
 * Envia a mensagem oficial de boas-vindas com link do Pré-Check-in Digital direto no chat
 * da OTA (Airbnb / Booking.com) via Channex Messages API (`POST /bookings/:id/messages`),
 * com idempotência rigorosa por `channexBookingId`.
 */
const inFlightOtaWelcomeBookings = new Set();

function getBrasiliaTodayIso(now = new Date()) {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Sao_Paulo",
      year: "numeric",
      month: "2-digit",
      day: "2-digit"
    }).format(now);
  } catch (_) {
    return new Date(now.getTime() - 3 * 3600000).toISOString().slice(0, 10);
  }
}

export async function sendOtaWelcomeMessageViaChannex({
  db,
  reservations,
  channexBookingId,
  channexClient = null,
  saveDatabase = null,
  baseUrl = "",
  bypassEnvGuard = false
} = {}) {
  const list = Array.isArray(reservations) ? reservations.filter(Boolean) : (reservations ? [reservations] : []);
  const primary = list[0];
  const bookingId = String(channexBookingId || primary?.channexBookingId || "").trim();

  if (!primary || !bookingId) {
    return { sent: false, skipped: true, reason: "missing_booking_id" };
  }

  if (db?.settings?.channexAutoWelcomeChatEnabled === false) {
    return { sent: false, skipped: true, reason: "feature_disabled" };
  }

  // Idempotência + trava in-flight (#INS-130): nunca envia 2x para a mesma reserva ou mesmo channexBookingId
  if (inFlightOtaWelcomeBookings.has(bookingId)) {
    return { sent: false, skipped: true, reason: "in_flight" };
  }
  const alreadySentLocal = list.some((r) => Boolean(r.otaWelcomeMessageSentAt));
  const alreadySentInDb = Array.isArray(db?.reservations) && db.reservations.some(
    (r) => r && String(r.channexBookingId || "") === bookingId && Boolean(r.otaWelcomeMessageSentAt)
  );
  if (alreadySentLocal || alreadySentInDb) {
    return { sent: false, skipped: true, reason: "already_sent" };
  }
  const nowMs = Date.now();
  const hasRecentActiveAttempt = (r) => {
    if (!r?.otaWelcomeMessageAttemptedAt || r.otaWelcomeMessageError || r.otaWelcomeMessageSentAt) return false;
    const t = new Date(r.otaWelcomeMessageAttemptedAt).getTime();
    return Number.isFinite(t) && (nowMs - t) >= 0 && (nowMs - t) < 30000;
  };
  const alreadyInFlightLocal = list.some(hasRecentActiveAttempt);
  const alreadyInFlightDb = Array.isArray(db?.reservations) && db.reservations.some(
    (r) => r && String(r.channexBookingId || "") === bookingId && hasRecentActiveAttempt(r)
  );
  if (alreadyInFlightLocal || alreadyInFlightDb) {
    return { sent: false, skipped: true, reason: "in_flight" };
  }

  // Nunca envia para reservas cuja estadia já terminou (sempre em horário de Brasília — America/Sao_Paulo)
  const todayIso = getBrasiliaTodayIso();
  const maxCheckout = list.reduce(
    (acc, r) => (r.checkoutDate && r.checkoutDate > acc ? r.checkoutDate : acc),
    String(primary.checkoutDate || "").slice(0, 10)
  );
  if (maxCheckout && maxCheckout < todayIso) {
    return { sent: false, skipped: true, reason: "past_checkout" };
  }

  // Em testes sem channexClient mockado, evita tentar chamada HTTP externa real
  const isExplicitClient = Boolean(channexClient && typeof channexClient.sendBookingMessage === "function");
  if (!isExplicitClient) {
    if (!bypassEnvGuard && process.env.NODE_ENV === "test") {
      return { sent: false, skipped: true, reason: "test_env_no_mock_client" };
    }
    if (!CHANNEX_UUID_RE.test(bookingId)) {
      return { sent: false, skipped: true, reason: "non_uuid_booking_id" };
    }
    const chxCfg = getChannexConfig(db);
    if (!chxCfg?.apiKey) {
      return { sent: false, skipped: true, reason: "missing_channex_api_key" };
    }
  }

  const resolvedBaseUrl = String(
    baseUrl ||
      db?.settings?.baseUrl ||
      (typeof process !== "undefined" && (process.env?.SERVER_BASE_URL || process.env?.APP_BASE_URL)) ||
      "https://corpflats.com.br"
  ).replace(/\/+$/, "");

  const messageText = buildOtaWelcomeChatMessage(list, {
    baseUrl: resolvedBaseUrl,
    officialWhatsApp: db?.settings?.hotelWhatsappDisplay || "(22) 99712-4021"
  });
  if (!messageText) {
    return { sent: false, skipped: true, reason: "empty_message" };
  }

  // Marca in-flight imediatamente para prevenir corrida entre webhook e polling simultâneos
  const attemptIso = new Date().toISOString();
  inFlightOtaWelcomeBookings.add(bookingId);
  for (const r of list) {
    r.otaWelcomeMessageAttemptedAt = attemptIso;
    delete r.otaWelcomeMessageError;
  }

  const client = isExplicitClient ? channexClient : new ChannexClient({ db });
  try {
    const apiRes = await client.sendBookingMessage(bookingId, messageText);
    const sentAt = new Date().toISOString();
    const msgId = apiRes?.data?.id || apiRes?.id || null;
    const msgThreadId =
      apiRes?.data?.relationships?.message_thread?.data?.id ||
      apiRes?.relationships?.message_thread?.data?.id ||
      apiRes?.message_thread_id ||
      null;

    for (const r of list) {
      r.otaWelcomeMessageSentAt = sentAt;
      r.otaWelcomeMessageId = msgId;
      r.otaWelcomeMessageChannel = primary.channel || "ota";
      if (msgThreadId) {
        r.otaMessageThreadId = String(msgThreadId).trim();
      }
      delete r.otaWelcomeMessageError;
      if (!Array.isArray(r.auditLogs)) r.auditLogs = [];
      r.auditLogs.unshift({
        id: `log_ota_msg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        action: "OTA_WELCOME_CHAT_SENT",
        timestamp: sentAt,
        actor: { name: "Sistema Channex Messages", role: "system", type: "automation" },
        source: "Channex Messages API",
        description: `Mensagem de boas-vindas com link do Pré-Check-in Digital enviada automaticamente no chat do canal (${String(primary.channel || "OTA").toUpperCase()}).`
      });
    }

    if (typeof saveDatabase === "function") {
      try {
        await Promise.resolve(saveDatabase("channex_ota_welcome_message_sent"));
      } catch (_) {}
    }

    return {
      sent: true,
      bookingId,
      messageId: msgId,
      messageThreadId: msgThreadId,
      channel: primary.channel || "ota",
      sentAt,
      messageText
    };
  } catch (err) {
    const errMsg = err?.message || String(err);
    const failIso = new Date().toISOString();
    for (const r of list) {
      r.otaWelcomeMessageError = errMsg;
      if (!Array.isArray(r.auditLogs)) r.auditLogs = [];
      r.auditLogs.unshift({
        id: `log_ota_msg_err_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        action: "OTA_WELCOME_CHAT_FAILED",
        timestamp: failIso,
        actor: { name: "Sistema Channex Messages", role: "system", type: "automation" },
        source: "Channex Messages API",
        description: `Falha ao enviar boas-vindas automática no chat da OTA: ${errMsg}`
      });
    }
    console.warn(`[Channex Messages] Falha ao enviar boas-vindas para booking ${bookingId}:`, errMsg);
    return { sent: false, bookingId, error: errMsg };
  } finally {
    inFlightOtaWelcomeBookings.delete(bookingId);
  }
}

function formatBrPhoneForDisplay(digitsOrPhone) {
  const raw = String(digitsOrPhone || "").trim();
  if (raw.startsWith("+") && !raw.startsWith("+55")) return raw;
  const d = raw.replace(/\D/g, "");
  const local = d.startsWith("55") && (d.length === 12 || d.length === 13) ? d.slice(2) : d;
  if (local.length === 11) {
    return `(${local.slice(0, 2)}) ${local.slice(2, 7)}-${local.slice(7)}`;
  }
  if (local.length === 10) {
    return `(${local.slice(0, 2)}) ${local.slice(2, 6)}-${local.slice(6)}`;
  }
  return raw;
}

const VALID_BR_DDDS = new Set([
  "11", "12", "13", "14", "15", "16", "17", "18", "19",
  "21", "22", "24", "27", "28",
  "31", "32", "33", "34", "35", "37", "38",
  "41", "42", "43", "44", "45", "46", "47", "48", "49",
  "51", "53", "54", "55",
  "61", "62", "63", "64", "65", "66", "67", "68", "69",
  "71", "73", "74", "75", "77", "79",
  "81", "82", "83", "84", "85", "86", "87", "88", "89",
  "91", "92", "93", "94", "95", "96", "97", "98", "99"
]);

function isUsableGuestPhoneDigits(rawPhone) {
  const d = String(rawPhone || "").replace(/\D/g, "");
  if (d.length < 10 || d.length > 15) return false;
  if (/^(\d)\1+$/.test(d)) return false;
  const tail = d.length > 10 ? d.slice(-9) : d.slice(-8);
  if (/^(\d)\1+$/.test(tail)) return false;
  return true;
}

/**
 * Extrai e valida um número de telefone/WhatsApp enviado pelo hóspede no chat da OTA
 * (Booking.com / Airbnb), filtrando códigos de reserva, datas, CPFs, CEPs, URLs e
 * o telefone oficial do próprio hotel para evitar falsos positivos.
 * Suporta formatos brasileiros e internacionais, copiar/colar de iOS/WhatsApp (caracteres
 * bidi/NBSP/hífens Unicode), espaços ao redor de hífens, agrupamentos 3-3-3 / 4-5 / 2-2-2-2,
 * prefixo de operadora (021/015), +55 0DD, DDD separado e quebra de linha entre DDD e número.
 *
 * @param {string} messageText
 * @param {{ excludePhones?: string[], reservationCodes?: string[] }} [options]
 * @returns {{ normalized: string, display: string, isBrazilian: boolean }|null}
 */
export function extractValidPhoneFromOtaChatMessage(messageText, options = {}) {
  const rawInput = String(messageText || "");
  if (!rawInput.trim()) return null;

  // Normaliza caracteres invisíveis (copiar/colar iPhone/Android/WhatsApp), hífens e espaços Unicode
  const rawText = rawInput
    .replace(/([0-9])\uFE0F?\u20E3/g, "$1")
    .replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g, "")
    .replace(/[\u2010-\u2015\u2212\uFE58\uFE63\uFF0D]/g, "-")
    .replace(/[\u00A0\u1680\u2000-\u200A\u202F\u205F\u3000]/g, " ")
    .trim();
  if (!rawText) return null;

  const excludedTails = new Set(["997124021", "97124021"]);
  for (const ex of Array.isArray(options.excludePhones) ? options.excludePhones : []) {
    const d = String(ex || "").replace(/\D/g, "");
    if (d.length >= 8) {
      excludedTails.add(d.slice(-8));
      if (d.length >= 9) excludedTails.add(d.slice(-9));
    }
  }

  const excludedCodes = new Set();
  for (const rc of Array.isArray(options.reservationCodes) ? options.reservationCodes : []) {
    const d = String(rc || "").replace(/\D/g, "");
    if (d.length >= 8) excludedCodes.add(d);
  }

  // Higieniza ruídos que contêm sequências numéricas não-telefônicas
  let cleaned = rawText
    .replace(/https?:\/\/\S+/gi, " ")
    .replace(/\b[\w.+-]+@[\w.-]+\.[a-z]{2,}\b/gi, " ")
    .replace(/\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/g, " ") // CPF formatado
    .replace(/\b\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}\b/g, " ") // CNPJ formatado
    .replace(/(?<!\d)\d{5}-\d{3}(?![\d-])/g, " ") // CEP formatado isolado (não corta 22998-765-432)
    .replace(/\b\d{1,2}\/\d{1,2}\/\d{2,4}\b/g, " ") // Datas BR
    .replace(/(?<![\d/])\d{2}\/\d{2}(?![\d/-])/g, " ") // Datas curtas DD/MM isoladas
    .replace(/\b\d{4}-\d{2}-\d{2}\b/g, " ") // Datas ISO
    .replace(/\b(?:RES|PKG)-[A-Z0-9-]+\b/gi, " ")
    .replace(/\bHM[A-Z0-9]{6,12}\b/gi, " ");

  // Remove eventuais menções explícitas de CPF/RG/Reserva seguidos de dígitos puros
  cleaned = cleaned.replace(
    /\b(?:cpf|cnpj|rg|cep|reserva|c[oó]digo|protocolo)\s*[:#-]?\s*[\d.\-\/]{8,18}(?!\d)/gi,
    " "
  );

  const isJunkDigits = (d) => {
    if (/^(\d)\1+$/.test(d)) return true;
    const body = d.length > 10 ? d.slice(-9) : d.slice(-8);
    if (/^(\d)\1+$/.test(body)) return true;
    return (
      body === "123456789" ||
      body === "987654321" ||
      body === "012345678" ||
      body === "12345678" ||
      body === "87654321"
    );
  };

  const tryFormatValidBrLocal = (local) => {
    if (!local || (local.length !== 10 && local.length !== 11)) return null;
    const ddd = local.slice(0, 2);
    if (!VALID_BR_DDDS.has(ddd)) return null;
    if (local.length === 11 && local[2] === "9") {
      return { normalized: `55${local}`, display: formatBrPhoneForDisplay(`55${local}`), isBrazilian: true };
    }
    if (local.length === 10 && /^[2-9]$/.test(local[2])) {
      return { normalized: `55${local}`, display: formatBrPhoneForDisplay(`55${local}`), isBrazilian: true };
    }
    return null;
  };

  const evaluateCandidate = (rawMatch) => {
    const trimmed = String(rawMatch || "").trim();
    if (!trimmed) return null;
    const hasPlus = trimmed.startsWith("+");
    let digits = trimmed.replace(/\D/g, "");
    if (!digits || digits.length < 10 || digits.length > 16) return null;
    if (excludedCodes.has(digits)) return null;
    if (isJunkDigits(digits)) return null;

    const tail8 = digits.slice(-8);
    const tail9 = digits.slice(-9);
    if (excludedTails.has(tail8) || excludedTails.has(tail9)) return null;

    // 0055 + DDD + número (ex.: 0055 22 99876-5432)
    if (digits.startsWith("0055") && digits.length >= 14 && digits.length <= 16) {
      digits = digits.slice(2);
    }

    // +55 0DD ... ou 55 0DD ... (zero à esquerda no DDD após +55)
    if (digits.startsWith("550") && (digits.length === 13 || digits.length === 14)) {
      const brRes = tryFormatValidBrLocal(digits.slice(3));
      if (brRes) return brRes;
    }

    // +55 / 55 + 10 ou 11 dígitos brasileiros
    if (digits.startsWith("55") && (digits.length === 12 || digits.length === 13)) {
      const brRes = tryFormatValidBrLocal(digits.slice(2));
      if (brRes) return brRes;
      if (hasPlus) return null; // Evita retornar +55 inválido como internacional
    }

    if (!hasPlus) {
      // Prefixo de operadora 0XX + DDD + número (ex.: 021 22 99876-5432, 015 22 99876-5432)
      if (digits.startsWith("0") && (digits.length === 13 || digits.length === 14)) {
        const brCarrier = tryFormatValidBrLocal(digits.slice(3));
        if (brCarrier) return brCarrier;
      }
      // 0 + DDD + número (ex.: 022 99876-5432)
      if (digits.startsWith("0") && (digits.length === 11 || digits.length === 12)) {
        const brZero = tryFormatValidBrLocal(digits.slice(1));
        if (brZero) return brZero;
      }
      // DDD + número padrão (10 ou 11 dígitos)
      const brDirect = tryFormatValidBrLocal(digits);
      if (brDirect) return brDirect;
      return null;
    }

    // Internacional (+CC...) com 10 a 15 dígitos
    if (hasPlus && digits.length >= 10 && digits.length <= 15) {
      return { normalized: `+${digits}`, display: `+${digits}`, isBrazilian: false };
    }
    return null;
  };

  // 1. Varredura horizontal flexível (cobre espaços duplos, " - ", "/", ".", agrupamentos 3-3-3, 4-5, 2-2-2-2 etc.)
  const flexibleCandidateRe = /(?:\+[ \t]*)?(?:\([ \t]*\d{2,3}[ \t]*\)|\d)(?:[ \t().\/\-]*\d){9,15}/g;
  const matches = cleaned.match(flexibleCandidateRe) || [];

  for (const rawMatch of matches) {
    const direct = evaluateCandidate(rawMatch);
    if (direct) return direct;

    // Se havia um número solto imediatamente antes na mesma linha (ex.: "2 22 99876-5432"), tenta aparar tokens iniciais
    const parts = String(rawMatch || "").trim().split(/[ \t\/]+/).filter(Boolean);
    for (let startIdx = 1; startIdx < parts.length; startIdx++) {
      const sub = parts.slice(startIdx).join(" ");
      const subRes = evaluateCandidate(sub);
      if (subRes) return subRes;
    }
  }

  // 2. Fallback para DDD explícito separado por texto/pontuação (ex.: "DDD 22, número 99876-5432")
  const explicitDddRe =
    /\bddd\s*[:=\-]?\s*\(?0?([1-9]\d)\)?\b[\s,;:/\-]*(?:(?:e|num(?:ero|éro)?|n[º°o]?|tel(?:efone)?|cel(?:ular)?|whats(?:app)?|zap)?\s*[:=\-]?\s*)?(\d(?:[ \t.\-]*\d){7,8})\b/gi;
  let dddMatch;
  while ((dddMatch = explicitDddRe.exec(cleaned)) !== null) {
    const combined = `${dddMatch[1]}${String(dddMatch[2] || "").replace(/\D/g, "")}`;
    const res = evaluateCandidate(combined);
    if (res) return res;
  }

  // 3. Fallback para DDD e número em duas linhas consecutivas (ex.: "22\n99876-5432" ou "(22)\n99876-5432")
  const twoLineRe = /(?:^|\n)[ \t]*\(?0?([1-9]\d)\)?[ \t]*\r?\n[ \t]*(\d(?:[ \t.\-]*\d){7,8})\b/g;
  let twoLineMatch;
  while ((twoLineMatch = twoLineRe.exec(cleaned)) !== null) {
    const combined = `${twoLineMatch[1]}${String(twoLineMatch[2] || "").replace(/\D/g, "")}`;
    const res = evaluateCandidate(combined);
    if (res) return res;
  }

  return null;
}

/**
 * Processa mensagem recebida do hóspede no chat da OTA (Airbnb / Booking.com) via webhook
 * Channex (`event: "message"`) ou sincronização ativa (`syncPendingOtaChatPhones`):
 * se contiver um telefone/WhatsApp válido, cadastra automaticamente na reserva + CRM,
 * aciona o envio de instruções/Pré-Check-in no WhatsApp e confirma no chat OTA.
 */
export async function processIncomingOtaChatMessage(rawPayload, deps = {}) {
  const db = deps.db || (typeof global !== "undefined" && global.db ? global.db : null);
  if (!db || !rawPayload) {
    return { handled: false, reason: "missing_db_or_payload" };
  }

  const outerPayload = rawPayload?.payload && typeof rawPayload.payload === "object" ? rawPayload.payload : rawPayload;
  const inner =
    outerPayload?.data?.attributes ||
    outerPayload?.attributes ||
    outerPayload ||
    {};

  const sender = String(inner.sender || outerPayload?.sender || rawPayload?.sender || "").toLowerCase().trim();
  const allowedGuestSenders = new Set(["guest", "customer", "traveler"]);
  if (sender && !allowedGuestSenders.has(sender)) {
    return { handled: false, reason: "non_guest_sender", sender };
  }
  if (!sender) {
    return { handled: false, reason: "missing_sender" };
  }

  const threadId = String(
    inner.message_thread_id ||
    outerPayload?.message_thread_id ||
    rawPayload?.message_thread_id ||
    inner.relationships?.message_thread?.data?.id ||
    outerPayload?.data?.relationships?.message_thread?.data?.id ||
    rawPayload?.data?.relationships?.message_thread?.data?.id ||
    ""
  ).trim();

  let bookingId = String(
    inner.booking_id ||
    outerPayload?.booking_id ||
    rawPayload?.booking_id ||
    inner.relationships?.booking?.data?.id ||
    outerPayload?.data?.relationships?.booking?.data?.id ||
    rawPayload?.data?.relationships?.booking?.data?.id ||
    ""
  ).trim();

  const messageText = String(inner.message || inner.body || inner.text || "").trim();
  if (!messageText) {
    return { handled: false, reason: "missing_booking_or_message", bookingId: bookingId || null, threadId: threadId || null };
  }

  const reservations = Array.isArray(db.reservations) ? db.reservations : [];
  const cancelledSet = new Set(["cancelada", "cancelado", "cancelled", "expirada", "expired", "no_show"]);

  // Em mensagens do Airbnb via Channex, `booking_id` pode vir nulo com apenas `message_thread_id`.
  // Tenta resolver pela reserva local (`otaMessageThreadId`) ou consultando `GET /message_threads/:id`.
  if (!bookingId && threadId) {
    const localByThread = reservations.find(
      (r) =>
        r &&
        !cancelledSet.has(String(r.status || "").toLowerCase().trim()) &&
        r.otaMessageThreadId &&
        String(r.otaMessageThreadId).trim() === threadId
    );
    if (localByThread) {
      bookingId = String(
        localByThread.channexBookingId ||
        localByThread.wbpBookingId ||
        localByThread.otaReservationCode ||
        threadId
      ).trim();
    } else {
      const canFetchThread = Boolean(
        (deps.channexClient && typeof deps.channexClient.getMessageThread === "function") ||
        (process.env.NODE_ENV !== "test" && Boolean(getChannexConfig(db)?.apiKey))
      );
      if (canFetchThread) {
        try {
          const threadClient =
            deps.channexClient && typeof deps.channexClient.getMessageThread === "function"
              ? deps.channexClient
              : new ChannexClient({ db });
          const threadRes = await threadClient.getMessageThread(threadId, { bypassSwitch: true });
          const resolvedFromApi = String(
            threadRes?.data?.relationships?.booking?.data?.id ||
            threadRes?.data?.attributes?.booking_id ||
            ""
          ).trim();
          if (resolvedFromApi) {
            bookingId = resolvedFromApi;
          }
        } catch (threadErr) {
          console.warn(`[Channex Chat Phone] Não foi possível resolver booking_id da thread ${threadId}:`, threadErr?.message || threadErr);
        }
      }
    }
  }

  if (!bookingId && !threadId) {
    return { handled: false, reason: "missing_booking_or_message", bookingId: null };
  }

  const matchedReservations = reservations.filter((r) => {
    if (!r) return false;
    const st = String(r.status || "").toLowerCase().trim();
    if (cancelledSet.has(st)) return false;
    return (
      (bookingId && r.channexBookingId && String(r.channexBookingId).trim() === bookingId) ||
      (bookingId && r.wbpBookingId && String(r.wbpBookingId).trim() === bookingId) ||
      (bookingId && r.otaReservationCode && String(r.otaReservationCode).trim() === bookingId) ||
      (threadId && r.otaMessageThreadId && String(r.otaMessageThreadId).trim() === threadId)
    );
  });

  if (matchedReservations.length === 0) {
    return { handled: false, reason: "reservation_not_found", bookingId: bookingId || null, threadId: threadId || null };
  }

  // Persiste o vínculo da thread na reserva para futuras mensagens sem booking_id
  if (threadId) {
    for (const r of matchedReservations) {
      if (!r.otaMessageThreadId) {
        r.otaMessageThreadId = threadId;
      }
    }
  }
  if (!bookingId && matchedReservations[0]?.channexBookingId) {
    bookingId = String(matchedReservations[0].channexBookingId).trim();
  }

  const primary = matchedReservations[0];
  const pkgCodeMatched = String(primary.packageCode || primary.packageId || "").trim().toUpperCase();
  const isMultiFlatPkg = Boolean(matchedReservations.length > 1 || (pkgCodeMatched && /^PKG-/i.test(pkgCodeMatched)));

  const excludePhones = [
    db?.settings?.hotelWhatsappDisplay,
    db?.settings?.hotelPhone,
    db?.settings?.adminPhone,
    db?.zapiConfig?.adminPhone,
    "(22) 99712-4021"
  ].filter(Boolean);
  const reservationCodes = matchedReservations.flatMap((r) => [
    r.code,
    r.reservationCode,
    r.packageCode,
    r.packageId,
    r.otaReservationCode,
    r.ota_reservation_code,
    r.externalOrderId,
    r.parentExternalOrderId
  ]).filter(Boolean);

  const extracted = extractValidPhoneFromOtaChatMessage(messageText, {
    excludePhones,
    reservationCodes
  });
  if (!extracted) {
    return { handled: false, reason: "no_phone_in_message", bookingId, reservationCode: primary.code };
  }

  const newDigits = extracted.normalized.replace(/\D/g, "");
  const existingDigits = String(
    isMultiFlatPkg
      ? (primary.requesterPhone || primary.requesterInfo?.whatsapp || primary.requesterInfo?.phone || primary.guestPhone || "")
      : (primary.guestPhone || "")
  ).replace(/\D/g, "");
  const samePhoneAlreadySaved = Boolean(
    existingDigits.length >= 8 &&
    newDigits.length >= 8 &&
    existingDigits.slice(-8) === newDigits.slice(-8)
  );
  if (samePhoneAlreadySaved && primary.otaChatPhoneConfirmedPhone === extracted.normalized) {
    return {
      handled: true,
      updated: false,
      reason: "phone_already_registered",
      bookingId,
      reservationCode: primary.code,
      packageCode: pkgCodeMatched || null,
      phone: extracted.normalized
    };
  }

  const saveDbFn =
    typeof deps.saveDatabase === "function"
      ? deps.saveDatabase
      : (typeof globalThis.saveDatabase === "function" ? globalThis.saveDatabase : null);
  const updatePhoneFn =
    typeof deps.updateGuestPhoneAndResendInstructions === "function"
      ? deps.updateGuestPhoneAndResendInstructions
      : (typeof globalThis.updateGuestPhoneAndResendInstructions === "function"
          ? globalThis.updateGuestPhoneAndResendInstructions
          : null);
  const triggerImmediateFn =
    typeof deps.triggerImmediateWhatsApp === "function"
      ? deps.triggerImmediateWhatsApp
      : (typeof globalThis.triggerImmediateWhatsApp === "function" ? globalThis.triggerImmediateWhatsApp : null);
  const dispatchPackageFn =
    typeof deps.dispatchPackagePreReservationCreated === "function"
      ? deps.dispatchPackagePreReservationCreated
      : (typeof globalThis.dispatchPackagePreReservationCreated === "function"
          ? globalThis.dispatchPackagePreReservationCreated
          : null);

  const resolvedBaseUrl = String(
    deps.baseUrl ||
    db?.settings?.baseUrl ||
    (typeof process !== "undefined" && (process.env?.SERVER_BASE_URL || process.env?.APP_BASE_URL)) ||
    "https://corpflats.com.br"
  ).replace(/\/+$/, "");

  const nowIso = new Date().toISOString();
  let whatsappDispatched = false;
  let registeredWithoutWhatsApp = false;
  const updatedCodes = [];

  if (isMultiFlatPkg && pkgCodeMatched) {
    const reqTokenPkg = ensureRequesterPortalToken(db, pkgCodeMatched) || String(primary.requesterPortalToken || "").trim();
    const pkgAllSiblings = getPackageReservations(db, pkgCodeMatched).filter((r) => r && !cancelledSet.has(String(r.status || "").toLowerCase().trim()));
    const pkgTargetsToUpdate = pkgAllSiblings.length > 0 ? pkgAllSiblings : matchedReservations;
    for (const resItem of pkgTargetsToUpdate) {
      const chLabel = String(resItem.channel || "OTA").toUpperCase();
      const oldReqPhone = String(resItem.requesterPhone || resItem.requesterInfo?.whatsapp || "").trim();
      resItem.requesterPhone = extracted.normalized;
      resItem.requesterPortalToken = reqTokenPkg || resItem.requesterPortalToken;
      resItem.requesterInfo = {
        ...(resItem.requesterInfo || {}),
        name: resItem.requesterInfo?.name || resItem.requesterName || resItem.otaBookerName || "Solicitante",
        phone: extracted.normalized,
        whatsapp: extracted.normalized,
        email: resItem.requesterInfo?.email || resItem.requesterEmail || "",
        type: resItem.requesterInfo?.type || resItem.requesterType || "other_person"
      };
      // Só atualiza o telefone do hóspede do flat se o próprio solicitante já estiver marcado como Hóspede 1 deste flat
      if (resItem.requesterIsGuest1 === true) {
        resItem.guestPhone = extracted.normalized;
        resItem.whatsappPhone = extracted.normalized;
        if (!Array.isArray(resItem.guests)) resItem.guests = [];
        const prevG0 = resItem.guests[0] || {};
        resItem.guests[0] = {
          ...prevG0,
          index: 1,
          isMain: true,
          name: prevG0.name || resItem.guestName || resItem.requesterName || "Hóspede",
          phone: extracted.normalized,
          whatsapp: extracted.normalized
        };
      }
      resItem.updatedAt = nowIso;
      resItem.otaChatPhoneCapturedAt = nowIso;
      if (!resItem.vehicle?.plate && typeof globalThis.consumePendingVehicleForPhone === "function") {
        try {
          const pendingVehChat = globalThis.consumePendingVehicleForPhone(db, extracted.normalized, {
            guestId: resItem.guestId || null,
            guestName: resItem.guestName || ""
          });
          if (pendingVehChat?.plate) {
            resItem.vehicle = { ...pendingVehChat, updatedAt: nowIso };
            resItem.vehiclePlate = pendingVehChat.plate;
            resItem.vehicleBrand = pendingVehChat.brand || "";
            resItem.vehicleModel = pendingVehChat.model || "";
            resItem.vehicleColor = pendingVehChat.color || "";
            if (Array.isArray(resItem.guests) && resItem.guests[0]) {
              resItem.guests[0].vehicle = { ...resItem.vehicle };
            }
            if (typeof globalThis.triggerGarageEmailNotification === "function") {
              globalThis.triggerGarageEmailNotification(db, saveDbFn, resItem, resItem.vehicle, {
                trigger: "ota_chat_phone_pending_vehicle",
                source: `Chat OTA ${chLabel} (Veículo Pré-Capturado WhatsApp)`
              });
            }
          }
        } catch (_) {}
      }
      if (!handledViaOfficialUpdater && !registeredWithoutWhatsApp && resItem.pendingPetFeeDispatchNeeded) {
        try {
          await ensurePixAndDispatchPendingPetFeeForReservation(db, resItem, {
            baseUrl: resolvedBaseUrl,
            saveDatabase: saveDbFn,
            triggerImmediateWhatsApp: triggerImmediateFn
          });
        } catch (petErr) {
          console.warn(`[Channex Chat Phone] Aviso ao disparar Taxa Pet pendente (${resItem.code}):`, petErr?.message || petErr);
        }
      }
      resItem.otaChatPhoneConfirmedPhone = extracted.normalized;
      if (!Array.isArray(resItem.auditLogs)) resItem.auditLogs = [];
      resItem.auditLogs.unshift({
        id: `log_ota_pkg_phone_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        action: "OTA_CHAT_PHONE_CAPTURED",
        timestamp: nowIso,
        actor: { name: `Chat ${chLabel} (Channex)`, role: "system", type: "automation" },
        source: `Chat OTA ${chLabel}`,
        description: `Telefone/WhatsApp do solicitante (${extracted.display}) capturado automaticamente no chat ${chLabel} para o Pacote ${pkgCodeMatched} (anterior: ${oldReqPhone || "vazio"}).`
      });
      updatedCodes.push(resItem.code);
    }

    if (Array.isArray(db.guests) && primary.guestId != null) {
      const crmG = db.guests.find((g) => g && String(g.id) === String(primary.guestId));
      if (crmG) {
        crmG.phone = extracted.normalized;
        crmG.whatsapp = extracted.normalized;
        crmG.updatedAt = nowIso;
      }
    }

    // Dispara 1 única mensagem consolidada do Pacote + botão "Cadastrar Hóspedes" para o Solicitante
    if (dispatchPackageFn) {
      try {
        const pkgDispRes = await Promise.resolve(dispatchPackageFn(db, pkgCodeMatched, resolvedBaseUrl));
        if (pkgDispRes?.sentWhatsapp) whatsappDispatched = true;
      } catch (pkgWaErr) {
        console.warn(`[Channex Chat Phone] Aviso ao disparar pacote consolidado (${pkgCodeMatched}):`, pkgWaErr?.message || pkgWaErr);
      }
    } else if (triggerImmediateFn) {
      try {
        await Promise.resolve(
          triggerImmediateFn(db, saveDbFn, "reservation_created", { ...primary, guestPhone: extracted.normalized, _forceInitialWelcome: true }, resolvedBaseUrl)
        );
        whatsappDispatched = true;
      } catch (waErr) {
        console.warn(`[Channex Chat Phone] Aviso ao disparar régua WhatsApp pacote (${pkgCodeMatched}):`, waErr?.message || waErr);
      }
    }
  } else {
    for (const resItem of matchedReservations) {
      const chLabel = String(resItem.channel || "OTA").toUpperCase();
      let handledViaOfficialUpdater = false;

      if (updatePhoneFn) {
        try {
          const updRes = await updatePhoneFn({
            reservation: resItem,
            guestIndex: 1,
            guestName: resItem.guestName,
            newPhone: extracted.normalized,
            baseUrl: resolvedBaseUrl,
            actor: { name: `Chat ${chLabel} (Channex)`, role: "system", type: "automation" },
            source: `Chat OTA ${chLabel} (Captura Automática)`
          });
          if (updRes?.ok) {
            handledViaOfficialUpdater = true;
            if (updRes.whatsappDispatched) whatsappDispatched = true;
          } else if (updRes?.code === "TELEFONE_SEM_WHATSAPP") {
            registeredWithoutWhatsApp = true;
          }
        } catch (updErr) {
          console.warn(`[Channex Chat Phone] Erro no updateGuestPhoneAndResendInstructions (${resItem.code}):`, updErr?.message || updErr);
        }
      }

      if (!handledViaOfficialUpdater) {
        if (registeredWithoutWhatsApp) {
          // Não sobrescreve `guestPhone` com número sem WhatsApp ativo — preserva como contato alternativo
          // para não bloquear a captura automática caso o hóspede informe outro número com WhatsApp depois.
          resItem.contactPhoneFallback = extracted.normalized;
          resItem.guestPhoneHasNoWhatsApp = true;
          resItem.updatedAt = nowIso;
          if (!Array.isArray(resItem.auditLogs)) resItem.auditLogs = [];
          resItem.auditLogs.unshift({
            id: `log_ota_phone_nowa_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            action: "OTA_CHAT_PHONE_WITHOUT_WHATSAPP",
            timestamp: nowIso,
            actor: { name: `Chat ${chLabel} (Channex)`, role: "system", type: "automation" },
            source: `Chat OTA ${chLabel}`,
            description: `Telefone (${extracted.display}) capturado no chat ${chLabel}, porém sem conta WhatsApp ativa identificada (salvo em contactPhoneFallback aguardando número com WhatsApp).`
          });
        } else {
          const oldPhone = String(resItem.guestPhone || "").trim();
          resItem.guestPhone = extracted.normalized;
          resItem.whatsappPhone = extracted.normalized;
          resItem.guestPhoneHasNoWhatsApp = false;
          resItem.guestPhoneUpdatedAt = nowIso;
          resItem.updatedAt = nowIso;
          if (!Array.isArray(resItem.guests)) resItem.guests = [];
          const prevG0 = resItem.guests[0] || {};
          resItem.guests[0] = {
            ...prevG0,
            index: 1,
            isMain: true,
            name: prevG0.name || resItem.guestName || "Hóspede",
            phone: extracted.normalized,
            whatsapp: extracted.normalized
          };

          if (Array.isArray(db.guests) && resItem.guestId != null) {
            const crmG = db.guests.find((g) => g && String(g.id) === String(resItem.guestId));
            if (crmG) {
              crmG.phone = extracted.normalized;
              crmG.whatsapp = extracted.normalized;
              crmG.updatedAt = nowIso;
            }
          }

          if (!Array.isArray(resItem.auditLogs)) resItem.auditLogs = [];
          resItem.auditLogs.unshift({
            id: `log_ota_phone_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            action: "OTA_CHAT_PHONE_CAPTURED",
            timestamp: nowIso,
            actor: { name: `Chat ${chLabel} (Channex)`, role: "system", type: "automation" },
            source: `Chat OTA ${chLabel}`,
            description: `Telefone/WhatsApp (${extracted.display}) capturado automaticamente no chat ${chLabel} (anterior: ${oldPhone || "vazio"}).`
          });

          if (triggerImmediateFn) {
            try {
              await Promise.resolve(
                triggerImmediateFn(db, saveDbFn, "reservation_created", { ...resItem, _forceInitialWelcome: true }, resolvedBaseUrl)
              );
              whatsappDispatched = true;
            } catch (waErr) {
              console.warn(`[Channex Chat Phone] Aviso ao disparar régua WhatsApp (${resItem.code}):`, waErr?.message || waErr);
            }
          }
        }
      } else {
        resItem.guestPhoneHasNoWhatsApp = false;
      }

      resItem.otaChatPhoneCapturedAt = nowIso;
      if (!resItem.vehicle?.plate && typeof globalThis.consumePendingVehicleForPhone === "function") {
        try {
          const pendingVehChat = globalThis.consumePendingVehicleForPhone(db, extracted.normalized, {
            guestId: resItem.guestId || null,
            guestName: resItem.guestName || ""
          });
          if (pendingVehChat?.plate) {
            resItem.vehicle = { ...pendingVehChat, updatedAt: nowIso };
            resItem.vehiclePlate = pendingVehChat.plate;
            resItem.vehicleBrand = pendingVehChat.brand || "";
            resItem.vehicleModel = pendingVehChat.model || "";
            resItem.vehicleColor = pendingVehChat.color || "";
            if (Array.isArray(resItem.guests) && resItem.guests[0]) {
              resItem.guests[0].vehicle = { ...resItem.vehicle };
            }
            if (typeof globalThis.triggerGarageEmailNotification === "function") {
              globalThis.triggerGarageEmailNotification(db, saveDbFn, resItem, resItem.vehicle, {
                trigger: "ota_chat_phone_pending_vehicle",
                source: `Chat OTA ${chLabel} (Veículo Pré-Capturado WhatsApp)`
              });
            }
          }
        } catch (_) {}
      }
      if (!handledViaOfficialUpdater && !registeredWithoutWhatsApp && resItem.pendingPetFeeDispatchNeeded) {
        try {
          await ensurePixAndDispatchPendingPetFeeForReservation(db, resItem, {
            baseUrl: resolvedBaseUrl,
            saveDatabase: saveDbFn,
            triggerImmediateWhatsApp: triggerImmediateFn
          });
        } catch (petErr) {
          console.warn(`[Channex Chat Phone] Aviso ao disparar Taxa Pet pendente (${resItem.code}):`, petErr?.message || petErr);
        }
      }
      if (!registeredWithoutWhatsApp) {
        resItem.otaChatPhoneConfirmedPhone = extracted.normalized;
      }
      updatedCodes.push(resItem.code);
    }
  }

  if (typeof saveDbFn === "function") {
    try {
      await Promise.resolve(saveDbFn("manual_ota_chat_phone_captured"));
    } catch (_) {}
  }

  // Envia confirmação educada no chat da OTA (idempotente por telefone + reserva)
  let otaReplySent = false;
  const hasExplicitMockSend = Boolean(
    deps.channexClient &&
    (typeof deps.channexClient.sendBookingMessage === "function" || typeof deps.channexClient.sendThreadMessage === "function") &&
    !(deps.channexClient instanceof ChannexClient)
  );
  const clientHasLiveOrLocalEndpoint = Boolean(
    deps.channexClient instanceof ChannexClient &&
    (deps.channexClient.apiKey || getChannexConfig(db)?.apiKey) &&
    (process.env.NODE_ENV !== "test" || String(deps.channexClient.baseUrl || "").includes("127.0.0.1"))
  );
  const canUseDefaultClient = Boolean(
    !deps.channexClient &&
    process.env.NODE_ENV !== "test" &&
    (CHANNEX_UUID_RE.test(bookingId) || CHANNEX_UUID_RE.test(threadId)) &&
    Boolean(getChannexConfig(db)?.apiKey)
  );

  if (deps.skipOtaChatReply !== true && (hasExplicitMockSend || clientHasLiveOrLocalEndpoint || canUseDefaultClient)) {
    const client = (hasExplicitMockSend || clientHasLiveOrLocalEndpoint) ? deps.channexClient : new ChannexClient({ db });
    const reqTokenReply = String(primary.requesterPortalToken || "").trim();
    const pkgFlatsCountReply = Math.max(
      matchedReservations.length,
      Number(primary.packageActiveFlats || primary.packageTotalFlats) || matchedReservations.length
    );
    const replyLines = isMultiFlatPkg && pkgCodeMatched
      ? [
          `✅ Obrigado! Cadastramos seu telefone (${extracted.display}) no Pacote ${pkgCodeMatched} (${pkgFlatsCountReply} flats)${whatsappDispatched ? " e enviamos o link de gestão e identificação dos hóspedes pelo WhatsApp" : ""}.`,
          ``,
          `⚠️ Lembrando: é obrigatório identificar o hóspede de cada flat pelo link abaixo para liberar a portaria 24h e disparar as instruções individuais (sem valores financeiros para terceiros):`,
          `🔗 ${resolvedBaseUrl}/solicitante/${encodeURIComponent(pkgCodeMatched)}${reqTokenReply ? `?t=${encodeURIComponent(reqTokenReply)}` : ""}#hospedes`
        ]
      : registeredWithoutWhatsApp
        ? [
            `Recebemos o número informado (${extracted.display}) para a reserva ${primary.code}, porém não identificamos uma conta ativa de WhatsApp vinculada a ele.`,
            ``,
            `📱 Se você tiver outro número com WhatsApp, basta responder por aqui que já enviaremos suas instruções e o link na hora!`,
            ``,
            `⚠️ Enquanto isso, você já pode preencher seu Pré-Check-in Digital obrigatório (para liberar sua entrada na portaria 24h e receber os dados do flat e acesso) diretamente pelo link abaixo:`,
            `🔗 ${resolvedBaseUrl}/pre-checkin/${primary.code}`
          ]
        : [
            `✅ Obrigado! Cadastramos seu telefone (${extracted.display}) na reserva ${primary.code}${whatsappDispatched ? " e enviamos o link do Pré-Check-in Digital pelo WhatsApp" : ""}.`,
            ``,
            `⚠️ Lembrando: o preenchimento do Pré-Check-in Digital é obrigatório para liberar sua entrada na portaria 24h e receber todas as instruções de chegada (flat, acesso e Wi-Fi):`,
            `🔗 ${resolvedBaseUrl}/pre-checkin/${primary.code}`
          ];
    const replyBody = replyLines.join("\n");
    try {
      if (bookingId && typeof client.sendBookingMessage === "function") {
        await client.sendBookingMessage(bookingId, replyBody);
        otaReplySent = true;
      } else if (threadId && typeof client.sendThreadMessage === "function") {
        await client.sendThreadMessage(threadId, replyBody);
        otaReplySent = true;
      }
    } catch (replyErr) {
      if (threadId && typeof client.sendThreadMessage === "function") {
        try {
          await client.sendThreadMessage(threadId, replyBody);
          otaReplySent = true;
        } catch (threadReplyErr) {
          console.warn(
            `[Channex Chat Phone] Aviso ao responder confirmação no chat OTA (${bookingId || threadId}):`,
            threadReplyErr?.message || threadReplyErr
          );
        }
      } else {
        console.warn(`[Channex Chat Phone] Aviso ao responder confirmação no chat OTA (${bookingId}):`, replyErr?.message || replyErr);
      }
    }
  }

  return {
    handled: true,
    updated: true,
    bookingId: bookingId || null,
    threadId: threadId || null,
    reservationCode: primary.code,
    packageCode: pkgCodeMatched || null,
    updatedCodes,
    phone: extracted.normalized,
    displayPhone: extracted.display,
    whatsappDispatched,
    registeredWithoutWhatsApp,
    otaReplySent
  };
}

let inFlightOtaChatSyncPromise = null;

/**
 * Varre ativamente as mensagens do chat OTA (Airbnb / Booking.com) via Channex Messages API
 * para reservas ativas/futuras que ainda estejam sem telefone/WhatsApp cadastrado.
 * Serve como rede de segurança automática caso um webhook `event: "message"` não seja entregue
 * (ex.: event_mask antigo sem `message`, `send_data: false`, reinício do servidor ou falha transitória).
 *
 * @param {object} [opts]
 * @returns {Promise<{ scannedBookings: number, capturedCount: number, results: Array<object>, skipped?: boolean, reason?: string }>}
 */
export async function syncPendingOtaChatPhones(opts = {}) {
  if (inFlightOtaChatSyncPromise && !opts.bookingIds?.length) {
    return inFlightOtaChatSyncPromise;
  }

  const run = async () => {
    const db = opts.db || (typeof global !== "undefined" && global.db ? global.db : null);
    if (!db || !Array.isArray(db.reservations)) {
      return { skipped: true, reason: "missing_db", scannedBookings: 0, capturedCount: 0, results: [] };
    }

    const mode = getIntegrationMode(db);
    if (mode === WBP_MODES.OFF && !opts.bypassSwitch) {
      return { skipped: true, reason: "integration_off", scannedBookings: 0, capturedCount: 0, results: [] };
    }

    const hasExplicitClient = Boolean(
      opts.channexClient &&
      (typeof opts.channexClient.getBookingMessages === "function" || typeof opts.channexClient.getThreadMessages === "function")
    );
    const chxCfg = getChannexConfig(db);
    if (!hasExplicitClient && !chxCfg?.apiKey) {
      return { skipped: true, reason: "missing_channex_api_key", scannedBookings: 0, capturedCount: 0, results: [] };
    }

    const client = hasExplicitClient ? opts.channexClient : new ChannexClient({ db });
    const reqOpts = { bypassSwitch: Boolean(opts.bypassSwitch), ...(chxCfg?.apiKey ? { apiKey: chxCfg.apiKey } : {}) };
    const cancelledSet = new Set(["cancelada", "cancelado", "cancelled", "expirada", "expired", "no_show"]);
    const todayIso = getBrasiliaTodayIso();
    const yesterdayIso = addDays(todayIso, -1);
    const explicitBookingIdSet = new Set(
      (Array.isArray(opts.bookingIds) ? opts.bookingIds : [])
        .map((id) => String(id || "").trim())
        .filter(Boolean)
    );
    const explicitThreadIdSet = new Set(
      (Array.isArray(opts.threadIds) ? opts.threadIds : [])
        .map((id) => String(id || "").trim())
        .filter(Boolean)
    );
    const hasExplicitFilter = explicitBookingIdSet.size > 0 || explicitThreadIdSet.size > 0;

    // Agrupa reservas elegíveis por channexBookingId (ou otaMessageThreadId)
    const bookingGroups = new Map();
    for (const r of db.reservations) {
      if (!r) continue;
      const st = String(r.status || "").toLowerCase().trim();
      if (cancelledSet.has(st)) continue;

      const chxBid = String(r.channexBookingId || "").trim();
      const thId = String(r.otaMessageThreadId || "").trim();
      if (!chxBid && !thId) continue;

      const matchesExplicit =
        (chxBid && explicitBookingIdSet.has(chxBid)) ||
        (thId && explicitThreadIdSet.has(thId));
      if (hasExplicitFilter && !matchesExplicit) continue;

      // Sem filtro explícito, só consulta reservas com UUID válido (ou client mockado) e checkout >= ontem
      if (!hasExplicitFilter) {
        if (!hasExplicitClient && chxBid && !CHANNEX_UUID_RE.test(chxBid)) continue;
        const co = String(r.checkoutDate || "").slice(0, 10);
        if (co && co < yesterdayIso) continue;
      }

      const groupKey = chxBid || `thread:${thId}`;
      if (!bookingGroups.has(groupKey)) {
        bookingGroups.set(groupKey, { bookingId: chxBid, threadId: thId, reservations: [], latestTs: 0 });
      }
      const grp = bookingGroups.get(groupKey);
      grp.reservations.push(r);
      if (!grp.threadId && thId) grp.threadId = thId;
      const ts = new Date(r.updatedAt || r.createdAt || 0).getTime();
      if (Number.isFinite(ts) && ts > grp.latestTs) grp.latestTs = ts;
    }

    // Filtra apenas reservas que ainda NÃO possuem telefone válido cadastrado (exceto se forceCheck=true)
    const pendingTargets = [];
    for (const grp of bookingGroups.values()) {
      const primary = grp.reservations[0];
      const pkgCode = String(primary?.packageCode || primary?.packageId || "").trim().toUpperCase();
      const isMultiFlatPkg = Boolean(grp.reservations.length > 1 || (pkgCode && /^PKG-/i.test(pkgCode)));
      const alreadyHasPhone = isMultiFlatPkg
        ? grp.reservations.some((r) =>
            isUsableGuestPhoneDigits(r.requesterPhone || r.requesterInfo?.whatsapp || r.requesterInfo?.phone)
          )
        : grp.reservations.every((r) => isUsableGuestPhoneDigits(r.guestPhone));

      if (alreadyHasPhone && !opts.forceCheck) continue;
      pendingTargets.push(grp);
    }

    pendingTargets.sort((a, b) => b.latestTs - a.latestTs);
    const maxBookings = Math.max(1, Math.min(50, Number(opts.maxBookings || 20)));
    const targetsToScan = pendingTargets.slice(0, maxBookings);

    // Opcionalmente consulta `/message_threads` para descobrir threads recentes cujo booking ainda não tinha threadId
    const threadIdByBookingFromApi = new Map();
    if (opts.includeThreadsScan && typeof client.listMessageThreads === "function" && targetsToScan.length > 0) {
      try {
        const propId = chxCfg?.propertyId || client?.propertyId || "";
        const threadsRes = await client.listMessageThreads(propId, { ...reqOpts, limit: 30 });
        for (const t of Array.isArray(threadsRes?.data) ? threadsRes.data : []) {
          const tId = String(t?.id || "").trim();
          const bId = String(t?.relationships?.booking?.data?.id || "").trim();
          if (tId && bId) {
            threadIdByBookingFromApi.set(bId, tId);
          }
        }
      } catch (tErr) {
        if (tErr?.status === 403 || tErr?.code === "forbidden") {
          return { skipped: true, reason: "messages_app_not_installed", scannedBookings: 0, capturedCount: 0, results: [] };
        }
      }
    }

    const excludePhonesBase = [
      db?.settings?.hotelWhatsappDisplay,
      db?.settings?.hotelPhone,
      db?.settings?.adminPhone,
      db?.zapiConfig?.adminPhone,
      "(22) 99712-4021"
    ].filter(Boolean);

    const results = [];
    let scannedBookings = 0;
    let capturedCount = 0;

    for (const target of targetsToScan) {
      const bookingId = target.bookingId;
      const threadId = target.threadId || (bookingId ? threadIdByBookingFromApi.get(bookingId) || "" : "");
      scannedBookings++;

      let msgRes = null;
      try {
        if (bookingId && typeof client.getBookingMessages === "function") {
          msgRes = await client.getBookingMessages(bookingId, reqOpts);
        } else if (threadId && typeof client.getThreadMessages === "function") {
          msgRes = await client.getThreadMessages(threadId, reqOpts);
        }
      } catch (err) {
        if (err?.status === 403 || err?.code === "forbidden") {
          return {
            skipped: true,
            reason: "messages_app_not_installed",
            scannedBookings,
            capturedCount,
            results
          };
        }
        // Fallback para thread messages se booking messages falhar com 404/422 mas temos threadId
        if (threadId && typeof client.getThreadMessages === "function") {
          try {
            msgRes = await client.getThreadMessages(threadId, reqOpts);
          } catch (_) {
            continue;
          }
        } else {
          continue;
        }
      }

      const rawMsgs = Array.isArray(msgRes?.data) ? msgRes.data : [];
      if (rawMsgs.length === 0) continue;

      // Extrai e ordena mensagens do hóspede da mais recente para a mais antiga
      const guestMessages = [];
      let discoveredThreadId = threadId;
      for (const m of rawMsgs) {
        const attrs = m?.attributes || m || {};
        const relThreadId = String(m?.relationships?.message_thread?.data?.id || attrs.message_thread_id || "").trim();
        if (relThreadId && !discoveredThreadId) discoveredThreadId = relThreadId;
        const sender = String(attrs.sender || "").toLowerCase().trim();
        if (sender !== "guest" && sender !== "customer" && sender !== "traveler") continue;
        const text = String(attrs.message || attrs.body || attrs.text || "").trim();
        if (!text) continue;
        const insertedAt = attrs.inserted_at || attrs.created_at || "";
        const tsMs = insertedAt ? new Date(insertedAt).getTime() : 0;
        guestMessages.push({
          id: String(m?.id || attrs.id || "").trim(),
          text,
          sender,
          threadId: relThreadId || discoveredThreadId,
          insertedAt,
          tsMs: Number.isFinite(tsMs) ? tsMs : 0
        });
      }

      if (discoveredThreadId) {
        for (const r of target.reservations) {
          if (!r.otaMessageThreadId) r.otaMessageThreadId = discoveredThreadId;
        }
      }
      if (guestMessages.length === 0) continue;

      guestMessages.sort((a, b) => b.tsMs - a.tsMs);

      const reservationCodes = target.reservations.flatMap((r) => [
        r.code,
        r.reservationCode,
        r.packageCode,
        r.packageId,
        r.otaReservationCode,
        r.ota_reservation_code,
        r.externalOrderId,
        r.parentExternalOrderId
      ]).filter(Boolean);

      // 1. Procura telefone válido na mensagem individual mais recente do hóspede
      let chosenMsg = null;
      for (const gm of guestMessages) {
        const ext = extractValidPhoneFromOtaChatMessage(gm.text, {
          excludePhones: excludePhonesBase,
          reservationCodes
        });
        if (ext) {
          chosenMsg = { ...gm, syntheticText: gm.text };
          break;
        }
      }

      // 2. Fallback: se o hóspede mandou DDD em uma mensagem e o número na seguinte (dentro de 10 min)
      if (!chosenMsg && guestMessages.length >= 2) {
        for (let i = 0; i < guestMessages.length - 1; i++) {
          const newer = guestMessages[i];
          const older = guestMessages[i + 1];
          const diffMs = newer.tsMs && older.tsMs ? Math.abs(newer.tsMs - older.tsMs) : 0;
          if (diffMs > 10 * 60 * 1000) continue;
          const combinedText = `${older.text} ${newer.text}`;
          const ext = extractValidPhoneFromOtaChatMessage(combinedText, {
            excludePhones: excludePhonesBase,
            reservationCodes
          });
          if (ext) {
            chosenMsg = { ...newer, syntheticText: combinedText };
            break;
          }
        }
      }

      if (!chosenMsg) continue;

      const chatRes = await processIncomingOtaChatMessage(
        {
          event: "message",
          payload: {
            id: chosenMsg.id || `poll_${Date.now()}`,
            booking_id: bookingId || null,
            message_thread_id: chosenMsg.threadId || discoveredThreadId || null,
            sender: chosenMsg.sender || "guest",
            message: chosenMsg.syntheticText
          }
        },
        {
          db,
          channexClient: client,
          saveDatabase: opts.saveDatabase,
          triggerImmediateWhatsApp: opts.triggerImmediateWhatsApp,
          updateGuestPhoneAndResendInstructions: opts.updateGuestPhoneAndResendInstructions,
          dispatchPackagePreReservationCreated: opts.dispatchPackagePreReservationCreated,
          baseUrl: opts.baseUrl || db?.settings?.baseUrl || "",
          skipOtaChatReply: opts.skipOtaChatReply
        }
      );

      if (chatRes?.handled && chatRes?.updated) {
        capturedCount++;
        results.push(chatRes);
      }
    }

    return {
      scannedBookings,
      pendingCount: pendingTargets.length,
      capturedCount,
      results
    };
  };

  if (opts.bookingIds?.length) {
    return run();
  }

  inFlightOtaChatSyncPromise = run().finally(() => {
    inFlightOtaChatSyncPromise = null;
  });
  return inFlightOtaChatSyncPromise;
}

/**
 * Adds integer days to a YYYY-MM-DD date string.
 * @param {string} dateStr
 * @param {number} days
 * @returns {string}
 */
export function addDays(dateStr, days) {
  const d = new Date(dateStr + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().substring(0, 10);
}

/**
 * Strips all CVV/CVC/security_code fields deeply and recursively in memory.
 * PCI DSS Requirement R6.
 *
 * @param {any} obj
 * @returns {any}
 */
export function stripCvvDeep(obj) {
  if (!obj || typeof obj !== "object") return obj;
  if (Array.isArray(obj)) return obj.map(stripCvvDeep);

  const clean = {};
  for (const [key, value] of Object.entries(obj)) {
    if (/^(card_?)?(cv[vc2]|security_code|securitycode)$/i.test(key)) {
      continue;
    }
    clean[key] = stripCvvDeep(value);
  }
  return clean;
}

/**
 * Detects card brand from PAN digits or Channex card_type code.
 * @param {string} panOrType
 * @returns {string}
 */
export function detectCardBrand(panOrType) {
  if (!panOrType) return "Desconhecida";
  const upper = String(panOrType).trim().toUpperCase();
  if (upper === "VI" || upper === "VISA") return "Visa";
  if (upper === "MC" || upper === "MASTERCARD") return "Mastercard";
  if (upper === "AX" || upper === "AMEX") return "Amex";
  if (upper === "DS" || upper === "DISCOVER") return "Discover";
  if (upper === "JC" || upper === "JCB") return "JCB";
  if (upper === "DN" || upper === "DINERS") return "Diners";
  if (upper === "ELO") return "Elo";

  const clean = String(panOrType).replace(/\D/g, "");
  if (/^4/.test(clean)) return "Visa";
  if (/^(5[1-5]|2[2-7])/.test(clean)) return "Mastercard";
  if (/^3[47]/.test(clean)) return "Amex";
  if (/^(6011|65|64[4-9])/.test(clean)) return "Discover";
  if (/^(4011|438935|451416|4576|504175|506699|5067|509|627780|636297|636368|650|6516|6550)/.test(clean)) return "Elo";
  if (/^(30[0-5]|36|38)/.test(clean)) return "Diners";
  if (/^(352[89]|35[3-8][0-9])/.test(clean)) return "JCB";
  if (/^(606282|3841)/.test(clean)) return "Hipercard";
  return "Desconhecida";
}

/**
 * Masks PAN to last 4 digits.
 * @param {string} pan
 * @returns {string}
 */
export function maskPan(pan) {
  if (!pan) return "";
  const clean = String(pan).replace(/\D/g, "");
  if (clean.length < 4) return "****";
  const last4 = clean.slice(-4);
  return `**** **** **** ${last4}`;
}

/**
 * Deep masks any full card number / PAN field in nested objects.
 * @param {any} obj
 * @returns {any}
 */
export function maskPanDeep(obj) {
  if (!obj || typeof obj !== "object") return obj;
  if (Array.isArray(obj)) return obj.map(maskPanDeep);

  const clean = {};
  for (const [key, value] of Object.entries(obj)) {
    if (/^(card_?number|cardNumber|pan)$/i.test(key) && typeof value === "string") {
      clean[key] = maskPan(value);
    } else {
      clean[key] = maskPanDeep(value);
    }
  }
  return clean;
}

/**
 * Resolves default OTA commission percentage (decimal) dynamically by channel & Booking Hotel ID:
 * - Booking Canal #1 (13017905 Sem Café): 0.15
 * - Booking Canal #2 (7534145 Com Café): 0.18
 * - Airbnb Brasil Host-Only (16% + IVA): 0.1821
 * - Expedia: 0.18
 *
 * @param {object} db
 * @param {string} channel
 * @param {object} [ctx]
 * @returns {number}
 */
export function resolveOtaDefaultCommissionPct(db, channel, { hotelId = null, channelId = null, includeBreakfast = false } = {}) {
  const toDec = (v) => {
    const n = Number(v);
    if (!Number.isFinite(n) || n <= 0) return null;
    const dec = n >= 1 ? n / 100 : n;
    return dec > 0 && dec < 1 ? dec : null;
  };
  const ch = String(channel || "").toLowerCase().trim();
  const hId = hotelId != null ? String(hotelId).trim() : "";
  const chId = channelId != null ? String(channelId).trim() : "";
  const chxCfg = getChannexConfig(db);
  const tar = db?.tariffSettings || {};
  const markups = tar.channelMarkups || {};

  // Explicit Booking Hotel ID / Channex Channel ID resolution
  if (hId === "13017905" || (chId && chxCfg.bookingSemCafeChannelId && chId === String(chxCfg.bookingSemCafeChannelId))) {
    return (
      toDec(tar.bookingSemCafeCommissionPct) ??
      toDec(markups?.booking?.commissionPct) ??
      0.15
    );
  }
  if (hId === "7534145" || (chId && chxCfg.bookingComCafeChannelId && chId === String(chxCfg.bookingComCafeChannelId))) {
    return (
      toDec(tar.bookingComCafeCommissionPct) ??
      toDec(markups?.booking_com_cafe?.commissionPct) ??
      0.18
    );
  }

  if (ch === "airbnb") {
    return toDec(tar.airbnbCommissionPct) ?? toDec(markups?.airbnb?.commissionPct) ?? 0.1821;
  }
  if (ch === "booking") {
    if (includeBreakfast) {
      return (
        toDec(tar.bookingComCafeCommissionPct) ??
        toDec(markups?.booking_com_cafe?.commissionPct) ??
        0.18
      );
    }
    return (
      toDec(tar.bookingSemCafeCommissionPct) ??
      toDec(markups?.booking?.commissionPct) ??
      0.15
    );
  }
  if (ch === "expedia") {
    return toDec(markups?.expedia?.commissionPct) ?? 0.18;
  }
  return toDec(markups?.[ch]?.commissionPct) ?? 0.15;
}

/**
 * Unwraps a Channex webhook envelope `{ event, property_id, payload: { ... } }` if present,
 * preserving the outer event name for cancellation/modification fallback inference.
 * @param {object} rawPayload
 * @returns {{ unwrapped: object, webhookEvent: string }}
 */
function unwrapChannexWebhookEnvelope(rawPayload) {
  if (!rawPayload || typeof rawPayload !== "object") {
    return { unwrapped: rawPayload, webhookEvent: "" };
  }
  const outerEvent = String(rawPayload._webhookEvent || rawPayload.event || "").toLowerCase().trim();
  const hasPayloadObj =
    rawPayload.payload &&
    typeof rawPayload.payload === "object" &&
    !Array.isArray(rawPayload.payload);
  if (hasPayloadObj) {
    const inner = rawPayload.payload;
    const looksLikeChannexInner = Boolean(
      outerEvent ||
      inner.data ||
      inner.attributes ||
      inner.type === "booking_revision" ||
      inner.type === "booking" ||
      inner.rooms ||
      inner.arrival_date ||
      inner.ota_reservation_code ||
      inner.ota_name ||
      inner.booking_id ||
      inner.revision_id
    );
    if (looksLikeChannexInner) {
      const innerEvent = String(inner._webhookEvent || inner.event || "").toLowerCase().trim();
      return {
        unwrapped: inner,
        webhookEvent: outerEvent || innerEvent
      };
    }
  }
  return {
    unwrapped: rawPayload,
    webhookEvent: outerEvent
  };
}

/**
 * Checks whether a raw payload is a Channex v1 booking_revision or booking object
 * (including raw Channex webhook envelopes `{ event, payload }`).
 * @param {object} rawPayload
 * @returns {boolean}
 */
export function isChannexPayload(rawPayload) {
  if (!rawPayload || typeof rawPayload !== "object") return false;
  const { unwrapped, webhookEvent } = unwrapChannexWebhookEnvelope(rawPayload);
  const candidate = unwrapped?.data || unwrapped;
  if (!candidate || typeof candidate !== "object") return false;
  const attrs = candidate.attributes || candidate;
  const isChxBookingEvent =
    webhookEvent === "booking" ||
    webhookEvent === "booking_new" ||
    webhookEvent === "booking_modification" ||
    webhookEvent === "booking_cancellation" ||
    webhookEvent === "booking_unmapped_room" ||
    webhookEvent === "booking_unmapped_rate";
  return Boolean(
    candidate.type === "booking_revision" ||
    candidate.type === "booking" ||
    attrs.ota_reservation_code ||
    attrs.ota_name ||
    (attrs.arrival_date && attrs.departure_date && Array.isArray(attrs.rooms)) ||
    (isChxBookingEvent && (attrs.booking_id || attrs.revision_id || attrs.unique_id || attrs.id))
  );
}

/**
 * Normalizes a Channex.io v1 `booking_revision` or `booking` payload into the canonical Guest-Flow-Manager format.
 *
 * @param {object} rawPayload
 * @param {object} [db]
 * @returns {object}
 */
/**
 * Resolve de forma abrangente ocupação (adultos, crianças, bebês, total de hóspedes) e pets
 * a partir de um quarto/revisão do Channex (incluindo `occupancy`, `raw_message` do Airbnb,
 * `notes` técnicas antes da limpeza e lista `guests` do quarto).
 */
export function resolveChannexOccupancyAndPets(room = {}, attrs = {}, roomGuests = [], otaCharges = []) {
  const safeInt = (val) => {
    if (val === undefined || val === null || val === "" || typeof val === "boolean" || typeof val === "object") return null;
    const n = Number(val);
    return Number.isFinite(n) && n >= 0 ? Math.floor(n) : null;
  };
  const maxNonNull = (...vals) => {
    let best = null;
    for (const v of vals) {
      if (v !== null && v !== undefined && Number.isFinite(v)) {
        best = best === null ? v : Math.max(best, v);
      }
    }
    return best;
  };
  const extractGuestArrayUniqueCount = (arr) => {
    if (!Array.isArray(arr) || arr.length === 0) return 0;
    const names = new Set();
    let nonEmptyObjects = 0;
    for (const g of arr) {
      if (typeof g === "string") {
        const s = g.trim().toLowerCase();
        if (s) {
          names.add(s);
          nonEmptyObjects++;
        }
        continue;
      }
      if (!g || typeof g !== "object") continue;
      const nm = String(
        g.fullName ||
        g.full_name ||
        `${g.firstName || g.first_name || g.name || ""} ${g.lastName || g.last_name || g.surname || ""}`
      )
        .trim()
        .toLowerCase();
      if (nm) {
        names.add(nm);
        nonEmptyObjects++;
      } else if (Object.keys(g).length > 0) {
        nonEmptyObjects++;
      }
    }
    return names.size > 0 ? names.size : nonEmptyObjects;
  };

  const rawSource =
    attrs?.raw_message ??
    room?.raw_message ??
    attrs?.meta?.raw_message ??
    room?.meta?.raw_message ??
    null;
  const rawMessageMasked = typeof rawSource === "string" && /^\*+$/.test(rawSource.trim());
  const rawMsgStr = typeof rawSource === "string" && !rawMessageMasked ? rawSource.trim() : "";
  const hasRawMessage = Boolean(
    !rawMessageMasked &&
    ((rawSource && typeof rawSource === "object") || rawMsgStr.length > 0)
  );

  let rawMsg = rawMessageMasked ? null : rawSource;
  let rawJsonParsed = Boolean(rawMsg && typeof rawMsg === "object");
  if (typeof rawMsg === "string") {
    let candidate = rawMsg.trim();
    for (let pass = 0; pass < 2; pass++) {
      if (typeof candidate !== "string") break;
      const trimmed = candidate.trim();
      if (!trimmed || (!trimmed.startsWith("{") && !trimmed.startsWith("[") && !trimmed.startsWith('"'))) {
        break;
      }
      try {
        candidate = JSON.parse(trimmed);
      } catch (_) {
        break;
      }
    }
    if (candidate && typeof candidate === "object") {
      rawMsg = candidate;
      rawJsonParsed = true;
    } else {
      rawMsg = null;
    }
  }

  // Deep recursive walk on rawMsg + meta (skipping listing/capacity subtrees so person_capacity/max_guests/guests_included never leak)
  const SKIP_SUBTREE_RE = /^(?:listing|listings|property|room_type|roomType|rate_plan|ratePlan|pricing_settings|pricingSettings|availability_settings|availabilitySettings|capacity|host|payout|fee|fees|taxes|cancellation|policy|policies)$/i;
  const rawExtracted = {
    adults: null,
    children: null,
    infants: null,
    pets: null,
    totalGuests: null,
    extraGuestFee: 0
  };
  const visitedNodes = new WeakSet();
  const inspectRawNode = (node, depth = 0, parentKey = "") => {
    if (!node || typeof node !== "object" || depth > 6) return;
    if (visitedNodes.has(node)) return;
    visitedNodes.add(node);
    if (Array.isArray(node)) {
      for (const item of node) {
        if (item && typeof item === "object") inspectRawNode(item, depth + 1, parentKey);
      }
      return;
    }

    rawExtracted.adults = maxNonNull(
      rawExtracted.adults,
      safeInt(node.number_of_adults),
      safeInt(node.adults),
      safeInt(node.adult_count),
      safeInt(node.adults_count),
      safeInt(node.num_adults),
      safeInt(node.adultCount)
    );
    rawExtracted.children = maxNonNull(
      rawExtracted.children,
      safeInt(node.number_of_children),
      safeInt(node.children),
      safeInt(node.child_count),
      safeInt(node.children_count),
      safeInt(node.num_children),
      safeInt(node.childCount),
      parentKey.toLowerCase() === "occupancy" && Array.isArray(node.ages) && node.ages.length > 0
        ? node.ages.length
        : null
    );
    rawExtracted.infants = maxNonNull(
      rawExtracted.infants,
      safeInt(node.number_of_infants),
      safeInt(node.infants),
      safeInt(node.infant_count),
      safeInt(node.infants_count),
      safeInt(node.num_infants),
      safeInt(node.infantCount)
    );
    rawExtracted.pets = maxNonNull(
      rawExtracted.pets,
      safeInt(node.number_of_pets),
      safeInt(node.pets),
      safeInt(node.pet_count),
      safeInt(node.pets_count),
      safeInt(node.num_pets),
      safeInt(node.petCount)
    );
    rawExtracted.totalGuests = maxNonNull(
      rawExtracted.totalGuests,
      safeInt(node.number_of_guests),
      safeInt(node.guests_count),
      safeInt(node.guest_count),
      safeInt(node.total_guests),
      safeInt(node.num_guests),
      safeInt(node.guestCount),
      safeInt(node.pax),
      safeInt(node.guests),
      Array.isArray(node.guests) && node.guests.length > 0 ? extractGuestArrayUniqueCount(node.guests) : null
    );

    const extraFeeCandidate =
      node.extra_guest_fee ??
      node.extra_person_fee ??
      node.listing_extra_guest_fee ??
      null;
    if (extraFeeCandidate !== null && extraFeeCandidate !== undefined && extraFeeCandidate !== "") {
      const feeNum = Number(String(extraFeeCandidate).replace(",", "."));
      if (Number.isFinite(feeNum) && feeNum > rawExtracted.extraGuestFee) {
        rawExtracted.extraGuestFee = feeNum;
      }
    }

    for (const [k, v] of Object.entries(node)) {
      if (!v || typeof v !== "object") continue;
      if (SKIP_SUBTREE_RE.test(k)) continue;
      inspectRawNode(v, depth + 1, k);
    }
  };

  if (rawMsg && typeof rawMsg === "object") {
    inspectRawNode(rawMsg, 0, "root");
  }
  if (attrs?.meta && typeof attrs.meta === "object") {
    inspectRawNode(attrs.meta, 0, "meta");
  }
  if (room?.meta && typeof room.meta === "object") {
    inspectRawNode(room.meta, 0, "room_meta");
  }

  // Regex fallback on raw_message string (XML, truncated JSON, escaped JSON, or key-value text)
  if (rawMsgStr) {
    const matchAllMaxInt = (str, rx) => {
      let best = null;
      let m;
      while ((m = rx.exec(str)) !== null) {
        const v = safeInt(m[1]);
        if (v !== null) best = best === null ? v : Math.max(best, v);
      }
      return best;
    };
    rawExtracted.adults = maxNonNull(
      rawExtracted.adults,
      matchAllMaxInt(rawMsgStr, /["'\\]*(?:number_of_adults|adult_count|adults_count|num_adults)["'\\]*\s*[:=]\s*["'\\]*(\d+)/gi),
      matchAllMaxInt(rawMsgStr, /<GuestCount\b[^>]*AgeQualifyingCode=["']10["'][^>]*Count=["'](\d+)["']/gi),
      matchAllMaxInt(rawMsgStr, /<(?:number_of_adults|adults)>(\d+)<\/(?:number_of_adults|adults)>/gi)
    );
    rawExtracted.children = maxNonNull(
      rawExtracted.children,
      matchAllMaxInt(rawMsgStr, /["'\\]*(?:number_of_children|child_count|children_count|num_children)["'\\]*\s*[:=]\s*["'\\]*(\d+)/gi),
      matchAllMaxInt(rawMsgStr, /<GuestCount\b[^>]*AgeQualifyingCode=["']8["'][^>]*Count=["'](\d+)["']/gi),
      matchAllMaxInt(rawMsgStr, /<(?:number_of_children|children)>(\d+)<\/(?:number_of_children|children)>/gi)
    );
    rawExtracted.infants = maxNonNull(
      rawExtracted.infants,
      matchAllMaxInt(rawMsgStr, /["'\\]*(?:number_of_infants|infant_count|infants_count|num_infants)["'\\]*\s*[:=]\s*["'\\]*(\d+)/gi),
      matchAllMaxInt(rawMsgStr, /<GuestCount\b[^>]*AgeQualifyingCode=["']7["'][^>]*Count=["'](\d+)["']/gi),
      matchAllMaxInt(rawMsgStr, /<(?:number_of_infants|infants)>(\d+)<\/(?:number_of_infants|infants)>/gi)
    );
    rawExtracted.pets = maxNonNull(
      rawExtracted.pets,
      matchAllMaxInt(rawMsgStr, /["'\\]*(?:number_of_pets|pet_count|pets_count|num_pets)["'\\]*\s*[:=]\s*["'\\]*(\d+)/gi),
      matchAllMaxInt(rawMsgStr, /<(?:number_of_pets|pets)>(\d+)<\/(?:number_of_pets|pets)>/gi)
    );
    rawExtracted.totalGuests = maxNonNull(
      rawExtracted.totalGuests,
      matchAllMaxInt(rawMsgStr, /["'\\]*(?:number_of_guests|guest_count|guests_count|total_guests|num_guests)["'\\]*\s*[:=]\s*["'\\]*(\d+)/gi),
      matchAllMaxInt(rawMsgStr, /<(?:number_of_guests|guests)>(\d+)<\/(?:number_of_guests|guests)>/gi)
    );
    if (!rawJsonParsed) {
      rawExtracted.adults = maxNonNull(
        rawExtracted.adults,
        matchAllMaxInt(rawMsgStr, /(?<![a-z_])["'\\]*adults["'\\]*\s*[:=]\s*["'\\]*(\d+)/gi)
      );
      rawExtracted.children = maxNonNull(
        rawExtracted.children,
        matchAllMaxInt(rawMsgStr, /(?<![a-z_])["'\\]*children["'\\]*\s*[:=]\s*["'\\]*(\d+)/gi)
      );
      rawExtracted.infants = maxNonNull(
        rawExtracted.infants,
        matchAllMaxInt(rawMsgStr, /(?<![a-z_])["'\\]*infants["'\\]*\s*[:=]\s*["'\\]*(\d+)/gi)
      );
      rawExtracted.totalGuests = maxNonNull(
        rawExtracted.totalGuests,
        matchAllMaxInt(rawMsgStr, /(?<![a-z_])["'\\]*guests["'\\]*\s*[:=]\s*["'\\]*(\d+)/gi)
      );
    }
  }

  const roomOcc = room?.occupancy && typeof room.occupancy === "object" ? room.occupancy : {};
  const attrsOcc = attrs?.occupancy && typeof attrs.occupancy === "object" ? attrs.occupancy : {};

  const combinedNotes = [attrs?.notes, room?.notes, attrs?.special_requests, room?.special_requests]
    .filter((s) => typeof s === "string" && s.trim() && !/^\*+$/.test(s.trim()))
    .join("\n");

  const matchNoteInt = (rx) => {
    const m = combinedNotes.match(rx);
    return m ? safeInt(m[1]) : null;
  };

  const notesAdults = matchNoteInt(/(?<![a-z_])(?:number[\s_]+of[\s_]+adults|adults?|adultos?)\s*[:=]\s*(\d+)/i);
  const notesChildren = matchNoteInt(/(?<![a-z_])(?:number[\s_]+of[\s_]+children|children|crian[cç]as?)\s*[:=]\s*(\d+)/i);
  const notesInfants = matchNoteInt(/(?<![a-z_])(?:number[\s_]+of[\s_]+infants|infants|beb[eê]s?)\s*[:=]\s*(\d+)/i);
  const notesTotalGuests = matchNoteInt(
    /(?<!max\s)(?<!included\s)(?<!extra\s)(?<![a-z_])(?:number[\s_]+of[\s_]+guests|total[\s_]+guests|guests?[\s_]+count|qtd(?:e)?\s+(?:de\s+)?h[oó]spedes|n[uú]mero\s+de\s+h[oó]spedes|guests|h[oó]spedes)\s*[:=]\s*(\d+)/i
  );
  const notesPets = matchNoteInt(/(?<![a-z_])(?:number[\s_]+of[\s_]+pets|pets|animais(?:\s+de\s+estima[cç][aã]o)?|cachorros?)\s*[:=]\s*(\d+)/i);
  const notesPetFeeVal = (() => {
    const m = combinedNotes.match(/pet\s*fee\s*[:=]\s*(?:r\$\s*|\$\s*)?(\d+(?:[.,]\d+)?)/i);
    if (!m) return 0;
    const n = Number(String(m[1]).replace(",", "."));
    return Number.isFinite(n) && n > 0 ? n : 0;
  })();
  const notesExtraGuestFeeVal = (() => {
    const m = combinedNotes.match(/extra\s*(?:guest|person)\s*fee\s*[:=]\s*(?:r\$\s*|\$\s*)?(\d+(?:[.,]\d+)?)/i);
    if (!m) return 0;
    const n = Number(String(m[1]).replace(",", "."));
    return Number.isFinite(n) && n > 0 ? n : 0;
  })();

  const occAdults = maxNonNull(safeInt(roomOcc.adults), safeInt(attrsOcc.adults));
  const occChildren = maxNonNull(
    safeInt(roomOcc.children),
    safeInt(attrsOcc.children),
    Array.isArray(roomOcc.ages) && roomOcc.ages.length > 0 ? roomOcc.ages.length : null,
    Array.isArray(attrsOcc.ages) && attrsOcc.ages.length > 0 ? attrsOcc.ages.length : null
  );
  const occInfants = maxNonNull(safeInt(roomOcc.infants), safeInt(attrsOcc.infants));
  const occPets = maxNonNull(safeInt(roomOcc.pets), safeInt(attrsOcc.pets));

  const rawAdults = rawExtracted.adults;
  const rawChildren = rawExtracted.children;
  const rawInfants = rawExtracted.infants;
  const rawPets = rawExtracted.pets;
  const rawTotalGuests = rawExtracted.totalGuests;

  const effectiveRoomGuestsList =
    Array.isArray(roomGuests) && roomGuests.length > 0
      ? roomGuests
      : (Array.isArray(room?.guests) ? room.guests : []);
  const namedRoomGuestsCount = extractGuestArrayUniqueCount(effectiveRoomGuestsList);

  const chargeList = Array.isArray(otaCharges) ? otaCharges : [];
  const hasPositiveExtraGuestCharge = Boolean(
    notesExtraGuestFeeVal > 0 ||
    rawExtracted.extraGuestFee > 0 ||
    chargeList.some(
      (c) =>
        c &&
        Number(c.amount) > 0 &&
        /extra[\s_-]*(?:guest|person)|h[oó]spede\s*extra|pessoa\s*extra/i.test(`${c.name || ""} ${c.type || ""}`)
    )
  );

  const hasAnyExplicitOccupancy =
    occAdults !== null || rawAdults !== null || notesAdults !== null ||
    occChildren !== null || rawChildren !== null || notesChildren !== null ||
    occInfants !== null || rawInfants !== null || notesInfants !== null ||
    rawTotalGuests !== null || notesTotalGuests !== null || namedRoomGuestsCount > 0;

  let adults = hasAnyExplicitOccupancy
    ? Math.max(occAdults ?? 0, rawAdults ?? 0, notesAdults ?? 0)
    : 2;
  const children = Math.max(occChildren ?? 0, rawChildren ?? 0, notesChildren ?? 0);
  const infants = Math.max(occInfants ?? 0, rawInfants ?? 0, notesInfants ?? 0);

  const explicitTotalCandidates = [
    rawTotalGuests ?? 0,
    notesTotalGuests ?? 0,
    namedRoomGuestsCount,
    hasPositiveExtraGuestCharge ? 2 : 0
  ];
  const maxExplicitTotal = Math.max(0, ...explicitTotalCandidates);
  const currentSum = adults + children + infants;
  if (maxExplicitTotal > currentSum) {
    adults += (maxExplicitTotal - currentSum);
  }
  if (adults <= 0 && children + infants <= 0) {
    adults = 1;
  }
  const guestCount = Math.max(1, adults + children + infants);

  const petCharges = chargeList.filter((c) => c && /pet|animal|cachorr|dog/i.test(`${c.name || ""} ${c.type || ""}`));
  const otaPetFeeInclusive = Number(
    petCharges.filter((c) => c.isInclusive).reduce((sum, c) => sum + (Number(c.amount) || 0), 0).toFixed(2)
  );
  const otaPetFeeExclusive = Number(
    petCharges.filter((c) => !c.isInclusive).reduce((sum, c) => sum + (Number(c.amount) || 0), 0).toFixed(2)
  );

  let petCount = Math.max(occPets ?? 0, rawPets ?? 0, notesPets ?? 0);
  const notesHasPetMention = /\b(?:bringing\s+(?:a\s+)?pet|with\s+(?:a\s+)?pet|trazendo\s+(?:um\s+)?pet|levando\s+(?:um\s+)?pet|com\s+pet)\b/i.test(combinedNotes);
  if (petCount === 0 && (otaPetFeeInclusive > 0 || otaPetFeeExclusive > 0 || notesPetFeeVal > 0 || notesHasPetMention)) {
    petCount = 1;
  }

  const occupancyMeta = {
    roomOcc: {
      adults: safeInt(roomOcc.adults),
      children: safeInt(roomOcc.children),
      infants: safeInt(roomOcc.infants)
    },
    attrsOcc: {
      adults: safeInt(attrsOcc.adults),
      children: safeInt(attrsOcc.children),
      infants: safeInt(attrsOcc.infants)
    },
    rawOcc: {
      adults: rawAdults,
      children: rawChildren,
      infants: rawInfants,
      totalGuests: rawTotalGuests
    },
    notesOcc: {
      adults: notesAdults,
      children: notesChildren,
      infants: notesInfants,
      totalGuests: notesTotalGuests
    },
    namedRoomGuestsCount,
    hasRawMessage,
    rawMessageMasked,
    hasPositiveExtraGuestCharge,
    resolved: { adults, children, infants, guestCount }
  };

  return {
    adults,
    children,
    infants,
    guestCount,
    hasPet: petCount > 0,
    petCount,
    otaPetFeeInclusive,
    otaPetFeeExclusive,
    occupancyMeta
  };
}

export function resolveCanonicalPetFeeForStay(db, petCount = 1, nights = 1) {
  const cleanCount = Math.max(1, Number(petCount) || 1);
  const cleanNights = Math.max(1, Number(nights) || 1);
  const unitFee = Number(
    db?.tariffSettings?.petFeeNet ??
    db?.tariffSettings?.petFee ??
    db?.siteConfig?.petPolicy?.feeAmount ??
    40
  );
  const safeUnit = Number.isFinite(unitFee) && unitFee > 0 ? unitFee : 40;
  const feeType = String(db?.siteConfig?.petPolicy?.feeType || "per_stay").toLowerCase().trim();
  const total = feeType === "per_night" ? safeUnit * cleanNights * cleanCount : safeUnit * cleanCount;
  return Number(total.toFixed(2));
}

export function applyAutoPendingPetFeeToReservation(db, reservation, {
  petCount = 1,
  nights = 1,
  otaPetFeeInclusive = 0,
  source = "ota_pet_auto"
} = {}) {
  if (!reservation) return { applied: false, amount: 0 };
  const cleanCount = Math.max(1, Number(petCount) || 1);
  const nowIso = new Date().toISOString();
  reservation.hasPet = true;
  reservation.petCount = cleanCount;

  // Marca tag "Pet" no hóspede do CRM se vinculado
  if (Array.isArray(db?.guests)) {
    const crmG = db.guests.find(
      (g) => g && ((reservation.guestId != null && String(g.id) === String(reservation.guestId)) || (reservation.guestPhone && g.phone && String(g.phone).replace(/\D/g, "").slice(-8) === String(reservation.guestPhone).replace(/\D/g, "").slice(-8)))
    );
    if (crmG) {
      crmG.hasPet = true;
      if (!Array.isArray(crmG.tags)) crmG.tags = [];
      if (!crmG.tags.includes("Pet")) crmG.tags.push("Pet");
    }
  }

  // Se a própria OTA já incluiu/cobrou a Taxa Pet no valor pago, registra apenas informativo sem cobrar em duplicidade
  if (Number(otaPetFeeInclusive) > 0.01) {
    reservation.petFee = Number(Number(otaPetFeeInclusive).toFixed(2));
    reservation.petFeeCollectedByOta = true;
    return { applied: false, alreadyIncludedInOta: true, amount: reservation.petFee };
  }

  if (!Array.isArray(reservation.charges)) reservation.charges = [];
  const existingPetCharge = reservation.charges.find(
    (c) => c && (String(c.type || "").toLowerCase() === "pet" || /\btaxa\s*pet\b/i.test(String(c.title || "")))
  );
  if (existingPetCharge && Number(existingPetCharge.amount) > 0.01) {
    reservation.petFee = Number(Number(existingPetCharge.amount).toFixed(2));
    return { applied: false, alreadyExists: true, amount: reservation.petFee };
  }

  const petFeeAmt = resolveCanonicalPetFeeForStay(db, cleanCount, nights);
  const chargeTitle = cleanCount > 1 ? `Taxa Pet (${cleanCount} cães)` : "Taxa Pet";
  const petChargeObj = {
    id: `charge_pet_${reservation.id || Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    type: "pet",
    title: chargeTitle,
    amount: petFeeAmt,
    notes: "Cobrança automática — reserva com Pet"
  };
  const oldChargesSnapshot = reservation.charges.map((c) => ({ ...c }));
  const oldTotalBefore = Number(reservation.totalAmount || 0);
  const oldPaidBefore = Number(reservation.paidAmount || 0);
  const oldPayStatusBefore = reservation.paymentStatus || (oldPaidBefore >= oldTotalBefore - 0.01 && oldTotalBefore > 0 ? "pago_total" : "pendente");

  reservation.charges.push(petChargeObj);
  reservation.petFee = petFeeAmt;
  reservation.totalAmount = Number((oldTotalBefore + petFeeAmt).toFixed(2));
  reservation.totalPrice = reservation.totalAmount;
  // Preserva estritamente o valor já pago na OTA, deixando a Taxa Pet como PENDENTE!
  reservation.paidAmount = oldPaidBefore;
  reservation.amountPaid = oldPaidBefore;
  const pendingAfter = Math.max(0, Number((reservation.totalAmount - oldPaidBefore).toFixed(2)));
  reservation.paymentStatus = oldPaidBefore > 0.01 ? "sinal_pago" : "pendente";
  if (oldPaidBefore > 0.01 && (!Array.isArray(reservation.payments) || reservation.payments.length === 0)) {
    const chLower = String(reservation.channel || "").toLowerCase();
    const otaMeth = chLower.includes("booking") ? "booking" : (chLower.includes("airbnb") ? "airbnb" : (reservation.paymentMethod || "pix"));
    reservation.payments = [{
      id: `pay_${Date.now()}_ota_base`,
      amount: oldPaidBefore,
      method: otaMeth,
      date: nowIso,
      notes: otaMeth === "booking" ? "Crédito original Booking.com" : (otaMeth === "airbnb" ? "Crédito original Airbnb" : "Pagamento inicial")
    }];
  }

  reservation.pendingStayExtension = {
    txid: reservation.pixTxId || null,
    pixCopiaECola: reservation.pixCopiaECola || "",
    amount: pendingAfter,
    extraNights: 0,
    addedDates: [],
    addedDailyRates: [],
    addedRatesTotal: 0,
    addedCharges: [{ id: petChargeObj.id, type: "pet", title: chargeTitle, amount: petFeeAmt }],
    addedChargesTotal: petFeeAmt,
    addedCleaningFee: 0,
    oldFlatId: reservation.flatId,
    oldFlatNumber: reservation.flatNumber,
    oldCheckinDate: reservation.checkinDate,
    oldCheckoutDate: reservation.checkoutDate,
    newCheckinDate: reservation.checkinDate,
    newCheckoutDate: reservation.checkoutDate,
    oldDailyRates: Array.isArray(reservation.dailyRates) ? reservation.dailyRates.map((d) => ({ ...d })) : [],
    oldCharges: oldChargesSnapshot,
    oldCleaningFee: Number(reservation.cleaningFee || 0),
    oldTotalAmount: oldTotalBefore,
    newTotalAmount: reservation.totalAmount,
    oldPaidAmount: oldPaidBefore,
    oldPaymentStatus: oldPayStatusBefore,
    oldChannel: reservation.channel || "",
    alreadyAppliedToReservation: true,
    isPreReservationHold: false,
    extensionHoldMode: "charge_only",
    expiresAt: null,
    changes: [{ field: "charges", label: chargeTitle, oldValue: "Sem Taxa Pet", newValue: `R$ ${petFeeAmt.toFixed(2).replace(".", ",")}` }],
    requestedAt: nowIso,
    updatedAt: nowIso,
    status: "pending_payment",
    source
  };
  reservation.pendingPetFeeDispatchNeeded = true;

  if (!Array.isArray(reservation.auditLogs)) reservation.auditLogs = [];
  reservation.auditLogs.unshift({
    id: `log_pet_auto_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    timestamp: nowIso,
    action: "AUTO_PET_FEE_ADDED",
    details: `${chargeTitle} (R$ ${petFeeAmt.toFixed(2)}) adicionada automaticamente como pendente (${source}).`
  });

  return { applied: true, amount: petFeeAmt, pendingAmount: pendingAfter, charge: petChargeObj };
}

export async function ensurePixAndDispatchPendingPetFeeForReservation(db, reservation, opts = {}) {
  if (!reservation) return { dispatched: false, reason: "no_reservation" };
  const totalAmt = Number(reservation.totalAmount || 0);
  const paidAmt = Number(reservation.paidAmount || 0);
  const pendingAmt = Math.max(0, Number((totalAmt - paidAmt).toFixed(2)));
  if (pendingAmt <= 0.01) {
    reservation.pendingPetFeeDispatchNeeded = false;
    return { dispatched: false, reason: "no_pending_balance" };
  }
  const phoneStr = String(reservation.guestPhone || reservation.whatsappPhone || "").trim();
  const emailStr = String(reservation.guestEmail || "").trim();
  if (!phoneStr && !emailStr) {
    reservation.pendingPetFeeDispatchNeeded = true;
    return { dispatched: false, reason: "no_guest_contact" };
  }

  const createPixFn =
    typeof opts.createInterPixCob === "function"
      ? opts.createInterPixCob
      : (typeof globalThis.createInterPixCob === "function" ? globalThis.createInterPixCob : null);
  const staticPixFn =
    typeof opts.generateStaticPixPayload === "function"
      ? opts.generateStaticPixPayload
      : (typeof globalThis.generateStaticPixPayload === "function" ? globalThis.generateStaticPixPayload : null);
  const triggerFn =
    typeof opts.triggerImmediateWhatsApp === "function"
      ? opts.triggerImmediateWhatsApp
      : (typeof globalThis.triggerImmediateWhatsApp === "function" ? globalThis.triggerImmediateWhatsApp : null);
  const saveDbFn =
    typeof opts.saveDatabase === "function"
      ? opts.saveDatabase
      : (typeof globalThis.saveDatabase === "function" ? globalThis.saveDatabase : null);

  // Garante PIX válido para o valor exato da Taxa Pet pendente
  const needsFreshPix = !reservation.pixCopiaECola || Math.abs(Number(reservation.pixChargedAmount || 0) - pendingAmt) > 0.01;
  if (needsFreshPix) {
    let generated = false;
    if (createPixFn) {
      try {
        const pixRes = await createPixFn({
          amount: pendingAmt,
          description: `Taxa Pet Reserva CorpFlats ${reservation.code}`,
          debtorName: reservation.guestName || "Hóspede CorpFlats",
          debtorDocument: reservation.guestDocument || reservation.document || "",
          reservationCode: reservation.code
        });
        if (pixRes?.pixCopiaECola) {
          reservation.pixTxId = pixRes.txid || reservation.pixTxId;
          reservation.pixCopiaECola = pixRes.pixCopiaECola;
          reservation.pixChargedAmount = pendingAmt;
          generated = true;
        }
      } catch (_) {}
    }
    if (!generated && staticPixFn) {
      const cleanTxId = `PET${String(reservation.code || reservation.id || Date.now()).replace(/[^A-Za-z0-9]/g, "").slice(-16)}${String(Math.round(pendingAmt * 100)).slice(-4)}`.slice(0, 25);
      reservation.pixTxId = cleanTxId;
      reservation.pixCopiaECola = staticPixFn({
        pixKey: db?.settings?.interConfig?.pixKey || "47964813000165",
        amount: pendingAmt,
        merchantName: "CORPFLATS LTDA",
        merchantCity: "CAMPOS DOS GOYTACAZES",
        txid: cleanTxId
      });
      reservation.pixChargedAmount = pendingAmt;
    }
    if (reservation.pendingStayExtension) {
      reservation.pendingStayExtension.txid = reservation.pixTxId || null;
      reservation.pendingStayExtension.pixCopiaECola = reservation.pixCopiaECola || "";
      reservation.pendingStayExtension.amount = pendingAmt;
    }
  }

  const baseUrl = String(
    opts.baseUrl ||
    db?.settings?.baseUrl ||
    "https://corpflats.com.br"
  ).replace(/\/+$/, "");

  reservation.pendingPetFeeDispatchNeeded = false;
  reservation.pendingPetFeeDispatchedAt = new Date().toISOString();
  if (typeof saveDbFn === "function") {
    try { saveDbFn(); } catch (_) {}
  }

  if (triggerFn) {
    await Promise.resolve(
      triggerFn(
        db,
        saveDbFn,
        "additional_daily_pending",
        {
          ...reservation,
          _changesContext: reservation.pendingStayExtension?.changes || []
        },
        baseUrl
      )
    );
    return { dispatched: true, amount: pendingAmt, pixCopiaECola: reservation.pixCopiaECola || "" };
  }
  return { dispatched: false, reason: "no_trigger_fn", amount: pendingAmt, pixCopiaECola: reservation.pixCopiaECola || "" };
}

export function normalizeChannexBookingRevision(rawPayload, db = null) {
  if (!rawPayload || typeof rawPayload !== "object") {
    throw new Error("Payload Channex inválido ou ausente.");
  }

  const sanitized = stripCvvDeep(rawPayload);
  const { unwrapped, webhookEvent } = unwrapChannexWebhookEnvelope(sanitized);
  const resource = unwrapped.data || unwrapped;
  const attrs = resource.attributes || resource;

  const revisionId = String(resource.id || attrs.id || attrs.revision_id || resource.revision_id || sanitized.revision_id || "").trim();
  const bookingId = String(attrs.booking_id || resource.booking_id || sanitized.booking_id || revisionId || "").trim();
  const uniqueId = String(attrs.unique_id || attrs.ota_reservation_code || bookingId || "").trim();
  const orderId = String(attrs.ota_reservation_code || uniqueId || bookingId || "").trim();

  const webhookEvt = String(
    webhookEvent || rawPayload?._webhookEvent || rawPayload?.event || resource?._webhookEvent || ""
  ).toLowerCase();
  const statusRaw =
    String(attrs.status || "").toLowerCase() ||
    (webhookEvt === "booking_cancellation"
      ? "cancelled"
      : webhookEvt === "booking_modification"
        ? "modified"
        : "new");
  const isCancellation = statusRaw === "cancelled" || statusRaw === "canceled";
  const isModification = statusRaw === "modified";

  const otaNameRaw = String(attrs.ota_name || attrs.channel || "").trim().toLowerCase();
  let channel = "ota";
  if (otaNameRaw.includes("booking")) channel = "booking";
  else if (otaNameRaw.includes("airbnb")) channel = "airbnb";
  else if (otaNameRaw.includes("expedia")) channel = "expedia";
  else if (otaNameRaw) channel = otaNameRaw.replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "") || "ota";

  const customer = attrs.customer || {};
  const firstName = customer.name || customer.first_name || "";
  const lastName = customer.surname || customer.last_name || "";
  const fullName = `${firstName} ${lastName}`.trim() || "Hóspede Channex";

  const rooms = Array.isArray(attrs.rooms) ? attrs.rooms : [];
  const primaryRoom = rooms[0] || {};

  const checkinDate = normalizeDateStr(primaryRoom.checkin_date || attrs.arrival_date || "");
  // In Channex v1, departure_date / checkout_date is ALREADY the morning of check-out!
  const checkoutDate = normalizeDateStr(primaryRoom.checkout_date || attrs.departure_date || "");
  const nights = checkinDate && checkoutDate ? getNightsBetween(checkinDate, checkoutDate).length : 1;

  const chxCfg = getChannexConfig(db);
  const isProd = chxCfg.environment === "production";
  const rtCfg = chxCfg.roomTypes || null;
  const rpMap = chxCfg.ratePlans || {};
  const rpOptMap = chxCfg.ratePlanOptionIds || {};

  const queenRtId = rtCfg?.flat_queen?.roomTypeId || "";
  const twinRtId = rtCfg?.flat_twin?.roomTypeId || "";

  const roomTypeIdToCategory = new Map();
  if (queenRtId) roomTypeIdToCategory.set(String(queenRtId).toLowerCase(), "flat_queen");
  if (twinRtId) roomTypeIdToCategory.set(String(twinRtId).toLowerCase(), "flat_twin");
  if (!isProd) {
    roomTypeIdToCategory.set("flat_queen", "flat_queen");
    roomTypeIdToCategory.set("rt-corpflats-flat-queen", "flat_queen");
    roomTypeIdToCategory.set("flat_twin", "flat_twin");
    roomTypeIdToCategory.set("rt-corpflats-flat-twin", "flat_twin");
  }

  const hasConfiguredRoomType = Boolean(
    chxCfg.roomTypeId || queenRtId || twinRtId || db?.wbpMapping?.room?.channex_room_type_id
  );
  const hasConfiguredRatePlans = Boolean(
    chxCfg.ratePlanSemCafeId ||
    chxCfg.ratePlanComCafeId ||
    Object.values(rpMap).some(Boolean)
  );

  const validRoomIds = new Set(
    [
      chxCfg.roomTypeId,
      queenRtId,
      twinRtId,
      db?.wbpMapping?.room?.channex_room_type_id,
      ...(!isProd
        ? [
            DEFAULT_CHANNEX_CONFIG.roomTypeId,
            "rt-corpflats-flat",
            "rt-corpflats-flat-queen",
            "rt-corpflats-flat-twin",
            "flat",
            "flat_queen",
            "flat_twin"
          ]
        : [])
    ]
      .filter(Boolean)
      .map((v) => String(v).toLowerCase())
  );

  const collectOptIds = (...sources) => {
    const out = [];
    for (const src of sources) {
      if (Array.isArray(src)) out.push(...src);
      else if (src) out.push(src);
    }
    return out;
  };

  const comCafeOptionIds = new Set(
    collectOptIds(
      chxCfg.ratePlanComCafeId,
      chxCfg.ratePlanComCafeOptionIds,
      rpMap.queen_com_cafe,
      rpMap.queen_airbnb_com_cafe,
      rpMap.twin_com_cafe,
      rpMap.twin_airbnb_com_cafe,
      rtCfg?.flat_queen?.ratePlans?.com_cafe,
      rtCfg?.flat_queen?.ratePlans?.airbnb_com_cafe,
      rtCfg?.flat_twin?.ratePlans?.com_cafe,
      rtCfg?.flat_twin?.ratePlans?.airbnb_com_cafe,
      rtCfg?.flat_queen?.optionIds?.com_cafe,
      rtCfg?.flat_queen?.optionIds?.airbnb_com_cafe,
      rtCfg?.flat_twin?.optionIds?.com_cafe,
      rtCfg?.flat_twin?.optionIds?.airbnb_com_cafe,
      rpOptMap.queen_com_cafe,
      rpOptMap.queen_airbnb_com_cafe,
      rpOptMap.twin_com_cafe,
      rpOptMap.twin_airbnb_com_cafe,
      ...(!isProd ? [DEFAULT_CHANNEX_CONFIG.ratePlanComCafeId, ...(DEFAULT_CHANNEX_CONFIG.ratePlanComCafeOptionIds || [])] : [])
    )
      .filter(Boolean)
      .map((v) => String(v).toLowerCase())
  );

  const twinRatePlanIds = new Set(
    collectOptIds(
      rpMap.twin_sem_cafe,
      rpMap.twin_com_cafe,
      rpMap.twin_airbnb_com_cafe,
      rtCfg?.flat_twin?.ratePlans?.sem_cafe,
      rtCfg?.flat_twin?.ratePlans?.com_cafe,
      rtCfg?.flat_twin?.ratePlans?.airbnb_com_cafe,
      rtCfg?.flat_twin?.optionIds?.sem_cafe,
      rtCfg?.flat_twin?.optionIds?.com_cafe,
      rtCfg?.flat_twin?.optionIds?.airbnb_com_cafe,
      rpOptMap.twin_sem_cafe,
      rpOptMap.twin_com_cafe,
      rpOptMap.twin_airbnb_com_cafe
    )
      .filter(Boolean)
      .map((v) => String(v).toLowerCase())
  );

  const validRateIds = new Set(
    collectOptIds(
      chxCfg.ratePlanSemCafeId,
      chxCfg.ratePlanComCafeId,
      chxCfg.ratePlanSemCafeOptionIds,
      chxCfg.ratePlanComCafeOptionIds,
      Object.values(rpMap),
      ...Object.values(rpOptMap),
      rtCfg?.flat_queen?.ratePlans?.sem_cafe,
      rtCfg?.flat_queen?.ratePlans?.com_cafe,
      rtCfg?.flat_queen?.ratePlans?.airbnb_com_cafe,
      rtCfg?.flat_twin?.ratePlans?.sem_cafe,
      rtCfg?.flat_twin?.ratePlans?.com_cafe,
      rtCfg?.flat_twin?.ratePlans?.airbnb_com_cafe,
      rtCfg?.flat_queen?.optionIds?.sem_cafe,
      rtCfg?.flat_queen?.optionIds?.com_cafe,
      rtCfg?.flat_queen?.optionIds?.airbnb_com_cafe,
      rtCfg?.flat_twin?.optionIds?.sem_cafe,
      rtCfg?.flat_twin?.optionIds?.com_cafe,
      rtCfg?.flat_twin?.optionIds?.airbnb_com_cafe,
      ...(!isProd
        ? [
            DEFAULT_CHANNEX_CONFIG.ratePlanSemCafeId,
            DEFAULT_CHANNEX_CONFIG.ratePlanComCafeId,
            ...(DEFAULT_CHANNEX_CONFIG.ratePlanSemCafeOptionIds || []),
            ...(DEFAULT_CHANNEX_CONFIG.ratePlanComCafeOptionIds || []),
            "rp-corpflats-sem-cafe",
            "rp-corpflats-com-cafe",
            "sem_cafe",
            "com_cafe",
            "queen_sem_cafe",
            "queen_com_cafe",
            "queen_airbnb_com_cafe",
            "twin_sem_cafe",
            "twin_com_cafe",
            "twin_airbnb_com_cafe"
          ]
        : [])
    )
      .filter(Boolean)
      .map((v) => String(v).toLowerCase())
  );

  // Detect unmapped room_type_id or rate_plan_id (Certification Test #10 + unknown/staging UUIDs in production)
  const hasUnmappedRoomOrRate = rooms.length > 0 && rooms.some((r) => {
    const rtRaw = r.room_type_id != null ? String(r.room_type_id).trim().toLowerCase() : "";
    const rpRaw = r.rate_plan_id != null ? String(r.rate_plan_id).trim().toLowerCase() : "";
    const parentRpRaw = r.meta?.parent_rate_plan_id != null
      ? String(r.meta.parent_rate_plan_id).trim().toLowerCase()
      : "";

    const effectiveRpRaw = rpRaw || parentRpRaw;

    if (
      r.room_type_id === null ||
      (r.rate_plan_id === null && !parentRpRaw) ||
      r.unmapped === true ||
      !rtRaw ||
      !effectiveRpRaw ||
      rtRaw === "unmapped" ||
      effectiveRpRaw === "unmapped" ||
      rtRaw.includes("unmapped") ||
      effectiveRpRaw.includes("unmapped")
    ) {
      return true;
    }

    if (hasConfiguredRoomType && !validRoomIds.has(rtRaw)) {
      return true;
    }

    if (hasConfiguredRatePlans) {
      const rateMatches =
        validRateIds.has(rpRaw) ||
        (parentRpRaw && validRateIds.has(parentRpRaw)) ||
        (!isProd &&
          (rpRaw.includes("sem_cafe") ||
            rpRaw.includes("com_cafe") ||
            rpRaw.includes("sem-cafe") ||
            rpRaw.includes("com-cafe") ||
            parentRpRaw.includes("sem_cafe") ||
            parentRpRaw.includes("com_cafe") ||
            parentRpRaw.includes("sem-cafe") ||
            parentRpRaw.includes("com-cafe")));
      if (!rateMatches) {
        return true;
      }
    }

    return false;
  });

  const rawRatePlanId = String(primaryRoom.rate_plan_id || "").toLowerCase();
  const primaryParentRatePlanId = String(
    primaryRoom.meta?.parent_rate_plan_id || attrs.meta?.parent_rate_plan_id || ""
  ).trim();
  const rawParentRatePlanId = primaryParentRatePlanId.toLowerCase();

  // Helper to normalize OTA services & taxes per room and at booking level (distinguishing is_inclusive: true/false)
  const parseOtaChargeList = (items = []) =>
    (Array.isArray(items) ? items : [])
      .filter((item) => item && Number(item.total_price ?? item.amount ?? 0) > 0)
      .map((item) => ({
        name: String(item.name || item.type || "Taxa OTA").trim(),
        type: String(item.type || "service").toLowerCase(),
        amount: Number(item.total_price ?? item.amount ?? 0),
        isInclusive:
          item.is_inclusive !== undefined
            ? Boolean(item.is_inclusive)
            : item.inclusive !== undefined
              ? Boolean(item.inclusive)
              : true
      }));

  const bookingLevelCharges = parseOtaChargeList([
    ...(Array.isArray(attrs.services) ? attrs.services : []),
    ...(Array.isArray(attrs.taxes) ? attrs.taxes : [])
  ]);
  const roomsCountSafe = Math.max(1, rooms.length);
  const bookingLevelCleaningInclusive = bookingLevelCharges
    .filter((c) => c.isInclusive && /clean|limpeza|faxina/i.test(`${c.name} ${c.type}`))
    .reduce((acc, c) => acc + c.amount, 0);
  const bookingLevelCleaningExclusive = bookingLevelCharges
    .filter((c) => !c.isInclusive && /clean|limpeza|faxina/i.test(`${c.name} ${c.type}`))
    .reduce((acc, c) => acc + c.amount, 0);

  const services = [
    ...(Array.isArray(attrs.services) ? attrs.services : []),
    ...(Array.isArray(primaryRoom.services) ? primaryRoom.services : [])
  ];
  const hasBreakfastService = services.some((s) =>
    String(s?.name || s?.type || "").toLowerCase().includes("breakfast") ||
    String(s?.name || s?.type || "").toLowerCase().includes("café") ||
    String(s?.name || s?.type || "").toLowerCase().includes("cafe")
  );
  const includeBreakfast =
    comCafeOptionIds.has(rawRatePlanId) ||
    comCafeOptionIds.has(rawParentRatePlanId) ||
    rawRatePlanId.includes("com_cafe") ||
    rawRatePlanId.includes("com-cafe") ||
    rawParentRatePlanId.includes("com_cafe") ||
    rawParentRatePlanId.includes("com-cafe") ||
    hasBreakfastService;
  const ratePlanId = includeBreakfast ? "com_cafe" : "sem_cafe";

  // Guarantee & Virtual Card extraction (resolved BEFORE payment_collect so VCC signals are detected!)
  const guarantee = attrs.guarantee || {};
  const rawPan = String(guarantee.card_number || "").replace(/\s/g, "");
  const cleanDigits = rawPan.replace(/\D/g, "");
  const cardLast4 = cleanDigits.length >= 4 ? cleanDigits.slice(-4) : "";
  const cardBrand = detectCardBrand(guarantee.card_type || rawPan);
  const expParts = String(guarantee.expiration_date || "").split("/");
  const cardExpMonth = (expParts[0] || "").trim();
  const cardExpYear = (expParts[1] || "").trim();
  const isVirtualCard = Boolean(guarantee.is_virtual);
  const virtualCardMeta = guarantee.meta || null;

  // Payment Collect: null / "hotel" / "property" without VCC or Payments-by-Booking bank transfer -> "Property";
  // "ota" / "channel" / airbnb / VCC / Booking Bank Transfer -> "Channel"
  const rawCollect = attrs.payment_collect != null ? String(attrs.payment_collect).trim().toLowerCase() : "";
  const rawPaymentType = attrs.payment_type != null ? String(attrs.payment_type).trim().toLowerCase() : "";
  const notesTextForPay = String(attrs.notes || "");
  const hasVccSignal = Boolean(
    isVirtualCard ||
    String(guarantee.card_type || "").toLowerCase().includes("virtual") ||
    /virtual|vcc/i.test(notesTextForPay)
  );
  const hasBookingChannelPayoutSignal = Boolean(
    channel === "booking" &&
    (
      rawPaymentType === "bank_transfer" ||
      rawPaymentType === "virtual_card" ||
      rawPaymentType === "online" ||
      /payments?\s*by\s*booking|bank\s*transfer|transfer[eê]ncia\s*banc[aá]ria|booking\.com\s*will\s*pay|pago\s*pela\s*booking|prepaid\s*via\s*booking/i.test(notesTextForPay)
    )
  );
  let paymentCollect;
  if (rawCollect === "property" || rawCollect === "hotel") {
    paymentCollect = "Property";
  } else if (rawCollect === "ota" || rawCollect === "channel" || channel === "airbnb" || hasVccSignal || hasBookingChannelPayoutSignal) {
    paymentCollect = "Channel";
  } else {
    // Channex v1: payment_collect === null on Booking.com without VCC/bank-transfer signal means Pay at Property
    paymentCollect = "Property";
  }

  // Dynamic commission by channel / Booking Hotel ID (13017905 -> 15%, 7534145 -> 18%, airbnb -> 16%)
  const otaHotelId =
    attrs.hotel_id ??
    attrs.ota_hotel_id ??
    attrs.meta?.hotel_id ??
    attrs.meta?.ota_hotel_id ??
    null;
  const channexChannelId =
    attrs.channel_id ??
    resource.relationships?.channel?.data?.id ??
    null;

  // Total price across all rooms in booking or attrs.amount
  const roomsSum = rooms.reduce((sum, r) => sum + Number(r.amount || 0), 0);
  const totalPrice = Number(attrs.amount || roomsSum || 0);
  const currency = attrs.currency || "BRL";
  const defaultCommPct = resolveOtaDefaultCommissionPct(db, channel, {
    hotelId: otaHotelId,
    channelId: channexChannelId,
    includeBreakfast
  });
  const commissionAmount =
    attrs.ota_commission != null && attrs.ota_commission !== ""
      ? Number(attrs.ota_commission)
      : Number((totalPrice * defaultCommPct).toFixed(2));
  const netAmount = Number((totalPrice - commissionAmount).toFixed(2));

  // Booking-level fallback occupancy & pets (used when rooms[] is empty and for booking-level pet signals)
  const topLevelOccAndPets = resolveChannexOccupancyAndPets(
    primaryRoom,
    attrs,
    Array.isArray(primaryRoom?.guests) ? primaryRoom.guests : [],
    bookingLevelCharges
  );

  if (rawPan && rawPan.length >= 12 && !rawPan.includes("*") && !rawPan.includes("•")) {
    try {
      const vault = getCardVault();
      vault.storeCard({
        orderId,
        cardData: {
          cardNumber: rawPan,
          holderName: guarantee.cardholder_name || fullName,
          expireMonth: cardExpMonth,
          expireYear: cardExpYear,
          brand: cardBrand
        },
        checkoutDate
      });
    } catch (_) {}
  }

  // Normalize dayRates from primaryRoom.days map { "YYYY-MM-DD": "280.00" }
  const daysObj = primaryRoom.days && typeof primaryRoom.days === "object" ? primaryRoom.days : {};
  const dayRates = Object.entries(daysObj)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, price]) => ({
      Date: date,
      Rate: Number(price)
    }));

  const resolveRoomCategory = (r) => {
    const rtRaw = String(r?.room_type_id || "").trim().toLowerCase();
    const rpRaw = String(r?.rate_plan_id || "").trim().toLowerCase();
    const pRpRaw = String(r?.meta?.parent_rate_plan_id || "").trim().toLowerCase();
    if (roomTypeIdToCategory.has(rtRaw)) {
      return roomTypeIdToCategory.get(rtRaw);
    }
    if (
      twinRatePlanIds.has(rpRaw) ||
      twinRatePlanIds.has(pRpRaw) ||
      rtRaw.includes("twin") ||
      rtRaw.includes("solteiro") ||
      rpRaw.includes("twin_") ||
      pRpRaw.includes("twin_")
    ) {
      return "flat_twin";
    }
    if (
      rtRaw.includes("queen") ||
      rpRaw.includes("queen_") ||
      pRpRaw.includes("queen_") ||
      (Boolean(queenRtId) && rtRaw === String(queenRtId).toLowerCase())
    ) {
      return "flat_queen";
    }
    return null;
  };

  // Normalize individual rooms for Single & Multi-Room bookings (with per-room cleaningFee & roomCategory!)
  const channexRooms = rooms.map((r, idx) => {
    const rCheckin = normalizeDateStr(r.checkin_date || checkinDate);
    const rCheckout = normalizeDateStr(r.checkout_date || checkoutDate);
    const rNights = rCheckin && rCheckout ? getNightsBetween(rCheckin, rCheckout).length : nights;
    const rAmount = Number(r.amount || (rooms.length > 0 ? totalPrice / rooms.length : totalPrice));
    const rPlanRaw = String(r.rate_plan_id || "").toLowerCase();
    const rParentPlanId = String(r.meta?.parent_rate_plan_id || "").trim();
    const rParentPlanRaw = rParentPlanId.toLowerCase();
    const rServices = Array.isArray(r.services) ? r.services : [];
    const rHasBreakfastSvc = rServices.some((s) =>
      String(s?.name || s?.type || "").toLowerCase().match(/breakfast|café|cafe/)
    );
    const rBreakfast =
      comCafeOptionIds.has(rPlanRaw) ||
      comCafeOptionIds.has(rParentPlanRaw) ||
      rPlanRaw.includes("com_cafe") ||
      rPlanRaw.includes("com-cafe") ||
      rParentPlanRaw.includes("com_cafe") ||
      rParentPlanRaw.includes("com-cafe") ||
      rHasBreakfastSvc;

    const rCharges = parseOtaChargeList([
      ...rServices,
      ...(Array.isArray(r.taxes) ? r.taxes : [])
    ]);
    const rCleanInc =
      rCharges.filter((c) => c.isInclusive && /clean|limpeza|faxina/i.test(`${c.name} ${c.type}`)).reduce((a, c) => a + c.amount, 0) +
      bookingLevelCleaningInclusive / roomsCountSafe;
    const rCleanExc =
      rCharges.filter((c) => !c.isInclusive && /clean|limpeza|faxina/i.test(`${c.name} ${c.type}`)).reduce((a, c) => a + c.amount, 0) +
      bookingLevelCleaningExclusive / roomsCountSafe;
    // V2.0 rule: Com Café NEVER charges cleaning fee (0); Sem Café preserves exact per-room OTA cleaning fee
    const rCleaningFee = rBreakfast ? 0 : Number((rCleanInc + rCleanExc).toFixed(2));
    const rCleaningFeeExclusive = rBreakfast ? 0 : Number(rCleanExc.toFixed(2));
    const rCleaningFeeInclusive = rCleaningFeeExclusive <= 0;

    const rCategory = resolveRoomCategory(r);
    const rTwoSingleBeds = rCategory === "flat_twin";
    const rBedPreference = rTwoSingleBeds ? "two_single" : "queen";

    const rawRoomGuests = Array.isArray(r.guests) ? r.guests : [];
    const roomGuests = rawRoomGuests
      .map((g) => {
        const gFirst = String(g?.name || g?.first_name || "").trim();
        const gLast = String(g?.surname || g?.last_name || "").trim();
        const gFull = `${gFirst} ${gLast}`.trim();
        return gFull ? { firstName: gFirst, lastName: gLast, fullName: gFull } : null;
      })
      .filter(Boolean);
    const primaryRoomGuestName =
      roomGuests[0]?.fullName ||
      String(r.guest_name || r.guestName || "").trim() ||
      "";

    const rOccAndPets = resolveChannexOccupancyAndPets(
      r,
      rooms.length === 1
        ? attrs
        : { raw_message: r.raw_message ?? null, notes: r.notes || "", meta: r.meta ?? null },
      roomGuests,
      rooms.length === 1 ? [...rCharges, ...bookingLevelCharges] : rCharges
    );

    return {
      index: idx,
      roomTypeId: r.room_type_id ?? null,
      roomCategory: rCategory,
      requestedRoomCategory: rCategory,
      bedPreference: rBedPreference,
      twoSingleBeds: rTwoSingleBeds,
      ratePlanId: rBreakfast ? "com_cafe" : "sem_cafe",
      channexRatePlanId: r.rate_plan_id ?? null,
      parentRatePlanId: rParentPlanId || null,
      otaReservationCode: r.ota_reservation_code || null,
      bookingRoomId: r.booking_room_id || null,
      includeBreakfast: rBreakfast,
      checkinDate: rCheckin,
      checkoutDate: rCheckout,
      nights: rNights,
      amount: rAmount,
      adults: rOccAndPets.adults,
      children: rOccAndPets.children,
      infants: rOccAndPets.infants,
      guestCount: rOccAndPets.guestCount,
      hasPet: rOccAndPets.hasPet,
      petCount: rOccAndPets.petCount,
      otaPetFeeInclusive: rOccAndPets.otaPetFeeInclusive,
      otaPetFeeExclusive: rOccAndPets.otaPetFeeExclusive,
      occupancyMeta: rOccAndPets.occupancyMeta,
      days: r.days || {},
      cleaningFee: rCleaningFee,
      cleaningFeeExclusive: rCleaningFeeExclusive,
      cleaningFeeInclusive: rCleaningFeeInclusive,
      otaCharges: [...rCharges, ...bookingLevelCharges],
      roomGuests,
      primaryGuestName: primaryRoomGuestName
    };
  });

  const primaryNormalizedRoom = channexRooms[0] || null;
  const totalAdults = channexRooms.length > 0
    ? channexRooms.reduce((sum, rm) => sum + Number(rm.adults || 0), 0)
    : topLevelOccAndPets.adults;
  const totalChildren = channexRooms.length > 0
    ? channexRooms.reduce((sum, rm) => sum + Number(rm.children || 0), 0)
    : topLevelOccAndPets.children;
  const totalInfants = channexRooms.length > 0
    ? channexRooms.reduce((sum, rm) => sum + Number(rm.infants || 0), 0)
    : topLevelOccAndPets.infants;
  const totalGuestCount = channexRooms.length > 0
    ? channexRooms.reduce((sum, rm) => sum + Math.max(1, Number(rm.guestCount || 1)), 0)
    : topLevelOccAndPets.guestCount;
  const totalPetsCount = Math.max(
    channexRooms.reduce((sum, rm) => sum + Number(rm.petCount || 0), 0),
    topLevelOccAndPets.petCount
  );
  const totalCleaningFee = channexRooms.length > 0
    ? Number(channexRooms.reduce((sum, rm) => sum + Number(rm.cleaningFee || 0), 0).toFixed(2))
    : (includeBreakfast ? 0 : Number((bookingLevelCleaningInclusive + bookingLevelCleaningExclusive).toFixed(2)));
  const totalCleaningFeeExclusive = channexRooms.length > 0
    ? Number(channexRooms.reduce((sum, rm) => sum + Number(rm.cleaningFeeExclusive || 0), 0).toFixed(2))
    : (includeBreakfast ? 0 : Number(bookingLevelCleaningExclusive.toFixed(2)));
  const primaryRoomCategory = primaryNormalizedRoom?.roomCategory || null;
  const primaryTwoSingleBeds = Boolean(primaryNormalizedRoom?.twoSingleBeds);
  const primaryBedPreference = primaryTwoSingleBeds ? "two_single" : "queen";

  const maskedPayload = maskPanDeep(sanitized);
  const otaReservationCode =
    attrs.ota_reservation_code ||
    primaryRoom.ota_reservation_code ||
    uniqueId ||
    null;
  const deposits = attrs.deposits ?? resource.deposits ?? sanitized.deposits ?? null;
  const collectedTaxes =
    attrs.collected_taxes ??
    attrs.collectedTaxes ??
    resource.collected_taxes ??
    sanitized.collected_taxes ??
    null;

  return {
    provider: "channex",
    rawPayload: maskedPayload,
    externalOrderId: orderId,
    wbpBookingId: bookingId || orderId,
    channexBookingId: bookingId,
    channexRevisionId: revisionId,
    channexUniqueId: uniqueId,
    otaHotelId,
    channexChannelId,
    otaReservationCode,
    ota_reservation_code: otaReservationCode,
    orderDate: attrs.inserted_at || new Date().toISOString(),
    isCancellation,
    isModification,
    hasUnmappedRoomOrRate,
    roomsCount: rooms.length || 1,
    channexRooms,
    roomCategory: primaryRoomCategory,
    requestedRoomCategory: primaryRoomCategory,
    bedPreference: primaryBedPreference,
    twoSingleBeds: primaryTwoSingleBeds,
    channel,
    guest: {
      name: fullName,
      firstName,
      lastName,
      email: customer.mail || customer.email || "",
      phone: customer.phone || "",
      country: customer.country || "BR"
    },
    guestName: fullName,
    guestEmail: customer.mail || customer.email || "",
    guestPhone: customer.phone || "",
    guestCountry: customer.country || "BR",
    checkinDate,
    checkoutDate,
    nights,
    adults: totalAdults,
    children: totalChildren,
    infants: totalInfants,
    guestCount: Math.max(1, totalGuestCount, totalAdults + totalChildren + totalInfants),
    occupancyMeta: primaryNormalizedRoom?.occupancyMeta || topLevelOccAndPets.occupancyMeta || null,
    hasPet: totalPetsCount > 0 || Boolean(primaryNormalizedRoom?.hasPet),
    petCount: Math.max(totalPetsCount, Number(primaryNormalizedRoom?.petCount || 0)),
    otaPetFeeInclusive: primaryNormalizedRoom ? Number(primaryNormalizedRoom.otaPetFeeInclusive || 0) : topLevelOccAndPets.otaPetFeeInclusive,
    otaPetFeeExclusive: primaryNormalizedRoom ? Number(primaryNormalizedRoom.otaPetFeeExclusive || 0) : topLevelOccAndPets.otaPetFeeExclusive,
    ratePlanId,
    parentRatePlanId: primaryParentRatePlanId || null,
    includeBreakfast,
    paymentCollect,
    paymentType: attrs.payment_type || "credit_card",
    totalPrice,
    currency,
    netAmount,
    commissionAmount,
    cleaningFee: primaryNormalizedRoom ? primaryNormalizedRoom.cleaningFee : totalCleaningFee,
    cleaningFeeExclusive: primaryNormalizedRoom ? primaryNormalizedRoom.cleaningFeeExclusive : totalCleaningFeeExclusive,
    cleaningFeeInclusive: primaryNormalizedRoom ? primaryNormalizedRoom.cleaningFeeInclusive : totalCleaningFeeExclusive <= 0,
    otaCharges: primaryNormalizedRoom ? primaryNormalizedRoom.otaCharges : bookingLevelCharges,
    deposits,
    collectedTaxes,
    collected_taxes: collectedTaxes,
    hasCard: Boolean(rawPan || cardLast4),
    cardLast4,
    cardBrand,
    cardExpMonth,
    cardExpYear,
    isVirtualCard,
    virtualCardMeta,
    notes: attrs.notes || "",
    dayRates
  };
}

/**
 * Normalizes inbound OTA reservation payloads (Channex v1 or WBP) into a clean canonical data structure.
 *
 * @param {object} rawPayload
 * @param {object} [db]
 * @returns {object}
 */
export function extractGuestSpecialRequestsFromOtaNotes(rawNotes) {
  if (!rawNotes || typeof rawNotes !== "string") return "";
  const technicalLinePatterns = [
    /^\s*(?:listing\s+(?:base\s+price|cancellation\s+payout|cancellation\s+host\s+fee|security\s+price|payout|host\s+fee|guest\s+fee|cleaning\s+fee|fee)|transient\s+occupancy\s+tax(?:\s+paid\s+amount)?|occupancy\s+tax(?:\s+amount\s+paid\s+to\s+host)?|extra\s+guest\s+fee|co-?host\s+payout|cleaning\s+fee|security\s+deposit|host\s+(?:payout|fee|service\s+fee)|guest\s+(?:fee|service\s+fee)|service\s+fee|expected\s+payout(?:\s+amount)?|payout\s+amount|channel\s+commission|ota\s+commission|commission\s+amount|pet\s+fee|resort\s+fee|linen\s+fee|management\s+fee|community\s+fee|taxes?\s+paid|tax\s+amount|number\s+of\s+pets|confirmation\s+code|thread\s+id|listing\s+id|reservation\s+id|booking\s+id|channel\s+id|rate\s+plan(?:\s+id)?|payment\s+collect|payment\s+type|currency|total\s+price|net\s+amount|gross\s+amount)\s*:/i,
    /^\s*(?:you\s+have\s+received\s+a\s+virtual\s+credit\s+card|virtual\s+credit\s+card|vcc\s*:|this\s+booking\s+is\s+paid|booking\.com\s+pays|payment\s+charge|booker\s+is\s+a\s+genius|genius\s+booker|payment\s+will\s+be\s+processed|commission\s*:|cancellation\s+policy\s*:)/i
  ];
  const kept = rawNotes
    .split(/\r?\n/)
    .map(l => l.trim())
    .filter(l => l && !technicalLinePatterns.some(rx => rx.test(l)));
  return kept.join("\n").trim();
}

export function normalizeOtaBooking(rawPayload, db = null) {
  if (!rawPayload || typeof rawPayload !== "object") {
    throw new Error("Payload de reserva inválido ou ausente.");
  }

  if (isChannexPayload(rawPayload)) {
    return normalizeChannexBookingRevision(rawPayload, db);
  }

  // Deep strip CVV before anything else
  const sanitized = stripCvvDeep(rawPayload);

  const resObj = sanitized.reservation || sanitized.booking || sanitized.Booking || sanitized;

  const orderId = String(
    resObj.OrderId || resObj.orderId || resObj.booking_id || sanitized.booking_id || ""
  ).trim();

  const isCancellation = Boolean(
    Number(resObj.IsCancellation) === 1 || resObj.isCancellation === true || resObj.status === "cancelled"
  );
  const isModification = Boolean(
    Number(resObj.IsModification) === 1 || resObj.isModification === true || resObj.status === "modified"
  );

  const channelRaw = String(resObj.Channel || resObj.channel || sanitized.channel || "booking").toLowerCase();
  const channel = channelRaw.includes("airbnb") ? "airbnb" : "booking";

  // Customers extraction
  const customers = Array.isArray(resObj.Customers) ? resObj.Customers : [];
  const primaryCustomer = customers[0] || {};
  const firstName = primaryCustomer.CustomerFName || primaryCustomer.firstName || "";
  const lastName = primaryCustomer.CustomerLName || primaryCustomer.lastName || "";
  const fullName = `${firstName} ${lastName}`.trim() || resObj.guestName || resObj.CustomerName || "Hóspede OTA";

  // Rooms extraction
  const rooms = Array.isArray(resObj.Rooms) ? resObj.Rooms : [];
  const primaryRoom = rooms[0] || {};

  const checkinDate = normalizeDateStr(
    primaryRoom.StartDate || resObj.StartDate || resObj.checkinDate || resObj.checkin || ""
  );

  // WBP Resolution: EndDate is inclusive ("last night of stay"). Checkout is EndDate + 1 day.
  const rawEndDate = primaryRoom.EndDate || resObj.EndDate || resObj.checkoutDate || resObj.checkout || "";
  let checkoutDate = "";

  const dayRates = Array.isArray(primaryRoom.DayRates) ? primaryRoom.DayRates : (Array.isArray(resObj.DayRates) ? resObj.DayRates : []);
  if (dayRates.length > 0) {
    const lastRateDate = normalizeDateStr(dayRates[dayRates.length - 1].Date || dayRates[dayRates.length - 1].date);
    checkoutDate = addDays(lastRateDate, 1);
  } else if (rawEndDate) {
    checkoutDate = addDays(normalizeDateStr(rawEndDate), 1);
  }

  const nights = checkinDate && checkoutDate ? getNightsBetween(checkinDate, checkoutDate).length : 1;

  // Rate Plan & Breakfast
  const rateId = String(primaryRoom.RateId || resObj.RateId || primaryRoom.rateId || resObj.rateId || "sem_cafe").toLowerCase();
  const includeBreakfast =
    !rateId.includes("sem_cafe") &&
    !rateId.includes("room_only") &&
    !rateId.includes("without_breakfast") &&
    (rateId.includes("com_cafe") ||
      rateId.includes("with_breakfast") ||
      rateId.includes("breakfast") ||
      Boolean(resObj.breakfastIncluded));
  const ratePlanId = includeBreakfast ? "com_cafe" : "sem_cafe";

  // Payment Collect: "Channel" | "Property"
  const rawPaymentCollect = resObj.PaymentCollect || resObj.paymentCollect || sanitized.paymentCollect || "Channel";
  const paymentCollect = String(rawPaymentCollect).toLowerCase().includes("property") ? "Property" : "Channel";

  // Pricing
  const totalPrice = Number(resObj.TotalPrice || resObj.totalPrice || resObj.totalAmount || 0);
  const currency = resObj.TotalCurrency || resObj.currency || "BRL";

  // Commission & Net Amount
  const defaultCommissionRate = 0.15;
  const commissionAmount = Number(resObj.CommissionAmount || totalPrice * defaultCommissionRate);
  const netAmount = Number((totalPrice - commissionAmount).toFixed(2));

  // Card details extraction
  const cards = Array.isArray(resObj.Cards) ? resObj.Cards : (Array.isArray(resObj.Payments) ? resObj.Payments : []);
  const rawCard = cards[0] || (resObj.cardNumber || resObj.pan || resObj.CardNumber ? resObj : {});
  const pan = String(rawCard.CardNumber || rawCard.cardNumber || rawCard.pan || "").replace(/\s/g, "");
  const cardLast4 = pan ? pan.slice(-4) : (rawCard.cardLast4 || "");
  const cardBrand = pan ? detectCardBrand(pan) : (rawCard.cardBrand || "");
  const cardExpMonth = String(rawCard.CardExpireMonth || rawCard.expMonth || rawCard.expireMonth || "").trim();
  const cardExpYear = String(rawCard.CardExpireYear || rawCard.expireYear || rawCard.expYear || "").trim();

  // Feature 25: Store card in encrypted vault BEFORE masking PAN
  if (pan && pan.length >= 12 && !pan.includes("*") && !pan.includes("•")) {
    try {
      const vault = getCardVault();
      vault.storeCard({
        orderId,
        cardData: {
          cardNumber: pan,
          holderName: rawCard.CardHolderName || rawCard.holderName || fullName,
          expireMonth: cardExpMonth,
          expireYear: cardExpYear,
          brand: cardBrand
        },
        checkoutDate
      });
    } catch (_) {}
  }

  // Mandatory R6: Deep mask any full PAN in the payload AFTER extracting cardLast4 & brand
  const maskedPayload = maskPanDeep(sanitized);

  return {
    provider: "wbp",
    rawPayload: maskedPayload,
    externalOrderId: orderId,
    wbpBookingId: orderId,
    orderDate: resObj.OrderDate || new Date().toISOString(),
    isCancellation,
    isModification,
    hasUnmappedRoomOrRate: false,
    roomsCount: 1,
    channexRooms: [],
    channel,
    guest: {
      name: fullName,
      firstName,
      lastName,
      email: primaryCustomer.CustomerEmail || primaryCustomer.email || resObj.email || "",
      phone: primaryCustomer.CustomerTelephone || primaryCustomer.phone || resObj.phone || "",
      country: primaryCustomer.CustomerCountry || primaryCustomer.country || "BR"
    },
    guestName: fullName,
    guestEmail: primaryCustomer.CustomerEmail || primaryCustomer.email || resObj.email || "",
    guestPhone: primaryCustomer.CustomerTelephone || primaryCustomer.phone || resObj.phone || "",
    guestCountry: primaryCustomer.CustomerCountry || primaryCustomer.country || "BR",
    checkinDate,
    checkoutDate,
    nights,
    adults: Number(primaryRoom.Adults || resObj.adults || 1),
    children: Number(primaryRoom.Children || resObj.children || 0),
    ratePlanId,
    includeBreakfast,
    paymentCollect,
    totalPrice,
    currency,
    netAmount,
    commissionAmount,
    hasCard: Boolean(pan || cardLast4),
    cardLast4,
    cardBrand,
    cardExpMonth: rawCard.CardExpireMonth || rawCard.expMonth || "",
    cardExpYear: rawCard.CardExpireYear || rawCard.expYear || "",
    isVirtualCard: false,
    virtualCardMeta: null,
    dayRates
  };
}

/**
 * Calculates turnover, wear-and-tear, and rest metrics for all 19 Soho flats.
 */
export function calculateFairShareStats(db) {
  const flats = getCanonicalFlats(db);
  const stats = {};

  for (const f of flats) {
    const fn = String(f.number);
    stats[fn] = {
      flatId: f.id,
      flatNumber: fn,
      checkoutCount: 0,
      occupiedNights: 0,
      lastCheckoutDate: "1970-01-01"
    };
  }

  const reservations = Array.isArray(db?.reservations) ? db.reservations : [];
  for (const r of reservations) {
    if (r.status === "cancelada" || r.status === "cancelled") continue;
    const fn = String(r.flatNumber || "");
    if (stats[fn]) {
      stats[fn].checkoutCount += 1;
      const stayNights = r.checkinDate && r.checkoutDate ? getNightsBetween(r.checkinDate, r.checkoutDate).length : 1;
      stats[fn].occupiedNights += stayNights;
      const out = normalizeDateStr(r.checkoutDate);
      if (out > stats[fn].lastCheckoutDate) {
        stats[fn].lastCheckoutDate = out;
      }
    }
  }

  return stats;
}

function isFlatMarkedAllocateLast(flat, db) {
  if (!flat) return false;
  if (typeof globalThis.isFlatAllocateLast === "function") {
    try {
      return Boolean(globalThis.isFlatAllocateLast(flat, db));
    } catch (_) {}
  }
  if (flat.allocateLast?.enabled || flat.allocateLast?.manualEnabled || flat.isAllocateLast === true) {
    return true;
  }
  const fId = Number(flat.id);
  const fNum = String(flat.number ?? "");
  const hasObs = (db?.observations || []).some(
    (o) => o && Boolean(o.allocateLast) && o.status !== "resolvida" && (Number(o.flatId) === fId || (fNum && String(o.flatNumber) === fNum))
  );
  if (hasObs) return true;
  const hasDiary = (db?.flatDiaryEntries || []).some(
    (d) => d && Boolean(d.allocateLast) && d.status === "in_progress_outside" && (Number(d.flatId) === fId || (fNum && String(d.flatNumber) === fNum))
  );
  return hasDiary;
}

/**
 * Allocates optimal flat across 19 Soho flats using Canonical Availability and Fair-Share Ranking.
 */
export function allocateFairShareFlat(checkinDate, checkoutDate, options = {}) {
  const db = options.db || (typeof global !== "undefined" && global.db ? global.db : {});
  const allFlats = getCanonicalFlats(db);
  const roomCategory = options.roomCategory || null; // "flat_twin" | "flat_queen" | null
  const flats =
    roomCategory === "flat_twin"
      ? allFlats.filter((f) => isConvertibleTwinFlat(f))
      : allFlats;
  const nights = getNightsBetween(checkinDate, checkoutDate);
  const excludeFlatNumbers = new Set(
    Array.isArray(options.excludeFlatNumbers) ? options.excludeFlatNumbers.map(String) : []
  );

  if (nights.length === 0) {
    return { allocated: false, flat: null, availableCount: 0, reason: "INVALID_DATES" };
  }

  const candidateFlats = [];
  const blockedByFlat = [];
  for (const flat of flats) {
    if (excludeFlatNumbers.has(String(flat.number))) {
      continue;
    }
    let unblocked = true;
    let firstBlock = null;
    for (const night of nights) {
      const check = checkFlatBlockedOnNight(flat, night, db, {
        excludeReservationId: options.excludeReservationId
      });
      if (check.isBlocked) {
        unblocked = false;
        firstBlock = check;
        break;
      }
    }
    if (unblocked) {
      candidateFlats.push(flat);
    } else {
      blockedByFlat.push({ flat, block: firstBlock });
    }
  }

  if (candidateFlats.length === 0) {
    if (roomCategory === "flat_twin") {
      return {
        allocated: false,
        flat: null,
        availableCount: 0,
        reason: "CATEGORY_OVERBOOKING",
        blockedDetails: blockedByFlat[0]?.block?.details || null
      };
    }

    const maintenanceBlock = blockedByFlat.find((b) =>
      b.block && (
        b.block.reason === "flat_maintenance" ||
        b.block.reason === "room_block" ||
        b.block.reason === "service_order"
      )
    );

    return {
      allocated: false,
      flat: null,
      availableCount: 0,
      reason: maintenanceBlock ? "MAINTENANCE_BLOCKED" : "OVERBOOKING",
      blockedDetails: maintenanceBlock ? maintenanceBlock.block.details : null
    };
  }

  const stats = calculateFairShareStats(db);
  const normCheckin = normalizeDateStr(checkinDate);
  const hasPendingSameDayCheckout = (flat) => {
    const reservations = Array.isArray(db?.reservations) ? db.reservations : [];
    return reservations.some((r) => {
      if (!r) return false;
      if (options.excludeReservationId != null && String(r.id) === String(options.excludeReservationId)) return false;
      const st = String(r.status || "").toLowerCase();
      if (["cancelada", "cancelled", "cancelado", "expirada", "no_show", "completed", "checked_out"].includes(st)) return false;
      if (r.checkoutDone || r.earlyCheckout || r.actualCheckoutAt) return false;
      const sameFlat =
        (r.flatId != null && Number(r.flatId) === Number(flat.id)) ||
        (r.flatNumber != null && String(r.flatNumber) === String(flat.number));
      if (!sameFlat) return false;
      return normalizeDateStr(r.checkoutDate) === normCheckin;
    });
  };

  candidateFlats.sort((a, b) => {
    // Flats normais SEMPRE antes de flats marcados como "Por Último" (última opção absoluta)
    const lastA = isFlatMarkedAllocateLast(a, db) ? 1 : 0;
    const lastB = isFlatMarkedAllocateLast(b, db) ? 1 : 0;
    if (lastA !== lastB) {
      return lastA - lastB;
    }

    // For Flat Queen bookings, prioritize Queen-only flats (!isConvertibleTwinFlat) BEFORE convertible Twins
    // to preserve convertible inventory for Flat 2 Solteiro demand.
    if (roomCategory === "flat_queen") {
      const catPrioA = isConvertibleTwinFlat(a) ? 2 : 1;
      const catPrioB = isConvertibleTwinFlat(b) ? 2 : 1;
      if (catPrioA !== catPrioB) {
        return catPrioA - catPrioB;
      }
    }

    const prioA = hasPendingSameDayCheckout(a) ? 2 : 1;
    const prioB = hasPendingSameDayCheckout(b) ? 2 : 1;
    if (prioA !== prioB) {
      return prioA - prioB;
    }

    const sA = stats[String(a.number)] || { checkoutCount: 0, occupiedNights: 0, lastCheckoutDate: "1970-01-01" };
    const sB = stats[String(b.number)] || { checkoutCount: 0, occupiedNights: 0, lastCheckoutDate: "1970-01-01" };

    if (sA.checkoutCount !== sB.checkoutCount) {
      return sA.checkoutCount - sB.checkoutCount;
    }
    if (sA.occupiedNights !== sB.occupiedNights) {
      return sA.occupiedNights - sB.occupiedNights;
    }
    if (sA.lastCheckoutDate !== sB.lastCheckoutDate) {
      return sA.lastCheckoutDate.localeCompare(sB.lastCheckoutDate);
    }
    return a.id - b.id;
  });

  const selected = candidateFlats[0];
  return {
    allocated: true,
    flat: selected,
    allocateLastUsed: isFlatMarkedAllocateLast(selected, db),
    availableCount: candidateFlats.length
  };
}

/**
 * Routes an unaccommodated, conflicting, or ambiguous OTA booking to db.wbpQuarantine.
 */
export function routeToQuarantine({ db, booking, reason, reasonDetails = {}, alertsManager = null }) {
  if (!db) throw new Error("Database state required for quarantine routing.");
  if (!Array.isArray(db.wbpQuarantine)) {
    db.wbpQuarantine = [];
  }

  const b = booking && typeof booking === "object" ? booking : { rawPayload: booking };
  const quarantineId = `quar_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;

  const record = {
    id: quarantineId,
    bookingId: b.externalOrderId || b.wbpBookingId || "N/A",
    externalOrderId: b.externalOrderId || "N/A",
    channexBookingId: b.channexBookingId || null,
    channexRevisionId: b.channexRevisionId || null,
    otaReservationCode: b.otaReservationCode || b.ota_reservation_code || null,
    otaHotelId: b.otaHotelId || null,
    channexChannelId: b.channexChannelId || null,
    roomsCount: Number(b.roomsCount) || (Array.isArray(b.channexRooms) && b.channexRooms.length > 0 ? b.channexRooms.length : 1),
    channexRooms: Array.isArray(b.channexRooms) ? b.channexRooms : [],
    rawPayload: b.rawPayload || null,
    rawPayloadId: b.rawPayloadId || null,
    source: b.source || "webhook",
    channel: b.channel || "booking",
    guestName: b.guestName || b.guest?.name || "Hóspede",
    guestEmail: b.guestEmail || b.guest?.email || "",
    guestPhone: b.guestPhone || b.guest?.phone || "",
    guestCountry: b.guestCountry || "BR",
    checkinDate: b.checkinDate,
    checkoutDate: b.checkoutDate,
    nights: b.nights,
    adults: b.adults || 1,
    children: b.children || 0,
    infants: b.infants || 0,
    guestCount: Math.max(1, Number(b.guestCount || 0), (Number(b.adults) || 1) + (Number(b.children) || 0) + (Number(b.infants) || 0)),
    hasPet: Boolean(b.hasPet || Number(b.petCount || 0) > 0),
    petCount: Math.max(0, Number(b.petCount || 0)),
    otaPetFeeInclusive: Number(b.otaPetFeeInclusive || 0),
    occupancyMeta: b.occupancyMeta || null,
    totalPrice: b.totalPrice || 0,
    currency: b.currency || "BRL",
    commissionAmount: b.commissionAmount ?? null,
    cleaningFee: Number(b.cleaningFee || 0),
    cleaningFeeExclusive: Number(b.cleaningFeeExclusive || 0),
    cleaningFeeInclusive: b.cleaningFeeInclusive !== false,
    otaCharges: Array.isArray(b.otaCharges) ? b.otaCharges : [],
    otaReservationCode: b.otaReservationCode || null,
    deposits: b.deposits ?? null,
    collectedTaxes: b.collectedTaxes ?? null,
    notes: b.notes || "",
    dailyRates: Array.isArray(b.dayRates)
      ? b.dayRates.map((d) => ({ date: normalizeDateStr(d.Date || d.date), rate: Number(d.Rate ?? d.rate ?? 0), channel: b.channel || "booking" }))
      : [],
    requestedRoomCategory: b.requestedRoomCategory || b.roomCategory || null,
    bedPreference: b.bedPreference || (b.twoSingleBeds ? "two_single" : "queen"),
    twoSingleBeds: Boolean(b.twoSingleBeds),
    ratePlanId: b.ratePlanId || "sem_cafe",
    breakfastIncluded: Boolean(b.includeBreakfast),
    paymentCollect: b.paymentCollect || "Channel",
    isModification: Boolean(b.isModification),
    isCancellation: Boolean(b.isCancellation),
    reason, // OVERBOOKING | CATEGORY_OVERBOOKING | CONFLICT | MAINTENANCE_BLOCKED | CHECKED_IN_CANCELLATION | MODIFICATION_CONFLICT | AMBIGUOUS_MATCH | MALFORMED_PAYLOAD | UNMAPPED_ROOM_OR_RATE
    reasonDetails,
    isVirtualCard: Boolean(b.isVirtualCard),
    virtualCardMeta: b.virtualCardMeta || null,
    cardReference: {
      maskedPan: b.cardLast4 ? `**** **** **** ${b.cardLast4}` : "",
      cardBrand: b.cardBrand || "",
      cardExpMonth: b.cardExpMonth || "",
      cardExpYear: b.cardExpYear || "",
      isVirtualCard: Boolean(b.isVirtualCard),
      virtualCardMeta: b.virtualCardMeta || null
    },
    status: "pending",
    createdAt: new Date().toISOString(),
    resolvedAt: null,
    resolvedBy: null,
    resolutionAction: null,
    resolutionNotes: null,
    assignedFlatNumber: null,
    assignedFlatId: null,
    createdReservationId: null,
    createdReservationCode: null
  };

  db.wbpQuarantine.unshift(record);

  const mgr = alertsManager || getAlertsManager();
  if (mgr && typeof mgr.sendImmediateQuarantineAlert === "function") {
    try {
      mgr.sendImmediateQuarantineAlert(record, db);
    } catch (err) {
      console.warn("[Quarantine] Falha no disparo de alerta ao gestor:", err.message);
    }
  }

  return record;
}

/**
 * Handles OTA cancellation requests.
 * Enforces check-in safety guard to protect active in-house guests.
 */
export function handleOtaCancellation({ db, normalized, alertsManager = null, vault = null }) {
  const reservations = Array.isArray(db?.reservations) ? db.reservations : [];
  const matching = reservations.filter((r) =>
    !r.isRoomMoveHistoricalSegment &&
    (
      (r.externalOrderId && String(r.externalOrderId) === String(normalized.externalOrderId)) ||
      (r.parentExternalOrderId && String(r.parentExternalOrderId) === String(normalized.externalOrderId)) ||
      (r.channexBookingId && normalized.channexBookingId && String(r.channexBookingId) === String(normalized.channexBookingId)) ||
      (r.wbpBookingId && String(r.wbpBookingId) === String(normalized.externalOrderId)) ||
      (r.otaReservationCode && normalized.otaReservationCode && String(r.otaReservationCode) === String(normalized.otaReservationCode)) ||
      (r.ota_reservation_code && normalized.otaReservationCode && String(r.ota_reservation_code) === String(normalized.otaReservationCode)) ||
      (r.code && String(r.code) === String(normalized.externalOrderId))
    )
  );

  if (matching.length === 0) {
    const manualMatch = findBestManualMatch(db, normalized);
    if (manualMatch?.scoreResult?.isSafeMatch && manualMatch.bestMatch) {
      applySafeReconciliationLink(manualMatch.bestMatch, normalized, { db });
      matching.push(manualMatch.bestMatch);
    }
  }

  if (matching.length === 0) {
    return routeToQuarantine({
      db,
      booking: normalized,
      reason: "CONFLICT",
      reasonDetails: { message: `Cancelamento recebido para reserva #${normalized.externalOrderId} não encontrada no PMS.` },
      alertsManager
    });
  }

  const existing = matching[0];

  const isCheckedIn = matching.some((r) =>
    r.status === "checked_in" ||
    r.status === "hospedado" ||
    r.status === "checkin_realizado" ||
    r.checkedIn === true ||
    Boolean(r.checkedInAt)
  );

  if (isCheckedIn) {
    return routeToQuarantine({
      db,
      booking: normalized,
      reason: "CHECKED_IN_CANCELLATION",
      reasonDetails: {
        message: `Hóspede já realizou check-in (status=${existing.status}, checkedInAt=${existing.checkedInAt || "sim"}). Cancelamento bloqueado automaticamente.`,
        reservationId: existing.id,
        reservationCode: existing.code,
        flatNumber: existing.flatNumber
      },
      alertsManager
    });
  }

  for (const resItem of matching) {
    resItem.status = "cancelada";
    resItem.cancelledAt = new Date().toISOString();
    resItem.cancelReason = `Cancelamento automático via OTA (${normalized.provider === "channex" ? "Channex.io" : "WebBookingPro"})`;

    try {
      const v = vault || getCardVault();
      v.purgeCard(resItem.id, "cancelled_without_penalty", db);
      if (normalized.externalOrderId) {
        v.purgeCard(normalized.externalOrderId, "cancelled_without_penalty", db);
      }
      resItem.vaultStatus = "purged";
    } catch (_) {}

    if (!Array.isArray(resItem.auditLogs)) resItem.auditLogs = [];
    resItem.auditLogs.push({
      timestamp: new Date().toISOString(),
      action: "OTA_CANCELLATION_APPLIED",
      details: `Reserva cancelada via OTA. Flat ${resItem.flatNumber} liberado.`
    });
  }

  try {
    const minCheckin = matching.reduce(
      (acc, r) => (r.checkinDate && r.checkinDate < acc ? r.checkinDate : acc),
      existing.checkinDate
    );
    const maxCheckout = matching.reduce(
      (acc, r) => (r.checkoutDate && r.checkoutDate > acc ? r.checkoutDate : acc),
      existing.checkoutDate
    );
    notifyPmsMutation(db, {
      type: "reservation_cancelled",
      checkinDate: minCheckin,
      checkoutDate: maxCheckout
    });
  } catch (_) {}

  return {
    success: true,
    action: "cancelled",
    reservationId: existing.id,
    code: existing.code,
    cancelledCount: matching.length
  };
}

/**
 * Hidrata `guestPhone` em reservas OTA já importadas quando uma revisão posterior (modification / re-delivery)
 * traz finalmente o telefone do hóspede (antes ausente ou sem WhatsApp) e aciona a régua `reservation_created`
 * caso a confirmação inicial ainda não tenha sido enviada.
 */
function backfillMissingGuestPhoneFromOtaRevision({ db, targetReservations = [], normalized = {}, options = {} }) {
  const incomingPhone = String(normalized?.guestPhone || "").trim();
  const incomingDigits = incomingPhone.replace(/\D/g, "");
  if (incomingDigits.length < 10) {
    return { backfilled: false, triggeredWhatsApp: false, updatedCodes: [] };
  }

  const list = Array.isArray(targetReservations) ? targetReservations : [targetReservations].filter(Boolean);
  const cancelledSet = new Set(["cancelada", "cancelado", "cancelled", "expirada", "expired", "no_show"]);
  const nowIso = new Date().toISOString();
  const updatedReservations = [];

  for (const res of list) {
    if (!res || res.isRoomMoveHistoricalSegment) continue;
    const st = String(res.status || "").toLowerCase().trim();
    if (cancelledSet.has(st)) continue;

    // Em pacotes multi-flat onde o solicitante não é o Hóspede 1, hidrata apenas o telefone do solicitante se vazio
    const isMultiPkg = Boolean(res.packageCode || res.packageId);
    if (isMultiPkg && res.requesterIsGuest1 === false) {
      const existingReqDigits = String(res.requesterPhone || res.requesterInfo?.whatsapp || res.requesterInfo?.phone || "").replace(/\D/g, "");
      if (existingReqDigits.length < 10) {
        res.requesterPhone = incomingPhone;
        res.requesterInfo = {
          ...(res.requesterInfo || {}),
          phone: incomingPhone,
          whatsapp: incomingPhone
        };
        res.updatedAt = nowIso;
        updatedReservations.push({ res, isPackageRequester: true });
      }
      continue;
    }

    const existingDigits = String(res.guestPhone || "").replace(/\D/g, "");
    if (existingDigits.length >= 10 && res.guestPhoneHasNoWhatsApp !== true) {
      continue;
    }

    res.guestPhone = incomingPhone;
    res.whatsappPhone = incomingPhone;
    res.guestPhoneHasNoWhatsApp = false;
    res.guestPhoneUpdatedAt = nowIso;
    res.updatedAt = nowIso;

    if (Array.isArray(res.guests) && res.guests[0]) {
      const g0Digits = String(res.guests[0].phone || res.guests[0].whatsapp || "").replace(/\D/g, "");
      if (g0Digits.length < 10) {
        res.guests[0].phone = incomingPhone;
        res.guests[0].whatsapp = incomingPhone;
      }
    }

    if (Array.isArray(db?.guests) && res.guestId != null) {
      const crmG = db.guests.find((g) => g && String(g.id) === String(res.guestId));
      if (crmG && String(crmG.phone || crmG.whatsapp || "").replace(/\D/g, "").length < 10) {
        crmG.phone = incomingPhone;
        crmG.whatsapp = incomingPhone;
        crmG.updatedAt = nowIso;
      }
    }

    if (!Array.isArray(res.auditLogs)) res.auditLogs = [];
    res.auditLogs.unshift({
      timestamp: nowIso,
      action: "OTA_REVISION_PHONE_BACKFILLED",
      details: `Telefone do hóspede (${incomingPhone}) hidratado automaticamente por revisão posterior da OTA.`
    });

    updatedReservations.push({ res, isPackageRequester: false });
  }

  if (updatedReservations.length === 0) {
    return { backfilled: false, triggeredWhatsApp: false, updatedCodes: [] };
  }

  const triggerImmediateFn =
    typeof options?.triggerImmediateWhatsApp === "function"
      ? options.triggerImmediateWhatsApp
      : (typeof globalThis.triggerImmediateWhatsApp === "function" ? globalThis.triggerImmediateWhatsApp : null);
  const saveDbFn =
    typeof options?.saveDatabase === "function"
      ? options.saveDatabase
      : (typeof globalThis.saveDatabase === "function" ? globalThis.saveDatabase : null);
  const resolvedBaseUrl = String(
    options?.baseUrl ||
    db?.settings?.baseUrl ||
    (typeof process !== "undefined" && (process.env?.SERVER_BASE_URL || process.env?.APP_BASE_URL)) ||
    "https://corpflats.com.br"
  ).replace(/\/+$/, "");

  let triggeredWhatsApp = false;
  const history = Array.isArray(db?.whatsappHistory) ? db.whatsappHistory : [];
  for (const item of updatedReservations) {
    if (item.isPackageRequester || !triggerImmediateFn) continue;
    const r = item.res;
    const alreadySentInitial = history.some(
      (h) =>
        h &&
        h.triggerEvent === "reservation_created" &&
        h.status === "sent" &&
        ((r.code && String(h.reservationCode || "") === String(r.code)) ||
          (r.id != null && String(h.reservationId || "") === String(r.id)))
    );
    if (alreadySentInitial) continue;
    triggeredWhatsApp = true;
    Promise.resolve(
      triggerImmediateFn(db, saveDbFn, "reservation_created", r, resolvedBaseUrl)
    ).catch((err) => {
      console.warn(
        `[WBP Inbox] Aviso ao disparar régua após backfill de telefone OTA (${r.code || r.id}):`,
        err?.message || err
      );
    });
  }

  return {
    backfilled: true,
    triggeredWhatsApp,
    updatedCodes: updatedReservations.map((u) => u.res.code || u.res.id)
  };
}

/**
 * Handles OTA modification requests.
 * Evaluates 3-tier reallocation logic: same flat -> alternate flat -> quarantine on conflict.
 * Supports both single-room and multi-room Channex bookings.
 */
export function handleOtaModification({ db, normalized, alertsManager = null, options = {} }) {
  const reservations = Array.isArray(db?.reservations) ? db.reservations : [];
  const matching = reservations.filter((r) =>
    !r.isRoomMoveHistoricalSegment &&
    r.status !== "cancelada" &&
    r.status !== "cancelled" &&
    (
      (r.externalOrderId && String(r.externalOrderId) === String(normalized.externalOrderId)) ||
      (r.parentExternalOrderId && String(r.parentExternalOrderId) === String(normalized.externalOrderId)) ||
      (r.channexBookingId && normalized.channexBookingId && String(r.channexBookingId) === String(normalized.channexBookingId)) ||
      (r.wbpBookingId && String(r.wbpBookingId) === String(normalized.externalOrderId)) ||
      (r.otaReservationCode && normalized.otaReservationCode && String(r.otaReservationCode) === String(normalized.otaReservationCode)) ||
      (r.ota_reservation_code && normalized.otaReservationCode && String(r.ota_reservation_code) === String(normalized.otaReservationCode))
    )
  );

  if (matching.length === 0) {
    const manualMatch = findBestManualMatch(db, normalized);
    if (manualMatch?.scoreResult?.isSafeMatch && manualMatch.bestMatch) {
      applySafeReconciliationLink(manualMatch.bestMatch, normalized, { db });
      matching.push(manualMatch.bestMatch);
    }
  }

  if (matching.length === 0) {
    return routeToQuarantine({
      db,
      booking: normalized,
      reason: "CONFLICT",
      reasonDetails: { message: `Modificação recebida para reserva #${normalized.externalOrderId} não encontrada no PMS.` },
      alertsManager
    });
  }

  const existing = matching[0];
  const isMultiRoomMod =
    matching.length > 1 || (Array.isArray(normalized.channexRooms) && normalized.channexRooms.length > 1);

  if (isMultiRoomMod) {
    const roomsSpecs =
      Array.isArray(normalized.channexRooms) && normalized.channexRooms.length > 0
        ? normalized.channexRooms
        : [
            {
              index: 0,
              checkinDate: normalized.checkinDate,
              checkoutDate: normalized.checkoutDate,
              nights: normalized.nights,
              amount: normalized.totalPrice,
              adults: normalized.adults,
              children: normalized.children,
              infants: normalized.infants || 0,
              guestCount: normalized.guestCount,
              ratePlanId: normalized.ratePlanId,
              includeBreakfast: normalized.includeBreakfast
            }
          ];

    let minDate = matching.reduce(
      (acc, r) => (r.checkinDate && r.checkinDate < acc ? r.checkinDate : acc),
      existing.checkinDate
    );
    let maxDate = matching.reduce(
      (acc, r) => (r.checkoutDate && r.checkoutDate > acc ? r.checkoutDate : acc),
      existing.checkoutDate
    );

    const usedFlatNumbers = [];
    const matchingIds = new Set(matching.map((r) => r.id));
    const plannedUpdates = [];

    for (let i = 0; i < roomsSpecs.length; i++) {
      const spec = roomsSpecs[i];
      if (spec.checkinDate < minDate) minDate = spec.checkinDate;
      if (spec.checkoutDate > maxDate) maxDate = spec.checkoutDate;

      const targetRes = matching[i] || null;
      const nights = getNightsBetween(spec.checkinDate, spec.checkoutDate);

      if (targetRes) {
        let sameFlatFree = !usedFlatNumbers.includes(String(targetRes.flatNumber));
        const currentFlatRef = { id: targetRes.flatId, number: targetRes.flatNumber };
        if (sameFlatFree) {
          for (const night of nights) {
            const check = checkFlatBlockedOnNight(currentFlatRef, night, db, {
              excludeReservationId: targetRes.id
            });
            if (check.isBlocked && (!check.details?.reservationId || !matchingIds.has(check.details.reservationId))) {
              sameFlatFree = false;
              break;
            }
          }
        }

        if (sameFlatFree) {
          usedFlatNumbers.push(String(targetRes.flatNumber));
          plannedUpdates.push({
            type: "update_same",
            targetRes,
            spec,
            flat: currentFlatRef
          });
          continue;
        }

        const alloc = allocateFairShareFlat(spec.checkinDate, spec.checkoutDate, {
          db,
          roomCategory: spec.roomCategory || normalized.roomCategory || null,
          excludeReservationId: targetRes.id,
          excludeFlatNumbers: usedFlatNumbers
        });
        if (!alloc.allocated || !alloc.flat) {
          return routeToQuarantine({
            db,
            booking: normalized,
            reason: "MODIFICATION_CONFLICT",
            reasonDetails: {
              message: `Modificação multi-quarto não pode ser acomodada no quarto #${i + 1} (${spec.checkinDate} a ${spec.checkoutDate}).`,
              existingReservationId: targetRes.id,
              existingReservationCode: targetRes.code
            },
            alertsManager
          });
        }

        usedFlatNumbers.push(String(alloc.flat.number));
        plannedUpdates.push({
          type: "update_reallocated",
          targetRes,
          spec,
          flat: alloc.flat
        });
      } else {
        const alloc = allocateFairShareFlat(spec.checkinDate, spec.checkoutDate, {
          db,
          roomCategory: spec.roomCategory || normalized.roomCategory || null,
          excludeFlatNumbers: usedFlatNumbers
        });
        if (!alloc.allocated || !alloc.flat) {
          return routeToQuarantine({
            db,
            booking: normalized,
            reason: "MODIFICATION_CONFLICT",
            reasonDetails: {
              message: `Modificação multi-quarto adicionou quarto #${i + 1}, mas não há flat disponível para ${spec.checkinDate} a ${spec.checkoutDate}.`,
              existingReservationId: existing.id,
              existingReservationCode: existing.code
            },
            alertsManager
          });
        }
        usedFlatNumbers.push(String(alloc.flat.number));
        plannedUpdates.push({
          type: "create_extra_room",
          spec,
          flat: alloc.flat,
          roomIndex: i
        });
      }
    }

    // Garante vínculo de Pacote Multi-Flat (PKG-XXXXXX) caso a modificação tenha múltiplos quartos
    let modPkgCode = String(existing.packageCode || existing.packageId || "").trim().toUpperCase();
    let modPkgToken = String(existing.requesterPortalToken || "").trim();
    const finalTotalRoomsMod = Math.max(roomsSpecs.length, matching.length);
    if (roomsSpecs.length > 1) {
      if (!modPkgCode) {
        modPkgCode = generatePackageCode(db);
      }
      if (!modPkgToken) {
        modPkgToken = crypto.randomBytes(16).toString("hex");
      }
      const reqEmailCleanMod = isOtaRelayEmailAddress(existing.requesterEmail || normalized.guestEmail)
        ? ""
        : String(existing.requesterEmail || normalized.guestEmail || "").trim();
      for (let mIdx = 0; mIdx < matching.length; mIdx++) {
        const mr = matching[mIdx];
        mr.packageId = modPkgCode;
        mr.packageCode = modPkgCode;
        mr.isPackageReservation = true;
        mr.packageIndex = mIdx + 1;
        mr.packageTotalFlats = roomsSpecs.length;
        mr.packageActiveFlats = roomsSpecs.length;
        mr.isPackagePrimary = mIdx === 0;
        mr.requesterPortalToken = modPkgToken;
        if (!mr.requesterName) mr.requesterName = normalized.guestName || existing.requesterName || existing.guestName;
        if (!mr.requesterPhone && normalized.guestPhone) mr.requesterPhone = normalized.guestPhone;
        if (!mr.requesterEmail && reqEmailCleanMod) mr.requesterEmail = reqEmailCleanMod;
        if (!mr.requesterInfo) {
          mr.requesterInfo = {
            name: mr.requesterName || normalized.guestName || "Solicitante",
            phone: mr.requesterPhone || "",
            whatsapp: mr.requesterPhone || "",
            email: mr.requesterEmail || "",
            type: mr.requesterType || "other_person"
          };
        }
      }
    }

    let anyReallocated = false;
    for (const plan of plannedUpdates) {
      if (plan.type === "update_same" || plan.type === "update_reallocated") {
        const r = plan.targetRes;
        const spec = plan.spec;
        const before = {
          flatId: r.flatId,
          flatNumber: r.flatNumber,
          checkinDate: r.checkinDate,
          checkoutDate: r.checkoutDate,
          totalAmount: r.totalAmount,
          breakfastIncluded: r.breakfastIncluded,
          guestCount: r.guestCount
        };
        const prevFlat = r.flatNumber;
        if (plan.type === "update_reallocated") {
          r.flatId = plan.flat.id;
          r.flatNumber = String(plan.flat.number);
          anyReallocated = true;
        }
        r.checkinDate = spec.checkinDate;
        r.checkoutDate = spec.checkoutDate;
        const specTotal = Number(spec.amount || normalized.totalPrice);
        r.totalAmount = specTotal;
        r.dailyRate = spec.nights > 0 ? Number((specTotal / spec.nights).toFixed(2)) : specTotal;
        r.breakfastIncluded = Boolean(spec.includeBreakfast);
        r.ratePlanId = spec.ratePlanId || normalized.ratePlanId;
        if (spec.parentRatePlanId || normalized.parentRatePlanId) {
          r.parentRatePlanId = spec.parentRatePlanId || normalized.parentRatePlanId;
        }
        r.adults = Number(spec.adults || 1);
        r.children = Number(spec.children || 0);
        r.infants = Number(spec.infants || 0);
        r.guestCount = Math.max(1, Number(spec.guestCount || 0), r.adults + r.children + r.infants);
        r.guestsCount = r.guestCount;
        r.numGuests = r.guestCount;
        if (normalized.channexRevisionId) {
          r.channexRevisionId = normalized.channexRevisionId;
        }
        if (spec.otaReservationCode || normalized.otaReservationCode) {
          r.otaReservationCode = spec.otaReservationCode || normalized.otaReservationCode;
          r.ota_reservation_code = r.otaReservationCode;
        }
        if (normalized.deposits !== undefined) r.deposits = normalized.deposits;
        if (normalized.collectedTaxes !== undefined) {
          r.collectedTaxes = normalized.collectedTaxes;
          r.collected_taxes = normalized.collectedTaxes;
        }
        if (normalized.notes) {
          r.notes = normalized.notes;
          r.specialRequests = extractGuestSpecialRequestsFromOtaNotes(normalized.notes);
        }
        if (spec.roomCategory !== undefined && spec.roomCategory !== null) {
          r.requestedRoomCategory = spec.roomCategory;
          r.twoSingleBeds = spec.roomCategory === "flat_twin";
          r.bedPreference = r.twoSingleBeds ? "two_single" : "queen";
        }
        if (spec.cleaningFee !== undefined) {
          r.cleaningFee = Number(spec.cleaningFee || 0);
          r.cleaningFeeInclusive = spec.cleaningFeeInclusive !== false;
          r.extraChargesAtProperty = Number(spec.cleaningFeeExclusive || 0);
        }

        const after = {
          flatId: r.flatId,
          flatNumber: r.flatNumber,
          checkinDate: r.checkinDate,
          checkoutDate: r.checkoutDate,
          totalAmount: r.totalAmount,
          breakfastIncluded: r.breakfastIncluded,
          guestCount: r.guestCount
        };

        if (!Array.isArray(r.auditLogs)) r.auditLogs = [];
        r.auditLogs.push({
          timestamp: new Date().toISOString(),
          action:
            plan.type === "update_reallocated"
              ? "OTA_MODIFICATION_REALLOCATED"
              : "OTA_MODIFICATION_APPLIED_SAME_FLAT",
          details:
            plan.type === "update_reallocated"
              ? `Modificação multi-quarto realocada do Flat ${prevFlat} para Flat ${r.flatNumber}.`
              : `Modificação multi-quarto aplicada no mesmo Flat ${r.flatNumber}.`,
          before,
          after
        });

        if (!Array.isArray(r.modificationHistory)) r.modificationHistory = [];
        r.modificationHistory.push({
          timestamp: new Date().toISOString(),
          source: "OTA_MODIFICATION",
          before,
          after
        });
        r.history = r.modificationHistory;
      } else if (plan.type === "create_extra_room") {
        const spec = plan.spec;
        const rFlatNumber = String(plan.flat.number);
        const rTotal = Number(spec.amount || normalized.totalPrice);
        const rCommPct = resolveOtaDefaultCommissionPct(db, normalized.channel, {
          hotelId: normalized.otaHotelId,
          channelId: normalized.channexChannelId,
          includeBreakfast: Boolean(spec.includeBreakfast)
        });
        const rCommission = Number((rTotal * rCommPct).toFixed(2));
        const rNet = Number((rTotal - rCommission).toFixed(2));
        const isPropertyCollect = normalized.paymentCollect === "Property";
        const nextId = db.reservations.reduce((max, item) => Math.max(max, Number(item.id) || 0), 0) + 1;
        const randSuffix = Math.floor(1000 + Math.random() * 9000);
        const code = `RES-${rFlatNumber}-${randSuffix}`;
        const roomOtaCode = spec.otaReservationCode || normalized.otaReservationCode || null;

        const modExtraReqEmail = isOtaRelayEmailAddress(existing.requesterEmail || normalized.guestEmail)
          ? ""
          : String(existing.requesterEmail || normalized.guestEmail || "").trim();
        const modExtraReqPhone = String(existing.requesterPhone || existing.requesterInfo?.whatsapp || normalized.guestPhone || "").trim();
        const modExtraReqName = String(existing.requesterName || existing.otaBookerName || normalized.guestName || "Solicitante").trim();
        const extraAdults = Number(spec.adults || 1);
        const extraChildren = Number(spec.children || 0);
        const extraInfants = Number(spec.infants || 0);
        const extraTotalGuests = Math.max(1, Number(spec.guestCount || 0), extraAdults + extraChildren + extraInfants);
        const extraGuestsArr = [
          { index: 1, isMain: true, name: "", phone: "", email: "", cpf: "", document: "", informLater: true }
        ];
        if (extraTotalGuests >= 2) {
          extraGuestsArr.push({ index: 2, isMain: false, name: "", phone: "", email: "", cpf: "", document: "", informLater: true });
        }

        db._guestReconcileNeeded = true;
        db.reservations.push({
          id: nextId,
          code,
          reservationCode: code,
          ...(modPkgCode
            ? {
                packageId: modPkgCode,
                packageCode: modPkgCode,
                isPackageReservation: true,
                packageIndex: plan.roomIndex + 1,
                packageTotalFlats: roomsSpecs.length,
                packageActiveFlats: roomsSpecs.length,
                isPackagePrimary: false,
                requesterPortalToken: modPkgToken,
                requesterType: "other_person",
                requesterIsGuest1: false,
                informGuestsLater: true,
                guestPending: true,
                guest2InformLater: extraTotalGuests >= 2,
                hideFinancialForGuest: true,
                nfHideFromGuest: true,
                requesterName: modExtraReqName,
                requesterPhone: modExtraReqPhone,
                requesterEmail: modExtraReqEmail,
                requesterInfo: {
                  name: modExtraReqName,
                  phone: modExtraReqPhone,
                  whatsapp: modExtraReqPhone,
                  email: modExtraReqEmail,
                  type: "other_person"
                },
                otaBookerName: normalized.guestName || modExtraReqName,
                packagePricingMode: "sum"
              }
            : {}),
          flatId: plan.flat.id,
          flatNumber: rFlatNumber,
          guestName: modPkgCode ? "A Definir (Aguardando Solicitante)" : normalized.guestName,
          guestEmail: modPkgCode ? "" : normalized.guestEmail,
          guestPhone: modPkgCode ? "" : normalized.guestPhone,
          ...(modPkgCode ? { guests: extraGuestsArr } : {}),
          checkinDate: spec.checkinDate,
          checkoutDate: spec.checkoutDate,
          guestCount: extraTotalGuests,
          guestsCount: extraTotalGuests,
          numGuests: extraTotalGuests,
          adults: extraAdults,
          children: extraChildren,
          infants: extraInfants,
          totalAmount: rTotal,
          dailyRate: spec.nights > 0 ? Number((rTotal / spec.nights).toFixed(2)) : rTotal,
          paidAmount: isPropertyCollect ? 0 : rTotal,
          netAmount: rNet,
          commissionAmount: rCommission,
          deposits: normalized.deposits ?? null,
          collectedTaxes: normalized.collectedTaxes ?? null,
          collected_taxes: normalized.collectedTaxes ?? null,
          paymentStatus: isPropertyCollect ? "pendente" : "pago_total",
          paymentMethod: normalized.channel,
          paymentCollect: normalized.paymentCollect,
          collectAtCheckin: isPropertyCollect,
          channel: normalized.channel,
          externalOrderId: `${normalized.externalOrderId}-R${plan.roomIndex + 1}`,
          parentExternalOrderId: normalized.externalOrderId,
          wbpBookingId: normalized.wbpBookingId,
          channexBookingId: normalized.channexBookingId || null,
          channexRevisionId: normalized.channexRevisionId || null,
          otaReservationCode: roomOtaCode,
          ota_reservation_code: roomOtaCode,
          breakfastIncluded: Boolean(spec.includeBreakfast),
          ratePlanId: spec.ratePlanId || normalized.ratePlanId,
          parentRatePlanId: spec.parentRatePlanId || normalized.parentRatePlanId || null,
          requestedRoomCategory: spec.roomCategory || normalized.roomCategory || null,
          bedPreference: spec.twoSingleBeds ? "two_single" : "queen",
          twoSingleBeds: Boolean(spec.twoSingleBeds),
          cleaningFee: Number(spec.cleaningFee || 0),
          cleaningFeeInclusive: spec.cleaningFeeInclusive !== false,
          extraChargesAtProperty: Number(spec.cleaningFeeExclusive || 0),
          otaCharges: Array.isArray(spec.otaCharges) ? spec.otaCharges : [],
          notes: normalized.notes || "",
          specialRequests: extractGuestSpecialRequestsFromOtaNotes(normalized.notes),
          status: "confirmada",
          createdAt: new Date().toISOString(),
          pixTxId: null,
          pixCopiaECola: null,
          wbpSynced: true,
          auditLogs: [
            {
              timestamp: new Date().toISOString(),
              action: "OTA_MODIFICATION_EXTRA_ROOM_ADDED",
              details: `Quarto adicional #${plan.roomIndex + 1} criado durante modificação OTA no Flat ${rFlatNumber}.`
            }
          ]
        });
      }
    }

    if (matching.length > roomsSpecs.length) {
      for (let j = roomsSpecs.length; j < matching.length; j++) {
        const extraRes = matching[j];
        const isCheckedIn =
          extraRes.status === "checked_in" ||
          extraRes.status === "hospedado" ||
          extraRes.status === "checkin_realizado" ||
          extraRes.checkedIn === true;
        if (!isCheckedIn) {
          extraRes.status = "cancelada";
          extraRes.cancelledAt = new Date().toISOString();
          extraRes.cancelReason = "Quarto removido em modificação multi-quarto via OTA";
        }
      }
    }

    const phoneBackfillMulti = backfillMissingGuestPhoneFromOtaRevision({
      db,
      targetReservations: matching,
      normalized,
      options
    });

    try {
      notifyPmsMutation(db, {
        type: "reservation_modified",
        checkinDate: minDate,
        checkoutDate: maxDate
      });
    } catch (_) {}

    return {
      success: true,
      action: anyReallocated ? "modified_reallocated" : "modified_same_flat",
      reservationId: existing.id,
      flatNumber: existing.flatNumber,
      modifiedRoomsCount: roomsSpecs.length,
      phoneBackfilled: phoneBackfillMulti.backfilled,
      whatsappTriggered: phoneBackfillMulti.triggeredWhatsApp
    };
  }

  const oldCheckin = existing.checkinDate;
  const oldCheckout = existing.checkoutDate;
  const isRoomMovedExisting = Boolean(existing.roomMoveGroupId && existing.roomMoveCutDate);
  const newCheckin =
    isRoomMovedExisting && normalized.checkinDate < existing.roomMoveCutDate
      ? existing.roomMoveCutDate
      : normalized.checkinDate;
  const newCheckout = normalized.checkoutDate;

  let priorSegmentsAccomTotal = 0;
  if (isRoomMovedExisting) {
    const priorSegments = reservations.filter(
      (r) =>
        r &&
        r.id !== existing.id &&
        r.roomMoveGroupId === existing.roomMoveGroupId &&
        r.isRoomMoveHistoricalSegment &&
        r.status !== "cancelada" &&
        r.status !== "cancelled"
    );
    for (const ps of priorSegments) {
      if (Array.isArray(ps.dailyRates) && ps.dailyRates.length > 0) {
        priorSegmentsAccomTotal += ps.dailyRates.reduce((s, d) => s + (Number(d?.rate ?? d?.amount) || 0), 0);
      } else {
        const psCharges = Array.isArray(ps.charges)
          ? ps.charges.reduce((s, c) => s + (Number(c?.amount) || 0), 0)
          : (Number(ps.cleaningFee) || 0);
        priorSegmentsAccomTotal += Math.max(0, (Number(ps.totalAmount) || 0) - psCharges);
      }
    }
    priorSegmentsAccomTotal = Number(priorSegmentsAccomTotal.toFixed(2));
  }

  const effectiveTotalPrice = isRoomMovedExisting
    ? Math.max(0, Number((Number(normalized.totalPrice || 0) - priorSegmentsAccomTotal).toFixed(2)))
    : Number(normalized.totalPrice || 0);
  const activeNightsCount =
    newCheckin && newCheckout && newCheckin < newCheckout
      ? getNightsBetween(newCheckin, newCheckout).length
      : Math.max(1, Number(normalized.nights) || 1);
  const effectiveDailyRate =
    activeNightsCount > 0 ? Number((effectiveTotalPrice / activeNightsCount).toFixed(2)) : effectiveTotalPrice;

  const applyAdjustedDailyRates = (targetRes) => {
    const stayNights = getNightsBetween(newCheckin, newCheckout);
    if (stayNights.length === 0) return;
    const resolveRateChannel = (nightDate) => {
      if (targetRes._manualChannelProtected && targetRes.channel) {
        const prevMatch = Array.isArray(targetRes.dailyRates)
          ? targetRes.dailyRates.find((d) => d?.date === nightDate && d?.channel)
          : null;
        return prevMatch?.channel || targetRes.channel;
      }
      return targetRes.channel || normalized.channel || "booking";
    };
    if (Array.isArray(normalized.dayRates) && normalized.dayRates.length > 0) {
      const filtered = normalized.dayRates
        .map((d) => {
          const dt = normalizeDateStr(d.Date || d.date);
          return {
            date: dt,
            rate: Number(d.Rate ?? d.rate ?? 0),
            channel: resolveRateChannel(dt)
          };
        })
        .filter((d) => d.date && d.date >= newCheckin && d.date < newCheckout);
      if (filtered.length === stayNights.length) {
        targetRes.dailyRates = filtered;
        return;
      }
    }
    if (isRoomMovedExisting || (Array.isArray(targetRes.dailyRates) && targetRes.dailyRates.length > 0)) {
      const baseRate = Number((Math.floor((effectiveTotalPrice / stayNights.length) * 100) / 100).toFixed(2));
      const rem = Number((effectiveTotalPrice - baseRate * stayNights.length).toFixed(2));
      targetRes.dailyRates = stayNights.map((dt, idx) => ({
        date: dt,
        rate: idx === stayNights.length - 1 ? Math.max(0, Number((baseRate + rem).toFixed(2))) : baseRate,
        channel: resolveRateChannel(dt)
      }));
    }
  };

  const before = {
    flatId: existing.flatId,
    flatNumber: existing.flatNumber,
    checkinDate: existing.checkinDate,
    checkoutDate: existing.checkoutDate,
    totalAmount: existing.totalAmount,
    breakfastIncluded: existing.breakfastIncluded,
    guestCount: existing.guestCount
  };

  // Case A: Is the current flat available (and category-compatible) for the new dates?
  const nights = getNightsBetween(newCheckin, newCheckout);
  const allFlatsForCheck = getCanonicalFlats(db);
  const currentFlatObj = allFlatsForCheck.find(
    (f) => String(f.number) === String(existing.flatNumber) || String(f.id) === String(existing.flatId)
  ) || { id: existing.flatId, number: existing.flatNumber };
  let sameFlatFree = !(normalized.roomCategory === "flat_twin" && !isConvertibleTwinFlat(currentFlatObj));
  const currentFlatRef = { id: existing.flatId, number: existing.flatNumber };
  if (sameFlatFree) {
    for (const night of nights) {
      const check = checkFlatBlockedOnNight(currentFlatRef, night, db, {
        excludeReservationId: existing.id
      });
      if (check.isBlocked) {
        sameFlatFree = false;
        break;
      }
    }
  }

  if (sameFlatFree) {
    existing.checkinDate = newCheckin;
    existing.checkoutDate = newCheckout;
    if (isRoomMovedExisting && normalized.checkinDate < existing.roomMoveCutDate) {
      existing.originalStayCheckinDate = normalized.checkinDate;
    }
    existing.totalAmount = effectiveTotalPrice;
    existing.totalPrice = effectiveTotalPrice;
    existing.dailyRate = effectiveDailyRate;
    applyAdjustedDailyRates(existing);
    if (normalized.netAmount != null) existing.netAmount = normalized.netAmount;
    if (normalized.commissionAmount != null) existing.commissionAmount = normalized.commissionAmount;
    existing.breakfastIncluded = normalized.includeBreakfast;
    existing.ratePlanId = normalized.ratePlanId;
    if (normalized.parentRatePlanId) existing.parentRatePlanId = normalized.parentRatePlanId;
    existing.adults = Number(normalized.adults || 1);
    existing.children = Number(normalized.children || 0);
    existing.infants = Number(normalized.infants || 0);
    existing.guestCount = Math.max(1, existing.adults + existing.children + existing.infants);
    existing.guestsCount = existing.guestCount;
    existing.numGuests = existing.guestCount;
    if (normalized.hasPet && Number(normalized.petCount || 0) > 0 && !existing.hasPet) {
      const petModRes = applyAutoPendingPetFeeToReservation(db, existing, {
        petCount: Number(normalized.petCount || 1),
        nights: activeNightsCount,
        otaPetFeeInclusive: Number(normalized.otaPetFeeInclusive || 0),
        source: "ota_modification_pet_auto"
      });
      if (petModRes.applied && (existing.guestPhone || existing.guestEmail)) {
        Promise.resolve(
          ensurePixAndDispatchPendingPetFeeForReservation(db, existing, {
            baseUrl: options?.baseUrl || db?.settings?.baseUrl || "https://corpflats.com.br"
          })
        ).catch(() => {});
      }
    }
    if (normalized.channexRevisionId) {
      existing.channexRevisionId = normalized.channexRevisionId;
    }
    if (normalized.otaReservationCode) {
      existing.otaReservationCode = normalized.otaReservationCode;
      existing.ota_reservation_code = normalized.otaReservationCode;
    }
    if (normalized.deposits !== undefined) existing.deposits = normalized.deposits;
    if (normalized.collectedTaxes !== undefined) {
      existing.collectedTaxes = normalized.collectedTaxes;
      existing.collected_taxes = normalized.collectedTaxes;
    }
    if (normalized.notes) {
      existing.notes = normalized.notes;
      existing.specialRequests = extractGuestSpecialRequestsFromOtaNotes(normalized.notes);
    }
    if (normalized.roomCategory !== undefined && normalized.roomCategory !== null) {
      existing.requestedRoomCategory = normalized.roomCategory;
      existing.twoSingleBeds = normalized.roomCategory === "flat_twin";
      existing.bedPreference = existing.twoSingleBeds ? "two_single" : "queen";
    }
    if (normalized.cleaningFee !== undefined) {
      existing.cleaningFee = Number(normalized.cleaningFee || 0);
      existing.cleaningFeeInclusive = normalized.cleaningFeeInclusive !== false;
      existing.extraChargesAtProperty = Number(normalized.cleaningFeeExclusive || 0);
    }

    const after = {
      flatId: existing.flatId,
      flatNumber: existing.flatNumber,
      checkinDate: existing.checkinDate,
      checkoutDate: existing.checkoutDate,
      totalAmount: existing.totalAmount,
      breakfastIncluded: existing.breakfastIncluded,
      guestCount: existing.guestCount
    };

    if (!Array.isArray(existing.auditLogs)) existing.auditLogs = [];
    existing.auditLogs.push({
      timestamp: new Date().toISOString(),
      action: "OTA_MODIFICATION_APPLIED_SAME_FLAT",
      details: `Modificação aplicada no mesmo Flat ${existing.flatNumber} (${oldCheckin}/${oldCheckout} -> ${newCheckin}/${newCheckout}).`,
      before,
      after
    });

    if (!Array.isArray(existing.modificationHistory)) existing.modificationHistory = [];
    existing.modificationHistory.push({
      timestamp: new Date().toISOString(),
      source: "OTA_MODIFICATION",
      before,
      after
    });
    existing.history = existing.modificationHistory;

    const phoneBackfillSame = backfillMissingGuestPhoneFromOtaRevision({
      db,
      targetReservations: [existing],
      normalized,
      options
    });

    const minDate = oldCheckin < newCheckin ? oldCheckin : newCheckin;
    const maxDate = oldCheckout > newCheckout ? oldCheckout : newCheckout;
    try {
      notifyPmsMutation(db, {
        type: "reservation_modified",
        checkinDate: minDate,
        checkoutDate: maxDate
      });
    } catch (_) {}

    return {
      success: true,
      action: "modified_same_flat",
      reservationId: existing.id,
      flatNumber: existing.flatNumber,
      phoneBackfilled: phoneBackfillSame.backfilled,
      whatsappTriggered: phoneBackfillSame.triggeredWhatsApp,
      before,
      after
    };
  }

  // Case B: Try alternate flat via Fair-Share
  const alloc = allocateFairShareFlat(newCheckin, newCheckout, {
    db,
    roomCategory: normalized.roomCategory || null,
    excludeReservationId: existing.id
  });

  if (alloc.allocated && alloc.flat) {
    const prevFlat = existing.flatNumber;
    existing.flatId = alloc.flat.id;
    existing.flatNumber = String(alloc.flat.number);
    existing.checkinDate = newCheckin;
    existing.checkoutDate = newCheckout;
    try {
      if (typeof globalThis.notifyAdminAllocateLastUsed === "function") {
        globalThis.notifyAdminAllocateLastUsed({
          reservation: existing,
          flat: alloc.flat,
          sourceLabel: `OTA Modificação (${normalized.channel || "Channex"})`,
          targetDb: db
        });
      }
    } catch (_) {}
    if (isRoomMovedExisting && normalized.checkinDate < existing.roomMoveCutDate) {
      existing.originalStayCheckinDate = normalized.checkinDate;
    }
    existing.totalAmount = effectiveTotalPrice;
    existing.totalPrice = effectiveTotalPrice;
    existing.dailyRate = effectiveDailyRate;
    applyAdjustedDailyRates(existing);
    if (normalized.netAmount != null) existing.netAmount = normalized.netAmount;
    if (normalized.commissionAmount != null) existing.commissionAmount = normalized.commissionAmount;
    existing.breakfastIncluded = normalized.includeBreakfast;
    existing.ratePlanId = normalized.ratePlanId;
    if (normalized.parentRatePlanId) existing.parentRatePlanId = normalized.parentRatePlanId;
    existing.adults = Number(normalized.adults || 1);
    existing.children = Number(normalized.children || 0);
    existing.infants = Number(normalized.infants || 0);
    existing.guestCount = Math.max(1, existing.adults + existing.children + existing.infants);
    existing.guestsCount = existing.guestCount;
    existing.numGuests = existing.guestCount;
    if (normalized.hasPet && Number(normalized.petCount || 0) > 0 && !existing.hasPet) {
      const petModRes = applyAutoPendingPetFeeToReservation(db, existing, {
        petCount: Number(normalized.petCount || 1),
        nights: activeNightsCount,
        otaPetFeeInclusive: Number(normalized.otaPetFeeInclusive || 0),
        source: "ota_modification_pet_auto"
      });
      if (petModRes.applied && (existing.guestPhone || existing.guestEmail)) {
        Promise.resolve(
          ensurePixAndDispatchPendingPetFeeForReservation(db, existing, {
            baseUrl: options?.baseUrl || db?.settings?.baseUrl || "https://corpflats.com.br"
          })
        ).catch(() => {});
      }
    }
    if (normalized.channexRevisionId) {
      existing.channexRevisionId = normalized.channexRevisionId;
    }
    if (normalized.otaReservationCode) {
      existing.otaReservationCode = normalized.otaReservationCode;
      existing.ota_reservation_code = normalized.otaReservationCode;
    }
    if (normalized.deposits !== undefined) existing.deposits = normalized.deposits;
    if (normalized.collectedTaxes !== undefined) {
      existing.collectedTaxes = normalized.collectedTaxes;
      existing.collected_taxes = normalized.collectedTaxes;
    }
    if (normalized.notes) {
      existing.notes = normalized.notes;
      existing.specialRequests = extractGuestSpecialRequestsFromOtaNotes(normalized.notes);
    }
    if (normalized.roomCategory !== undefined && normalized.roomCategory !== null) {
      existing.requestedRoomCategory = normalized.roomCategory;
      existing.twoSingleBeds = normalized.roomCategory === "flat_twin";
      existing.bedPreference = existing.twoSingleBeds ? "two_single" : "queen";
    }
    if (normalized.cleaningFee !== undefined) {
      existing.cleaningFee = Number(normalized.cleaningFee || 0);
      existing.cleaningFeeInclusive = normalized.cleaningFeeInclusive !== false;
      existing.extraChargesAtProperty = Number(normalized.cleaningFeeExclusive || 0);
    }

    const after = {
      flatId: existing.flatId,
      flatNumber: existing.flatNumber,
      checkinDate: existing.checkinDate,
      checkoutDate: existing.checkoutDate,
      totalAmount: existing.totalAmount,
      breakfastIncluded: existing.breakfastIncluded,
      guestCount: existing.guestCount
    };

    if (!Array.isArray(existing.auditLogs)) existing.auditLogs = [];
    existing.auditLogs.push({
      timestamp: new Date().toISOString(),
      action: "OTA_MODIFICATION_REALLOCATED",
      details: `Modificação realocada do Flat ${prevFlat} para Flat ${existing.flatNumber} devido a conflito de datas.`,
      before,
      after
    });

    if (!Array.isArray(existing.modificationHistory)) existing.modificationHistory = [];
    existing.modificationHistory.push({
      timestamp: new Date().toISOString(),
      source: "OTA_MODIFICATION",
      before,
      after
    });
    existing.history = existing.modificationHistory;

    const phoneBackfillRealloc = backfillMissingGuestPhoneFromOtaRevision({
      db,
      targetReservations: [existing],
      normalized,
      options
    });

    const minDate = oldCheckin < newCheckin ? oldCheckin : newCheckin;
    const maxDate = oldCheckout > newCheckout ? oldCheckout : newCheckout;
    try {
      notifyPmsMutation(db, {
        type: "reservation_modified",
        checkinDate: minDate,
        checkoutDate: maxDate
      });
    } catch (_) {}

    return {
      success: true,
      action: "modified_reallocated",
      reservationId: existing.id,
      oldFlatNumber: prevFlat,
      newFlatNumber: existing.flatNumber,
      phoneBackfilled: phoneBackfillRealloc.backfilled,
      whatsappTriggered: phoneBackfillRealloc.triggeredWhatsApp,
      before,
      after
    };
  }

  // Case C: Conflict / Overbooking -> Quarantine
  return routeToQuarantine({
    db,
    booking: normalized,
    reason: "MODIFICATION_CONFLICT",
    reasonDetails: {
      message: `Modificação não pode ser acomodada: Flat atual ${existing.flatNumber} ocupado e nenhum dos demais 18 flats está disponível para ${newCheckin} a ${newCheckout}.`,
      existingReservationId: existing.id,
      existingReservationCode: existing.code
    },
    alertsManager
  });
}

function normalizeOtaGroupChannel(rawChannel) {
  const ch = String(rawChannel || "").toLowerCase().trim();
  if (ch.includes("booking")) return "booking";
  if (ch.includes("airbnb")) return "airbnb";
  return "";
}

function parsePhoneForOtaPersonMatch(rawPhone) {
  const raw = String(rawPhone || "").trim();
  if (!raw) return { digits: "", isBr: false };
  const hasIntlNonBr = raw.startsWith("+") && !raw.startsWith("+55");
  let d = raw.replace(/\D+/g, "");
  if (!d) return { digits: "", isBr: false };
  while (d.startsWith("0")) d = d.slice(1);
  if (!hasIntlNonBr && d.startsWith("55") && (d.length === 12 || d.length === 13)) {
    return { digits: d.slice(2), isBr: true };
  }
  if (!hasIntlNonBr && (d.length === 10 || d.length === 11) && /^[1-9]{2}/.test(d)) {
    return { digits: d, isBr: true };
  }
  return { digits: d, isBr: false };
}

function phonesMatchOtaSamePerson(phoneA, phoneB) {
  const a = parsePhoneForOtaPersonMatch(phoneA);
  const b = parsePhoneForOtaPersonMatch(phoneB);
  if (a.digits.length < 8 || b.digits.length < 8) return false;
  if (a.digits === b.digits && a.isBr === b.isBr) return true;
  if (a.isBr && b.isBr) {
    return a.digits.slice(0, 2) === b.digits.slice(0, 2) && a.digits.slice(-8) === b.digits.slice(-8);
  }
  if ((a.isBr && b.digits.length >= 10) || (b.isBr && a.digits.length >= 10)) {
    return false;
  }
  return a.digits.slice(-8) === b.digits.slice(-8);
}

function extractRealEmailForOtaPersonMatch(rawEmail) {
  const clean = String(rawEmail || "").trim().toLowerCase();
  if (!clean || !clean.includes("@")) return "";
  if (isOtaRelayEmailAddress(clean)) return "";
  return clean;
}

function normalizeFullNameForOtaPersonMatch(rawName) {
  const clean = String(rawName || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!clean) return "";
  if (
    /a\s*definir|informar\s*depois|pendente|aguardando\s*solicitante/i.test(clean) ||
    /^hospede(\s*(ota|channex|booking|airbnb|\d+))?$/i.test(clean) ||
    /^guest(\s*(ota|channex|booking|airbnb|\d+))?$/i.test(clean) ||
    /^solicitante(\s*(ota|channex))?$/i.test(clean) ||
    /^unknown(\s*guest)?$/i.test(clean) ||
    /^not\s*provided$/i.test(clean)
  ) {
    return "";
  }
  const words = clean.split(" ").filter(Boolean);
  if (words.length < 2) return "";
  return words.join(" ");
}

/**
 * Encontra reservas OTA ativas (não canceladas, não expiradas, não check-out concluído)
 * no MESMO canal (`booking` ou `airbnb`) com datas de estadia SOBREPOSTAS (`checkinA < checkoutB && checkoutA > checkinB`,
 * estritamente >= 1 noite em comum) feitas pela MESMA pessoa (telefone normalizado, e-mail real não-relay ou nome completo >= 2 palavras).
 *
 * @param {object} db
 * @param {object} normalized
 * @param {Array<number|string|object>} [excludeIds]
 * @returns {object[]}
 */
export function findOverlappingSamePersonOtaBookings(db, normalized, excludeIds = []) {
  if (!db || !Array.isArray(db.reservations) || !normalized) return [];
  const targetChannel = normalizeOtaGroupChannel(normalized.channel);
  if (!targetChannel) return [];

  const ciA = normalizeDateStr(normalized.checkinDate || "");
  const coA = normalizeDateStr(normalized.checkoutDate || "");
  if (!ciA || !coA || ciA >= coA) return [];

  const excludeIdSet = new Set();
  const excludeCodeSet = new Set();
  const excludeObjSet = new Set();
  for (const item of Array.isArray(excludeIds) ? excludeIds : []) {
    if (item && typeof item === "object") {
      excludeObjSet.add(item);
      if (item.id != null) excludeIdSet.add(String(item.id));
      if (item.code) excludeCodeSet.add(String(item.code).trim().toUpperCase());
      if (item.reservationCode) excludeCodeSet.add(String(item.reservationCode).trim().toUpperCase());
    } else if (item !== null && item !== undefined && item !== "") {
      excludeIdSet.add(String(item).trim());
      excludeCodeSet.add(String(item).trim().toUpperCase());
    }
  }

  const candPhones = [normalized.guestPhone, normalized.requesterPhone]
    .map((p) => String(p || "").trim())
    .filter((p) => p.replace(/\D+/g, "").length >= 8);
  const candEmails = Array.from(
    new Set(
      [normalized.guestEmail, normalized.requesterEmail]
        .map(extractRealEmailForOtaPersonMatch)
        .filter(Boolean)
    )
  );
  const candNames = Array.from(
    new Set(
      [normalized.guestName, normalized.requesterName, normalized.otaBookerName]
        .map(normalizeFullNameForOtaPersonMatch)
        .filter(Boolean)
    )
  );

  if (candPhones.length === 0 && candEmails.length === 0 && candNames.length === 0) {
    return [];
  }

  const inactiveStatusSet = new Set([
    "cancelada",
    "cancelado",
    "cancelled",
    "canceled",
    "expirada",
    "expired",
    "no_show",
    "no-show",
    "concluida",
    "checked_out",
    "completed",
    "checkout"
  ]);

  return db.reservations.filter((r) => {
    if (!r || r.isRoomMoveHistoricalSegment) return false;
    if (excludeObjSet.has(r)) return false;
    if (r.id != null && excludeIdSet.has(String(r.id))) return false;
    const rCodeUp = String(r.code || r.reservationCode || "").trim().toUpperCase();
    if (rCodeUp && excludeCodeSet.has(rCodeUp)) return false;

    const stLower = String(r.status || "").toLowerCase().trim();
    if (inactiveStatusSet.has(stLower)) return false;
    if (r.checkoutDone === true || r.checkoutCompleted === true || Boolean(r.actualCheckoutAt || r.checkoutCompletedAt || r.checkedOutAt)) {
      return false;
    }

    if (
      normalized.channexBookingId &&
      r.channexBookingId &&
      String(r.channexBookingId).trim() === String(normalized.channexBookingId).trim()
    ) {
      return false;
    }

    const rChannel = normalizeOtaGroupChannel(r.channel || r.source || r.paymentMethod);
    if (rChannel !== targetChannel) return false;

    const ciB = normalizeDateStr(r.checkinDate || "");
    const coB = normalizeDateStr(r.checkoutDate || "");
    if (!ciB || !coB || ciB >= coB) return false;

    // Sobreposição estrita de pelo menos 1 noite (nunca agrupa semanas distintas ou back-to-back)
    if (!(ciA < coB && coA > ciB)) return false;

    const rPhones = [
      r.requesterPhone,
      r.requesterInfo?.whatsapp,
      r.requesterInfo?.phone,
      r.guestPhone,
      r.whatsappPhone
    ].filter((p) => String(p || "").replace(/\D+/g, "").length >= 8);

    if (candPhones.length > 0 && rPhones.length > 0) {
      for (const cp of candPhones) {
        for (const rp of rPhones) {
          if (phonesMatchOtaSamePerson(cp, rp)) return true;
        }
      }
    }

    const rEmails = [
      r.requesterEmail,
      r.requesterInfo?.email,
      r.guestEmail
    ]
      .map(extractRealEmailForOtaPersonMatch)
      .filter(Boolean);

    if (candEmails.length > 0 && rEmails.length > 0) {
      for (const ce of candEmails) {
        if (rEmails.includes(ce)) return true;
      }
    }

    const rNames = [
      r.otaBookerName,
      r.requesterName,
      r.requesterInfo?.name,
      r.guestName
    ]
      .map(normalizeFullNameForOtaPersonMatch)
      .filter(Boolean);

    if (candNames.length > 0 && rNames.length > 0) {
      for (const cn of candNames) {
        if (rNames.includes(cn)) return true;
      }
    }

    return false;
  });
}

/**
 * Master Ingestion Coordinator: Processes incoming OTA bookings from both webhooks and background polling.
 */
export async function processIncomingOTA(rawPayload, options = {}) {
  const db = options.db || (typeof global !== "undefined" && global.db ? global.db : {});
  const alertsManager = options.alertsManager || getAlertsManager();
  const mode = getIntegrationMode(db);

  if (mode === WBP_MODES.OFF) {
    return { success: false, skipped: true, reason: "integration_off" };
  }

  // 1. Normalization & Card Hygiene
  let normalized;
  try {
    normalized = normalizeOtaBooking(rawPayload, db);
  } catch (err) {
    return routeToQuarantine({
      db,
      booking: typeof rawPayload === "object" && rawPayload !== null ? rawPayload : { rawPayload },
      reason: "MALFORMED_PAYLOAD",
      reasonDetails: {
        message: `Payload malformado ou corrompido: ${err.message}`,
        error: err.message
      },
      alertsManager
    });
  }

  // Validate critical stay dates on non-cancellation bookings
  if (!normalized.isCancellation) {
    if (!normalized.checkinDate || !normalized.checkoutDate || normalized.checkinDate >= normalized.checkoutDate) {
      // #INS-119: Descarta ecos ARI / webhooks vazios sem identificador real de reserva, sem datas, sem hóspede e sem valor
      // antes de poluir a quarentena e disparar alertas críticos falsos no sininho/WhatsApp.
      const extOrderClean = String(normalized.externalOrderId || "").trim();
      const guestNameClean = String(normalized.guestName || "").trim();
      const isEmptyNonBookingEcho = Boolean(
        !normalized.checkinDate &&
        !normalized.checkoutDate &&
        !normalized.channexBookingId &&
        !normalized.channexRevisionId &&
        !normalized.otaReservationCode &&
        (!extOrderClean || extOrderClean.toUpperCase() === "N/A") &&
        (!guestNameClean || guestNameClean === "Hóspede OTA") &&
        !(Number(normalized.totalPrice || 0) > 0)
      );
      if (isEmptyNonBookingEcho) {
        return {
          success: false,
          ignored: true,
          quarantined: false,
          reason: "EMPTY_NON_BOOKING_PAYLOAD"
        };
      }

      return routeToQuarantine({
        db,
        booking: normalized,
        reason: "MALFORMED_PAYLOAD",
        reasonDetails: {
          message: `Datas de estadia ausentes ou inválidas: checkin=${normalized.checkinDate}, checkout=${normalized.checkoutDate}`,
          checkinDate: normalized.checkinDate,
          checkoutDate: normalized.checkoutDate
        },
        alertsManager
      });
    }

    // Channex Certification Test #10: Booking with Unmapped Room or Rate
    if (normalized.hasUnmappedRoomOrRate && options?.forceAcceptUnmapped !== true) {
      return routeToQuarantine({
        db,
        booking: normalized,
        reason: "UNMAPPED_ROOM_OR_RATE",
        reasonDetails: {
          message: `Reserva OTA #${normalized.externalOrderId} recebida com Room Type ou Rate Plan não mapeado (room_type_id/rate_plan_id nulo). Alocação manual necessária.`
        },
        alertsManager
      });
    }
  }

  // 2. Mutations: Check Cancellation
  if (normalized.isCancellation) {
    return handleOtaCancellation({ db, normalized, alertsManager });
  }

  // 3. Mutations: Check Modification
  if (normalized.isModification) {
    return handleOtaModification({ db, normalized, alertsManager, options });
  }

  // 4. Check if this electronic reservation is ALREADY imported
  const reservations = Array.isArray(db.reservations) ? db.reservations : [];
  const existingElectronic = reservations.find((r) =>
    !r.isRoomMoveHistoricalSegment &&
    (
      (r.externalOrderId && String(r.externalOrderId) === String(normalized.externalOrderId)) ||
      (r.parentExternalOrderId && String(r.parentExternalOrderId) === String(normalized.externalOrderId)) ||
      (r.channexBookingId && normalized.channexBookingId && String(r.channexBookingId) === String(normalized.channexBookingId)) ||
      (r.wbpBookingId && String(r.wbpBookingId) === String(normalized.externalOrderId)) ||
      (r.otaReservationCode && normalized.otaReservationCode && String(r.otaReservationCode) === String(normalized.otaReservationCode)) ||
      (r.ota_reservation_code && normalized.otaReservationCode && String(r.ota_reservation_code) === String(normalized.otaReservationCode))
    )
  );

  if (existingElectronic) {
    const phoneBackfillExisting = backfillMissingGuestPhoneFromOtaRevision({
      db,
      targetReservations: [existingElectronic],
      normalized,
      options
    });
    return {
      success: true,
      action: "already_imported",
      reservationId: existingElectronic.id,
      code: existingElectronic.code,
      phoneBackfilled: phoneBackfillExisting.backfilled,
      whatsappTriggered: phoneBackfillExisting.triggeredWhatsApp
    };
  }

  // 5. Safe Transition & Reconciliation with Manual PMS Reservations (Directive 4 / R5)
  const expectedRoomsCount = Array.isArray(normalized.channexRooms) && normalized.channexRooms.length > 1
    ? normalized.channexRooms.length
    : 1;
  const manualMatch = options?.skipManualReconcile === true ? null : findBestManualMatch(db, normalized);
  if (manualMatch) {
    const { bestMatch, scoreResult } = manualMatch;
    if (expectedRoomsCount > 1) {
      const matchedPkgCode = String(bestMatch.packageCode || bestMatch.packageId || "").trim().toUpperCase();
      const matchedPkgSiblings = matchedPkgCode
        ? reservations.filter((r) =>
            r &&
            String(r.packageCode || r.packageId || "").trim().toUpperCase() === matchedPkgCode &&
            !["cancelada", "cancelado", "cancelled", "expirada"].includes(String(r.status || "").toLowerCase())
          )
        : [bestMatch];

      if (scoreResult.isSafeMatch && matchedPkgSiblings.length === expectedRoomsCount) {
        matchedPkgSiblings.forEach((sib, sIdx) => {
          applySafeReconciliationLink(sib, {
            ...normalized,
            externalOrderId: `${normalized.externalOrderId}-R${sIdx + 1}`
          }, { db });
          sib.parentExternalOrderId = normalized.externalOrderId;
        });
        if (normalized.hasCard) {
          try {
            const vault = getCardVault();
            vault.linkReservation(normalized.externalOrderId, bestMatch.id, normalized.checkoutDate);
          } catch (_) {}
        }
        return {
          success: true,
          action: "reconciled_linked",
          reservationId: bestMatch.id,
          code: bestMatch.code,
          packageCode: matchedPkgCode || null,
          reconciledCount: matchedPkgSiblings.length,
          matchScore: scoreResult.score
        };
      }

      return routeToQuarantine({
        db,
        booking: normalized,
        reason: "AMBIGUOUS_MATCH",
        reasonDetails: {
          message: `Reserva OTA multi-flat (${expectedRoomsCount} flats) assemelha-se à reserva manual #${bestMatch.code} (${bestMatch.guestName}), mas a quantidade de flats manuais vinculados (${matchedPkgSiblings.length}) difere de ${expectedRoomsCount}. Revisão manual necessária para evitar duplicidade ou perda de unidades.`,
          potentialMatchId: bestMatch.id,
          potentialMatchCode: bestMatch.code,
          expectedRoomsCount,
          matchedManualCount: matchedPkgSiblings.length,
          score: scoreResult.score
        },
        alertsManager
      });
    }

    if (scoreResult.isSafeMatch) {
      applySafeReconciliationLink(bestMatch, normalized, { db });
      const phoneBackfillReconciled = backfillMissingGuestPhoneFromOtaRevision({
        db,
        targetReservations: [bestMatch],
        normalized,
        options
      });
      if (normalized.hasCard) {
        try {
          const vault = getCardVault();
          vault.linkReservation(normalized.externalOrderId, bestMatch.id, normalized.checkoutDate);
        } catch (_) {}
      }
      return {
        success: true,
        action: "reconciled_linked",
        reservationId: bestMatch.id,
        code: bestMatch.code,
        phoneBackfilled: phoneBackfillReconciled.backfilled,
        whatsappTriggered: phoneBackfillReconciled.triggeredWhatsApp,
        matchScore: scoreResult.score
      };
    } else if (scoreResult.isAmbiguous) {
      return routeToQuarantine({
        db,
        booking: normalized,
        reason: "AMBIGUOUS_MATCH",
        reasonDetails: {
          message: `Reserva da OTA assemelha-se à reserva manual #${bestMatch.code} (${bestMatch.guestName}), mas com divergências (${scoreResult.discrepancies.join("; ")}).`,
          potentialMatchId: bestMatch.id,
          potentialMatchCode: bestMatch.code,
          score: scoreResult.score
        },
        alertsManager
      });
    }
  }

  // 6. Fair-Share Flat Allocation (supports single-room and multi-room Channex bookings with category awareness)
  const firstChannexRoom = Array.isArray(normalized.channexRooms) && normalized.channexRooms.length > 0
    ? normalized.channexRooms[0]
    : null;
  const roomsToAllocate =
    Array.isArray(normalized.channexRooms) && normalized.channexRooms.length > 1
      ? normalized.channexRooms
      : [
          {
            index: 0,
            checkinDate: normalized.checkinDate,
            checkoutDate: normalized.checkoutDate,
            nights: normalized.nights,
            amount: normalized.totalPrice,
            adults: firstChannexRoom?.adults ?? normalized.adults,
            children: firstChannexRoom?.children ?? normalized.children ?? 0,
            infants: firstChannexRoom?.infants ?? normalized.infants ?? 0,
            guestCount:
              firstChannexRoom?.guestCount ??
              normalized.guestCount ??
              Math.max(
                1,
                Number(firstChannexRoom?.adults ?? normalized.adults ?? 1) +
                  Number(firstChannexRoom?.children ?? normalized.children ?? 0) +
                  Number(firstChannexRoom?.infants ?? normalized.infants ?? 0)
              ),
            hasPet: Boolean(firstChannexRoom?.hasPet ?? normalized.hasPet),
            petCount: Number(firstChannexRoom?.petCount ?? normalized.petCount ?? 0),
            otaPetFeeInclusive: Number(firstChannexRoom?.otaPetFeeInclusive ?? normalized.otaPetFeeInclusive ?? 0),
            otaPetFeeExclusive: Number(firstChannexRoom?.otaPetFeeExclusive ?? normalized.otaPetFeeExclusive ?? 0),
            occupancyMeta: firstChannexRoom?.occupancyMeta ?? normalized.occupancyMeta ?? null,
            ratePlanId: normalized.ratePlanId,
            parentRatePlanId: normalized.parentRatePlanId || null,
            otaReservationCode: normalized.otaReservationCode || null,
            includeBreakfast: normalized.includeBreakfast,
            roomCategory: firstChannexRoom?.roomCategory ?? normalized.roomCategory ?? null,
            requestedRoomCategory: firstChannexRoom?.requestedRoomCategory ?? normalized.requestedRoomCategory ?? null,
            bedPreference: firstChannexRoom?.bedPreference ?? normalized.bedPreference ?? "queen",
            twoSingleBeds: Boolean(firstChannexRoom?.twoSingleBeds ?? normalized.twoSingleBeds),
            cleaningFee: Number(firstChannexRoom?.cleaningFee ?? normalized.cleaningFee ?? 0),
            cleaningFeeExclusive: Number(firstChannexRoom?.cleaningFeeExclusive ?? normalized.cleaningFeeExclusive ?? 0),
            cleaningFeeInclusive: (firstChannexRoom?.cleaningFeeInclusive ?? normalized.cleaningFeeInclusive) !== false,
            otaCharges: firstChannexRoom?.otaCharges ?? normalized.otaCharges ?? [],
            days: firstChannexRoom?.days ?? null,
            roomGuests: firstChannexRoom?.roomGuests ?? [],
            primaryGuestName: firstChannexRoom?.primaryGuestName ?? ""
          }
        ];

  const allocatedFlats = [];
  const usedFlatNumbers = [];

  for (const roomSpec of roomsToAllocate) {
    const alloc = allocateFairShareFlat(roomSpec.checkinDate, roomSpec.checkoutDate, {
      db,
      roomCategory: roomSpec.roomCategory || null,
      excludeFlatNumbers: usedFlatNumbers
    });

    if (!alloc.allocated || !alloc.flat) {
      if (alloc.reason === "INVALID_DATES") {
        return routeToQuarantine({
          db,
          booking: normalized,
          reason: "MALFORMED_PAYLOAD",
          reasonDetails: {
            message: `Datas de estadia inválidas para alocação: checkin=${roomSpec.checkinDate}, checkout=${roomSpec.checkoutDate}`,
            checkinDate: roomSpec.checkinDate,
            checkoutDate: roomSpec.checkoutDate
          },
          alertsManager
        });
      }

      if (alloc.reason === "CATEGORY_OVERBOOKING") {
        return routeToQuarantine({
          db,
          booking: normalized,
          reason: "CATEGORY_OVERBOOKING",
          reasonDetails: {
            message: `Nenhum flat conversível (2 Camas de Solteiro) disponível para o período solicitado (${roomSpec.checkinDate} a ${roomSpec.checkoutDate}).`,
            requestedRoomCategory: roomSpec.roomCategory,
            availableCount: 0
          },
          alertsManager
        });
      }

      if (alloc.reason === "MAINTENANCE_BLOCKED") {
        return routeToQuarantine({
          db,
          booking: normalized,
          reason: "MAINTENANCE_BLOCKED",
          reasonDetails: {
            message: `Nenhum flat disponível devido a bloqueio de manutenção no período (${roomSpec.checkinDate} a ${roomSpec.checkoutDate}).`,
            details: alloc.blockedDetails,
            availableCount: 0
          },
          alertsManager
        });
      }

      return routeToQuarantine({
        db,
        booking: normalized,
        reason: "OVERBOOKING",
        reasonDetails: {
          message: `Nenhum flat disponível para o período solicitado (${roomSpec.checkinDate} a ${roomSpec.checkoutDate}).`,
          availableCount: 0
        },
        alertsManager
      });
    }

    allocatedFlats.push({ roomSpec, flat: alloc.flat });
    usedFlatNumbers.push(String(alloc.flat.number));
  }

  const assignedFlat = allocatedFlats[0].flat;
  const flatNumber = String(assignedFlat.number);

  // 7. Mode OBSERVE: Record intent in db.wbpInbox without creating active reservation and without automations
  if (mode === WBP_MODES.OBSERVE) {
    if (!Array.isArray(db.wbpInbox)) db.wbpInbox = [];
    const intentRecord = {
      id: `inbox_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
      mode: "observe",
      receivedAt: new Date().toISOString(),
      normalized,
      simulatedFlat: assignedFlat,
      simulatedFlats: allocatedFlats.map((af) => String(af.flat.number)),
      status: "observed_only"
    };
    db.wbpInbox.unshift(intentRecord);
    return {
      success: true,
      action: "observed_only",
      inboxId: intentRecord.id,
      simulatedFlat: flatNumber
    };
  }

  // 8. Mode AUTO: Create genuine reservation(s) in db.reservations
  if (!Array.isArray(db.reservations)) db.reservations = [];
  const isPropertyCollect = normalized.paymentCollect === "Property";
  const paymentStatus = isPropertyCollect ? "pendente" : "pago_total";

  // Herda vínculo cadastral e preferência fiscal (PF vs Empresa PJ) do CRM caso o hóspede já seja recorrente
  const normGuestPhoneDigits = String(normalized.guestPhone || "").replace(/\D/g, "");
  const normGuestPhoneTail = normGuestPhoneDigits.length >= 8 ? normGuestPhoneDigits.slice(-8) : "";
  const normGuestEmailClean = String(normalized.guestEmail || "").trim().toLowerCase();
  const isOtaRelayEmail = /@(guest\.booking\.com|airbnb\.com)$/i.test(normGuestEmailClean);
  const normGuestNameClean = String(normalized.guestName || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();

  let matchedCrmGuest = null;
  if (Array.isArray(db.guests) && db.guests.length > 0 && normGuestNameClean.length >= 3) {
    matchedCrmGuest = db.guests.find(g => {
      if (!g) return false;
      const gName = String(g.fullName || g.name || "")
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .replace(/\s+/g, " ")
        .trim();
      const firstTokenMatch = Boolean(gName && normGuestNameClean && gName.split(" ")[0] === normGuestNameClean.split(" ")[0]);
      const gPhoneDigits = String(g.phone || "").replace(/\D/g, "");
      const gPhoneTail = gPhoneDigits.length >= 8 ? gPhoneDigits.slice(-8) : "";
      if (normGuestPhoneTail && gPhoneTail && normGuestPhoneTail === gPhoneTail && firstTokenMatch) {
        return true;
      }
      const gEmail = String(g.email || "").trim().toLowerCase();
      if (!isOtaRelayEmail && normGuestEmailClean && normGuestEmailClean.includes("@") && gEmail === normGuestEmailClean && firstTokenMatch) {
        return true;
      }
      return false;
    }) || null;

    if (!matchedCrmGuest && normGuestNameClean.split(" ").length >= 2) {
      const exactNameMatches = db.guests.filter(g => {
        const gName = String(g?.fullName || g?.name || "")
          .normalize("NFD")
          .replace(/[\u0300-\u036f]/g, "")
          .toLowerCase()
          .replace(/\s+/g, " ")
          .trim();
        return gName === normGuestNameClean;
      });
      if (exactNameMatches.length === 1) {
        matchedCrmGuest = exactNameMatches[0];
      }
    }
  }

  if (!matchedCrmGuest && normGuestNameClean.length >= 2 && normalized.guestName) {
    if (!Array.isArray(db.guests)) db.guests = [];
    const nextGuestId = db.guests.reduce((max, g) => Math.max(max, Number(g?.id) || 0), 0) + 1;
    const cleanOtaName = String(normalized.guestName).trim();
    matchedCrmGuest = {
      id: nextGuestId,
      guestCode: `HOSP-${String(nextGuestId).padStart(5, "0")}`,
      name: cleanOtaName,
      fullName: cleanOtaName,
      phone: normalized.guestPhone || "",
      email: isOtaRelayEmail ? "" : (normalized.guestEmail || ""),
      document: "",
      documentNumber: "",
      tags: ["Origem OTA"],
      createdAt: new Date().toISOString()
    };
    db.guests.push(matchedCrmGuest);
  }
  db._guestReconcileNeeded = true;

  const matchedCrmCompany = (matchedCrmGuest?.companyId && Array.isArray(db.companies))
    ? db.companies.find(c => Number(c?.id) === Number(matchedCrmGuest.companyId)) || null
    : null;
  const otaPreferredInvRecipient = (matchedCrmGuest?.preferredInvoiceRecipient === "company" && (matchedCrmCompany || matchedCrmGuest?.companyId))
    ? "company"
    : (matchedCrmGuest?.preferredInvoiceRecipient === "guest" ? "guest" : undefined);

  const createdReservations = [];
  const isMultiFlatBooking = allocatedFlats.length > 1;
  const otaPackageCode = isMultiFlatBooking ? generatePackageCode(db) : null;
  const otaPackageToken = isMultiFlatBooking ? crypto.randomBytes(16).toString("hex") : null;
  const otaRequesterPhone = String(normalized.guestPhone || matchedCrmGuest?.phone || "").trim();
  const otaRequesterEmail = isOtaRelayEmail
    ? ""
    : String(normalized.guestEmail || matchedCrmGuest?.email || "").trim().toLowerCase();
  const otaRequesterName = String(normalized.guestName || "Solicitante OTA").trim();

  // Detecta se a OTA enviou nomes de hóspedes distintos por quarto ou repetiu o nome do comprador em todos os quartos
  const normPersonName = (nm) =>
    String(nm || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  const normBookerName = normPersonName(otaRequesterName);
  const roomGuestNameCounts = new Map();
  if (isMultiFlatBooking) {
    for (const { roomSpec } of allocatedFlats) {
      const rn = normPersonName(roomSpec.primaryGuestName);
      if (rn && !/^h[oó]spede\s*(ota|channex)?$/.test(rn) && !/a\s*definir/.test(rn)) {
        roomGuestNameCounts.set(rn, (roomGuestNameCounts.get(rn) || 0) + 1);
      }
    }
  }
  const hasDistinctRoomGuestNames =
    isMultiFlatBooking &&
    Array.from(roomGuestNameCounts.keys()).some((k) => k !== normBookerName);

  for (let i = 0; i < allocatedFlats.length; i++) {
    const { roomSpec, flat } = allocatedFlats[i];
    const rFlatNumber = String(flat.number);
    const isMultiRoom = isMultiFlatBooking;
    const roomOrderId = isMultiRoom
      ? `${normalized.externalOrderId}-R${i + 1}`
      : normalized.externalOrderId;

    const rTotal = Number(roomSpec.amount || normalized.totalPrice);
    const rCommPct = resolveOtaDefaultCommissionPct(db, normalized.channel, {
      hotelId: normalized.otaHotelId,
      channelId: normalized.channexChannelId,
      includeBreakfast: Boolean(roomSpec.includeBreakfast)
    });
    const rCommission =
      isMultiRoom && normalized.totalPrice > 0
        ? Number(((rTotal / normalized.totalPrice) * normalized.commissionAmount).toFixed(2))
        : Number(
            normalized.commissionAmount != null
              ? normalized.commissionAmount
              : Number((rTotal * rCommPct).toFixed(2))
          );
    const rNet = Number((rTotal - rCommission).toFixed(2));
    const rPaid = isPropertyCollect ? 0 : rTotal;
    const rDailyRates =
      roomSpec.days && typeof roomSpec.days === "object" && Object.keys(roomSpec.days).length > 0
        ? Object.entries(roomSpec.days)
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([date, rate]) => ({ date, rate: Number(rate) || 0, channel: normalized.channel }))
        : Array.isArray(normalized.dayRates) && normalized.dayRates.length > 0
          ? normalized.dayRates.map((d) => ({
              date: normalizeDateStr(d.Date || d.date),
              rate: Number(d.Rate ?? d.rate ?? 0),
              channel: normalized.channel
            }))
          : [];
    const rTwoSingleBeds = Boolean(roomSpec.twoSingleBeds);
    const rBedPreference = rTwoSingleBeds ? "two_single" : "queen";
    const rCleaningFee = Number(roomSpec.cleaningFee ?? normalized.cleaningFee ?? 0);
    const rCleaningFeeExclusive = Number(roomSpec.cleaningFeeExclusive ?? 0);
    const rCleaningFeeInclusive = roomSpec.cleaningFeeInclusive !== false;
    const rOtaCharges = Array.isArray(roomSpec.otaCharges) ? roomSpec.otaCharges : (normalized.otaCharges || []);

    const nextId = db.reservations.reduce((max, r) => Math.max(max, Number(r.id) || 0), 0) + 1;
    const randSuffix = Math.floor(1000 + Math.random() * 9000);
    const code = `RES-${rFlatNumber}-${randSuffix}`;
    const roomOtaCode = roomSpec.otaReservationCode || normalized.otaReservationCode || null;
    const rAdultsCount = Math.max(1, Number(roomSpec.adults || 1));
    const rChildrenCount = Math.max(0, Number(roomSpec.children || 0));
    const rInfantsCount = Math.max(0, Number(roomSpec.infants || 0));
    const rTotalGuestsCount = Math.max(1, Number(roomSpec.guestCount || 0), rAdultsCount + rChildrenCount + rInfantsCount);
    const rPetCount = Math.max(0, Number(roomSpec.petCount ?? (i === 0 ? normalized.petCount : 0) ?? 0));
    const rHasPet = Boolean(roomSpec.hasPet || rPetCount > 0 || (i === 0 && normalized.hasPet));
    const rOtaPetFeeInclusive = Number(roomSpec.otaPetFeeInclusive ?? (i === 0 ? normalized.otaPetFeeInclusive : 0) ?? 0);
    const rOccupancyMeta = roomSpec.occupancyMeta || (i === 0 ? normalized.occupancyMeta : null) || null;

    // Em reservas multi-flat OTA, só pré-preenche nome do hóspede se a OTA trouxe um nome distinto por quarto;
    // caso contrário, marca como pendente de identificação pelo Solicitante via Portal do Pacote (/solicitante/PKG-...).
    const rawRoomGName = String(roomSpec.primaryGuestName || "").trim();
    const normRoomGName = normPersonName(rawRoomGName);
    const roomHasDistinctName = Boolean(
      isMultiRoom &&
      normRoomGName &&
      !/^h[oó]spede\s*(ota|channex)?$/.test(normRoomGName) &&
      !/a\s*definir/.test(normRoomGName) &&
      (normRoomGName !== normBookerName || (hasDistinctRoomGuestNames && (roomGuestNameCounts.get(normRoomGName) || 0) === 1))
    );
    const pkgInformGuestsLater = Boolean(isMultiRoom && !roomHasDistinctName);
    const resolvedGuestName = isMultiRoom
      ? (roomHasDistinctName ? rawRoomGName : "A Definir (Aguardando Solicitante)")
      : normalized.guestName;
    const resolvedGuestEmail = isMultiRoom
      ? ""
      : (normalized.guestEmail || matchedCrmGuest?.email || "");
    const resolvedGuestPhone = isMultiRoom
      ? ""
      : (normalized.guestPhone || matchedCrmGuest?.phone || "");

    const multiRoomGuestsArr = isMultiRoom
      ? [
          {
            index: 1,
            isMain: true,
            name: roomHasDistinctName ? rawRoomGName : "",
            phone: "",
            email: "",
            cpf: "",
            document: "",
            informLater: pkgInformGuestsLater
          },
          ...(rTotalGuestsCount >= 2
            ? [
                {
                  index: 2,
                  isMain: false,
                  name: "",
                  phone: "",
                  email: "",
                  cpf: "",
                  document: "",
                  informLater: true
                }
              ]
            : [])
        ]
      : undefined;

    const newReservation = {
      id: nextId,
      code,
      reservationCode: code,
      ...(isMultiRoom
        ? {
            packageId: otaPackageCode,
            packageCode: otaPackageCode,
            isPackageReservation: true,
            packageIndex: i + 1,
            packageTotalFlats: allocatedFlats.length,
            packageActiveFlats: allocatedFlats.length,
            isPackagePrimary: i === 0,
            requesterPortalToken: otaPackageToken,
            requesterType: "other_person",
            requesterIsGuest1: false,
            informGuestsLater: pkgInformGuestsLater,
            guestPending: true,
            guest2InformLater: rTotalGuestsCount >= 2,
            hideFinancialForGuest: true,
            nfHideFromGuest: true,
            requesterName: otaRequesterName,
            requesterPhone: otaRequesterPhone,
            requesterEmail: otaRequesterEmail,
            requesterInfo: {
              name: otaRequesterName,
              phone: otaRequesterPhone,
              whatsapp: otaRequesterPhone,
              email: otaRequesterEmail,
              type: "other_person"
            },
            otaBookerName: otaRequesterName,
            packagePricingMode: "sum"
          }
        : {}),
      flatId: flat.id,
      flatNumber: rFlatNumber,
      guestId: matchedCrmGuest?.id || undefined,
      guestCode: matchedCrmGuest?.guestCode || undefined,
      guestName: resolvedGuestName,
      guestEmail: resolvedGuestEmail,
      guestPhone: resolvedGuestPhone,
      guestDocument: !isMultiRoom ? (matchedCrmGuest?.documentNumber || matchedCrmGuest?.document || undefined) : undefined,
      ...(multiRoomGuestsArr ? { guests: multiRoomGuestsArr } : {}),
      companyId: otaPreferredInvRecipient === "company" ? Number(matchedCrmCompany?.id || matchedCrmGuest.companyId) : undefined,
      companyName: otaPreferredInvRecipient === "company" ? (matchedCrmCompany?.corporateName || matchedCrmCompany?.tradeName || matchedCrmGuest?.companyName || "") : undefined,
      companyCnpj: otaPreferredInvRecipient === "company" ? (matchedCrmCompany?.cnpj || matchedCrmGuest?.companyCnpj || "") : undefined,
      ...(!isMultiRoom && otaPreferredInvRecipient === "company"
        ? { requesterType: "guest", requesterIsGuest1: true }
        : {}),
      invoiceRecipientType: otaPreferredInvRecipient,
      nfRecipientType: otaPreferredInvRecipient,
      autoEmitInvoice: matchedCrmGuest?.autoEmitInvoice ? true : undefined,
      checkinDate: roomSpec.checkinDate,
      checkoutDate: roomSpec.checkoutDate,
      guestCount: rTotalGuestsCount,
      guestsCount: rTotalGuestsCount,
      numGuests: rTotalGuestsCount,
      adults: rAdultsCount,
      children: rChildrenCount,
      infants: rInfantsCount,
      otaOccupancyMeta: rOccupancyMeta,
      hasPet: rHasPet,
      petCount: rHasPet ? Math.max(1, rPetCount) : 0,
      totalAmount: rTotal,
      dailyRate: roomSpec.nights > 0 ? Number((rTotal / roomSpec.nights).toFixed(2)) : rTotal,
      dailyRates: rDailyRates,
      paidAmount: rPaid,
      netAmount: isMultiRoom ? rNet : normalized.netAmount,
      commissionAmount: isMultiRoom ? rCommission : normalized.commissionAmount,
      cleaningFee: rCleaningFee,
      cleaningFeeInclusive: rCleaningFeeInclusive,
      extraChargesAtProperty: rCleaningFeeExclusive,
      otaCharges: rOtaCharges,
      notes: normalized.notes || "",
      specialRequests: extractGuestSpecialRequestsFromOtaNotes(normalized.notes),
      requestedRoomCategory: roomSpec.requestedRoomCategory || roomSpec.roomCategory || null,
      bedPreference: rBedPreference,
      twoSingleBeds: rTwoSingleBeds,
      deposits: normalized.deposits ?? null,
      collectedTaxes: normalized.collectedTaxes ?? null,
      collected_taxes: normalized.collectedTaxes ?? null,
      cardLast4: normalized.cardLast4,
      cardBrand: normalized.cardBrand,
      cardExpMonth: normalized.cardExpMonth,
      cardExpYear: normalized.cardExpYear,
      hasCard: Boolean(normalized.hasCard),
      isVirtualCard: Boolean(normalized.isVirtualCard),
      virtualCardMeta: normalized.virtualCardMeta || null,
      vaultStatus: normalized.hasCard ? "active" : undefined,
      paymentStatus,
      paymentMethod: normalized.channel,
      paymentCollect: normalized.paymentCollect,
      collectAtCheckin: isPropertyCollect,
      channel: normalized.channel,
      externalOrderId: roomOrderId,
      parentExternalOrderId: normalized.externalOrderId,
      wbpBookingId: normalized.wbpBookingId,
      channexBookingId: normalized.channexBookingId || null,
      channexRevisionId: normalized.channexRevisionId || null,
      otaReservationCode: roomOtaCode,
      ota_reservation_code: roomOtaCode,
      breakfastIncluded: Boolean(roomSpec.includeBreakfast),
      ratePlanId: roomSpec.ratePlanId || normalized.ratePlanId,
      parentRatePlanId: roomSpec.parentRatePlanId || normalized.parentRatePlanId || null,
      status: "confirmada",
      createdAt: new Date().toISOString(),
      pixTxId: null,
      pixCopiaECola: null,
      wbpSynced: true,
      auditLogs: [
        {
          timestamp: new Date().toISOString(),
          action: "OTA_BOOKING_IMPORTED",
          details: `Reserva importada via ${normalized.provider === "channex" ? "Channex.io" : "WebBookingPro"} (${normalized.channel.toUpperCase()})${isMultiRoom ? ` como Pacote Multi-Flat ${otaPackageCode} (${i + 1}/${allocatedFlats.length}, solicitante: ${otaRequesterName})` : ""}. Flat ${rFlatNumber} alocado via Fair-Share (${rTwoSingleBeds ? "2 Camas de Solteiro" : "Flat Queen"}). Ocupação=${rTotalGuestsCount} (${rAdultsCount}A/${rChildrenCount}C/${rInfantsCount}B${rOccupancyMeta ? ` | roomOcc=${rOccupancyMeta.roomOcc?.adults ?? "-"} attrsOcc=${rOccupancyMeta.attrsOcc?.adults ?? "-"} rawMsg=${rOccupancyMeta.hasRawMessage ? (rOccupancyMeta.rawOcc?.totalGuests ?? rOccupancyMeta.rawOcc?.adults ?? "ok") : (rOccupancyMeta.rawMessageMasked ? "masked" : "none")}` : ""}). PaymentCollect=${normalized.paymentCollect}.`
        }
      ]
    };

    if (isPropertyCollect) {
      const totalAtCheckin = Number((rTotal + rCleaningFeeExclusive).toFixed(2));
      newReservation.receptionAlert = `COBRAR NO CHECK-IN: R$ ${totalAtCheckin.toFixed(2)}`;
      if (alertsManager && typeof alertsManager.sendPropertyPaymentAlert === "function") {
        alertsManager.sendPropertyPaymentAlert(newReservation, db);
      }
    } else if (rCleaningFeeExclusive > 0) {
      newReservation.receptionAlert = `COBRAR TAXA DE LIMPEZA/EXTRAS NO CHECK-IN: R$ ${rCleaningFeeExclusive.toFixed(2)}`;
    }

    if (i === 0 && typeof globalThis.consumePendingVehicleForPhone === "function") {
      try {
        const pendingVeh = globalThis.consumePendingVehicleForPhone(db, newReservation.guestPhone || normalized.guestPhone, {
          guestId: matchedCrmGuest?.id || null,
          guestName: normalized.guestName
        });
        if (pendingVeh?.plate) {
          newReservation.vehicle = { ...pendingVeh, updatedAt: new Date().toISOString() };
          newReservation.vehiclePlate = pendingVeh.plate;
          newReservation.vehicleBrand = pendingVeh.brand || "";
          newReservation.vehicleModel = pendingVeh.model || "";
          newReservation.vehicleColor = pendingVeh.color || "";
          if (typeof globalThis.triggerGarageEmailNotification === "function") {
            globalThis.triggerGarageEmailNotification(db, null, newReservation, newReservation.vehicle, {
              trigger: "ota_booking_pending_vehicle",
              source: "OTA/Channex (Veículo Pré-Capturado WhatsApp)"
            });
          }
        }
      } catch (_) {}
    }

    if (rHasPet) {
      applyAutoPendingPetFeeToReservation(db, newReservation, {
        petCount: Math.max(1, rPetCount),
        nights: roomSpec.nights || normalized.nights || 1,
        otaPetFeeInclusive: rOtaPetFeeInclusive,
        source: "ota_booking_pet_auto"
      });
    }

    db.reservations.push(newReservation);
    try {
      if (typeof globalThis.notifyAdminAllocateLastUsed === "function") {
        globalThis.notifyAdminAllocateLastUsed({
          reservation: newReservation,
          flat,
          sourceLabel: `OTA (${normalized.channel || "Channex"})`,
          targetDb: db
        });
      }
    } catch (_) {}
    try {
      if (typeof globalThis.applyMinibarRestrictionHoldIfNeeded === "function") {
        globalThis.applyMinibarRestrictionHoldIfNeeded(newReservation, { source: newReservation.channel || "ota_channex" });
      }
    } catch (_) {}
    createdReservations.push(newReservation);
  }

  const primaryReservation = createdReservations[0];

  // 8B. Auto-Agrupamento OTA: detecta reservas separadas (Booking/Airbnb) da MESMA pessoa em datas sobrepostas
  // e promove automaticamente para Pacote (PKG-XXXXXX) com o comprador como Solicitante.
  let effectivePackageCode = otaPackageCode;
  let effectivePackageToken = otaPackageToken;
  let autoGroupedPackageResult = null;
  const resolvedBaseUrlInbox = String(
    options?.baseUrl ||
    db?.settings?.baseUrl ||
    (typeof process !== "undefined" && (process.env?.SERVER_BASE_URL || process.env?.APP_BASE_URL)) ||
    "https://corpflats.com.br"
  ).replace(/\/+$/, "");

  if (!isMultiFlatBooking && createdReservations.length === 1 && normalizeOtaGroupChannel(normalized.channel)) {
    const overlappingMatches = findOverlappingSamePersonOtaBookings(db, normalized, createdReservations);
    if (overlappingMatches.length > 0) {
      const matchedPkgCodes = Array.from(
        new Set(
          overlappingMatches
            .map((r) => String(r.packageCode || r.packageId || "").trim().toUpperCase())
            .filter(Boolean)
        )
      );
      const targetPackageCode = matchedPkgCodes[0] || undefined;
      const compatibleMatches =
        matchedPkgCodes.length > 1
          ? overlappingMatches.filter((r) => {
              const rc = String(r.packageCode || r.packageId || "").trim().toUpperCase();
              return !rc || rc === targetPackageCode;
            })
          : overlappingMatches;

      if (compatibleMatches.length > 0) {
        const newRes = createdReservations[0];
        const otaBookerName = otaRequesterName;
        const otaBookerPhone =
          otaRequesterPhone ||
          compatibleMatches
            .map((r) => String(r.requesterPhone || r.requesterInfo?.whatsapp || r.requesterInfo?.phone || r.guestPhone || "").trim())
            .find(Boolean) ||
          "";
        const otaBookerEmail =
          otaRequesterEmail ||
          compatibleMatches
            .map((r) => extractRealEmailForOtaPersonMatch(r.requesterEmail || r.requesterInfo?.email || r.guestEmail))
            .find(Boolean) ||
          "";

        const rawSingleRoomGuest = String(roomsToAllocate[0]?.primaryGuestName || "").trim();
        const normSingleRoomGuest = normPersonName(rawSingleRoomGuest);
        const singleRoomHasDistinctGuest = Boolean(
          normSingleRoomGuest &&
          !/^h[oó]spede\s*(ota|channex)?$/.test(normSingleRoomGuest) &&
          !/a\s*definir/.test(normSingleRoomGuest) &&
          normSingleRoomGuest !== normBookerName
        );

        const newOccCount = Math.max(1, Math.min(3, Number(newRes.guestCount || newRes.adults) || 1));
        const pendingGuestsSlots = [];
        for (let gIdx = 1; gIdx <= newOccCount; gIdx++) {
          pendingGuestsSlots.push({
            index: gIdx,
            isMain: gIdx === 1,
            name: gIdx === 1 && singleRoomHasDistinctGuest ? rawSingleRoomGuest : "",
            phone: "",
            email: "",
            cpf: "",
            document: "",
            informLater: gIdx === 1 ? !singleRoomHasDistinctGuest : true
          });
        }

        newRes.guests = pendingGuestsSlots;
        newRes.informGuestsLater = !singleRoomHasDistinctGuest;
        newRes.guestPending = true;
        newRes.guestName = singleRoomHasDistinctGuest ? rawSingleRoomGuest : "A Definir (Aguardando Solicitante)";
        newRes.guestPhone = "";
        newRes.guestEmail = "";
        newRes.guestDocument = undefined;
        newRes.requesterIsGuest1 = false;
        if (!singleRoomHasDistinctGuest) {
          delete newRes.guestId;
        }
        if (newOccCount >= 2) newRes.guest2InformLater = true;
        if (newOccCount >= 3) newRes.guest3InformLater = true;
        newRes.otaBookerName = otaBookerName;

        // Preserva 100% dos hóspedes já preenchidos/pré-check-in concluído nas reservas anteriores;
        // garante otaBookerName para rastreabilidade do solicitante no pacote.
        for (const existingMatch of compatibleMatches) {
          if (!existingMatch.otaBookerName) {
            existingMatch.otaBookerName = otaBookerName;
          }
        }

        const mergeOut = mergeReservationsIntoPackage(
          db,
          {
            reservationIds: [
              ...compatibleMatches.map((r) => r.id),
              ...createdReservations.map((r) => r.id)
            ],
            targetPackageCode,
            requesterInfo: {
              name: otaBookerName,
              phone: otaBookerPhone,
              email: otaBookerEmail,
              type: "other_person"
            },
            actor: { name: "Auto-Agrupamento OTA", role: "system" }
          },
          { baseUrl: resolvedBaseUrlInbox }
        );

        if (mergeOut?.ok) {
          autoGroupedPackageResult = mergeOut;
          effectivePackageCode = mergeOut.packageCode;
          effectivePackageToken = mergeOut.requesterPortalToken;
          const allMergedNow = getPackageReservations(db, mergeOut.packageCode);
          for (const mr of allMergedNow) {
            if (!mr.otaBookerName) mr.otaBookerName = otaBookerName;
          }
        }
      }
    }
  }

  // Feature 25: Link vault record to primary reservation ID
  if (normalized.hasCard) {
    try {
      const vault = getCardVault();
      vault.linkReservation(normalized.externalOrderId, primaryReservation.id, normalized.checkoutDate);
    } catch (_) {}
  }

  // Record in OTA Inbox for visibility
  if (!Array.isArray(db.wbpInbox)) db.wbpInbox = [];
  db.wbpInbox.unshift({
    id: `inbox_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
    mode: "auto",
    receivedAt: new Date().toISOString(),
    reservationId: primaryReservation.id,
    code: primaryReservation.code,
    normalized,
    assignedFlatNumber: flatNumber,
    assignedFlatNumbers: createdReservations.map((r) => r.flatNumber),
    status: "created"
  });

  // 9. Automations in AUTO mode
  try {
    if (!Array.isArray(db.cleaningRequests)) db.cleaningRequests = [];
    for (const resItem of createdReservations) {
      db.cleaningRequests.push({
        id: `clean_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
        flatId: resItem.flatId,
        flatNumber: resItem.flatNumber,
        scheduledDate: resItem.checkinDate,
        type: "checkin_preparacao",
        status: "pendente",
        twoSingleBeds: Boolean(resItem.twoSingleBeds),
        bedPreference: resItem.bedPreference || "queen",
        notes: `Preparação para check-in OTA (${resItem.guestName}, ${resItem.adults} adultos, café: ${resItem.breakfastIncluded ? "Sim" : "Não"}${resItem.twoSingleBeds ? ", ⚠️ MONTAR 2 CAMAS DE SOLTEIRO" : ""})`
      });
    }

    if (alertsManager && typeof alertsManager.sendEmail === "function") {
      const receptionEmail = db.settings?.receptionEmail || "soho@promenade.com.br";
      const flatsStr = createdReservations.map((r) => r.flatNumber).join(", ");
      const emailSubject = `[RESERVA OTA] Flat ${flatsStr} - ${normalized.guestName} (${normalized.channel.toUpperCase()})`;
      const emailBody = `Nova reserva OTA importada com sucesso:
- Hóspede: ${normalized.guestName}
- Canal: ${normalized.channel.toUpperCase()}
- Flat(s) Alocado(s): ${flatsStr}
- Período: ${normalized.checkinDate} a ${normalized.checkoutDate} (${normalized.nights} noites)
- Pagamento: ${normalized.paymentCollect === "Property" ? "COBRAR NO CHECK-IN (R$ " + normalized.totalPrice.toFixed(2) + ")" : "PAGO NO CANAL (R$ " + normalized.totalPrice.toFixed(2) + ")"}
- Café da Manhã: ${normalized.includeBreakfast ? "Incluso" : "Sem café"}`;
      alertsManager.sendEmail(receptionEmail, emailSubject, emailBody);
    }

    // Delega boas-vindas OTA à régua oficial (zapi-service.mjs) — em pacotes multi-flat dispara 1 única mensagem consolidada com botão "Cadastrar Hóspedes"
    const triggerImmediateFn =
      typeof options?.triggerImmediateWhatsApp === "function"
        ? options.triggerImmediateWhatsApp
        : (typeof globalThis.triggerImmediateWhatsApp === "function" ? globalThis.triggerImmediateWhatsApp : null);
    const dispatchPackageFn =
      typeof options?.dispatchPackagePreReservationCreated === "function"
        ? options.dispatchPackagePreReservationCreated
        : (typeof globalThis.dispatchPackagePreReservationCreated === "function"
            ? globalThis.dispatchPackagePreReservationCreated
            : null);
    const saveDbFn =
      typeof options?.saveDatabase === "function"
        ? options.saveDatabase
        : (typeof globalThis.saveDatabase === "function" ? globalThis.saveDatabase : null);

    const isConsolidatedPackageOta = Boolean(
      effectivePackageCode &&
      ((isMultiFlatBooking && createdReservations.length > 1) || autoGroupedPackageResult?.ok)
    );

    if (isConsolidatedPackageOta) {
      const effectiveReqPhone = String(
        autoGroupedPackageResult?.packageSummary?.requesterPhone || otaRequesterPhone || ""
      ).trim();
      const effectiveReqEmail = extractRealEmailForOtaPersonMatch(
        autoGroupedPackageResult?.packageSummary?.requesterEmail || otaRequesterEmail || ""
      );
      const hasRequesterContact = Boolean(effectiveReqPhone.replace(/\D/g, "").length >= 10 || effectiveReqEmail);
      if (hasRequesterContact && dispatchPackageFn) {
        Promise.resolve(
          dispatchPackageFn(db, effectivePackageCode, resolvedBaseUrlInbox)
        ).catch((err) => {
          console.warn(
            `[WBP Inbox] Aviso ao disparar notificação consolidada do pacote OTA (${effectivePackageCode}):`,
            err?.message || err
          );
        });
      }
    } else if (triggerImmediateFn && createdReservations.length > 0) {
      for (const createdRes of createdReservations) {
        const hasGuestContact = Boolean(
          String(createdRes?.guestPhone || "").trim() ||
          String(createdRes?.guestEmail || "").trim()
        );
        if (!hasGuestContact) continue;
        Promise.resolve(
          triggerImmediateFn(db, saveDbFn, "reservation_created", createdRes)
        ).catch((err) => {
          console.warn(
            `[WBP Inbox] Aviso ao acionar régua reservation_created (${createdRes?.code || createdRes?.id}):`,
            err?.message || err
          );
        });
        if (createdRes.pendingPetFeeDispatchNeeded) {
          Promise.resolve(
            ensurePixAndDispatchPendingPetFeeForReservation(db, createdRes, {
              baseUrl: resolvedBaseUrlInbox,
              saveDatabase: saveDbFn,
              triggerImmediateWhatsApp: triggerImmediateFn,
              createInterPixCob: options?.createInterPixCob,
              generateStaticPixPayload: options?.generateStaticPixPayload
            })
          ).catch((err) => {
            console.warn(
              `[WBP Inbox] Aviso ao disparar cobrança automática Taxa Pet (${createdRes?.code || createdRes?.id}):`,
              err?.message || err
            );
          });
        }
      }
    }

    // Disparo automático no chat oficial da OTA (Airbnb / Booking.com) via Channex Messages API
    // enviando o link exclusivo do Pré-Check-in Digital imediatamente após a importação da reserva.
    if (
      options?.skipOtaChatWelcome !== true &&
      normalized.provider === "channex" &&
      normalized.channexBookingId &&
      createdReservations.length > 0
    ) {
      Promise.resolve(
        sendOtaWelcomeMessageViaChannex({
          db,
          reservations: createdReservations,
          channexBookingId: normalized.channexBookingId,
          channexClient: options?.channexClient || null,
          saveDatabase: saveDbFn,
          baseUrl: options?.baseUrl || db?.settings?.baseUrl || ""
        })
      ).catch((err) => {
        console.warn(
          `[WBP Inbox] Aviso ao enviar boas-vindas no chat OTA (${normalized.channexBookingId}):`,
          err?.message || err
        );
      });
    }

    if (!Array.isArray(db.serproQueue)) db.serproQueue = [];
    for (const resItem of createdReservations) {
      db.serproQueue.push({
        id: `serpro_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
        reservationId: resItem.id,
        reservationCode: resItem.code,
        guestName: resItem.guestName,
        guestEmail: resItem.guestEmail,
        guestPhone: resItem.guestPhone,
        guestCountry: normalized.guestCountry || "BR",
        checkinDate: resItem.checkinDate,
        checkoutDate: resItem.checkoutDate,
        flatNumber: resItem.flatNumber,
        status: "queued",
        createdAt: new Date().toISOString()
      });
      resItem.fnrhStatus = "enviado";
    }
  } catch (err) {
    console.warn("[Automations] Falha ao disparar tarefas secundárias:", err.message);
  }

  // 10. Trigger debounced ARI Refresh for the affected stay window across all created rooms
  try {
    const minCheckin = createdReservations.reduce(
      (acc, r) => (r.checkinDate && r.checkinDate < acc ? r.checkinDate : acc),
      primaryReservation.checkinDate
    );
    const maxCheckout = createdReservations.reduce(
      (acc, r) => (r.checkoutDate && r.checkoutDate > acc ? r.checkoutDate : acc),
      primaryReservation.checkoutDate
    );
    notifyPmsMutation(db, {
      type: "reservation_created",
      checkinDate: minCheckin,
      checkoutDate: maxCheckout
    });
  } catch (_) {}

  const resolvedOutBaseUrl = String(
    options?.baseUrl ||
    db?.settings?.baseUrl ||
    (typeof process !== "undefined" && (process.env?.SERVER_BASE_URL || process.env?.APP_BASE_URL)) ||
    "https://corpflats.com.br"
  ).replace(/\/+$/, "");

  return {
    success: true,
    action: "created",
    reservationId: primaryReservation.id,
    code: primaryReservation.code,
    flatNumber,
    createdReservationsCount: createdReservations.length,
    createdFlatNumbers: createdReservations.map((r) => r.flatNumber),
    ...(effectivePackageCode
      ? {
          packageId: effectivePackageCode,
          packageCode: effectivePackageCode,
          requesterPortalToken: effectivePackageToken,
          autoGroupedIntoPackage: Boolean(autoGroupedPackageResult?.ok),
          packagePortalUrl: `${resolvedOutBaseUrl}/solicitante/${encodeURIComponent(effectivePackageCode)}${effectivePackageToken ? `?t=${encodeURIComponent(effectivePackageToken)}` : ""}#hospedes`
        }
      : {})
  };
}
