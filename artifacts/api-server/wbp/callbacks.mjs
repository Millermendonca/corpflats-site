/**
 * artifacts/api-server/wbp/callbacks.mjs
 *
 * Features 17 (Inbound Webhooks & Form Parsing) & 18 (Background Polling Backup)
 * for Channex.io v1 (`POST /channex`, HMAC-SHA256, `GET /api/v1/booking_revisions/feed` + `ack`)
 * and WebBookingPro (`POST /BookingCreate`, `POST /NotifyBooking`, `POST /ARIFullRefresh`, `GET/POST /RoomInfo`).
 *
 * Mirrors byte-for-byte in scripts/wbp/callbacks.mjs.
 */

import crypto from "node:crypto";
import express from "express";
import { getIntegrationMode, getActiveProvider, getChannexConfig, isWbpEnabled, isWbpAutoMode, WBP_MODES } from "./config.mjs";
import { defaultStorage } from "./storage.mjs";
import { WBPClient, ChannexClient } from "./client.mjs";
import { getAriSynchronizer } from "./ari-sync.mjs";
import { processIncomingOTA, processIncomingOtaChatMessage, syncPendingOtaChatPhones, routeToQuarantine, stripCvvDeep, maskPan, detectCardBrand } from "./inbox.mjs";
import { getAlertsManager } from "./alerts.mjs";
import { getCardVault } from "./vault.mjs";

export const CHANNEX_BOOKING_EVENTS = new Set([
  "booking",
  "booking_new",
  "booking_modification",
  "booking_cancellation",
  "booking_unmapped_room",
  "booking_unmapped_rate",
  "non_acked_booking"
]);

export const CHANNEX_NON_BOOKING_EVENTS = new Set([
  "ari",
  "sync_error",
  "sync_warning",
  "rate_error",
  "message",
  "message_thread_booking_assigned",
  "inquiry",
  "reservation_request",
  "alteration_request",
  "accepted_reservation",
  "declined_reservation",
  "review",
  "updated_review",
  "new_channel",
  "updated_channel",
  "disconnect_channel",
  "disconnect_listing",
  "activate_channel",
  "deactivate_channel",
  "channel_removal_warning",
  "property_removal_warning"
]);

export const CHANNEX_OPERATIONAL_ALERT_EVENTS = new Set([
  "sync_error",
  "sync_warning",
  "rate_error",
  "disconnect_channel",
  "disconnect_listing",
  "deactivate_channel",
  "channel_removal_warning",
  "property_removal_warning",
  "non_acked_booking",
  "booking_unmapped_room",
  "booking_unmapped_rate"
]);

/**
 * Recursively sanitizes card data deeply in memory:
 * - Discards any variant of CVV/CVC/security_code immediately.
 * - Stores card in encrypted vault BEFORE masking PAN.
 * - Masks full PAN if present, preserving only brand and last 4 digits.
 *
 * @param {any} payload
 * @returns {any}
 */
export function sanitizeCardDataInMemory(payload) {
  if (!payload || typeof payload !== "object") return payload;
  const clone = JSON.parse(JSON.stringify(payload));

  // 1. First pass: scrub all CVV/CVC fields deeply
  function scrubCvv(obj) {
    if (!obj || typeof obj !== "object") return;
    if (Array.isArray(obj)) {
      obj.forEach(scrubCvv);
      return;
    }
    for (const key of Object.keys(obj)) {
      const lower = key.toLowerCase();
      if (
        lower.includes("cvv") ||
        lower.includes("cvc") ||
        lower.includes("security_code") ||
        lower === "securitycode" ||
        lower === "card_cvv" ||
        lower === "cid"
      ) {
        delete obj[key];
      } else if (typeof obj[key] === "object") {
        scrubCvv(obj[key]);
      }
    }
  }
  scrubCvv(clone);

  // 2. Extract card and store into vault BEFORE masking PAN (supports both WBP and Channex guarantee)
  try {
    const resObj = clone.data?.attributes || clone.attributes || clone.reservation || clone.booking || clone.Booking || clone;
    const cards = Array.isArray(resObj.Cards) ? resObj.Cards : (Array.isArray(resObj.Payments) ? resObj.Payments : []);
    const guarantee = resObj.guarantee || null;
    const rawCard = cards[0] || guarantee || (resObj.cardNumber || resObj.pan || resObj.CardNumber ? resObj : null);
    const orderId = String(
      resObj.ota_reservation_code ||
      resObj.unique_id ||
      resObj.OrderId ||
      resObj.orderId ||
      clone.orderId ||
      clone.OrderId ||
      clone.booking_id ||
      resObj.booking_id ||
      ""
    ).trim();

    if (rawCard) {
      const pan = String(rawCard.CardNumber || rawCard.cardNumber || rawCard.card_number || rawCard.pan || "").replace(/\s/g, "");
      if (pan && pan.length >= 12 && !pan.includes("*") && !pan.includes("•")) {
        const checkoutDate = resObj.departure_date || resObj.checkoutDate || resObj.checkout || resObj.EndDate || null;
        const holderName = rawCard.CardHolderName || rawCard.cardholder_name || rawCard.holderName || resObj.guestName || "Hóspede OTA";
        const expParts = String(rawCard.expiration_date || "").split("/");
        const expireMonth = String(rawCard.CardExpireMonth || rawCard.expMonth || rawCard.expireMonth || expParts[0] || "").trim();
        const expireYear = String(rawCard.CardExpireYear || rawCard.expYear || rawCard.expireYear || expParts[1] || "").trim();
        const brand = detectCardBrand(rawCard.card_type || pan);

        const vault = getCardVault();
        vault.storeCard({
          orderId,
          cardData: {
            cardNumber: pan,
            holderName,
            expireMonth,
            expireYear,
            brand
          },
          checkoutDate
        });
      }
    }
  } catch (_) {}

  // 3. Second pass: deeply mask any full PAN
  function scrubPan(obj) {
    if (!obj || typeof obj !== "object") return;
    if (Array.isArray(obj)) {
      obj.forEach(scrubPan);
      return;
    }
    for (const key of Object.keys(obj)) {
      const lower = key.toLowerCase();
      if (lower === "cardnumber" || lower === "card_number" || lower === "pan") {
        const val = String(obj[key]);
        if (val.length >= 8) {
          obj.cardBrand = detectCardBrand(val);
          obj.cardLast4 = val.replace(/\D/g, "").slice(-4);
          obj[key] = maskPan(val);
        }
      } else if (typeof obj[key] === "object") {
        scrubPan(obj[key]);
      }
    }
  }
  scrubPan(clone);

  return clone;
}

/**
 * Validates the shared_secret received in WBP callback payload against process.env.WBP_SHARED_SECRET
 * using timing-safe comparison to prevent timing attacks.
 */
export function verifyWbpCallbackAuth(reqSharedSecret, configuredSecret = null) {
  const secret = configuredSecret || process.env.WBP_SHARED_SECRET || "";
  if (!secret || !reqSharedSecret) {
    if (process.env.NODE_ENV === "test" && secret === "") return true;
    return false;
  }
  const bufA = crypto.createHash("sha256").update(String(secret)).digest();
  const bufB = crypto.createHash("sha256").update(String(reqSharedSecret)).digest();
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Verifies Channex.io Webhook HMAC-SHA256 signature over raw request bytes:
 * Signed message: `${timestampHeader}.${rawBody}`
 * Supports 1 or 2 comma-separated hex signatures in `x-hmac-signature-256` during key rotation,
 * and enforces a 300-second timestamp skew window.
 *
 * @param {string|Buffer} rawBody
 * @param {string|number} timestampHeader - x-hmac-timestamp
 * @param {string} signatureHeader - x-hmac-signature-256
 * @param {string} secret
 * @param {number} [maxSkewSeconds=300]
 * @returns {{ valid: boolean, reason?: string }}
 */
export function verifyChannexHmacSignature(
  rawBody,
  timestampHeader,
  signatureHeader,
  secret,
  maxSkewSeconds = 300
) {
  if (!secret) {
    return { valid: true, reason: "no_secret_configured" };
  }
  if (!timestampHeader || !signatureHeader) {
    return { valid: false, reason: "missing_hmac_headers" };
  }

  const tsNum = Number(timestampHeader);
  if (!Number.isFinite(tsNum)) {
    return { valid: false, reason: "invalid_timestamp" };
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (Math.abs(nowSec - tsNum) > maxSkewSeconds) {
    return { valid: false, reason: "timestamp_skew_exceeded" };
  }

  const rawStr = Buffer.isBuffer(rawBody) ? rawBody.toString("utf8") : String(rawBody ?? "");
  const expectedHex = crypto
    .createHmac("sha256", String(secret))
    .update(`${tsNum}.${rawStr}`)
    .digest("hex")
    .toLowerCase();
  const expectedBuf = Buffer.from(expectedHex, "utf8");

  const candidateSignatures = String(signatureHeader)
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);

  for (const sig of candidateSignatures) {
    const sigBuf = Buffer.from(sig, "utf8");
    if (sigBuf.length === expectedBuf.length && crypto.timingSafeEqual(sigBuf, expectedBuf)) {
      return { valid: true };
    }
  }

  return { valid: false, reason: "signature_mismatch" };
}

/**
 * Propagates Channex webhook event type (`booking_cancellation` / `booking_modification`)
 * into a booking revision payload when `attrs.status` is absent.
 */
function injectWebhookEventFallback(payloadObj, evt) {
  if (!payloadObj || typeof payloadObj !== "object" || !evt) return payloadObj;
  const copy = { ...payloadObj, _webhookEvent: evt };
  const inferredStatus =
    evt === "booking_cancellation"
      ? "cancelled"
      : evt === "booking_modification"
        ? "modified"
        : null;
  if (inferredStatus) {
    if (copy.data && typeof copy.data === "object") {
      copy.data = { ...copy.data };
      if (copy.data.attributes && typeof copy.data.attributes === "object" && !copy.data.attributes.status) {
        copy.data.attributes = { ...copy.data.attributes, status: inferredStatus };
      } else if (!copy.data.attributes && !copy.data.status) {
        copy.data.status = inferredStatus;
      }
    } else if (copy.attributes && typeof copy.attributes === "object" && !copy.attributes.status) {
      copy.attributes = { ...copy.attributes, status: inferredStatus };
    } else if (!copy.attributes && !copy.status) {
      copy.status = inferredStatus;
    }
  }
  return copy;
}

function getChannexPayloadAttrs(obj) {
  if (!obj || typeof obj !== "object") return {};
  return obj?.data?.attributes || obj?.attributes || obj;
}

function hasChannexRoomsArray(obj) {
  const attrs = getChannexPayloadAttrs(obj);
  return Array.isArray(attrs?.rooms) && attrs.rooms.length > 0;
}

function hasUsableChannexRawMessage(obj) {
  const attrs = getChannexPayloadAttrs(obj);
  const candidates = [
    attrs?.raw_message,
    attrs?.meta?.raw_message,
    Array.isArray(attrs?.rooms) ? attrs.rooms[0]?.raw_message : null
  ];
  return candidates.some((v) => {
    if (!v) return false;
    if (typeof v === "object") return Object.keys(v).length > 0;
    const s = String(v).trim();
    return s.length > 0 && !/^\*+$/.test(s);
  });
}

function isChannexCancellationPayload(obj, evt = "") {
  const evtLower = String(evt || "").toLowerCase().trim();
  if (evtLower === "booking_cancellation") return true;
  const attrs = getChannexPayloadAttrs(obj);
  const st = String(attrs?.status || "").toLowerCase().trim();
  return st === "cancelled" || st === "canceled";
}

function mergeChannexRevisionEnrichment(basePayload, fetchedPayload, evt = "") {
  const sanitizedFetched = injectWebhookEventFallback(sanitizeCardDataInMemory(fetchedPayload), evt);
  if (!basePayload || typeof basePayload !== "object") return sanitizedFetched;
  const baseAttrs = getChannexPayloadAttrs(basePayload);
  const fetchedAttrs = getChannexPayloadAttrs(sanitizedFetched);
  if (
    hasUsableChannexRawMessage(basePayload) &&
    !hasUsableChannexRawMessage(sanitizedFetched) &&
    fetchedAttrs &&
    typeof fetchedAttrs === "object"
  ) {
    fetchedAttrs.raw_message = baseAttrs.raw_message;
  }
  return sanitizedFetched;
}

/**
 * Checks whether a Channex booking revision payload carries full booking details
 * (or cancellation identifiers sufficient to process without fetching the full revision).
 */
function hasChannexRevisionFullDetails(obj, evt = "") {
  return Boolean(
    obj?.attributes?.rooms ||
    obj?.rooms ||
    obj?.data?.attributes?.rooms ||
    obj?.attributes?.arrival_date ||
    obj?.arrival_date ||
    obj?.data?.attributes?.arrival_date ||
    (evt === "booking_cancellation" &&
      (obj?.ota_reservation_code ||
        obj?.attributes?.ota_reservation_code ||
        obj?.data?.attributes?.ota_reservation_code ||
        obj?.booking_id ||
        obj?.attributes?.booking_id ||
        obj?.data?.attributes?.booking_id ||
        obj?.unique_id ||
        obj?.attributes?.unique_id ||
        obj?.data?.attributes?.unique_id))
  );
}

/**
 * Creates Express Router for inbound callbacks (Channex.io v1 & WebBookingPro):
 * - POST /channex (Channex.io v1 Webhook with HMAC-SHA256 verification)
 * - POST /BookingCreate (JSON)
 * - POST /NotifyBooking (application/x-www-form-urlencoded)
 * - POST /ARIFullRefresh (JSON)
 * - GET & POST /RoomInfo (JSON)
 */
export function createWbpCallbackRouter(options = {}) {
  const router = express.Router();
  const db = options.db || (typeof global !== "undefined" && global.db ? global.db : null);
  const storage = options.storage || defaultStorage;
  const client = options.client || null;
  const channexClient = options.channexClient || new ChannexClient({ db, ...options });
  const alertsManager = options.alertsManager || getAlertsManager();
  const configuredSecret = options.sharedSecret || process.env.WBP_SHARED_SECRET || "";
  const saveDatabase = options.saveDatabase || (typeof global !== "undefined" && typeof global.saveDatabase === "function" ? global.saveDatabase : null);

  // Middleware: Support dual JSON (capturing rawBody for HMAC-SHA256) and urlencoded payloads
  router.use(
    express.json({
      limit: "10mb",
      verify: (req, _res, buf) => {
        if (buf && buf.length) {
          req.rawBody = buf.toString("utf8");
          req.rawBodyBuffer = Buffer.from(buf);
        }
      }
    })
  );
  router.use(express.urlencoded({ extended: true, limit: "10mb" }));

  // Middleware: Check Operational General Switch
  router.use((req, res, next) => {
    const mode = getIntegrationMode(db);
    if (mode === WBP_MODES.OFF) {
      return res.status(200).json({
        ErrorCode: 1031,
        Error: "Integration disabled"
      });
    }
    next();
  });

  // 0. POST /channex (Channex.io v1 Webhook Receiver — 28 Event Types & HMAC-SHA256)
  router.post("/channex", async (req, res) => {
    try {
      const body = req.body || {};
      const chxCfg = getChannexConfig(db);
      const webhookSecret = options.webhookSecret || chxCfg.webhookSecret || configuredSecret || "";

      const tsHeader = req.headers["x-hmac-timestamp"];
      const sigHeader = req.headers["x-hmac-signature-256"];

      // If webhook secret is configured OR HMAC headers are sent, verify HMAC-SHA256 over raw bytes
      if (webhookSecret || sigHeader || tsHeader) {
        const rawBody =
          req.rawBodyBuffer !== undefined
            ? req.rawBodyBuffer
            : req.rawBody !== undefined
              ? req.rawBody
              : JSON.stringify(body);
        const hmacCheck = verifyChannexHmacSignature(
          rawBody,
          tsHeader,
          sigHeader,
          webhookSecret || "default-secret"
        );
        if (!hmacCheck.valid) {
          return res.status(401).json({
            errors: {
              code: "unauthorized",
              title: `Invalid webhook HMAC signature (${hmacCheck.reason})`
            }
          });
        }
      }

      const rawInner = body.payload || body.data || body;
      const explicitEventRaw = String(body.event || "").toLowerCase().trim();
      const hasAnyBookingIndicator = Boolean(
        rawInner?.booking_id ||
        rawInner?.revision_id ||
        rawInner?.booking_revision_id ||
        rawInner?.attributes?.booking_id ||
        rawInner?.attributes?.arrival_date ||
        rawInner?.arrival_date ||
        rawInner?.rooms ||
        rawInner?.attributes?.rooms ||
        rawInner?.ota_reservation_code ||
        body.booking_id ||
        body.revision_id ||
        body.booking_revision_id
      );
      const looksLikeAriOrEmptyEcho = Boolean(
        !explicitEventRaw &&
        !hasAnyBookingIndicator &&
        (
          Array.isArray(body.values) ||
          Array.isArray(rawInner?.values) ||
          rawInner?.restrictions ||
          rawInner?.availability !== undefined ||
          Object.keys(body || {}).length === 0 ||
          (!rawInner?.customer && !rawInner?.guest && !rawInner?.checkinDate && !rawInner?.checkoutDate)
        )
      );
      const eventType = explicitEventRaw || (looksLikeAriOrEmptyEcho ? "ari" : "booking");
      const sanitizedPayload = sanitizeCardDataInMemory(body);

      const revisionId = String(
        rawInner?.revision_id ||
        rawInner?.booking_revision_id ||
        rawInner?.id ||
        body.revision_id ||
        body.booking_revision_id ||
        ""
      ).trim();
      const bookingId = String(
        rawInner?.booking_id ||
        rawInner?.attributes?.booking_id ||
        body.booking_id ||
        revisionId ||
        crypto.randomUUID()
      ).trim();

      const msgPayloadId = String(
        rawInner?.id ||
        rawInner?.message_id ||
        rawInner?.attributes?.id ||
        ""
      ).trim();
      const idempotencyKey =
        CHANNEX_BOOKING_EVENTS.has(eventType) && revisionId
          ? `chx_rev_${revisionId}`
          : eventType === "message"
            ? `chx_msg_${bookingId}_${msgPayloadId || crypto.createHash("sha1").update(String(rawInner?.message || rawInner?.body || rawInner?.inserted_at || Date.now())).digest("hex").slice(0, 12)}`
            : `chx_evt_${eventType}_${bookingId}_${Date.now()}`;

      // Record raw payload durably BEFORE processing
      const payloadId = await storage.recordRawPayload({
        source: "webhook",
        endpoint: `channex_${eventType}`,
        payload: sanitizedPayload,
        idempotencyKey,
        orderId: bookingId
      });

      const mode = getIntegrationMode(db);
      if (mode === WBP_MODES.OBSERVE) {
        return res.status(200).json({ status: "observed", event: eventType, payloadId });
      }

      // Record operational alert for error/warning/removal/unmapped/non_acked events
      if (
        CHANNEX_OPERATIONAL_ALERT_EVENTS.has(eventType) ||
        eventType.includes("error") ||
        eventType.includes("warning")
      ) {
        if (alertsManager && typeof alertsManager.createOperationalAlert === "function") {
          try {
            alertsManager.createOperationalAlert(
              {
                event: eventType,
                title: `Evento Channex: ${eventType}`,
                message: `Alerta operacional Channex (${eventType}) referente à propriedade/reserva ${bookingId}.`,
                details: sanitizedPayload
              },
              db
            );
          } catch (_) {}
        }
      }

      // Process incoming OTA chat messages (event === "message") to auto-capture guest phone/WhatsApp
      if (eventType === "message") {
        const msgClaim = await storage.claimForProcessing(idempotencyKey, payloadId, bookingId);
        if (!msgClaim.shouldProcess) {
          return res.status(200).json({ status: "already_processed", event: eventType, payloadId });
        }
        let chatResult = null;
        try {
          const isLightweightMessageWebhook = Boolean(
            !rawInner?.message &&
            !rawInner?.body &&
            !rawInner?.text &&
            !rawInner?.sender &&
            !body?.sender
          );
          if (isLightweightMessageWebhook && (channexClient?.apiKey || chxCfg.apiKey || typeof channexClient?.getBookingMessages === "function")) {
            chatResult = await syncPendingOtaChatPhones({
              db,
              channexClient,
              saveDatabase,
              triggerImmediateWhatsApp: options.triggerImmediateWhatsApp,
              updateGuestPhoneAndResendInstructions: options.updateGuestPhoneAndResendInstructions,
              dispatchPackagePreReservationCreated: options.dispatchPackagePreReservationCreated,
              baseUrl: options.baseUrl || db?.settings?.baseUrl || "",
              bookingIds: rawInner?.booking_id || body.booking_id ? [String(rawInner?.booking_id || body.booking_id).trim()] : [],
              includeThreadsScan: true
            });
          } else {
            chatResult = await processIncomingOtaChatMessage(sanitizedPayload, {
              db,
              channexClient,
              saveDatabase,
              triggerImmediateWhatsApp: options.triggerImmediateWhatsApp,
              updateGuestPhoneAndResendInstructions: options.updateGuestPhoneAndResendInstructions,
              dispatchPackagePreReservationCreated: options.dispatchPackagePreReservationCreated,
              baseUrl: options.baseUrl || db?.settings?.baseUrl || ""
            });
          }
          // Se o webhook de mensagem chegou antes da reserva ser gravada (entrega fora de ordem), não trava idempotencyKey permanentemente
          if (chatResult?.reason === "reservation_not_found") {
            await msgClaim.release(null, "reservation_not_found_retryable");
          } else {
            await msgClaim.release({ status: "processed_message", event: eventType, payloadId, chatResult });
          }
        } catch (msgErr) {
          console.warn("[Channex Webhook] Erro ao processar mensagem de chat OTA:", msgErr?.message || msgErr);
          await msgClaim.release(null, msgErr?.message || String(msgErr));
        }
        return res.status(200).json({
          status: "acknowledged",
          event: eventType,
          payloadId,
          chatResult
        });
      }

      // Link Airbnb/OTA message thread to booking and sweep any guest phone sent before thread assignment
      if (eventType === "message_thread_booking_assigned") {
        const assignClaim = await storage.claimForProcessing(idempotencyKey, payloadId, bookingId);
        if (!assignClaim.shouldProcess) {
          return res.status(200).json({ status: "already_processed", event: eventType, payloadId });
        }
        let threadSyncResult = null;
        try {
          const assignedBookingId = String(rawInner?.booking_id || body.booking_id || "").trim();
          const assignedThreadId = String(rawInner?.message_thread_id || body.message_thread_id || "").trim();
          if (assignedBookingId && assignedThreadId && Array.isArray(db?.reservations)) {
            for (const r of db.reservations) {
              if (!r) continue;
              if (
                String(r.channexBookingId || "").trim() === assignedBookingId ||
                String(r.wbpBookingId || "").trim() === assignedBookingId
              ) {
                r.otaMessageThreadId = assignedThreadId;
              }
            }
          }
          if (
            (assignedBookingId || assignedThreadId) &&
            (channexClient?.apiKey || chxCfg.apiKey || typeof channexClient?.getBookingMessages === "function")
          ) {
            threadSyncResult = await syncPendingOtaChatPhones({
              db,
              channexClient,
              saveDatabase,
              triggerImmediateWhatsApp: options.triggerImmediateWhatsApp,
              updateGuestPhoneAndResendInstructions: options.updateGuestPhoneAndResendInstructions,
              dispatchPackagePreReservationCreated: options.dispatchPackagePreReservationCreated,
              baseUrl: options.baseUrl || db?.settings?.baseUrl || "",
              bookingIds: assignedBookingId ? [assignedBookingId] : [],
              threadIds: assignedThreadId ? [assignedThreadId] : []
            });
          }
          await assignClaim.release({ status: "processed_thread_assigned", event: eventType, payloadId, threadSyncResult });
        } catch (assignErr) {
          console.warn("[Channex Webhook] Erro ao processar message_thread_booking_assigned:", assignErr?.message || assignErr);
          await assignClaim.release(null, assignErr?.message || String(assignErr));
        }
        return res.status(200).json({
          status: "acknowledged",
          event: eventType,
          payloadId,
          threadSyncResult
        });
      }

      // Filter non-booking events (operational/channel/review/ari/test events)
      // Mark idempotencyKey as processed so 15-min crash-recovery polling never feeds them to processIncomingOTA
      if (!CHANNEX_BOOKING_EVENTS.has(eventType)) {
        try {
          const skipClaim = await storage.claimForProcessing(idempotencyKey, payloadId, bookingId);
          if (skipClaim.shouldProcess) {
            await skipClaim.release({ status: "ignored_non_booking", event: eventType, payloadId });
          }
        } catch (_) {}
        return res.status(200).json({
          status: "acknowledged",
          event: eventType,
          payloadId
        });
      }

      // If the webhook is a lightweight notification (send_data: false or non_acked_booking),
      // lacks `rooms`, or omits `raw_message` (needed for Airbnb occupancy/pets before ACK masks it),
      // fetch the full revision by ID BEFORE processing and BEFORE calling ackBookingRevision().
      let revisionPayload = injectWebhookEventFallback(rawInner, eventType);
      let hasFullDetails = hasChannexRevisionFullDetails(revisionPayload, eventType);
      const isCancelWebhook = isChannexCancellationPayload(revisionPayload, eventType);
      const needsRoomsFetch = !hasFullDetails || (!isCancelWebhook && !hasChannexRoomsArray(revisionPayload));
      const needsRawMsgFetch =
        !isCancelWebhook &&
        !hasUsableChannexRawMessage(revisionPayload) &&
        (process.env.NODE_ENV !== "test" ||
          Boolean(options.channexClient && typeof options.channexClient.getBookingRevisionById === "function"));

      if (
        (needsRoomsFetch || needsRawMsgFetch) &&
        revisionId &&
        (channexClient?.apiKey || chxCfg.apiKey) &&
        typeof channexClient?.getBookingRevisionById === "function"
      ) {
        try {
          const revRes = await channexClient.getBookingRevisionById(revisionId);
          if (revRes?.data) {
            const enriched = mergeChannexRevisionEnrichment(revisionPayload, revRes.data, eventType);
            if (!hasFullDetails || hasChannexRoomsArray(enriched) || hasUsableChannexRawMessage(enriched)) {
              revisionPayload = enriched;
              hasFullDetails = hasChannexRevisionFullDetails(revisionPayload, eventType);
            }
          }
        } catch (fetchErr) {
          console.warn("[Channex Webhook] Falha ao buscar revision completa:", fetchErr.message);
        }
      }

      // If still no inline details (e.g., send_data: false or non_acked_booking with only property_id),
      // trigger pollChannexFeed() if API key is available, or handle unmapped/lightweight gracefully
      if (!hasFullDetails) {
        if (channexClient?.apiKey || chxCfg.apiKey) {
          try {
            const activeWorker =
              options.worker ||
              options.backgroundWorker ||
              new WbpBackgroundWorker({
                db,
                storage,
                channexClient,
                alertsManager,
                saveDatabase
              });
            const feedResult = await activeWorker.pollChannexFeed({
              propertyId: rawInner?.property_id || body.property_id || channexClient.propertyId
            });
            return res.status(200).json({
              status: "polled_feed",
              event: eventType,
              payloadId,
              feedResult
            });
          } catch (pollErr) {
            console.warn("[Channex Webhook] Falha ao consultar feed de revisões:", pollErr.message);
          }
        }

        if (eventType === "booking_unmapped_room" || eventType === "booking_unmapped_rate") {
          const qRecord = routeToQuarantine({
            db,
            booking: {
              externalOrderId: bookingId,
              wbpBookingId: bookingId,
              channexBookingId: bookingId,
              channexRevisionId: revisionId || null,
              rawPayloadId: payloadId,
              source: "webhook",
              channel: "booking"
            },
            reason: "UNMAPPED_ROOM_OR_RATE",
            reasonDetails: {
              message: `Evento ${eventType} recebido sem dados completos de quarto/tarifa (revision_id=${revisionId || "N/A"}).`
            },
            alertsManager
          });
          if (typeof saveDatabase === "function") {
            try {
              await Promise.resolve(saveDatabase("channex_webhook_unmapped_quarantine"));
            } catch (_) {}
          }
          return res.status(200).json({
            status: "quarantined",
            event: eventType,
            payloadId,
            quarantineId: qRecord.id
          });
        }

        return res.status(200).json({
          status: "acknowledged",
          event: eventType,
          lightweight: true,
          payloadId
        });
      }

      // Handle unmapped room/rate explicit webhook events when full payload is present
      if (eventType === "booking_unmapped_room" || eventType === "booking_unmapped_rate") {
        if (revisionPayload && typeof revisionPayload === "object") {
          const targetAttrs = revisionPayload.data?.attributes || revisionPayload.attributes || revisionPayload;
          if (!Array.isArray(targetAttrs.rooms) || targetAttrs.rooms.length === 0) {
            targetAttrs.rooms = [{ room_type_id: null, rate_plan_id: null, unmapped: true }];
          } else {
            targetAttrs.rooms[0].unmapped = true;
          }
        }
      }

      const claim = await storage.claimForProcessing(idempotencyKey, payloadId, bookingId);
      if (!claim.shouldProcess) {
        return res.status(200).json({ status: "already_processed" });
      }

      let result = null;
      let acked = false;
      try {
        result = await processIncomingOTA(revisionPayload, {
          db,
          storage,
          alertsManager,
          saveDatabase,
          channexClient,
          triggerImmediateWhatsApp: options.triggerImmediateWhatsApp
        });

        if (typeof saveDatabase === "function") {
          await Promise.resolve(saveDatabase("manual_channex_webhook"));
        }

        await claim.release({ status: "processed", payloadId, result });

        // Acknowledge revision on Channex ONLY after durable storage and PMS processing
        const ackRevId = revisionId || result?.channexRevisionId;
        if (ackRevId && (channexClient?.apiKey || chxCfg.apiKey)) {
          try {
            await channexClient.ackBookingRevision(ackRevId);
            acked = true;
          } catch (ackErr) {
            console.warn("[Channex Webhook] Aviso ao confirmar ACK da revisão:", ackErr.message);
          }
        }
      } catch (procErr) {
        console.error("[Channex Webhook] Erro ao processar revisão OTA:", procErr);
        await claim.release(null, procErr.message || String(procErr));
      }

      return res.status(200).json({ status: "ok", event: eventType, acknowledged: acked, result });
    } catch (err) {
      console.error("[Channex Webhook] Erro interno:", err);
      return res.status(200).json({ status: "error", message: err.message });
    }
  });

  // 1. POST /BookingCreate
  router.post("/BookingCreate", async (req, res) => {
    try {
      const body = req.body || {};
      const { shared_secret, reservation, booking } = body;
      const rawBookingData = reservation || booking;

      if (!verifyWbpCallbackAuth(shared_secret, configuredSecret)) {
        return res.status(200).json({
          ErrorCode: 1001,
          Error: "Invalid credentials"
        });
      }

      if (!rawBookingData) {
        return res.status(200).json({
          ErrorCode: 4,
          Error: "Missing reservation data"
        });
      }

      const sanitizedPayload = sanitizeCardDataInMemory(body);
      const keys = storage.deriveKeys(sanitizedPayload);
      const payloadId = await storage.recordRawPayload({
        source: "webhook",
        endpoint: "BookingCreate",
        payload: sanitizedPayload,
        idempotencyKey: keys.idempotencyKey,
        orderId: keys.orderId
      });

      const mode = getIntegrationMode(db);
      if (mode === WBP_MODES.OBSERVE) {
        return res.status(200).json({});
      }

      const claim = await storage.claimForProcessing(keys.idempotencyKey, payloadId, keys.orderId);
      if (!claim.shouldProcess) {
        return res.status(200).json({});
      }

      try {
        const result = await processIncomingOTA(sanitizedPayload, {
          db,
          storage,
          alertsManager,
          saveDatabase
        });

        if (typeof saveDatabase === "function") {
          try {
            saveDatabase("manual_wbp_callback_booking_create");
          } catch (e) {
            console.error("[WBP Callback] Erro ao salvar banco:", e);
          }
        }

        await claim.release({ status: "processed", payloadId, result });
      } catch (procErr) {
        console.error("[WBP Callback] Erro ao processar reserva:", procErr);
        await claim.release(null, procErr.message || String(procErr));
      }

      return res.status(200).json({});
    } catch (err) {
      console.error("[WBP Callback] Erro em BookingCreate:", err);
      return res.status(200).json({
        ErrorCode: 1003,
        Error: "Internal processing error"
      });
    }
  });

  // 2. POST /NotifyBooking
  router.post("/NotifyBooking", async (req, res) => {
    try {
      const body = req.body || {};
      const { shared_secret, booking_id } = body;

      if (!verifyWbpCallbackAuth(shared_secret, configuredSecret)) {
        return res.status(200).json({
          ErrorCode: 1001,
          Error: "Invalid credentials"
        });
      }

      if (!booking_id) {
        return res.status(200).json({
          ErrorCode: 4,
          Error: "Missing booking_id"
        });
      }

      const sanitizedPayload = sanitizeCardDataInMemory(body);
      const payloadId = await storage.recordRawPayload({
        source: "webhook",
        endpoint: "NotifyBooking",
        payload: sanitizedPayload,
        idempotencyKey: `notify_${booking_id}`,
        orderId: String(booking_id)
      });

      const mode = getIntegrationMode(db);
      if (mode === WBP_MODES.OBSERVE) {
        return res.status(200).json({});
      }

      const activeClient = client || (options.worker ? options.worker.client : null);
      if (activeClient) {
        (async () => {
          try {
            const bookingRes = await activeClient.getBookingId({ booking_id });
            if (bookingRes?.success && (bookingRes.reservation || bookingRes.booking)) {
              const rawBooking = bookingRes.reservation || bookingRes.booking;
              const sanitizedBooking = sanitizeCardDataInMemory(rawBooking);
              const orderId = String(booking_id);

              const bookingPayloadId = await storage.recordRawPayload({
                source: "webhook",
                endpoint: "GetBookingId",
                payload: sanitizedBooking,
                idempotencyKey: `order_${orderId}`,
                orderId
              });

              const claim = await storage.claimForProcessing(`order_${orderId}`, bookingPayloadId, orderId);
              if (claim.shouldProcess) {
                const procResult = await processIncomingOTA(sanitizedBooking, { db, storage, alertsManager });
                await claim.release({ status: "processed", payloadId: bookingPayloadId, result: procResult });
                await activeClient.ackBooking({ booking_id });
              }
            }
          } catch (fetchErr) {
            console.warn("[WBP Callback] Falha na busca de NotifyBooking:", fetchErr.message);
          }
        })();
      }

      return res.status(200).json({});
    } catch (err) {
      console.error("[WBP Callback] Erro em NotifyBooking:", err);
      return res.status(200).json({
        ErrorCode: 1003,
        Error: "Internal processing error"
      });
    }
  });

  // 3. POST /ARIFullRefresh
  router.post("/ARIFullRefresh", async (req, res) => {
    try {
      const { shared_secret } = req.body || {};

      if (!verifyWbpCallbackAuth(shared_secret, configuredSecret)) {
        return res.status(200).json({
          ErrorCode: 1031,
          Error: "Channel not enabled for property"
        });
      }

      await storage.recordRawPayload({
        source: "webhook",
        endpoint: "ARIFullRefresh",
        payload: sanitizeCardDataInMemory(req.body || {})
      });

      const updateId = Date.now();
      const mode = getIntegrationMode(db);
      if (mode === WBP_MODES.AUTO) {
        try {
          const sync = getAriSynchronizer(db);
          sync.performFullPush().catch((err) => {
            console.warn("[ARIFullRefresh] Erro no full push assíncrono:", err.message);
          });
        } catch (_) {}
      }

      return res.status(200).json({ UpdateId: updateId });
    } catch (err) {
      return res.status(200).json({
        ErrorCode: 1031,
        Error: "Internal error"
      });
    }
  });

  // 4. RoomInfo handler
  const roomInfoHandler = (req, res) => {
    try {
      const sharedSecret = req.body?.shared_secret || req.query?.shared_secret || req.headers?.["x-shared-secret"] || "";

      if (!verifyWbpCallbackAuth(sharedSecret, configuredSecret)) {
        return res.status(200).json({
          ErrorCode: 9203,
          Error: "Invalid property credentials"
        });
      }

      return res.status(200).json({
        RoomInfo: [
          {
            pms_room_id: 1,
            units: 19,
            beds: 2,
            dormitory: false,
            pricingModel: "occ",
            label: "Flat CorpFlats Soho",
            description: "Studio flat completo no Soho Residence"
          }
        ]
      });
    } catch (err) {
      return res.status(200).json({
        ErrorCode: 9203,
        Error: "Internal error"
      });
    }
  };

  router.post("/RoomInfo", roomInfoHandler);
  router.get("/RoomInfo", roomInfoHandler);

  return router;
}

/**
 * Background Polling & Recovery Worker (supports Channex `GET /booking_revisions/feed` + `ack` and WBP `GetBookingList`).
 * When integration mode is 'off', no timers are active and poll skips.
 */
export class WbpBackgroundWorker {
  constructor(options = {}) {
    this.db = options.db || (typeof global !== "undefined" && global.db ? global.db : null);
    this.storage = options.storage || defaultStorage;
    this.client = options.client || null;
    this.channexClient = options.channexClient || new ChannexClient({ db: this.db, ...options });
    this.alertsManager = options.alertsManager || getAlertsManager();
    this.saveDatabase = typeof options.saveDatabase === "function" ? options.saveDatabase : null;
    this.triggerImmediateWhatsApp = typeof options.triggerImmediateWhatsApp === "function" ? options.triggerImmediateWhatsApp : null;
    this.updateGuestPhoneAndResendInstructions =
      typeof options.updateGuestPhoneAndResendInstructions === "function" ? options.updateGuestPhoneAndResendInstructions : null;
    this.dispatchPackagePreReservationCreated =
      typeof options.dispatchPackagePreReservationCreated === "function" ? options.dispatchPackagePreReservationCreated : null;
    this.baseUrl = options.baseUrl || "";
    this.intervalId = null;
    this.messagesIntervalId = null;
    this.isPolling = false;
    this.intervalMs = options.intervalMs || 15 * 60 * 1000;
    this.messagesIntervalMs = options.messagesIntervalMs || 2 * 60 * 1000;
  }

  start(intervalMs = null) {
    if (this.intervalId) return;
    const ms = intervalMs || this.intervalMs;

    if (!isWbpEnabled(this.db)) {
      return;
    }

    this.intervalId = setInterval(async () => {
      if (!isWbpEnabled(this.db)) {
        this.stop();
        return;
      }
      await this.poll();
    }, ms);

    if (!this.messagesIntervalId && process.env.NODE_ENV !== "test") {
      this.messagesIntervalId = setInterval(async () => {
        if (!isWbpEnabled(this.db)) {
          this.stop();
          return;
        }
        if (getIntegrationMode(this.db) !== WBP_MODES.AUTO) return;
        try {
          await this.pollChannexOtaChatMessages();
        } catch (err) {
          console.warn("[Channex Messages Poller] Aviso na varredura periódica de telefones:", err?.message || err);
        }
      }, this.messagesIntervalMs);
    }
  }

  stop() {
    if (this.intervalId) {
      clearInterval(this.intervalId);
      this.intervalId = null;
    }
    if (this.messagesIntervalId) {
      clearInterval(this.messagesIntervalId);
      this.messagesIntervalId = null;
    }
  }

  async runPollCycle() {
    return this.poll();
  }

  /**
   * Safety-net poller for Channex OTA chat messages (`GET /bookings/:id/messages`):
   * scans active/future OTA reservations still missing a valid guest/requester phone
   * so guest replies on Airbnb / Booking.com are always captured even if a webhook was missed.
   */
  async pollChannexOtaChatMessages(options = {}) {
    return syncPendingOtaChatPhones({
      db: this.db,
      channexClient: this.channexClient,
      saveDatabase: this.saveDatabase,
      triggerImmediateWhatsApp: options.triggerImmediateWhatsApp || this.triggerImmediateWhatsApp,
      updateGuestPhoneAndResendInstructions:
        options.updateGuestPhoneAndResendInstructions || this.updateGuestPhoneAndResendInstructions,
      dispatchPackagePreReservationCreated:
        options.dispatchPackagePreReservationCreated || this.dispatchPackagePreReservationCreated,
      baseUrl: options.baseUrl || this.baseUrl || this.db?.settings?.baseUrl || "",
      bookingIds: options.bookingIds,
      threadIds: options.threadIds,
      maxBookings: options.maxBookings,
      includeThreadsScan: Boolean(options.includeThreadsScan),
      forceCheck: Boolean(options.forceCheck),
      bypassSwitch: Boolean(options.bypassSwitch),
      skipOtaChatReply: options.skipOtaChatReply
    });
  }

  /**
   * Polls Channex `GET /api/v1/booking_revisions/feed` (never `GET /bookings`),
   * records raw payloads durably, processes into PMS in `auto` mode, and acknowledges via `POST /booking_revisions/:id/ack`.
   * Supports multi-page feed pagination when `meta.total > items.length` up to a safe page cap.
   */
  async pollChannexFeed(options = {}) {
    const mode = getIntegrationMode(this.db);
    if (mode === WBP_MODES.OFF && !options.bypassSwitch) {
      return { skipped: true, reason: "integration_off" };
    }

    const reqOpts = { bypassSwitch: Boolean(options.bypassSwitch) };
    const limit = Number(options.limit || 100);
    const maxPages = Number(options.maxPages || 10);
    const processedRevisions = [];
    const seenRevisionIds = new Set();
    let queryPage = Number(options.page || 1);
    let pagesFetched = 0;

    while (pagesFetched < maxPages) {
      pagesFetched++;
      const feedRes = await this.channexClient.getBookingRevisionsFeed(
        {
          propertyId:
            options.propertyId ||
            this.channexClient?._resolveConfig?.()?.propertyId ||
            this.channexClient?.propertyId,
          page: queryPage,
          limit
        },
        reqOpts
      );

      const items = Array.isArray(feedRes?.data) ? feedRes.data : [];
      if (items.length === 0) {
        break;
      }

      const total = Number(feedRes?.meta?.total ?? items.length);
      let newInBatch = 0;
      let ackedInBatch = 0;

      for (const revItem of items) {
        const revisionId = String(revItem.id || revItem.attributes?.id || "").trim();
        if (!revisionId || seenRevisionIds.has(revisionId)) {
          continue;
        }
        seenRevisionIds.add(revisionId);
        newInBatch++;

        const bookingId = String(revItem.attributes?.booking_id || revisionId).trim();
        const orderId = String(
          revItem.attributes?.ota_reservation_code || revItem.attributes?.unique_id || bookingId
        ).trim();
        const idempotencyKey = `chx_rev_${revisionId}`;

        const sanitized = sanitizeCardDataInMemory(revItem);
        const payloadId = await this.storage.recordRawPayload({
          source: "polling_channex_feed",
          endpoint: "booking_revisions/feed",
          payload: sanitized,
          idempotencyKey,
          orderId
        });

        if (mode === WBP_MODES.OBSERVE && !options.bypassSwitch) {
          processedRevisions.push({
            revisionId,
            bookingId,
            orderId,
            mode: "observe",
            payloadId,
            acknowledged: false
          });
          continue;
        }

        const claim = await this.storage.claimForProcessing(idempotencyKey, payloadId, orderId);
        if (claim.shouldProcess) {
          try {
            let feedPayloadToProcess = sanitized;
            const shouldEnrichFeedRevision =
              !isChannexCancellationPayload(sanitized) &&
              !hasUsableChannexRawMessage(sanitized) &&
              typeof this.channexClient?.getBookingRevisionById === "function" &&
              (process.env.NODE_ENV !== "test" || options.enrichMissingRawMessage === true);
            if (shouldEnrichFeedRevision) {
              try {
                const fullRevRes = await this.channexClient.getBookingRevisionById(revisionId, reqOpts);
                if (fullRevRes?.data) {
                  const enrichedFeed = mergeChannexRevisionEnrichment(sanitized, fullRevRes.data);
                  if (hasChannexRoomsArray(enrichedFeed) || hasUsableChannexRawMessage(enrichedFeed)) {
                    feedPayloadToProcess = enrichedFeed;
                  }
                }
              } catch (enrichErr) {
                console.warn(`[Channex Feed] Aviso ao enriquecer revisão ${revisionId} com raw_message:`, enrichErr?.message || enrichErr);
              }
            }

            const processResult = await processIncomingOTA(feedPayloadToProcess, {
              db: this.db,
              storage: this.storage,
              alertsManager: this.alertsManager,
              saveDatabase: this.saveDatabase,
              channexClient: this.channexClient,
              triggerImmediateWhatsApp: this.triggerImmediateWhatsApp,
              dispatchPackagePreReservationCreated: this.dispatchPackagePreReservationCreated
            });

            if (typeof this.saveDatabase === "function") {
              await Promise.resolve(this.saveDatabase("channex_poll_feed_processed"));
            }

            await claim.release({ processedFromChannexFeed: true, result: processResult });

            // Mandatory Channex rule: Acknowledge revision ONLY after durable DB save + PMS processing!
            await this.channexClient.ackBookingRevision(revisionId, reqOpts);
            ackedInBatch++;
            processedRevisions.push({
              revisionId,
              bookingId,
              orderId,
              mode: "auto",
              payloadId,
              acknowledged: true,
              result: processResult
            });
          } catch (procErr) {
            console.error(`[Channex Feed] Erro ao processar revisão ${revisionId}:`, procErr);
            await claim.release(null, procErr.message || String(procErr));
            processedRevisions.push({
              revisionId,
              bookingId,
              orderId,
              mode: "auto",
              payloadId,
              acknowledged: false,
              error: procErr.message || String(procErr)
            });
          }
        }
      }

      // Stop if all available revisions were fetched or no new revisions appeared on this page
      if (newInBatch === 0 || (total <= items.length && items.length < limit)) {
        break;
      }

      // If any item on the current page was NOT acknowledged (e.g. observe mode or already claimed),
      // advance page number so we never re-fetch the same unacked revision infinitely.
      if (ackedInBatch < items.length) {
        if (seenRevisionIds.size >= total) {
          break;
        }
        queryPage++;
      }
    }

    return {
      success: true,
      provider: "channex",
      pagesFetched,
      processedCount: processedRevisions.length,
      processedRevisions
    };
  }

  async poll() {
    if (this.isPolling || !isWbpEnabled(this.db)) {
      return { skipped: true, isPolling: this.isPolling, enabled: isWbpEnabled(this.db) };
    }
    this.isPolling = true;

    try {
      const mode = getIntegrationMode(this.db);
      const chxCfg = getChannexConfig(this.db);
      const hasChannexApiKey = Boolean(
        this.channexClient?._resolveConfig?.()?.apiKey || this.channexClient?.apiKey || chxCfg.apiKey
      );

      // 1. Startup Recovery: SOMENTE executar em mode === "auto"!
      // Em mode === "observe", NUNCA chamar claim.release() com error=null para não marcar payloads observados como "processed"!
      if (mode === WBP_MODES.AUTO) {
        const unprocessed = await this.storage.getUnprocessedPayloads();
        for (const item of unprocessed) {
          const claim = await this.storage.claimForProcessing(item.idempotencyKey, item.id, item.orderId);
          if (claim.shouldProcess) {
            const ep = String(item.endpoint || "").toLowerCase();
            const chxEvt = ep.startsWith("channex_")
              ? ep.slice("channex_".length)
              : String(item.payload?.event || "").toLowerCase().trim();
            if (chxEvt === "message") {
              try {
                const msgRecResult = await processIncomingOtaChatMessage(item.payload, {
                  db: this.db,
                  channexClient: this.channexClient,
                  saveDatabase: this.saveDatabase,
                  triggerImmediateWhatsApp: this.triggerImmediateWhatsApp,
                  updateGuestPhoneAndResendInstructions: this.updateGuestPhoneAndResendInstructions,
                  dispatchPackagePreReservationCreated: this.dispatchPackagePreReservationCreated,
                  baseUrl: this.baseUrl || this.db?.settings?.baseUrl || ""
                });
                await claim.release({ recovered: true, event: chxEvt, chatResult: msgRecResult });
              } catch (msgRecErr) {
                console.warn("[Channex Recovery] Erro ao recuperar mensagem de chat OTA:", msgRecErr?.message || msgRecErr);
                await claim.release(null, msgRecErr?.message || String(msgRecErr));
              }
              continue;
            }
            const isNonBookingChannex =
              (ep.startsWith("channex_") || String(item.idempotencyKey || "").startsWith("chx_evt_")) &&
              chxEvt &&
              !CHANNEX_BOOKING_EVENTS.has(chxEvt);
            if (isNonBookingChannex) {
              await claim.release({ recovered: true, ignoredNonBooking: true, event: chxEvt });
              continue;
            }
            try {
              const isChannexEnvelope =
                ep.startsWith("channex_") ||
                String(item.idempotencyKey || "").startsWith("chx_rev_") ||
                String(item.idempotencyKey || "").startsWith("chx_evt_") ||
                Boolean(item.payload?.event && item.payload?.payload);

              let recoveryPayload = item.payload;
              const revIdFromKey = item.idempotencyKey?.startsWith("chx_rev_")
                ? item.idempotencyKey.replace(/^chx_rev_/, "")
                : "";

              if (isChannexEnvelope && recoveryPayload && typeof recoveryPayload === "object") {
                const unwrappedInner =
                  recoveryPayload.payload && typeof recoveryPayload.payload === "object"
                    ? recoveryPayload.payload
                    : recoveryPayload.data && typeof recoveryPayload.data === "object"
                      ? recoveryPayload
                      : recoveryPayload;
                recoveryPayload = injectWebhookEventFallback(unwrappedInner, chxEvt);

                const effectiveRevId =
                  revIdFromKey ||
                  String(
                    recoveryPayload?.revision_id ||
                      recoveryPayload?.booking_revision_id ||
                      recoveryPayload?.id ||
                      item.payload?.revision_id ||
                      ""
                  ).trim();

                const isCancelRec = isChannexCancellationPayload(recoveryPayload, chxEvt);
                const needsRecFetch =
                  !hasChannexRevisionFullDetails(recoveryPayload, chxEvt) ||
                  (!isCancelRec && !hasChannexRoomsArray(recoveryPayload)) ||
                  (!isCancelRec && !hasUsableChannexRawMessage(recoveryPayload) && process.env.NODE_ENV !== "test");
                if (
                  needsRecFetch &&
                  effectiveRevId &&
                  hasChannexApiKey &&
                  typeof this.channexClient?.getBookingRevisionById === "function"
                ) {
                  const revRes = await this.channexClient.getBookingRevisionById(effectiveRevId);
                  if (revRes?.data) {
                    const enrichedRec = mergeChannexRevisionEnrichment(recoveryPayload, revRes.data, chxEvt);
                    if (!hasChannexRevisionFullDetails(recoveryPayload, chxEvt) || hasChannexRoomsArray(enrichedRec) || hasUsableChannexRawMessage(enrichedRec)) {
                      recoveryPayload = enrichedRec;
                    }
                  }
                }
              }

              const result = await processIncomingOTA(recoveryPayload, {
                db: this.db,
                storage: this.storage,
                alertsManager: this.alertsManager,
                saveDatabase: this.saveDatabase
              });
              if (typeof this.saveDatabase === "function") {
                await Promise.resolve(this.saveDatabase("channex_recovery_processed"));
              }
              await claim.release({ recovered: true, result });
              if (revIdFromKey && hasChannexApiKey) {
                await this.channexClient.ackBookingRevision(revIdFromKey);
              } else if (item.orderId && this.client) {
                await this.client.ackBooking({ booking_id: item.orderId });
              }
            } catch (recErr) {
              console.error("[Channex Recovery] Erro ao recuperar payload:", recErr);
              await claim.release(null, recErr.message || String(recErr));
            }
          }
        }
      }

      // 2. If Channex API Key is configured and no legacy WBP client is forced, poll Channex Feed
      let channexFeedResult = null;
      let channexChatMessagesResult = null;
      if (hasChannexApiKey) {
        try {
          channexFeedResult = await this.pollChannexFeed();
        } catch (chxErr) {
          console.warn("[Channex Background Worker] Erro ao consultar feed:", chxErr.message);
        }
        if (mode === WBP_MODES.AUTO) {
          try {
            channexChatMessagesResult = await this.pollChannexOtaChatMessages();
          } catch (chatErr) {
            console.warn("[Channex Background Worker] Erro ao varrer mensagens OTA:", chatErr?.message || chatErr);
          }
        }
      }

      if (
        !this.client ||
        (channexFeedResult && getActiveProvider(this.db) === "channex" && !this.client.sharedSecret)
      ) {
        return channexFeedResult
          ? { ...channexFeedResult, otaChatMessages: channexChatMessagesResult }
          : { skipped: true, reason: "no_legacy_client", otaChatMessages: channexChatMessagesResult };
      }

      // 3. Poll WBP GetBookingList with 5-minute version margin
      const lastVersion = this.db?.settings?.wbp_last_booking_version || null;
      const adjustedVersion = this.client.adjustBookingVersion(lastVersion, 5);
      const res = await this.client.getBookingList({ wbp_booking_version: adjustedVersion });

      const processedBookings = [];

      if (res?.success && Array.isArray(res.Bookings)) {
        for (const item of res.Bookings) {
          const bookingId = item.booking_id;
          const orderId = String(bookingId);
          const idempotencyKey = `order_${orderId}`;

          const isProcessed = await this.storage.isAlreadyProcessed(idempotencyKey);
          if (isProcessed) continue;

          const bookingRes = await this.client.getBookingId({ booking_id: bookingId });
          if (bookingRes?.success && (bookingRes.reservation || bookingRes.booking)) {
            const rawReservation = bookingRes.reservation || bookingRes.booking;
            const sanitized = sanitizeCardDataInMemory(rawReservation);

            const payloadId = await this.storage.recordRawPayload({
              source: "polling",
              endpoint: "GetBookingId",
              payload: sanitized,
              idempotencyKey,
              orderId
            });

            if (mode === WBP_MODES.OBSERVE) {
              processedBookings.push({ bookingId, mode: "observe", payloadId });
              continue;
            }

            if (mode === WBP_MODES.AUTO) {
              const claim = await this.storage.claimForProcessing(idempotencyKey, payloadId, orderId);
              if (claim.shouldProcess) {
                try {
                  const processResult = await processIncomingOTA(sanitized, {
                    db: this.db,
                    storage: this.storage,
                    alertsManager: this.alertsManager,
                    saveDatabase: this.saveDatabase
                  });
                  if (typeof this.saveDatabase === "function") {
                    await Promise.resolve(this.saveDatabase("wbp_polling_processed"));
                  }
                  await claim.release({ processedFromPolling: true, result: processResult });
                  await this.client.ackBooking({ booking_id: bookingId });
                  processedBookings.push({ bookingId, mode: "auto", payloadId, result: processResult });
                } catch (wbpProcErr) {
                  console.error(`[WBP Polling] Erro ao processar reserva ${bookingId}:`, wbpProcErr);
                  await claim.release(null, wbpProcErr.message || String(wbpProcErr));
                }
              }
            }
          }
        }
      }

      const newVersion = res?.wbp_booking_version || new Date().toISOString().replace("T", " ").substring(0, 19);
      if (this.db) {
        if (!this.db.settings) this.db.settings = {};
        this.db.settings.wbp_last_booking_version = newVersion;
      }

      return {
        success: true,
        processedCount: processedBookings.length,
        processedBookings,
        channexFeedResult,
        version: newVersion
      };
    } catch (err) {
      console.warn("[WBP Background Worker] Erro durante ciclo de polling:", err.message);
      return { success: false, error: err.message };
    } finally {
      this.isPolling = false;
    }
  }
}
