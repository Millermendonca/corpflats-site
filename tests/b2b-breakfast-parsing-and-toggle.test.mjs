/**
 * Targeted Test Suite: B2B Breakfast Parsing, Manual Toggle Persistence & Canonical Read Consistency
 *
 * Run ONLY via:
 *   node --test tests/b2b-breakfast-parsing-and-toggle.test.mjs
 */

import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

import {
  extractB2bBreakfastFromText,
  parseB2bVoucherText,
  ingestB2bVoucherIntoDb
} from "../artifacts/api-server/zoho-mail-service.mjs";
import { extractTextFromPdfBuffer } from "../artifacts/api-server/pdf-extract-service.mjs";
import {
  hasReservationBreakfast,
  notesExplicitlyIncludeBreakfast
} from "../artifacts/api-server/zapi-service.mjs";

function createCleanMockDb() {
  return {
    flats: [
      { id: 1, number: "113", name: "Flat 113", status: "disponivel", active: true },
      { id: 2, number: "211", name: "Flat 211", status: "disponivel", active: true }
    ],
    agencies: [],
    companies: [],
    guests: [],
    reservations: [],
    breakfastOrders: [],
    whatsappQueue: [],
    emailQueue: [],
    settings: {}
  };
}

describe("1. B2B Voucher Breakfast Parsing (extractB2bBreakfastFromText & parseB2bVoucherText)", () => {
  it("1.1 Recognizes real B2B Reservas PDF with COM CAFE + Pensão: CAFE DA MANHA despite conditional Observação disclaimer", () => {
    const pdfPath = path.resolve("01185854004306.pdf");
    if (fs.existsSync(pdfPath)) {
      const pdfText = extractTextFromPdfBuffer(fs.readFileSync(pdfPath));
      const bf = extractB2bBreakfastFromText(pdfText);
      assert.equal(bf.hasBreakfast, true);
      assert.equal(bf._explicitBreakfast, true);
      const parsed = parseB2bVoucherText(pdfText);
      assert.equal(parsed.hasBreakfast, true);
    }

    const simulatedWithConditional = `
DADOS DA HOSPEDAGEM
Confirmação da Reserva: 25057926
Hóspedes (1 ADT): (FRANCA/NILTON)
Check-In: 26/10/2026
Check-Out: 31/10/2026
Tarifa: COM CAFE
Valor médio da Diária para o período:BRL 313,00
Observação: DEBITAR SOMENTE DIARIAS E TAXAS. CASO A TARIFA NAO TENHA CAFE DA MANHA INCLUSO DEBITRA NO CARTAO VCN.
Pensão: CAFE DA MANHA
Despesas Autorizadas: DEBITAR SOMENTE DIARIAS
`;
    const parsed = parseB2bVoucherText(simulatedWithConditional);
    assert.equal(parsed.hasBreakfast, true);
    assert.equal(parsed._explicitBreakfast, true);
  });

  it("1.2 Detects NO breakfast across all real B2B Reservas / agency formats (Pensão, Regime, Café da Manhã, Tarifa, Mojibake, Inline)", () => {
    const negativeCases = [
      { label: "Pensão: SEM PENSAO", text: "Tarifa: STANDARD\nPensão: SEM PENSAO\nDespesas Autorizadas: DEBITAR SOMENTE DIARIAS" },
      { label: "Pensão: SEM PENSÃO", text: "Pensão: SEM PENSÃO" },
      { label: "Pensão: SOMENTE HOSPEDAGEM", text: "Pensão: SOMENTE HOSPEDAGEM" },
      { label: "Pensão: SÓ HOSPEDAGEM", text: "Pensão: SÓ HOSPEDAGEM" },
      { label: "Pensão: APENAS HOSPEDAGEM", text: "Pensão: APENAS HOSPEDAGEM" },
      { label: "Pensão: NENHUMA", text: "Pensão: NENHUMA" },
      { label: "Pensão: SEM REFEIÇÃO", text: "Pensão: SEM REFEIÇÃO" },
      { label: "Pensão: ROOM ONLY", text: "Pensão: ROOM ONLY" },
      { label: "Pensão: RO", text: "Pensão: RO" },
      { label: "Pensão: Não", text: "Pensão: Não" },
      { label: "Pensão: -", text: "Pensão: -" },
      { label: "Pensão vazia seguida de separador", text: "Tarifa: STANDARD\nPensão:\n____________________________\nFORMA DE PAGAMENTO" },
      { label: "Regime: Somente Hospedagem", text: "Regime: Somente Hospedagem" },
      { label: "Regime Alimentar: Sem Café", text: "Regime Alimentar: Sem Café" },
      { label: "Café da Manhã: Não incluso", text: "Café da Manhã: Não incluso" },
      { label: "Café da Manhã: Não", text: "Café da Manhã: Não" },
      { label: "Café da Manhã: À parte", text: "Café da Manhã: À parte" },
      { label: "Café da Manhã multi-linha", text: "Café da Manhã:\nNão incluso" },
      { label: "Tarifa: SEM CAFE", text: "Tarifa: SEM CAFE" },
      { label: "Tarifa: S/ CAFE", text: "Tarifa: S/ CAFE" },
      { label: "Tarifa: SOMENTE HOSPEDAGEM", text: "Tarifa: SOMENTE HOSPEDAGEM" },
      { label: "Tarifa: STANDARD (RO)", text: "Tarifa: STANDARD (RO)" },
      { label: "Inline multi-coluna", text: "Tipo Apto: SGL   Tarifa: STANDARD   Pensão: SEM PENSAO" },
      { label: "Mojibake Latin-1", text: "PENS\ufffdO: SEM PENS\ufffdO\nCAF\ufffd DA MANH\ufffd: N\ufffdO INCLUSO" },
      { label: "Corpo explícito sem rótulo", text: "Hospedagem corporativa - Diária em flat standard (café da manhã não incluso)." }
    ];

    for (const tc of negativeCases) {
      const bf = extractB2bBreakfastFromText(tc.text);
      assert.equal(bf.hasBreakfast, false, `Expected hasBreakfast=false for [${tc.label}], got ${JSON.stringify(bf)}`);
      assert.equal(bf._explicitBreakfast, true, `Expected _explicitBreakfast=true for [${tc.label}]`);
    }
  });

  it("1.3 Detects WITH breakfast for explicit positive vouchers", () => {
    const positiveCases = [
      "Pensão: CAFE DA MANHA",
      "Pensão: Café da Manhã",
      "Café da Manhã: Incluso",
      "Café da Manhã: Sim",
      "Tarifa: COM CAFE",
      "Tarifa: C/ CAFÉ",
      "Regime: BB",
      "Meal Plan: Bed & Breakfast"
    ];
    for (const txt of positiveCases) {
      const bf = extractB2bBreakfastFromText(txt);
      assert.equal(bf.hasBreakfast, true, `Expected hasBreakfast=true for [${txt}]`);
      assert.equal(bf._explicitBreakfast, true, `Expected _explicitBreakfast=true for [${txt}]`);
    }
  });

  it("1.4 ingestB2bVoucherIntoDb persists room-only B2B cleanly and NEVER overwrites manually protected breakfast flags on re-sync", () => {
    const mockDb = createCleanMockDb();
    const voucherNoBf = `
Confirmação da Reserva: 25991234
Hóspede: CÍCERO ALVES DA SILVA
Período: 01/12/2026 a 04/12/2026
Tarifa: SOMENTE HOSPEDAGEM
Valor médio da Diária para o período: BRL 260,00
Pensão: SEM PENSAO
Agência Solicitante: Copastur Viagens e Turismo Ltda
Empresa Cliente: Empresa Teste S.A.
CNPJ Empresa: 33.000.167/0001-01
`;
    const parsedNoBf = parseB2bVoucherText(voucherNoBf);
    assert.equal(parsedNoBf.hasBreakfast, false);

    const ing = ingestB2bVoucherIntoDb(mockDb, parsedNoBf, { autoSendCredentialEmail: false });
    assert.equal(ing.ok, true);
    assert.equal(ing.reservation.includeBreakfast, false);
    assert.equal(ing.reservation.hasBreakfast, false);
    assert.equal(ing.reservation.breakfastIncluded, false);
    assert.equal(ing.reservation.ratePlan, "room_only");

    // Simula re-sincronização com voucher que viesse sem indicação ou com hasBreakfast: true após edição manual protegida
    ing.reservation._manualBreakfastProtected = true;
    ing.reservation._manualEditProtected = true;
    ingestB2bVoucherIntoDb(
      mockDb,
      { ...parsedNoBf, hasBreakfast: true, _explicitBreakfast: true },
      { autoSendCredentialEmail: false }
    );
    assert.equal(ing.reservation.includeBreakfast, false, "Re-sync B2B não pode sobrescrever café desativado manualmente");
    assert.equal(ing.reservation.hasBreakfast, false);
  });
});

describe("2. Canonical hasReservationBreakfast Sovereignty (zapi-service.mjs)", () => {
  it("2.1 Explicit includeBreakfast: false overrides stale hasBreakfast: true, ratePlan: with_breakfast and notes containing 'café'", () => {
    assert.equal(
      hasReservationBreakfast({
        includeBreakfast: false,
        hasBreakfast: true,
        breakfastIncluded: true,
        ratePlan: "with_breakfast",
        notes: "Reserva B2B sem café da manhã"
      }),
      false
    );
    assert.equal(hasReservationBreakfast({ includeBreakfast: false, hasBreakfast: true }), false);
    assert.equal(hasReservationBreakfast({ includeBreakfast: true, hasBreakfast: false }), true);
    assert.equal(hasReservationBreakfast({ ratePlan: "sem_cafe" }), false);
    assert.equal(hasReservationBreakfast({ ratePlan: "room_only" }), false);
    assert.equal(hasReservationBreakfast({ ratePlan: "with_breakfast" }), true);
    assert.equal(hasReservationBreakfast({ notes: "Reserva B2B sem café da manhã" }), false);
    assert.equal(hasReservationBreakfast({ notes: "Café da manhã não incluso na diária" }), false);
    assert.equal(notesExplicitlyIncludeBreakfast("Hóspede contratou café da manhã na diária"), true);
    assert.equal(notesExplicitlyIncludeBreakfast("Sem café da manhã"), false);
  });
});

describe("3. Live HTTP End-to-End: Manual Breakfast Toggle & Split-Brain Self-Healing", () => {
  const PORT = 3994;
  const BASE_URL = `http://127.0.0.1:${PORT}`;
  const dbPath = path.resolve("data/database.json");
  const isolatedDbPath = path.resolve("data/test-b2b-breakfast-toggle.json");
  let serverProcess = null;
  let adminCookie = "";

  before(async () => {
    const rawDb = JSON.parse(fs.readFileSync(dbPath, "utf8"));
    rawDb.zapiConfig = { ...(rawDb.zapiConfig || {}), enabled: false, testModeOnly: true };
    rawDb.smtpConfig = { ...(rawDb.smtpConfig || {}), enabled: false };
    if (!Array.isArray(rawDb.reservations)) rawDb.reservations = [];
    if (!Array.isArray(rawDb.breakfastOrders)) rawDb.breakfastOrders = [];
    if (!Array.isArray(rawDb.whatsappQueue)) rawDb.whatsappQueue = [];
    if (!rawDb.settings) rawDb.settings = {};
    delete rawDb.settings.healedCiceroB2bNoBreakfastV1;

    // 1) Reserva B2B do Cícero cadastrada erroneamente com café
    rawDb.reservations.push({
      id: 99101,
      code: "RES-113-B2B-2599101",
      flatId: 1,
      flatNumber: "113",
      guestName: "Cícero Pereira Santos",
      checkinDate: "2026-12-01",
      checkoutDate: "2026-12-05",
      nights: 4,
      dailyRate: 260,
      totalAmount: 1040,
      channel: "b2b",
      requesterType: "agency_b2b",
      b2bReservationNumber: "2599101",
      status: "confirmada",
      paymentStatus: "pendente",
      includeBreakfast: true,
      hasBreakfast: true,
      ratePlan: "with_breakfast",
      notes: "Reserva B2B sem café da manhã (teste)"
    });

    // 2) Reserva B2B genérica com café ativo para testar o toggle manual PUT /api/pms/reservations/:id
    rawDb.reservations.push({
      id: 99102,
      code: "RES-211-B2B-2599102",
      flatId: 2,
      flatNumber: "211",
      guestName: "Marcos Teste Toggle B2B",
      checkinDate: "2026-12-02",
      checkoutDate: "2026-12-05",
      nights: 3,
      dailyRate: 280,
      totalAmount: 840,
      channel: "b2b",
      requesterType: "agency_b2b",
      b2bReservationNumber: "2599102",
      status: "confirmada",
      paymentStatus: "pendente",
      includeBreakfast: true,
      hasBreakfast: true,
      breakfastIncluded: true,
      ratePlan: "with_breakfast",
      notes: "Observação com menção: sem café incluso"
    });

    // 3) Reserva B2B já em estado split-brain (gestor desativou includeBreakfast antes do fix, mas hasBreakfast ficou true!)
    rawDb.reservations.push({
      id: 99103,
      code: "RES-313-B2B-2599103",
      flatId: 7,
      flatNumber: "313",
      guestName: "Carlos SplitBrain B2B",
      checkinDate: "2026-12-02",
      checkoutDate: "2026-12-04",
      nights: 2,
      dailyRate: 250,
      totalAmount: 500,
      channel: "b2b",
      requesterType: "agency_b2b",
      b2bReservationNumber: "2599103",
      status: "confirmada",
      paymentStatus: "pendente",
      includeBreakfast: false,
      hasBreakfast: true,
      breakfastIncluded: true,
      ratePlan: "with_breakfast",
      _manualEditProtected: true,
      notes: "Contrato sem café da manhã"
    });

    // Pedido de café pendente e lembrete na fila vinculados à reserva 99102
    rawDb.breakfastOrders.push({
      id: 99501,
      reservationId: 99102,
      reservationCode: "RES-211-B2B-2599102",
      roomNumber: "211",
      date: "2026-12-03",
      deliveryTime: "07:30",
      status: "pending",
      items: [{ name: "Café", quantity: 1 }]
    });
    rawDb.whatsappQueue.push({
      id: "wq_bf_99102",
      reservationId: 99102,
      reservationCode: "RES-211-B2B-2599102",
      triggerEvent: "breakfast_reminder",
      templateId: "tpl_breakfast_reminder",
      status: "scheduled"
    });

    fs.writeFileSync(isolatedDbPath, JSON.stringify(rawDb, null, 2), "utf8");

    serverProcess = spawn("node", ["artifacts/api-server/demo-server.mjs"], {
      env: {
        ...process.env,
        PORT: String(PORT),
        NODE_ENV: "test",
        DATA_FILE: isolatedDbPath,
        DATABASE_FILE: isolatedDbPath,
        DATABASE_URL: ""
      },
      stdio: "pipe"
    });

    let ready = false;
    for (let i = 0; i < 60; i++) {
      try {
        const res = await fetch(`${BASE_URL}/api/system/version`);
        if (res.ok) {
          ready = true;
          break;
        }
      } catch {}
      await new Promise((r) => setTimeout(r, 250));
    }
    assert.equal(ready, true, "Isolated test server failed to start");

    const loginRes = await fetch(`${BASE_URL}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "admin", password: "admin123" })
    });
    assert.equal(loginRes.status, 200, "Admin login must succeed");
    adminCookie = (loginRes.headers.get("set-cookie") || "").split(";")[0];
    assert.ok(adminCookie, "Admin session cookie must be returned");
  });

  after(() => {
    if (serverProcess && !serverProcess.killed) {
      serverProcess.kill("SIGTERM");
    }
    try {
      if (fs.existsSync(isolatedDbPath)) fs.unlinkSync(isolatedDbPath);
    } catch {}
  });

  it("3.1 Boot self-healing corrects Cícero active B2B reservation and split-brain reservations across calendar, central list, credential, guest portal and breakfast context", async () => {
    const calRes = await fetch(`${BASE_URL}/api/pms/calendar?startDate=2026-12-01&endDate=2026-12-10`, {
      headers: { Cookie: adminCookie }
    });
    assert.equal(calRes.ok, true);
    const calData = await calRes.json();

    const cicero = (calData.reservations || []).find((r) => r.id === 99101);
    assert.ok(cicero, "Reserva do Cícero deve constar no calendário");
    assert.equal(cicero.includeBreakfast, false);
    assert.equal(cicero.hasBreakfast, false);

    const splitRes = (calData.reservations || []).find((r) => r.id === 99103);
    assert.ok(splitRes, "Reserva split-brain deve constar no calendário");
    assert.equal(splitRes.includeBreakfast, false);
    assert.equal(splitRes.hasBreakfast, false);

    const centralRes = await fetch(`${BASE_URL}/api/pms/reservations/central`, {
      headers: { Cookie: adminCookie }
    });
    assert.equal(centralRes.ok, true);
    const centralData = await centralRes.json();
    const ciceroRow = (centralData.items || centralData.reservations || []).find((r) => Number(r.id) === 99101);
    if (ciceroRow) {
      assert.equal(ciceroRow.includeBreakfast, false);
    }

    const credRes = await fetch(`${BASE_URL}/api/pms/agency-guest-credential/RES-113-B2B-2599101`);
    assert.equal(credRes.ok, true);
    const credData = await credRes.json();
    assert.equal(credData.reservation.includeBreakfast, false);

    const gpRes = await fetch(`${BASE_URL}/api/pms/guest-portal/RES-113-B2B-2599101`);
    assert.equal(gpRes.ok, true);
    const gpData = await gpRes.json();
    assert.equal(gpData.hasBreakfast, false);
    assert.equal(gpData.reservation.includeBreakfast, false);
    assert.equal(gpData.reservation.hasBreakfast, false);

    const bfCtxRes = await fetch(`${BASE_URL}/api/breakfast/reservation-context?res=RES-113-B2B-2599101`);
    assert.equal(bfCtxRes.ok, true);
    const bfCtx = await bfCtxRes.json();
    assert.equal(bfCtx.reservation.includeBreakfast, false);
    assert.equal(bfCtx.reservation.hasBreakfast, false);
  });

  it("3.2 PUT /api/pms/reservations/:id with includeBreakfast: false synchronizes hasBreakfast, ratePlan, cancels pending breakfast orders and persists across every endpoint", async () => {
    // Desativa café manualmente enviando APENAS includeBreakfast: false (como o front fazia antes!)
    const putRes = await fetch(`${BASE_URL}/api/pms/reservations/99102`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({ includeBreakfast: false })
    });
    assert.equal(putRes.ok, true);
    const updated = await putRes.json();
    assert.equal(updated.includeBreakfast, false);
    assert.equal(updated.hasBreakfast, false);
    assert.equal(updated.breakfastIncluded, false);
    assert.equal(updated.ratePlan, "room_only");
    assert.equal(updated._manualBreakfastProtected, true);

    // 1. Calendário PMS
    const calRes = await fetch(`${BASE_URL}/api/pms/calendar?startDate=2026-12-01&endDate=2026-12-10`, {
      headers: { Cookie: adminCookie }
    });
    assert.equal(calRes.ok, true);
    const calData = await calRes.json();
    const calItem = (calData.reservations || []).find((r) => r.id === 99102);
    assert.ok(calItem, "Reserva 99102 deve existir no calendário");
    assert.equal(calItem.includeBreakfast, false);
    assert.equal(calItem.hasBreakfast, false);

    // 1b. GET /api/pms/reservations/:id
    const detailRes = await fetch(`${BASE_URL}/api/pms/reservations/99102`, {
      headers: { Cookie: adminCookie }
    });
    assert.equal(detailRes.ok, true);
    const detailData = await detailRes.json();
    assert.equal(detailData.reservation.includeBreakfast, false);
    assert.equal(detailData.reservation.hasBreakfast, false);

    // 2. Portal do Hóspede
    const gpRes = await fetch(`${BASE_URL}/api/pms/guest-portal/RES-211-B2B-2599102`);
    assert.equal(gpRes.ok, true);
    const gpData = await gpRes.json();
    assert.equal(gpData.hasBreakfast, false);
    assert.equal(gpData.reservation.includeBreakfast, false);
    assert.equal(gpData.reservation.hasBreakfast, false);

    // 3. Contexto do Cardápio de Café
    const bfCtxRes = await fetch(`${BASE_URL}/api/breakfast/reservation-context?res=RES-211-B2B-2599102`);
    assert.equal(bfCtxRes.ok, true);
    const bfCtx = await bfCtxRes.json();
    assert.equal(bfCtx.reservation.includeBreakfast, false);
    assert.equal(bfCtx.reservation.hasBreakfast, false);

    // 4. Tentativa de criar pedido de café deve ser bloqueada (HTTP 403)
    const orderAttempt = await fetch(`${BASE_URL}/api/breakfast/orders`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        reservationCode: "RES-211-B2B-2599102",
        roomNumber: "211",
        clientName: "Marcos Teste Toggle B2B",
        deliveryTime: "07:30",
        deliveryDate: "2026-12-03",
        items: [{ name: "Café", quantity: 1 }]
      })
    });
    assert.equal(orderAttempt.status, 403, "Reserva sem café deve bloquear pedidos de café com HTTP 403");

    // 5. Pedido pendente anterior deve ter sido cancelado na produção de café
    const prodRes = await fetch(`${BASE_URL}/api/breakfast/orders?date=2026-12-03`, {
      headers: { Cookie: adminCookie }
    });
    assert.equal(prodRes.ok, true);
    const prodData = await prodRes.json();
    const prevOrder = (prodData.orders || []).find((o) => o.id === 99501);
    assert.ok(prevOrder, "Pedido anterior deve estar listado como cancelado");
    assert.equal(prevOrder.status, "cancelled");
  });
});
