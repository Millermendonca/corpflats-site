import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

import {
  resolveEntityFixedTariff,
  applyFixedTariffToFlatState,
  getCleaningFeeSummary,
} from "../artifacts/limpeza/src/lib/simplified-reservation-pricing.ts";
import {
  validateSimplifiedReservationSubmit,
  evaluateSimpleFlatAvailability,
  CANONICAL_CORPFLATS_19_FLATS,
} from "../artifacts/limpeza/src/lib/simplified-reservation-helpers.ts";
import {
  getReservationRecipients,
  isEligibleNonAgencyRequester,
} from "../artifacts/api-server/zapi-service.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const serverPath = path.resolve(__dirname, "../artifacts/api-server/demo-server.mjs");

function loadBackendCrmHelpers() {
  const src = fs.readFileSync(serverPath, "utf8");

  function extractFunc(funcName) {
    const asyncMarker = `\nasync function ${funcName}(`;
    const syncMarker = `\nfunction ${funcName}(`;
    let startIdx = src.indexOf(syncMarker);
    if (startIdx === -1) startIdx = src.indexOf(asyncMarker);
    assert.ok(startIdx !== -1, `Função ${funcName} deve existir em demo-server.mjs`);
    const bodyStart = startIdx + 1;
    const endMatch = src.slice(bodyStart).match(/\n\}\r?\n/);
    assert.ok(endMatch && endMatch.index !== undefined, `Fechamento de ${funcName} deve existir`);
    return src.slice(bodyStart, bodyStart + endMatch.index + 2);
  }

  const fnGoalPrime = extractFunc("ensureGoalPrimeAndCorporateBillingDefaults");
  const fnPropagateFinEmails = extractFunc("propagateCompanyFinancialEmailsToReservations");
  const fnDispatchMissingBilling = extractFunc("dispatchMissingCompanyBillingEmailsForEmittedDocs");
  const fnCatchupGoalPrime = extractFunc("dispatchPendingTodayGoalPrimeRequesterConfirmations");
  const fnNormPay = extractFunc("normalizeCrmDefaultPaymentMode");
  const fnApplyCrm = extractFunc("applyCrmBillingConfigFields");
  const fnSyncCrm = extractFunc("syncReservationBillingAndTariffToCrm");

  const parseEmailList = (input) => {
    const acc = [];
    const visit = (v) => {
      if (!v) return;
      if (Array.isArray(v)) {
        v.forEach(visit);
        return;
      }
      String(v)
        .split(/[;,\n]+/)
        .map((s) => s.trim().toLowerCase())
        .filter((s) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s))
        .forEach((em) => {
          if (!acc.includes(em)) acc.push(em);
        });
    };
    visit(input);
    return acc;
  };

  const formatEmailList = (input) => parseEmailList(input).join("; ");

  const phonesMatch = (a, b) => {
    const da = String(a || "").replace(/\D/g, "").replace(/^55/, "");
    const dbDigits = String(b || "").replace(/\D/g, "").replace(/^55/, "");
    return Boolean(da.length >= 8 && dbDigits.length >= 8 && da.slice(-8) === dbDigits.slice(-8));
  };

  let cacheInvalidated = 0;
  const dispatchedCatchupCodes = [];
  const dispatchedBillingPackages = [];
  const dispatchedStandaloneNfse = [];
  const sandbox = {
    console,
    Date,
    Math,
    Number,
    String,
    Boolean,
    Array,
    Object,
    RegExp,
    Set,
    Map,
    setImmediate,
    process: { env: { NODE_ENV: "test", SERVER_BASE_URL: "https://corpflats.com.br" } },
    db: { companies: [], guests: [], reservations: [], boletos: [], invoices: [], emailLogs: [], whatsappHistory: [] },
    saveDatabase: () => {},
    parseEmailList,
    formatEmailList,
    phonesMatch,
    isBoletoStatusCancelled: (st) => ["cancelado", "cancelled", "baixado", "expirado"].includes(String(st || "").toLowerCase()),
    isBoletoStatusPaid: (st) => ["pago", "paid", "recebido", "liquidado", "quitado"].includes(String(st || "").toLowerCase()),
    dispatchFaturadoBillingPackage: async (args) => {
      const emails = parseEmailList(args?.financialResponsibleOverride?.email);
      dispatchedBillingPackages.push({
        boletoIds: (args.boletos || []).map((b) => b.id),
        invoiceId: args.invoice?.id || null,
        emails,
        sendWhatsapp: Boolean(args.recipientsOverride?.sendWhatsapp),
      });
      return {
        success: true,
        emailCount: emails.length,
        whatsappCount: 0,
        dispatchedTo: emails.map((em) => ({ email: em, emailSent: true, whatsappSent: false })),
      };
    },
    dispatchNfseInvoiceEmail: async (inv, opts) => {
      const emails = parseEmailList(opts?.emails);
      dispatchedStandaloneNfse.push({ invoiceId: inv.id, emails });
      if (!Array.isArray(inv.emailedRecipients)) inv.emailedRecipients = [];
      emails.forEach((em) => {
        if (!inv.emailedRecipients.includes(em)) inv.emailedRecipients.push(em);
      });
      return { success: true, sent: emails.length > 0, emailsSent: emails };
    },
    invalidateGuestCache: () => {
      cacheInvalidated++;
    },
    getCacheInvalidatedCount: () => cacheInvalidated,
    getDispatchedCatchupCodes: () => dispatchedCatchupCodes,
    getDispatchedBillingPackages: () => dispatchedBillingPackages,
    getDispatchedStandaloneNfse: () => dispatchedStandaloneNfse,
    isEligibleNonAgencyRequester: (r, targetDb) => {
      const comp = (targetDb.companies || []).find((c) => Number(c.id) === Number(r.companyId));
      const phone = String(
        r.requesterPhone ||
        r.requesterInfo?.whatsapp ||
        r.requesterInfo?.phone ||
        comp?.whatsapp ||
        comp?.phone ||
        comp?.financialResponsible?.phone ||
        ""
      ).trim();
      const gPhone = String(r.guestPhone || "").trim();
      const eligible =
        r.requesterType === "company" &&
        Boolean(phone) &&
        (!gPhone || !phonesMatch(phone, gPhone));
      return { eligible, requester: { phone, name: r.requesterName || comp?.contactPerson || "Goal Prime" } };
    },
    dispatchRequesterReservationConfirmed: async (targetDb, _saveFn, r) => {
      dispatchedCatchupCodes.push(r.code);
      if (!targetDb.whatsappHistory) targetDb.whatsappHistory = [];
      targetDb.whatsappHistory.push({
        id: `auto_${r.code}`,
        reservationCode: r.code,
        reservationId: r.id,
        recipientType: "requester",
        triggerEvent: "requester_reservation_confirmed",
        status: "sent",
        sentAt: new Date().toISOString(),
      });
      return { ok: true };
    },
    normalizeBoletoConsumptionMode: (val) => {
      const s = String(val || "").trim().toLowerCase();
      if (s === "separate" || s === "separate_boletos") return "separate_boletos";
      if (s === "single" || s === "single_boleto") return "single_boleto";
      return "not_billed";
    },
    isFaturadoBoletoMethod: (m) => {
      const s = String(m || "").trim().toLowerCase();
      return (
        s === "boleto_faturado" ||
        s === "faturado_boleto" ||
        s === "boleto" ||
        s === "faturado_pj"
      );
    },
    isFaturadoBoletoReservation: (r) =>
      Boolean(
        r?.isFaturadoBoleto ||
          ["boleto_faturado", "faturado_boleto", "boleto", "faturado_pj"].includes(
            String(r?.paymentMethod || "").toLowerCase()
          )
      ),
    validateEmailList: (raw) => {
      const tokens = String(raw || "")
        .split(/[;,]+/)
        .map((t) => t.trim())
        .filter(Boolean);
      const valid = tokens.every((t) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(t));
      return { valid, emails: tokens, invalidTokens: valid ? [] : tokens };
    },
  };

  vm.createContext(sandbox);
  vm.runInContext(
    `${fnGoalPrime}\n${fnPropagateFinEmails}\n${fnDispatchMissingBilling}\n${fnCatchupGoalPrime}\n${fnNormPay}\n${fnApplyCrm}\n${fnSyncCrm}\n` +
      `globalThis.exported = { ensureGoalPrimeAndCorporateBillingDefaults, propagateCompanyFinancialEmailsToReservations, dispatchMissingCompanyBillingEmailsForEmittedDocs, dispatchPendingTodayGoalPrimeRequesterConfirmations, normalizeCrmDefaultPaymentMode, applyCrmBillingConfigFields, syncReservationBillingAndTariffToCrm };`,
    sandbox
  );
  return {
    ...sandbox.exported,
    getCacheInvalidatedCount: sandbox.getCacheInvalidatedCount,
    getDispatchedCatchupCodes: sandbox.getDispatchedCatchupCodes,
    getDispatchedBillingPackages: sandbox.getDispatchedBillingPackages,
    getDispatchedStandaloneNfse: sandbox.getDispatchedStandaloneNfse,
  };
}

test("Goal Prime: aplica Tarifa Fixa Acordada (R$ 200 diária + R$ 20 limpeza) independente do Mapa de Tarifas", () => {
  const goalPrime = {
    id: 10,
    tradeName: "Goal Prime",
    corporateName: "Goal Prime Ltda",
    hasFixedRate: true,
    fixedDailyRate: 200,
    fixedCleaningFee: 20,
    billingEnabled: true,
    defaultPaymentMode: "faturado_boleto",
    defaultBoletoTermDays: 30,
  };

  const resolved = resolveEntityFixedTariff(goalPrime, "company", {
    guestCount: 1,
    includeBreakfast: false,
  });
  assert.ok(resolved);
  assert.equal(resolved.sourceKind, "company");
  assert.equal(resolved.sourceLabel, "Goal Prime");
  assert.equal(resolved.dailyRate, 200);
  assert.equal(resolved.cleaningFee, 20);

  const initialFlat = {
    checkinDate: "2026-12-10",
    checkoutDate: "2026-12-13",
    dailyRate: "250",
    dailyRates: [],
    charges: [{ id: "old_clean", type: "cleaning", title: "Taxa de Limpeza", amount: 50 }],
    rateioTargetInput: "800",
  };

  const { nextFlat, totalAmount } = applyFixedTariffToFlatState(
    initialFlat,
    resolved,
    "whatsapp"
  );
  assert.equal(nextFlat.dailyRates.length, 3);
  assert.ok(nextFlat.dailyRates.every((d) => d.rate === 200 && d.channel === "whatsapp"));
  assert.equal(getCleaningFeeSummary(nextFlat.charges).cleaningFee, 20);
  assert.equal(totalAmount, 620);

  // Ao estender as datas para 5 diárias, mantém R$ 200/noite + R$ 20 limpeza = R$ 1.020
  const extended = applyFixedTariffToFlatState(
    { ...nextFlat, checkoutDate: "2026-12-15" },
    resolved,
    "whatsapp"
  );
  assert.equal(extended.nextFlat.dailyRates.length, 5);
  assert.equal(extended.totalAmount, 1020);
});

test("Tarifa Fixa suporta opcionais (2+ hóspedes e adicional de café) e limpeza isenta (R$ 0)", () => {
  const guestEntity = {
    id: 55,
    fullName: "Roberto Mensalista",
    hasFixedRate: true,
    fixedDailyRate: 180,
    fixedDailyRateDouble: 220,
    fixedBreakfastAddon: 25,
    fixedCleaningFee: 0,
  };

  const singleNoBf = resolveEntityFixedTariff(guestEntity, "guest", {
    guestCount: 1,
    includeBreakfast: false,
  });
  assert.equal(singleNoBf?.dailyRate, 180);
  assert.equal(singleNoBf?.cleaningFee, 0);

  const doubleWithBf = resolveEntityFixedTariff(guestEntity, "guest", {
    guestCount: 2,
    includeBreakfast: true,
  });
  assert.equal(doubleWithBf?.dailyRate, 245);
  assert.equal(doubleWithBf?.cleaningFee, 0);

  const applied = applyFixedTariffToFlatState(
    {
      checkinDate: "2026-12-01",
      checkoutDate: "2026-12-03",
      dailyRate: "250",
      dailyRates: [],
      charges: [{ id: "c1", type: "cleaning", title: "Taxa de Limpeza", amount: 50 }],
      rateioTargetInput: "550",
    },
    doubleWithBf,
    "whatsapp"
  );
  assert.equal(applied.nextFlat.charges.length, 0);
  assert.equal(applied.totalAmount, 490);
});

test("Modo Simplificado valida Empresa (PJ), WhatsApp Direto e 'Definir hóspede depois'", () => {
  const avail = evaluateSimpleFlatAvailability({
    flatsList: CANONICAL_CORPFLATS_19_FLATS,
    reservationsList: [],
    blocksList: [],
    fairShareResult: null,
    checkinDate: "2026-12-10",
    checkoutDate: "2026-12-12",
    flatId: "1",
  });

  // Bloqueia se selecionou Empresa (PJ) mas não escolheu qual empresa
  const missingComp = validateSimplifiedReservationSubmit({
    channel: "whatsapp",
    requesterType: "company",
    companyId: "",
    informGuestsLater: true,
    checkinDate: "2026-12-10",
    checkoutDate: "2026-12-12",
    loadingFairShare: false,
    availability: avail,
    flatId: "1",
    guest1Name: "",
    loadingTariffQuote: false,
    isManualPrice: false,
    totalDraft: null,
    charges: [{ id: "c1", type: "cleaning", title: "Taxa de Limpeza", amount: 20 }],
  });
  assert.equal(missingComp?.code, "missing_channel");
  assert.equal(missingComp?.title, "Empresa obrigatória");

  // Permite criar reserva Goal Prime com 'Definir hóspede depois' marcado
  const validCorpDeferred = validateSimplifiedReservationSubmit({
    channel: "whatsapp",
    requesterType: "company",
    companyId: "10",
    informGuestsLater: true,
    checkinDate: "2026-12-10",
    checkoutDate: "2026-12-12",
    loadingFairShare: false,
    availability: avail,
    flatId: "1",
    guest1Name: "",
    loadingTariffQuote: false,
    isManualPrice: false,
    totalDraft: null,
    charges: [{ id: "c1", type: "cleaning", title: "Taxa de Limpeza", amount: 20 }],
  });
  assert.equal(validCorpDeferred, null);
});

test("Backend: Goal Prime nasce pré-configurada (R$ 200 + R$ 20 + 30 dias) e reservas persistem faturamento no CRM", () => {
  const {
    ensureGoalPrimeAndCorporateBillingDefaults,
    syncReservationBillingAndTariffToCrm,
    getCacheInvalidatedCount,
  } = loadBackendCrmHelpers();

  const mockDb = { companies: [], guests: [{ id: 99, name: "Ana Particular" }], reservations: [] };

  const seeded = ensureGoalPrimeAndCorporateBillingDefaults(mockDb);
  assert.equal(seeded, true);
  assert.equal(mockDb.companies.length, 1);

  const goal = mockDb.companies[0];
  assert.equal(goal.tradeName, "Goal Prime");
  assert.equal(goal.hasFixedRate, true);
  assert.equal(goal.fixedDailyRate, 200);
  assert.equal(goal.fixedCleaningFee, 20);
  assert.equal(goal.billingEnabled, true);
  assert.equal(goal.defaultPaymentMode, "faturado_boleto");
  assert.equal(goal.defaultBoletoTermDays, 30);
  assert.equal(goal.billingTerms, "30 dias");

  // Preenchendo dados de faturamento na reserva da Goal Prime -> salva automaticamente no CRM
  const resGoal = {
    id: 501,
    companyId: goal.id,
    requesterType: "company",
    invoiceRecipientType: "company",
    channel: "whatsapp",
    isFaturadoBoleto: true,
    paymentMethod: "boleto_faturado",
    boletoTermDays: 30,
    boletoConsumptionMode: "single_boleto",
    boletoPayerType: "company",
    boletoFinePct: 2,
    boletoInterestPct: 1,
    autoEmitBoletoOnCheckout: true,
    autoReminderEnabled: true,
    nfDeliveryEmails: ["financeiro@goalprime.com.br", "fiscal@goalprime.com.br"],
    requesterInfo: { name: "Marina Gestora", phone: "(22) 99911-2233" },
    guestName: "João Técnico",
    financialResponsible: {
      name: "Marina Gestora",
      email: "financeiro@goalprime.com.br",
      phone: "(22) 99911-2233",
      document: "12.345.678/0001-99",
    },
    billingRecipients: {
      guest: false,
      requester: true,
      company: true,
      financialResponsible: true,
      sendEmail: true,
      sendWhatsapp: true,
    },
    dailyRate: 200,
    cleaningFee: 20,
  };

  syncReservationBillingAndTariffToCrm(mockDb, resGoal, {
    saveBillingDefaultsToCrm: true,
    saveFixedRateToCrm: false,
    isFaturadoBoleto: true,
    boletoTermDays: 30,
  });

  assert.equal(goal.financialEmail, "financeiro@goalprime.com.br; fiscal@goalprime.com.br");
  assert.equal(goal.contactPerson, "Marina Gestora");
  assert.equal(goal.financialResponsible.name, "Marina Gestora");
  assert.equal(goal.defaultBoletoConsumptionMode, "single_boleto");
  assert.equal(goal.defaultBoletoTermDays, 30);
  assert.equal(goal.fixedDailyRate, 200);
  assert.equal(goal.fixedCleaningFee, 20);
  assert.ok(Boolean(goal.updatedAt));
  assert.ok(getCacheInvalidatedCount() >= 1);

  // Exceção pontual com saveBillingDefaultsToCrm: false NÃO sobrescreve o padrão 30 dias no CRM
  syncReservationBillingAndTariffToCrm(
    mockDb,
    { ...resGoal, boletoTermDays: 7 },
    { saveBillingDefaultsToCrm: false, boletoTermDays: 7 }
  );
  assert.equal(goal.defaultBoletoTermDays, 30);

  // Hóspede PF marcando saveFixedRateToCrm: true grava tarifa fixa e faturamento no cadastro PF
  const resGuestPf = {
    id: 502,
    guestId: 99,
    requesterType: "guest",
    invoiceRecipientType: "guest",
    channel: "whatsapp",
    isFaturadoBoleto: true,
    paymentMethod: "boleto_faturado",
    boletoTermDays: 15,
    dailyRate: 190,
    dailyRates: [{ date: "2026-12-10", rate: 190 }],
    charges: [{ id: "cl", type: "cleaning", amount: 25 }],
    cleaningFee: 25,
  };
  syncReservationBillingAndTariffToCrm(mockDb, resGuestPf, {
    saveBillingDefaultsToCrm: true,
    saveFixedRateToCrm: true,
    isFaturadoBoleto: true,
    boletoTermDays: 15,
  });

  const ana = mockDb.guests[0];
  assert.equal(ana.hasFixedRate, true);
  assert.equal(ana.fixedDailyRate, 190);
  assert.equal(ana.fixedCleaningFee, 25);
  assert.equal(ana.defaultPaymentMode, "faturado_boleto");
  assert.equal(ana.defaultBoletoTermDays, 15);

  // Reserva OTA (Booking.com) NUNCA sobrescreve tarifa fixa do CRM mesmo se saveFixedRateToCrm vier true
  syncReservationBillingAndTariffToCrm(
    mockDb,
    { ...resGuestPf, channel: "booking", dailyRate: 340, dailyRates: [{ date: "2026-12-20", rate: 340 }], charges: [{ id: "c", type: "cleaning", amount: 60 }] },
    { saveBillingDefaultsToCrm: true, saveFixedRateToCrm: true }
  );
  assert.equal(ana.fixedDailyRate, 190);
  assert.equal(ana.fixedCleaningFee, 25);

  // Regressão #INS-072 (a): Edição de reserva existente (isReservationUpdate: true) sem opt-in explícito NÃO regride Goal Prime 30d -> 7d
  syncReservationBillingAndTariffToCrm(
    mockDb,
    { ...resGoal, boletoTermDays: 7 },
    { isFaturadoBoleto: true, boletoTermDays: 7 },
    { company: goal, isReservationUpdate: true }
  );
  assert.equal(goal.defaultBoletoTermDays, 30, "PUT em reserva legada de 7d não deve sobrescrever o acordo 30d sem saveBillingDefaultsToCrm: true");

  // Regressão #INS-072 (b): Reserva avulsa paga via PIX antecipado para empresa já habilitada em Faturado NÃO desativa billingEnabled da empresa
  syncReservationBillingAndTariffToCrm(
    mockDb,
    { ...resGoal, isFaturadoBoleto: false, paymentMethod: "pix" },
    { saveBillingDefaultsToCrm: true, isFaturadoBoleto: false },
    { company: goal }
  );
  assert.equal(goal.billingEnabled, true, "Exceção PIX não deve desativar faturamento corporativo consolidado");
  assert.equal(goal.defaultPaymentMode, "faturado_boleto");
  assert.equal(goal.defaultBoletoTermDays, 30);

  // Regressão #INS-072 (c): Prazo 0 dias (vencimento à vista no check-out) é preservado em vez de cair em fallback 30/15
  syncReservationBillingAndTariffToCrm(
    mockDb,
    { ...resGuestPf, boletoTermDays: 0 },
    { saveBillingDefaultsToCrm: true, isFaturadoBoleto: true, boletoTermDays: 0 }
  );
  assert.equal(ana.defaultBoletoTermDays, 0, "Prazo 0 dias deve ser preservado integralmente");
});

test("Goal Prime: 3 e-mails financeiros separados por ; persistem no CRM mesmo com saveBillingDefaultsToCrm=false e mantêm e-mail do solicitante separado", () => {
  const {
    ensureGoalPrimeAndCorporateBillingDefaults,
    syncReservationBillingAndTariffToCrm,
  } = loadBackendCrmHelpers();

  const mockDb = { companies: [], guests: [], reservations: [], whatsappHistory: [] };
  ensureGoalPrimeAndCorporateBillingDefaults(mockDb);
  const goal = mockDb.companies[0];

  // Simula cadastro dos 3 e-mails financeiros pelo campo Responsável Financeiro do painel Avançado
  const threeFinEmails = "fin1@goalprime.com.br; fin2@goalprime.com.br; fiscal3@goalprime.com.br";
  const resCreatedAdvanced = {
    id: 701,
    code: "RES-201-0701",
    companyId: goal.id,
    requesterType: "company",
    requesterIsGuest1: false,
    invoiceRecipientType: "company",
    channel: "whatsapp",
    isFaturadoBoleto: true,
    paymentMethod: "boleto_faturado",
    boletoTermDays: 30,
    guestName: "Pedro Hóspede 1",
    guestPhone: "(21) 98888-1111",
    guestEmail: "pedro@pessoal.com",
    requesterName: "Camila Compras",
    requesterPhone: "(22) 99977-6655",
    requesterEmail: "camila.solicitante@goalprime.com.br",
    requesterInfo: {
      name: "Camila Compras",
      phone: "(22) 99977-6655",
      email: "camila.solicitante@goalprime.com.br",
    },
    nfDeliveryEmails: [],
    financialResponsible: {
      name: "Setor Financeiro Goal",
      email: threeFinEmails,
      phone: "(22) 99900-1122",
      document: "",
    },
  };

  const syncResult = syncReservationBillingAndTariffToCrm(
    mockDb,
    resCreatedAdvanced,
    {
      saveBillingDefaultsToCrm: false, // Antes bloqueava a gravação dos 3 e-mails e do telefone no CRM!
      financialResponsible: resCreatedAdvanced.financialResponsible,
    },
    { company: goal }
  );

  assert.equal(syncResult?.company?.id, goal.id);
  assert.equal(goal.financialEmail, threeFinEmails);
  assert.equal(goal.emailFinanceiro, threeFinEmails);
  assert.equal(goal.financialResponsible?.email, threeFinEmails);
  assert.deepEqual(Array.from(resCreatedAdvanced.nfDeliveryEmails), [
    "fin1@goalprime.com.br",
    "fin2@goalprime.com.br",
    "fiscal3@goalprime.com.br",
  ]);
  // Solicitante operacional permanece separado dos 3 e-mails financeiros (D1)
  assert.equal(goal.email, "camila.solicitante@goalprime.com.br");
  assert.equal(goal.phone, "(22) 99977-6655");
  assert.equal(goal.contactPerson, "Camila Compras");
});

test("Goal Prime V2 Rescue + Catch-Up: resgata 3 e-mails + telefone das reservas de hoje e dispara WhatsApp apenas para a 3ª reserva pendente (Simplificado)", async () => {
  const {
    dispatchPendingTodayGoalPrimeRequesterConfirmations,
    getDispatchedCatchupCodes,
  } = loadBackendCrmHelpers();

  const nowIso = "2026-12-01T18:00:00.000Z";
  const nowMs = Date.parse(nowIso);

  const mockDb = {
    companies: [
      {
        id: 10,
        corporateName: "Goal Prime",
        tradeName: "Goal Prime",
        financialEmail: "",
        emailFinanceiro: "",
        phone: "",
        telefone: "",
        billingEnabled: true,
        defaultPaymentMode: "faturado_boleto",
        defaultBoletoTermDays: 30,
        hasFixedRate: true,
        fixedDailyRate: 200,
        fixedCleaningFee: 20,
        _goalPrimeDefaultsInitializedV1: true,
      },
    ],
    guests: [],
    reservations: [
      {
        id: 801,
        code: "RES-101-0801",
        companyId: 10,
        companyName: "Goal Prime",
        requesterType: "company",
        requesterIsGuest1: false,
        status: "confirmada",
        channel: "whatsapp",
        guestName: "Hóspede Um",
        guestPhone: "21977770001",
        requesterName: "Solicitante Goal",
        requesterPhone: "22999887766",
        requesterInfo: { name: "Solicitante Goal", phone: "22999887766" },
        nfDeliveryEmails: [],
        financialResponsible: {
          name: "Financeiro Goal",
          email: "notas@goalprime.com.br; boletos@goalprime.com.br; contabilidade@goalprime.com.br",
          phone: "",
          document: "",
        },
        createdAt: "2026-12-01T16:00:00.000Z",
      },
      {
        id: 802,
        code: "RES-102-0802",
        companyId: 10,
        companyName: "Goal Prime",
        requesterType: "company",
        requesterIsGuest1: false,
        status: "confirmada",
        channel: "whatsapp",
        guestName: "Hóspede Dois",
        guestPhone: "21977770002",
        requesterName: "Solicitante Goal",
        requesterPhone: "22999887766",
        requesterInfo: { name: "Solicitante Goal", phone: "22999887766" },
        nfDeliveryEmails: [],
        createdAt: "2026-12-01T16:05:00.000Z",
      },
      {
        // 3ª reserva criada pelo modal Simplificado (ficou sem requesterPhone e sem disparo ao solicitante)
        id: 803,
        code: "RES-103-0803",
        companyId: 10,
        companyName: "Goal Prime",
        requesterType: "company",
        requesterIsGuest1: false,
        status: "confirmada",
        channel: "whatsapp",
        guestName: "Hóspede Três",
        guestPhone: "21977770003",
        requesterName: "Goal Prime",
        requesterPhone: "",
        requesterInfo: { name: "Goal Prime", phone: "" },
        nfDeliveryEmails: [],
        createdAt: "2026-12-01T16:10:00.000Z",
      },
    ],
    whatsappHistory: [
      {
        id: "h1",
        reservationCode: "RES-101-0801",
        reservationId: 801,
        recipientType: "requester",
        triggerEvent: "requester_reservation_confirmed",
        status: "sent",
      },
      {
        id: "h2",
        reservationCode: "RES-102-0802",
        reservationId: 802,
        recipientType: "requester",
        triggerEvent: "requester_reservation_confirmed",
        status: "sent",
      },
    ],
  };

  const firstRun = await dispatchPendingTodayGoalPrimeRequesterConfirmations(mockDb, () => {}, {
    nowMs,
  });

  const goal = mockDb.companies[0];
  assert.equal(
    goal.financialEmail,
    "notas@goalprime.com.br; boletos@goalprime.com.br; contabilidade@goalprime.com.br"
  );
  assert.equal(goal.phone, "22999887766");
  assert.equal(mockDb.reservations[2].requesterPhone, "22999887766");
  assert.equal(mockDb.reservations[2].nfDeliveryEmails.length, 3);

  // Deve ter disparado EXCLUSIVAMENTE para a 3ª reserva (RES-103-0803)
  assert.equal(firstRun.sent, 1);
  assert.deepEqual(Array.from(firstRun.sentCodes), ["RES-103-0803"]);
  assert.deepEqual(Array.from(getDispatchedCatchupCodes()), ["RES-103-0803"]);

  // Segunda execução deve ser 100% idempotente (0 reenvios)
  const secondRun = await dispatchPendingTodayGoalPrimeRequesterConfirmations(mockDb, () => {}, {
    nowMs,
  });
  assert.equal(secondRun.sent, 0);
});

test("Z-API getReservationRecipients: empresa no modo Simplificado resolve WhatsApp do solicitante via cadastro CRM ou Responsável Financeiro", () => {
  const testDb = {
    companies: [
      {
        id: 10,
        corporateName: "Goal Prime Ltda",
        tradeName: "Goal Prime",
        phone: "",
        financialEmail: "notas@goalprime.com.br; boletos@goalprime.com.br; fiscal@goalprime.com.br",
        financialResponsible: {
          name: "Financeiro Goal",
          email: "notas@goalprime.com.br; boletos@goalprime.com.br; fiscal@goalprime.com.br",
          phone: "(22) 99988-7766",
        },
      },
    ],
    guests: [],
    reservations: [],
  };

  const simplifiedRes = {
    id: 901,
    code: "RES-202-0901",
    companyId: 10,
    companyName: "Goal Prime",
    requesterType: "company",
    requesterIsGuest1: false,
    channel: "whatsapp",
    guestName: "Marcos Hóspede",
    guestPhone: "(21) 97777-4444",
    requesterPhone: "",
  };

  const elig = isEligibleNonAgencyRequester(simplifiedRes, testDb);
  assert.equal(elig.eligible, true);
  const recips = getReservationRecipients(simplifiedRes, testDb);
  assert.equal(recips.requester.phone, "(22) 99988-7766");
  assert.equal(recips.requester.isDifferentFromGuest, true);
});

test("Goal Prime Boletos + NFS-e: propaga os 3 e-mails às reservas futuras e envia retroativamente notas/boletos já emitidos no check-out apenas aos e-mails faltantes", async () => {
  const {
    dispatchPendingTodayGoalPrimeRequesterConfirmations,
    getDispatchedBillingPackages,
    getDispatchedStandaloneNfse,
  } = loadBackendCrmHelpers();

  const threeEmails = "fin1@goalprime.com.br; fin2@goalprime.com.br; fiscal3@goalprime.com.br";
  const mockDb = {
    companies: [
      {
        id: 10,
        corporateName: "Goal Prime",
        tradeName: "Goal Prime",
        financialEmail: threeEmails,
        emailFinanceiro: threeEmails,
        phone: "22999887766",
        billingEnabled: true,
        defaultPaymentMode: "faturado_boleto",
        defaultBoletoTermDays: 30,
        _goalPrimeDefaultsInitializedV1: true,
      },
    ],
    guests: [],
    reservations: [
      {
        // Reserva futura que tinha só 1 e-mail antigo -> deve receber os 3
        id: 951,
        code: "RES-301-0951",
        companyId: 10,
        companyName: "Goal Prime",
        requesterType: "company",
        status: "confirmada",
        channel: "whatsapp",
        nfDeliveryEmails: ["fin1@goalprime.com.br"],
        financialResponsible: { name: "Financeiro", email: "fin1@goalprime.com.br", phone: "" },
        createdAt: "2026-11-20T12:00:00.000Z",
      },
      {
        // Reserva já encerrada (check-out feito) com Boleto em aberto + NFS-e emitida, onde apenas fin1 havia recebido
        id: 952,
        code: "RES-302-0952",
        companyId: 10,
        companyName: "Goal Prime",
        requesterType: "company",
        status: "completed",
        checkoutDone: true,
        isFaturadoBoleto: true,
        invoiceId: 5001,
        channel: "whatsapp",
        nfDeliveryEmails: ["fin1@goalprime.com.br"],
        createdAt: "2026-11-25T12:00:00.000Z",
      },
      {
        // Reserva já encerrada e boleto já pago, mas NFS-e emitida sem envio aos 3 e-mails
        id: 953,
        code: "RES-303-0953",
        companyId: 10,
        companyName: "Goal Prime",
        requesterType: "company",
        status: "completed",
        checkoutDone: true,
        isFaturadoBoleto: true,
        invoiceId: 5002,
        channel: "whatsapp",
        nfDeliveryEmails: [],
        createdAt: "2026-11-26T12:00:00.000Z",
      },
    ],
    boletos: [
      {
        id: 3001,
        code: "BOL-3001",
        reservationId: 952,
        reservationCode: "RES-302-0952",
        companyId: 10,
        invoiceId: 5001,
        status: "aberto",
        amount: 620,
        dueDate: "2026-12-25",
        dispatchHistory: [
          {
            type: "billing_package",
            recipients: [{ email: "fin1@goalprime.com.br", emailSent: true, whatsappSent: true }],
          },
        ],
      },
      {
        id: 3002,
        code: "BOL-3002",
        reservationId: 953,
        reservationCode: "RES-303-0953",
        companyId: 10,
        invoiceId: 5002,
        status: "pago",
        amount: 420,
        dueDate: "2026-12-26",
        dispatchHistory: [],
      },
    ],
    invoices: [
      {
        id: 5001,
        numeroNfse: "2026005001",
        reservationId: 952,
        reservationCode: "RES-302-0952",
        companyId: 10,
        status: "autorizada",
        emailedRecipients: ["fin1@goalprime.com.br"],
      },
      {
        id: 5002,
        numeroNfse: "2026005002",
        reservationId: 953,
        reservationCode: "RES-303-0953",
        companyId: 10,
        status: "autorizada",
        emailedRecipients: [],
      },
    ],
    emailLogs: [],
    whatsappHistory: [],
  };

  const run1 = await dispatchPendingTodayGoalPrimeRequesterConfirmations(mockDb, () => {}, {
    nowMs: Date.parse("2026-12-01T18:00:00.000Z"),
  });

  // 1. Reserva futura (RES-301) agora possui todos os 3 e-mails garantidos para o futuro check-out
  assert.deepEqual(Array.from(mockDb.reservations[0].nfDeliveryEmails), [
    "fin1@goalprime.com.br",
    "fin2@goalprime.com.br",
    "fiscal3@goalprime.com.br",
  ]);
  assert.equal(mockDb.reservations[0].financialResponsible.email, threeEmails);

  // 2. Boleto em aberto + NFS-e da RES-302 foi enviado APENAS para os 2 e-mails faltantes (sem duplicar fin1 e sem WhatsApp duplicado)
  const pkgSends = getDispatchedBillingPackages();
  assert.equal(pkgSends.length, 1);
  assert.deepEqual(Array.from(pkgSends[0].boletoIds), [3001]);
  assert.equal(pkgSends[0].invoiceId, 5001);
  assert.equal(pkgSends[0].sendWhatsapp, false);
  assert.deepEqual(Array.from(pkgSends[0].emails), [
    "fin2@goalprime.com.br",
    "fiscal3@goalprime.com.br",
  ]);

  // 3. NFS-e da RES-303 (boleto já pago) foi enviada para os 3 e-mails financeiros
  const nfSends = getDispatchedStandaloneNfse();
  assert.equal(nfSends.length, 1);
  assert.equal(nfSends[0].invoiceId, 5002);
  assert.deepEqual(Array.from(nfSends[0].emails), [
    "fin1@goalprime.com.br",
    "fin2@goalprime.com.br",
    "fiscal3@goalprime.com.br",
  ]);
  assert.equal(run1.billingEmailsCatchup.boletoGroupsSent, 1);
  assert.equal(run1.billingEmailsCatchup.standaloneInvoicesSent, 1);

  // 4. Segunda execução é 100% idempotente (nenhum reenvio duplicado)
  const run2 = await dispatchPendingTodayGoalPrimeRequesterConfirmations(mockDb, () => {}, {
    nowMs: Date.parse("2026-12-01T18:05:00.000Z"),
  });
  assert.equal(run2.billingEmailsCatchup.boletoGroupsSent, 0);
  assert.equal(run2.billingEmailsCatchup.standaloneInvoicesSent, 0);
});
