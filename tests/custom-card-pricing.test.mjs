/**
 * Targeted Test Suite: Custom Card Pricing (Valor Exato no Cartão & Sem Acréscimo)
 *
 * Run ONLY via:
 *   node --test tests/custom-card-pricing.test.mjs
 */

import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawn, execSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import {
  computeCardAmountFromPix,
  normalizeCardPricingMode,
  resolveReservationCardPricing,
  applyCustomCardPricingToReservation,
  proratePackageCardPricing,
  sanitizeCardDiscountLabelsInText,
  resolveWhatsAppTags,
  buildRequesterFinancialAndBillingSummary,
} from "../artifacts/api-server/zapi-service.mjs";

import {
  computePackageSummary,
  settlePackagePaymentAtomically,
} from "../artifacts/api-server/package-reservations-service.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, "..");

const TEST_PORT = 4197;
const BASE_URL = `http://127.0.0.1:${TEST_PORT}`;
const isolatedDbPath = path.join(rootDir, `data/test-custom-card-pricing-${Date.now()}.json`);
const isolatedAuditPath = path.join(rootDir, `data/test-custom-card-audit-${Date.now()}.jsonl`);

let serverProcess = null;

function killProcessTree(pid) {
  if (!pid) return;
  try {
    if (process.platform === "win32") {
      execSync(`taskkill /F /T /PID ${pid}`, { stdio: "ignore" });
    } else {
      process.kill(pid, "SIGTERM");
    }
  } catch (_) {}
}

async function startIsolatedServer() {
  const proc = spawn("node", ["artifacts/api-server/demo-server.mjs"], {
    cwd: rootDir,
    env: {
      ...process.env,
      PORT: String(TEST_PORT),
      DATA_FILE: isolatedDbPath,
      DATABASE_FILE: isolatedDbPath,
      AUDIT_LOG_FILE: isolatedAuditPath,
      NODE_ENV: "test",
      DATABASE_URL: "",
      ZAPI_INSTANCE_ID: "",
      ZAPI_TOKEN: "",
      ZAPI_CLIENT_TOKEN: "",
      MERCADOPAGO_ACCESS_TOKEN: "",
      INTER_CLIENT_ID: "",
      INTER_CLIENT_SECRET: "",
    },
    stdio: "pipe",
  });

  let ready = false;
  let stderrBuf = "";
  proc.stderr?.on("data", (chunk) => {
    stderrBuf += String(chunk);
  });

  for (let i = 0; i < 60; i++) {
    try {
      const res = await fetch(`${BASE_URL}/api/system/version`);
      if (res.ok) {
        ready = true;
        break;
      }
    } catch (_) {}
    await new Promise((r) => setTimeout(r, 200));
  }

  if (!ready) {
    killProcessTree(proc.pid);
    throw new Error(`Isolated test server failed to start on ${TEST_PORT}. stderr=${stderrBuf.slice(0, 600)}`);
  }

  return proc;
}

describe("1. Canonical Card Pricing Engine (Unit Tests)", () => {
  it("1.1 normalizeCardPricingMode handles all valid and legacy inputs", () => {
    assert.equal(normalizeCardPricingMode("auto", null, false), "auto");
    assert.equal(normalizeCardPricingMode("same_as_pix", null, false), "same_as_pix");
    assert.equal(normalizeCardPricingMode(undefined, null, true), "same_as_pix");
    assert.equal(normalizeCardPricingMode("custom", 310, false), "custom");
    assert.equal(normalizeCardPricingMode("custom", 0, false), "auto");
    assert.equal(normalizeCardPricingMode("custom", null, false), "auto");
    assert.equal(normalizeCardPricingMode(undefined, 285.5, false), "custom");
  });

  it("1.2 resolveReservationCardPricing handles auto, same_as_pix, custom (> / = / < PIX), and partial payments", () => {
    // Auto (+5%)
    const rAuto = resolveReservationCardPricing({ totalAmount: 300, paidAmount: 0 });
    assert.equal(rAuto.cardPricingMode, "auto");
    assert.equal(rAuto.cardTotalAmount, 315);
    assert.equal(rAuto.cardPendingAmount, 315);
    assert.equal(rAuto.hasPixDiscount, true);
    assert.equal(rAuto.isStandardMarkup, true);
    assert.equal(rAuto.isCustomCardPricing, false);

    // Same as PIX (0% surcharge)
    const rSame = resolveReservationCardPricing({
      totalAmount: 300,
      paidAmount: 0,
      cardPricingMode: "same_as_pix",
      ignoreCardSurcharge: true,
    });
    assert.equal(rSame.cardPricingMode, "same_as_pix");
    assert.equal(rSame.cardTotalAmount, 300);
    assert.equal(rSame.cardPendingAmount, 300);
    assert.equal(rSame.hasPixDiscount, false);
    assert.equal(rSame.isStandardMarkup, false);
    assert.equal(rSame.isCustomCardPricing, true);

    // Custom > PIX (non-5% markup: R$ 310 vs R$ 300)
    const rCustomHigh = resolveReservationCardPricing({
      totalAmount: 300,
      paidAmount: 0,
      cardPricingMode: "custom",
      customCardAmount: 310,
    });
    assert.equal(rCustomHigh.cardTotalAmount, 310);
    assert.equal(rCustomHigh.cardPendingAmount, 310);
    assert.equal(rCustomHigh.hasPixDiscount, true);
    assert.equal(rCustomHigh.isStandardMarkup, false);
    assert.equal(rCustomHigh.isCustomCardPricing, true);

    // Custom === PIX
    const rCustomEq = resolveReservationCardPricing({
      totalAmount: 300,
      paidAmount: 0,
      cardPricingMode: "custom",
      customCardAmount: 300,
    });
    assert.equal(rCustomEq.cardTotalAmount, 300);
    assert.equal(rCustomEq.cardPendingAmount, 300);
    assert.equal(rCustomEq.hasPixDiscount, false);
    assert.equal(rCustomEq.isStandardMarkup, false);

    // Custom < PIX
    const rCustomLow = resolveReservationCardPricing({
      totalAmount: 300,
      paidAmount: 0,
      cardPricingMode: "custom",
      customCardAmount: 285,
    });
    assert.equal(rCustomLow.cardTotalAmount, 285);
    assert.equal(rCustomLow.cardPendingAmount, 285);
    assert.equal(rCustomLow.hasPixDiscount, false);
    assert.equal(rCustomLow.isStandardMarkup, false);

    // Partial payment: total 500, paid 200 (pending 300), customCardAmount 520 => cardPending 320
    const rPartial = resolveReservationCardPricing({
      totalAmount: 500,
      paidAmount: 200,
      cardPricingMode: "custom",
      customCardAmount: 520,
    });
    assert.equal(rPartial.cardTotalAmount, 520);
    assert.equal(rPartial.cardPendingAmount, 320);
    assert.equal(rPartial.hasPixDiscount, true);
    assert.equal(rPartial.isStandardMarkup, false);
  });

  it("1.3 applyCustomCardPricingToReservation preserves existing custom pricing when preserveExisting=true", () => {
    const resObj = { totalAmount: 400, paidAmount: 0 };
    applyCustomCardPricingToReservation(resObj, { cardPricingMode: "custom", customCardAmount: 410 });
    assert.equal(resObj.cardPricingMode, "custom");
    assert.equal(resObj.customCardAmount, 410);
    assert.equal(resObj.cardTotalAmount, 410);
    assert.equal(resObj.ignoreCardSurcharge, false);

    // Editing without card fields must preserve customCardAmount
    applyCustomCardPricingToReservation(resObj, { notes: "only notes updated" }, { preserveExisting: true });
    assert.equal(resObj.cardPricingMode, "custom");
    assert.equal(resObj.customCardAmount, 410);
    assert.equal(resObj.cardTotalAmount, 410);

    // Switching to auto must clear customCardAmount and recompute +5%
    applyCustomCardPricingToReservation(resObj, { cardPricingMode: "auto" }, { preserveExisting: true });
    assert.equal(resObj.cardPricingMode, "auto");
    assert.equal(resObj.customCardAmount, null);
    assert.equal(resObj.ignoreCardSurcharge, false);
    assert.equal(resObj.cardTotalAmount, 420);
  });

  it("1.4 proratePackageCardPricing distributes custom card amounts across flats with cent accuracy", () => {
    const flats = [
      { id: 1, code: "RES-A", totalAmount: 300, paidAmount: 0, status: "pre_reserva" },
      { id: 2, code: "RES-B", totalAmount: 200, paidAmount: 0, status: "pre_reserva" },
      { id: 3, code: "RES-C", totalAmount: 200, paidAmount: 0, status: "pre_reserva" },
    ];
    const result = proratePackageCardPricing(flats, { cardPricingMode: "custom", customCardAmount: 710 });
    assert.equal(result.cardPricingMode, "custom");
    assert.equal(result.customCardAmount, 710);
    const sum = Math.round(flats.reduce((s, r) => s + r.cardTotalAmount, 0) * 100) / 100;
    assert.equal(sum, 710);
    assert.ok(flats.every((r) => r.packageCustomCardAmount === 710 && r.cardPricingMode === "custom"));

    const sameResult = proratePackageCardPricing(flats, { cardPricingMode: "same_as_pix" });
    assert.equal(sameResult.cardPricingMode, "same_as_pix");
    assert.equal(sameResult.cardTotalAmount, 700);
    assert.equal(flats[0].cardTotalAmount, 300);
    assert.equal(flats[1].cardTotalAmount, 200);
    assert.equal(flats[2].cardTotalAmount, 200);
  });

  it("1.5 resolveWhatsAppTags & sanitizeCardDiscountLabelsInText render exact card values without misleading (-5%)", () => {
    const template =
      "• Valor no Cartão de Crédito (+5%): *{{valor_cartao}}*\n• Valor com Desconto no PIX (-5%): *{{valor_pix}}*";

    // Auto (+5%) keeps -5% / +5%
    const autoRendered = resolveWhatsAppTags(template, {
      code: "RES-AUTO",
      guestName: "João",
      flatNumber: "101",
      checkinDate: "2026-12-20",
      checkoutDate: "2026-12-21",
      totalAmount: 300,
      paidAmount: 0,
    });
    assert.match(autoRendered, /315,00/);
    assert.match(autoRendered, /300,00/);
    assert.match(autoRendered, /-5%/);

    // Same as PIX removes (-5%), (+5%), and "com Desconto"
    const sameRendered = resolveWhatsAppTags(template, {
      code: "RES-SAME",
      guestName: "João",
      flatNumber: "101",
      checkinDate: "2026-12-20",
      checkoutDate: "2026-12-21",
      totalAmount: 300,
      paidAmount: 0,
      cardPricingMode: "same_as_pix",
      ignoreCardSurcharge: true,
    });
    assert.doesNotMatch(sameRendered, /315,00/);
    assert.doesNotMatch(sameRendered, /-5%|\+5%/);
    assert.doesNotMatch(sameRendered, /com Desconto/i);
    assert.match(sameRendered, /Valor no PIX:\s*\*R\$\s*300,00\*/);

    // Custom > PIX (310 vs 300): removes (-5%) and (+5%), keeps "Valor com Desconto no PIX"
    const customHighRendered = resolveWhatsAppTags(template, {
      code: "RES-CUSTOM-H",
      guestName: "João",
      flatNumber: "101",
      checkinDate: "2026-12-20",
      checkoutDate: "2026-12-21",
      totalAmount: 300,
      paidAmount: 0,
      cardPricingMode: "custom",
      customCardAmount: 310,
    });
    assert.match(customHighRendered, /310,00/);
    assert.match(customHighRendered, /300,00/);
    assert.doesNotMatch(customHighRendered, /-5%|\+5%/);
    assert.match(customHighRendered, /Valor com Desconto no PIX/i);

    // Requester financial summary respects custom card pricing too
    const reqSumText = buildRequesterFinancialAndBillingSummary({
      code: "RES-REQ",
      totalAmount: 300,
      paidAmount: 0,
      cardPricingMode: "custom",
      customCardAmount: 312,
    });
    assert.match(reqSumText, /312,00 no Cartão/);
    assert.match(reqSumText, /300,00 no PIX/);
    assert.doesNotMatch(reqSumText, /-5%/);

    // Direct helper check for custom < PIX
    const sanitizedLow = sanitizeCardDiscountLabelsInText(
      "Valor com Desconto no PIX (-5%): R$ 300,00 • Cartão (+5%): R$ 285,00",
      { hasPixDiscount: false, isStandardMarkup: false }
    );
    assert.doesNotMatch(sanitizedLow, /-5%|\+5%|com Desconto/i);
  });

  it("1.6 settlePackagePaymentAtomically settles custom-card packages cleanly even when custom card < PIX", async () => {
    const mockDb = {
      reservations: [
        {
          id: 10,
          code: "RES-P1",
          packageId: "PKG-TEST01",
          packageCode: "PKG-TEST01",
          flatNumber: "101",
          status: "pre_reserva",
          paymentStatus: "pendente",
          totalAmount: 300,
          paidAmount: 0,
          payments: [],
        },
        {
          id: 11,
          code: "RES-P2",
          packageId: "PKG-TEST01",
          packageCode: "PKG-TEST01",
          flatNumber: "102",
          status: "pre_reserva",
          paymentStatus: "pendente",
          totalAmount: 300,
          paidAmount: 0,
          payments: [],
        },
      ],
    };

    proratePackageCardPricing(mockDb.reservations, { cardPricingMode: "custom", customCardAmount: 580 });
    const summaryBefore = computePackageSummary(mockDb, "PKG-TEST01", { computeCardAmountFromPix });
    assert.equal(summaryBefore.totalAmount, 600);
    assert.equal(summaryBefore.cardTotalAmount, 580);
    assert.equal(summaryBefore.cardPendingAmount, 580);
    assert.equal(summaryBefore.hasPixDiscount, false);
    assert.equal(summaryBefore.isStandardMarkup, false);

    const settled = await settlePackagePaymentAtomically(
      mockDb,
      "PKG-TEST01",
      {
        amount: 580,
        method: "cartao_credito",
        gateway: "mercadopago",
        mpPaymentId: "MP-CUSTOM-580",
      },
      { computeCardAmountFromPix, suppressExternalSend: true }
    );
    assert.equal(settled.packageCode, "PKG-TEST01");
    assert.equal(settled.settledReservations.length, 2);
    assert.equal(settled.summary.isPaid, true);
    assert.equal(mockDb.reservations[0].paymentStatus, "pago_total");
    assert.equal(mockDb.reservations[1].paymentStatus, "pago_total");
    assert.equal(mockDb.reservations[0].status, "confirmada");
    assert.equal(mockDb.reservations[1].status, "confirmada");
    assert.equal(mockDb.reservations[0].basePixTotalAmount, 300);
    assert.equal(mockDb.reservations[1].basePixTotalAmount, 300);
    const totalSettled = Math.round((mockDb.reservations[0].paidAmount + mockDb.reservations[1].paidAmount) * 100) / 100;
    assert.equal(totalSettled, 580);
  });
});

describe("2. Twin-Server Parity for Modified Runtime Files", () => {
  for (const rel of [
    "zapi-service.mjs",
    "package-reservations-service.mjs",
    "demo-server.mjs",
    "agent-architecture.mjs",
  ]) {
    it(`2.x ${rel} matches SHA-256 between artifacts/api-server/ and scripts/`, () => {
      const a = crypto.createHash("sha256").update(fs.readFileSync(path.join(rootDir, "artifacts/api-server", rel))).digest("hex");
      const b = crypto.createHash("sha256").update(fs.readFileSync(path.join(rootDir, "scripts", rel))).digest("hex");
      assert.equal(a, b, `${rel} must be identical across artifacts/api-server and scripts`);
    });
  }
});

describe("3. End-to-End HTTP Integration (Single Reservation, Existing Edit, Restart Integrity & Packages)", () => {
  let adminCookie = "";
  let createdSingleId = null;
  let createdSingleCode = null;
  let createdPkgCode = null;
  let createdPkgToken = "";

  before(async () => {
    const cleanDb = {
      users: [],
      flats: [
        { id: 1, number: "101", name: "Flat 101", status: "disponivel", active: true, defaultDailyRate: 300 },
        { id: 2, number: "102", name: "Flat 102", status: "disponivel", active: true, defaultDailyRate: 200 },
      ],
      guests: [],
      companies: [],
      agencies: [],
      reservations: [],
      tasks: [],
      settings: {
        zapiConfig: { enabled: false, instanceId: "", token: "", clientToken: "" },
        whatsappAutomation: { enabled: false },
        mercadoPago: { accessToken: "" },
        interConfig: { enabled: false, pixKey: "47964813000165" },
      },
    };
    fs.writeFileSync(isolatedDbPath, JSON.stringify(cleanDb, null, 2), "utf-8");

    serverProcess = await startIsolatedServer();

    const loginRes = await fetch(`${BASE_URL}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "admin", password: "admin123" }),
    });
    assert.equal(loginRes.status, 200, "Admin login must succeed");
    adminCookie = (loginRes.headers.get("set-cookie") || "").split(";")[0];
  });

  after(() => {
    if (serverProcess && serverProcess.pid) {
      killProcessTree(serverProcess.pid);
      serverProcess = null;
    }
    for (const p of [isolatedDbPath, isolatedAuditPath]) {
      try {
        if (fs.existsSync(p)) fs.unlinkSync(p);
      } catch (_) {}
    }
  });

  it("3.1 POST /api/pms/reservations with same_as_pix persists exact card price across portals & /copiar-pix", async () => {
    const resp = await fetch(`${BASE_URL}/api/pms/reservations`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({
        flatId: 1,
        flatNumber: "101",
        guestName: "Carlos Teste Cartao",
        guestPhone: "22999990001",
        checkinDate: "2026-12-20",
        checkoutDate: "2026-12-22",
        totalAmount: 400,
        paidAmount: 0,
        status: "pre_reserva",
        paymentStatus: "pendente",
        channel: "whatsapp",
        cardPricingMode: "same_as_pix",
        ignoreCardSurcharge: true,
        sendWhatsapp: false,
      }),
    });
    assert.ok(resp.status === 200 || resp.status === 201, `Expected 200/201, got ${resp.status}`);
    const created = await resp.json();
    const resObj = created.reservation || created;
    createdSingleId = resObj.id;
    createdSingleCode = resObj.code;

    assert.equal(resObj.cardPricingMode, "same_as_pix");
    assert.equal(resObj.cardTotalAmount, 400);
    assert.equal(resObj.customCardAmount, null);

    // Guest portal API
    const gpRes = await fetch(`${BASE_URL}/api/pms/guest-portal/${encodeURIComponent(createdSingleCode)}`);
    assert.equal(gpRes.status, 200);
    const gp = await gpRes.json();
    assert.equal(gp.reservation.cardPricingMode, "same_as_pix");
    assert.equal(gp.reservation.cardTotalAmount, 400);
    assert.equal(gp.reservation.cardPendingAmount, 400);
    assert.equal(gp.reservation.hasPixDiscount, false);
    assert.equal(gp.reservation.isStandardMarkup, false);

    // Payment status API
    const psRes = await fetch(`${BASE_URL}/api/pms/reservations/${encodeURIComponent(createdSingleCode)}/payment-status`);
    assert.equal(psRes.status, 200);
    const ps = await psRes.json();
    assert.equal(ps.cardPricingMode, "same_as_pix");
    assert.equal(ps.cardTotalAmount, 400);
    assert.equal(ps.cardPendingAmount, 400);
    assert.equal(ps.hasPixDiscount, false);
    assert.equal(ps.isStandardMarkup, false);

    // Public /copiar-pix/:code HTML
    const pixHtmlRes = await fetch(`${BASE_URL}/copiar-pix/${encodeURIComponent(createdSingleCode)}`);
    assert.equal(pixHtmlRes.status, 200);
    const pixHtml = await pixHtmlRes.text();
    assert.match(pixHtml, /400,00/);
    assert.doesNotMatch(pixHtml, /420,00/);
    assert.doesNotMatch(pixHtml, /PIX \(-5%\)/i);
    assert.doesNotMatch(pixHtml, /line-through/);
  });

  it("3.2 PUT /api/pms/reservations/:id edits existing reservation to custom (> PIX, < PIX), preserves on unrelated edits, and resets to auto", async () => {
    assert.ok(createdSingleId, "Single reservation must exist from 3.1");

    // 1) Set custom card amount = 412 (ignoring +5% = 420)
    const put1 = await fetch(`${BASE_URL}/api/pms/reservations/${createdSingleId}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({
        cardPricingMode: "custom",
        customCardAmount: 412,
        ignoreCardSurcharge: false,
        skipAutoResendWhatsapp: true,
      }),
    });
    assert.equal(put1.status, 200);
    const j1 = await put1.json();
    const r1 = j1.reservation || j1;
    assert.equal(r1.cardPricingMode, "custom");
    assert.equal(r1.customCardAmount, 412);
    assert.equal(r1.cardTotalAmount, 412);
    assert.equal(r1.mpInitPoint, null);

    // Check /copiar-pix/:code shows R$ 412,00 and NO (-5%)
    const html1 = await (await fetch(`${BASE_URL}/copiar-pix/${encodeURIComponent(createdSingleCode)}`)).text();
    assert.match(html1, /412,00/);
    assert.match(html1, /400,00/);
    assert.doesNotMatch(html1, /420,00/);
    assert.doesNotMatch(html1, /-5%/);

    // Check Guest Portal reflects custom 412
    const gp1 = await (await fetch(`${BASE_URL}/api/pms/guest-portal/${encodeURIComponent(createdSingleCode)}`)).json();
    assert.equal(gp1.reservation.cardTotalAmount, 412);
    assert.equal(gp1.reservation.cardPendingAmount, 412);
    assert.equal(gp1.reservation.hasPixDiscount, true);
    assert.equal(gp1.reservation.isStandardMarkup, false);

    // 2) Unrelated PUT (notes only) must PRESERVE customCardAmount = 412
    const putNotes = await fetch(`${BASE_URL}/api/pms/reservations/${createdSingleId}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({
        notes: "Observacao sem mexer no cartao",
        skipAutoResendWhatsapp: true,
      }),
    });
    assert.equal(putNotes.status, 200);
    const jNotes = await putNotes.json();
    const rNotes = jNotes.reservation || jNotes;
    assert.equal(rNotes.cardPricingMode, "custom");
    assert.equal(rNotes.customCardAmount, 412);
    assert.equal(rNotes.cardTotalAmount, 412);

    // 3) Custom < PIX (R$ 390 vs PIX R$ 400)
    const putLow = await fetch(`${BASE_URL}/api/pms/reservations/${createdSingleId}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({
        cardPricingMode: "custom",
        customCardAmount: 390,
        skipAutoResendWhatsapp: true,
      }),
    });
    assert.equal(putLow.status, 200);
    const gpLow = await (await fetch(`${BASE_URL}/api/pms/guest-portal/${encodeURIComponent(createdSingleCode)}`)).json();
    assert.equal(gpLow.reservation.cardTotalAmount, 390);
    assert.equal(gpLow.reservation.cardPendingAmount, 390);
    assert.equal(gpLow.reservation.hasPixDiscount, false);
    assert.equal(gpLow.reservation.isStandardMarkup, false);

    // 4) Reset to auto (+5% => 420)
    const putAuto = await fetch(`${BASE_URL}/api/pms/reservations/${createdSingleId}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({
        cardPricingMode: "auto",
        customCardAmount: null,
        ignoreCardSurcharge: false,
        skipAutoResendWhatsapp: true,
      }),
    });
    assert.equal(putAuto.status, 200);
    const gpAuto = await (await fetch(`${BASE_URL}/api/pms/guest-portal/${encodeURIComponent(createdSingleCode)}`)).json();
    assert.equal(gpAuto.reservation.cardPricingMode, "auto");
    assert.equal(gpAuto.reservation.cardTotalAmount, 420);
    assert.equal(gpAuto.reservation.isStandardMarkup, true);
    assert.equal(gpAuto.reservation.hasPixDiscount, true);

    // 5) Change back to custom = 415 so we can verify change-payment-method + startup persistence across restart in 3.4
    const putPersist = await fetch(`${BASE_URL}/api/pms/reservations/${createdSingleId}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({
        cardPricingMode: "custom",
        customCardAmount: 415,
        skipAutoResendWhatsapp: true,
      }),
    });
    assert.equal(putPersist.status, 200);

    // Switch payment method to card and verify cardPendingAmount === 415
    const chgMethod = await fetch(`${BASE_URL}/api/pms/reservations/${encodeURIComponent(createdSingleCode)}/change-payment-method`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ method: "card" }),
    });
    assert.equal(chgMethod.status, 200);
    const chgJson = await chgMethod.json();
    assert.equal(chgJson.reservation.cardPricingMode, "custom");
    assert.equal(chgJson.reservation.cardPendingAmount, 415);
  });

  it("3.3 Multi-flat package creation, PATCH card-pricing & PUT update respect custom card values", async () => {
    const createPkgRes = await fetch(`${BASE_URL}/api/pms/reservations/package`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({
        requesterName: "Empresa Teste Card",
        requesterPhone: "22999990002",
        channel: "whatsapp",
        status: "pre_reserva",
        paymentStatus: "pendente",
        cardPricingMode: "custom",
        customCardAmount: 515,
        sendWhatsappOnCreate: false,
        packageFlats: [
          {
            flatId: 1,
            flatNumber: "101",
            checkinDate: "2026-12-26",
            checkoutDate: "2026-12-27",
            guestName: "Hóspede A",
            totalAmount: 300,
          },
          {
            flatId: 2,
            flatNumber: "102",
            checkinDate: "2026-12-26",
            checkoutDate: "2026-12-27",
            guestName: "Hóspede B",
            totalAmount: 200,
          },
        ],
      }),
    });
    const pkgJson = await createPkgRes.json();
    assert.ok(
      createPkgRes.status === 200 || createPkgRes.status === 201,
      `Package creation must succeed (status=${createPkgRes.status}, body=${JSON.stringify(pkgJson)})`
    );
    createdPkgCode = pkgJson.packageCode;
    createdPkgToken = String(
      pkgJson.packageSummary?.requesterPortalToken ||
      pkgJson.reservations?.[0]?.requesterPortalToken ||
      ""
    );
    assert.ok(createdPkgCode, "packageCode must be returned");
    assert.equal(pkgJson.packageSummary.totalAmount, 500);
    assert.equal(pkgJson.packageSummary.cardPricingMode, "custom");
    assert.equal(pkgJson.packageSummary.cardTotalAmount, 515);
    assert.equal(pkgJson.packageSummary.cardPendingAmount, 515);
    assert.equal(pkgJson.packageSummary.hasPixDiscount, true);
    assert.equal(pkgJson.packageSummary.isStandardMarkup, false);

    // Requester portal must carry exact 515
    const rpQs = createdPkgToken ? `?t=${encodeURIComponent(createdPkgToken)}` : "";
    const rpRes = await fetch(`${BASE_URL}/api/pms/requester-portal/${encodeURIComponent(createdPkgCode)}${rpQs}`, {
      headers: { Cookie: adminCookie },
    });
    assert.equal(rpRes.status, 200);
    const rp = await rpRes.json();
    assert.equal(rp.packageSummary.cardTotalAmount, 515);
    assert.equal(rp.packageSummary.cardPendingAmount, 515);
    assert.equal(rp.packageSummary.cardPricingMode, "custom");

    // PATCH /api/pms/packages/:packageId/card-pricing -> same_as_pix
    const patchRes = await fetch(`${BASE_URL}/api/pms/packages/${encodeURIComponent(createdPkgCode)}/card-pricing`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({
        cardPricingMode: "same_as_pix",
        ignoreCardSurcharge: true,
      }),
    });
    assert.equal(patchRes.status, 200);
    const patchJson = await patchRes.json();
    assert.equal(patchJson.packageSummary.cardPricingMode, "same_as_pix");
    assert.equal(patchJson.packageSummary.cardTotalAmount, 500);
    assert.equal(patchJson.packageSummary.cardPendingAmount, 500);
    assert.equal(patchJson.packageSummary.hasPixDiscount, false);
    assert.equal(patchJson.packageSummary.isStandardMarkup, false);

    // /copiar-pix/:pkgCode HTML reflects R$ 500,00 without (-5%)
    const pkgPixHtml = await (await fetch(`${BASE_URL}/copiar-pix/${encodeURIComponent(createdPkgCode)}`)).text();
    assert.match(pkgPixHtml, /500,00/);
    assert.doesNotMatch(pkgPixHtml, /525,00/);
    assert.doesNotMatch(pkgPixHtml, /PIX \(-5%\)/i);
  });

  it("3.4 Server restart & reconcileUniversalIntegrity preserve custom card pricing on both single and package reservations", async () => {
    // Restart isolated server against the same persisted JSON DB
    killProcessTree(serverProcess.pid);
    serverProcess = null;
    await new Promise((r) => setTimeout(r, 400));
    serverProcess = await startIsolatedServer();

    const gpAfter = await (await fetch(`${BASE_URL}/api/pms/guest-portal/${encodeURIComponent(createdSingleCode)}`)).json();
    assert.equal(gpAfter.reservation.cardPricingMode, "custom");
    assert.equal(gpAfter.reservation.customCardAmount, 415);
    assert.equal(gpAfter.reservation.cardTotalAmount, 415);
    assert.equal(gpAfter.reservation.cardPendingAmount, 415);

    const rpQsAfter = createdPkgToken ? `?t=${encodeURIComponent(createdPkgToken)}` : "";
    const rpAfter = await (await fetch(`${BASE_URL}/api/pms/requester-portal/${encodeURIComponent(createdPkgCode)}${rpQsAfter}`, {
      headers: { Cookie: adminCookie },
    })).json();
    assert.equal(rpAfter.packageSummary.cardPricingMode, "same_as_pix");
    assert.equal(rpAfter.packageSummary.cardTotalAmount, 500);
    assert.equal(rpAfter.packageSummary.cardPendingAmount, 500);
    assert.equal(rpAfter.packageSummary.hasPixDiscount, false);
  });
});
