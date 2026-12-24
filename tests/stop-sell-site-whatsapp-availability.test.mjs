import test from "node:test";
import assert from "node:assert/strict";

import {
  evaluateStayPlanStopSell,
  summarizeActiveStopSellRanges,
  buildChannexAvailabilityValues,
} from "../artifacts/api-server/wbp/ari-sync.mjs";
import { isFlatAvailableInPeriod } from "../artifacts/api-server/reservation-assistant-service.mjs";
import {
  consultarDisponibilidadeTool,
  calcularOrcamentoTool,
  gerarLinkReservaTool,
} from "../artifacts/api-server/agent-architecture.mjs";

function buildDec25ToJan3Dates() {
  const dates = [];
  const cur = new Date("2026-12-25T12:00:00Z");
  const end = new Date("2027-01-03T12:00:00Z");
  while (cur <= end) {
    dates.push(cur.toISOString().slice(0, 10));
    cur.setUTCDate(cur.getUTCDate() + 1);
  }
  return dates;
}

function makeTestDb({ overrides = {}, roomBlocks = [], serviceOrders = [] } = {}) {
  return {
    flats: [
      {
        id: 101,
        number: "501",
        status: "available",
        isActive: true,
        floor: 5,
        bedType: "queen",
        amenities: [],
      },
      {
        id: 102,
        number: "502",
        status: "available",
        isActive: true,
        floor: 5,
        bedType: "queen",
        amenities: [],
      },
    ],
    reservations: [],
    roomBlocks,
    serviceOrders,
    guests: [],
    crmGuests: [],
    tariffSettings: {
      baseRate: 260,
      weekendRate: 290,
      breakfastRate: 30,
      cleaningFee: 0,
      cardMarkupPercent: 5,
    },
    siteConfig: {
      pricing: {
        baseRate: 260,
        weekendRate: 290,
        breakfastPricePerGuest: 30,
        cleaningFee: 0,
        cardMarkupPercent: 5,
      },
      bedConfig: { twinFeeAmount: 0, twinFeeType: "per_stay" },
      extraBedConfig: { enabled: false },
    },
    wbpRestrictions: {
      defaults: { minStay: 1, maxStay: 30, stopSell: false, close: 0 },
      overrides,
    },
    channexConfig: {
      environment: "production",
      propertyId: "prop-test",
      roomTypeId: "rt-test",
    },
  };
}

function makeContext(db) {
  return {
    data_hora_atual: "2026-12-20T14:00:00-03:00",
    telefone_remetente: "5522999990000",
    estado_atual: "COMERCIAL_VENDAS",
    runtime: {
      db,
      suppressExternalSend: true,
    },
  };
}

test("evaluateStayPlanStopSell & summarizeActiveStopSellRanges block Com Café from Dec 25 to Jan 3 while keeping Sem Café open", () => {
  const overrides = {};
  for (const d of buildDec25ToJan3Dates()) {
    overrides[`${d}_com_cafe`] = { stopSell: true, close: 1, planId: "com_cafe" };
  }
  const db = makeTestDb({ overrides });

  // Inside blocked period: Com Café closed, Sem Café open
  const inside = evaluateStayPlanStopSell(db, "2026-12-26", "2026-12-29");
  assert.equal(inside.comCafeClosed, true);
  assert.equal(inside.withBreakfastClosed, true);
  assert.equal(inside.comCafeAvailable, false);
  assert.equal(inside.semCafeClosed, false);
  assert.equal(inside.roomOnlyAvailable, true);
  assert.equal(inside.allPlansClosed, false);
  assert.equal(inside.isPlanClosed("with_breakfast"), true);
  assert.equal(inside.isPlanClosed("com_cafe"), true);
  assert.equal(inside.isPlanClosed("room_only"), false);
  assert.equal(inside.isPlanClosed("sem_cafe"), false);
  assert.deepEqual(inside.comCafeBlockedDates, ["2026-12-26", "2026-12-27", "2026-12-28"]);

  // Boundary overlap: Dec 24 -> Dec 26 includes blocked night Dec 25
  const overlap = evaluateStayPlanStopSell(db, "2026-12-24", "2026-12-26");
  assert.equal(overlap.comCafeClosed, true);
  assert.deepEqual(overlap.comCafeBlockedDates, ["2026-12-25"]);

  // Checkout on Dec 25 (nights Dec 23 and Dec 24) is NOT blocked
  const before = evaluateStayPlanStopSell(db, "2026-12-23", "2026-12-25");
  assert.equal(before.comCafeClosed, false);
  assert.equal(before.allPlansClosed, false);

  // Summarized contiguous range
  const ranges = summarizeActiveStopSellRanges(db, { fromDate: "2026-12-01" });
  assert.equal(ranges.length, 1);
  assert.equal(ranges[0].startDate, "2026-12-25");
  assert.equal(ranges[0].endDate, "2027-01-03");
  assert.equal(ranges[0].daysCount, 10);
  assert.equal(ranges[0].scope, "com_cafe");
  assert.equal(ranges[0].planId, "com_cafe");
});

test("buildChannexAvailabilityValues respects plan-level unlock after global Stop-Sell", () => {
  // Block both plans on 2026-12-28, then unlock only sem_cafe
  const dbPartialUnlock = makeTestDb({
    overrides: {
      "2026-12-28": { stopSell: true, close: 1, planId: "all" },
      "2026-12-28_sem_cafe": { stopSell: false, close: 0, planId: "sem_cafe" },
    },
  });

  const evalPartial = evaluateStayPlanStopSell(dbPartialUnlock, "2026-12-28", "2026-12-29");
  assert.equal(evalPartial.semCafeClosed, false);
  assert.equal(evalPartial.comCafeClosed, true);
  assert.equal(evalPartial.allPlansClosed, false);

  const availPartial = buildChannexAvailabilityValues("2026-12-28", "2026-12-28", dbPartialUnlock, {
    forceSingleRoomType: true,
    propertyId: "prop-test",
    roomTypeId: "rt-test",
  });
  assert.equal(availPartial.length, 1);
  assert.ok(availPartial[0].availability > 0, "Availability must be > 0 when Sem Café was unlocked");

  // When both plans remain closed, availability is forced to 0
  const dbAllClosed = makeTestDb({
    overrides: {
      "2026-12-28": { stopSell: true, close: 1, planId: "all" },
    },
  });
  const availClosed = buildChannexAvailabilityValues("2026-12-28", "2026-12-28", dbAllClosed, {
    forceSingleRoomType: true,
    propertyId: "prop-test",
    roomTypeId: "rt-test",
  });
  assert.equal(availClosed.length, 1);
  assert.equal(availClosed[0].availability, 0);
});

test("isFlatAvailableInPeriod respects roomBlocks, blocking serviceOrders, and maintenanceStatus", () => {
  const db = makeTestDb({
    roomBlocks: [
      {
        id: 1,
        flatId: 101,
        flatNumber: "501",
        startDate: "2026-12-26",
        endDate: "2026-12-30",
        status: "active",
        reason: "Uso proprietário",
      },
      {
        id: 2,
        flatId: 102,
        flatNumber: "502",
        startDate: "2026-12-26",
        endDate: "2026-12-30",
        status: "cancelled",
        reason: "Cancelado",
      },
    ],
    serviceOrders: [
      {
        id: 9,
        status: "active",
        blockFlats: true,
        startedAt: "2027-01-05T09:00:00Z",
        estimatedFinishAt: "2027-01-08T18:00:00Z",
        flats: [
          {
            flatId: 102,
            flatNumber: "502",
            status: "in_progress",
            startedAt: "2027-01-05T09:00:00Z",
            estimatedFinishAt: "2027-01-08T18:00:00Z",
          },
        ],
      },
    ],
  });

  const flat501 = db.flats[0];
  const flat502 = db.flats[1];

  assert.equal(isFlatAvailableInPeriod(db, flat501, "2026-12-27", "2026-12-29"), false);
  assert.equal(isFlatAvailableInPeriod(db, flat501, "2026-12-30", "2027-01-02"), true);
  assert.equal(isFlatAvailableInPeriod(db, flat502, "2026-12-27", "2026-12-29"), true);
  assert.equal(isFlatAvailableInPeriod(db, flat502, "2027-01-06", "2027-01-07"), false);
  assert.equal(
    isFlatAvailableInPeriod(db, { ...flat502, maintenanceStatus: "em_manutencao" }, "2026-12-20", "2026-12-22"),
    false
  );
});

test("Sofia tools (disponibilidade, orçamento, pré-reserva) enforce Stop-Sell and roomBlocks deterministically", async () => {
  const overrides = {};
  for (const d of buildDec25ToJan3Dates()) {
    overrides[`${d}_com_cafe`] = { stopSell: true, close: 1, planId: "com_cafe" };
  }
  const db = makeTestDb({
    overrides,
    roomBlocks: [
      {
        id: 10,
        flatId: 101,
        flatNumber: "501",
        startDate: "2026-12-26",
        endDate: "2026-12-30",
        status: "active",
        reason: "Manutenção preventiva",
      },
    ],
  });
  const ctx = makeContext(db);

  // 1. consultar_disponibilidade: only 1 of 2 flats free (501 blocked by roomBlock) and only sem_cafe open
  const availRes = await consultarDisponibilidadeTool.execute(
    { data_checkin: "2026-12-26", data_checkout: "2026-12-28", quantidade_hospedes: 2 },
    ctx
  );
  assert.equal(availRes.status, "SUCESSO_EXECUTADO");
  assert.equal(availRes.dados.unidades_disponiveis, 1);
  assert.deepEqual(availRes.dados.planos_disponiveis, ["sem_cafe"]);
  assert.match(availRes.instrucao_para_ia, /Com Café/i);

  // 2. calcular_orcamento with incluir_cafe: true is blocked by Stop-Sell
  const blockedQuote = await calcularOrcamentoTool.execute(
    { data_checkin: "2026-12-26", data_checkout: "2026-12-28", quantidade_hospedes: 2, incluir_cafe: true },
    ctx
  );
  assert.equal(blockedQuote.status, "BLOQUEADO_PELA_REGRA");
  assert.equal(blockedQuote.codigo_regra_bloqueio, "PLANO_COM_CAFE_FECHADO_STOP_SELL");
  assert.ok(blockedQuote.instrucao_para_ia.length > 20);

  // 3. calcular_orcamento with incluir_cafe: false succeeds
  const allowedQuote = await calcularOrcamentoTool.execute(
    { data_checkin: "2026-12-26", data_checkout: "2026-12-28", quantidade_hospedes: 2, incluir_cafe: false },
    ctx
  );
  assert.equal(allowedQuote.status, "SUCESSO_EXECUTADO");

  // 4. gerar_link_reserva with incluir_cafe: true is blocked by Stop-Sell
  const blockedPreRes = await gerarLinkReservaTool.execute(
    {
      data_checkin: "2026-12-26",
      data_checkout: "2026-12-28",
      quantidade_hospedes: 2,
      incluir_cafe: true,
      nome_hospede: "João Silva Teste",
      confirmacao_hospede: false,
    },
    ctx
  );
  assert.equal(blockedPreRes.status, "BLOQUEADO_PELA_REGRA");
  assert.equal(blockedPreRes.codigo_regra_bloqueio, "PLANO_COM_CAFE_FECHADO_STOP_SELL");

  // 5. All plans closed blocks availability, quote, and pre-reservation completely
  const dbAllClosed = makeTestDb({
    overrides: {
      "2026-12-26": { stopSell: true, close: 1, planId: "all" },
      "2026-12-27": { stopSell: true, close: 1, planId: "all" },
    },
  });
  const ctxClosed = makeContext(dbAllClosed);

  const availClosed = await consultarDisponibilidadeTool.execute(
    { data_checkin: "2026-12-26", data_checkout: "2026-12-28", quantidade_hospedes: 2 },
    ctxClosed
  );
  assert.equal(availClosed.status, "BLOQUEADO_PELA_REGRA");
  assert.equal(availClosed.codigo_regra_bloqueio, "PERIODO_FECHADO_STOP_SELL");

  const preResClosed = await gerarLinkReservaTool.execute(
    {
      data_checkin: "2026-12-26",
      data_checkout: "2026-12-28",
      quantidade_hospedes: 2,
      incluir_cafe: false,
      nome_hospede: "João Silva Teste",
      confirmacao_hospede: false,
    },
    ctxClosed
  );
  assert.equal(preResClosed.status, "BLOQUEADO_PELA_REGRA");
  assert.equal(preResClosed.codigo_regra_bloqueio, "PERIODO_FECHADO_STOP_SELL");
});
