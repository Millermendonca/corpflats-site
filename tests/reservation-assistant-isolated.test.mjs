import test from "node:test";
import assert from "node:assert/strict";

import {
  getReservationAssistantConfig,
  updateReservationAssistantConfig,
  getIsolatedSofiaModulesConfig,
  updateIsolatedSofiaModulesConfig,
  buildPublicFlatProfile,
  buildSafeFlatsKnowledgeBlock,
  buildReservationAssistantSystemPrompt,
  computeDynamicPreReservationHold,
  resolveCrmFixedTariffForContact,
  evaluateReservationAssistantGate,
  isFullPersonName,
  resolveKnownFullNameForPhone,
} from "../artifacts/api-server/reservation-assistant-service.mjs";

import {
  executeRegisteredAgentTool,
  injectSessionContext,
} from "../artifacts/api-server/agent-architecture.mjs";

import {
  processAiInboundMessage,
  generateIsolatedReservationAssistantResponse,
  evaluateAndNotifyActivePreReservation,
  handleManagerPreReservationReply,
} from "../artifacts/api-server/whatsapp-ai-service.mjs";

import {
  evaluateZapiChannelPolicy,
  DEFAULT_WHATSAPP_TEMPLATES,
  resolveWhatsAppTags,
} from "../artifacts/api-server/zapi-service.mjs";
import { resolveReservationFiscalValue } from "../artifacts/api-server/chat-service.mjs";

function createTestDb() {
  return {
    settings: {
      baseUrl: "https://corpflats.com.br",
      interConfig: { pixKey: "47964813000165" },
    },
    siteConfig: {
      pricing: {
        cardMarkupPercent: 5,
        breakfastSurchargePerGuest: 35,
      },
      bedConfig: {
        allowTwinBeds: true,
        twinFeeAmount: 20,
        twinFeeType: "per_night",
        twinSameDayCutoffTime: "12:00",
        twinAllowedFlats: ["113", "114", "712", "1304"],
      },
      extraBedConfig: { enabled: false, feeAmount: 60 },
      ratePlans: {
        room_only: { cleaningFeeEnabled: true, cleaningFeeAmount: 70 },
      },
    },
    tariffSettings: {
      mode: "manual",
      baseDailyRate: 250,
      cleaningFeeNet: 70,
      breakfastSurchargePerGuest: 35,
      cardMarkupPercent: 5,
      twinSurchargePerNight: 20,
      weekendMarkupPct: 0,
    },
    tariffOverrides: [],
    zapiConfig: {
      enabled: true,
      testModeOnly: true,
      channels: {
        ai_agent: { enabled: false, testMode: true, whitelist: ["22998505276"], blacklist: [] },
        guest_schedule: { enabled: true, testMode: true, whitelist: ["22998505276"], blacklist: [] },
      },
      aiAgent: {
        enabled: false,
        testMode: true,
        offlineAutoTriageEnabled: true,
        offlineAutoTriageStart: "20:00",
        offlineAutoTriageEnd: "08:00",
      },
      reservationAssistant: {
        enabled: true,
        testMode: true,
        whitelist: ["5522991112222", "5522993334444", "5522995556666", "5522997778888"],
        blacklist: [],
        operate24h: true,
        notifyAdminOnPreReservation: false,
      },
    },
    flats: [
      {
        id: 1,
        number: "211",
        colName: "211 de casal",
        bedType: "casal",
        airConditionerType: "split",
        hasMicrowave: false,
        tags: ["Cama de Casal", "Ar Split"],
        notes: "NOTA INTERNA SIGILOSA: defeito pintura atras da porta",
        allocateLast: { enabled: false },
        technicalSheet: { bedDetails: "Cama Queen inteira de fabrica", acModel: "LG Dual Inverter" },
        isActive: true,
      },
      {
        id: 2,
        number: "712",
        colName: "712 Solteiro SPLIT",
        bedType: "solteiro_duplo",
        airConditionerType: "split",
        hasMicrowave: true,
        tags: ["2 Camas de Solteiro", "Ar Split", "Micro-ondas", "Liquidificador", "Manutenção Pendente"],
        notes: "NOTA INTERNA: proprietario vai trocar torneira",
        technicalSheet: { bedDetails: "2 solteiro unidas com ferro ou separaveis", tvModel: "Samsung 43" },
        isActive: true,
      },
      {
        id: 3,
        number: "1304",
        colName: "1304 Solteiro(ferro unindo)",
        bedType: "solteiro_duplo",
        airConditionerType: "janela",
        hasMicrowave: false,
        tags: ["2 Camas de Solteiro", "Ar Janela", "Andar Alto"],
        isActive: true,
      },
      { id: 4, number: "408", colName: "408 casal", bedType: "casal", airConditionerType: "split", hasMicrowave: false, tags: ["Cama de Casal", "Ar Split"], isActive: true },
      { id: 5, number: "509", colName: "509 casal", bedType: "casal", airConditionerType: "split", hasMicrowave: false, tags: ["Cama de Casal", "Ar Split"], isActive: true },
      { id: 6, number: "511", colName: "511 casal", bedType: "casal", airConditionerType: "split", hasMicrowave: false, tags: ["Cama de Casal", "Ar Split"], isActive: true },
      { id: 7, number: "512", colName: "512 casal", bedType: "casal", airConditionerType: "split", hasMicrowave: false, tags: ["Cama de Casal", "Ar Split"], isActive: true },
    ],
    guests: [
      {
        id: 101,
        fullName: "Carlos Fixo Sem Limpeza",
        name: "Carlos Fixo Sem Limpeza",
        phone: "5522991112222",
        hasFixedRate: true,
        fixedDailyRate: 180,
        fixedCleaningFee: 0,
        fixedDailyRateDouble: null,
        fixedBreakfastAddon: null,
        defaultPaymentMode: "pix_antecipado",
      },
      {
        id: 102,
        fullName: "Marina Fixa Com Limpeza",
        name: "Marina Fixa Com Limpeza",
        phone: "5522993334444",
        hasFixedRate: true,
        fixedDailyRate: 190,
        fixedCleaningFee: 40,
        fixedDailyRateDouble: 210,
        fixedBreakfastAddon: null,
        defaultPaymentMode: "pix_antecipado",
      },
      {
        id: 103,
        fullName: "Roberto Faturado",
        name: "Roberto Faturado",
        phone: "5522995556666",
        hasFixedRate: true,
        fixedDailyRate: 200,
        fixedCleaningFee: 25,
        defaultPaymentMode: "faturado_boleto",
        billingEnabled: true,
      },
    ],
    companies: [
      {
        id: 201,
        tradeName: "Goal Prime",
        corporateName: "Goal Prime Ltda",
        hasFixedRate: true,
        fixedRateMode: "duration_tiers",
        fixedDailyRate: 200,
        fixedDurationTiers: [
          { minNights: 1, rate: 200 },
          { minNights: 2, rate: 190 },
        ],
        fixedCleaningFee: 20,
        defaultPaymentMode: "pix_antecipado",
        requesters: [{ name: "Ana Solicitante", phone: "5522997778888" }],
      },
    ],
    reservations: [],
    preReservations: [],
    whatsappConversations: [],
    whatsappHistory: [],
  };
}

function makeSessionCtx(db, phone, enforceIntake = true) {
  const ctx = injectSessionContext({
    db,
    phone,
    runtime: {
      db,
      isReservationAssistantMode: true,
      enforceReservationAssistantIntake: enforceIntake,
      suppressExternalSend: true,
      notifications: [],
      createNotification: (n) => {
        ctx.runtime.notifications.push(n);
      },
    },
  });
  return ctx;
}

test("1. Conhecimento dos flats em 2 camadas + filtro de segurança contra dados internos", async () => {
  const db = createTestDb();
  const profile712 = buildPublicFlatProfile(db.flats[1], db);
  assert.equal(profile712.floor, 7);
  assert.equal(profile712.hasMicrowave, true);
  assert.equal(profile712.hasBlender, true);
  assert.equal(profile712.supportsTwinBeds, true);
  assert.equal(profile712.isWholeQueenBed, false);
  // Nunca expõe tags operacionais nem notas internas
  assert.equal(profile712.publicTags.some((t) => /manuten/i.test(t)), false);
  const kbBlock = buildSafeFlatsKnowledgeBlock(db);
  assert.equal(kbBlock.includes("NOTA INTERNA"), false);
  assert.equal(kbBlock.includes("defeito pintura"), false);
  assert.equal(kbBlock.includes("712"), true);

  const ctx = makeSessionCtx(db, "5522999990000");

  // Camada 1: item padrão em todos (fogão) mesmo sem tag
  const fogaoRes = await executeRegisteredAgentTool(
    "consultar_flats_caracteristicas",
    { caracteristica_extra: "fogao" },
    ctx
  );
  assert.equal(fogaoRes.status, "SUCESSO_EXECUTADO");
  assert.equal(fogaoRes.dados.padrao_todos_flats, true);

  // Camada 1: item inexistente em todos (varanda / máquina de lavar)
  const varandaRes = await executeRegisteredAgentTool(
    "consultar_flats_caracteristicas",
    { caracteristica_extra: "varanda" },
    ctx
  );
  assert.equal(varandaRes.dados.possui_item, false);
  assert.match(varandaRes.instrucao_para_ia, /varanda|sacada/i);

  // Camada 2: micro-ondas com datas (não revela número do flat!)
  const microRes = await executeRegisteredAgentTool(
    "consultar_flats_caracteristicas",
    { precisa_microondas: true, data_checkin: "2027-01-10", data_checkout: "2027-01-12" },
    ctx
  );
  assert.equal(microRes.status, "SUCESSO_EXECUTADO");
  assert.equal(microRes.dados.atende_requisito, true);
  assert.equal(microRes.dados.pode_revelar_numero, false);
  assert.match(microRes.instrucao_para_ia, /NÃO revele o número/i);

  // Camada 2: flat específico solicitado (PODE revelar número)
  const flat712Res = await executeRegisteredAgentTool(
    "consultar_flats_caracteristicas",
    { flat_especifico: "712", data_checkin: "2027-01-10", data_checkout: "2027-01-12" },
    ctx
  );
  assert.equal(flat712Res.dados.pode_revelar_numero, true);
  assert.match(flat712Res.instrucao_para_ia, /Flat 712/);
});

test("2. Coleta obrigatória dos 4 dados (e dispensa pergunta de cama para 1 pessoa)", async () => {
  const db = createTestDb();
  const ctx = makeSessionCtx(db, "5522999990000", true);

  // Sem café e sem cama para 2 pessoas -> bloqueia pedindo apenas o que falta
  const missing2p = await executeRegisteredAgentTool(
    "calcular_orcamento",
    { data_checkin: "2027-01-10", data_checkout: "2027-01-12", quantidade_hospedes: 2 },
    ctx
  );
  assert.equal(missing2p.status, "BLOQUEADO_PELA_REGRA");
  assert.equal(missing2p.codigo_regra_bloqueio, "DADOS_OBRIGATORIOS_FALTANTES");
  assert.equal(missing2p.dados.campos_faltantes.some((c) => c.includes("café")), true);
  assert.equal(missing2p.dados.campos_faltantes.some((c) => c.includes("cama")), true);

  // Para 1 pessoa + café informado (sem cama) -> NÃO bloqueia (assume cama Queen automaticamente!)
  const ok1p = await executeRegisteredAgentTool(
    "calcular_orcamento",
    { data_checkin: "2027-01-10", data_checkout: "2027-01-12", quantidade_hospedes: 1, incluir_cafe: true },
    ctx
  );
  assert.equal(ok1p.status, "SUCESSO_EXECUTADO");
  assert.equal(ok1p.dados.preferencia_cama, "casal");
});

test("3. Validade dinâmica da pré-reserva por escassez + antecedência", () => {
  const db = createTestDb();
  const nowFixed = "2026-12-19T10:00:00-03:00";

  // 1-2 flats livres -> 30 min
  const hScarcity = computeDynamicPreReservationHold(db, {
    checkinDate: "2027-01-20",
    availableFlatsCount: 2,
    nowOverride: nowFixed,
  });
  assert.equal(hScarcity.holdDurationMinutes, 30);

  // Único flat com micro-ondas (mesmo havendo 7 flats no total) -> 30 min
  const hUniqueReq = computeDynamicPreReservationHold(db, {
    checkinDate: "2027-01-20",
    availableFlatsCount: 7,
    matchingFlatsCount: 1,
    hasSpecificRequirement: true,
    nowOverride: nowFixed,
  });
  assert.equal(hUniqueReq.holdDurationMinutes, 30);
  assert.equal(hUniqueReq.tierReason, "unico_flat_requisito");

  // 3-4 flats hoje -> 60 min; futuro -> 120 min
  const hMedToday = computeDynamicPreReservationHold(db, {
    checkinDate: "2026-12-19",
    availableFlatsCount: 4,
    nowOverride: nowFixed,
  });
  assert.equal(hMedToday.holdDurationMinutes, 60);

  const hMedFuture = computeDynamicPreReservationHold(db, {
    checkinDate: "2026-12-25",
    availableFlatsCount: 4,
    nowOverride: nowFixed,
  });
  assert.equal(hMedFuture.holdDurationMinutes, 120);

  // 5+ flats: hoje -> 2h; 3 dias -> até 23:59; 10 dias -> 48h; 30 dias -> 72h
  const hHighToday = computeDynamicPreReservationHold(db, {
    checkinDate: "2026-12-19",
    availableFlatsCount: 6,
    nowOverride: nowFixed,
  });
  assert.equal(hHighToday.holdDurationMinutes, 120);

  const hShort = computeDynamicPreReservationHold(db, {
    checkinDate: "2026-12-22",
    availableFlatsCount: 6,
    nowOverride: nowFixed,
  });
  assert.equal(hShort.holdPreset, "until_2359");

  const hMid = computeDynamicPreReservationHold(db, {
    checkinDate: "2026-12-29",
    availableFlatsCount: 6,
    nowOverride: nowFixed,
  });
  assert.equal(hMid.holdDurationMinutes, 48 * 60);

  const hLong = computeDynamicPreReservationHold(db, {
    checkinDate: "2027-01-20",
    availableFlatsCount: 6,
    nowOverride: nowFixed,
  });
  assert.equal(hLong.holdDurationMinutes, 72 * 60);
});

test("4. Alocação por requisito (micro-ondas / cama inteira) + trava automática isFlatLocked + alternativas", async () => {
  const db = createTestDb();
  const ctx = makeSessionCtx(db, "5522999990000", true);

  // Pede micro-ondas -> deve alocar no Flat 712 e travar (isFlatLocked=true), sem revelar nº 712!
  const preResMicro = await executeRegisteredAgentTool(
    "gerar_link_reserva",
    {
      data_checkin: "2027-01-10",
      data_checkout: "2027-01-12",
      quantidade_hospedes: 1,
      incluir_cafe: false,
      precisa_microondas: true,
      nome_hospede: "Joao Microondas",
      confirmacao_hospede: true,
    },
    ctx
  );
  assert.equal(preResMicro.status, "SUCESSO_EXECUTADO");
  assert.equal(preResMicro.dados.flat_number, "712");
  assert.equal(preResMicro.dados.flat_travado, true);
  assert.equal(preResMicro.dados.validade_bloqueio_minutos, 30); // único flat com micro-ondas -> 30 min
  assert.match(preResMicro.instrucao_para_ia, /NÃO informe o número específico/i);

  const savedRes = db.reservations[0];
  assert.equal(savedRes.flatNumber, "712");
  assert.equal(savedRes.isFlatLocked, true);
  assert.equal(savedRes.flatLocked, true);
  assert.match(savedRes.flatLockReason, /micro-ondas/i);
  assert.equal(ctx.runtime.notifications.length, 1);

  // Novo cliente pede micro-ondas nas MESMAS datas -> 712 ocupado -> retorna REQUISITO_FLAT_INDISPONIVEL com alternativas!
  const microIndisp = await executeRegisteredAgentTool(
    "consultar_disponibilidade",
    {
      data_checkin: "2027-01-10",
      data_checkout: "2027-01-12",
      quantidade_hospedes: 1,
      incluir_cafe: false,
      precisa_microondas: true,
    },
    ctx
  );
  assert.equal(microIndisp.status, "BLOQUEADO_PELA_REGRA");
  assert.equal(microIndisp.codigo_regra_bloqueio, "REQUISITO_FLAT_INDISPONIVEL");
  assert.equal(microIndisp.dados.alternativas_disponiveis.length > 0, true);
});

test("5. Tarifa Fixa do CRM (PF sem limpeza, PF com limpeza + café, PJ tiers, Faturado) + fechamento NFS-e", async () => {
  const db = createTestDb();

  // 5A. Hóspede PF sem limpeza (diária R$ 180, limpeza R$ 0) -> 2 noites sem café = R$ 360 PIX / R$ 378 Cartão
  const ctxCarlos = makeSessionCtx(db, "5522991112222", true);
  const resCarlos = await executeRegisteredAgentTool(
    "gerar_link_reserva",
    {
      data_checkin: "2027-02-01",
      data_checkout: "2027-02-03",
      quantidade_hospedes: 1,
      incluir_cafe: false,
      nome_hospede: "Carlos Fixo Sem Limpeza",
      confirmacao_hospede: true,
    },
    ctxCarlos
  );
  assert.equal(resCarlos.status, "SUCESSO_EXECUTADO");
  assert.equal(resCarlos.dados.tarifa_fixa_crm, true);
  assert.equal(resCarlos.dados.valor_total, 360);
  assert.equal(resCarlos.dados.media_diaria_pix, 180);
  assert.equal(resCarlos.dados.taxa_limpeza, undefined);
  assert.equal(resCarlos.dados.valor_cartao, 378);
  const savedCarlos = db.reservations[0];
  assert.equal(savedCarlos.cleaningFee, 0);
  assert.equal(savedCarlos.charges.length, 0);
  assert.equal(savedCarlos.pricingSource, "crm_fixed_rate");
  assert.equal(resolveReservationFiscalValue(savedCarlos), 360);

  // 5B. Hóspede PF com limpeza R$ 40 + diária 2 pessoas R$ 210 + COM café (adicional padrão 2*35=70/noite -> R$ 280/noite)
  // 2 noites = 560 + 40 limpeza = R$ 600 PIX / R$ 630 Cartão
  const ctxMarina = makeSessionCtx(db, "5522993334444", true);
  const resMarina = await executeRegisteredAgentTool(
    "gerar_link_reserva",
    {
      data_checkin: "2027-02-05",
      data_checkout: "2027-02-07",
      quantidade_hospedes: 2,
      incluir_cafe: true,
      preferencia_cama: "casal",
      nome_hospede: "Marina Fixa Com Limpeza",
      confirmacao_hospede: true,
    },
    ctxMarina
  );
  assert.equal(resMarina.status, "SUCESSO_EXECUTADO");
  assert.equal(resMarina.dados.valor_total, 600);
  assert.equal(resMarina.dados.media_diaria_pix, 300);
  assert.equal(resMarina.dados.taxa_limpeza, undefined);
  assert.equal(resMarina.dados.valor_cartao, 630);
  const savedMarina = db.reservations[0];
  assert.equal(savedMarina.cleaningFee, 40);
  assert.equal(savedMarina.charges.some((c) => c.type === "cleaning" && c.amount === 40), true);
  assert.equal(resolveReservationFiscalValue(savedMarina), 600);

  // 5C. Solicitante de Empresa PJ com duration_tiers (Goal Prime: 2+ diárias = R$ 190/d + R$ 20 limpeza)
  const crmGoal = resolveCrmFixedTariffForContact(db, {
    phone: "5522997778888",
    checkin: "2027-02-10",
    checkout: "2027-02-13",
    guestCount: 1,
    includeBreakfast: false,
  });
  assert.equal(crmGoal.hasFixedRate, true);
  assert.equal(crmGoal.sourceKind, "company");
  assert.equal(crmGoal.totalSemCafePix, 190 * 3 + 20); // 590

  // 5D. Cliente CRM com faturado_boleto -> NÃO gera PIX, bloqueia com FATURAMENTO_REQUER_VALIDACAO_GESTOR
  const ctxFat = makeSessionCtx(db, "5522995556666", true);
  const resCountBefore = db.reservations.length;
  const resFat = await executeRegisteredAgentTool(
    "gerar_link_reserva",
    {
      data_checkin: "2027-02-15",
      data_checkout: "2027-02-17",
      quantidade_hospedes: 1,
      incluir_cafe: false,
      nome_hospede: "Roberto Faturado",
      confirmacao_hospede: true,
    },
    ctxFat
  );
  assert.equal(resFat.status, "BLOQUEADO_PELA_REGRA");
  assert.equal(resFat.codigo_regra_bloqueio, "FATURAMENTO_REQUER_VALIDACAO_GESTOR");
  assert.equal(resFat.dados.valor_total, 200 * 2 + 25); // 425
  assert.equal(db.reservations.length, resCountBefore);
});

test("6. Módulo isolado rodando com Sofia Geral OFF, Whitelist independente e filtro de assuntos operacionais", async () => {
  const db = createTestDb();
  const sentMessages = [];
  const fakeSend = async (_cfg, payload) => {
    const policy = evaluateZapiChannelPolicy(db.zapiConfig, {
      db,
      phone: payload.phone,
      channelId: payload.channelId,
      triggerEvent: payload.triggerEvent,
      bypassTestMode: payload.bypassTestMode,
    });
    if (!policy.allowed) return { success: false, blocked: true, reason: policy.reason };
    sentMessages.push(payload);
    return { success: true, messageId: `msg_${sentMessages.length}` };
  };
  const fakeAppend = (targetDb, msg) => {
    let conv = targetDb.whatsappConversations.find((c) => c.phone === msg.phone);
    if (!conv) {
      conv = { id: `c_${msg.phone}`, phone: msg.phone, messages: [] };
      targetDb.whatsappConversations.push(conv);
    }
    conv.messages.push(msg);
  };
  const mockAi = {
    callGeminiAi: async () => ({
      ok: true,
      text: "Olá! Para te passar o valor exato, me informe por favor as datas de entrada e saída, se é para 1 ou 2 pessoas, com ou sem café e se forem 2 pessoas cama Queen ou 2 de solteiro!",
      model: "gemini-3.8-flash",
    }),
  };

  // 6A. Canal Z-API reservation_assistant libera whitelist mesmo com ai_agent OFF
  const polAllowed = evaluateZapiChannelPolicy(db.zapiConfig, {
    db,
    phone: "5522991112222",
    channelId: "reservation_assistant",
    triggerEvent: "reservation_assistant_isolated",
  });
  assert.equal(polAllowed.allowed, true);

  // 6B. Número FORA da whitelist do Assistente de Reservas (em testMode) é ignorado
  const outRes = await processAiInboundMessage({
    db,
    cleanTarget: "5522988887777",
    incomingInfo: { fromMe: false, isGroup: false, text: "Quero fazer uma reserva para amanhã" },
    sendZapiMessage: fakeSend,
    appendMessageFn: fakeAppend,
    aiClientMock: mockAi,
  });
  assert.equal(outRes.skipped, true);
  assert.equal(sentMessages.length, 0);

  // 6C. Assunto operacional (senha do wifi) é ignorado mesmo estando na whitelist
  const opRes = await processAiInboundMessage({
    db,
    cleanTarget: "5522991112222",
    incomingInfo: { fromMe: false, isGroup: false, text: "Qual a senha do wi-fi do meu quarto?" },
    sendZapiMessage: fakeSend,
    appendMessageFn: fakeAppend,
    aiClientMock: mockAi,
  });
  assert.equal(opRes.skipped, true);
  assert.equal(sentMessages.length, 0);

  // 6D. Solicitação de reserva na whitelist COM Sofia geral OFF -> Assistente de Reservas responde!
  const bookRes = await processAiInboundMessage({
    db,
    cleanTarget: "5522991112222",
    incomingInfo: { fromMe: false, isGroup: false, text: "Olá, quanto tá a diária?" },
    sendZapiMessage: fakeSend,
    appendMessageFn: fakeAppend,
    aiClientMock: mockAi,
  });
  assert.equal(bookRes.handled, true);
  assert.equal(bookRes.mode, "reservation_assistant_isolated");
  assert.equal(sentMessages.length, 1);

  // 6E. Continuidade multi-turn: resposta curta ("2 pessoas com cafe") mantém a sessão ativa
  const conv = db.whatsappConversations.find((c) => c.phone === "5522991112222");
  assert.equal(conv.reservationAssistantSession?.active, true);
  const contRes = await processAiInboundMessage({
    db,
    cleanTarget: "5522991112222",
    incomingInfo: { fromMe: false, isGroup: false, text: "10 a 12, 2 pessoas com café, cama queen" },
    sendZapiMessage: fakeSend,
    appendMessageFn: fakeAppend,
    aiClientMock: mockAi,
  });
  assert.equal(contRes.handled, true);
  assert.equal(contRes.mode, "reservation_assistant_isolated");
  assert.equal(sentMessages.length, 2);

  // 6F. Persistência de atualização via updateReservationAssistantConfig
  const updatedCfg = updateReservationAssistantConfig(db, {
    enabled: false,
    holdPolicy: { scarcityMinutes: 20, longAdvanceHours: 96 },
  });
  assert.equal(updatedCfg.enabled, false);
  assert.equal(getReservationAssistantConfig(db).holdPolicy.scarcityMinutes, 20);
  assert.equal(getReservationAssistantConfig(db).holdPolicy.longAdvanceHours, 96);
});

test("7. Bloqueio rigoroso de Late Check-out / Early Check-in / Assuntos Operacionais (nunca tratar como nova reserva)", async () => {
  const db = createTestDb();
  updateReservationAssistantConfig(db, { enabled: true, testMode: false });

  const operationalPhrases = [
    "Oi, queria saber sobre a possibilidade de late check-out hoje",
    "Posso fazer late checkout até as 15h?",
    "Tem como sair mais tarde no check-out?",
    "Qual o horário do check-out?",
    "Consigo fazer early check-in amanhã?",
    "Posso entrar mais cedo antes das 14h?",
    "Quero estender minha estadia por mais um dia",
    "Preciso cancelar minha reserva",
  ];

  for (const text of operationalPhrases) {
    const gateLead = evaluateReservationAssistantGate({
      db,
      cleanTarget: "5522991112222",
      incomingInfo: { text },
      guestContext: { hasReservation: false, stayStatus: "sem_reserva" },
      isDev: false,
    });
    assert.equal(gateLead.eligible, false, `Deveria bloquear lead para: "${text}"`);
    assert.equal(gateLead.reason, "operational_non_booking_topic", `Motivo incorreto para: "${text}"`);

    // Mesmo se o desenvolvedor (22998505276) testar ou se houver sessão ativa anterior!
    const gateDev = evaluateReservationAssistantGate({
      db,
      conv: { reservationAssistantSession: { active: true, updatedAt: new Date().toISOString() } },
      cleanTarget: "5522998505276",
      incomingInfo: { text },
      guestContext: { hasReservation: true, stayStatus: "em_estadia" },
      isDev: true,
    });
    assert.equal(gateDev.eligible, false, `Deveria bloquear dev/sessão ativa para: "${text}"`);
    assert.equal(gateDev.reason, "operational_non_booking_topic");
  }

  // Já um pedido explícito de NOVA reserva por alguém hospedado continua funcionando
  const explicitNew = evaluateReservationAssistantGate({
    db,
    cleanTarget: "5522991112222",
    incomingInfo: { text: "Quero fazer uma nova reserva para semana que vem" },
    guestContext: { hasReservation: true, stayStatus: "em_estadia" },
    isDev: false,
  });
  assert.equal(explicitNew.eligible, true);
});

test("8. Prioridade do Assistente de Reservas sobre Sofia Geral (inclusive para teste do gestor 22998505276) + aposentadoria do agente antigo", async () => {
  const db = createTestDb();
  // Liga a Sofia Geral em Modo Teste (cenário exato que antes desviava 22998505276 para o agente antigo!)
  db.zapiConfig.aiAgent.enabled = true;
  db.zapiConfig.aiAgent.testMode = true;
  db.zapiConfig.channels.ai_agent.enabled = true;
  db.zapiConfig.channels.ai_agent.testMode = true;
  updateReservationAssistantConfig(db, { enabled: true, testMode: true, whitelist: ["22998505276"] });

  const sent = [];
  const fakeSend = async (_cfg, payload) => {
    sent.push(payload);
    return { success: true, messageId: `m_${sent.length}` };
  };
  const mockAi = {
    callGeminiAi: async () => ({
      ok: true,
      text: "Claro! Para consultar a disponibilidade, informe datas, 1 ou 2 pessoas, com ou sem café e, se forem 2 pessoas, cama Queen ou 2 camas de solteiro.",
      model: "gemini-3.8-flash",
    }),
  };

  // Gestor (22998505276) testa pedido de reserva -> DEVE cair no Assistente de Reservas Isolado (NÃO na Sofia Geral!)
  const devBookingRes = await processAiInboundMessage({
    db,
    cleanTarget: "5522998505276",
    incomingInfo: { fromMe: false, isGroup: false, text: "Quero reservar de 20 a 22 para 2 pessoas" },
    sendZapiMessage: fakeSend,
    aiClientMock: mockAi,
  });
  assert.equal(devBookingRes.handled, true);
  assert.equal(devBookingRes.mode, "reservation_assistant_isolated");
  assert.equal(sent.length, 1);
  assert.equal(sent[0].channelId, "reservation_assistant");

  // Mesmo em modo copilot na Sofia Geral, Assistente de Reservas continua com prioridade!
  db.zapiConfig.aiAgent.mode = "copilot";
  const copilotBookingRes = await processAiInboundMessage({
    db,
    cleanTarget: "5522998505276",
    incomingInfo: { fromMe: false, isGroup: false, text: "Quanto tá a diária para semana que vem?" },
    sendZapiMessage: fakeSend,
    aiClientMock: mockAi,
  });
  assert.equal(copilotBookingRes.handled, true);
  assert.equal(copilotBookingRes.mode, "reservation_assistant_isolated");

  // Agente antigo "Assistente Ativa de Pré-Reservas" está 100% aposentado
  const legacyEval = await evaluateAndNotifyActivePreReservation({ db, conv: {}, cleanTarget: "5522991112222" });
  assert.equal(legacyEval.retired, true);
  assert.equal(legacyEval.triggered, false);
  const legacyMgr = await handleManagerPreReservationReply({ db, cleanTarget: "5522998505276", messageText: "Sim" });
  assert.equal(legacyMgr.retired, true);
  assert.equal(legacyMgr.handled, false);
});

test("9. Proibição estrita de perguntar proativamente sobre 'cama Queen inteira' + Central de Micro-Módulos Isolados", async () => {
  const db = createTestDb();
  const prompt = buildReservationAssistantSystemPrompt(db, {});
  assert.match(prompt, /PROIBIÇÃO ESTRITA SOBRE "CAMA QUEEN INTEIRA"/i);
  assert.match(prompt, /JAMAIS pergunte de forma ativa\/proativa/i);

  // Pergunta genérica sobre cama sem citar "inteira/unidas" NÃO despeja a explicação de cama inteira vs unidas
  const ctx = makeSessionCtx(db, "5522999990000", true);
  const genericBed = await executeRegisteredAgentTool(
    "consultar_flats_caracteristicas",
    { caracteristica_extra: "cama" },
    ctx
  );
  assert.equal(genericBed.status, "SUCESSO_EXECUTADO");
  assert.equal(/unidas/i.test(genericBed.instrucao_para_ia) && /temos \d+ unidade\(s\) com cama Queen inteira/i.test(genericBed.instrucao_para_ia), false);

  // Pergunta EXPLÍCITA sobre cama inteira vs unidas responde com precisão do Raio-X
  const explicitWholeBed = await executeRegisteredAgentTool(
    "consultar_flats_caracteristicas",
    { cama_inteira: true, caracteristica_extra: "cama inteira ou duas unidas" },
    ctx
  );
  assert.equal(explicitWholeBed.status, "SUCESSO_EXECUTADO");
  assert.match(explicitWholeBed.instrucao_para_ia, /cama Queen inteira/i);

  // Micro-módulos isolados: persistência e sincronia bidirecional
  const initialMods = getIsolatedSofiaModulesConfig(db);
  assert.equal(initialMods.emailCorrection, true);
  assert.equal(initialMods.npsAutoResponse, true);
  assert.equal(initialMods.offlineNightTriage, true);

  const updatedMods = updateIsolatedSofiaModulesConfig(db, {
    otaAutoLink: false,
    offlineNightTriage: false,
    offlineNightTriageStart: "21:00",
    offlineNightTriageEnd: "07:30",
  });
  assert.equal(updatedMods.otaAutoLink, false);
  assert.equal(db.whatsappAiSettings.autoOtaLinkWhenAiDisabled, false);
  assert.equal(updatedMods.offlineNightTriage, false);
  assert.equal(db.zapiConfig.aiAgent.offlineAutoTriageEnabled, false);
  assert.equal(db.zapiConfig.aiAgent.offlineAutoTriageStart, "21:00");
  assert.equal(db.zapiConfig.aiAgent.offlineAutoTriageEnd, "07:30");
});

test("10. Valores da cotação e pré-reserva (1 diária e múltiplas): ocultar taxa de limpeza e exibir apenas Total + Média por Diária", async () => {
  const db = createTestDb();
  const ctx = makeSessionCtx(db, "5522999990000", true);

  // 1 diária SEM café: diária base R$ 250 + limpeza R$ 70 = R$ 320 PIX (média R$ 320/diária) | R$ 336 Cartão (média R$ 336/diária)
  const quote1d = await executeRegisteredAgentTool(
    "calcular_orcamento",
    {
      data_checkin: "2027-03-10",
      data_checkout: "2027-03-11",
      quantidade_hospedes: 1,
      incluir_cafe: false,
    },
    ctx
  );
  assert.equal(quote1d.status, "SUCESSO_EXECUTADO");
  assert.equal(quote1d.dados.opcao_sem_cafe.valor_pix, 320);
  assert.equal(quote1d.dados.opcao_sem_cafe.media_diaria_pix, 320);
  assert.equal(quote1d.dados.opcao_sem_cafe.valor_cartao, 336);
  assert.equal(quote1d.dados.opcao_sem_cafe.media_diaria_cartao, 336);
  assert.equal(quote1d.dados.opcao_sem_cafe.taxa_limpeza, undefined);
  assert.match(quote1d.instrucao_para_ia, /R\$ 320\.00.*média de R\$ 320\.00\/diária/i);
  assert.match(quote1d.instrucao_para_ia, /R\$ 336\.00.*média de R\$ 336\.00\/diária/i);
  assert.equal(/\+\s*R\$\s*70/i.test(quote1d.instrucao_para_ia), false);
  assert.equal(/Diária de R\$ 250/i.test(quote1d.instrucao_para_ia), false);

  // Etapa 1 (Simulação da pré-reserva de 1 diária)
  const sim1d = await executeRegisteredAgentTool(
    "gerar_link_reserva",
    {
      data_checkin: "2027-03-10",
      data_checkout: "2027-03-11",
      quantidade_hospedes: 1,
      incluir_cafe: false,
      nome_hospede: "Joao Pedro Silva",
      confirmacao_hospede: false,
    },
    ctx
  );
  assert.equal(sim1d.status, "SIMULACAO_AGUARDANDO_CONFIRMACAO");
  assert.equal(sim1d.dados.valor_total, 320);
  assert.equal(sim1d.dados.media_diaria_pix, 320);
  assert.equal(sim1d.dados.media_diaria_cartao, 336);
  assert.equal(sim1d.dados.taxa_limpeza, undefined);
  assert.match(sim1d.instrucao_para_ia, /média de \*R\$ 320\.00\/diária\*/i);

  // Etapa 2 (Efetivação da pré-reserva de 1 diária) -> mensagem oculta limpeza, mas BD preserva cleaningFee/charges/NFS-e!
  const exec1d = await executeRegisteredAgentTool(
    "gerar_link_reserva",
    {
      data_checkin: "2027-03-10",
      data_checkout: "2027-03-11",
      quantidade_hospedes: 1,
      incluir_cafe: false,
      nome_hospede: "Joao Pedro Silva",
      confirmacao_hospede: true,
    },
    ctx
  );
  assert.equal(exec1d.status, "SUCESSO_EXECUTADO");
  assert.equal(exec1d.dados.valor_total, 320);
  assert.equal(exec1d.dados.media_diaria_pix, 320);
  assert.equal(exec1d.dados.taxa_limpeza, undefined);
  assert.match(exec1d.instrucao_para_ia, /média de \*R\$ 320\.00\/diária\*/i);

  const saved1d = db.reservations[0];
  assert.equal(saved1d.totalAmount, 320);
  assert.equal(saved1d.cleaningFee, 70);
  assert.equal(saved1d.charges.some((c) => c.type === "cleaning" && c.amount === 70), true);
  assert.equal(resolveReservationFiscalValue(saved1d), 320);

  // Template oficial tpl_pre_reserva para 1 diária: mostra Total + média por diária (R$ 320,00) e ZERO menção à taxa de limpeza!
  const tplPre = DEFAULT_WHATSAPP_TEMPLATES.find((t) => t.id === "tpl_pre_reserva");
  const renderedPre = resolveWhatsAppTags(tplPre.message, saved1d, db, "https://corpflats.com.br", "requester", tplPre);
  assert.match(renderedPre, /PIX \(-5%\): \*R\$\s*320,00\* _\(média de R\$\s*320,00\/diária\)_/i);
  assert.match(renderedPre, /Cartão de Crédito: \*R\$\s*336,00\* _\(média de R\$\s*336,00\/diária\)_/i);
  assert.equal(/limpeza/i.test(renderedPre), false);
});

test("11. Zero-Ask de nome completo: reconhece automaticamente pelo telefone (CRM / histórico / dev) e dispensa pedir nome", async () => {
  const db = createTestDb();
  // Simula o cenário exato do gestor (22998505276): pushName de 1 palavra na conversa ("Miller"), mas cadastro completo no CRM/histórico!
  db.guests.push({
    id: 500,
    fullName: "Miller Soares de Souza",
    name: "Miller Soares de Souza",
    phone: "(22) 99850-5276",
  });
  db.whatsappConversations.push({
    id: "conv_dev",
    phone: "5522998505276",
    name: "Miller",
    messages: [],
  });

  assert.equal(isFullPersonName("Miller"), false);
  assert.equal(isFullPersonName("Miller Soares de Souza"), true);
  assert.equal(isFullPersonName("Lead Comercial"), false);

  const idDev = resolveKnownFullNameForPhone(db, "5522998505276", ["Miller"]);
  assert.equal(idDev.hasFullName, true);
  assert.equal(idDev.fullName, "Miller Soares de Souza");
  assert.equal(idDev.source, "crm_guest");

  // Mesmo se não estiver em db.guests, mas estiver numa reserva passada (inclusive para telefone dev!), resolve o nome completo!
  const dbPastOnly = createTestDb();
  dbPastOnly.reservations.push({
    id: 901,
    code: "CF-PAST-901",
    guestName: "Miller Soares de Souza",
    guestPhone: "22998505276",
    checkinDate: "2026-01-10",
    checkoutDate: "2026-01-12",
    status: "checked_out",
  });
  const idFromPast = resolveKnownFullNameForPhone(dbPastOnly, "5522998505276", ["Miller"]);
  assert.equal(idFromPast.hasFullName, true);
  assert.equal(idFromPast.fullName, "Miller Soares de Souza");
  assert.equal(idFromPast.source, "reservation_history");

  // injectSessionContext não permite que "Miller" (1 palavra) sobrescreva o nome completo do CRM
  const ctxDev = injectSessionContext({
    db,
    phone: "5522998505276",
    guestContext: { guestName: "Miller" },
    runtime: {
      db,
      isReservationAssistantMode: true,
      enforceReservationAssistantIntake: true,
      suppressExternalSend: true,
    },
  });
  assert.equal(ctxDev.hospede?.nome, "Miller Soares de Souza");
  assert.equal(ctxDev.hospede?.nome_completo_conhecido, true);

  // Prompt do Assistente de Reservas injeta bloco ZERO-ASK proibindo pedir nome completo
  const promptKnown = buildReservationAssistantSystemPrompt(db, {}, null, idDev);
  assert.match(promptKnown, /PROIBIDO pedir o nome completo/i);
  assert.match(promptKnown, /Miller Soares de Souza/);

  // calcular_orcamento avisa para NÃO pedir nome completo
  const quoteKnown = await executeRegisteredAgentTool(
    "calcular_orcamento",
    {
      data_checkin: "2027-04-05",
      data_checkout: "2027-04-06",
      quantidade_hospedes: 1,
      incluir_cafe: false,
    },
    ctxDev
  );
  assert.equal(quoteKnown.status, "SUCESSO_EXECUTADO");
  assert.equal(quoteKnown.dados.nome_completo_conhecido, "Miller Soares de Souza");
  assert.match(quoteKnown.instrucao_para_ia, /NÃO peça o nome completo/i);

  // gerar_link_reserva Etapa 1 (mesmo sem passar nome_hospede ou passando apenas "Miller") preenche o nome completo automaticamente!
  const simKnown = await executeRegisteredAgentTool(
    "gerar_link_reserva",
    {
      data_checkin: "2027-04-05",
      data_checkout: "2027-04-06",
      quantidade_hospedes: 1,
      incluir_cafe: false,
      nome_hospede: "Miller",
      confirmacao_hospede: false,
    },
    ctxDev
  );
  assert.equal(simKnown.status, "SIMULACAO_AGUARDANDO_CONFIRMACAO");
  assert.equal(simKnown.dados.nome_hospede, "Miller Soares de Souza");
  assert.equal(simKnown.dados.nome_conhecido_pelo_telefone, true);
  assert.match(simKnown.instrucao_para_ia, /NÃO peça o nome completo/i);

  // Etapa 2 (sem passar nome_hospede) efetiva direto no nome completo conhecido!
  const execKnown = await executeRegisteredAgentTool(
    "gerar_link_reserva",
    {
      data_checkin: "2027-04-05",
      data_checkout: "2027-04-06",
      quantidade_hospedes: 1,
      incluir_cafe: false,
      confirmacao_hospede: true,
    },
    ctxDev
  );
  assert.equal(execKnown.status, "SUCESSO_EXECUTADO");
  assert.equal(execKnown.dados.nome_hospede, "Miller Soares de Souza");
  assert.equal(db.reservations[0].guestName, "Miller Soares de Souza");

  // Telefone desconhecido com pushName de apenas 1 palavra ("Lucas") -> DEVE pedir nome completo!
  const ctxUnknown = injectSessionContext({
    db,
    phone: "5522988881111",
    guestContext: { guestName: "Lucas" },
    runtime: {
      db,
      isReservationAssistantMode: true,
      enforceReservationAssistantIntake: true,
      suppressExternalSend: true,
    },
  });
  const simUnknown = await executeRegisteredAgentTool(
    "gerar_link_reserva",
    {
      data_checkin: "2027-04-08",
      data_checkout: "2027-04-09",
      quantidade_hospedes: 1,
      incluir_cafe: false,
      confirmacao_hospede: false,
    },
    ctxUnknown
  );
  assert.equal(simUnknown.status, "SIMULACAO_AGUARDANDO_CONFIRMACAO");
  assert.equal(simUnknown.dados.nome_hospede, null);
  assert.equal(simUnknown.dados.nome_conhecido_pelo_telefone, false);
  assert.match(simUnknown.instrucao_para_ia, /nome completo/i);
});
