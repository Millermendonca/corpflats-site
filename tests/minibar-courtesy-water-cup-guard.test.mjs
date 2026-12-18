import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "corpflats-mb-water-guard-"));
const tmpDbPath = path.join(tmpDir, "database.json");
const REAL_DB_PATH = path.resolve("data/database.json");
const realDbExists = fs.existsSync(REAL_DB_PATH);
const initialRealDbHash = realDbExists
  ? crypto.createHash("sha256").update(fs.readFileSync(REAL_DB_PATH)).digest("hex")
  : null;

process.env.NODE_ENV = "test";
process.env.PORT = "0";
process.env.DATA_FILE = tmpDbPath;
process.env.DATABASE_FILE = tmpDbPath;
process.env.DATABASE_URL = "";
process.env.DISABLE_POSTGRES = "true";

fs.writeFileSync(
  tmpDbPath,
  JSON.stringify({
    users: [],
    flats: [
      { id: 313, number: "313", status: "available", isActive: true },
      { id: 116, number: "116", status: "occupied", isActive: true },
      { id: 905, number: "905", status: "occupied", isActive: true },
      { id: 509, number: "509", status: "available", isActive: true }
    ],
    reservations: [],
    guests: [],
    cleaningRequests: [],
    minibarProducts: [
      { id: "prod_agua_mineral_copo", name: "Água Mineral Copo", price: 5, cost: 2, isCourtesy: false, defaultQuantity: 4, supplierOrigin: "anserve" },
      { id: "prod_agua_mineral_garrafa", name: "Água Mineral Garrafa", price: 7, cost: 3, isCourtesy: false, defaultQuantity: 5 },
      { id: "prod_refrigerante", name: "Refrigerante", price: 12, cost: 5, isCourtesy: false, defaultQuantity: 4 }
    ],
    minibarOrders: [],
    minibarInspections: [],
    whatsappHistory: [],
    whatsappQueue: [],
    whatsappConversations: [],
    zapiConfig: { enabled: true, testModeOnly: false, deliveryMode: "buttons", instanceId: "", token: "" }
  }),
  "utf8"
);

const serverMod = await import("../artifacts/api-server/demo-server.mjs");
const { db, httpServer, setMinibarTestHooks } = serverMod;

await new Promise((resolve) => {
  if (httpServer.listening) return resolve();
  httpServer.once("listening", resolve);
});
const BASE_URL = `http://127.0.0.1:${httpServer.address().port}`;

async function postInspection(body) {
  const res = await fetch(`${BASE_URL}/api/minibar/inspections`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-test-token": "test-token" },
    body: JSON.stringify(body)
  });
  return { status: res.status, data: await res.json() };
}

async function postCorrection(body) {
  const res = await fetch(`${BASE_URL}/api/minibar/inspections/consumption-correction`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-test-token": "test-token" },
    body: JSON.stringify(body)
  });
  return { status: res.status, data: await res.json() };
}

describe("Blindagem Água Mineral Copo (Cortesia Kit Boas-Vindas 2 primeiros copos R$ 0,00)", () => {
  after(() => {
    setMinibarTestHooks(null);
    if (httpServer && typeof httpServer.close === "function") {
      httpServer.close();
    }
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch (_) {}
    if (realDbExists && initialRealDbHash) {
      const finalHash = crypto.createHash("sha256").update(fs.readFileSync(REAL_DB_PATH)).digest("hex");
      assert.equal(finalHash, initialRealDbHash, "data/database.json real NÃO pode ser alterado durante o teste");
    }
    setTimeout(() => process.exit(0), 50);
  });

  it("1. Caso Daniela (pós-checkout): 1x Água Copo lançado como pago com 0/2 cortesia vira 1/2 cortesia (R$ 0,00) sem cobrança nem custo duplicado", async () => {
    const waSent = [];
    setMinibarTestHooks({
      sendZapiMessage: async (_cfg, payload) => {
        waSent.push(payload);
        return { success: true, messageId: `wa_${waSent.length}` };
      },
      sendEmailAsync: () => null
    });

    db.reservations.push({
      id: 91203,
      code: "RES-313-DANIELA",
      flatId: 313,
      flatNumber: "313",
      guestName: "Daniela Teste",
      guestPhone: "5521996701988",
      checkinDate: "2026-12-15",
      checkoutDate: "2026-12-16",
      status: "completed",
      checkoutDone: true,
      actualCheckoutAt: "2026-12-16T10:42:00.000Z"
    });

    const resp = await postInspection({
      flatNumber: "313",
      reservationCode: "RES-313-DANIELA",
      status: "lancamento_diario",
      isDailyLaunch: true,
      isFinalCheckoutInspection: true,
      launchDate: "2026-12-16",
      welcomeKitConsumption: { waterCups: 0, mendoratoPeanuts: 0 },
      consumedItems: [{ productId: "prod_agua_mineral_copo", quantity: 1 }],
      restockedItems: [{ productId: "prod_agua_mineral_copo", quantity: 1, isCourtesy: false }]
    });

    assert.equal(resp.status, 200);
    assert.equal(resp.data.success, true);
    assert.equal(resp.data.autoConvertedWaterCupsToCourtesy, 1);
    assert.equal(resp.data.hasDiscrepancy, false);
    assert.equal(resp.data.chargeOrderId, null);
    assert.equal(resp.data.inspection.status, "conforme");
    assert.equal(resp.data.inspection.discrepancyTotalAmount, 0);
    assert.equal(resp.data.inspection.missingItems.length, 0);
    assert.equal(resp.data.inspection.welcomeKitConsumption.waterCups, 1);
    assert.equal(resp.data.inspection.welcomeKitConsumption.waterTotalCost, 2);
    assert.equal(resp.data.inspection.restockedPaidItemsTotalCost, 0, "Custo Anserve R$ 2,00 não pode ser duplicado em restockedPaidItemsTotalCost");
    assert.equal(resp.data.statement.pendingBalance, 0);
    assert.equal(resp.data.statement.welcomeKitSummary.waterCupsConsumed, 1);
    assert.ok(
      waSent.every((m) => !String(m.message || "").includes("R$ 5")),
      "Não pode disparar cobrança de R$ 5,00 para copo de cortesia"
    );
  });

  it("2. Caso Mário/Gabriel (em estadia): 2x Água Copo + 1x Água Garrafa com 0/2 cortesia absorve os 2 copos e cobra SOMENTE a garrafa (R$ 7,00)", async () => {
    const waSent = [];
    setMinibarTestHooks({
      sendZapiMessage: async (_cfg, payload) => {
        waSent.push(payload);
        return { success: true, messageId: `wa_${waSent.length}` };
      },
      sendEmailAsync: () => null
    });

    db.reservations.push({
      id: 90992,
      code: "RES-116-MARIO",
      flatId: 116,
      flatNumber: "116",
      guestName: "Mário Teste",
      guestPhone: "5522997530510",
      checkinDate: "2026-12-17",
      checkoutDate: "2026-12-21",
      status: "confirmada",
      checkoutDone: false
    });

    const resp = await postInspection({
      flatNumber: "116",
      reservationCode: "RES-116-MARIO",
      status: "lancamento_diario",
      isDailyLaunch: true,
      isFinalCheckoutInspection: false,
      launchDate: "2026-12-18",
      welcomeKitConsumption: { waterCups: 0, mendoratoPeanuts: 0 },
      consumedItems: [
        { productId: "prod_agua_mineral_copo", quantity: 2 },
        { productId: "prod_agua_mineral_garrafa", quantity: 1 }
      ],
      restockedItems: [
        { productId: "prod_agua_mineral_copo", quantity: 2, isCourtesy: false },
        { productId: "prod_agua_mineral_garrafa", quantity: 1, isCourtesy: false }
      ]
    });

    assert.equal(resp.status, 200);
    assert.equal(resp.data.autoConvertedWaterCupsToCourtesy, 2);
    assert.equal(resp.data.inspection.welcomeKitConsumption.waterCups, 2);
    assert.equal(resp.data.inspection.welcomeKitConsumption.waterTotalCost, 4);
    assert.equal(resp.data.inspection.discrepancyItems.length, 1);
    assert.equal(resp.data.inspection.discrepancyItems[0].productId, "prod_agua_mineral_garrafa");
    assert.equal(resp.data.inspection.discrepancyTotalAmount, 7);
    assert.equal(resp.data.inspection.restockedPaidItemsTotalCost, 3, "Apenas o custo da garrafa (R$ 3) em restockedPaidItemsTotalCost");
    assert.equal(resp.data.statement.pendingBalance, 7);
    assert.equal(resp.data.whatsappMessagesSent.length, 1);
    assert.match(resp.data.whatsappMessagesSent[0].message, /1x Água Mineral Garrafa/);
    assert.doesNotMatch(resp.data.whatsappMessagesSent[0].message, /Água Mineral Copo/);
  });

  it("3. Excedente no mesmo dia (3 copos com 0/2 cortesia) e em dias separados (1 cortesia + 2 depois): cobra apenas o 3º copo (R$ 5,00)", async () => {
    setMinibarTestHooks({
      sendZapiMessage: async () => ({ success: true, messageId: "wa_ok" }),
      sendEmailAsync: () => null
    });

    // 3a: 3 copos de uma vez
    db.reservations.push({
      id: 90905,
      code: "RES-905-THREE",
      flatId: 905,
      flatNumber: "905",
      guestName: "Gabriel Três Copos",
      guestPhone: "5522997490852",
      checkinDate: "2026-12-16",
      checkoutDate: "2026-12-20",
      status: "confirmada",
      checkoutDone: false
    });

    const r3 = await postInspection({
      flatNumber: "905",
      reservationCode: "RES-905-THREE",
      status: "lancamento_diario",
      isDailyLaunch: true,
      isFinalCheckoutInspection: false,
      launchDate: "2026-12-17",
      welcomeKitConsumption: { waterCups: 0, mendoratoPeanuts: 0 },
      consumedItems: [{ productId: "prod_agua_mineral_copo", quantity: 3 }],
      restockedItems: [{ productId: "prod_agua_mineral_copo", quantity: 3, isCourtesy: false }]
    });

    assert.equal(r3.status, 200);
    assert.equal(r3.data.autoConvertedWaterCupsToCourtesy, 2);
    assert.equal(r3.data.inspection.welcomeKitConsumption.waterCups, 2);
    assert.equal(r3.data.inspection.discrepancyItems.length, 1);
    assert.equal(r3.data.inspection.discrepancyItems[0].quantity, 1);
    assert.equal(r3.data.inspection.discrepancyTotalAmount, 5);
    assert.equal(r3.data.inspection.restockedPaidItemsTotalCost, 2);

    // 3b: Dia seguinte +1 copo (cortesia 2/2 já esgotada) → cobra 1x integralmente (R$ 5,00)
    const r4 = await postInspection({
      flatNumber: "905",
      reservationCode: "RES-905-THREE",
      status: "lancamento_diario",
      isDailyLaunch: true,
      isFinalCheckoutInspection: false,
      launchDate: "2026-12-18",
      welcomeKitConsumption: { waterCups: 0, mendoratoPeanuts: 0 },
      consumedItems: [{ productId: "prod_agua_mineral_copo", quantity: 1 }],
      restockedItems: [{ productId: "prod_agua_mineral_copo", quantity: 1, isCourtesy: false }]
    });

    assert.equal(r4.status, 200);
    assert.equal(r4.data.autoConvertedWaterCupsToCourtesy, 0);
    assert.equal(r4.data.inspection.discrepancyTotalAmount, 5);
    assert.equal(r4.data.statement.pendingBalance, 10);

    // 3c: 1 cortesia no dia 1, depois 2 copos pagos no dia 2 → absorve 1 e cobra 1
    db.reservations.push({
      id: 90906,
      code: "RES-905-SPLITDAYS",
      flatId: 905,
      flatNumber: "905",
      guestName: "Lílian Dois Dias",
      guestPhone: "5522997491515",
      checkinDate: "2026-12-16",
      checkoutDate: "2026-12-20",
      status: "confirmada",
      checkoutDone: false
    });

    const d1 = await postInspection({
      flatNumber: "905",
      reservationCode: "RES-905-SPLITDAYS",
      status: "lancamento_diario",
      isDailyLaunch: true,
      isFinalCheckoutInspection: false,
      launchDate: "2026-12-17",
      welcomeKitConsumption: { waterCups: 1, mendoratoPeanuts: 0 },
      consumedItems: []
    });
    assert.equal(d1.status, 200);
    assert.equal(d1.data.statement.welcomeKitSummary.waterCupsConsumed, 1);

    const d2 = await postInspection({
      flatNumber: "905",
      reservationCode: "RES-905-SPLITDAYS",
      status: "lancamento_diario",
      isDailyLaunch: true,
      isFinalCheckoutInspection: false,
      launchDate: "2026-12-18",
      welcomeKitConsumption: { waterCups: 0, mendoratoPeanuts: 0 },
      consumedItems: [{ productId: "prod_agua_mineral_copo", quantity: 2 }],
      restockedItems: [{ productId: "prod_agua_mineral_copo", quantity: 2, isCourtesy: false }]
    });
    assert.equal(d2.status, 200);
    assert.equal(d2.data.autoConvertedWaterCupsToCourtesy, 1);
    assert.equal(d2.data.inspection.welcomeKitConsumption.waterCups, 1);
    assert.equal(d2.data.statement.welcomeKitSummary.waterCupsConsumed, 2);
    assert.equal(d2.data.inspection.discrepancyItems[0].quantity, 1);
    assert.equal(d2.data.inspection.discrepancyTotalAmount, 5);
  });

  it("4. Ajuste interno em flat livre NÃO converte água em cortesia de hóspede, e Correção de Consumo protege contra inclusão de copos gratuitos", async () => {
    setMinibarTestHooks({
      sendZapiMessage: async () => ({ success: true, messageId: "wa_ok" }),
      sendEmailAsync: () => null
    });

    // 4a: Flat livre (internal_adjustment) mantém o item como baixa interna normalmente
    const intResp = await postInspection({
      flatNumber: "509",
      unoccupiedLaunchMode: "internal_adjustment",
      noActiveGuestInFlat: true,
      status: "ocorrencia_interna",
      launchDate: "2026-12-18",
      consumedItems: [{ productId: "prod_agua_mineral_copo", quantity: 2 }]
    });
    assert.equal(intResp.status, 200);
    assert.equal(intResp.data.autoConvertedWaterCupsToCourtesy, 0);
    assert.equal(intResp.data.inspection.internalAdjustmentItems.length, 1);
    assert.equal(intResp.data.inspection.internalAdjustmentItems[0].quantity, 2);

    // 4b: Correção de consumo tentando adicionar 2x Água Copo + 1x Refrigerante com 0/2 cortesia
    db.reservations.push({
      id: 90509,
      code: "RES-509-CORR",
      flatId: 509,
      flatNumber: "509",
      guestName: "Carlos Correção",
      guestPhone: "5522999990509",
      checkinDate: "2026-12-17",
      checkoutDate: "2026-12-20",
      status: "confirmada",
      checkoutDone: false
    });

    const corrResp = await postCorrection({
      flatNumber: "509",
      reservationCode: "RES-509-CORR",
      launchDate: "2026-12-18",
      items: [
        { productId: "prod_agua_mineral_copo", quantity: 2 },
        { productId: "prod_refrigerante", quantity: 1 }
      ],
      reason: "Teste blindagem na correção",
      sendCorrectionWhatsApp: false
    });

    assert.equal(corrResp.status, 200);
    assert.equal(corrResp.data.autoConvertedWaterCupsToCourtesy, 2);
    assert.equal(corrResp.data.correction.newDayTotal, 12);
    assert.equal(corrResp.data.statement.pendingBalance, 12);
    assert.equal(corrResp.data.statement.welcomeKitSummary.waterCupsConsumed, 2);
  });
});
