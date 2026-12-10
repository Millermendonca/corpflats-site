/**
 * Teste Pontual de Regressão — Cards #INS-103, #INS-104, #INS-105, #INS-106 e #INS-107
 *
 * Isolamento estrito:
 * - DATA_FILE aponta para arquivo temporário em os.tmpdir()
 * - DATABASE_URL removida (sem acesso ao PostgreSQL real)
 * - Z-API, e-mail e Gemini 100% mockados/desabilitados
 * - Limpa artefatos temporários (assinatura/PDF) ao finalizar e verifica integridade de data/database.json
 */

import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";

const TEST_PORT = 59879;
process.env.NODE_ENV = "test";
process.env.PORT = String(TEST_PORT);
delete process.env.DATABASE_URL;
delete process.env.GEMINI_API_KEY;
delete process.env.GOOGLE_API_KEY;
delete process.env.CLOUDFLARE_R2_ACCOUNT_ID;
delete process.env.R2_ACCOUNT_ID;

const ROOT_DIR = process.cwd();
const REAL_DB_PATH = path.join(ROOT_DIR, "data", "database.json");
const initialRealDbHash = fs.existsSync(REAL_DB_PATH)
  ? crypto.createHash("sha256").update(fs.readFileSync(REAL_DB_PATH)).digest("hex")
  : null;

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ins103-107-test-"));
const tmpDbPath = path.join(tmpDir, "test-db.json");
process.env.DATA_FILE = tmpDbPath;

const today = new Date();
const pad = (n) => String(n).padStart(2, "0");
const todayStr = `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`;
const tomorrow = new Date(today.getTime() + 86400000);
const tomorrowStr = `${tomorrow.getFullYear()}-${pad(tomorrow.getMonth() + 1)}-${pad(tomorrow.getDate())}`;

const initialDb = {
  users: [
    {
      id: 1,
      username: "devtest",
      password: "DevTestPassword123!",
      name: "Dev Tester",
      role: "dev",
      password_updated_at: new Date().toISOString()
    }
  ],
  flats: [
    { id: 1, number: "113", name: "Flat 113", isActive: true },
    { id: 2, number: "212", name: "Flat 212", isActive: true }
  ],
  guests: [],
  reservations: [
    {
      id: 9103,
      code: "RES-INS103",
      flatId: 1,
      flatNumber: "113",
      guestName: "Teste LiveOps Date",
      guestPhone: "5521991030001",
      guestEmail: "ins103@example.com",
      checkinDate: todayStr,
      checkoutDate: tomorrowStr,
      status: "confirmada",
      paymentStatus: "pago_total",
      totalAmount: 500,
      dailyRate: 250,
      channel: "site",
      createdAt: new Date().toISOString()
    },
    {
      id: 9105,
      code: "RES-INS105",
      flatId: 2,
      flatNumber: "212",
      guestName: "Carlos Assinatura R2",
      guestPhone: "5521991050001",
      guestEmail: "carlos.ins105@example.com",
      guestDocument: "12345678909",
      guestCount: 2,
      adults: 2,
      checkinDate: todayStr,
      checkoutDate: tomorrowStr,
      status: "confirmada",
      paymentStatus: "pago_total",
      totalAmount: 600,
      dailyRate: 300,
      channel: "site",
      createdAt: new Date().toISOString(),
      guests: [
        { index: 1, name: "Carlos Assinatura R2", cpf: "12345678909", phone: "5521991050001", email: "carlos.ins105@example.com", hasCompletedCheckin: false },
        { index: 2, name: "Maria Acompanhante", cpf: "", phone: "", email: "", hasCompletedCheckin: false }
      ]
    }
  ],
  cartSessions: [],
  cleaningRequests: [],
  minibarOrders: [],
  whatsappConversations: [],
  auditLogs: [],
  zapiConfig: { enabled: false },
  aiAgent: { enabled: false },
  settings: { zapiConfig: { enabled: false }, baseUrl: "https://corpflats.com.br" }
};
fs.writeFileSync(tmpDbPath, JSON.stringify(initialDb, null, 2), "utf-8");

const serverMod = await import("../artifacts/api-server/demo-server.mjs");
const {
  httpServer,
  db,
  setMinibarTestHooks,
  dispatchMinibarPaymentConfirmationWhatsApp,
  dispatchMinibarCourtesyOnlyCheckoutWhatsApp
} = serverMod;

const {
  appendMessageToConversation,
  recordZapiWebhookDeliveryOrStatus,
  clearZapiDeliveryWatchdogStateForTest
} = await import("../artifacts/api-server/zapi-service.mjs");

const {
  shouldEvaluatePausedVehicleCapture
} = await import("../artifacts/api-server/whatsapp-ai-service.mjs");

const BASE_URL = `http://127.0.0.1:${TEST_PORT}`;
const createdTempFilesToDelete = [];

// 1x1 PNG válido em base64 para teste de assinatura
const TINY_PNG_DATA_URI =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

describe("Regressão Pontual #INS-103..#INS-107", () => {
  after(() => {
    setMinibarTestHooks({});
    clearZapiDeliveryWatchdogStateForTest();
    if (httpServer && typeof httpServer.close === "function") {
      httpServer.close();
    }
    for (const f of createdTempFilesToDelete) {
      try {
        if (f && fs.existsSync(f)) fs.unlinkSync(f);
      } catch (_) {}
    }
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch (_) {}
    if (initialRealDbHash && fs.existsSync(REAL_DB_PATH)) {
      const finalHash = crypto.createHash("sha256").update(fs.readFileSync(REAL_DB_PATH)).digest("hex");
      assert.strictEqual(finalHash, initialRealDbHash, "data/database.json real jamais pode ser alterado!");
    }
    setTimeout(() => process.exit(0), 50);
  });

  it("#INS-103: GET /api/live-ops/metrics tolera createdAt/checkinDate/updatedAt como Date ou número sem HTTP 500", async () => {
    const res103 = db.reservations.find((r) => r.code === "RES-INS103");
    assert.ok(res103);
    // Simula exatamente a corrupção em memória que causava TypeError: r.createdAt.startsWith is not a function
    res103.createdAt = new Date();
    db.reservations.push({
      id: 91032,
      code: "RES-INS103-NUM",
      flatId: 1,
      flatNumber: "113",
      guestName: "Teste Timestamp Numérico",
      checkinDate: new Date(),
      checkoutDate: tomorrowStr,
      status: "confirmada",
      paymentStatus: "pago_total",
      totalAmount: 250,
      createdAt: Date.now()
    });
    db.cartSessions.push({ id: "cart_103", updatedAt: new Date() });

    const resp = await fetch(`${BASE_URL}/api/live-ops/metrics`);
    assert.strictEqual(resp.status, 200, `Esperado HTTP 200, recebeu ${resp.status}`);
    const body = await resp.json();
    assert.ok(body.timestamp, "Resposta deve conter timestamp");
    assert.ok(body.traffic.convertedToday >= 2, "Deve contabilizar reservas criadas hoje mesmo com Date/número");
    assert.ok(body.traffic.cartAbandonmentCount >= 1, "Deve contabilizar cartSessions com updatedAt como Date");
  });

  it("#INS-104: Mensagens de frigobar são gravadas com fromMe:true, isBot:true, unreadCount:0 e deduplicam eco Z-API", async () => {
    db.whatsappConversations = [];
    db.minibarSettings = {
      sendPaymentConfirmationWhatsApp: true,
      sendCourtesyOnlyCheckoutWhatsApp: true
    };
    const sentPayloads = [];
    setMinibarTestHooks({
      sendZapiMessage: async (_cfg, payload) => {
        sentPayloads.push(payload);
        return { success: true, messageId: `3EB0MINIBAR_${sentPayloads.length}` };
      }
    });

    const mockOrder = {
      id: "ORD-MB-INS104",
      reservationCode: "RES-INS103",
      flatNumber: "113",
      guestName: "Henrique Teste",
      guestPhone: "5521991041111",
      paymentMethod: "pix",
      paidAmount: 25,
      totalAmount: 25
    };
    const payOut = await dispatchMinibarPaymentConfirmationWhatsApp(mockOrder, { force: true });
    assert.strictEqual(payOut.sent, true);

    const convPay = db.whatsappConversations.find((c) => String(c.phone).endsWith("991041111"));
    assert.ok(convPay, "Conversa deve existir");
    assert.strictEqual(convPay.unreadCount, 0, "Mensagem enviada pelo sistema jamais pode inflar unreadCount");
    assert.strictEqual(convPay.messages.length, 1);
    const msgPay = convPay.messages[0];
    assert.strictEqual(msgPay.fromMe, true);
    assert.strictEqual(msgPay.isBot, true);
    assert.strictEqual(msgPay.triggerEvent, "minibar_payment_confirmed");
    assert.strictEqual(msgPay.reservationCode, "RES-INS103");
    assert.strictEqual(msgPay.messageId, "3EB0MINIBAR_1");

    // Simula chegada do webhook eco fromMe da Z-API -> deve deduplicar sem criar 2ª mensagem nem alterar unreadCount
    appendMessageToConversation(db, {
      phone: "5521991041111",
      fromMe: true,
      text: payOut.message,
      status: "delivered",
      messageId: "3EB0MINIBAR_1"
    });
    assert.strictEqual(convPay.messages.length, 1, "Eco Z-API não pode duplicar a mensagem de frigobar");
    assert.strictEqual(convPay.messages[0].whatsappSentConfirmed, true);
    assert.strictEqual(convPay.unreadCount, 0);

    // Testa também cortesia-only checkout (sem ReferenceError em order e com triggerEvent correto)
    const courtesyRes = {
      id: 91042,
      code: "RES-INS104-CORT",
      flatNumber: "113",
      guestName: "Luana Cortesia",
      guestPhone: "5521991042222",
      guests: [{ index: 1, name: "Luana Cortesia", phone: "5521991042222" }]
    };
    const cortOut = await dispatchMinibarCourtesyOnlyCheckoutWhatsApp(courtesyRes, {
      flatNumber: "113",
      consumedCourtesyItems: [{ productName: "Água Mineral", quantity: 2 }],
      force: true
    });
    assert.strictEqual(cortOut.sent, true);
    const convCort = db.whatsappConversations.find((c) => String(c.phone).endsWith("991042222"));
    assert.ok(convCort);
    assert.strictEqual(convCort.unreadCount, 0);
    assert.strictEqual(convCort.messages[0].fromMe, true);
    assert.strictEqual(convCort.messages[0].isBot, true);
    assert.strictEqual(convCort.messages[0].triggerEvent, "minibar_courtesy_only_checkout");
    assert.strictEqual(convCort.messages[0].reservationCode, "RES-INS104-CORT");
  });

  it("#INS-105: Pré-check-in persiste URL limpa em r.signatureUrl (nunca Base64), preserva optInMarketing na FNRH e protege assinatura do titular", async () => {
    const resp1 = await fetch(`${BASE_URL}/api/pms/pre-checkin`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        code: "RES-INS105",
        guestIndex: 1,
        fullName: "Carlos Assinatura R2",
        phone: "5521991050001",
        email: "carlos.ins105@example.com",
        document: "12345678909",
        birthDate: "1990-05-10",
        gender: "masculino",
        address: "Av Paulista, 1000",
        city: "São Paulo",
        state: "SP",
        cep: "01310100",
        optInMarketing: true,
        signatureBase64: TINY_PNG_DATA_URI
      })
    });
    assert.strictEqual(resp1.status, 200, `Esperado HTTP 200 no pré-check-in 1, recebeu ${resp1.status}`);
    const data1 = await resp1.json();
    assert.strictEqual(data1.success, true);

    const res105 = db.reservations.find((r) => r.code === "RES-INS105");
    assert.ok(res105.signatureUrl, "r.signatureUrl deve estar preenchido");
    assert.ok(
      !String(res105.signatureUrl).startsWith("data:image/"),
      `r.signatureUrl NÃO pode guardar PNG Base64 cru (recebeu: ${String(res105.signatureUrl).slice(0, 40)})`
    );
    assert.strictEqual(res105.optInMarketing, true);
    assert.strictEqual(res105.guests[0].optInMarketing, true);
    assert.strictEqual(res105.fnrhAuditTrail?.optInMarketing, true, "fnrhAuditTrail deve registrar optInMarketing: true");

    const titularSigUrl = res105.signatureUrl;
    if (res105.fnrhFilePath) createdTempFilesToDelete.push(res105.fnrhFilePath);
    if (titularSigUrl.includes("/uploads/guests/")) {
      const relSigPath = titularSigUrl.replace(/^\/api/, "").replace(/^\/+/, "");
      createdTempFilesToDelete.push(path.join(ROOT_DIR, "artifacts", "api-server", relSigPath));
    }

    // Acompanhante (guestIndex: 2) assina sem sobrescrever r.signatureUrl do titular
    const resp2 = await fetch(`${BASE_URL}/api/pms/pre-checkin`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        code: "RES-INS105",
        guestIndex: 2,
        fullName: "Maria Acompanhante",
        phone: "5521991050002",
        email: "maria.ins105@example.com",
        document: "98765432100",
        birthDate: "1992-08-15",
        gender: "feminino",
        address: "Av Paulista, 1000",
        city: "São Paulo",
        state: "SP",
        cep: "01310100",
        optInMarketing: false,
        signatureBase64: TINY_PNG_DATA_URI
      })
    });
    assert.strictEqual(resp2.status, 200);
    assert.strictEqual(res105.signatureUrl, titularSigUrl, "Assinatura do acompanhante não deve sobrescrever r.signatureUrl do titular");
    assert.strictEqual(res105.guests[1].optInMarketing, false);
    assert.strictEqual(res105.guests[1].fnrhAuditTrail?.optInMarketing, false);
    if (res105.guests[1].fnrhFilePath) createdTempFilesToDelete.push(res105.guests[1].fnrhFilePath);
    if (String(res105.guests[1].signatureUrl || "").includes("/uploads/guests/")) {
      const relSigPath2 = String(res105.guests[1].signatureUrl).replace(/^\/api/, "").replace(/^\/+/, "");
      createdTempFilesToDelete.push(path.join(ROOT_DIR, "artifacts", "api-server", relSigPath2));
    }
  });

  it("#INS-106: Z-API status ACK usa lookup O(1), ignora duplicatas e coalesce saveDatabase; /api/audit-logs exclui SERVER_MONITOR_* de errorsCount", async () => {
    clearZapiDeliveryWatchdogStateForTest();
    const localDb = { whatsappConversations: [] };
    appendMessageToConversation(localDb, {
      phone: "5521991060001",
      senderName: "CorpFlats",
      fromMe: true,
      text: "Mensagem teste status coalesced",
      status: "sent",
      triggerEvent: "test_ins106",
      messageId: "3EB0INS106ACK"
    });

    const saveReasons = [];
    const spySave = (reason) => saveReasons.push(reason);

    // 1º RECEIVED: muda sent -> delivered (updatedCount = 1), mas NÃO dispara saveDatabase síncrono!
    const r1 = recordZapiWebhookDeliveryOrStatus(
      { type: "MessageStatusCallback", status: "RECEIVED", ids: ["3EB0INS106ACK"], phone: "5521991060001" },
      localDb,
      spySave
    );
    assert.strictEqual(r1.updatedCount, 1);
    assert.strictEqual(localDb.whatsappConversations[0].messages[0].status, "delivered");
    assert.strictEqual(saveReasons.length, 0, "Não deve disparar saveDatabase síncrono no ACK");

    // 4 RECEIVED duplicados: no-op (updatedCount = 0)
    for (let i = 0; i < 4; i++) {
      const dup = recordZapiWebhookDeliveryOrStatus(
        { type: "MessageStatusCallback", status: "RECEIVED", ids: ["3EB0INS106ACK"], phone: "5521991060001" },
        localDb,
        spySave
      );
      assert.strictEqual(dup.updatedCount, 0, "ACK repetido não pode marcar como alterado");
    }

    // 1º READ: promove delivered -> read (updatedCount = 1)
    const rRead = recordZapiWebhookDeliveryOrStatus(
      { type: "MessageStatusCallback", status: "READ", ids: ["3EB0INS106ACK"], phone: "5521991060001" },
      localDb,
      spySave
    );
    assert.strictEqual(rRead.updatedCount, 1);
    assert.strictEqual(localDb.whatsappConversations[0].messages[0].status, "read");

    // READ duplicado: no-op
    const rReadDup = recordZapiWebhookDeliveryOrStatus(
      { type: "MessageStatusCallback", status: "READ", ids: ["3EB0INS106ACK"], phone: "5521991060001" },
      localDb,
      spySave
    );
    assert.strictEqual(rReadDup.updatedCount, 0);

    // Aguarda debounce em modo test (50ms): deve consolidar em EXATAMENTE 1 único saveDatabase
    await new Promise((r) => setTimeout(r, 120));
    assert.strictEqual(saveReasons.length, 1, `Esperado 1 único saveDatabase coalesced, recebeu ${saveReasons.length}`);
    assert.strictEqual(saveReasons[0], "zapi_message_status_batch");

    // Parte 2: GET /api/audit-logs exclui SERVER_MONITOR_* de stats.errorsCount
    db.auditLogs = [
      { id: 1, timestamp: new Date().toISOString(), level: "critical", category: "system", action: "SERVER_MONITOR_EVENT_LOOP_STARVATION", actor: { name: "Monitor" }, details: {} },
      { id: 2, timestamp: new Date().toISOString(), level: "critical", category: "system", action: "SERVER_MONITOR_EVENT_LOOP_STARVATION", actor: { name: "Monitor" }, details: {} },
      { id: 3, timestamp: new Date().toISOString(), level: "error", category: "payment", action: "PIX_REAL_FAILURE", actor: { name: "Sistema" }, details: {} },
      { id: 4, timestamp: new Date().toISOString(), level: "info", category: "reservation", action: "RESERVATION_CREATED", actor: { name: "Recepção" }, details: {} }
    ];

    const loginResp = await fetch(`${BASE_URL}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "admin", password: "admin123" })
    });
    assert.strictEqual(loginResp.status, 200);
    const rawCookie = loginResp.headers.get("set-cookie") || "";
    const devCookie = rawCookie.split(";")[0];
    assert.ok(devCookie, "Cookie de sessão dev deve ser emitido no login");

    const auditResp = await fetch(`${BASE_URL}/api/audit-logs`, {
      headers: { Cookie: devCookie }
    });
    assert.strictEqual(auditResp.status, 200);
    const auditJson = await auditResp.json();
    assert.strictEqual(auditJson.success, true);
    assert.strictEqual(auditJson.stats.errorsCount, 1, "SERVER_MONITOR_* não deve inflar stats.errorsCount");
    assert.strictEqual(auditJson.stats.monitorAlertsCount, 2, "Alertas SERVER_MONITOR_* devem ser reportados separadamente");
    assert.strictEqual(auditJson.stats.total, 2, "stats.total exclui telemetria SERVER_MONITOR_* da contagem de auditoria");
  });

  it("#INS-107: shouldEvaluatePausedVehicleCapture bloqueia áudios/fotos/vídeos sem contexto de veículo e mantém fluxos legítimos", () => {
    const nowIso = new Date().toISOString();

    // 1) Áudio solto de reclamação sem menção a veículo -> BLOQUEADO (0 tokens Gemini)
    const unpromptedAudio = shouldEvaluatePausedVehicleCapture({
      text: "[audio]",
      incomingInfo: { type: "audio", mediaUrl: "https://example.com/audio.ogg" },
      history: [{ fromMe: false, text: "O chuveiro está pingando", timestamp: nowIso }]
    });
    assert.strictEqual(unpromptedAudio.shouldCall, false);
    assert.strictEqual(unpromptedAudio.reason, "media_without_vehicle_context");

    // 2) Foto solta de RG/CNH sem prompt de veículo -> BLOQUEADO
    const unpromptedImage = shouldEvaluatePausedVehicleCapture({
      text: "[image]",
      incomingInfo: { type: "image", mediaUrl: "https://example.com/id.jpg" },
      history: [{ fromMe: true, text: "Seja bem-vindo ao Flat 212!", timestamp: nowIso }]
    });
    assert.strictEqual(unpromptedImage.shouldCall, false);
    assert.strictEqual(unpromptedImage.reason, "media_without_vehicle_context");

    // 3) Foto solta após mensagem contendo cor sem ser veículo ("toalha branca") -> BLOQUEADO (evita falso positivo de cor)
    const colorTrapImage = shouldEvaluatePausedVehicleCapture({
      text: "[image]",
      incomingInfo: { type: "image", mediaUrl: "https://example.com/towel.jpg" },
      history: [{ fromMe: false, text: "A toalha branca veio com uma manchinha", timestamp: nowIso }]
    });
    assert.strictEqual(colorTrapImage.shouldCall, false);
    assert.strictEqual(colorTrapImage.reason, "media_without_vehicle_context");

    // 4) Vídeo sem contexto de veículo -> BLOQUEADO
    const unpromptedVideo = shouldEvaluatePausedVehicleCapture({
      text: "[video]",
      incomingInfo: { type: "video", mediaUrl: "https://example.com/leak.mp4" },
      history: []
    });
    assert.strictEqual(unpromptedVideo.shouldCall, false);
    assert.strictEqual(unpromptedVideo.reason, "media_without_vehicle_context");

    // 5) Foto com legenda de veículo/placa -> PERMITIDO
    const captionedPlateImg = shouldEvaluatePausedVehicleCapture({
      text: "Segue a foto da placa ABC1D23",
      incomingInfo: { type: "image", mediaUrl: "https://example.com/plate.jpg", caption: "Segue a foto da placa ABC1D23" },
      history: []
    });
    assert.strictEqual(captionedPlateImg.shouldCall, true);

    // 6) Foto sem legenda logo após o hóspede avisar "Vou de carro" -> PERMITIDO
    const followUpCarImg = shouldEvaluatePausedVehicleCapture({
      text: "[image]",
      incomingInfo: { type: "image", mediaUrl: "https://example.com/car.jpg" },
      history: [{ fromMe: false, text: "Vou de carro sim, já mando a foto", timestamp: nowIso }]
    });
    assert.strictEqual(followUpCarImg.shouldCall, true);

    // 7) Foto sem legenda logo após operador pedir a placa -> PERMITIDO
    const operatorAskedImg = shouldEvaluatePausedVehicleCapture({
      text: "[image]",
      incomingInfo: { type: "image", mediaUrl: "https://example.com/plate2.jpg" },
      history: [{ fromMe: true, text: "Vai vir de carro? Me manda foto ou placa.", timestamp: nowIso }]
    });
    assert.strictEqual(operatorAskedImg.shouldCall, true);

    // 8) PDF CRLV -> PERMITIDO; PDF comprovante -> BLOQUEADO
    const crlvDoc = shouldEvaluatePausedVehicleCapture({
      text: "[document]",
      incomingInfo: { type: "document", mediaUrl: "https://example.com/crlv.pdf", fileName: "CRLV_ABC1D23.pdf" },
      history: []
    });
    assert.strictEqual(crlvDoc.shouldCall, true);

    const bankDoc = shouldEvaluatePausedVehicleCapture({
      text: "[document]",
      incomingInfo: { type: "document", mediaUrl: "https://example.com/pix.pdf", fileName: "comprovante_banco.pdf" },
      history: []
    });
    assert.strictEqual(bankDoc.shouldCall, false);
  });
});
