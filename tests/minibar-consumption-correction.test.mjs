/**
 * Teste Pontual Estrito — Ajuste/Correção de Consumo Pago do Frigobar &
 * Mensagem de Retificação no WhatsApp quando o hóspede já recebeu aviso anterior
 *
 * Execução exclusiva: node --test tests/minibar-consumption-correction.test.mjs
 */

import { describe, it, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..");

const TEST_PORT = 59891;
process.env.NODE_ENV = "test";
process.env.PORT = String(TEST_PORT);
process.env.AUTH_SECRET = "test-secret-minibar-consumption-correction-59891";
delete process.env.DATABASE_URL;

const REAL_DB_PATH = path.join(ROOT_DIR, "data", "database.json");
const initialRealDbHash = fs.existsSync(REAL_DB_PATH)
  ? crypto.createHash("sha256").update(fs.readFileSync(REAL_DB_PATH)).digest("hex")
  : null;

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "minibar-consumption-corr-test-"));
const tmpDbPath = path.join(tmpDir, "isolated-db.json");
process.env.DATA_FILE = tmpDbPath;
process.env.DATABASE_FILE = tmpDbPath;

const initialSeedDb = {
  users: [
    { id: 1, username: "admin", role: "admin", name: "Admin Teste", active: true },
    { id: 2, username: "gestor", role: "anserve_gestor", name: "Gestor Anserve", active: true },
    { id: 3, username: "repositora", role: "anserve_repositora", name: "Repositora Teste", pin: "1234", active: true }
  ],
  flats: [
    { id: 211, number: "211", floor: 2, status: "clean" },
    { id: 212, number: "212", floor: 2, status: "clean" },
    { id: 313, number: "313", floor: 3, status: "clean" }
  ],
  guests: [],
  reservations: [],
  minibarOrders: [],
  minibarInspections: [],
  notifications: [],
  auditLogs: [],
  settings: { baseUrl: "https://corpflats.com.br" }
};

fs.writeFileSync(tmpDbPath, JSON.stringify(initialSeedDb, null, 2));

const serverMod = await import("../artifacts/api-server/demo-server.mjs");
const { httpServer, db, setMinibarTestHooks } = serverMod;

const BASE_URL = `http://127.0.0.1:${TEST_PORT}`;

describe("Ajuste de Consumo Pago do Frigobar & WhatsApp de Retificação", () => {
  const waSent = [];
  const convLogged = [];

  before(async () => {
    if (!httpServer.listening) {
      await new Promise((resolve) => httpServer.once("listening", resolve));
    }
  });

  beforeEach(() => {
    waSent.length = 0;
    convLogged.length = 0;
    db.reservations = [];
    db.minibarOrders = [];
    db.minibarInspections = [];
    db.guests = [];
    db.minibarSettings = {
      ...(db.minibarSettings || {}),
      anservePin: "1234",
      autoNotifySofiaOnDiscrepancy: true
    };
    setMinibarTestHooks({
      sendZapiMessage: async (_cfg, payload) => {
        waSent.push(payload);
        return { success: true };
      },
      appendMessageToConversation: (_db, payload) => {
        convLogged.push(payload);
      }
    });
  });

  after(async () => {
    setMinibarTestHooks(null);
    try {
      if (typeof httpServer.closeAllConnections === "function") httpServer.closeAllConnections();
      await new Promise((resolve) => httpServer.close(() => resolve()));
    } catch (_) {}
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch (_) {}
    if (initialRealDbHash && fs.existsSync(REAL_DB_PATH)) {
      const finalHash = crypto.createHash("sha256").update(fs.readFileSync(REAL_DB_PATH)).digest("hex");
      assert.equal(finalHash, initialRealDbHash, "O banco real data/database.json não pode ser modificado!");
    }
    setTimeout(() => process.exit(0), 50).unref?.();
    setTimeout(() => process.exit(0), 250);
  });

  it("1. Sem mensagem anterior enviada ao hóspede: corrige o consumo no sistema e NÃO dispara WhatsApp", async () => {
    db.reservations.push({
      id: 9001,
      code: "RES-CORR-1",
      flatId: 211,
      flatNumber: "211",
      guestName: "Carlos SemMsg",
      guestPhone: "5511988881111",
      checkinDate: "2026-11-28",
      checkoutDate: "2026-12-02",
      status: "confirmed"
    });

    // Lançamento inicial com notifySofia: false (nenhuma mensagem enviada antes)
    // prod_cerveja_long_neck = R$ 20,00
    const resLaunch = await fetch(`${BASE_URL}/api/minibar/inspections`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-anserve-pin": "1234" },
      body: JSON.stringify({
        flatNumber: "211",
        reservationCode: "RES-CORR-1",
        isDailyLaunch: true,
        status: "lancamento_diario",
        launchDate: "2026-11-30",
        notifySofia: false,
        consumedItems: [{ productId: "prod_cerveja_long_neck", quantity: 2 }],
        restockedItems: [{ productId: "prod_cerveja_long_neck", quantity: 2, isCourtesy: false }]
      })
    });
    const launchData = await resLaunch.json();
    assert.equal(launchData.success, true);
    assert.equal(launchData.whatsappSofiaAlertSent, false);
    assert.equal(launchData.statement.totalLaunchedAmount, 40);

    // Corrige de 2x Cerveja Long Neck (R$ 40) para 1x Cerveja Long Neck (R$ 20)
    const resCorr = await fetch(`${BASE_URL}/api/minibar/inspections/consumption-correction`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-anserve-pin": "1234" },
      body: JSON.stringify({
        flatNumber: "211",
        reservationCode: "RES-CORR-1",
        launchDate: "2026-11-30",
        callerRole: "anserve_repositora",
        items: [{ productId: "prod_cerveja_long_neck", quantity: 1 }],
        reason: "Contagem ajustada"
      })
    });
    const corrData = await resCorr.json();
    assert.equal(corrData.success, true);
    assert.equal(corrData.hadPriorConsumptionWhatsapp, false);
    assert.equal(corrData.whatsappCorrectionSent, false);
    assert.equal(waSent.length, 0, "Não deve enviar WhatsApp se o hóspede nunca recebeu msg anterior");
    assert.equal(corrData.statement.totalLaunchedAmount, 20);
    assert.equal(corrData.statement.pendingBalance, 20);
  });

  it("2. Com mensagem anterior em estadia: corrige/troca item e envia WhatsApp mostrando Antes → Corrigido + novo total", async () => {
    db.reservations.push({
      id: 9002,
      code: "RES-CORR-2",
      flatId: 212,
      flatNumber: "212",
      guestName: "Mariana Hospedada",
      guestPhone: "5511977772222",
      checkinDate: "2026-11-28",
      checkoutDate: "2026-12-03",
      status: "confirmed"
    });

    db.minibarOrders.push({
      id: "ORD-MB-DIV-TEST2",
      flatNumber: "212",
      reservationId: 9002,
      reservationCode: "RES-CORR-2",
      guestName: "Mariana Hospedada",
      guestPhone: "5511977772222",
      launchDate: "2026-11-30",
      launchDateBr: "30/11/2026",
      items: [
        {
          productId: "prod_cerveja_long_neck",
          productName: "Cerveja Long Neck",
          quantity: 2,
          paidQuantity: 0,
          remainingQuantity: 2,
          unitPrice: 20,
          totalPrice: 40,
          launchDate: "2026-11-30",
          launchDateBr: "30/11/2026"
        }
      ],
      totalAmount: 40,
      remainingAmount: 40,
      paymentStatus: "pendente",
      paymentMethod: "pendente",
      source: "restocker_launch",
      createdAt: "2026-11-30T11:00:00.000Z"
    });
    db.minibarInspections.push({
      id: "INSP-MB-TEST2",
      flatNumber: "212",
      reservationId: 9002,
      reservationCode: "RES-CORR-2",
      launchDate: "2026-11-30",
      launchDateBr: "30/11/2026",
      isDailyLaunch: true,
      status: "lancamento_diario",
      hasDiscrepancy: true,
      discrepancyTotalAmount: 40,
      discrepancyItems: [{ productId: "prod_cerveja_long_neck", productName: "Cerveja Long Neck", quantity: 2, unitPrice: 20, totalPrice: 40 }],
      restockedItems: [{ productId: "prod_cerveja_long_neck", productName: "Cerveja Long Neck", quantity: 2, isCourtesy: false, unitCost: 9, totalCost: 18 }],
      whatsappSofiaAlertSent: true,
      postCheckoutNotificationType: "daily_summary",
      notifiedPhones: ["5511977772222"],
      whatsappMessagesSent: [{ phone: "5511977772222", type: "daily_summary", amount: 40 }],
      inspectedAt: "2026-11-30T11:00:00.000Z"
    });

    // Repositora corrige trocando 2x Cerveja Long Neck (R$ 40) por 1x Cerveja (R$ 20) + 1x Refrigerante (R$ 12) = R$ 32
    // Mesmo passando sendCorrectionWhatsApp: false, para repositora é obrigatório disparar quando já houve msg anterior!
    const resCorr = await fetch(`${BASE_URL}/api/minibar/inspections/consumption-correction`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-anserve-pin": "1234" },
      body: JSON.stringify({
        flatNumber: "212",
        reservationCode: "RES-CORR-2",
        launchDate: "2026-11-30",
        callerRole: "anserve_repositora",
        sendCorrectionWhatsApp: false,
        items: [
          { productId: "prod_cerveja_long_neck", quantity: 1 },
          { productId: "prod_refrigerante", quantity: 1 }
        ],
        reason: "Troca de item"
      })
    });
    const corrData = await resCorr.json();
    assert.equal(corrData.success, true);
    assert.equal(corrData.hadPriorConsumptionWhatsapp, true);
    assert.equal(corrData.whatsappCorrectionSent, true);
    assert.equal(corrData.statement.totalLaunchedAmount, 32);
    assert.equal(waSent.length, 1);
    assert.match(waSent[0].message, /Antes:.*2x Cerveja Long Neck \(R\$ 40\.00\)/);
    assert.match(waSent[0].message, /Corrigido para:.*1x Cerveja Long Neck \(R\$ 20\.00\), 1x Refrigerante \(R\$ 12\.00\)/);
    assert.match(waSent[0].message, /R\$ 32\.00/);
    assert.equal(convLogged.length, 1);
  });

  it("3. Zerar consumo pós-check-out (lançado no flat errado): cancela cobrança, limpa tag CRM e avisa R$ 0,00 no WhatsApp", async () => {
    db.guests.push({
      id: 501,
      name: "Roberto Checkout",
      phone: "5511966663333",
      tags: ["Pendência Frigobar"]
    });
    db.reservations.push({
      id: 9003,
      code: "RES-CORR-3",
      guestId: 501,
      flatId: 313,
      flatNumber: "313",
      guestName: "Roberto Checkout",
      guestPhone: "5511966663333",
      checkinDate: "2026-11-27",
      checkoutDate: "2026-11-30",
      checkoutDone: true,
      actualCheckoutAt: "2026-11-30T10:00:00.000Z",
      finalMinibarInspectionAt: "2026-11-30T10:15:00.000Z",
      status: "checked_out",
      minibarReminderState: {
        "1": { reminderCount: 2, lastSentAt: "2026-11-30T10:20:00.000Z", formalNoticeSentAt: "2026-11-30T10:20:00.000Z" }
      }
    });
    db.minibarOrders.push(
      {
        id: "ORD-MB-DIV-TEST3",
        flatNumber: "313",
        reservationId: 9003,
        reservationCode: "RES-CORR-3",
        guestName: "Roberto Checkout",
        guestPhone: "5511966663333",
        launchDate: "2026-11-30",
        launchDateBr: "30/11/2026",
        pixTxId: "TX_OLD_40",
        pixQrCode: "000201OLD",
        items: [
          {
            productId: "prod_cerveja_long_neck",
            productName: "Cerveja Long Neck",
            quantity: 2,
            paidQuantity: 0,
            remainingQuantity: 2,
            unitPrice: 20,
            totalPrice: 40
          }
        ],
        totalAmount: 40,
        remainingAmount: 40,
        paymentStatus: "pendente",
        paymentMethod: "pix",
        source: "anserve_discrepancy",
        createdAt: "2026-11-30T10:15:00.000Z"
      },
      {
        id: "ORD-MB-SPLIT-RES-CORR-3-G1",
        flatNumber: "313",
        reservationId: 9003,
        reservationCode: "RES-CORR-3",
        guestIndex: 1,
        isAutoSplitCheckoutOrder: true,
        settlesLaunchOrders: true,
        totalAmount: 40,
        paymentStatus: "pendente",
        paymentMethod: "pendente",
        items: [{ productId: "prod_cerveja_long_neck", productName: "Cerveja Long Neck", quantity: 2, unitPrice: 20, totalPrice: 40 }],
        createdAt: "2026-11-30T10:15:00.000Z"
      }
    );
    db.minibarInspections.push({
      id: "INSP-MB-TEST3",
      flatNumber: "313",
      reservationId: 9003,
      reservationCode: "RES-CORR-3",
      launchDate: "2026-11-30",
      launchDateBr: "30/11/2026",
      isFinalCheckoutInspection: true,
      status: "divergencia",
      hasDiscrepancy: true,
      discrepancyResolved: false,
      discrepancyTotalAmount: 40,
      whatsappSofiaAlertSent: true,
      postCheckoutNotificationType: "full_total",
      notifiedPhones: ["5511966663333"],
      whatsappMessagesSent: [{ phone: "5511966663333", amount: 40 }],
      inspectedAt: "2026-11-30T10:15:00.000Z"
    });

    const resZero = await fetch(`${BASE_URL}/api/minibar/inspections/consumption-correction`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        flatNumber: "313",
        reservationCode: "RES-CORR-3",
        launchDate: "2026-11-30",
        items: [],
        reason: "Lançado no flat errado"
      })
    });
    const zeroData = await resZero.json();
    assert.equal(zeroData.success, true);
    assert.equal(zeroData.statement.pendingBalance, 0);
    assert.equal(zeroData.statement.totalLaunchedAmount, 0);
    assert.equal(zeroData.whatsappCorrectionSent, true);
    assert.equal(waSent.length, 1);
    assert.match(waSent[0].message, /Saldo pendente atualizado: R\$ 0,00/);
    assert.match(waSent[0].message, /não há nenhum valor a pagar/);

    const launchOrd = db.minibarOrders.find((o) => o.id === "ORD-MB-DIV-TEST3");
    const splitOrd = db.minibarOrders.find((o) => o.id === "ORD-MB-SPLIT-RES-CORR-3-G1");
    assert.equal(launchOrd.paymentStatus, "cancelado");
    assert.equal(launchOrd.pixTxId, null);
    assert.ok(launchOrd.pixTxIdHistory.includes("TX_OLD_40"));
    assert.equal(splitOrd.paymentStatus, "cancelado");
    assert.equal(db.guests[0].tags.includes("Pendência Frigobar"), false);
  });

  it("4. Trava determinística (Q3): bloqueia redução abaixo da quantidade já paga (HTTP 422 PAID_ITEM_LOCKED), inclusive em item legado", async () => {
    db.reservations.push({
      id: 9004,
      code: "RES-CORR-4",
      flatId: 211,
      flatNumber: "211",
      guestName: "Fernanda Parcial",
      guestPhone: "5511955554444",
      checkinDate: "2026-11-28",
      checkoutDate: "2026-11-30",
      checkoutDone: true,
      status: "checked_out"
    });
    db.minibarOrders.push({
      id: "ORD-MB-DIV-TEST4",
      flatNumber: "211",
      reservationId: 9004,
      reservationCode: "RES-CORR-4",
      launchDate: "2026-11-30",
      launchDateBr: "30/11/2026",
      items: [
        {
          productId: "prod_legado_especial",
          productName: "Item Legado",
          quantity: 3,
          paidQuantity: 2,
          remainingQuantity: 1,
          unitPrice: 12,
          totalPrice: 36
        }
      ],
      totalAmount: 36,
      remainingAmount: 12,
      paymentStatus: "pendente",
      source: "restocker_launch"
    });

    // Tentar reduzir para 1 (abaixo das 2 já pagas) -> deve bloquear com 422
    const resBlocked = await fetch(`${BASE_URL}/api/minibar/inspections/consumption-correction`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        flatNumber: "211",
        reservationCode: "RES-CORR-4",
        launchDate: "2026-11-30",
        items: [{ productId: "prod_legado_especial", quantity: 1 }]
      })
    });
    const blockedData = await resBlocked.json();
    assert.equal(resBlocked.status, 422);
    assert.equal(blockedData.code, "PAID_ITEM_LOCKED");

    // Reduzir para exatamente 2 (mantendo as 2 pagas e zerando a 1 pendente) -> deve permitir!
    const resAllowed = await fetch(`${BASE_URL}/api/minibar/inspections/consumption-correction`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        flatNumber: "211",
        reservationCode: "RES-CORR-4",
        launchDate: "2026-11-30",
        items: [{ productId: "prod_legado_especial", quantity: 2 }]
      })
    });
    const allowedData = await resAllowed.json();
    assert.equal(resAllowed.status, 200);
    assert.equal(allowedData.success, true);
    assert.equal(allowedData.statement.pendingBalance, 0);
  });
});
