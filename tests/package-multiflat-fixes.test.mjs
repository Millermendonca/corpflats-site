import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// Isola 100% o servidor de teste em arquivo temporário e sem workers/envios externos
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "gfm-pkg-fix-test-"));
const tmpDbPath = path.join(tmpDir, "test-db.json");
process.env.NODE_ENV = "test";
process.env.PORT = "0";
process.env.DATA_FILE = tmpDbPath;
process.env.DATABASE_URL = "";
process.env.ZAPI_DISABLE_ALL = "1";

import {
  evaluateReservationGatewayBannerState,
  consolidatePackageSiblingPayments,
  resolveMultiFlatCreationDefaults,
  validateSimplifiedMultiFlatSubmit,
} from "../artifacts/limpeza/src/lib/package-reservation-helpers.ts";
import {
  deriveFlatTariffQuoteForOccupancy,
  applyTariffQuoteToFlatState,
  resolveEntityFixedTariff,
} from "../artifacts/limpeza/src/lib/simplified-reservation-pricing.ts";
import {
  cancelSinglePackageFlat,
  dispatchPackagePreReservationCreated,
  computePackageSummary,
} from "../artifacts/api-server/package-reservations-service.mjs";
import {
  DEFAULT_WHATSAPP_TEMPLATES,
  resolveWhatsAppTags,
  renderTemplateButtons,
  sanitizeButtonsForHydratedTemplate,
  ensureCorpFlatsBootMigrations,
  scheduleUpcomingReservationTriggers,
} from "../artifacts/api-server/zapi-service.mjs";

const serverMod = await import("../artifacts/api-server/demo-server.mjs");
const {
  httpServer,
  db,
  matchInterExtratoPixForReservation,
  isInterCobUnclaimedForReservation,
  appendRejectedPixRefs,
  updateMultiFlatPackageFromPayload,
  calculatePmsTariffQuote,
  sweepExpiredPreReservations,
} = serverMod;

after(() => {
  try {
    httpServer?.close();
  } catch {}
  try {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  } catch {}
  setTimeout(() => process.exit(0), 50).unref();
});

// ============================================================================
// 1. FRONTEND PURE HELPERS — Banner Honesto, Consolidação, Defaults e Validação
// ============================================================================

test("evaluateReservationGatewayBannerState: não mostra banner verde para PIX pendente só com pixTxId", () => {
  const pendingRes = {
    id: 101,
    code: "RES-101",
    status: "pre_reserva",
    paymentStatus: "pendente",
    paidAmount: 0,
    totalAmount: 900,
    pixTxId: "CFPKG12345690000",
    pixEndToEndId: null,
    paidAt: null,
  };
  const st = evaluateReservationGatewayBannerState(pendingRes, [pendingRes]);
  assert.equal(st.showConfirmedBanner, false);
  assert.equal(st.showPendingPixBanner, true);
  assert.equal(st.pixTxId, "CFPKG12345690000");
});

test("evaluateReservationGatewayBannerState: não mostra verde se pixEndToEndId sobrou em reserva com paidAmount 0 e pendente", () => {
  const staleRes = {
    id: 102,
    code: "RES-102",
    status: "pre_reserva",
    paymentStatus: "pendente",
    paidAmount: 0,
    totalAmount: 900,
    pixTxId: "CFPKG123456",
    pixEndToEndId: "E00416968202612061000ABC12345678",
    paidAt: null,
  };
  const st = evaluateReservationGatewayBannerState(staleRes, [staleRes]);
  assert.equal(st.showConfirmedBanner, false);
  assert.equal(st.showPendingPixBanner, true);
});

test("evaluateReservationGatewayBannerState: mostra banner verde Inter apenas quando pago + E2E real", () => {
  const paidRes = {
    id: 103,
    code: "RES-103",
    status: "confirmada",
    paymentStatus: "pago_total",
    paidAmount: 1500,
    totalAmount: 1500,
    pixTxId: "CFPKG999888",
    pixEndToEndId: "E00416968202612061500REAL1234567",
    paidAt: "2026-12-06T18:00:00.000Z",
  };
  const st = evaluateReservationGatewayBannerState(paidRes, [paidRes]);
  assert.equal(st.showConfirmedBanner, true);
  assert.equal(st.showPendingPixBanner, false);
  assert.equal(st.confirmedTitle, "PIX Confirmado pelo Banco Central (Inter)");
  assert.equal(st.pixEndToEndId, "E00416968202612061500REAL1234567");
});

test("evaluateReservationGatewayBannerState: faturado boleto não exibe banner verde nem PIX pendente", () => {
  const fatRes = {
    id: 104,
    status: "confirmada",
    paymentStatus: "pendente",
    paidAmount: 0,
    totalAmount: 2000,
    isFaturadoBoleto: true,
    paymentMethod: "boleto_faturado",
    pixTxId: "OLDTXID123",
  };
  const st = evaluateReservationGatewayBannerState(fatRes, [fatRes], { isFaturadoBoleto: true });
  assert.equal(st.showConfirmedBanner, false);
  assert.equal(st.showPendingPixBanner, false);
});

test("consolidatePackageSiblingPayments: consolida rateios _f1/_f2/_f3 e E2E compartilhado sem perder centavos", () => {
  const siblings = [
    {
      id: 201,
      status: "confirmada",
      paymentStatus: "pago_total",
      paidAmount: 333.33,
      payments: [
        {
          id: "pay_100_f1",
          amount: 333.33,
          method: "pix",
          date: "2026-12-06T12:00",
          notes: "Pagamento integral (rateado p/ Flat 113)",
          endToEndId: "E00416968202612061200PKG10000001",
        },
      ],
    },
    {
      id: 202,
      status: "confirmada",
      paymentStatus: "pago_total",
      paidAmount: 333.33,
      payments: [
        {
          id: "pay_100_f2",
          amount: 333.33,
          method: "pix",
          date: "2026-12-06T12:00",
          notes: "Pagamento integral (rateado p/ Flat 114)",
          endToEndId: "E00416968202612061200PKG10000001",
        },
      ],
    },
    {
      id: 203,
      status: "confirmada",
      paymentStatus: "pago_total",
      paidAmount: 333.34,
      payments: [
        {
          id: "pay_100_f3",
          amount: 333.34,
          method: "pix",
          date: "2026-12-06T12:00",
          notes: "Pagamento integral (rateado p/ Flat 116)",
          endToEndId: "E00416968202612061200PKG10000001",
        },
      ],
    },
  ];
  const consolidated = consolidatePackageSiblingPayments(siblings, "pix", "2026-12-06T12:00");
  assert.equal(consolidated.length, 1);
  assert.equal(consolidated[0].amount, 1000);
  assert.equal(consolidated[0].endToEndId, "E00416968202612061200PKG10000001");
  assert.equal(consolidated[0].notes, "Pagamento integral");
});

test("resolveMultiFlatCreationDefaults: WhatsApp lote entra como pré-reserva pendente, OTA entra pago, PJ Faturado entra boleto", () => {
  const wa = resolveMultiFlatCreationDefaults({ channel: "whatsapp" });
  assert.equal(wa.status, "pre_reserva");
  assert.equal(wa.paymentStatus, "pendente");
  assert.equal(wa.clearSyntheticPayments, true);
  assert.equal(wa.holdPreset, "2h");

  const pjFat = resolveMultiFlatCreationDefaults({ channel: "whatsapp", isFaturadoBoleto: true });
  assert.equal(pjFat.status, "confirmada");
  assert.equal(pjFat.paymentStatus, "pendente");
  assert.equal(pjFat.paymentMethod, "boleto_faturado");

  const booking = resolveMultiFlatCreationDefaults({ channel: "booking" });
  assert.equal(booking.status, "confirmada");
  assert.equal(booking.paymentStatus, "pago_total");
  assert.equal(booking.paymentMethod, "booking");

  const b2b = resolveMultiFlatCreationDefaults({ channel: "b2b", b2bPaymentType: "VIRTUAL_CARD" });
  assert.equal(b2b.status, "confirmada");
  assert.equal(b2b.paymentStatus, "pendente");
  assert.equal(b2b.paymentMethod, "vcn_b2b");
});

test("validateSimplifiedMultiFlatSubmit: bloqueia flat duplicado em datas sobrepostas e aceita em datas distintas", () => {
  const flatsList = [
    { id: 1, number: "113" },
    { id: 2, number: "114" },
  ];
  const dupErr = validateSimplifiedMultiFlatSubmit({
    channel: "whatsapp",
    requesterType: "other_person",
    companyId: "",
    selectedCompany: null,
    companyRequesterId: "",
    requesterName: "João Solicitante",
    flatsList,
    flats: [
      { uid: "f1", flatId: "1", sameDatesAsPrimary: false, checkinDate: "2026-12-10", checkoutDate: "2026-12-12", guest1: { name: "" }, dailyRates: [], charges: [] },
      { uid: "f2", flatId: "1", sameDatesAsPrimary: true, checkinDate: "2026-12-10", checkoutDate: "2026-12-12", guest1: { name: "" }, dailyRates: [], charges: [] },
    ],
  });
  assert.ok(dupErr);
  assert.match(dupErr.title, /duplicado/i);

  const okDifferentDates = validateSimplifiedMultiFlatSubmit({
    channel: "whatsapp",
    requesterType: "other_person",
    companyId: "",
    selectedCompany: null,
    companyRequesterId: "",
    requesterName: "João Solicitante",
    flatsList,
    flats: [
      { uid: "f1", flatId: "1", sameDatesAsPrimary: false, checkinDate: "2026-12-10", checkoutDate: "2026-12-12", guest1: { name: "" }, dailyRates: [], charges: [] },
      { uid: "f2", flatId: "1", sameDatesAsPrimary: false, checkinDate: "2026-12-12", checkoutDate: "2026-12-14", guest1: { name: "" }, dailyRates: [], charges: [] },
    ],
  });
  assert.equal(okDifferentDates, null);
});

// ============================================================================
// 2. BACKEND — Blindagem contra Falso Positivo no Extrato Inter PIX
// ============================================================================

test("matchInterExtratoPixForReservation: bloqueia PIX anterior à criação, txId curto '1' e 1º nome genérico", () => {
  const createdAt = "2026-12-06T18:00:00.000Z";
  const targetRes = {
    id: 9001,
    code: "RES-9001",
    packageCode: "PKG-184921",
    guestName: "Carlos Eduardo Mendes",
    requesterName: "Carlos Eduardo Mendes",
    guestDocument: "123.456.789-01",
    totalAmount: 1200,
    paidAmount: 0,
    paymentStatus: "pendente",
    pixTxId: "CFPKG184921120000",
    createdAt,
  };
  const emptyDb = { reservations: [targetRes], boletos: [], minibarOrders: [] };

  // Caso A: PIX histórico de 3 dias antes com MESMO valor e MESMO nome -> DEVE SER REJEITADO
  const preCreationTx = {
    tipoOperacao: "C",
    tipoTransacao: "PIX",
    valor: "1200.00",
    dataInclusao: "2026-12-03T15:00:00.000Z",
    titulo: "Pix recebido - Carlos Eduardo Mendes",
    detalhes: {
      endToEndId: "E00416968202612031500OLDTX000001",
      nomePagador: "Carlos Eduardo Mendes",
      cpfCnpjPagador: "12345678901",
    },
  };
  assert.equal(matchInterExtratoPixForReservation(targetRes, [preCreationTx], emptyDb), null);

  // Caso B: txId curto "1" que existiria como substring dentro de PKG184921 -> DEVE SER REJEITADO
  const shortTxIdBug = {
    tipoOperacao: "C",
    tipoTransacao: "PIX",
    valor: "450.00",
    dataInclusao: "2026-12-06T18:05:00.000Z",
    titulo: "Pix recebido - Outro Cliente Qualquer",
    detalhes: {
      txId: "1",
      endToEndId: "E00416968202612061805SHORTTX0001",
      nomePagador: "Maria Fernanda Souza",
    },
  };
  assert.equal(matchInterExtratoPixForReservation(targetRes, [shortTxIdBug], emptyDb), null);

  // Caso C: Apenas o 1º nome ("Carlos") bate, mas sobrenome é de outra pessoa -> DEVE SER REJEITADO
  const firstNameOnlyTx = {
    tipoOperacao: "C",
    tipoTransacao: "PIX",
    valor: "1200.00",
    dataInclusao: "2026-12-06T18:06:00.000Z",
    titulo: "Pix recebido - Carlos Alberto Pereira",
    detalhes: {
      endToEndId: "E00416968202612061806CARLOS00001",
      nomePagador: "Carlos Alberto Pereira",
      cpfCnpjPagador: "99988877766",
    },
  };
  assert.equal(matchInterExtratoPixForReservation(targetRes, [firstNameOnlyTx], emptyDb), null);

  // Caso D: PIX legítimo pós-criação com mesmo valor + nome completo (2+ tokens) -> DEVE SER ACEITO
  const validNameTx = {
    tipoOperacao: "C",
    tipoTransacao: "PIX",
    valor: "1200.00",
    dataInclusao: "2026-12-06T18:10:00.000Z",
    titulo: "Pix recebido - Carlos Eduardo Mendes",
    detalhes: {
      endToEndId: "E00416968202612061810VALID000001",
      nomePagador: "Carlos Eduardo Mendes",
    },
  };
  const matched = matchInterExtratoPixForReservation(targetRes, [validNameTx], emptyDb);
  assert.ok(matched);
  assert.equal(matched.endToEndId, "E00416968202612061810VALID000001");

  // Caso E: Se esse E2E foi desmarcado manualmente (rejectedPixEndToEndIds), NÃO pode re-vincular!
  appendRejectedPixRefs(targetRes, [matched.endToEndId]);
  assert.equal(matchInterExtratoPixForReservation(targetRes, [validNameTx], emptyDb), null);
  assert.equal(
    isInterCobUnclaimedForReservation(
      { endToEndId: matched.endToEndId, horario: "2026-12-06T18:10:00.000Z" },
      targetRes
    ),
    false
  );

  // Caso F: E2E já usado em outra reserva paga ou pedido de frigobar -> DEVE SER REJEITADO
  const otherPaidRes = {
    id: 9002,
    code: "RES-9002",
    paymentStatus: "pago_total",
    paidAmount: 1200,
    pixEndToEndId: "E00416968202612061815CLAIMED0001",
  };
  const dbWithClaimed = { reservations: [targetRes, otherPaidRes], boletos: [], minibarOrders: [] };
  const claimedTx = {
    tipoOperacao: "C",
    tipoTransacao: "PIX",
    valor: "1200.00",
    dataInclusao: "2026-12-06T18:15:00.000Z",
    detalhes: {
      txId: "CFPKG184921120000",
      endToEndId: "E00416968202612061815CLAIMED0001",
      nomePagador: "Carlos Eduardo Mendes",
    },
  };
  assert.equal(matchInterExtratoPixForReservation(targetRes, [claimedTx], dbWithClaimed), null);
});

// ============================================================================
// 3. BACKEND — Edição Atômica de Pacote Multi-Flat (updateMultiFlatPackageFromPayload)
// ============================================================================

test("updateMultiFlatPackageFromPayload: atualiza flats existentes, adiciona novo flat e recalcula total consolidado", async () => {
  const pkgCode = "PKG-TEST99";
  const r1 = {
    id: 95001,
    code: "RES-95001",
    packageId: pkgCode,
    packageCode: pkgCode,
    packageIndex: 1,
    packageTotalFlats: 2,
    isPackageReservation: true,
    flatId: 1,
    flatNumber: "113",
    checkinDate: "2026-12-20",
    checkoutDate: "2026-12-22",
    guestName: "Hóspede Um",
    guestCount: 1,
    channel: "whatsapp",
    status: "pre_reserva",
    paymentStatus: "pendente",
    paidAmount: 0,
    payments: [],
    dailyRate: 250,
    dailyRates: [
      { date: "2026-12-20", rate: 250, channel: "whatsapp" },
      { date: "2026-12-21", rate: 250, channel: "whatsapp" },
    ],
    charges: [],
    totalAmount: 500,
    createdAt: "2026-12-06T18:00:00.000Z",
  };
  const r2 = {
    ...r1,
    id: 95002,
    code: "RES-95002",
    packageIndex: 2,
    flatId: 2,
    flatNumber: "114",
    guestName: "Hóspede Dois",
    dailyRates: [
      { date: "2026-12-20", rate: 250, channel: "whatsapp" },
      { date: "2026-12-21", rate: 250, channel: "whatsapp" },
    ],
    charges: [],
    totalAmount: 500,
  };
  db.reservations.push(r1, r2);

  const result = await updateMultiFlatPackageFromPayload(
    pkgCode,
    {
      channel: "whatsapp",
      status: "pre_reserva",
      requesterType: "other_person",
      requesterName: "Solicitante Lote",
      requesterPhone: "(22) 99999-8888",
      paymentStatus: "pendente",
      paidAmount: 0,
      payments: [],
      charges: [{ id: "chg_pkg_1", type: "other", title: "Taxa Geral Pacote", amount: 100 }],
      packageFlats: [
        {
          id: 95001,
          flatId: 1,
          checkinDate: "2026-12-20",
          checkoutDate: "2026-12-22",
          guestCount: 1,
          guestName: "Hóspede Um Editado",
          dailyRates: [
            { date: "2026-12-20", rate: 300, channel: "whatsapp" },
            { date: "2026-12-21", rate: 300, channel: "whatsapp" },
          ],
          charges: [],
        },
        {
          id: 95002,
          flatId: 2,
          checkinDate: "2026-12-20",
          checkoutDate: "2026-12-22",
          guestCount: 2,
          guestName: "Hóspede Dois Editado",
          dailyRates: [
            { date: "2026-12-20", rate: 280, channel: "whatsapp" },
            { date: "2026-12-21", rate: 280, channel: "whatsapp" },
          ],
          charges: [],
        },
        {
          // Novo 3º flat adicionado na edição do pacote!
          flatId: 3,
          checkinDate: "2026-12-20",
          checkoutDate: "2026-12-22",
          guestCount: 1,
          guestName: "",
          informGuestsLater: true,
          dailyRates: [
            { date: "2026-12-20", rate: 250, channel: "whatsapp" },
            { date: "2026-12-21", rate: 250, channel: "whatsapp" },
          ],
          charges: [],
        },
      ],
    },
    { userName: "Teste" }
  );

  assert.equal(result.packageCode, pkgCode);
  assert.equal(result.reservations.length, 3);
  // 600 (Flat 1) + 100 (Taxa Geral no Flat 1) + 560 (Flat 2) + 500 (Flat 3) = 1760
  assert.equal(result.summary.totalAmount, 1760);
  const f1After = result.reservations.find((r) => r.id === 95001);
  const f2After = result.reservations.find((r) => r.id === 95002);
  const f3After = result.reservations.find((r) => r.id !== 95001 && r.id !== 95002);
  assert.ok(f1After && f2After && f3After);
  assert.equal(f1After.guestName, "Hóspede Um Editado");
  assert.equal(f1After.charges.some((c) => c.isPackageCharge && c.amount === 100), true);
  assert.equal(f2After.guestName, "Hóspede Dois Editado");
  assert.equal(f3After.packageCode, pkgCode);
  assert.equal(f3After.packageTotalFlats, 3);

  // Simula um falso PIX Inter anexado aos 3 flats e testa unmarkPaid limpando pacote inteiro + bloqueando re-vinculação do E2E
  const falseE2e = "E00416968202612061900FALSE000001";
  for (const r of result.reservations) {
    r.status = "confirmada";
    r.paymentStatus = "pago_total";
    r.paidAmount = r.totalAmount;
    r.pixEndToEndId = falseE2e;
    r.paidAt = "2026-12-06T19:00:00.000Z";
    r.payments = [{ id: `pay_false_${r.id}`, amount: r.totalAmount, method: "pix", endToEndId: falseE2e }];
  }

  const unmarked = await updateMultiFlatPackageFromPayload(
    pkgCode,
    {
      channel: "whatsapp",
      status: "pre_reserva",
      requesterType: "other_person",
      requesterName: "Solicitante Lote",
      requesterPhone: "(22) 99999-8888",
      paymentStatus: "pendente",
      paidAmount: 0,
      payments: [],
      unmarkPaid: true,
      clearGatewayEvidence: true,
      charges: [{ id: "chg_pkg_1", type: "other", title: "Taxa Geral Pacote", amount: 100 }],
      packageFlats: result.reservations.map((r) => ({
        id: r.id,
        flatId: r.flatId,
        checkinDate: r.checkinDate,
        checkoutDate: r.checkoutDate,
        guestCount: r.guestCount,
        guestName: r.guestName,
        informGuestsLater: r.informGuestsLater,
        dailyRates: r.dailyRates,
        charges: (r.charges || []).filter((c) => !c.isPackageCharge),
      })),
    },
    { userName: "Teste" }
  );

  assert.equal(unmarked.summary.paidAmount, 0);
  assert.equal(unmarked.summary.isPaid, false);
  for (const r of unmarked.reservations) {
    assert.equal(r.paymentStatus, "pendente");
    assert.equal(r.paidAmount, 0);
    assert.equal(r.pixEndToEndId, null);
    assert.equal(r.paidAt, null);
    assert.ok(Array.isArray(r.rejectedPixEndToEndIds) && r.rejectedPixEndToEndIds.includes(falseE2e));
  }

  // Confirma que o extrator NÃO consegue re-vincular o E2E rejeitado em nenhum flat do pacote!
  const retryFalseTx = {
    tipoOperacao: "C",
    tipoTransacao: "PIX",
    valor: "1760.00",
    dataInclusao: "2026-12-06T19:05:00.000Z",
    detalhes: {
      endToEndId: falseE2e,
      nomePagador: "Solicitante Lote",
    },
  };
  assert.equal(
    matchInterExtratoPixForReservation(unmarked.reservations[0], [retryFalseTx], {
      reservations: unmarked.reservations,
      boletos: [],
      minibarOrders: [],
    }),
    null
  );
});

// ============================================================================
// 4. BACKEND — Troca de Número dos 3 Flats na Edição (Sem Duplicar para 6 Flats!)
// ============================================================================

test("updateMultiFlatPackageFromPayload: trocar número dos 3 flats atualiza no lugar sem criar 3 extras (com e sem id)", async () => {
  const pkgCode = "PKG-SWAP3";
  const flatsToPick = (db.flats || []).slice(0, 6);
  assert.ok(flatsToPick.length >= 6, "precisa de pelo menos 6 flats no db de teste");
  const [fA, fB, fC, fD, fE, fF] = flatsToPick;

  const mkSib = (id, idx, fl, guestName) => ({
    id,
    code: `RES-${fl.number}-${id}`,
    reservationCode: `RES-${fl.number}-${id}`,
    packageId: pkgCode,
    packageCode: pkgCode,
    packageIndex: idx,
    packageTotalFlats: 3,
    isPackageReservation: true,
    isPackagePrimary: idx === 1,
    flatId: fl.id,
    flatNumber: String(fl.number),
    checkinDate: "2027-01-10",
    checkoutDate: "2027-01-12",
    guestName,
    guestCount: 1,
    channel: "whatsapp",
    status: "pre_reserva",
    paymentStatus: "pendente",
    paidAmount: 0,
    payments: [],
    dailyRate: 250,
    dailyRates: [
      { date: "2027-01-10", rate: 250, channel: "whatsapp" },
      { date: "2027-01-11", rate: 250, channel: "whatsapp" },
    ],
    charges: [],
    totalAmount: 500,
    createdAt: "2026-12-06T20:00:00.000Z",
  });

  const s1 = mkSib(96001, 1, fA, "Hóspede A");
  const s2 = mkSib(96002, 2, fB, "Hóspede B");
  const s3 = mkSib(96003, 3, fC, "Hóspede C");
  db.reservations.push(s1, s2, s3);

  // Simula cleaningRequest automático no flat antigo fA que deve ser limpo após a troca
  if (!Array.isArray(db.cleaningRequests)) db.cleaningRequests = [];
  const oldClean = {
    id: 96999,
    flatId: fA.id,
    flatNumber: String(fA.number),
    requestDate: "2027-01-10",
    source: "auto",
    arrivingGuest: "Hóspede A",
    autoReservationId: s1.id,
    autoReservationCode: s1.code,
    twinBeds: true,
  };
  db.cleaningRequests.push(oldClean);

  // 1) Troca os 3 flats SEM enviar id (simulando o bug antigo) — blindagem backend deve parear e NÃO duplicar!
  const swappedWithoutIds = await updateMultiFlatPackageFromPayload(
    pkgCode,
    {
      channel: "whatsapp",
      status: "pre_reserva",
      requesterType: "other_person",
      requesterName: "Solicitante Troca",
      requesterPhone: "(22) 99999-1111",
      paymentStatus: "pendente",
      paidAmount: 0,
      payments: [],
      packageFlats: [
        { flatId: fD.id, checkinDate: "2027-01-10", checkoutDate: "2027-01-12", guestCount: 1, guestName: "Hóspede A", dailyRates: s1.dailyRates, charges: [] },
        { flatId: fE.id, checkinDate: "2027-01-10", checkoutDate: "2027-01-12", guestCount: 1, guestName: "Hóspede B", dailyRates: s2.dailyRates, charges: [] },
        { flatId: fF.id, checkinDate: "2027-01-10", checkoutDate: "2027-01-12", guestCount: 1, guestName: "Hóspede C", dailyRates: s3.dailyRates, charges: [] },
      ],
    },
    { userName: "Admin Teste" }
  );

  assert.equal(swappedWithoutIds.reservations.length, 3, "NÃO pode duplicar de 3 para 6 flats!");
  assert.deepEqual(
    swappedWithoutIds.reservations.map((r) => r.id).sort((a, b) => a - b),
    [96001, 96002, 96003]
  );
  assert.deepEqual(
    swappedWithoutIds.reservations.map((r) => String(r.flatNumber)).sort(),
    [String(fD.number), String(fE.number), String(fF.number)].sort()
  );
  assert.equal(oldClean.autoReservationId, null, "Instrução automática do flat antigo deve ser limpa");

  // 2) Agora troca de volta ENVIANDO id (comportamento padrão corrigido no frontend)
  const swappedWithIds = await updateMultiFlatPackageFromPayload(
    pkgCode,
    {
      channel: "whatsapp",
      status: "pre_reserva",
      requesterType: "other_person",
      requesterName: "Solicitante Troca",
      requesterPhone: "(22) 99999-1111",
      paymentStatus: "pendente",
      paidAmount: 0,
      payments: [],
      packageFlats: [
        { id: 96001, flatId: fA.id, checkinDate: "2027-01-10", checkoutDate: "2027-01-12", guestCount: 1, guestName: "Hóspede A", dailyRates: s1.dailyRates, charges: [] },
        { id: 96002, flatId: fB.id, checkinDate: "2027-01-10", checkoutDate: "2027-01-12", guestCount: 1, guestName: "Hóspede B", dailyRates: s2.dailyRates, charges: [] },
        { id: 96003, flatId: fC.id, checkinDate: "2027-01-10", checkoutDate: "2027-01-12", guestCount: 1, guestName: "Hóspede C", dailyRates: s3.dailyRates, charges: [] },
      ],
    },
    { userName: "Admin Teste" }
  );
  assert.equal(swappedWithIds.reservations.length, 3);
  assert.deepEqual(
    swappedWithIds.reservations.map((r) => String(r.flatNumber)).sort(),
    [String(fA.number), String(fB.number), String(fC.number)].sort()
  );
});

// ============================================================================
// 5. BACKEND — Cancelamento Silencioso Limpa Filas (WhatsApp / E-mail / Café / Governança)
// ============================================================================

test("cancelSinglePackageFlat (cancelWholePackage): cancela pacote sem disparar mensagens e limpa filas pendentes", async () => {
  const pkgCode = "PKG-SILENT1";
  const r1 = {
    id: 97001,
    code: "RES-201-97001",
    packageId: pkgCode,
    packageCode: pkgCode,
    packageIndex: 1,
    isPackagePrimary: true,
    flatId: 1,
    flatNumber: "201",
    checkinDate: "2027-02-05",
    checkoutDate: "2027-02-07",
    guestName: "Hóspede Silencioso 1",
    guestPhone: "22999990001",
    status: "pre_reserva",
    paymentStatus: "pendente",
    totalAmount: 400,
    paidAmount: 0,
  };
  const r2 = {
    ...r1,
    id: 97002,
    code: "RES-202-97002",
    packageIndex: 2,
    isPackagePrimary: false,
    flatId: 2,
    flatNumber: "202",
    guestName: "Hóspede Silencioso 2",
    guestPhone: "22999990002",
  };
  const localDb = {
    reservations: [r1, r2],
    flats: [
      { id: 1, number: "201" },
      { id: 2, number: "202" },
    ],
    whatsappQueue: [
      { id: "wq1", reservationId: 97001, reservationCode: r1.code, status: "scheduled" },
      { id: "wq2", packageCode: pkgCode, status: "pending" },
    ],
    emailQueue: [
      { id: "eq1", reservationId: r2.code, status: "pending" },
      { id: "eq2", packageCode: pkgCode, status: "scheduled" },
    ],
    breakfastOrders: [{ id: "bf1", reservationCode: r1.code, status: "pending" }],
    cleaningRequests: [
      { id: "cr1", flatId: 1, flatNumber: "201", requestDate: "2027-02-07", source: "checkout", status: "pending" },
    ],
  };

  let externalCalls = 0;
  const out = await cancelSinglePackageFlat(
    localDb,
    r1,
    { cancelWholePackage: true, refundResolution: "no_refund", reason: "Limpeza silenciosa" },
    {
      baseUrl: "https://corpflats.com.br",
      sendZapiMessage: async () => { externalCalls++; return { success: true }; },
      sendEmailAsync: async () => { externalCalls++; return { ok: true }; },
    }
  );

  assert.equal(externalCalls, 0, "Zero mensagens externas devem ser enviadas");
  assert.equal(out.cancelledItems.length, 2);
  assert.equal(r1.status, "cancelada");
  assert.equal(r2.status, "cancelada");
  assert.ok(localDb.whatsappQueue.every((q) => q.status === "cancelled"));
  assert.ok(localDb.emailQueue.every((q) => q.status === "cancelled"));
  assert.equal(localDb.breakfastOrders[0].status, "cancelled");
  assert.equal(localDb.cleaningRequests[0].status, "deleted");
});

// ============================================================================
// 6. BACKEND — Auditoria Completa de Mensagens e Links ao Criar Pacote (Pré-Reserva e Confirmada)
// ============================================================================

test("dispatchPackagePreReservationCreated: pré-reserva envia 1 resumo ao solicitante; confirmada envia solicitante + instruções e links individuais a cada hóspede", async () => {
  const pkgPre = "PKG-MSGPRE1";
  const localDbPre = {
    settings: { hotelName: "CorpFlats", adminWhatsApp: "5522997124021" },
    zapiConfig: { guestGuidePdfUrl: "/api/storage/files/documents/Manual_do_Hospede_CorpFlats.pdf", guestGuidePdfName: "Manual_do_Hospede_CorpFlats.pdf" },
    reservations: [
      {
        id: 98001,
        code: "RES-301-98001",
        packageId: pkgPre,
        packageCode: pkgPre,
        packageIndex: 1,
        isPackagePrimary: true,
        requesterPortalToken: "REQ_TOK_PRE1",
        requesterType: "other_person",
        requesterName: "Mariana Solicitante",
        requesterPhone: "22999001122",
        requesterEmail: "mariana@empresa.com",
        flatId: 1,
        flatNumber: "301",
        checkinDate: "2027-03-10",
        checkoutDate: "2027-03-12",
        checkinTime: "14:00",
        checkoutTime: "12:00",
        guestName: "João Silva",
        guestPhone: "22999003344",
        guestCount: 1,
        includeBreakfast: true,
        status: "pre_reserva",
        paymentStatus: "pendente",
        totalAmount: 600,
        paidAmount: 0,
        pixCopiaECola: "00020126360014br.gov.bcb.pix01144796481300016552040000530398654071800.005802BR5913CORPFLATS6006CAMPOS62070503***6304ABCD",
        packagePixCopiaECola: "00020126360014br.gov.bcb.pix01144796481300016552040000530398654071800.005802BR5913CORPFLATS6006CAMPOS62070503***6304ABCD",
        holdDurationLabel: "2 horas",
        expiresAt: new Date(Date.now() + 2 * 3600000).toISOString(),
      },
      {
        id: 98002,
        code: "RES-302-98002",
        packageId: pkgPre,
        packageCode: pkgPre,
        packageIndex: 2,
        isPackagePrimary: false,
        requesterPortalToken: "REQ_TOK_PRE1",
        requesterType: "other_person",
        requesterName: "Mariana Solicitante",
        requesterPhone: "22999001122",
        requesterEmail: "mariana@empresa.com",
        flatId: 2,
        flatNumber: "302",
        checkinDate: "2027-03-10",
        checkoutDate: "2027-03-12",
        checkinTime: "14:00",
        checkoutTime: "12:00",
        guestName: "Pedro Santos",
        guestPhone: "22999005566",
        guestCount: 1,
        includeBreakfast: false,
        status: "pre_reserva",
        paymentStatus: "pendente",
        totalAmount: 600,
        paidAmount: 0,
      },
      {
        id: 98003,
        code: "RES-303-98003",
        packageId: pkgPre,
        packageCode: pkgPre,
        packageIndex: 3,
        isPackagePrimary: false,
        requesterPortalToken: "REQ_TOK_PRE1",
        requesterType: "other_person",
        requesterName: "Mariana Solicitante",
        requesterPhone: "22999001122",
        requesterEmail: "mariana@empresa.com",
        flatId: 3,
        flatNumber: "303",
        checkinDate: "2027-03-10",
        checkoutDate: "2027-03-12",
        checkinTime: "14:00",
        checkoutTime: "12:00",
        guestName: "Lucas Oliveira",
        guestPhone: "22999007788",
        guestCount: 1,
        includeBreakfast: true,
        status: "pre_reserva",
        paymentStatus: "pendente",
        totalAmount: 600,
        paidAmount: 0,
      },
    ],
  };

  const preSentWa = [];
  const preSentEmails = [];
  const preOut = await dispatchPackagePreReservationCreated(localDbPre, pkgPre, "https://corpflats.com.br", {
    fastDelay: true,
    skipWhatsAppPreCheck: true,
    sendZapiMessage: async (_cfg, opts) => {
      preSentWa.push(opts);
      return { success: true, messageId: `mock_pre_${preSentWa.length}` };
    },
    sendEmailAsync: async (opts) => {
      preSentEmails.push(opts);
      return { ok: true };
    },
  });

  assert.equal(preOut.sentWhatsapp, true);
  assert.equal(preOut.sentEmail, true);
  assert.equal(preSentWa.length, 1, "Pré-reserva dispara apenas 1 msg consolidada para o solicitante");
  assert.equal(preSentWa[0].phone, "5522999001122");
  assert.match(preSentWa[0].message, /Flat 301/);
  assert.match(preSentWa[0].message, /Flat 302/);
  assert.match(preSentWa[0].message, /Flat 303/);
  assert.match(preSentWa[0].message, /1\.800,00/);
  // Enxuta e sem link/PIX no corpo (apenas botões interativos)
  assert.doesNotMatch(preSentWa[0].message, /https?:\/\//i, "Pré-reserva multi-flat NÃO deve ter URL crua no corpo");
  assert.doesNotMatch(preSentWa[0].message, /000201/, "Pré-reserva multi-flat NÃO deve ter PIX Copia e Cola no corpo");
  assert.ok(preSentWa[0].message.length < 850, `Mensagem multi-flat deve ser enxuta (atual: ${preSentWa[0].message.length} chars)`);
  assert.equal(preSentWa[0].buttons.length, 2, "Deve enviar exatamente 2 botões CTA (Portal + Copiar PIX)");
  assert.ok(preSentWa[0].buttons.some((b) => b.url?.includes("/solicitante/PKG-MSGPRE1")));
  assert.ok(preSentWa[0].buttons.some((b) => b.url?.includes("/copiar-pix/PKG-MSGPRE1")));
  const preSanitized = sanitizeButtonsForHydratedTemplate(preSentWa[0].buttons, {});
  assert.equal(preSanitized.demotedUrlButtons.length, 0, "Nenhum botão pode ser rebaixado para texto no corpo");

  // Agora testa pacote CONFIRMADO (3 flats, todos com hóspedes identificados) -> envia solicitante + cada hóspede com links e PDF!
  const pkgConf = "PKG-MSGCONF1";
  const localDbConf = {
    settings: { hotelName: "CorpFlats", adminWhatsApp: "5522997124021" },
    zapiConfig: { guestGuidePdfUrl: "/api/storage/files/documents/Manual_do_Hospede_CorpFlats.pdf", guestGuidePdfName: "Manual_do_Hospede_CorpFlats.pdf" },
    reservations: localDbPre.reservations.map((r, i) => ({
      ...r,
      id: 99001 + i,
      code: `RES-${301 + i}-${99001 + i}`,
      packageId: pkgConf,
      packageCode: pkgConf,
      status: "confirmada",
      paymentStatus: "pago_total",
      paidAmount: 600,
      hideFinancialForGuest: true,
    })),
  };

  const confSentWa = [];
  const confSentDocs = [];
  const confOut = await dispatchPackagePreReservationCreated(localDbConf, pkgConf, "https://corpflats.com.br", {
    fastDelay: true,
    skipWhatsAppPreCheck: true,
    sendZapiMessage: async (_cfg, opts) => {
      confSentWa.push(opts);
      return { success: true, messageId: `mock_conf_${confSentWa.length}` };
    },
    sendZapiDocument: async (_cfg, opts) => {
      confSentDocs.push(opts);
      return { success: true, messageId: `mock_doc_${confSentDocs.length}` };
    },
    sendZapiMedia: async (_cfg, opts) => {
      confSentDocs.push(opts);
      return { success: true, messageId: `mock_doc_${confSentDocs.length}` };
    },
    sendEmailAsync: async () => ({ ok: true }),
  });

  assert.equal(confOut.sentWhatsapp, true);
  // Solicitante recebeu o resumo consolidado
  const reqMsgs = confSentWa.filter((m) => m.phone === "5522999001122");
  assert.equal(reqMsgs.length, 1);
  assert.match(reqMsgs[0].message, /PKG-MSGCONF1/);

  // Cada um dos 3 hóspedes recebeu welcome + links (Check-in Online, Área do Hóspede, Café se incluso) + Manual PDF e ZERO valores R$
  for (const [phone, flatNum, code, hasBf] of [
    ["5522999003344", "301", "RES-301-99001", true],
    ["5522999005566", "302", "RES-302-99002", false],
    ["5522999007788", "303", "RES-303-99003", true],
  ]) {
    const guestWelcome = confSentWa.find((m) => m.phone === phone && m.message.includes(`Flat ${flatNum}`));
    assert.ok(guestWelcome, `Hóspede do Flat ${flatNum} deve receber mensagem de boas-vindas`);
    assert.match(guestWelcome.message, new RegExp(code));
    assert.doesNotMatch(guestWelcome.message, /R\$\s*\d/, "Mensagem do hóspede NÃO pode vazar valor financeiro");
    assert.ok(guestWelcome.buttons.some((b) => b.url === `https://corpflats.com.br/pre-checkin/${code}`), "Link de Pré-Checkin obrigatório");
    assert.ok(guestWelcome.buttons.some((b) => b.url === `https://corpflats.com.br/minha-reserva/${code}`), "Link da Área do Hóspede obrigatório");
    if (hasBf) {
      assert.ok(guestWelcome.buttons.some((b) => b.url === `https://corpflats.com.br/cafe/${code}`), "Link do Café obrigatório quando incluso");
    }
    const pdfDoc = confSentDocs.find((d) => d.phone === phone);
    assert.ok(pdfDoc, `Manual PDF deve ser enviado ao hóspede do Flat ${flatNum}`);
    assert.equal(pdfDoc.fileName, "Manual_do_Hospede_CorpFlats.pdf");
  }

  // Confirma que computePackageSummary retorna os campos exatos lidos pelo PackageCreatedSuccessCard
  const sumCheck = computePackageSummary(localDbPre, pkgPre, { baseUrl: "https://corpflats.com.br" });
  assert.ok(sumCheck.pixCopiaECola && sumCheck.pixCopiaECola.startsWith("000201"));
  assert.equal(sumCheck.packagePortalUrl, "https://corpflats.com.br/solicitante/PKG-MSGPRE1?t=REQ_TOK_PRE1");
  assert.equal(sumCheck.packageCopyPixUrl, "https://corpflats.com.br/copiar-pix/PKG-MSGPRE1");
});

// ============================================================================
// 7. BACKEND — Mensagens Enxutas (Pré-Reserva e Confirmada Pendente) Sem Link/PIX no Corpo (Apenas Botões)
// ============================================================================

test("templates de pré-reserva e reserva confirmada pendente (1 flat): texto enxuto, sem URL/PIX no corpo e exatamente 2 botões CTA", () => {
  const baseUrl = "https://corpflats.com.br";
  const mockDb = {
    settings: { hotelName: "CorpFlats", adminWhatsApp: "5522997124021", interConfig: { pixKey: "47964813000165" } },
    siteConfig: { branding: { brandName: "CorpFlats" } },
    zapiConfig: {},
    reservations: [],
  };

  const singlePreRes = {
    id: 99101,
    code: "RES-113-99101",
    flatNumber: "113",
    checkinDate: "2027-04-10",
    checkoutDate: "2027-04-12",
    checkinTime: "14:00",
    checkoutTime: "12:00",
    guestName: "Cornelio Silva",
    guestPhone: "22999570125",
    guestCount: 2,
    includeBreakfast: false,
    channel: "whatsapp",
    status: "pre_reserva",
    paymentStatus: "pendente",
    paymentMethod: "pix",
    totalAmount: 460,
    paidAmount: 0,
    holdDurationLabel: "2 horas",
    expiresAt: new Date(Date.now() + 2 * 3600000).toISOString(),
    pixCopiaECola: "00020126360014br.gov.bcb.pix0114479648130001655204000053039865406460.005802BR5913CORPFLATS6006CAMPOS62070503***63041234",
    pixChargedAmount: 460,
  };

  const singleConfirmedUnpaid = {
    ...singlePreRes,
    id: 99102,
    code: "RES-114-99102",
    flatNumber: "114",
    status: "confirmada",
    paymentStatus: "sinal_pago",
    paidAmount: 100,
    pixChargedAmount: 360,
    pixCopiaECola: "00020126360014br.gov.bcb.pix0114479648130001655204000053039865406360.005802BR5913CORPFLATS6006CAMPOS62070503***63045678",
  };

  const checks = [
    ["tpl_pre_reserva", singlePreRes, "requester"],
    ["tpl_pre_reserva_lembrete", singlePreRes, "requester"],
    ["tpl_payment_pending", singlePreRes, "requester"],
    ["tpl_additional_daily_pending", singleConfirmedUnpaid, "requester"],
    ["tpl_additional_daily_expiring_soon", singleConfirmedUnpaid, "requester"],
    ["tpl_requester_reservation_confirmed", singleConfirmedUnpaid, "requester"],
    ["tpl_new_reservation_direct", singleConfirmedUnpaid, "guest"],
  ];

  for (const [tplId, resObj, target] of checks) {
    const tpl = DEFAULT_WHATSAPP_TEMPLATES.find((t) => t.id === tplId);
    assert.ok(tpl, `Template ${tplId} deve existir`);
    const body = resolveWhatsAppTags(tpl.message, resObj, mockDb, baseUrl, target, tpl);
    const btns = renderTemplateButtons(tpl, resObj, mockDb, baseUrl, target);
    const sanitized = sanitizeButtonsForHydratedTemplate(btns, {});

    assert.doesNotMatch(body, /https?:\/\//i, `${tplId} NÃO deve conter URL crua no corpo:\n${body}`);
    assert.doesNotMatch(body, /000201/, `${tplId} NÃO deve conter PIX Copia e Cola no corpo:\n${body}`);
    assert.doesNotMatch(body, /copiar-pix/i, `${tplId} NÃO deve conter link copiar-pix no corpo:\n${body}`);
    assert.equal(btns.length, 2, `${tplId} deve renderizar exatamente 2 botões CTA`);
    assert.equal(sanitized.formattedActions.length, 2, `${tplId} deve manter os 2 botões nativos no WhatsApp`);
    assert.equal(sanitized.demotedUrlButtons.length, 0, `${tplId} NÃO pode rebaixar botão para link no corpo`);
    assert.ok(btns.some((b) => String(b.url || "").includes("/minha-reserva/")), `${tplId} deve ter botão Portal/Pagar`);
    assert.ok(btns.some((b) => String(b.url || "").includes("/copiar-pix/")), `${tplId} deve ter botão Copiar Código PIX`);
  }

  // Valida que ensureCorpFlatsBootMigrations atualiza templates antigos salvos no banco e re-renderiza a fila
  const legacyDb = {
    zapiConfig: {
      corpflatsIntroReactivated20261126: true,
      whatsappButtonBodyLimit20261126: true,
      requesterConfirmationMigration20261128: true,
      preCheckinNoCallMigration20261202: true,
    },
    reservations: [singlePreRes],
    whatsappTemplates: [
      {
        id: "tpl_pre_reserva",
        triggerEvent: "pre_reservation_created",
        message: "Texto antigo gigante\n👉 {{link_portal_hospede}}\n{{pix_copia_e_cola}}",
        buttons: [{ id: "btn_portal", type: "URL", label: "Ver", url: "{{link_portal_hospede}}" }],
      },
    ],
    whatsappQueue: [
      {
        id: "q_old_1",
        status: "scheduled",
        templateId: "tpl_pre_reserva",
        triggerEvent: "pre_reservation_created",
        reservationId: singlePreRes.id,
        reservationCode: singlePreRes.code,
        recipientType: "requester",
        renderedMessage: "Texto antigo com https://corpflats.com.br/copiar-pix/OLD",
        renderedButtons: [],
      },
    ],
  };

  const migrated = ensureCorpFlatsBootMigrations(legacyDb);
  assert.equal(migrated, true);
  assert.equal(legacyDb.zapiConfig.concisePaymentButtonsOnlyMigration20261207, true);
  assert.doesNotMatch(legacyDb.whatsappQueue[0].renderedMessage, /https?:\/\//i);
  assert.doesNotMatch(legacyDb.whatsappQueue[0].renderedMessage, /000201/);
  assert.equal(legacyDb.whatsappQueue[0].renderedButtons.length, 2);
});

// ============================================================================
// 8. RESERVA RÁPIDA MULTI-FLAT — 3 Hóspedes + Colchão Extra + Tarifário por Flat
// ============================================================================

test("deriveFlatTariffQuoteForOccupancy: aplica adicional de 3º hóspede/colchão e café por ocupação de cada flat", () => {
  const baseQuoteFor1Guest = {
    success: true,
    checkin: "2027-05-10",
    checkout: "2027-05-12",
    nights: 2,
    channel: "whatsapp",
    normalizedChannel: "direct",
    flatId: null,
    guests: 1,
    includeBreakfast: false,
    channelMarkupPct: 0,
    stayDiscountPct: 0,
    breakfastSurchargePerGuest: 20,
    breakfastSurchargeBase: 20,
    extraBedFee: 60,
    cleaningFee: 50,
    cleaningFeeEnabled: true,
    cleaningFeeBaseAmount: 50,
    cleaningFeeType: "per_stay",
    defaultCleaningFeeForChannel: 50,
    nightsSubtotal: 500,
    avgDailyRate: 250,
    totalAmount: 550,
    hasMixedNightRates: false,
    dailyRates: [
      { date: "2027-05-10", rate: 250, channel: "whatsapp", baseRoomRate: 250, breakfastAddon: 0, extraBedAddon: 0 },
      { date: "2027-05-11", rate: 250, channel: "whatsapp", baseRoomRate: 250, breakfastAddon: 0, extraBedAddon: 0 },
    ],
  };

  // Flat 1 (1 hóspede) mantém exatamente a cotação base
  const q1 = deriveFlatTariffQuoteForOccupancy(baseQuoteFor1Guest, "1", false);
  assert.equal(q1.avgDailyRate, 250);
  assert.equal(q1.totalAmount, 550);

  // Flat 2 (3 hóspedes, sem café) recebe +R$ 60/noite do 3º hóspede/colchão extra
  const q3NoBf = deriveFlatTariffQuoteForOccupancy(baseQuoteFor1Guest, "3", false);
  assert.equal(q3NoBf.guests, 3);
  assert.equal(q3NoBf.avgDailyRate, 310);
  assert.equal(q3NoBf.nightsSubtotal, 620);
  assert.equal(q3NoBf.totalAmount, 670);

  // Flat 3 (3 hóspedes, com café) recebe 3 x R$ 20 + R$ 60 = +R$ 120/noite
  const q3WithBf = deriveFlatTariffQuoteForOccupancy(baseQuoteFor1Guest, "3", true);
  assert.equal(q3WithBf.avgDailyRate, 370);
  assert.equal(q3WithBf.nightsSubtotal, 740);
  assert.equal(q3WithBf.totalAmount, 790);

  // A partir de uma cotação para 3 hóspedes, Flat irmão com 1 hóspede NÃO herda extraBedFee
  const qBackTo1 = deriveFlatTariffQuoteForOccupancy(q3WithBf, "1", true);
  assert.equal(qBackTo1.avgDailyRate, 270);
  assert.equal(qBackTo1.nightsSubtotal, 540);
  assert.equal(qBackTo1.totalAmount, 590);

  const flatMock = {
    dailyRate: "250",
    dailyRates: [],
    charges: [],
    rateioTargetInput: "",
  };
  const applied = applyTariffQuoteToFlatState(flatMock, q3NoBf);
  assert.equal(applied.totalAmount, 670);
  assert.equal(applied.nextFlat.dailyRate, "310");
});

test("SimplifiedMultiFlatSection: expõe opção 1/2/3 hóspedes e marca extraMattress automaticamente em 3 hóspedes", () => {
  const src = fs.readFileSync(
    path.resolve("artifacts/limpeza/src/components/simplified-multi-flat-section.tsx"),
    "utf8"
  );
  assert.match(src, /\(\["1",\s*"2",\s*"3"\]\s*as\s*const\)/, "Seletor de hóspedes deve incluir 1, 2 e 3");
  assert.match(src, /extraMattress\?\s*:\s*boolean/, "Interface SimpleMultiFlatItemLike deve declarar extraMattress");
  assert.match(src, /cnt === "3"\s*\?\s*true/, "Selecionar 3 hóspedes deve marcar extraMattress: true automaticamente");
  assert.match(src, /Colchão Extra/, "Deve exibir o botão/indicador de Colchão Extra por flat");
});

// ============================================================================
// 9. #INS-099 — Colchão Extra (1-2 hósp. / Tarifa Fixa / WhatsApp)
// ============================================================================

test("#INS-099: extraMattress soma extraBedFee em deriveFlatTariffQuoteForOccupancy, calculatePmsTariffQuote e resolveEntityFixedTariff", () => {
  const baseQuoteFor1Guest = {
    success: true,
    checkin: "2027-06-10",
    checkout: "2027-06-12",
    nights: 2,
    channel: "whatsapp",
    normalizedChannel: "direct",
    flatId: null,
    guests: 1,
    includeBreakfast: false,
    extraMattress: false,
    channelMarkupPct: 0,
    stayDiscountPct: 0,
    breakfastSurchargePerGuest: 20,
    breakfastSurchargeBase: 20,
    extraBedFee: 60,
    cleaningFee: 50,
    cleaningFeeEnabled: true,
    cleaningFeeBaseAmount: 50,
    cleaningFeeType: "per_stay",
    defaultCleaningFeeForChannel: 50,
    nightsSubtotal: 500,
    avgDailyRate: 250,
    totalAmount: 550,
    hasMixedNightRates: false,
    dailyRates: [
      { date: "2027-06-10", rate: 250, channel: "whatsapp", baseRoomRate: 250, breakfastAddon: 0, extraBedAddon: 0 },
      { date: "2027-06-11", rate: 250, channel: "whatsapp", baseRoomRate: 250, breakfastAddon: 0, extraBedAddon: 0 },
    ],
  };

  // 2 hóspedes COM Colchão Extra explícito deve cobrar +R$ 60/noite
  const q2Extra = deriveFlatTariffQuoteForOccupancy(baseQuoteFor1Guest, "2", false, true);
  assert.equal(q2Extra.extraMattress, true);
  assert.equal(q2Extra.avgDailyRate, 310);
  assert.equal(q2Extra.totalAmount, 670);

  // Ao desmarcar Colchão Extra para 2 hóspedes, remove os +R$ 60/noite
  const q2NoExtra = deriveFlatTariffQuoteForOccupancy(q2Extra, "2", false, false);
  assert.equal(q2NoExtra.extraMattress, false);
  assert.equal(q2NoExtra.avgDailyRate, 250);
  assert.equal(q2NoExtra.totalAmount, 550);

  // Backend calculatePmsTariffQuote respeita extraMattress=true mesmo com guests=2
  const apiQ2No = calculatePmsTariffQuote({ checkin: "2027-06-10", checkout: "2027-06-11", channel: "whatsapp", guests: 2, includeBreakfast: false, extraMattress: false });
  const apiQ2Yes = calculatePmsTariffQuote({ checkin: "2027-06-10", checkout: "2027-06-11", channel: "whatsapp", guests: 2, includeBreakfast: false, extraMattress: true });
  assert.equal(apiQ2No.extraMattress, false);
  assert.equal(apiQ2Yes.extraMattress, true);
  assert.equal(Math.round((apiQ2Yes.nightsSubtotal - apiQ2No.nightsSubtotal) * 100) / 100, apiQ2Yes.extraBedFee);

  // Tarifa Fixa aplica extraBedFee para 3 hóspedes ou extraMattress=true
  const compEntity = {
    id: 77,
    corporateName: "Empresa Fixa Ltda",
    hasFixedRate: true,
    fixedDailyRate: 200,
    fixedDailyRateDouble: 230,
    fixedCleaningFee: 0,
  };
  const fixed2 = resolveEntityFixedTariff(compEntity, "company", { guestCount: 2, extraMattress: false });
  const fixed3 = resolveEntityFixedTariff(compEntity, "company", { guestCount: 3, extraMattress: true });
  const fixed2Mattress = resolveEntityFixedTariff(compEntity, "company", { guestCount: 2, extraMattress: true, defaultExtraBedFee: 60 });
  assert.equal(fixed2?.dailyRate, 230);
  assert.equal(fixed3?.dailyRate, 290);
  assert.equal(fixed3?.usedExtraBedFee, true);
  assert.equal(fixed2Mattress?.dailyRate, 290);
});

test("#INS-099: dispatchPackagePreReservationCreated inclui '+ Colchão Extra' no resumo WhatsApp", async () => {
  const sentMsgs = [];
  const pkgDb = {
    settings: { hotelName: "CorpFlats", adminWhatsApp: "5522997124021" },
    zapiConfig: {},
    reservations: [
      {
        id: 99301,
        code: "RES-116-99301",
        packageId: "PKG-MATT01",
        packageCode: "PKG-MATT01",
        isPackagePrimary: true,
        requesterPortalToken: "TOK_MATT01",
        requesterType: "other_person",
        requesterName: "Carlos Gestor",
        requesterPhone: "22999112233",
        flatId: 1,
        flatNumber: "116",
        checkinDate: "2027-07-10",
        checkoutDate: "2027-07-11",
        guestName: "Equipe A",
        guestCount: 2,
        includeBreakfast: false,
        extraMattress: false,
        status: "pre_reserva",
        paymentStatus: "pendente",
        totalAmount: 230,
        paidAmount: 0,
        expiresAt: new Date(Date.now() + 2 * 3600000).toISOString(),
      },
      {
        id: 99302,
        code: "RES-113-99302",
        packageId: "PKG-MATT01",
        packageCode: "PKG-MATT01",
        isPackagePrimary: false,
        requesterPortalToken: "TOK_MATT01",
        requesterType: "other_person",
        requesterName: "Carlos Gestor",
        requesterPhone: "22999112233",
        flatId: 2,
        flatNumber: "113",
        checkinDate: "2027-07-10",
        checkoutDate: "2027-07-11",
        guestName: "Equipe B",
        guestCount: 3,
        includeBreakfast: false,
        extraMattress: true,
        status: "pre_reserva",
        paymentStatus: "pendente",
        totalAmount: 290,
        paidAmount: 0,
        expiresAt: new Date(Date.now() + 2 * 3600000).toISOString(),
      },
    ],
    whatsappHistory: [],
  };
  await dispatchPackagePreReservationCreated(
    pkgDb,
    "PKG-MATT01",
    "https://corpflats.com.br",
    {
      fastDelay: true,
      skipWhatsAppPreCheck: true,
      sendZapiMessage: async (_cfg, opts) => {
        sentMsgs.push(opts?.message || "");
        return { success: true, messageId: "m1" };
      },
      sendEmailAsync: async () => ({ ok: true }),
      saveDatabase: () => {},
    }
  );
  assert.equal(sentMsgs.length, 1);
  assert.match(sentMsgs[0], /Flat 113.*3 hósp\..*Casal \+ Colchão Extra/, "Flat com colchão extra deve exibir '+ Colchão Extra'");
  assert.doesNotMatch(sentMsgs[0], /Flat 116.*Colchão Extra/, "Flat sem colchão extra não deve exibir '+ Colchão Extra'");
});

// ============================================================================
// 10. #INS-100 — Pacotes Mistos (Confirmados + Pré-Reservas) na Fila & Expiração
// ============================================================================

test("#INS-100: pacote misto não gera loop de cancelamento na fila Z-API e expiração agrega apenas flats vencidos", () => {
  const pkgCode = "PKG-MIX315";
  const nowMs = Date.parse("2027-08-01T15:00:00.000Z");
  const pastIso = new Date(nowMs - 10 * 60 * 1000).toISOString();
  const createdIso = new Date(nowMs - 30 * 60 * 1000).toISOString();

  const makeRes = (id, flat, status, total, paid, expiresAt = null) => ({
    id,
    code: `RES-${flat}-${id}`,
    packageId: pkgCode,
    packageCode: pkgCode,
    requesterPortalToken: "TOK_MIX315",
    requesterType: "other_person",
    requesterName: "Cornelio Teste",
    requesterPhone: "22999570125",
    flatId: id,
    flatNumber: String(flat),
    checkinDate: "2027-08-10",
    checkoutDate: "2027-08-11",
    checkinTime: "14:00",
    checkoutTime: "12:00",
    guestName: `Hospede ${flat}`,
    guestPhone: "22999570125",
    guestCount: 2,
    adults: 2,
    channel: "whatsapp",
    status,
    paymentStatus: paid >= total ? "pago_total" : "pendente",
    totalAmount: total,
    paidAmount: paid,
    createdAt: createdIso,
    expiresAt,
  });

  const futureExpIso = new Date(nowMs + 90 * 60 * 1000).toISOString();
  const mixedDbQueue = {
    settings: { hotelName: "CorpFlats", adminWhatsApp: "5522997124021" },
    zapiConfig: { testModeOnly: false },
    whatsappTemplates: DEFAULT_WHATSAPP_TEMPLATES.map((t) => ({ ...t })),
    whatsappQueue: [],
    whatsappHistory: [],
    reservations: [
      makeRes(99401, "116", "confirmada", 230, 230, null),
      makeRes(99402, "211", "confirmada", 230, 230, null),
      makeRes(99403, "114", "pre_reserva", 230, 0, futureExpIso),
      makeRes(99404, "113", "pre_reserva", 230, 0, futureExpIso),
    ],
  };

  // Duas passadas consecutivas de scheduleUpcomingReservationTriggers NÃO podem cancelar/recriar em loop
  scheduleUpcomingReservationTriggers(mixedDbQueue, () => {}, { nowOverride: new Date(nowMs) });
  const firstRunPaymentPending = mixedDbQueue.whatsappQueue.filter((q) => q.triggerEvent === "payment_pending");
  assert.equal(firstRunPaymentPending.length, 1, "Deve haver exatamente 1 item payment_pending para o lote pendente");
  assert.equal(firstRunPaymentPending[0].status, "scheduled", "Irmão confirmado não pode cancelar item do irmão pre_reserva");
  assert.match(firstRunPaymentPending[0].renderedMessage, /114 e 113/, "Mensagem deve citar apenas os flats em pré-reserva");

  scheduleUpcomingReservationTriggers(mixedDbQueue, () => {}, { nowOverride: new Date(nowMs + 60000) });
  const secondRunCancelled = mixedDbQueue.whatsappQueue.filter((q) => q.triggerEvent === "payment_pending" && q.status === "cancelled");
  assert.equal(secondRunCancelled.length, 0, "Segunda passada não pode cancelar o item scheduled");

  // Agora testa expiração parcial em sweepExpiredPreReservations (confirmados + pré-reservas vencidas)
  const mixedDbSweep = {
    settings: { hotelName: "CorpFlats", adminWhatsApp: "5522997124021" },
    zapiConfig: {},
    whatsappQueue: [
      { id: "q_mix_1", status: "scheduled", triggerEvent: "payment_pending", reservationCode: pkgCode, reservationId: 99503 }
    ],
    reservations: [
      makeRes(99501, "116", "confirmada", 230, 230, null),
      makeRes(99502, "211", "confirmada", 230, 230, null),
      makeRes(99503, "116", "pre_reserva", 230, 0, pastIso),
      makeRes(99504, "114", "pre_reserva", 230, 0, pastIso),
      makeRes(99505, "113", "pre_reserva", 230, 0, pastIso),
    ],
  };
  const expiredCount = sweepExpiredPreReservations(mixedDbSweep, () => {}, { nowOverride: new Date(nowMs) });
  assert.equal(expiredCount, 3, "Deve expirar somente as 3 pré-reservas vencidas");
  assert.equal(mixedDbSweep.reservations[0].status, "confirmada");
  assert.equal(mixedDbSweep.reservations[0].expiredWhatsappSentAt, undefined, "Reserva confirmada nunca deve receber carimbo expiredWhatsappSentAt");
  assert.equal(mixedDbSweep.whatsappQueue[0].status, "cancelled");

  // Valida texto renderizado de expiração parcial com nota tranquilizadora dos flats confirmados
  const tplExp = DEFAULT_WHATSAPP_TEMPLATES.find((t) => t.id === "tpl_pre_reserva_expirada");
  const partialExpMsg = resolveWhatsAppTags(
    tplExp.message,
    {
      ...mixedDbSweep.reservations[2],
      code: pkgCode,
      packageCode: pkgCode,
      flatNumber: "116 e 114 e 113",
      totalAmount: 690,
      guestCount: 6,
      _packagePartialExpirationConfirmedFlats: "116 e 211",
    },
    mixedDbSweep,
    "https://corpflats.com.br",
    "requester",
    tplExp
  );
  assert.match(partialExpMsg, /Valor Expirado: \*R\$ 690,00\*/, "Deve informar apenas o valor expirado");
  assert.match(partialExpMsg, /seguem ativos e garantidos normalmente/, "Deve tranquilizar sobre os flats confirmados");
  assert.match(partialExpMsg, /Flat 116 e 211/, "Deve listar os flats que permanecem confirmados");
});

// ============================================================================
// 11. #INS-101 — Botões WhatsApp em Saldo Pendente (Check-in / Não-PIX / Solicitante)
// ============================================================================

test("#INS-101: renderTemplateButtons preserva Check-in Online em collectAtCheckin e cartão presencial, e usa rótulo de Solicitante", () => {
  const baseUrl = "https://corpflats.com.br";
  const mockDb = {
    settings: { hotelName: "CorpFlats", adminWhatsApp: "5522997124021" },
    zapiConfig: {},
    reservations: [],
  };
  const tplDirect = DEFAULT_WHATSAPP_TEMPLATES.find((t) => t.id === "tpl_new_reservation_direct");
  const tplRequester = DEFAULT_WHATSAPP_TEMPLATES.find((t) => t.id === "tpl_requester_reservation_confirmed");

  // 1) Reserva direta confirmada com pagamento no check-in (collectAtCheckin=true): preserva Check-in Online e NÃO injeta PIX
  const resCheckinPay = {
    id: 99601,
    code: "RES-509-99601",
    flatNumber: "509",
    checkinDate: "2027-09-10",
    checkoutDate: "2027-09-12",
    guestName: "Joao Direto",
    guestPhone: "22999110011",
    channel: "whatsapp",
    status: "confirmada",
    paymentStatus: "pendente",
    paymentMethod: "pix",
    collectAtCheckin: true,
    totalAmount: 500,
    paidAmount: 0,
  };
  const btnsCheckinPay = renderTemplateButtons(tplDirect, resCheckinPay, mockDb, baseUrl, "guest");
  assert.ok(btnsCheckinPay.some((b) => String(b.url || "").includes("/pre-checkin/")), "collectAtCheckin deve preservar botão Check-in Online");
  assert.equal(btnsCheckinPay.some((b) => String(b.url || "").includes("/copiar-pix")), false, "collectAtCheckin não deve forçar botão PIX");

  // 2) Reserva direta confirmada com método não-PIX (cartao_presencial) e saldo pendente: 2 CTAs nativos (Check-in Online + Pagar)
  const resCardPending = {
    ...resCheckinPay,
    id: 99602,
    code: "RES-511-99602",
    collectAtCheckin: false,
    paymentMethod: "cartao_presencial",
  };
  const btnsCard = renderTemplateButtons(tplDirect, resCardPending, mockDb, baseUrl, "guest");
  assert.equal(btnsCard.length, 2, "Método não-PIX em reserva confirmada deve manter 2 botões CTA nativos");
  assert.ok(btnsCard.some((b) => String(b.url || "").includes("/pre-checkin/")), "Deve preservar Check-in Online no 1º slot");
  assert.ok(btnsCard.some((b) => String(b.url || "").includes("/minha-reserva/")), "Deve manter botão Ver Reserva & Pagar");

  // 3) Solicitante distinto com saldo pendente em tpl_requester_reservation_confirmed usa rótulo "Portal do Solicitante"
  const resSepReq = {
    ...resCheckinPay,
    id: 99603,
    code: "RES-512-99603",
    collectAtCheckin: false,
    paymentMethod: "pix",
    requesterType: "other_person",
    requesterName: "Maria RH",
    requesterPhone: "22999887766",
    requesterPortalToken: "TOK_REQ_99603",
    pixCopiaECola: "00020126360014br.gov.bcb.pix0114479648130001655204000053039865406500.005802BR5913CORPFLATS6006CAMPOS62070503***63041234",
  };
  const btnsReq = renderTemplateButtons(tplRequester, resSepReq, mockDb, baseUrl, "requester");
  assert.equal(btnsReq.length, 2);
  assert.equal(btnsReq[0].label, "💳 Portal do Solicitante");
  assert.match(btnsReq[0].url, /\?requester=1/);
});
