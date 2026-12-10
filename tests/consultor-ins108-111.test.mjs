/**
 * Teste Pontual de Regressão — Cards #INS-108, #INS-109, #INS-110 e #INS-111
 *
 * Isolamento estrito:
 * - DATA_FILE em os.tmpdir()
 * - DATABASE_URL / SMTP / Zoho / Gemini removidos (zero envio externo real)
 * - Verifica integridade SHA-256 de data/database.json ao final
 */

import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";

const TEST_PORT = 59881;
process.env.NODE_ENV = "test";
process.env.PORT = String(TEST_PORT);
delete process.env.DATABASE_URL;
delete process.env.GEMINI_API_KEY;
delete process.env.GOOGLE_API_KEY;
delete process.env.CLOUDFLARE_R2_ACCOUNT_ID;
delete process.env.R2_ACCOUNT_ID;
delete process.env.SMTP_HOST;
delete process.env.SMTP_USER;
delete process.env.SMTP_PASS;
delete process.env.ZOHO_CLIENT_ID;
delete process.env.ZOHO_REFRESH_TOKEN;

const ROOT_DIR = process.cwd();
const REAL_DB_PATH = path.join(ROOT_DIR, "data", "database.json");
const initialRealDbHash = fs.existsSync(REAL_DB_PATH)
  ? crypto.createHash("sha256").update(fs.readFileSync(REAL_DB_PATH)).digest("hex")
  : null;

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ins108-111-test-"));
const tmpDbPath = path.join(tmpDir, "test-db.json");
process.env.DATA_FILE = tmpDbPath;

// Datas em Brasília (America/Sao_Paulo) alinhadas ao servidor
function getBrDateOffset(daysOffset = 0) {
  const dt = new Date(Date.now() + daysOffset * 86400000);
  return dt.toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
}
const yesterdayStr = getBrDateOffset(-1);
const todayStr = getBrDateOffset(0);
const tomorrowStr = getBrDateOffset(1);
const futureCheckinStr = getBrDateOffset(5);
const futureCheckoutStr = getBrDateOffset(7);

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
    { id: 1, number: "113", name: "Flat 113", isActive: true, isOccupied: false },
    { id: 2, number: "212", name: "Flat 212", isActive: true, isOccupied: true },
    { id: 3, number: "313", name: "Flat 313", isActive: true, isOccupied: false },
    { id: 4, number: "408", name: "Flat 408", isActive: true, isOccupied: false },
    { id: 5, number: "509", name: "Flat 509", isActive: true, isOccupied: true },
    { id: 6, number: "605", name: "Flat 605", isActive: true, isOccupied: false }
  ],
  guests: [],
  reservations: [
    // #INS-108 (A): Reserva com status legado "checkin" hoje
    {
      id: 91081,
      code: "RES-INS108-LEGACY",
      flatId: 1,
      flatNumber: "113",
      guestName: "Arthur Legado Checkin",
      guestPhone: "5521991080001",
      guestEmail: "arthur108@example.com",
      checkinDate: todayStr,
      checkoutDate: tomorrowStr,
      status: "checkin",
      guestSelfCheckin: true,
      paymentStatus: "pago_total",
      totalAmount: 400,
      channel: "site",
      guests: [
        { index: 1, name: "Arthur Legado Checkin", hasCompletedCheckin: true, entryAuthorized: false }
      ],
      createdAt: new Date().toISOString()
    },
    // #INS-108 (B): Reserva já in_house (self-checkin repetido não pode rebaixar nem duplicar)
    {
      id: 91082,
      code: "RES-INS108-INHOUSE",
      flatId: 2,
      flatNumber: "212",
      guestName: "Beatriz InHouse",
      guestPhone: "5521991080002",
      guestEmail: "beatriz108@example.com",
      checkinDate: todayStr,
      checkoutDate: tomorrowStr,
      status: "in_house",
      actualCheckinAt: new Date().toISOString(),
      paymentStatus: "pago_total",
      totalAmount: 400,
      channel: "site",
      notes: "Nota inicial",
      guests: [
        { index: 1, name: "Beatriz InHouse", hasCompletedCheckin: true, entryAuthorized: true }
      ],
      createdAt: new Date().toISOString()
    },
    // #INS-108 (C): Reserva confirmada pronta para self-checkin
    {
      id: 91083,
      code: "RES-INS108-READY",
      flatId: 3,
      flatNumber: "313",
      guestName: "Caio SelfCheckin",
      guestPhone: "5521991080003",
      guestEmail: "caio108@example.com",
      checkinDate: todayStr,
      checkoutDate: tomorrowStr,
      earlyCheckinAuthorized: true,
      status: "confirmada",
      paymentStatus: "pago_total",
      totalAmount: 400,
      channel: "site",
      guests: [
        { index: 1, name: "Caio SelfCheckin", hasCompletedCheckin: true, entryAuthorized: false }
      ],
      createdAt: new Date().toISOString()
    },
    // #INS-109 (A): Reserva same-day para autosave de veículo + garagem
    {
      id: 91091,
      code: "RES-INS109-TODAY",
      flatId: 4,
      flatNumber: "408",
      guestName: "Diego Veiculo Hoje",
      guestPhone: "5521991090001",
      guestEmail: "diego109@example.com",
      checkinDate: todayStr,
      checkoutDate: tomorrowStr,
      status: "confirmada",
      paymentStatus: "pago_total",
      totalAmount: 400,
      channel: "booking",
      createdAt: new Date().toISOString()
    },
    // #INS-109 (B): Reserva futura (garagem deve ser adiada, não disparada antes do dia)
    {
      id: 91092,
      code: "RES-INS109-FUTURE",
      flatId: 4,
      flatNumber: "408",
      guestName: "Elena Veiculo Futuro",
      guestPhone: "5521991090002",
      guestEmail: "elena109@example.com",
      checkinDate: futureCheckinStr,
      checkoutDate: futureCheckoutStr,
      status: "confirmada",
      paymentStatus: "pago_total",
      totalAmount: 500,
      channel: "site",
      createdAt: new Date().toISOString()
    },
    // #INS-110: Reserva saindo hoje no Flat 509 (Flat 605 ficará vazio sem reserva!)
    {
      id: 91101,
      code: "RES-INS110-OUT",
      flatId: 5,
      flatNumber: "509",
      guestName: "Joao Paulo Silva",
      guestPhone: "5521991100001",
      guestEmail: "joao110@example.com",
      checkinDate: yesterdayStr,
      checkoutDate: todayStr,
      status: "in_house",
      paymentStatus: "pago_total",
      totalAmount: 400,
      channel: "site",
      createdAt: new Date().toISOString()
    },
    // #INS-111: Reserva confirmada com pré-check-in pendente para triagem noturna
    {
      id: 91111,
      code: "RES-INS111-PEND",
      flatId: 6,
      flatNumber: "605",
      guestName: "Mariana Costa",
      guestPhone: "5522991110002",
      guestEmail: "mariana111@example.com",
      checkinDate: tomorrowStr,
      checkoutDate: futureCheckinStr,
      status: "confirmada",
      paymentStatus: "pago_total",
      preCheckinCompleted: false,
      fnhrCompleted: false,
      totalAmount: 400,
      channel: "airbnb",
      createdAt: new Date().toISOString()
    }
  ],
  cleaningRequests: [
    // Flat 313 já limpo hoje para permitir self-checkin no #INS-108 (C)
    {
      id: 1,
      flatId: 3,
      flatNumber: "313",
      requestDate: todayStr,
      status: "clean",
      isVacant: true,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    }
  ],
  minibarRestockTasks: [
    // Conferência de frigobar concluída hoje no Flat 313
    {
      id: 1,
      flatId: 3,
      flatNumber: "313",
      date: todayStr,
      status: "completed",
      completedAt: new Date().toISOString()
    }
  ],
  breakfastOrders: [],
  communicationLogs: [],
  notifications: [],
  whatsappConversations: [],
  whatsappHistory: [],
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
  isReservationInHouseStatus,
  normalizeValidVehiclePlate
} = serverMod;

const {
  sanitizeWhatsAppSenderName,
  appendMessageToConversation
} = await import("../artifacts/api-server/zapi-service.mjs");

const {
  tryOfflineDeterministicAutoTriage,
  getWhatsAppAiConfig
} = await import("../artifacts/api-server/whatsapp-ai-service.mjs");

const BASE_URL = `http://127.0.0.1:${TEST_PORT}`;

describe("Regressão Pontual #INS-108, #INS-109, #INS-110 e #INS-111", () => {
  after(() => {
    if (httpServer && typeof httpServer.close === "function") {
      httpServer.close();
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

  // ── #INS-108 ──────────────────────────────────────────────────────────────
  it("#INS-108: /api/reception/today reconhece status legado 'checkin' em inHouse (normalizado para 'in_house')", async () => {
    assert.strictEqual(isReservationInHouseStatus("checkin"), true);
    assert.strictEqual(isReservationInHouseStatus("in_house"), true);
    assert.strictEqual(isReservationInHouseStatus("confirmada"), false);

    const res = await fetch(`${BASE_URL}/api/reception/today`);
    assert.strictEqual(res.status, 200);
    const data = await res.json();

    const inArrivals = (data.arrivals || []).find(r => r.code === "RES-INS108-LEGACY");
    const inHouse = (data.inHouse || []).find(r => r.code === "RES-INS108-LEGACY");

    assert.strictEqual(inArrivals, undefined, "Reserva com status 'checkin' NÃO pode ficar em arrivals");
    assert.ok(inHouse, "Reserva com status 'checkin' DEVE aparecer em inHouse");
    assert.strictEqual(inHouse.status, "in_house");
    assert.strictEqual(inHouse.cleaningLabel, "✨ Ocupado");
    assert.strictEqual(inHouse.guests[0].entryAuthorized, true);
  });

  it("#INS-108: self-checkin é idempotente em reserva já in_house e grava 'in_house' em entrada nova", async () => {
    const notifBefore = (db.notifications || []).length;
    const resRepeat = await fetch(`${BASE_URL}/api/pms/guest-portal/RES-INS108-INHOUSE/self-checkin`, {
      method: "POST"
    });
    assert.strictEqual(resRepeat.status, 200);
    const bodyRepeat = await resRepeat.json();
    assert.strictEqual(bodyRepeat.success, true);
    assert.strictEqual(bodyRepeat.alreadyCheckedIn, true);
    assert.strictEqual(bodyRepeat.status, "in_house");

    const rInHouse = db.reservations.find(r => r.code === "RES-INS108-INHOUSE");
    assert.strictEqual(rInHouse.status, "in_house", "Self-checkin repetido jamais pode rebaixar in_house para checkin");
    assert.strictEqual(rInHouse.notes, "Nota inicial", "Não deve duplicar notas em chamada idempotente");
    assert.strictEqual((db.notifications || []).length, notifBefore, "Não deve duplicar notificação");

    const resFresh = await fetch(`${BASE_URL}/api/pms/guest-portal/RES-INS108-READY/self-checkin`, {
      method: "POST"
    });
    assert.strictEqual(resFresh.status, 200);
    const bodyFresh = await resFresh.json();
    assert.strictEqual(bodyFresh.success, true);
    assert.strictEqual(bodyFresh.status, "in_house");

    const rReady = db.reservations.find(r => r.code === "RES-INS108-READY");
    assert.strictEqual(rReady.status, "in_house");
    assert.ok(rReady.actualCheckinAt);
    assert.strictEqual(rReady.guests[0].entryAuthorized, true);

    const sfRes = await fetch(`${BASE_URL}/api/smart-flat/212/confirm-entrance`, { method: "POST" });
    assert.strictEqual(sfRes.status, 200);
    assert.strictEqual(rInHouse.status, "in_house", "Smart-flat confirm-entrance jamais pode rebaixar in_house para checkin");
  });

  // ── #INS-109 ──────────────────────────────────────────────────────────────
  it("#INS-109: autosave bloqueia placa parcial, dispara garagem same-day com placa válida (deduplicada) e limpa ao apagar/trocar transporte", async () => {
    assert.strictEqual(normalizeValidVehiclePlate("ABC"), "");
    assert.strictEqual(normalizeValidVehiclePlate("ABC-1234"), "ABC1234");
    assert.strictEqual(normalizeValidVehiclePlate("abc1d23"), "ABC1D23");

    // 1) Placa parcial (3 chars) NÃO deve contaminar r.vehicle nem r.vehiclePlate
    const rPartial = await fetch(`${BASE_URL}/api/pms/pre-checkin/RES-INS109-TODAY/autosave`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ guestIndex: 1, vehiclePlate: "ABC", vehicleModel: "Corolla" })
    });
    assert.strictEqual(rPartial.status, 200);
    const dPartial = await rPartial.json();
    assert.strictEqual(dPartial.vehiclePromoted, false);
    assert.strictEqual(dPartial.garageNotified, false);
    const resToday = db.reservations.find(r => r.code === "RES-INS109-TODAY");
    assert.ok(!resToday.vehicle?.plate, "Placa parcial não deve ser promovida para r.vehicle");
    assert.ok(!resToday.vehiclePlate, "Placa parcial não deve ser promovida para r.vehiclePlate");

    // 2) Placa completa Mercosul + modelo em check-in hoje -> promove E dispara autorização de garagem
    const rValid = await fetch(`${BASE_URL}/api/pms/pre-checkin/RES-INS109-TODAY/autosave`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        guestIndex: 1,
        transportMethod: "Carro próprio",
        vehiclePlate: "ABC1D23",
        vehicleBrand: "Toyota",
        vehicleModel: "Corolla",
        vehicleColor: "Prata"
      })
    });
    assert.strictEqual(rValid.status, 200);
    const dValid = await rValid.json();
    assert.strictEqual(dValid.vehiclePromoted, true);
    assert.strictEqual(dValid.garageNotified, true);
    assert.strictEqual(resToday.vehiclePlate, "ABC1D23");
    assert.strictEqual(resToday.vehicle?.plate, "ABC1D23");
    assert.ok(resToday.vehicle?.garageNotifiedAt, "Deve registrar garageNotifiedAt para deduplicação");

    // 3) Reenvio idêntico no autosave (ou submit final) NÃO duplica disparo de garagem
    const rDup = await fetch(`${BASE_URL}/api/pms/pre-checkin/RES-INS109-TODAY/autosave`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        guestIndex: 1,
        transportMethod: "Carro próprio",
        vehiclePlate: "ABC1D23",
        vehicleBrand: "Toyota",
        vehicleModel: "Corolla",
        vehicleColor: "Prata"
      })
    });
    const dDup = await rDup.json();
    assert.strictEqual(dDup.garageNotified, false, "Assinatura idêntica não deve duplicar e-mail de garagem");

    // 4) Reserva futura promove placa, mas adia e-mail de garagem (deferred)
    const rFuture = await fetch(`${BASE_URL}/api/pms/pre-checkin/RES-INS109-FUTURE/autosave`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        guestIndex: 1,
        transportMethod: "Carro próprio",
        vehiclePlate: "XYZ9876",
        vehicleModel: "Civic"
      })
    });
    const dFuture = await rFuture.json();
    assert.strictEqual(dFuture.vehiclePromoted, true);
    assert.strictEqual(dFuture.garageNotified, false);
    assert.strictEqual(dFuture.garageNotifyDeferred, true);

    // 5) Trocar transporte para "Avião" limpa veículo da reserva e do slot
    const rSwitch = await fetch(`${BASE_URL}/api/pms/pre-checkin/RES-INS109-TODAY/autosave`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ guestIndex: 1, transportMethod: "Avião" })
    });
    assert.strictEqual(rSwitch.status, 200);
    assert.strictEqual(resToday.vehicle, null);
    assert.strictEqual(resToday.vehiclePlate, "");
    assert.strictEqual(resToday.guests[0].vehicle, null);
  });

  // ── #INS-110 ──────────────────────────────────────────────────────────────
  it("#INS-110: /api/public/checkout bloqueia flat vago sem criar card fantasma e /context valida com nome mascarado", async () => {
    const cards605Before = (db.cleaningRequests || []).filter(c => String(c.flatNumber) === "605" && c.requestDate === todayStr).length;
    const checkoutNotifsBefore = (db.notifications || []).filter(n => n.category === "checkout").length;

    // 1) Flat 605 não possui reserva ativa hoje (só amanhã) -> lookup e checkout retornam 404 sem side-effects
    const ctxVacant = await fetch(`${BASE_URL}/api/public/checkout/context?flatNumber=605`);
    assert.strictEqual(ctxVacant.status, 404);

    const outVacant = await fetch(`${BASE_URL}/api/public/checkout`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ flatNumber: "605" })
    });
    assert.strictEqual(outVacant.status, 404);
    const outVacantBody = await outVacant.json();
    assert.strictEqual(outVacantBody.code, "NO_ACTIVE_STAY_FOR_FLAT");
    assert.strictEqual(
      (db.cleaningRequests || []).filter(c => String(c.flatNumber) === "605" && c.requestDate === todayStr).length,
      cards605Before,
      "Flat vago jamais pode criar card dirty fantasma"
    );
    assert.strictEqual(
      (db.notifications || []).filter(n => n.category === "checkout").length,
      checkoutNotifsBefore,
      "Flat vago jamais pode disparar notificação de check-out"
    );

    // 2) Flat 509 tem saída hoje -> lookup retorna nome mascarado sem PII
    const ctxActive = await fetch(`${BASE_URL}/api/public/checkout/context?flatNumber=509`);
    assert.strictEqual(ctxActive.status, 200);
    const ctxActiveBody = await ctxActive.json();
    assert.strictEqual(ctxActiveBody.reservation.flatNumber, "509");
    assert.strictEqual(ctxActiveBody.reservation.maskedGuestName, "Joao S.");
    assert.strictEqual(ctxActiveBody.reservation.isAlreadyCheckedOut, false);
    assert.strictEqual(ctxActiveBody.reservation.guestEmail, undefined, "Não deve vazar e-mail/PII no lookup público por flat");

    // 3) Check-out válido do Flat 509 -> HTTP 200 + card criado com nome real do hóspede
    const outOk = await fetch(`${BASE_URL}/api/public/checkout`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ flatNumber: "509" })
    });
    assert.strictEqual(outOk.status, 200);
    const outOkBody = await outOk.json();
    assert.strictEqual(outOkBody.success, true);
    assert.strictEqual(outOkBody.guestName, "Joao Paulo Silva");

    // Marca card do 509 como limpo para garantir que repetição NÃO o ressuscite como dirty
    const card509 = db.cleaningRequests.find(c => String(c.flatNumber) === "509" && c.requestDate === todayStr);
    assert.ok(card509);
    card509.status = "clean";

    // 4) Repetição pela recepção ({ flatNumber: "509" }) -> HTTP 409 ALREADY_CHECKED_OUT e card permanece clean
    const outDupReception = await fetch(`${BASE_URL}/api/public/checkout`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ flatNumber: "509" })
    });
    assert.strictEqual(outDupReception.status, 409);
    const outDupBody = await outDupReception.json();
    assert.strictEqual(outDupBody.code, "ALREADY_CHECKED_OUT");
    assert.strictEqual(card509.status, "clean", "Repetição não pode voltar card limpo para dirty");

    // 5) Repetição pelo link do hóspede ({ code: "RES-INS110-OUT" }) -> idempotente HTTP 200 sem ressuscitar card
    const outDupGuest = await fetch(`${BASE_URL}/api/public/checkout`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: "RES-INS110-OUT" })
    });
    assert.strictEqual(outDupGuest.status, 200);
    const outDupGuestBody = await outDupGuest.json();
    assert.strictEqual(outDupGuestBody.alreadyCheckedOut, true);
    assert.strictEqual(card509.status, "clean");
  });

  // ── #INS-111 ──────────────────────────────────────────────────────────────
  it("#INS-111: sanitiza senderName simbólico e executa triagem noturna determinística (0 tokens, cooldown 24h)", async () => {
    // 1) Sanitização de senderName
    assert.strictEqual(sanitizeWhatsAppSenderName('"'), "");
    assert.strictEqual(sanitizeWhatsAppSenderName("..."), "");
    assert.strictEqual(sanitizeWhatsAppSenderName("✨🔥"), "");
    assert.strictEqual(sanitizeWhatsAppSenderName("   "), "");
    assert.strictEqual(sanitizeWhatsAppSenderName("Daniel Dantas"), "Daniel Dantas");

    // Conversa nova com senderName='"' não pode salvar '"' como nome
    const convQuote = appendMessageToConversation(db, {
      phone: "5522991119999",
      senderName: '"',
      fromMe: false,
      text: "Boa noite, quero saber o valor da diária"
    });
    assert.notStrictEqual(convQuote.name, '"');
    assert.ok(convQuote.name.includes("22") || convQuote.name.includes("99111"), "Deve usar telefone formatado quando pushName é só pontuação");

    // Conversa corrompida existente com nome '"' deve ser saneada ao receber mensagem de hóspede com reserva
    db.whatsappConversations.push({
      id: "5522991110002",
      phone: "5522991110002",
      name: '"',
      messages: [],
      updatedAt: new Date().toISOString()
    });
    const convRepaired = appendMessageToConversation(db, {
      phone: "5522991110002",
      senderName: '"',
      fromMe: false,
      text: "Oi, fiz reserva no Airbnb"
    });
    assert.strictEqual(convRepaired.name, "Mariana Costa", "Deve priorizar nome da reserva e reparar nome corrompido '\"'");

    // 2) Triagem noturna determinística (0 tokens IA)
    const sentMessages = [];
    const mockSend = async (_cfg, payload) => {
      sentMessages.push(payload);
      return { success: true, messageId: `mock_${sentMessages.length}` };
    };
    const testDb = {
      ...db,
      zapiConfig: {
        enabled: true,
        testModeOnly: false,
        channels: {
          guest_schedule: { enabled: true, testMode: false }
        }
      }
    };
    const aiConfig = getWhatsAppAiConfig(testDb);

    // 2a) Horário comercial (14:00 BRT = 17:00 UTC) -> não dispara
    const daytimeRes = await tryOfflineDeterministicAutoTriage({
      db: testDb,
      conv: convQuote,
      cleanTarget: "5522991119999",
      incomingInfo: { text: "Oi, qual o valor?", fromMe: false, isGroup: false, senderName: "Daniel Dantas" },
      aiConfig,
      sendZapiMessage: mockSend,
      appendMessageFn: appendMessageToConversation,
      nowOverride: "2026-12-10T17:00:00.000Z" // 14:00 BRT
    });
    assert.strictEqual(daytimeRes.handled, false);
    assert.strictEqual(daytimeRes.reason, "within_business_hours");
    assert.strictEqual(sentMessages.length, 0);

    // 2b) Horário noturno (22:30 BRT = 01:30 UTC) para lead sem reserva -> dispara com site + orientação OTA
    const nightLeadRes = await tryOfflineDeterministicAutoTriage({
      db: testDb,
      conv: convQuote,
      cleanTarget: "5522991119999",
      incomingInfo: { text: "Boa noite, tem vaga hoje?", fromMe: false, isGroup: false, senderName: "Daniel Dantas" },
      aiConfig,
      sendZapiMessage: mockSend,
      appendMessageFn: appendMessageToConversation,
      nowOverride: "2026-12-11T01:30:00.000Z" // 22:30 BRT
    });
    assert.strictEqual(nightLeadRes.handled, true);
    assert.strictEqual(nightLeadRes.triageType, "night_lead_or_ota_triage");
    assert.ok(nightLeadRes.message.includes("https://corpflats.com.br"));
    assert.ok(nightLeadRes.message.includes("Booking.com / Airbnb"));
    assert.strictEqual(sentMessages.length, 1);

    // 2c) Segunda mensagem 10 min depois -> bloqueada pelo cooldown de 24h
    const cooldownRes = await tryOfflineDeterministicAutoTriage({
      db: testDb,
      conv: convQuote,
      cleanTarget: "5522991119999",
      incomingInfo: { text: "Alguém aí?", fromMe: false, isGroup: false, senderName: "Daniel Dantas" },
      aiConfig,
      sendZapiMessage: mockSend,
      appendMessageFn: appendMessageToConversation,
      nowOverride: "2026-12-11T01:40:00.000Z" // 22:40 BRT
    });
    assert.strictEqual(cooldownRes.handled, false);
    assert.strictEqual(cooldownRes.reason, "cooldown_active");
    assert.strictEqual(sentMessages.length, 1);

    // 2d) Horário noturno para hóspede confirmado com pré-check-in pendente -> envia link /pre-checkin/:code
    const nightGuestRes = await tryOfflineDeterministicAutoTriage({
      db: testDb,
      conv: convRepaired,
      cleanTarget: "5522991110002",
      incomingInfo: { text: "Oi, segue meus dados", fromMe: false, isGroup: false, senderName: "Mariana" },
      aiConfig,
      sendZapiMessage: mockSend,
      appendMessageFn: appendMessageToConversation,
      nowOverride: "2026-12-11T01:30:00.000Z" // 22:30 BRT
    });
    assert.strictEqual(nightGuestRes.handled, true);
    assert.strictEqual(nightGuestRes.triageType, "pending_precheckin");
    assert.ok(nightGuestRes.message.includes("https://corpflats.com.br/pre-checkin/RES-INS111-PEND"));
    assert.strictEqual(sentMessages.length, 2);
  });
});
