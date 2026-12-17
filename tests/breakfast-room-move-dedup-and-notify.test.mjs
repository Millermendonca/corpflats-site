/**
 * Teste Pontual de Regressão: Troca de Flat (211 -> 907) + Café da Manhã
 * - Garante que a troca de flat apenas MOVE o pedido de café (zero duplicação).
 * - Garante que reconcileFromAuditLogs (boot/deploy) NÃO ressuscita cópia fantasma no flat 211.
 * - Garante que reconcileAndDeduplicateBreakfastOrders e GET /api/breakfast/orders limpam duplicatas pré-existentes.
 * - Garante que POST /api/breakfast/orders/:id/whatsapp BLOQUEIA disparo para flat antigo/inativo (211)
 *   e só permite envio para o flat com reserva ativa (907).
 * - Garante que PUT /api/pms/reservations/:id e POST /api/breakfast/orders respeitam o flat ativo.
 *
 * Execução isolada:
 *   node tests/breakfast-room-move-dedup-and-notify.test.mjs
 */

import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";

const REAL_DB_PATH = path.join(process.cwd(), "data", "database.json");
const realDbExistsBefore = fs.existsSync(REAL_DB_PATH);
const initialRealDbHash = realDbExistsBefore
  ? crypto.createHash("sha256").update(fs.readFileSync(REAL_DB_PATH)).digest("hex")
  : null;

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "bf-room-move-211-907-"));
const tmpDbPath = path.join(tmpDir, "isolated-db.json");

process.env.NODE_ENV = "test";
process.env.PORT = "0";
process.env.DATABASE_URL = "";
process.env.DATA_FILE = tmpDbPath;
process.env.ZAPI_INSTANCE_ID = "";
process.env.ZAPI_TOKEN = "";
process.env.ZAPI_CLIENT_TOKEN = "";
process.env.ZOHO_CLIENT_ID = "";
process.env.ZOHO_CLIENT_SECRET = "";
process.env.SMTP_HOST = "";
process.env.RESEND_API_KEY = "";
process.env.SERVER_BASE_URL = "http://127.0.0.1";

// Fixa horário de Brasília em 2026-12-15 16:00:00-03:00 (dia da troca 211 -> 907; café de amanhã é 2026-12-16)
const SIMULATED_NOW_MS = new Date("2026-12-15T16:00:00-03:00").getTime();
const prevOffset = globalThis.__simulatedTimeOffsetMs;
globalThis.__simulatedTimeOffsetMs = SIMULATED_NOW_MS - Date.now();

const originalFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = typeof input === "string" ? input : (input?.url || String(input));
  if (/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/i.test(url)) {
    return originalFetch(input, init);
  }
  return new Response(JSON.stringify({ mocked: true }), {
    status: 200,
    headers: { "Content-Type": "application/json" }
  });
};

fs.writeFileSync(
  tmpDbPath,
  JSON.stringify(
    {
      flats: [],
      reservations: [],
      cleaningRequests: [],
      breakfastOrders: [],
      guests: [],
      whatsappQueue: [],
      whatsappHistory: [],
      users: [{ id: 1, username: "admin", role: "admin", name: "Admin" }],
      zapiConfig: { enabled: false },
      settings: { hotelName: "CorpFlats Soho", checkinProvider: "proprio" }
    },
    null,
    2
  ),
  "utf8"
);

const { executeRoomMove } = await import("../artifacts/api-server/room-move-service.mjs");
const { scheduleUpcomingReservationTriggers } = await import("../artifacts/api-server/zapi-service.mjs");
const serverModule = await import("../artifacts/api-server/demo-server.mjs");
const {
  httpServer,
  db,
  reconcileFromAuditLogs,
  reconcileAndDeduplicateBreakfastOrders,
  validateBreakfastOrderWhatsappEligibility
} = serverModule;

let baseUrl = "";

function makeBaseFlats() {
  return [
    { id: 2, number: "211", colName: "211 Casal", floor: 2, status: "ocupado", active: true, isOccupied: true },
    { id: 18, number: "907", colName: "907 Casal", floor: 9, status: "clean", active: true, isOccupied: false }
  ];
}

function makeGuestRes211(overrides = {}) {
  return {
    id: 1211,
    code: "RES-211-1211",
    reservationCode: "RES-211-1211",
    flatId: 2,
    flatNumber: "211",
    guestId: 8001,
    guestName: "Mariana Silva",
    guestDocument: "12345678909",
    guestPhone: "5522999887766",
    guestEmail: "mariana@example.com",
    guestCount: 1,
    adults: 1,
    checkinDate: "2026-12-14",
    checkoutDate: "2026-12-18",
    status: "in_house",
    channel: "direta",
    includeBreakfast: true,
    hasBreakfast: true,
    ratePlan: "with_breakfast",
    dailyRate: 250,
    totalAmount: 1000,
    paidAmount: 1000,
    paymentStatus: "pago_total",
    guests: [{ index: 1, name: "Mariana Silva", phone: "5522999887766" }],
    ...overrides
  };
}

function resetDb({ reservations = [], breakfastOrders = [], whatsappQueue = [], whatsappHistory = [] } = {}) {
  db.flats = makeBaseFlats();
  db.reservations = reservations;
  db.breakfastOrders = breakfastOrders;
  db.cleaningRequests = [];
  db.deletedBreakfastOrderIds = [];
  db.deletedBreakfastOrderSignatures = [];
  db.whatsappQueue = whatsappQueue;
  db.whatsappHistory = whatsappHistory;
  db.emailQueue = [];
}

describe("Regressão Café da Manhã + Troca de Flat (211 -> 907)", () => {
  before(async () => {
    await new Promise((resolve) => {
      if (httpServer.listening) return resolve();
      httpServer.listen(0, "127.0.0.1", resolve);
    });
    const addr = httpServer.address();
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    globalThis.__simulatedTimeOffsetMs = prevOffset;
    globalThis.fetch = originalFetch;
    await new Promise((resolve) => httpServer.close(() => resolve()));
    fs.rmSync(tmpDir, { recursive: true, force: true });
    if (realDbExistsBefore) {
      const finalHash = crypto.createHash("sha256").update(fs.readFileSync(REAL_DB_PATH)).digest("hex");
      assert.strictEqual(finalHash, initialRealDbHash, "Real data/database.json hash must remain unchanged");
    }
  });

  it("1. Troca 211 -> 907 (split) move café de amanhã para 907 sem duplicar e preserva café entregue de ontem no 211", async () => {
    resetDb({
      reservations: [makeGuestRes211()],
      breakfastOrders: [
        {
          id: 500,
          date: "2026-12-15",
          deliveryTime: "07:30",
          roomNumber: "211",
          flatNumber: "211",
          flatId: 2,
          clientName: "Mariana Silva",
          phone: "5522999887766",
          guestCount: 1,
          status: "delivered",
          reservationId: 1211,
          reservationCode: "RES-211-1211",
          items: [{ name: "Café", quantity: 1 }],
          createdAt: "2026-12-14T19:00:00.000Z"
        },
        {
          id: 501,
          date: "2026-12-16",
          deliveryTime: "08:00",
          roomNumber: "211",
          flatNumber: "211",
          flatId: 2,
          clientName: "Mariana Silva",
          phone: "5522999887766",
          guestCount: 1,
          status: "pending",
          reservationId: 1211,
          reservationCode: "RES-211-1211",
          items: [{ name: "Café", quantity: 1 }, { name: "Pão de queijo", quantity: 2 }],
          createdAt: "2026-12-15T12:00:00.000Z"
        }
      ]
    });

    const moveRes = await executeRoomMove(
      db,
      { reservationId: 1211, targetFlatId: 18, cutDate: "2026-12-15", mode: "split" },
      { todayStr: "2026-12-15", nowIso: "2026-12-15T19:00:00.000Z" }
    );
    assert.strictEqual(moveRes.success, true);

    const orders16 = db.breakfastOrders.filter(o => o.date === "2026-12-16");
    assert.strictEqual(orders16.length, 1, "Deve haver exatamente 1 pedido para 16/12");
    assert.strictEqual(orders16[0].roomNumber, "907", "Pedido de 16/12 deve estar no Flat 907");
    assert.strictEqual(orders16[0].reservationId, 1211);

    const order15 = db.breakfastOrders.find(o => o.id === 500);
    assert.strictEqual(order15.roomNumber, "211", "Café já entregue em 15/12 permanece no histórico do 211");
    assert.strictEqual(order15.reservationId, moveRes.pastSegment.id, "Café histórico de 15/12 re-vinculado ao segmento -T1");

    // GET /api/breakfast/orders para 15/12 não deve cancelar o café histórico entregue no 211
    const resp15 = await fetch(`${baseUrl}/api/breakfast/orders?date=2026-12-15`);
    const data15 = await resp15.json();
    const apiOrder15 = data15.orders.find(o => o.id === 500);
    assert.strictEqual(apiOrder15.status, "delivered");

    // GET /api/breakfast/orders para 16/12 mostra apenas 1 pedido (Flat 907)
    const resp16 = await fetch(`${baseUrl}/api/breakfast/orders?date=2026-12-16`);
    const data16 = await resp16.json();
    assert.strictEqual(data16.totalOrders, 1);
    assert.strictEqual(data16.orders.length, 1);
    assert.strictEqual(data16.orders[0].roomNumber, "907");
  });

  it("2. reconcileFromAuditLogs após reinício/deploy NÃO ressuscita duplicata no Flat 211", async () => {
    resetDb({
      reservations: [makeGuestRes211()],
      breakfastOrders: [
        {
          id: 501,
          date: "2026-12-16",
          deliveryTime: "08:00",
          roomNumber: "211",
          flatNumber: "211",
          flatId: 2,
          clientName: "Mariana Silva",
          phone: "5522999887766",
          guestCount: 1,
          status: "pending",
          reservationId: 1211,
          reservationCode: "RES-211-1211",
          items: [{ name: "Café", quantity: 1 }],
          createdAt: "2026-12-15T12:00:00.000Z"
        }
      ]
    });

    await executeRoomMove(
      db,
      { reservationId: 1211, targetFlatId: 18, cutDate: "2026-12-15", mode: "split" },
      { todayStr: "2026-12-15", nowIso: "2026-12-15T19:00:00.000Z" }
    );

    // Simula boot com o log antigo NOTIFICATION_BREAKFAST gravado quando o pedido ainda era no Apt 211 (sem orderId)
    const mockPgPool = {
      query: async () => ({
        rows: [
          {
            id: 9901,
            timestamp: new Date("2026-12-15T12:00:00.000Z"),
            action: "NOTIFICATION_BREAKFAST",
            details: {
              title: "☕ Pedido de Café - Apt 211",
              message: "Mariana Silva agendou café para 2026-12-16 às 08:00 (1 pessoa)",
              metadata: {
                roomNumber: "211",
                dates: ["2026-12-16"],
                deliveryTime: "08:00",
                guestCount: 1,
                clientName: "Mariana Silva",
                phone: "5522999887766",
                reservationCode: "RES-211-1211",
                reservationId: 1211,
                items: [{ name: "Café", quantity: 1 }]
              }
            }
          }
        ]
      })
    };

    await reconcileFromAuditLogs(db, mockPgPool);

    const orders16 = db.breakfastOrders.filter(o => o.date === "2026-12-16");
    assert.strictEqual(orders16.length, 1, "reconcileFromAuditLogs NÃO pode duplicar o pedido de 16/12 no Flat 211!");
    assert.strictEqual(orders16[0].roomNumber, "907", "Único pedido deve permanecer no Flat 907");

    // E se db.breakfastOrders estivesse vazio (disaster recovery), deve restaurar já no Flat 907 (ativo), nunca no 211
    db.breakfastOrders = [];
    await reconcileFromAuditLogs(db, mockPgPool);
    const recovered16 = db.breakfastOrders.filter(o => o.date === "2026-12-16");
    assert.strictEqual(recovered16.length, 1);
    assert.strictEqual(recovered16[0].roomNumber, "907", "Recuperação de desastre deve restaurar no flat ativo 907, não no 211");
  });

  it("3. Auto-cura: duplicata pré-existente (211 + 907) é eliminada por GET /api/breakfast/orders e órfão manual no 211 migra p/ 907", async () => {
    const rActive = makeGuestRes211({
      flatId: 18,
      flatNumber: "907",
      checkinDate: "2026-12-15",
      checkoutDate: "2026-12-18",
      roomMoveGroupId: "RMG-RES-211-1211",
      roomMoveCutDate: "2026-12-15",
      transferredFromFlatNumber: "211",
      isRoomMoveActiveSegment: true,
      isRoomMoveHistoricalSegment: false
    });
    const rPast = makeGuestRes211({
      id: 1212,
      code: "RES-211-1211-T1",
      reservationCode: "RES-211-1211-T1",
      flatId: 2,
      flatNumber: "211",
      checkinDate: "2026-12-14",
      checkoutDate: "2026-12-15",
      status: "completed",
      checkoutDone: true,
      roomMoveGroupId: "RMG-RES-211-1211",
      roomMoveCutDate: "2026-12-15",
      activeReservationId: 1211,
      activeReservationCode: "RES-211-1211",
      transferredToFlatNumber: "907",
      isRoomMoveActiveSegment: false,
      isRoomMoveHistoricalSegment: true
    });

    resetDb({
      reservations: [rActive, rPast],
      breakfastOrders: [
        // Duplicata fantasma no 211 para 16/12
        {
          id: 601,
          date: "2026-12-16",
          deliveryTime: "08:00",
          roomNumber: "211",
          clientName: "Mariana Silva",
          phone: "5522999887766",
          guestCount: 1,
          status: "pending",
          reservationId: 1211,
          reservationCode: "RES-211-1211",
          items: [{ name: "Café", quantity: 1 }],
          createdAt: "2026-12-15T12:00:00.000Z"
        },
        // Pedido real no 907 para 16/12
        {
          id: 600,
          date: "2026-12-16",
          deliveryTime: "08:00",
          roomNumber: "907",
          flatNumber: "907",
          flatId: 18,
          clientName: "Mariana Silva",
          phone: "5522999887766",
          guestCount: 1,
          status: "pending",
          reservationId: 1211,
          reservationCode: "RES-211-1211",
          items: [{ name: "Café", quantity: 1 }],
          createdAt: "2026-12-15T12:00:00.000Z"
        },
        // Pedido manual sem reservationId/reservationCode que ficou órfão no 211 para 17/12
        {
          id: 602,
          date: "2026-12-17",
          deliveryTime: "08:00",
          roomNumber: "211",
          clientName: "Mariana Silva",
          phone: "5522999887766",
          guestCount: 1,
          status: "pending",
          reservationId: null,
          reservationCode: null,
          items: [{ name: "Café", quantity: 1 }],
          createdAt: "2026-12-15T13:00:00.000Z"
        }
      ]
    });

    const resp = await fetch(`${baseUrl}/api/breakfast/orders?date=2026-12-16`);
    const data = await resp.json();

    assert.strictEqual(data.totalOrders, 1, "Deve retornar exatamente 1 pedido ativo em 16/12");
    assert.strictEqual(data.orders.length, 1);
    assert.strictEqual(data.orders[0].id, 600);
    assert.strictEqual(data.orders[0].roomNumber, "907");
    assert.ok(db.deletedBreakfastOrderIds.includes(601), "Duplicata 601 deve ser registrada no tombstone");

    // Verifica que o pedido órfão manual de 17/12 migrou para 907 sem duplicar
    const order17 = db.breakfastOrders.find(o => o.id === 602);
    assert.ok(order17);
    assert.strictEqual(order17.roomNumber, "907");
    assert.strictEqual(order17.reservationId, 1211);
  });

  it("4. POST /api/breakfast/orders/:id/whatsapp BLOQUEIA notificação no Flat 211 e só permite no Flat 907 ativo", async () => {
    const rActive = makeGuestRes211({
      flatId: 18,
      flatNumber: "907",
      checkinDate: "2026-12-15",
      checkoutDate: "2026-12-18",
      roomMoveGroupId: "RMG-RES-211-1211",
      roomMoveCutDate: "2026-12-15",
      transferredFromFlatNumber: "211",
      isRoomMoveActiveSegment: true,
      isRoomMoveHistoricalSegment: false
    });
    const rPast = makeGuestRes211({
      id: 1212,
      code: "RES-211-1211-T1",
      reservationCode: "RES-211-1211-T1",
      flatId: 2,
      flatNumber: "211",
      checkinDate: "2026-12-14",
      checkoutDate: "2026-12-15",
      status: "completed",
      checkoutDone: true,
      roomMoveGroupId: "RMG-RES-211-1211",
      roomMoveCutDate: "2026-12-15",
      activeReservationId: 1211,
      activeReservationCode: "RES-211-1211",
      transferredToFlatNumber: "907",
      isRoomMoveActiveSegment: false,
      isRoomMoveHistoricalSegment: true
    });

    resetDb({
      reservations: [rActive, rPast],
      breakfastOrders: [
        // Pedido fantasma apontando para 211 com reservationId da reserva que mudou para 907
        {
          id: 701,
          date: "2026-12-16",
          deliveryTime: "08:00",
          roomNumber: "211",
          clientName: "Mariana Silva",
          phone: "5522999887766",
          guestCount: 1,
          status: "pending",
          reservationId: 1211,
          reservationCode: "RES-211-1211"
        },
        // Pedido manual sem vínculo no 211 com telefone da Mariana (que está ativa no 907)
        {
          id: 702,
          date: "2026-12-16",
          deliveryTime: "08:00",
          roomNumber: "211",
          clientName: "Mariana Silva",
          phone: "5522999887766",
          guestCount: 1,
          status: "pending",
          reservationId: null,
          reservationCode: null
        },
        // Pedido legítimo no Flat 907 (reserva ativa)
        {
          id: 703,
          date: "2026-12-16",
          deliveryTime: "08:00",
          roomNumber: "907",
          flatNumber: "907",
          flatId: 18,
          clientName: "Mariana Silva",
          phone: "5522999887766",
          guestCount: 1,
          status: "pending",
          reservationId: 1211,
          reservationCode: "RES-211-1211"
        }
      ]
    });

    // Tentativa 1: Pedido 701 (Apt 211 vinculado à reserva movida para 907) -> BLOQUEADO 409
    const r701 = await fetch(`${baseUrl}/api/breakfast/orders/701/whatsapp`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type: "on_the_way" })
    });
    const j701 = await r701.json();
    assert.strictEqual(r701.status, 409);
    assert.strictEqual(j701.blocked, true);
    assert.strictEqual(j701.code, "RESERVATION_MOVED_TO_ANOTHER_FLAT");
    assert.strictEqual(j701.activeFlatNumber, "907");

    // Tentativa 2: Pedido 702 (Apt 211 manual sem vínculo enquanto hóspede tem reserva ativa no 907) -> BLOQUEADO 409
    const r702 = await fetch(`${baseUrl}/api/breakfast/orders/702/whatsapp`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type: "on_the_way" })
    });
    const j702 = await r702.json();
    assert.strictEqual(r702.status, 409);
    assert.strictEqual(j702.blocked, true);
    assert.strictEqual(j702.code, "GUEST_ACTIVE_IN_ANOTHER_FLAT");
    assert.strictEqual(j702.activeFlatNumber, "907");

    // Nenhuma mensagem foi gravada para o Apt 211
    assert.strictEqual(db.whatsappHistory.length, 0);

    // Tentativa 3: Pedido 703 (Apt 907 com reserva ativa) -> PERMITIDO 200!
    const r703 = await fetch(`${baseUrl}/api/breakfast/orders/703/whatsapp`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type: "on_the_way" })
    });
    const j703 = await r703.json();
    assert.strictEqual(r703.status, 200);
    assert.strictEqual(j703.success, true);
    assert.ok(j703.message.includes("Apt 907"), "Mensagem deve mencionar exclusivamente o Apt 907");
    assert.ok(!j703.message.includes("211"), "Mensagem não deve mencionar o Apt 211");
    assert.strictEqual(db.whatsappHistory.length, 1);
    assert.strictEqual(db.whatsappHistory[0].flatNumber, "907");
  });

  it("5. Mesmo se OUTRO hóspede entrar no 211, pedido residual com telefone da Mariana (ativa no 907) é bloqueado", () => {
    const rMariana907 = makeGuestRes211({
      id: 1211,
      flatId: 18,
      flatNumber: "907",
      checkinDate: "2026-12-15",
      checkoutDate: "2026-12-18"
    });
    const rOutro211 = makeGuestRes211({
      id: 1300,
      code: "RES-211-1300",
      reservationCode: "RES-211-1300",
      flatId: 2,
      flatNumber: "211",
      guestName: "Carlos Novo",
      guestPhone: "5522988001122",
      guests: [{ index: 1, name: "Carlos Novo", phone: "5522988001122" }],
      checkinDate: "2026-12-15",
      checkoutDate: "2026-12-18"
    });
    resetDb({ reservations: [rMariana907, rOutro211] });

    const staleManualOrder211 = {
      id: 801,
      date: "2026-12-16",
      deliveryTime: "08:00",
      roomNumber: "211",
      clientName: "Mariana Silva",
      phone: "5522999887766",
      status: "pending",
      reservationId: null,
      reservationCode: null
    };
    const res = validateBreakfastOrderWhatsappEligibility(db, staleManualOrder211, {
      type: "on_the_way",
      cleanPhone: "5522999887766"
    });
    assert.strictEqual(res.allowed, false);
    assert.strictEqual(res.code, "PHONE_BELONGS_TO_OTHER_ACTIVE_FLAT");
    assert.strictEqual(res.activeFlatNumber, "907");
  });

  it("6. Aba antiga enviando POST /api/breakfast/orders com roomNumber=211 + código da reserva ativa no 907 grava no 907 sem duplicar", async () => {
    const rActive907 = makeGuestRes211({
      flatId: 18,
      flatNumber: "907",
      checkinDate: "2026-12-15",
      checkoutDate: "2026-12-18"
    });
    resetDb({
      reservations: [rActive907],
      breakfastOrders: [
        {
          id: 900,
          date: "2026-12-16",
          deliveryTime: "07:30",
          roomNumber: "211",
          clientName: "Mariana Silva",
          phone: "5522999887766",
          guestCount: 1,
          status: "pending",
          reservationId: 1211,
          reservationCode: "RES-211-1211"
        }
      ]
    });

    const postRes = await fetch(`${baseUrl}/api/breakfast/orders`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        roomNumber: "211", // aba desatualizada!
        clientName: "Mariana Silva",
        phone: "5522999887766",
        reservationCode: "RES-211-1211",
        guestCount: 1,
        deliveryDate: "2026-12-16",
        deliveryTime: "08:00",
        isStandard: true
      })
    });
    const postJson = await postRes.json();
    assert.strictEqual(postRes.status, 201);
    assert.strictEqual(postJson.order.roomNumber, "907", "Deve gravar sempre no flat ativo 907, ignorando roomNumber desatualizado 211");
    assert.strictEqual(db.breakfastOrders.filter(o => o.date === "2026-12-16").length, 1);
  });

  it("7. PUT /api/pms/reservations/:id trocando flat 211 -> 907 move pedido de café sem duplicar", async () => {
    resetDb({
      reservations: [makeGuestRes211()],
      breakfastOrders: [
        {
          id: 950,
          date: "2026-12-16",
          deliveryTime: "08:00",
          roomNumber: "211",
          flatNumber: "211",
          flatId: 2,
          clientName: "Mariana Silva",
          phone: "5522999887766",
          guestCount: 1,
          status: "pending",
          reservationId: 1211,
          reservationCode: "RES-211-1211"
        }
      ]
    });

    const putRes = await fetch(`${baseUrl}/api/pms/reservations/1211`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ flatId: 18, flatNumber: "907" })
    });
    assert.strictEqual(putRes.status, 200);
    const orders16 = db.breakfastOrders.filter(o => o.date === "2026-12-16");
    assert.strictEqual(orders16.length, 1);
    assert.strictEqual(orders16[0].roomNumber, "907");
  });

  it("8. Fila WhatsApp (breakfast_reminder) ignora segmento histórico -T1 do 211 e não duplica lembrete", async () => {
    resetDb({
      reservations: [makeGuestRes211()],
      breakfastOrders: []
    });
    db.whatsappTemplates = [
      {
        id: "tpl_breakfast_reminder",
        triggerEvent: "breakfast_reminder",
        enabled: true,
        triggerTiming: "fixed_time_day_of",
        fixedTime: "18:00",
        message: "Olá {{nome}}, monte seu café para o Flat {{quarto}}!",
        buttons: [{ id: "btn_cafe", type: "URL", label: "Montar Café", url: "{{link_cafe_manha}}" }]
      }
    ];

    await executeRoomMove(
      db,
      { reservationId: 1211, targetFlatId: 18, cutDate: "2026-12-15", mode: "split" },
      { todayStr: "2026-12-15", nowIso: "2026-12-15T19:00:00.000Z" }
    );

    scheduleUpcomingReservationTriggers(db, null, { nowOverride: new Date("2026-12-15T16:30:00-03:00") });
    const queuedBf = (db.whatsappQueue || []).filter(
      q => (q.triggerEvent === "breakfast_reminder" || q.templateId === "tpl_breakfast_reminder") && q.status === "scheduled"
    );
    assert.strictEqual(queuedBf.length, 1, "Deve agendar apenas 1 lembrete de café (para o flat ativo 907)");
    assert.strictEqual(String(queuedBf[0].flatNumber || ""), "907");
    assert.ok(String(queuedBf[0].renderedMessage || "").includes("907"));
    assert.ok(!String(queuedBf[0].renderedMessage || "").includes("211"));
  });
});
