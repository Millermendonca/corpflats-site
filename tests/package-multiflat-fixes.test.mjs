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

const serverMod = await import("../artifacts/api-server/demo-server.mjs");
const {
  httpServer,
  db,
  matchInterExtratoPixForReservation,
  isInterCobUnclaimedForReservation,
  appendRejectedPixRefs,
  updateMultiFlatPackageFromPayload,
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
