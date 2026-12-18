import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import express from "express";

import {
  extractValidPhoneFromOtaChatMessage,
  processIncomingOtaChatMessage,
  sendOtaWelcomeMessageViaChannex,
  syncPendingOtaChatPhones
} from "../../artifacts/api-server/wbp/inbox.mjs";
import {
  ChannexClient,
  webhookEventMaskIncludes,
  mergeWebhookEventMask
} from "../../artifacts/api-server/wbp/client.mjs";
import {
  createWbpCallbackRouter,
  WbpBackgroundWorker
} from "../../artifacts/api-server/wbp/callbacks.mjs";
import { WbpStorage } from "../../artifacts/api-server/wbp/storage.mjs";

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "channex-ota-chat-phone-"));

test.after(() => {
  try {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  } catch (_) {}
});

test("1. extractValidPhoneFromOtaChatMessage handles real Brazilian/iOS/Airbnb formats and rejects non-phones", () => {
  const positiveCases = [
    ["(22) 99876-5432", "5522998765432"],
    ["22 99876-5432", "5522998765432"],
    ["22 9 9876 5432", "5522998765432"],
    ["(22) 99876 - 5432", "5522998765432"],
    ["22 - 99876-5432", "5522998765432"],
    ["(22)  99876-5432", "5522998765432"],
    ["22 998 765 432", "5522998765432"],
    ["22 9987 65432", "5522998765432"],
    ["22 9 98 76 54 32", "5522998765432"],
    ["22/99876-5432", "5522998765432"],
    ["22998-765-432", "5522998765432"],
    ["\u202A+55 22 99876\u20115432\u202C", "5522998765432"],
    ["(22) 99876\u20135432", "5522998765432"],
    ["22\u00A099876\u20145432", "5522998765432"],
    ["+55 022 99876-5432", "5522998765432"],
    ["021 22 99876-5432", "5522998765432"],
    ["0055 22 99876-5432", "5522998765432"],
    ["DDD 22, numero 99876-5432", "5522998765432"],
    ["22\n99876-5432", "5522998765432"],
    ["(22)\n99876-5432", "5522998765432"],
    ["+1 (305) 555-0192", "+13055550192"]
  ];

  for (const [input, expected] of positiveCases) {
    const out = extractValidPhoneFromOtaChatMessage(input, { reservationCodes: ["6193553488", "HMABC12345"] });
    assert.equal(out?.normalized, expected, `Expected ${expected} for ${JSON.stringify(input)}, got ${JSON.stringify(out)}`);
  }

  const negativeCases = [
    "Reserva 6193553488, CPF 123.456.789-01, hotel (22) 99712-4021",
    "Meu CEP é 28010-140",
    "Check-in 18/12/2026 as 14:00, somos 2 pessoas",
    "CPF: 12345678901",
    "00000000000",
    "22 99999-9999"
  ];
  for (const input of negativeCases) {
    const out = extractValidPhoneFromOtaChatMessage(input, { reservationCodes: ["6193553488"] });
    assert.equal(out, null, `Must reject ${JSON.stringify(input)}, got ${JSON.stringify(out)}`);
  }
});

test("2. Airbnb welcome saves otaMessageThreadId and captures phone even when message webhook has booking_id: null", async () => {
  const bookingUuid = "11111111-2222-4333-8444-555555555555";
  const threadUuid = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
  const db = {
    settings: { wbp_integration_mode: "auto", baseUrl: "https://corpflats.com.br" },
    guests: [{ id: 10, fullName: "Fabiano Silva", phone: "", whatsapp: "" }],
    reservations: [
      {
        id: 101,
        code: "RES-512-9001",
        channel: "airbnb",
        status: "confirmada",
        guestId: 10,
        guestName: "Fabiano Silva",
        guestPhone: "",
        checkinDate: "2026-12-18",
        checkoutDate: "2026-12-20",
        channexBookingId: bookingUuid,
        otaReservationCode: "HMFABIANO1"
      }
    ]
  };

  const sentReplies = [];
  const waTriggers = [];
  const mockClient = {
    async sendBookingMessage(bId, text) {
      sentReplies.push({ bId, text });
      return {
        data: {
          id: `msg-${sentReplies.length}`,
          relationships: {
            message_thread: { data: { id: threadUuid, type: "message_thread" } }
          }
        }
      };
    }
  };

  const welcomeRes = await sendOtaWelcomeMessageViaChannex({
    db,
    reservations: db.reservations,
    channexBookingId: bookingUuid,
    channexClient: mockClient,
    bypassEnvGuard: true
  });
  assert.equal(welcomeRes.sent, true);
  assert.equal(welcomeRes.messageThreadId, threadUuid);
  assert.equal(db.reservations[0].otaMessageThreadId, threadUuid);

  // Guest replies in Airbnb chat with iOS copy-paste phone & webhook arrives with booking_id: null
  const captureRes = await processIncomingOtaChatMessage(
    {
      event: "message",
      payload: {
        id: "msg-fabiano-1",
        booking_id: null,
        message_thread_id: threadUuid,
        sender: "guest",
        message: "Boa tarde! Meu WhatsApp \u202A+55 22 99876\u20115432\u202C"
      }
    },
    {
      db,
      channexClient: mockClient,
      triggerImmediateWhatsApp: async (_d, _s, ev, resObj) => {
        waTriggers.push({ ev, code: resObj.code, phone: resObj.guestPhone });
      },
      updateGuestPhoneAndResendInstructions: null
    }
  );

  assert.equal(captureRes.handled, true);
  assert.equal(captureRes.updated, true);
  assert.equal(captureRes.phone, "5522998765432");
  assert.equal(db.reservations[0].guestPhone, "5522998765432");
  assert.equal(db.guests[0].phone, "5522998765432");
  assert.equal(waTriggers.length, 1);
  assert.equal(sentReplies.length, 2, "Must send welcome + phone confirmation reply");
});

test("3. Safety-net poller syncPendingOtaChatPhones captures missed Airbnb replies (including split 2-message DDD + number) idempotently", async () => {
  const bookingUuid = "22222222-3333-4444-8555-666666666666";
  const threadUuid = "bbbbbbbb-cccc-4ddd-8eee-ffffffffffff";
  const db = {
    settings: { wbp_integration_mode: "auto", baseUrl: "https://corpflats.com.br" },
    guests: [{ id: 20, fullName: "Fabiano Airbnb", phone: "", whatsapp: "" }],
    reservations: [
      {
        id: 202,
        code: "RES-715-9002",
        channel: "airbnb",
        status: "confirmada",
        guestId: 20,
        guestName: "Fabiano Airbnb",
        guestPhone: "",
        checkinDate: "2026-12-18",
        checkoutDate: "2026-12-22",
        channexBookingId: bookingUuid,
        otaReservationCode: "HMFABIANO2",
        createdAt: new Date().toISOString()
      }
    ]
  };

  let getMessagesCalls = 0;
  const otaReplies = [];
  const waTriggers = [];
  const mockClient = {
    async getBookingMessages(bId) {
      getMessagesCalls++;
      assert.equal(bId, bookingUuid);
      return {
        data: [
          {
            id: "m-prop-welcome",
            attributes: { sender: "property", message: "Informe seu WhatsApp. Oficial (22) 99712-4021", inserted_at: "2026-12-18T14:00:00Z" },
            relationships: { message_thread: { data: { id: threadUuid, type: "message_thread" } } }
          },
          {
            id: "m-guest-ddd",
            attributes: { sender: "guest", message: "Oi! DDD 22", inserted_at: "2026-12-18T14:05:00Z" },
            relationships: { message_thread: { data: { id: threadUuid, type: "message_thread" } } }
          },
          {
            id: "m-guest-num",
            attributes: { sender: "guest", message: "99811 - 2233", inserted_at: "2026-12-18T14:05:30Z" },
            relationships: { message_thread: { data: { id: threadUuid, type: "message_thread" } } }
          }
        ]
      };
    },
    async sendBookingMessage(bId, text) {
      otaReplies.push({ bId, text });
      return { data: { id: `reply-${otaReplies.length}` } };
    }
  };

  const worker = new WbpBackgroundWorker({
    db,
    channexClient: mockClient,
    saveDatabase: () => {},
    triggerImmediateWhatsApp: async (_d, _s, ev, resObj) => {
      waTriggers.push({ ev, code: resObj.code, phone: resObj.guestPhone });
    },
    updateGuestPhoneAndResendInstructions: null
  });

  const firstSweep = await worker.pollChannexOtaChatMessages({ bypassSwitch: true });
  assert.equal(firstSweep.scannedBookings, 1);
  assert.equal(firstSweep.capturedCount, 1);
  assert.equal(db.reservations[0].guestPhone, "5522998112233");
  assert.equal(db.reservations[0].otaMessageThreadId, threadUuid);
  assert.equal(db.guests[0].phone, "5522998112233");
  assert.equal(waTriggers.length, 1);
  assert.equal(otaReplies.length, 1);
  assert.equal(getMessagesCalls, 1);

  // Second sweep must skip already-populated reservation (0 extra API calls, 0 duplicate replies)
  const secondSweep = await worker.pollChannexOtaChatMessages({ bypassSwitch: true });
  assert.equal(secondSweep.scannedBookings, 0);
  assert.equal(secondSweep.capturedCount, 0);
  assert.equal(getMessagesCalls, 1);
  assert.equal(otaReplies.length, 1);
});

test("4. Webhook handles send_data: false, message_thread_booking_assigned, and out-of-order booking arrival", async () => {
  const bookingUuid = "33333333-4444-4555-8666-777777777777";
  const threadUuid = "cccccccc-dddd-4eee-8fff-000000000000";
  const secret = "test-hmac-secret-123";
  const db = {
    settings: { wbp_integration_mode: "auto", baseUrl: "https://corpflats.com.br" },
    guests: [{ id: 30, fullName: "Fabiano Webhook", phone: "", whatsapp: "" }],
    reservations: []
  };

  const storage = new WbpStorage({
    storageFilePath: path.join(tmpDir, "wh-raw.jsonl"),
    idempotencyFilePath: path.join(tmpDir, "wh-idem.json")
  });
  const otaReplies = [];
  const mockClient = {
    apiKey: "mock-key",
    async getBookingMessages() {
      return {
        data: [
          {
            id: "msg-pull-1",
            attributes: { sender: "guest", message: "Meu telefone e (21) 98142 - 7390", inserted_at: "2026-12-18T15:00:00Z" },
            relationships: { message_thread: { data: { id: threadUuid, type: "message_thread" } } }
          }
        ]
      };
    },
    async sendBookingMessage(bId, text) {
      otaReplies.push({ bId, text });
      return { data: { id: "reply-1" } };
    }
  };

  const app = express();
  app.use(
    "/api/callback",
    createWbpCallbackRouter({
      db,
      storage,
      channexClient: mockClient,
      webhookSecret: secret,
      saveDatabase: () => {},
      triggerImmediateWhatsApp: async () => {},
      updateGuestPhoneAndResendInstructions: null
    })
  );

  const srv = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  try {
    const port = srv.address().port;
    const postSigned = async (payload) => {
      const raw = JSON.stringify(payload);
      const ts = String(Math.floor(Date.now() / 1000));
      const sig = crypto.createHmac("sha256", secret).update(`${ts}.${raw}`).digest("hex");
      const resp = await fetch(`http://127.0.0.1:${port}/api/callback/channex`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-hmac-timestamp": ts, "x-hmac-signature-256": sig },
        body: raw
      });
      return { status: resp.status, body: await resp.json() };
    };

    // Out-of-order message arrives before booking is saved -> must NOT lock idempotencyKey permanently
    const earlyRes = await postSigned({
      event: "message",
      property_id: "prop-1",
      payload: {
        id: "msg-early-1",
        booking_id: bookingUuid,
        sender: "guest",
        message: "22 99888-7766"
      }
    });
    assert.equal(earlyRes.status, 200);
    assert.equal(earlyRes.body.chatResult?.reason, "reservation_not_found");

    // Now booking lands in DB
    db.reservations.push({
      id: 303,
      code: "RES-810-9003",
      channel: "airbnb",
      status: "confirmada",
      guestId: 30,
      guestName: "Fabiano Webhook",
      guestPhone: "",
      checkinDate: "2026-12-18",
      checkoutDate: "2026-12-21",
      channexBookingId: bookingUuid
    });

    // Retry of the same message ID MUST now succeed!
    const retryRes = await postSigned({
      event: "message",
      property_id: "prop-1",
      payload: {
        id: "msg-early-1",
        booking_id: bookingUuid,
        sender: "guest",
        message: "22 99888-7766"
      }
    });
    assert.equal(retryRes.status, 200);
    assert.equal(retryRes.body.chatResult?.updated, true);
    assert.equal(db.reservations[0].guestPhone, "5522998887766");

    // Reset phone & test `message_thread_booking_assigned` triggers pull sync
    db.reservations[0].guestPhone = "";
    db.reservations[0].otaChatPhoneConfirmedPhone = null;
    const assignedRes = await postSigned({
      event: "message_thread_booking_assigned",
      property_id: "prop-1",
      payload: { booking_id: bookingUuid, message_thread_id: threadUuid }
    });
    assert.equal(assignedRes.status, 200);
    assert.equal(assignedRes.body.threadSyncResult?.capturedCount, 1);
    assert.equal(db.reservations[0].guestPhone, "5521981427390");
    assert.equal(db.reservations[0].otaMessageThreadId, threadUuid);

    // Test lightweight `event: "message"` webhook (send_data: false -> no payload/message/sender) triggers pull sync!
    db.reservations[0].guestPhone = "";
    db.reservations[0].otaChatPhoneConfirmedPhone = null;
    const sendDataFalseRes = await postSigned({
      event: "message",
      property_id: "prop-1",
      user_id: null,
      timestamp: new Date().toISOString()
    });
    assert.equal(sendDataFalseRes.status, 200);
    assert.equal(sendDataFalseRes.body.chatResult?.capturedCount, 1);
    assert.equal(db.reservations[0].guestPhone, "5521981427390");
  } finally {
    await new Promise((resolve) => srv.close(resolve));
  }
});

test("5. ChannexClient.ensureWebhookSupportsMessages repairs restricted event_mask & send_data: false while preserving signing_key_id", async () => {
  assert.equal(webhookEventMaskIncludes("*"), true);
  assert.equal(webhookEventMaskIncludes("booking;booking_new;message;message_thread_booking_assigned"), true);
  assert.equal(webhookEventMaskIncludes("booking;booking_new;alteration_request"), false);
  assert.equal(
    mergeWebhookEventMask("booking;booking_new;alteration_request"),
    "booking;booking_new;alteration_request;message;message_thread_booking_assigned"
  );
  assert.equal(mergeWebhookEventMask("*"), "*");

  const putCalls = [];
  const client = new ChannexClient({
    apiKey: "fake-key",
    propertyId: "prop-prod-1",
    baseUrl: "http://127.0.0.1:9/api/v1"
  });
  client.listWebhooks = async () => ({
    data: [
      {
        id: "wh-prod-1",
        attributes: {
          property_id: "prop-prod-1",
          callback_url: "https://corpflats.com.br/api/callback/channex",
          event_mask: "booking;booking_new;booking_modification;booking_cancellation;alteration_request",
          is_active: true,
          send_data: false,
          is_signed: true,
          signing_key_id: "sk-prod-1",
          headers: { "X-Test": "1" },
          request_params: {}
        }
      }
    ]
  });
  client.updateWebhook = async (id, payload) => {
    putCalls.push({ id, payload });
    return { data: { id, attributes: payload } };
  };

  const repairRes = await client.ensureWebhookSupportsMessages("prop-prod-1");
  assert.equal(repairRes.found, true);
  assert.equal(repairRes.updated, true);
  assert.equal(putCalls.length, 1);
  assert.equal(putCalls[0].id, "wh-prod-1");
  assert.equal(putCalls[0].payload.send_data, true);
  assert.equal(putCalls[0].payload.is_signed, true);
  assert.equal(putCalls[0].payload.signing_key_id, "sk-prod-1");
  assert.ok(webhookEventMaskIncludes(putCalls[0].payload.event_mask));

  // Already compliant wildcard webhook must not call PUT
  putCalls.length = 0;
  client.listWebhooks = async () => ({
    data: [
      {
        id: "wh-prod-2",
        attributes: {
          property_id: "prop-prod-1",
          callback_url: "https://corpflats.com.br/api/callback/channex",
          event_mask: "*",
          is_active: true,
          send_data: true
        }
      }
    ]
  });
  const okRes = await client.ensureWebhookSupportsMessages("prop-prod-1");
  assert.equal(okRes.found, true);
  assert.equal(okRes.updated, false);
  assert.equal(okRes.alreadyConfigured, true);
  assert.equal(putCalls.length, 0);
});
