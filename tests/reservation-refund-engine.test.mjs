import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_REFUND_CONFIG,
  getRefundConfig,
  processReservationRefund,
  adminExecuteRefund,
  syncProcessingInterRefund,
  adminSendPixCashoutRefund,
  convertRefundRecordToCredit,
  adminMarkRefundManual,
  syncLegacyPendingRefunds,
  buildReservationRefundPreview,
  buildGuestRefundStatusText,
  reconcileAllProcessingRefunds
} from "../artifacts/api-server/reservation-refund-service.mjs";

const VALID_E2E_1 = "E18236120202612011500ABC12345678";
const VALID_E2E_2 = "E18236120202612011600DEF98765432";

function createMockDb(extra = {}) {
  return {
    settings: {
      adminWhatsApp: "5522998505276",
      refundConfig: { ...DEFAULT_REFUND_CONFIG },
      mercadoPagoConfig: { accessToken: "TEST_MP_TOKEN" }
    },
    zapiConfig: { enabled: true },
    reservations: [],
    reservationRefunds: [],
    invoices: [],
    guests: [],
    guestCredits: [],
    notifications: [],
    ...extra
  };
}

function createMockDeps(overrides = {}) {
  const calls = {
    interRefund: [],
    interStatus: [],
    mpRefund: [],
    sendInterPix: [],
    cancelNfse: [],
    adminWa: [],
    guestWa: [],
    notifications: [],
    saves: 0
  };

  const deps = {
    baseUrl: "https://corpflats.com.br",
    interFastPollDelayMs: 0,
    mercadoPagoAccessToken: "TEST_MP_TOKEN",
    saveDatabase: () => { calls.saves++; },
    createNotification: (n) => { calls.notifications.push(n); },
    addReservationAuditLog: (r, entry) => {
      if (!Array.isArray(r.auditLogs)) r.auditLogs = [];
      r.auditLogs.push(entry);
    },
    sendZapiMessage: async (_cfg, payload) => {
      calls.adminWa.push(payload);
      return { ok: true };
    },
    triggerImmediateWhatsApp: async (_db, _save, eventName, resObj) => {
      calls.guestWa.push({ eventName, code: resObj?.code, status: resObj?.refundStatus, amount: resObj?.refundAmount });
      return { ok: true };
    },
    requestInterPixRefund: async (args) => {
      calls.interRefund.push(args);
      return {
        ok: true,
        status: "DEVOLVIDO",
        devolucaoId: args.devolucaoId,
        rtrId: `D18236120202612011501${calls.interRefund.length}`,
        valor: args.amount
      };
    },
    checkInterPixRefundStatus: async (args) => {
      calls.interStatus.push(args);
      return {
        ok: true,
        status: "DEVOLVIDO",
        devolucaoId: args.devolucaoId,
        rtrId: `D18236120202612019999${calls.interStatus.length}`
      };
    },
    requestMercadoPagoRefund: async (args) => {
      calls.mpRefund.push(args);
      return {
        ok: true,
        status: "approved",
        mpRefundId: `MPREF-${calls.mpRefund.length}`,
        amount: args.amount
      };
    },
    searchMercadoPagoApprovedPayments: async () => [],
    sendInterPix: async (args) => {
      calls.sendInterPix.push(args);
      return {
        simulated: false,
        status: "ENVIADO",
        txId: `TXCASHOUT-${calls.sendInterPix.length}`
      };
    },
    cancelNationalNfseByChave: async (args) => {
      calls.cancelNfse.push(args);
      return { success: true, protocolo: `PRE${args.chaveAcesso}101101` };
    },
    ...overrides
  };

  return { deps, calls };
}

test("1. Portal PIX Inter <= R$ 2.000 estorna imediatamente via e2eId, atualiza contabilidade e avisa gestor", async () => {
  const db = createMockDb();
  const r = {
    id: 101,
    code: "RES-712-9001",
    flatNumber: "712",
    guestName: "João da Silva",
    guestPhone: "22999990001",
    channel: "site_direto",
    paymentMethod: "pix",
    status: "cancelada",
    cancelledAt: "2026-12-01T18:00:00.000Z",
    totalAmount: 450,
    paidAmount: 450,
    paymentStatus: "pago_total",
    pixEndToEndId: VALID_E2E_1,
    payments: [{ id: "p1", amount: 450, method: "pix", endToEndId: VALID_E2E_1 }]
  };
  db.reservations.push(r);

  const { deps, calls } = createMockDeps();
  const out = await processReservationRefund(
    db,
    r,
    {
      origin: "guest_portal_cancel",
      requestedAmount: 450,
      resolution: "auto",
      isSelfService: true,
      isFullRefund: true,
      suppressGuestCompletedAlert: true
    },
    deps
  );

  assert.equal(out.status, "estornado");
  assert.equal(out.refundedAmount, 450);
  assert.equal(calls.interRefund.length, 1);
  assert.equal(calls.interRefund[0].e2eId, VALID_E2E_1);
  assert.equal(r.paidAmount, 0);
  assert.equal(r.paymentStatus, "estornado");
  assert.equal(r.refundStatus, "estornado");
  assert.ok(r.refundReceiptId.startsWith("D1823612"));
  assert.equal(r.payments.some((p) => p.type === "refund" && p.amount === -450), true);
  assert.equal(calls.adminWa.length, 1);
  assert.match(calls.adminWa[0].message, /Estorno Concluído/);
  assert.match(out.guestMessage, /concluído via PIX \(Banco Inter\)/);
});

test("2. PIX Inter EM_PROCESSAMENTO transita para DEVOLVIDO na conciliação e avisa hóspede (refund_completed)", async () => {
  const db = createMockDb();
  const r = {
    id: 102,
    code: "RES-505-9002",
    flatNumber: "505",
    guestName: "Maria Souza",
    guestPhone: "22999990002",
    channel: "site_direto",
    paymentMethod: "pix",
    status: "cancelada",
    cancelledAt: "2026-12-01T18:05:00.000Z",
    totalAmount: 320,
    paidAmount: 320,
    paymentStatus: "pago_total",
    pixEndToEndId: VALID_E2E_1
  };
  db.reservations.push(r);

  let statusCallCount = 0;
  const { deps, calls } = createMockDeps({
    requestInterPixRefund: async (args) => ({
      ok: true,
      status: "EM_PROCESSAMENTO",
      devolucaoId: args.devolucaoId,
      rtrId: null,
      valor: args.amount
    }),
    checkInterPixRefundStatus: async (args) => {
      statusCallCount++;
      if (statusCallCount === 1) {
        return { ok: true, status: "EM_PROCESSAMENTO", devolucaoId: args.devolucaoId };
      }
      return { ok: true, status: "DEVOLVIDO", devolucaoId: args.devolucaoId, rtrId: "D1823612020261201CONFIRMED" };
    }
  });

  const out = await processReservationRefund(
    db,
    r,
    { origin: "guest_portal_cancel", requestedAmount: 320, isSelfService: true, isFullRefund: true, suppressGuestCompletedAlert: true },
    deps
  );

  assert.equal(out.status, "processando");
  assert.equal(r.paidAmount, 320); // ainda não abateu até confirmar DEVOLVIDO
  assert.match(out.guestMessage, /em processamento bancário/);

  const recRes = await reconcileAllProcessingRefunds(db, deps);
  assert.equal(recRes.checked, 1);
  assert.equal(recRes.updated, 1);
  assert.equal(r.refundStatus, "estornado");
  assert.equal(r.paidAmount, 0);
  assert.equal(r.refundReceiptId, "D1823612020261201CONFIRMED");
  assert.equal(calls.guestWa.length, 1);
  assert.equal(calls.guestWa[0].eventName, "refund_completed");
});

test("3. Cartão Mercado Pago <= R$ 2.000 estorna integralmente via POST /v1/payments/{id}/refunds", async () => {
  const db = createMockDb();
  const r = {
    id: 103,
    code: "RES-301-9003",
    flatNumber: "301",
    guestName: "Carlos Pereira",
    channel: "site_direto",
    paymentMethod: "cartao_credito",
    status: "cancelada",
    cancelledAt: "2026-12-01T18:10:00.000Z",
    totalAmount: 500,
    cardTotalAmount: 526.32,
    paidAmount: 526.32,
    paymentStatus: "pago_total",
    mpPaymentId: "9988776655"
  };
  db.reservations.push(r);

  const { deps, calls } = createMockDeps();
  const out = await processReservationRefund(
    db,
    r,
    { origin: "guest_portal_cancel", requestedAmount: 526.32, isSelfService: true, isFullRefund: true, suppressGuestCompletedAlert: true },
    deps
  );

  assert.equal(out.status, "estornado");
  assert.equal(calls.mpRefund.length, 1);
  assert.equal(calls.mpRefund[0].mpPaymentId, "9988776655");
  assert.equal(calls.mpRefund[0].isFullRefund, true);
  assert.equal(r.paidAmount, 0);
  assert.equal(r.refundGateway, "mercadopago");
  assert.match(out.guestMessage, /Cartão de Crédito \(Mercado Pago\)/);
});

test("4. Trava de teto R$ 2.000 no autoatendimento segura para aprovação em 1 clique + alerta urgente ao gestor", async () => {
  const db = createMockDb();
  assert.equal(getRefundConfig(db).autoRefundLimit, 2000);
  const r = {
    id: 104,
    code: "RES-808-9004",
    flatNumber: "808",
    guestName: "Empresa XYZ",
    channel: "site_direto",
    paymentMethod: "pix",
    status: "cancelada",
    cancelledAt: "2026-12-01T18:15:00.000Z",
    totalAmount: 2500,
    paidAmount: 2500,
    paymentStatus: "pago_total",
    pixEndToEndId: VALID_E2E_1
  };
  db.reservations.push(r);

  const { deps, calls } = createMockDeps();
  const out = await processReservationRefund(
    db,
    r,
    { origin: "guest_portal_cancel", requestedAmount: 2500, isSelfService: true, isFullRefund: true, suppressGuestCompletedAlert: true },
    deps
  );

  assert.equal(out.status, "aguardando_aprovacao");
  assert.equal(calls.interRefund.length, 0); // NÃO disparou sozinho!
  assert.equal(calls.adminWa.length, 1);
  assert.match(calls.adminWa[0].message, /Aprovação de Estorno Necessária/);
  assert.match(calls.adminWa[0].message, /\/pagamentos\?tab=refunds/);
  assert.match(out.guestMessage, /conferência prioritária/);

  // Admin aprova em 1 clique
  const executed = await adminExecuteRefund(db, out.refund.id, { actor: { name: "Miller", role: "admin" } }, deps);
  assert.equal(executed.status, "estornado");
  assert.equal(calls.interRefund.length, 1);
  assert.equal(r.paidAmount, 0);
  assert.equal(calls.guestWa.length, 1);
  assert.equal(calls.guestWa[0].eventName, "refund_completed");
});

test("5. Bloqueio absoluto de canais externos (Booking / Airbnb / B2B) e ações manuais do admin (PIX cash-out, Crédito, Baixa)", async () => {
  const db = createMockDb({
    guests: [{ id: 1, name: "Ana Costa", cpf: "12345678901", creditBalance: 0 }]
  });
  const otaRes = {
    id: 105,
    code: "BK-998877",
    flatNumber: "211",
    guestName: "Hóspede Booking",
    channel: "booking",
    paymentMethod: "booking",
    status: "cancelada",
    cancelledAt: "2026-12-01T18:20:00.000Z",
    totalAmount: 600,
    paidAmount: 600,
    pixEndToEndId: VALID_E2E_1
  };
  const manualRes1 = {
    id: 106,
    code: "RES-401-9006",
    flatNumber: "401",
    guestName: "Ana Costa",
    guestDocument: "12345678901",
    channel: "whatsapp",
    paymentMethod: "pix",
    status: "cancelada",
    cancelledAt: "2026-12-01T18:21:00.000Z",
    totalAmount: 300,
    paidAmount: 300
  };
  const manualRes2 = {
    id: 107,
    code: "RES-402-9007",
    flatNumber: "402",
    guestName: "Pedro Lima",
    channel: "whatsapp",
    paymentMethod: "pix",
    status: "cancelada",
    cancelledAt: "2026-12-01T18:22:00.000Z",
    totalAmount: 350,
    paidAmount: 350
  };
  const manualRes3 = {
    id: 108,
    code: "RES-403-9008",
    flatNumber: "403",
    guestName: "Lucas Rocha",
    channel: "whatsapp",
    paymentMethod: "pix",
    status: "cancelada",
    cancelledAt: "2026-12-01T18:23:00.000Z",
    totalAmount: 280,
    paidAmount: 280
  };
  db.reservations.push(otaRes, manualRes1, manualRes2, manualRes3);

  const { deps, calls } = createMockDeps();

  // OTA nunca chama gateway
  const otaOut = await processReservationRefund(db, otaRes, { origin: "guest_portal_cancel", requestedAmount: 600, isSelfService: true }, deps);
  assert.equal(otaOut.status, "pendente_manual");
  assert.equal(calls.interRefund.length, 0);

  // Sem e2eId -> pendente_manual -> admin converte em crédito CRM
  const m1Out = await processReservationRefund(db, manualRes1, { origin: "guest_portal_cancel", requestedAmount: 300, isSelfService: true }, deps);
  assert.equal(m1Out.status, "pendente_manual");
  await convertRefundRecordToCredit(db, manualRes1, m1Out.refund, { actor: { name: "Miller" }, saveDatabase: deps.saveDatabase });
  assert.equal(m1Out.refund.status, "credito_gerado");
  assert.equal(db.guestCredits.length, 1);
  assert.equal(db.guests[0].creditBalance, 300);

  // Sem e2eId -> admin envia PIX por chave via sendInterPix
  const m2Out = await processReservationRefund(db, manualRes2, { origin: "guest_portal_cancel", requestedAmount: 350, isSelfService: true }, deps);
  const cashout = await adminSendPixCashoutRefund(db, m2Out.refund.id, { pixKey: "pedro@pix.com", actor: { name: "Miller" } }, deps);
  assert.equal(cashout.status, "estornado");
  assert.equal(cashout.gateway, "inter_pix_cashout");
  assert.equal(calls.sendInterPix.length, 1);
  assert.equal(calls.sendInterPix[0].pixKey, "pedro@pix.com");

  // Sem e2eId -> admin faz baixa manual externa
  const m3Out = await processReservationRefund(db, manualRes3, { origin: "guest_portal_cancel", requestedAmount: 280, isSelfService: true }, deps);
  const manual = await adminMarkRefundManual(db, m3Out.refund.id, { action: "manual_refunded", receiptId: "BANCO-999", notes: "Devolvido no app", actor: { name: "Miller" } }, deps);
  assert.equal(manual.status, "estornado");
  assert.equal(manual.receiptId, "BANCO-999");
  assert.equal(manualRes3.paidAmount, 0);
});

test("6. Pacote multi-flat (1 e2eId compartilhado) + Idempotência + Redução de diárias paga", async () => {
  const db = createMockDb();
  const f1 = {
    id: 201, code: "RES-101-PKG1", packageCode: "PKG-777", flatNumber: "101", guestName: "Corp A",
    channel: "site_direto", paymentMethod: "pix", status: "cancelada", cancelledAt: "2026-12-01T18:00:00Z",
    totalAmount: 500, paidAmount: 500, pixEndToEndId: VALID_E2E_2
  };
  const f2 = {
    id: 202, code: "RES-102-PKG2", packageCode: "PKG-777", flatNumber: "102", guestName: "Corp A",
    channel: "site_direto", paymentMethod: "pix", status: "confirmada",
    totalAmount: 500, paidAmount: 500, pixEndToEndId: VALID_E2E_2
  };
  const f3 = {
    id: 203, code: "RES-103-PKG3", packageCode: "PKG-777", flatNumber: "103", guestName: "Corp A",
    channel: "site_direto", paymentMethod: "pix", status: "confirmada",
    totalAmount: 500, paidAmount: 500, pixEndToEndId: VALID_E2E_2
  };
  db.reservations.push(f1, f2, f3);

  const { deps, calls } = createMockDeps();
  const idem = "pkg-cancel-f1-v1";
  const r1 = await processReservationRefund(db, f1, { origin: "package_partial_cancel", requestedAmount: 500, isSelfService: true, idempotencyKey: idem }, deps);
  assert.equal(r1.status, "estornado");
  assert.equal(calls.interRefund.length, 1);
  assert.equal(calls.interRefund[0].amount, 500);

  // Chamada duplicada com mesmo idempotencyKey NÃO duplica estorno
  const r1Dup = await processReservationRefund(db, f1, { origin: "package_partial_cancel", requestedAmount: 500, isSelfService: true, idempotencyKey: idem }, deps);
  assert.equal(r1Dup.idempotentHit, true);
  assert.equal(calls.interRefund.length, 1);

  // Redução de diárias paga em f2 (ativa, R$ 500 pagos -> total reduzido para R$ 300 -> estorna R$ 200)
  f2.totalAmount = 300;
  const redOut = await processReservationRefund(db, f2, { origin: "stay_reduction", requestedAmount: 200, isSelfService: true, isFullRefund: false }, deps);
  assert.equal(redOut.status, "estornado");
  assert.equal(f2.paidAmount, 300);
  assert.equal(f2.paymentStatus, "pago_total");
  assert.equal(calls.interRefund.length, 2);
  assert.equal(calls.interRefund[1].amount, 200);
});

test("7. Backfill passivo de caso histórico (RES-712-0768) sem disparo automático + resgate via cob + execução em 1 clique", async () => {
  const db = createMockDb();
  const legacyRes = {
    id: 7120,
    code: "RES-712-0768",
    flatNumber: "712",
    guestName: "Hóspede Caso Real",
    guestPhone: "22999990768",
    channel: "site_direto",
    paymentMethod: "pix",
    status: "cancelada",
    cancelledAt: "2026-11-30T15:00:00.000Z",
    totalAmount: 420,
    paidAmount: 420,
    paymentStatus: "pago_total",
    pixTxId: "a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4", // sem pixEndToEndId salvo!
    refundStatus: "estorno_100%_solicitado",
    refundAmount: 420
  };
  db.reservations.push(legacyRes);

  const { deps, calls } = createMockDeps({
    checkInterPixCobStatus: async (txid) => ({
      txid,
      status: "CONCLUIDA",
      valor: { original: "420.00" },
      pix: [{ endToEndId: VALID_E2E_1, valor: "420.00", horario: "2026-11-29T12:00:00Z" }]
    })
  });

  // Backfill é 100% passivo — zero chamada a gateway!
  const bf = syncLegacyPendingRefunds(db);
  assert.equal(bf.added, 1);
  assert.equal(calls.interRefund.length, 0);
  assert.equal(db.reservationRefunds[0].reservationCode, "RES-712-0768");
  assert.equal(db.reservationRefunds[0].isLegacyBackfill, true);
  assert.equal(db.reservationRefunds[0].status, "pendente_manual");
  // Texto honesto nunca diz "processado com sucesso" enquanto está pendente!
  assert.doesNotMatch(buildGuestRefundStatusText(legacyRes), /processado com sucesso/i);

  // Admin clica em "Executar via Gateway": resgata e2eId do /pix/v2/cob e devolve!
  const done = await adminExecuteRefund(db, db.reservationRefunds[0].id, { actor: { name: "Miller", role: "admin" } }, deps);
  assert.equal(done.status, "estornado");
  assert.equal(legacyRes.pixEndToEndId, VALID_E2E_1);
  assert.equal(calls.interRefund.length, 1);
  assert.equal(legacyRes.paidAmount, 0);
  assert.equal(calls.guestWa[0].eventName, "refund_completed");
});

test("8. NFS-e: estorno integral 100% exclusivo cancela NFS-e na SEFIN; estorno parcial apenas alerta /notas", async () => {
  const db = createMockDb();
  const chaveFull = "33261247964813000165550010000003211000000321123456";
  const chavePartial = "33261247964813000165550010000003221000000322654321";

  const rFull = {
    id: 301, code: "RES-601-NF1", flatNumber: "601", guestName: "NF Full",
    channel: "site_direto", paymentMethod: "pix", status: "cancelada", cancelledAt: "2026-12-01T18:00:00Z",
    totalAmount: 500, paidAmount: 500, pixEndToEndId: VALID_E2E_1, invoiceId: 901, numeroNfse: "202600901"
  };
  const rPart = {
    id: 302, code: "RES-602-NF2", flatNumber: "602", guestName: "NF Partial",
    channel: "site_direto", paymentMethod: "pix", status: "confirmada",
    totalAmount: 400, paidAmount: 600, pixEndToEndId: VALID_E2E_2, invoiceId: 902, numeroNfse: "202600902"
  };
  db.reservations.push(rFull, rPart);
  db.invoices.push(
    { id: 901, numeroNfse: "202600901", chaveAcesso: chaveFull, status: "autorizada", reservationId: 301, prestadorCnpj: "47964813000165", valorServico: 500 },
    { id: 902, numeroNfse: "202600902", chaveAcesso: chavePartial, status: "autorizada", reservationId: 302, prestadorCnpj: "47964813000165", valorServico: 600 }
  );

  const { deps, calls } = createMockDeps();

  // Preview detecta NFS-e ativa antes do cancelamento manual
  const preview = await buildReservationRefundPreview(db, rFull, deps);
  assert.equal(preview.activeInvoices.length, 1);
  assert.equal(preview.hasAutoGateway, true);

  // Estorno 100% cancela NFS-e automaticamente
  const outFull = await processReservationRefund(db, rFull, { origin: "guest_portal_cancel", requestedAmount: 500, isSelfService: true, isFullRefund: true }, deps);
  assert.equal(outFull.status, "estornado");
  assert.equal(calls.cancelNfse.length, 1);
  assert.equal(calls.cancelNfse[0].chaveAcesso, chaveFull);
  assert.equal(db.invoices[0].status, "cancelada");
  assert.equal(outFull.refund.nfseAction.status, "cancelled_auto");

  // Estorno parcial (redução de diárias) NÃO cancela NFS-e automaticamente — gera manual_alert
  const outPart = await processReservationRefund(db, rPart, { origin: "stay_reduction", requestedAmount: 200, isSelfService: true, isFullRefund: false }, deps);
  assert.equal(outPart.status, "estornado");
  assert.equal(calls.cancelNfse.length, 1); // continua 1!
  assert.equal(db.invoices[1].status, "autorizada");
  assert.equal(outPart.refund.nfseAction.status, "manual_alert");
  assert.match(calls.adminWa[calls.adminWa.length - 1].message, /\/notas/);
});
