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

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const serverPath = path.resolve(__dirname, "../artifacts/api-server/demo-server.mjs");

function loadBackendCrmHelpers() {
  const src = fs.readFileSync(serverPath, "utf8");

  function extractFunc(funcName) {
    const marker = `\nfunction ${funcName}(`;
    const startIdx = src.indexOf(marker);
    assert.ok(startIdx !== -1, `Função ${funcName} deve existir em demo-server.mjs`);
    const bodyStart = startIdx + 1;
    const endMatch = src.slice(bodyStart).match(/\n\}\r?\n/);
    assert.ok(endMatch && endMatch.index !== undefined, `Fechamento de ${funcName} deve existir`);
    return src.slice(bodyStart, bodyStart + endMatch.index + 2);
  }

  const fnGoalPrime = extractFunc("ensureGoalPrimeAndCorporateBillingDefaults");
  const fnNormPay = extractFunc("normalizeCrmDefaultPaymentMode");
  const fnApplyCrm = extractFunc("applyCrmBillingConfigFields");
  const fnSyncCrm = extractFunc("syncReservationBillingAndTariffToCrm");

  let cacheInvalidated = 0;
  const sandbox = {
    db: { companies: [], guests: [], reservations: [] },
    invalidateGuestCache: () => {
      cacheInvalidated++;
    },
    getCacheInvalidatedCount: () => cacheInvalidated,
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
    `${fnGoalPrime}\n${fnNormPay}\n${fnApplyCrm}\n${fnSyncCrm}\n` +
      `globalThis.exported = { ensureGoalPrimeAndCorporateBillingDefaults, normalizeCrmDefaultPaymentMode, applyCrmBillingConfigFields, syncReservationBillingAndTariffToCrm };`,
    sandbox
  );
  return { ...sandbox.exported, getCacheInvalidatedCount: sandbox.getCacheInvalidatedCount };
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
});
