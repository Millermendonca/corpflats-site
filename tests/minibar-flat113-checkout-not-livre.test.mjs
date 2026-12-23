/**
 * Teste Pontual de Regressão: Flat 113 (Anderson) / Check-out Hoje na Equipe Anserve
 *
 * Garante que um hóspede que fez check-out hoje (ou saída antecipada/carryover ainda sem
 * conferência de frigobar) NUNCA apareça como "livre" sem opção de lançamento para a Anserve:
 *  1. Reserva confirmada sem pagamento gravado (collectAtCheckin / FNRH / check-out real) que
 *     tinha expiresAt antigo ou previousStatus="pre_reserva" NÃO é revertida para "expirada"
 *     por sweepExpiredPreReservations ao concluir check-out.
 *  2. Auto-cura reversa restaura reserva real erroneamente marcada como "expirada" quando há
 *     evidência real de check-in/FNRH ou check-out enviado.
 *  3. Auto-cura original de contaminação (RES-509-0716 sem check-in/pgto/check-out real)
 *     continua funcionando normalmente.
 *  4. Check-out antecipado feito na noite anterior (originalCheckoutDate === hoje) sem conferência
 *     pós-checkout continua aparecendo como "checkout_hoje" (isCheckedOut: true) para a Anserve.
 *  5. Check-out de ontem com card de limpeza carryover hoje sem conferência aparece como
 *     "checkout_hoje", enquanto saída simples de ontem sem card hoje mantém "livre" com
 *     lastDepartedReservation.hasFinalCheckoutInspection = false.
 *  6. Reserva com flatNumber descritivo ("113 solteiro") ou status "pendente" com check-out/sinal
 *     é reconhecida no Flat 113 e aparece tanto em flats-status quanto em checkoutSummary.
 *  7. Múltiplas saídas no mesmo flat hoje priorizam a reserva real pendente de conferência.
 *  8. Lançamento de consumo em POST /api/minibar/inspections para o Flat 113 funciona normalmente.
 *
 * Execução: NODE_ENV=test node --test --test-force-exit tests/minibar-flat113-checkout-not-livre.test.mjs
 */

import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..");
const REAL_DB_PATH = path.join(ROOT_DIR, "data", "database.json");

const initialRealDbHash = crypto.createHash("sha256").update(fs.readFileSync(REAL_DB_PATH)).digest("hex");

const TEST_PORT = 59897;
process.env.NODE_ENV = "test";
process.env.PORT = String(TEST_PORT);
process.env.DATABASE_URL = "";
process.env.INTER_CLIENT_ID = "";
process.env.INTER_CLIENT_SECRET = "";

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "mb-flat113-checkout-"));
const tmpDbPath = path.join(tmpDir, "test-db.json");
process.env.DATA_FILE = tmpDbPath;

function getBrlDateOffset(daysOffset = 0) {
  const now = new Date(Date.now() + daysOffset * 86400000);
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(now);
}

const todayStr = getBrlDateOffset(0);
const yesterdayStr = getBrlDateOffset(-1);
const twoDaysAgoStr = getBrlDateOffset(-2);

const initialMockData = {
  settings: { checkinTime: "15:00", checkoutTime: "11:00" },
  users: [
    { id: 1, username: "admin", role: "admin", name: "Admin Teste", active: true },
    { id: 20, username: "repositora", role: "anserve_repositora", name: "Repositora Teste", pin: "1234", active: true }
  ],
  flats: [
    { id: 1, number: "113", colName: "113 solteiro", isActive: true },
    { id: 2, number: "114", colName: "114 Solteiro", isActive: true },
    { id: 8, number: "408", colName: "408 casal", isActive: true },
    { id: 10, number: "509", colName: "509 casal", isActive: true }
  ],
  reservations: [],
  cleaningRequests: [],
  minibarProducts: [],
  minibarInspections: [],
  minibarOrders: [],
  whatsappHistory: [],
  whatsappQueue: [],
  minibarSettings: {
    anservePin: "1234",
    autoNotifySofiaOnDiscrepancy: false
  }
};

fs.writeFileSync(tmpDbPath, JSON.stringify(initialMockData, null, 2), "utf-8");

const serverMod = await import("../artifacts/api-server/demo-server.mjs");
const { httpServer, db, sweepExpiredPreReservations } = serverMod;
db.zapiConfig = { ...(db.zapiConfig || {}), enabled: false, instanceId: "", token: "", clientToken: "" };

const BASE_URL = `http://127.0.0.1:${TEST_PORT}`;

async function fetchFlatsStatusPayload() {
  const res = await fetch(`${BASE_URL}/api/minibar/inspections/flats-status`);
  assert.strictEqual(res.status, 200);
  const data = await res.json();
  assert.strictEqual(data.success, true);
  return data;
}

describe("Regressão Flat 113 (Anderson) — Check-out na Equipe Anserve nunca vira Quarto Livre", () => {
  before(async () => {
    for (let i = 0; i < 40; i++) {
      try {
        const r = await fetch(`${BASE_URL}/api/minibar/products`);
        if (r.ok) break;
      } catch {}
      await new Promise((r) => setTimeout(r, 100));
    }
  });

  after(() => {
    if (httpServer && typeof httpServer.close === "function") {
      httpServer.close();
    }
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {}
    const finalRealDbHash = crypto.createHash("sha256").update(fs.readFileSync(REAL_DB_PATH)).digest("hex");
    assert.strictEqual(finalRealDbHash, initialRealDbHash, "data/database.json real deve permanecer intacto");
    setTimeout(() => process.exit(0), 50);
  });

  it("1. Reserva confirmada sem pagamento (FNRH/collectAtCheckin/check-out real) com expiresAt antigo NÃO expira no check-out e aparece como checkout_hoje no Flat 113", async () => {
    db.reservations = [
      {
        id: 11301,
        code: "RES-113-11301",
        flatId: 1,
        flatNumber: "113",
        guestName: "Anderson Silva",
        checkinDate: yesterdayStr,
        checkoutDate: todayStr,
        channel: "whatsapp",
        status: "completed",
        previousStatus: "pre_reserva",
        paymentStatus: "pendente",
        paidAmount: 0,
        totalAmount: 290,
        collectAtCheckin: true,
        fnhrCompleted: true,
        checkoutDone: true,
        checkoutMethod: "link_digital",
        actualCheckoutAt: new Date().toISOString(),
        actualCheckoutTime: "10:45",
        expiresAt: `${twoDaysAgoStr}T15:00:00.000Z`,
        auditLogs: []
      }
    ];
    db.cleaningRequests = [];
    db.minibarInspections = [];
    db.minibarOrders = [];
    db.whatsappHistory = [];

    const swept = sweepExpiredPreReservations(db, null);
    assert.strictEqual(swept, 0, "Não pode expirar reserva real no check-out");
    assert.strictEqual(db.reservations[0].status, "completed");
    assert.strictEqual(db.reservations[0].checkoutDone, true);

    const payload = await fetchFlatsStatusPayload();
    const f113 = payload.flats.find((f) => f.flatNumber === "113");
    assert.ok(f113);
    assert.strictEqual(f113.status, "checkout_hoje", "Flat 113 deve aparecer como checkout_hoje");
    assert.strictEqual(f113.isCheckedOut, true, "Flat 113 deve indicar que o hóspede já saiu hoje");
    assert.strictEqual(f113.currentReservation?.code, "RES-113-11301");
    assert.strictEqual(f113.currentReservation?.guestName, "Anderson Silva");
    assert.ok(
      payload.checkoutSummary.doneCheckouts.some((c) => c.flatNumber === "113" && c.reservationCode === "RES-113-11301"),
      "Flat 113 deve constar no resumo de check-outs concluídos hoje"
    );

    // Lançamento normal de consumo pela repositora Anserve deve funcionar perfeitamente
    const launchRes = await fetch(`${BASE_URL}/api/minibar/inspections`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        flatNumber: "113",
        reservationCode: "RES-113-11301",
        inspectedBy: "Repositora Teste",
        status: "lancamento_diario",
        isDailyLaunch: true,
        isFinalCheckoutInspection: true,
        launchDate: todayStr,
        consumedItems: [{ productId: "prod_refrigerante", quantity: 2 }],
        restockedItems: [{ productId: "prod_refrigerante", quantity: 2, isCourtesy: false }]
      })
    });
    assert.strictEqual(launchRes.status, 200);
    const launchData = await launchRes.json();
    assert.strictEqual(launchData.success, true);
    assert.strictEqual(launchData.inspection.reservationCode, "RES-113-11301");
    assert.ok(launchData.statement.totalLaunchedAmount > 0, "Consumo de Anderson deve ser contabilizado na reserva");
  });

  it("2. Auto-cura restaura reserva real que foi rebaixada indevidamente para expirada (com FNRH/check-out enviado), preservando cura de contaminação RES-509-0716", async () => {
    db.reservations = [
      {
        id: 11302,
        code: "RES-113-11302",
        flatId: 1,
        flatNumber: "113",
        guestName: "Anderson Corrompido",
        checkinDate: yesterdayStr,
        checkoutDate: todayStr,
        channel: "whatsapp",
        status: "expirada",
        expiredAt: `${yesterdayStr}T12:00:00.000Z`,
        paymentStatus: "pendente",
        paidAmount: 0,
        fnhrCompleted: true,
        checkoutDone: false
      },
      {
        id: 716,
        code: "RES-509-0716",
        flatId: 10,
        flatNumber: "509",
        guestName: "Bruno Mainetti",
        checkinDate: "2026-11-07",
        checkoutDate: "2026-11-08",
        channel: "whatsapp",
        status: "completed",
        checkoutDone: true,
        paymentStatus: "pendente",
        paidAmount: 0,
        expiredAt: "2026-11-06T18:00:00.000Z",
        auditLogs: [{ id: "a1", action: "expired", timestamp: "2026-11-06T18:00:00.000Z" }]
      }
    ];
    db.cleaningRequests = [];
    db.minibarInspections = [];
    db.minibarOrders = [];
    db.whatsappHistory = [
      {
        id: "wh_11302",
        reservationCode: "RES-113-11302",
        triggerEvent: "checkout_completed",
        status: "sent"
      }
    ];

    sweepExpiredPreReservations(db, null);

    const res113 = db.reservations.find((r) => r.code === "RES-113-11302");
    const res509 = db.reservations.find((r) => r.code === "RES-509-0716");
    assert.strictEqual(res113.status, "completed", "Reserva real de Anderson deve ser curada de volta para completed");
    assert.strictEqual(res113.checkoutDone, true);
    assert.strictEqual(res509.status, "expirada", "Contaminação legítima RES-509-0716 continua sendo saneada");
    assert.strictEqual(res509.checkoutDone, false);

    const payload = await fetchFlatsStatusPayload();
    const f113 = payload.flats.find((f) => f.flatNumber === "113");
    assert.strictEqual(f113.status, "checkout_hoje");
    assert.strictEqual(f113.isCheckedOut, true);
    assert.strictEqual(f113.currentReservation?.code, "RES-113-11302");
  });

  it("3. Check-out antecipado na noite anterior (originalCheckoutDate === hoje) e carryover com limpeza hoje NÃO viram livre até conferência pós-checkout", async () => {
    db.reservations = [
      // Flat 113: saiu antecipado ontem à noite (após turno Anserve), saída original prevista era HOJE
      {
        id: 11303,
        code: "RES-113-EARLY",
        flatId: 1,
        flatNumber: "113",
        guestName: "Anderson Early Night",
        checkinDate: twoDaysAgoStr,
        checkoutDate: yesterdayStr,
        originalCheckoutDate: todayStr,
        earlyCheckout: true,
        earlyCheckoutDate: yesterdayStr,
        actualCheckoutAt: `${yesterdayStr}T23:10:00-03:00`,
        actualCheckoutTime: "23:10",
        status: "completed",
        checkoutDone: true
      },
      // Flat 114: saiu ontem mas tem card de limpeza carryover HOJE sem conferência de frigobar
      {
        id: 11401,
        code: "RES-114-CARRY",
        flatId: 2,
        flatNumber: "114",
        guestName: "Carlos Carryover",
        checkinDate: twoDaysAgoStr,
        checkoutDate: yesterdayStr,
        status: "completed",
        checkoutDone: true
      },
      // Flat 408: saiu ontem normalmente SEM card de limpeza hoje -> deve continuar "livre" com lastDepartedReservation
      {
        id: 40801,
        code: "RES-408-YEST",
        flatId: 8,
        flatNumber: "408",
        guestName: "Eduardo Ontem",
        checkinDate: twoDaysAgoStr,
        checkoutDate: yesterdayStr,
        status: "completed",
        checkoutDone: true
      }
    ];
    db.cleaningRequests = [
      {
        id: 9001,
        flatId: 2,
        flatNumber: "114",
        requestDate: todayStr,
        source: "checkout",
        status: "dirty",
        isVacant: true,
        leavingGuest: "Carlos Carryover"
      }
    ];
    db.minibarInspections = [];
    db.minibarOrders = [];
    db.whatsappHistory = [];

    const payload = await fetchFlatsStatusPayload();
    const f113 = payload.flats.find((f) => f.flatNumber === "113");
    const f114 = payload.flats.find((f) => f.flatNumber === "114");
    const f408 = payload.flats.find((f) => f.flatNumber === "408");

    assert.strictEqual(f113.status, "checkout_hoje", "Early checkout com saída original hoje deve aparecer como checkout_hoje até conferência");
    assert.strictEqual(f113.isCheckedOut, true);
    assert.strictEqual(f113.currentReservation?.code, "RES-113-EARLY");

    assert.strictEqual(f114.status, "checkout_hoje", "Saída de ontem com limpeza carryover hoje sem conferência deve aparecer como checkout_hoje");
    assert.strictEqual(f114.isCheckedOut, true);
    assert.strictEqual(f114.currentReservation?.code, "RES-114-CARRY");

    assert.strictEqual(f408.status, "livre", "Flat 408 de ontem sem card hoje permanece livre");
    assert.strictEqual(f408.lastDepartedReservation?.code, "RES-408-YEST");
    assert.strictEqual(f408.lastDepartedReservation?.hasFinalCheckoutInspection, false);
  });

  it("4. flatNumber descritivo ('113 solteiro'), status pendente já desocupado e priorização de saída pendente sobre segmento histórico já conferido", async () => {
    db.reservations = [
      // Segmento histórico já conferido no Flat 113
      {
        id: 11304,
        code: "RES-113-HIST-T1",
        flatId: 1,
        flatNumber: "113",
        guestName: "Troca Antiga",
        checkinDate: twoDaysAgoStr,
        checkoutDate: todayStr,
        status: "completed",
        checkoutDone: true,
        isRoomMoveHistoricalSegment: true,
        finalMinibarInspectionAt: new Date().toISOString()
      },
      // Reserva real de Anderson com flatNumber descritivo e status pendente mas com checkoutDone=true
      {
        id: 11305,
        code: "RES-113-ANDERSON",
        flatId: null,
        flatNumber: "113 solteiro",
        guestName: "Anderson Real",
        checkinDate: yesterdayStr,
        checkoutDate: todayStr,
        channel: "whatsapp",
        status: "pendente",
        paymentStatus: "sinal_pago",
        paidAmount: 100,
        checkoutDone: true,
        actualCheckoutAt: new Date().toISOString(),
        actualCheckoutTime: "11:10"
      }
    ];
    db.cleaningRequests = [];
    db.minibarInspections = [];
    db.minibarOrders = [];
    db.whatsappHistory = [];

    const payload = await fetchFlatsStatusPayload();
    const f113 = payload.flats.find((f) => f.flatNumber === "113");
    assert.strictEqual(f113.status, "checkout_hoje");
    assert.strictEqual(f113.isCheckedOut, true);
    assert.strictEqual(f113.currentReservation?.code, "RES-113-ANDERSON", "Deve priorizar a reserva real pendente de conferência no Flat 113");
    assert.ok(
      payload.checkoutSummary.doneCheckouts.some((c) => c.reservationCode === "RES-113-ANDERSON"),
      "Reserva elegível com sinal/checkoutDone deve aparecer em checkoutSummary"
    );
  });

  it("5. UI em anserve-restock.tsx oferece atalho direto de lançamento pós-checkout em flats livres com última saída", () => {
    const uiCode = fs.readFileSync(path.join(ROOT_DIR, "artifacts/limpeza/src/pages/anserve-restock.tsx"), "utf-8");
    assert.match(uiCode, /handleOpenLaunchConsumo\(flat,\s*"link_last_reservation"\)/, "Deve abrir modal já vinculado à última saída");
    assert.match(uiCode, /Lançar Consumo p\//, "Botão de atalho direto deve estar visível no card");
    assert.match(uiCode, /hasFinalCheckoutInspection/, "Tipo FlatStatusItem deve contemplar hasFinalCheckoutInspection");
  });
});
