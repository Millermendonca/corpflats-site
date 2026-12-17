/**
 * Targeted Test Suite: NFS-e Must Always Reflect Paid Amount (RES-408-1207 — R$ 252 vs R$ 240)
 *
 * Run ONLY via:
 *   node --test tests/nfse-paid-amount-parity.test.mjs
 */

process.env.NODE_ENV = "test";
process.env.PORT = "0";

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const isolatedTmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "nfse-paid-parity-"));
process.env.DATA_FILE = path.join(isolatedTmpDir, "db.json");
process.env.DATABASE_FILE = process.env.DATA_FILE;
process.env.AUDIT_LOG_FILE = path.join(isolatedTmpDir, "audit.jsonl");

const {
  httpServer,
  db,
  runCheckoutAutoBillingAndNfse,
  setCheckoutAutoNfseTestHooks
} = await import("../artifacts/api-server/demo-server.mjs");
const {
  buildOfficialNfseDraftForReservation,
  resolveReservationEffectivePaidAmount,
  resolveReservationFiscalValue
} = await import("../artifacts/api-server/chat-service.mjs");
const { gerenciarNotaFiscalNfseTool } = await import("../artifacts/api-server/agent-architecture.mjs");
const { computePackageSummary } = await import("../artifacts/api-server/package-reservations-service.mjs");

const CPF_VALID = "52998224725";
let baseUrl = "";
let adminCookie = "";
const origGlobalDispatchNfseWa = globalThis.dispatchNfseInvoiceWhatsApp;

function emittedInvoices() {
  return (db.invoices || []).filter(i => i && !["202600184", "202600185"].includes(String(i.numeroNfse)));
}

function resetState() {
  db.reservations = [];
  db.invoices = [];
  db.guests = [];
  db.companies = [];
  db.agencies = [];
  db.boletos = [];
  db.minibarOrders = [];
  db.cleaningRequests = [];
  db.whatsappConversations = [];
  db.notifications = [];
  db.nfseRetryQueue = [];
  db.zapiConfig = { enabled: false, testModeOnly: true };
  db.flats = [
    { id: 8, number: "408", colName: "408 casal", isOccupied: true },
    { id: 10, number: "509", colName: "509 casal", isOccupied: true }
  ];
  db.nfseConfig = {
    padrao: "nacional_adn",
    cnpjPrestador: "47.964.813/0001-65",
    inscricaoMunicipal: "142591",
    razaoSocial: "Rental Miller's LTDA",
    nomeFantasia: "CorpFlats",
    codigoMunicipio: "3301009",
    regimeTributario: "simples_nacional",
    aliquotaIss: 2.0,
    ambiente: "producao",
    autoEmitOnCheckout: true,
    channelRules: {
      direct: true,
      site: true,
      whatsapp: true,
      b2b: true,
      booking: false,
      airbnb: false,
      autoCheckout: true
    }
  };
  globalThis.dispatchNfseInvoiceWhatsApp = async () => ({ success: true, sent: true, pdfSent: true });
  setCheckoutAutoNfseTestHooks({
    sendZapiMessage: async () => ({ success: true }),
    sendEmailAsync: () => ({ id: "mail_test", status: "sent" }),
    dispatchNfseWhatsapp: async () => ({ success: true, sent: true, pdfSent: true })
  });
}

function makeRes408(overrides = {}) {
  return {
    id: 1207,
    code: "RES-408-1207",
    flatId: 8,
    flatNumber: "408",
    channel: "whatsapp",
    status: "completed",
    checkoutDone: true,
    checkinDate: "2026-12-15",
    checkoutDate: "2026-12-16",
    dailyRate: 240,
    dailyRates: [{ date: "2026-12-15", rate: 240, channel: "whatsapp" }],
    totalAmount: 240,
    totalPrice: 240,
    cardTotalAmount: 252,
    paidAmount: 252,
    amountPaid: 252,
    paymentMethod: "cartao_credito",
    paymentStatus: "pago_total",
    payments: [
      {
        id: "pay_card_408_1207",
        amount: 252,
        method: "cartao_credito",
        date: "2026-12-15T14:00:00.000Z",
        notes: "Cartão de Crédito (+5%)"
      }
    ],
    guestName: "Hóspede Reserva 408",
    guestDocument: CPF_VALID,
    guestEmail: "hospede408@teste.com",
    guestPhone: "22999112233",
    autoEmitInvoice: true,
    ...overrides
  };
}

test.before(async () => {
  if (!httpServer.listening) {
    await new Promise((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
  }
  const addr = httpServer.address();
  baseUrl = `http://127.0.0.1:${addr.port}`;

  const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: "admin", password: "admin123" })
  });
  assert.equal(loginRes.status, 200, "Admin login must succeed");
  const rawCookies = typeof loginRes.headers.getSetCookie === "function"
    ? loginRes.headers.getSetCookie()
    : [loginRes.headers.get("set-cookie")].filter(Boolean);
  adminCookie = rawCookies.map(c => c.split(";")[0]).join("; ");
});

test.after(async () => {
  setCheckoutAutoNfseTestHooks(null);
  globalThis.dispatchNfseInvoiceWhatsApp = origGlobalDispatchNfseWa;
  await new Promise((resolve) => httpServer.close(resolve));
  try { fs.rmSync(isolatedTmpDir, { recursive: true, force: true }); } catch (_) {}
  setTimeout(() => process.exit(0), 50).unref();
});

test("1. Canonical resolver (resolveReservationEffectivePaidAmount & resolveReservationFiscalValue) handles all payment scenarios", () => {
  // 1A. RES-408-1207: totalAmount=240, dailyRate=240, paidAmount=252 (cartão +5%) -> 252
  const rCard = makeRes408();
  assert.equal(resolveReservationEffectivePaidAmount(rCard), 252);
  assert.equal(resolveReservationFiscalValue(rCard), 252);

  // 1B. paidAmount foi sobrescrito para 240 por bug legado, mas r.payments registra 252 -> recupera 252
  const rRecovered = makeRes408({ paidAmount: 240, amountPaid: 240 });
  assert.equal(resolveReservationEffectivePaidAmount(rRecovered), 252);
  assert.equal(resolveReservationFiscalValue(rRecovered), 252);

  // 1C. totalAmount=252, dailyRate=240, paidAmount=252 -> 252
  const rSynced = makeRes408({ totalAmount: 252, totalPrice: 252 });
  assert.equal(resolveReservationFiscalValue(rSynced), 252);

  // 1D. Quitação com desconto / cartão customizado abaixo do PIX (220 < 240, pago_total) -> 220
  const rDiscount = makeRes408({
    paidAmount: 220,
    amountPaid: 220,
    payments: [{ id: "pay_disc", amount: 220, method: "cartao_credito" }],
    paymentStatus: "pago_total"
  });
  assert.equal(resolveReservationFiscalValue(rDiscount), 220);

  // 1E. Boleto faturado em aberto (paidAmount=0) -> mantém hospedagem 800
  const rFaturadoOpen = {
    id: 2001,
    code: "RES-FAT-OPEN",
    totalAmount: 800,
    paidAmount: 0,
    isFaturadoBoleto: true,
    paymentMethod: "boleto_faturado",
    paymentStatus: "pendente",
    payments: []
  };
  assert.equal(resolveReservationFiscalValue(rFaturadoOpen), 800);

  // 1F. Boleto faturado com sinal parcial (200 de 800, sinal_pago) -> mantém valor cheio da hospedagem 800
  const rFaturadoSinal = {
    ...rFaturadoOpen,
    paidAmount: 200,
    paymentStatus: "sinal_pago",
    payments: [{ id: "pay_sinal", amount: 200, method: "pix", notes: "Sinal" }]
  };
  assert.equal(resolveReservationFiscalValue(rFaturadoSinal), 800);

  // 1G. Boleto combinado PAGO (hospedagem 500 + frigobar Anserve 50 = 550) -> NFS-e CorpFlats = 500 (exclui Anserve)
  const rFaturadoComb = {
    id: 2002,
    code: "RES-FAT-COMB",
    totalAmount: 500,
    paidAmount: 550,
    isFaturadoBoleto: true,
    paymentMethod: "boleto_faturado",
    paymentStatus: "pago_total",
    payments: [{ id: "pay_bol_99", amount: 550, method: "faturado_boleto" }]
  };
  const mockDbBol = {
    boletos: [{ id: 99, reservationId: 2002, reservationCode: "RES-FAT-COMB", status: "pago", amount: 550, paidAmount: 550, consumptionAmount: 50 }]
  };
  assert.equal(resolveReservationFiscalValue(rFaturadoComb, { db: mockDbBol }), 500);

  // 1H. Charge de frigobar embutido em r.charges (total 300 = 250 hospedagem + 50 frigobar, pago 300) -> 250
  const rWithConsCharge = {
    id: 2003,
    totalAmount: 300,
    paidAmount: 300,
    paymentStatus: "pago_total",
    charges: [{ id: "chg_mb", type: "minibar", title: "Frigobar", amount: 50 }],
    payments: [{ id: "pay_300", amount: 300, method: "pix" }]
  };
  assert.equal(resolveReservationFiscalValue(rWithConsCharge), 250);

  // 1I. Aprovação explícita do gestor (managerApprovedValue=true) prevalece
  const rMgrApproved = makeRes408({
    confirmedFiscalData: { managerApprovedValue: true, valorServico: 260 }
  });
  assert.equal(resolveReservationFiscalValue(rMgrApproved), 260);
});

test("2. GET /api/pms/calendar, /api/pms/reservations e /api/pms/guest-portal preservam paidAmount=252 sem rebaixar para 240", async () => {
  resetState();
  const r = makeRes408();
  db.reservations.push(r);

  const calRes = await fetch(`${baseUrl}/api/pms/calendar?startDate=2026-12-14&endDate=2026-12-18`, {
    headers: { Cookie: adminCookie }
  });
  assert.equal(calRes.status, 200);
  const calData = await calRes.json();
  const calItem = (calData.reservations || []).find(x => x.code === "RES-408-1207");
  assert.ok(calItem, "RES-408-1207 must appear in calendar");
  assert.equal(calItem.paidAmount, 252, "Calendar must NOT clobber paidAmount=252 to totalAmount=240");

  const listRes = await fetch(`${baseUrl}/api/pms/reservations/unified?search=RES-408-1207`, {
    headers: { Cookie: adminCookie }
  });
  if (listRes.status === 200) {
    const listData = await listRes.json();
    const listItem = (listData.reservations || listData.items || []).find(x => x.code === "RES-408-1207");
    if (listItem) {
      assert.equal(listItem.paidAmount, 252, "Unified list must preserve paidAmount=252");
      assert.equal(listItem.balanceDue, 0, "Settled reservation must have balanceDue=0");
    }
  }

  const portalRes = await fetch(`${baseUrl}/api/pms/guest-portal/RES-408-1207`);
  assert.equal(portalRes.status, 200);
  const portalData = await portalRes.json();
  assert.equal(portalData.reservation?.paidAmount, 252, "Guest portal must return paidAmount=252");
  assert.equal(r.paidAmount, 252, "Guest portal MUST NOT mutate DB r.paidAmount down to 240!");
});

test("3. Draft, Pending List, Auto-Checkout NFS-e e Self-Service Checkout emitem R$ 252 para RES-408-1207", async () => {
  resetState();
  const r = makeRes408();
  db.reservations.push(r);

  // 3A. buildOfficialNfseDraftForReservation + GET /api/nfse/reservation-draft/RES-408-1207
  const directDraft = buildOfficialNfseDraftForReservation(db, { reservation: r });
  assert.equal(directDraft.valorServico, 252);
  assert.equal(directDraft.valorOriginal, 252);

  const draftResp = await fetch(`${baseUrl}/api/nfse/reservation-draft/RES-408-1207`, {
    headers: { Cookie: adminCookie }
  });
  assert.equal(draftResp.status, 200);
  const draftJson = await draftResp.json();
  assert.equal(draftJson.draft.valorServico, 252);

  // 3B. GET /api/nfse/pending-reservations
  const pendingResp = await fetch(`${baseUrl}/api/nfse/pending-reservations`, {
    headers: { Cookie: adminCookie }
  });
  assert.equal(pendingResp.status, 200);
  const pendingJson = await pendingResp.json();
  const pendingItem = (pendingJson.pendingReservations || pendingJson.reservations || []).find(x => x.code === "RES-408-1207");
  assert.ok(pendingItem, "RES-408-1207 must appear in pending-reservations");
  assert.equal(pendingItem.valorServico, 252);
  assert.equal(pendingItem.valorSugerido, 252);
  assert.equal(pendingItem.accommodationAmount, 252);

  // 3C. GET /api/public/checkout/nfse-context
  const ctxResp = await fetch(`${baseUrl}/api/public/checkout/nfse-context?code=RES-408-1207`);
  assert.equal(ctxResp.status, 200);
  const ctxJson = await ctxResp.json();
  assert.equal(ctxJson.accommodationAmount, 252, "Public checkout context must expose paid amount 252");

  // 3D. runCheckoutAutoBillingAndNfse
  const autoOut = await runCheckoutAutoBillingAndNfse(r, { triggerSource: "test_paid_amount" });
  assert.equal(autoOut.autoInvoiceEmitted, true);
  assert.equal(autoOut.invoice.valorServico, 252, "Auto-emitted NFS-e must be R$ 252 (valor pago)");

  // 3E. Self-service POST /api/public/checkout/request-nfse (em nova reserva equivalente sem nota ainda)
  const rSelf = makeRes408({ id: 1208, code: "RES-408-1208" });
  db.reservations.push(rSelf);
  const reqNfseResp = await fetch(`${baseUrl}/api/public/checkout/request-nfse`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code: "RES-408-1208", recipientType: "guest", cpf: CPF_VALID })
  });
  assert.equal(reqNfseResp.status, 200);
  const reqNfseJson = await reqNfseResp.json();
  assert.equal(reqNfseJson.success, true);
  assert.equal(reqNfseJson.invoice.valorServico, 252, "Self-service checkout NFS-e must be R$ 252");
});

test("4. Emit-Batch, Emit-Consolidated (Pacote) e Replace (Substituição) refletem o valor pago", async () => {
  resetState();
  const rBatch1 = makeRes408({ id: 1301, code: "RES-408-1301" });
  const rBatch2 = makeRes408({ id: 1302, code: "RES-408-1302", flatId: 10, flatNumber: "509" });
  db.reservations.push(rBatch1, rBatch2);

  // 4A. POST /api/nfse/emit-batch com ID numérico e objeto sem valorServico
  const batchResp = await fetch(`${baseUrl}/api/nfse/emit-batch`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: adminCookie },
    body: JSON.stringify({
      sistemaEmissor: "padrao_nacional",
      items: [1301, { reservationId: 1302, reservationCode: "RES-408-1302", invoiceRecipientType: "guest" }]
    })
  });
  assert.equal(batchResp.status, 200);
  const inv1301 = emittedInvoices().find(i => Number(i.reservationId) === 1301);
  const inv1302 = emittedInvoices().find(i => Number(i.reservationId) === 1302);
  assert.equal(inv1301?.valorServico, 252, "Batch emit (numeric ID) must emit R$ 252");
  assert.equal(inv1302?.valorServico, 252, "Batch emit (object without valorServico) must emit R$ 252");

  // 4B. POST /api/nfse/emit-consolidated para pacote multi-flat pago no cartão (+5%)
  const pkg1 = makeRes408({
    id: 1401,
    code: "RES-408-1401",
    packageId: "PKG-TEST408",
    packageCode: "PKG-TEST408",
    isPackagePrimary: true,
    totalAmount: 240,
    paidAmount: 252,
    payments: [{ id: "pay_p1", amount: 252, method: "cartao_credito" }]
  });
  const pkg2 = makeRes408({
    id: 1402,
    code: "RES-509-1402",
    flatId: 10,
    flatNumber: "509",
    packageId: "PKG-TEST408",
    packageCode: "PKG-TEST408",
    totalAmount: 200,
    dailyRate: 200,
    paidAmount: 210,
    payments: [{ id: "pay_p2", amount: 210, method: "cartao_credito" }]
  });
  db.reservations.push(pkg1, pkg2);

  const pkgSum = computePackageSummary(db, "PKG-TEST408");
  assert.equal(pkgSum.paidAmount, 462, "computePackageSummary must preserve paidAmount=462 (252+210)");

  const consResp = await fetch(`${baseUrl}/api/nfse/emit-consolidated`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: adminCookie },
    body: JSON.stringify({
      packageId: "PKG-TEST408",
      tomadorCpfCnpj: CPF_VALID,
      tomadorNome: "Solicitante Pacote"
    })
  });
  assert.equal(consResp.status, 201);
  const consJson = await consResp.json();
  assert.equal(consJson.invoice.valorServico, 462, "Consolidated NFS-e must sum paid amounts 252 + 210 = 462");

  // 4C. POST /api/nfse/replace/:id sobre nota antiga emitida erroneamente por 240 pré-preenche 252!
  const rWrong = makeRes408({ id: 1501, code: "RES-408-1501" });
  db.reservations.push(rWrong);
  db.invoices.unshift({
    id: 9501,
    numeroNfse: "9501",
    reservationId: 1501,
    reservationCode: "RES-408-1501",
    tomadorNome: "Hóspede Reserva 408",
    tomadorCpfCnpj: CPF_VALID,
    valorServico: 240,
    status: "autorizada"
  });
  const repResp = await fetch(`${baseUrl}/api/nfse/replace/9501`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: adminCookie },
    body: JSON.stringify({ motivo: "Correção do valor para refletir valor pago R$ 252,00" })
  });
  assert.equal(repResp.status, 200);
  const repJson = await repResp.json();
  assert.equal(repJson.draft.valorServico, 252, "Replacement draft must pre-fill actual paid amount R$ 252");
});

test("5. Sofia AI (gerenciar_nota_fiscal_nfse), Troca de Flat (Room Move) e PUT PMS sem taxa de limpeza fantasma", async () => {
  resetState();
  const r = makeRes408();
  db.reservations.push(r);

  // 5A. Sofia AI com fiscalConferenceState obsoleto de antes do pagamento (240) deve atualizar para 252
  const conv = {
    phone: "5522999112233",
    fiscalConferenceState: {
      status: "scheduled_for_checkout",
      valorOriginal: 240,
      valorServico: 240,
      tomadorNome: "Hóspede Reserva 408",
      tomadorCpfCnpj: CPF_VALID
    }
  };
  const toolOut = await gerenciarNotaFiscalNfseTool.execute(
    { acao: "CONSULTAR_OU_INICIAR_CONFERENCIA" },
    {
      data_hora_atual: "2026-12-16T10:00:00-03:00",
      telefone_remetente: "5522999112233",
      estado_atual: "IN_STAY_CONCIERGE",
      hospede: { id: "1", nome: "Hóspede Reserva 408" },
      reserva_ativa: {
        id: "RES-408-1207",
        raw_id: 1207,
        imovel_id: "8",
        nome_imovel: "Flat 408",
        data_checkin: "2026-12-15",
        data_checkout: "2026-12-16",
        status_pagamento: "PAGO_INTEGRALMENTE"
      },
      runtime: { db, conversation: conv }
    }
  );
  assert.equal(toolOut.status, "SUCESSO_EXECUTADO");
  assert.equal(toolOut.dados.valorServico, 252, "Sofia tool must reflect paid amount 252 even if prior state had 240");
  assert.equal(toolOut.dados.valorOriginal, 252);

  // 5B. Troca de Flat (2 segmentos de 240, pagamento único de 504 no cartão registrado no segmento ativo) -> 504 (sem dupla contagem!)
  const rmGroup = "rm_grp_408_509";
  const seg1 = makeRes408({
    id: 1601,
    code: "RES-408-1601-P1",
    roomMoveGroupId: rmGroup,
    roomMoveIndex: 1,
    isRoomMoveHistoricalSegment: true,
    checkinDate: "2026-12-14",
    checkoutDate: "2026-12-15",
    totalAmount: 240,
    paidAmount: 0,
    amountPaid: 0,
    payments: [],
    paymentStatus: "pago_total"
  });
  const seg2 = makeRes408({
    id: 1602,
    code: "RES-509-1602",
    flatId: 10,
    flatNumber: "509",
    roomMoveGroupId: rmGroup,
    roomMoveIndex: 2,
    isRoomMoveHistoricalSegment: false,
    checkinDate: "2026-12-15",
    checkoutDate: "2026-12-16",
    totalAmount: 240,
    paidAmount: 504,
    amountPaid: 504,
    payments: [{ id: "pay_rm_504", amount: 504, method: "cartao_credito" }],
    paymentStatus: "pago_total"
  });
  db.reservations.push(seg1, seg2);
  const rmAuto = await runCheckoutAutoBillingAndNfse(seg2, { triggerSource: "test_rm_paid" });
  assert.equal(rmAuto.autoInvoiceEmitted, true);
  assert.equal(rmAuto.invoice.valorServico, 504, "Room-move consolidated NFS-e must be 504 (not 480 and not 744)");

  // 5C. PUT /api/pms/reservations/:id em reserva paga no cartão (+5%: 252 sobre diária 240) NÃO cria Taxa de Limpeza fantasma
  const rPut = makeRes408({
    id: 1701,
    code: "RES-408-1701",
    basePixTotalAmount: 240,
    totalAmount: 252,
    totalPrice: 252,
    paidAmount: 252,
    charges: [],
    cleaningFee: 0
  });
  db.reservations.push(rPut);
  const putResp = await fetch(`${baseUrl}/api/pms/reservations/1701`, {
    method: "PUT",
    headers: { "Content-Type": "application/json", Cookie: adminCookie },
    body: JSON.stringify({ notes: "Atualização cadastral sem alterar valor", skipAutoResendWhatsapp: true })
  });
  assert.equal(putResp.status, 200);
  const putJson = await putResp.json();
  const updatedPut = putJson.reservation || putJson;
  assert.equal(updatedPut.cleaningFee || 0, 0, "Must NOT invent phantom cleaningFee=12 from 5% card surcharge");
  assert.equal(updatedPut.paidAmount, 252, "Must preserve paidAmount=252 on PUT edit");
});
