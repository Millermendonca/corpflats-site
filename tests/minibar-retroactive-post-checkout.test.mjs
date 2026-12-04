/**
 * Targeted Isolated Test — Lançamento Retroativo Pós-Checkout de Frigobar
 * File: tests/minibar-retroactive-post-checkout.test.mjs
 *
 * Strictly isolated:
 * - Ephemeral port 59891, temporary DATA_FILE in os.tmpdir(), DATABASE_URL removed, zero real Z-API calls.
 * - Verifies data/database.json remains 100% untouched.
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

const TEST_PORT = 59891;
process.env.NODE_ENV = "test";
process.env.PORT = String(TEST_PORT);
delete process.env.DATABASE_URL;

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "mb-retro-checkout-"));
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
const threeDaysAgoStr = getBrlDateOffset(-3);
const fiveDaysAgoStr = getBrlDateOffset(-5);
const twentyDaysAgoStr = getBrlDateOffset(-20);
const twentyTwoDaysAgoStr = getBrlDateOffset(-22);
const tomorrowStr = getBrlDateOffset(1);

const initialMockData = {
  settings: {
    checkinTime: "15:00",
    checkoutTime: "11:00"
  },
  users: [
    { id: 1, username: "admin", role: "admin", name: "Admin Teste", active: true },
    { id: 20, username: "repositora", role: "anserve_repositora", name: "Maria Repositora", pin: "1234", active: true }
  ],
  flats: [
    { id: 1, number: "605", colName: "Flat 605", active: true },
    { id: 2, number: "712", colName: "Flat 712", active: true },
    { id: 3, number: "904", colName: "Flat 904", active: true }
  ],
  reservations: [
    // Flat 605: Hóspede ATUAL (ocupado hoje!)
    {
      id: 6001,
      code: "RES-605-ATUAL",
      guestName: "João Hóspede Atual",
      guestPhone: "22999000001",
      flatId: 1,
      flatNumber: "605",
      checkinDate: yesterdayStr,
      checkoutDate: tomorrowStr,
      status: "confirmed",
      numGuests: 1
    },
    // Flat 605: Reserva que já fez check-out ONTEM e NUNCA teve conferência pós-checkout
    {
      id: 6002,
      code: "RES-605-ONTEM",
      guestName: "Mariana Silva",
      guestPhone: "22999000002",
      flatId: 1,
      flatNumber: "605",
      checkinDate: threeDaysAgoStr,
      checkoutDate: yesterdayStr,
      status: "completed",
      checkoutDone: true,
      numGuests: 1
    },
    // Flat 712: Reserva que saiu há 3 dias e JÁ PAGOU consumo anterior (para testar mensagem complementar!)
    {
      id: 7001,
      code: "RES-712-PAGO",
      guestName: "Carlos Eduardo",
      guestPhone: "22999000003",
      flatId: 2,
      flatNumber: "712",
      checkinDate: fiveDaysAgoStr,
      checkoutDate: threeDaysAgoStr,
      status: "completed",
      checkoutDone: true,
      finalMinibarInspectionAt: `${threeDaysAgoStr}T14:00:00.000Z`,
      numGuests: 1
    },
    // Flat 904: Reserva antiga (saiu há 20 dias -> bloqueada p/ repositora, liberada p/ Admin/Gestor + entra em Cobranças!)
    {
      id: 9001,
      code: "RES-904-ANTIGA",
      guestName: "Fernanda Antiga",
      guestPhone: "22999000004",
      flatId: 3,
      flatNumber: "904",
      checkinDate: twentyTwoDaysAgoStr,
      checkoutDate: twentyDaysAgoStr,
      status: "completed",
      checkoutDone: true,
      numGuests: 1
    },
    // Flat 712: Reserva faturada que saiu ontem e já teve conferência anterior
    {
      id: 7002,
      code: "RES-712-FAT",
      guestName: "Empresa Corp",
      guestPhone: "22999000005",
      flatId: 2,
      flatNumber: "712",
      checkinDate: threeDaysAgoStr,
      checkoutDate: yesterdayStr,
      status: "completed",
      checkoutDone: true,
      finalMinibarInspectionAt: `${yesterdayStr}T15:00:00.000Z`,
      isFaturadoBoleto: true,
      paymentMethod: "faturado_boleto",
      isConsumptionFaturado: true,
      numGuests: 1
    }
  ],
  minibarOrders: [
    // Pedido já pago anteriormente em RES-712-PAGO (R$ 12,00)
    {
      id: "ORD-MB-PAID-712",
      flatNumber: "712",
      reservationId: 7001,
      reservationCode: "RES-712-PAGO",
      guestIndex: 1,
      guestName: "Carlos Eduardo",
      guestPhone: "22999000003",
      launchDate: threeDaysAgoStr,
      items: [{ productId: "prod_refrigerante", productName: "Refrigerante Lata 350ml", quantity: 1, unitPrice: 12, totalPrice: 12 }],
      totalAmount: 12,
      remainingAmount: 0,
      paymentMethod: "pix",
      paymentStatus: "pago",
      paidAt: `${threeDaysAgoStr}T15:00:00.000Z`,
      source: "restocker_launch",
      createdAt: `${threeDaysAgoStr}T14:00:00.000Z`,
      updatedAt: `${threeDaysAgoStr}T15:00:00.000Z`
    }
  ],
  minibarInspections: []
};

fs.writeFileSync(tmpDbPath, JSON.stringify(initialMockData, null, 2));

const BASE_URL = `http://127.0.0.1:${TEST_PORT}`;
let httpServerRef = null;

before(async () => {
  const mod = await import("../artifacts/api-server/demo-server.mjs");
  httpServerRef = mod.httpServer || mod.server || null;
  if (mod.db) {
    mod.db.reservations = JSON.parse(JSON.stringify(initialMockData.reservations));
    mod.db.minibarOrders = JSON.parse(JSON.stringify(initialMockData.minibarOrders));
    mod.db.minibarInspections = [];
    mod.db.cleaningRequests = [];
  }
  for (let i = 0; i < 40; i++) {
    try {
      const r = await fetch(`${BASE_URL}/api/minibar/products`);
      if (r.ok) break;
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
});

after(() => {
  if (httpServerRef && typeof httpServerRef.close === "function") {
    httpServerRef.close();
  }
  try {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  } catch {}
  const finalRealDbHash = crypto.createHash("sha256").update(fs.readFileSync(REAL_DB_PATH)).digest("hex");
  assert.strictEqual(finalRealDbHash, initialRealDbHash, "data/database.json real NÃO pode ser modificado pelo teste");
  setTimeout(() => process.exit(0), 50);
});

describe("Lançamento Retroativo Pós-Checkout de Frigobar", () => {
  it("1. Lista reservas finalizadas respeitando janela por perfil (7d repositora vs amplo admin/gestor) e filtro por data/hóspede", async () => {
    // Admin sem filtro de data: vê 30 dias recentes (exclui RES-605-ATUAL que não saiu!)
    const adminRes = await fetch(`${BASE_URL}/api/minibar/inspections/departed-reservations`);
    assert.strictEqual(adminRes.status, 200);
    const adminData = await adminRes.json();
    assert.strictEqual(adminData.success, true);
    assert.strictEqual(adminData.isManager, true);
    assert.strictEqual(adminData.maxLookbackDays, null);
    const adminCodes = adminData.reservations.map((r) => r.code);
    assert.ok(adminCodes.includes("RES-605-ONTEM"));
    assert.ok(adminCodes.includes("RES-712-PAGO"));
    assert.ok(adminCodes.includes("RES-904-ANTIGA"));
    assert.ok(!adminCodes.includes("RES-605-ATUAL"), "Reserva em hospedagem atual não deve entrar na lista pós-checkout");

    // Filtro por data (yesterdayStr): destaca quem fez check-out nesta data
    const byDateRes = await fetch(
      `${BASE_URL}/api/minibar/inspections/departed-reservations?date=${yesterdayStr}`
    );
    const byDateData = await byDateRes.json();
    assert.ok(byDateData.reservations.some((r) => r.code === "RES-605-ONTEM" && r.isCheckoutOnSelectedDate === true));
    assert.ok(!byDateData.reservations.some((r) => r.code === "RES-712-PAGO"));

    // Busca por nome/código
    const byGuestRes = await fetch(
      `${BASE_URL}/api/minibar/inspections/departed-reservations?q=Mariana`
    );
    const byGuestData = await byGuestRes.json();
    assert.strictEqual(byGuestData.reservations.length, 1);
    assert.strictEqual(byGuestData.reservations[0].code, "RES-605-ONTEM");

    // Repositora: limitada estritamente aos últimos 7 dias (RES-904-ANTIGA de 20d atrás NÃO aparece)
    const repoRes = await fetch(`${BASE_URL}/api/minibar/inspections/departed-reservations`, {
      headers: { "x-test-role": "anserve_repositora" }
    });
    const repoData = await repoRes.json();
    assert.strictEqual(repoData.isManager, false);
    assert.strictEqual(repoData.maxLookbackDays, 7);
    const repoCodes = repoData.reservations.map((r) => r.code);
    assert.ok(repoCodes.includes("RES-605-ONTEM"));
    assert.ok(!repoCodes.includes("RES-904-ANTIGA"), "Repositora não deve listar check-out com mais de 7 dias");

    // Repositora filtrando data fora da janela de 7 dias
    const repoOldDateRes = await fetch(
      `${BASE_URL}/api/minibar/inspections/departed-reservations?date=${twentyDaysAgoStr}`,
      { headers: { "x-test-role": "anserve_repositora" } }
    );
    const repoOldDateData = await repoOldDateRes.json();
    assert.strictEqual(repoOldDateData.dateFilterOutOfWindow, true);
    assert.strictEqual(repoOldDateData.reservations.length, 0);
  });

  it("2. Bloqueia repositora > 7 dias (403) e reserva ainda em hospedagem (422)", async () => {
    const blockedOld = await fetch(`${BASE_URL}/api/minibar/inspections`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-test-role": "anserve_repositora" },
      body: JSON.stringify({
        flatNumber: "904",
        reservationCode: "RES-904-ANTIGA",
        isRetroactivePostCheckout: true,
        launchDate: twentyDaysAgoStr,
        consumedItems: [{ productId: "prod_refrigerante", quantity: 1 }]
      })
    });
    assert.strictEqual(blockedOld.status, 403);
    const blockedOldData = await blockedOld.json();
    assert.strictEqual(blockedOldData.code, "RETROACTIVE_WINDOW_EXCEEDED");

    const blockedActive = await fetch(`${BASE_URL}/api/minibar/inspections`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        flatNumber: "605",
        reservationCode: "RES-605-ATUAL",
        isRetroactivePostCheckout: true,
        launchDate: todayStr,
        consumedItems: [{ productId: "prod_refrigerante", quantity: 1 }]
      })
    });
    assert.strictEqual(blockedActive.status, 422);
    const blockedActiveData = await blockedActive.json();
    assert.strictEqual(blockedActiveData.code, "RESERVATION_NOT_CHECKED_OUT");
  });

  it("3. Primeiro lançamento pós-checkout retroativo envia fechamento padrão no WhatsApp e NÃO marca o flat de hoje como Conferido Hoje", async () => {
    const res = await fetch(`${BASE_URL}/api/minibar/inspections`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        flatNumber: "605",
        reservationCode: "RES-605-ONTEM",
        isRetroactivePostCheckout: true,
        isFinalCheckoutInspection: true,
        isDailyLaunch: true,
        launchDate: yesterdayStr,
        inspectedBy: "Maria Repositora",
        consumedItems: [{ productId: "prod_refrigerante", quantity: 1 }],
        welcomeKitConsumption: { waterCups: 1, mendoratoPeanuts: 0 }
      })
    });
    assert.strictEqual(res.status, 200);
    const data = await res.json();
    assert.strictEqual(data.success, true);
    assert.strictEqual(data.launchDate, yesterdayStr);
    assert.strictEqual(data.inspection.isRetroactivePostCheckout, true);
    assert.strictEqual(data.whatsappSofiaAlertSent, true);
    assert.strictEqual(data.postCheckoutNotificationType, "full_total");
    assert.strictEqual(data.statement.pendingBalance, 12);
    assert.strictEqual(data.statement.welcomeKitSummary.waterCupsConsumed, 1);

    // Verifica que Flat 605 (hoje ocupado por RES-605-ATUAL) NÃO foi marcado como conferido hoje nem recebeu a cobrança!
    const flatsRes = await fetch(`${BASE_URL}/api/minibar/inspections/flats-status`);
    const flatsData = await flatsRes.json();
    const f605 = flatsData.flats.find((f) => f.flatNumber === "605");
    assert.strictEqual(f605.currentReservation.code, "RES-605-ATUAL");
    assert.strictEqual(f605.hasRealInspectionToday, false, "Lançamento retroativo NÃO deve marcar flat de hoje como conferido");
    assert.strictEqual(f605.totalLaunchedAmount, 0, "Consumo retroativo não pode cair no hóspede atual do flat");
  });

  it("4. Lançamento complementar em reserva que JÁ pagou antes envia mensagem educada de revisão complementar cobrando apenas o novo saldo", async () => {
    const res = await fetch(`${BASE_URL}/api/minibar/inspections`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        flatNumber: "712",
        reservationCode: "RES-712-PAGO",
        isRetroactivePostCheckout: true,
        isFinalCheckoutInspection: true,
        isDailyLaunch: true,
        launchDate: threeDaysAgoStr,
        inspectedBy: "Admin Teste",
        consumedItems: [{ productId: "prod_refrigerante", quantity: 1 }]
      })
    });
    assert.strictEqual(res.status, 200);
    const data = await res.json();
    assert.strictEqual(data.success, true);
    assert.strictEqual(data.whatsappSofiaAlertSent, true);
    assert.strictEqual(data.postCheckoutNotificationType, "retroactive_complement_update");
    assert.strictEqual(data.statement.totalPaidAmount, 12);
    assert.strictEqual(data.statement.pendingBalance, 12);
    assert.ok(
      data.whatsappMessagesSent[0]?.message?.includes("revisão complementar"),
      "Mensagem deve usar tom educado de revisão complementar pós-checkout"
    );
    assert.ok(
      data.whatsappMessagesSent[0]?.message?.includes("R$ 12.00"),
      "Mensagem deve informar o saldo pendente correto"
    );
  });

  it("5. Lançamento retroativo APENAS de cortesia atualiza estoque/repasse sem enviar WhatsApp (mesmo se houver saldo pendente antigo)", async () => {
    const res = await fetch(`${BASE_URL}/api/minibar/inspections`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        flatNumber: "712",
        reservationCode: "RES-712-PAGO",
        isRetroactivePostCheckout: true,
        isFinalCheckoutInspection: true,
        isDailyLaunch: true,
        launchDate: threeDaysAgoStr,
        inspectedBy: "Admin Teste",
        consumedItems: [],
        welcomeKitConsumption: { waterCups: 2, mendoratoPeanuts: 1 }
      })
    });
    assert.strictEqual(res.status, 200);
    const data = await res.json();
    assert.strictEqual(data.success, true);
    assert.strictEqual(data.whatsappSofiaAlertSent, false, "Apenas cortesia retroativa NÃO pode enviar WhatsApp");
    assert.strictEqual(data.statement.welcomeKitSummary.waterCupsConsumed, 2);
    assert.strictEqual(data.statement.welcomeKitSummary.peanutsConsumed, 1);
  });

  it("6. Lançamento retroativo em reserva antiga (>15d) por Admin entra automaticamente no painel de Cobranças e respeita Consumo Faturado", async () => {
    const resOld = await fetch(`${BASE_URL}/api/minibar/inspections`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        flatNumber: "904",
        reservationCode: "RES-904-ANTIGA",
        isRetroactivePostCheckout: true,
        isFinalCheckoutInspection: true,
        isDailyLaunch: true,
        launchDate: twentyDaysAgoStr,
        inspectedBy: "Admin Teste",
        consumedItems: [{ productId: "prod_refrigerante", quantity: 2 }]
      })
    });
    assert.strictEqual(resOld.status, 200);
    const oldData = await resOld.json();
    assert.strictEqual(oldData.whatsappSofiaAlertSent, true);
    assert.strictEqual(oldData.statement.pendingBalance, 24);

    // Deve entrar no painel de Cobranças mesmo tendo check-out há 20 dias (> lookback 15d)
    const collRes = await fetch(`${BASE_URL}/api/minibar/collections/overview`);
    const collData = await collRes.json();
    assert.ok(
      (collData.pendingTargets || []).some((t) => t.reservationCode === "RES-904-ANTIGA"),
      "Lançamento retroativo recente em reserva antiga deve aparecer em Cobranças"
    );

    // Reserva Consumo Faturado -> informativo sem link de pagamento individual
    const resFat = await fetch(`${BASE_URL}/api/minibar/inspections`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        flatNumber: "712",
        reservationCode: "RES-712-FAT",
        isRetroactivePostCheckout: true,
        isFinalCheckoutInspection: true,
        isDailyLaunch: true,
        launchDate: yesterdayStr,
        inspectedBy: "Admin Teste",
        consumedItems: [{ productId: "prod_refrigerante", quantity: 1 }]
      })
    });
    assert.strictEqual(resFat.status, 200);
    const fatData = await resFat.json();
    assert.strictEqual(fatData.whatsappSofiaAlertSent, true);
    assert.strictEqual(fatData.postCheckoutNotificationType, "retroactive_faturado_update");
    assert.strictEqual(fatData.whatsappMessagesSent[0]?.paymentUrl, null);
  });

  it("7. Verifica integração dos componentes de UI (App da Repositora, Gestão de Frigobar e Histórico de Passagens)", () => {
    const restockUi = fs.readFileSync(
      path.join(ROOT_DIR, "artifacts/limpeza/src/pages/anserve-restock.tsx"),
      "utf8"
    );
    const adminUi = fs.readFileSync(
      path.join(ROOT_DIR, "artifacts/limpeza/src/pages/minibar-admin.tsx"),
      "utf8"
    );
    const dialogUi = fs.readFileSync(
      path.join(ROOT_DIR, "artifacts/limpeza/src/components/minibar/minibar-retroactive-launch-dialog.tsx"),
      "utf8"
    );
    const inspectionsTabUi = fs.readFileSync(
      path.join(ROOT_DIR, "artifacts/limpeza/src/components/minibar/minibar-inspections-tab.tsx"),
      "utf8"
    );

    assert.match(restockUi, /MinibarRetroactiveLaunchDialog/);
    assert.match(restockUi, /Lançar Pós-Checkout/);
    assert.match(restockUi, /Lançar p\/ reserva que já saiu/);
    assert.match(adminUi, /MinibarRetroactiveLaunchDialog/);
    assert.match(adminUi, /Lançar Pós-Checkout/);
    assert.match(dialogUi, /departed-reservations/);
    assert.match(dialogUi, /isRetroactivePostCheckout:\s*true/);
    assert.match(inspectionsTabUi, /Pós-Checkout Retroativo/);
  });
});
