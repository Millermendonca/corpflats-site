import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import path from "node:path";

import {
  stripRedundantGreetingForOngoingConversation,
  enforceVehicleAndReservationTruthfulnessGuard,
  handleReallocateReservationFlat,
  processAiInboundMessage,
  isPhoneAiTurnInFlight
} from "../artifacts/api-server/whatsapp-ai-service.mjs";
import { executeRegisteredAgentTool as executeAgentTool, buildDynamicSessionStateBlock } from "../artifacts/api-server/agent-architecture.mjs";
import {
  cleanWhatsAppPhone,
  evaluateStayContactEligibility
} from "../artifacts/api-server/zapi-service.mjs";
import {
  processIncomingOTA,
  processIncomingOtaChatMessage
} from "../artifacts/api-server/wbp/inbox.mjs";

test("1. stripRedundantGreetingForOngoingConversation nunca deixa fragmento 'Por aí?' e preserva despedida", () => {
  const ongoingHistory = [
    { fromMe: false, text: "Gostaria do flat 907" },
    { fromMe: true, text: "Já deixei tudo anotado por aqui. Boa noite! 🏨💙" }
  ];

  // Reproduz exatamente o bug da Cris às 19:31
  const outPorAi = stripRedundantGreetingForOngoingConversation(
    "Boa noite, Cris! Tudo bem por aí?\n\nComo posso te ajudar hoje com a sua chegada no dia 24? 🏨✨",
    ongoingHistory,
    "Tenho uma dúvida sobre o check-in"
  );
  assert.equal(outPorAi, "Como posso te ajudar hoje com a sua chegada no dia 24? 🏨✨");
  assert.ok(!/por a[ií]\?/i.test(outPorAi));

  // Remove "Tudo bem com você?" inteiro sem deixar "Com você?"
  const outComVoce = stripRedundantGreetingForOngoingConversation(
    "Olá, Cris! Tudo bem com você? Já anotei tudo aqui!",
    ongoingHistory,
    "Obrigada pela ajuda"
  );
  assert.equal(outComVoce, "Já anotei tudo aqui!");

  // Não mutila frase que começa com "Tudo bem" seguida de verbo ("Tudo bem deixar...")
  const outVerb = stripRedundantGreetingForOngoingConversation(
    "Olá, Cris! Tudo bem deixar o check-out às 13h?",
    ongoingHistory,
    "Quero sair às 13h"
  );
  assert.equal(outVerb, "Tudo bem deixar o check-out às 13h?");

  // Preserva despedida recíproca curta quando o hóspede responde "Boa noite" após encerramento da Sofia
  const outFarewell = stripRedundantGreetingForOngoingConversation(
    "Boa noite, Cris! Até dia 24! 🏨✨",
    ongoingHistory,
    "Boa noite"
  );
  assert.equal(outFarewell, "Boa noite, Cris! Até dia 24! 🏨✨");
});

test("2. enforceVehicleAndReservationTruthfulnessGuard elimina falso positivo de placa sem quebrar guarda contra alucinação real", () => {
  const guestCtx = {
    guestName: "Cris",
    contextoSessao: {
      estado_atual: "PRE_CHECKIN",
      possui_reserva_ativa_ou_futura: true,
      reserva_atual: { id: "RES-1304-1143", estadia_encerrada: false }
    }
  };

  // Falso positivo da Cris às 19:30: hóspede respondeu 1/2/3 sem mencionar veículo e Sofia citou estacionamento/carro
  const resFalsePositive1 = enforceVehicleAndReservationTruthfulnessGuard({
    replyText: "Já anotei suas preferências (2 hóspedes, sem café, cama Queen inteira) e, caso venha de carro, temos estacionamento rotativo gratuito.",
    guestContext: guestCtx,
    functionCall: null,
    functionResult: null,
    messageText: "1. 2 hóspedes\n2. sem café da manhã\n3. cama queen inteira"
  });
  assert.equal(resFalsePositive1.corrected, false);

  const resFalsePositive2 = enforceVehicleAndReservationTruthfulnessGuard({
    replyText: "Já anotei tudo para sua chegada no Flat 907 e temos garagem coberta gratuita no prédio.",
    guestContext: guestCtx,
    functionCall: null,
    functionResult: null,
    messageText: "1. 2 hóspedes\n2. sem café da manhã\n3. cama queen inteira"
  });
  assert.equal(resFalsePositive2.corrected, false);

  // Alucinação REAL quando o hóspede enviou placa e o LLM mentiu que cadastrou sem chamar tool -> DEVE bloquear
  const resRealHallucination = enforceVehicleAndReservationTruthfulnessGuard({
    replyText: "Prontinho! Já cadastrei a placa ABC1D23 na sua reserva e liberei a garagem!",
    guestContext: guestCtx,
    functionCall: null,
    functionResult: null,
    messageText: "Meu carro é placa ABC1D23 prata"
  });
  assert.equal(resRealHallucination.corrected, true);
  assert.equal(resRealHallucination.reason, "hallucinated_vehicle_registration_without_tool");

  // Alucinação explícita com placa mesmo sem o hóspede citar veículo -> DEVE bloquear
  const resHardClaim = enforceVehicleAndReservationTruthfulnessGuard({
    replyText: "Já cadastrei sua placa XYZ9A88 no sistema!",
    guestContext: guestCtx,
    functionCall: null,
    functionResult: null,
    messageText: "Ok"
  });
  assert.equal(resHardClaim.corrected, true);
});

test("3. consultar_disponibilidade e handleReallocateReservationFlat protegem hóspede PRE_CHECKIN contra fluxo de nova reserva e repetição de pré-check-in", async () => {
  const db = {
    flats: [
      { id: 18, number: "907", isActive: true, status: "clean", bedType: "queen" },
      { id: 24, number: "1304", isActive: true, status: "clean", bedType: "queen" }
    ],
    reservations: [
      {
        id: 1052,
        code: "RES-907-1052",
        flatId: 18,
        flatNumber: "907",
        guestName: "Cris",
        guestPhone: "(22) 99761-5427",
        checkinDate: "2026-11-29",
        checkoutDate: "2026-11-30",
        status: "checkout_realizado"
      },
      {
        id: 1143,
        code: "RES-1304-1143",
        flatId: 24,
        flatNumber: "1304",
        guestName: "Cris",
        guestPhone: "(22) 99761-5427",
        checkinDate: "2026-12-24",
        checkoutDate: "2026-12-25",
        status: "confirmada",
        preCheckinCompleted: true,
        preCheckinCompletedAt: "2026-12-09T19:14:49.255Z"
      }
    ],
    cleaningRequests: [],
    whatsappQueue: []
  };

  const ctx = {
    data_hora_atual: "2026-12-19T22:28:00.000Z",
    telefone_remetente: "5522997615427",
    estado_atual: "PRE_CHECKIN",
    possui_reserva_ativa_ou_futura: true,
    hospede: { id: "3949", nome: "Cris" },
    reserva_ativa: {
      id: "RES-1304-1143",
      imovel_id: "1304",
      nome_imovel: "Flat 1304",
      data_checkin: "2026-12-24",
      data_checkout: "2026-12-25",
      status_pre_checkin_fnrh: "CONCLUIDO"
    },
    reserva_atual: {
      id: "RES-1304-1143",
      imovel_id: "1304",
      nome_imovel: "Flat 1304",
      data_checkin: "2026-12-24",
      data_checkout: "2026-12-25",
      status_pre_checkin_fnrh: "CONCLUIDO"
    },
    runtime: { db }
  };

  // A) consultar_disponibilidade para as mesmas datas da reserva existente orienta reallocateReservationFlat
  const availRes = await executeAgentTool(
    "consultar_disponibilidade",
    { data_checkin: "2026-12-24", data_checkout: "2026-12-25", flat_especifico: "907" },
    ctx
  );
  assert.equal(availRes.status, "SUCESSO_EXECUTADO");
  assert.equal(availRes.dados?.acao_recomendada, "reallocateReservationFlat");
  assert.match(availRes.instrucao_para_ia, /reallocateReservationFlat/i);
  assert.match(availRes.instrucao_para_ia, /NÃO abra fluxo de nova reserva/i);

  // B) buildDynamicSessionStateBlock inclui regra explícita de PRE_CHECKIN e pré-check-in já concluído
  const stateBlock = buildDynamicSessionStateBlock(ctx);
  assert.match(stateBlock, /reallocateReservationFlat/);
  assert.match(stateBlock, /JÁ ESTÁ CONCLUÍDO/);

  // C) handleReallocateReservationFlat sem reservationId escolhe a futura (1143), não a histórica (1052)
  const realloc = handleReallocateReservationFlat(db, {
    requesterPhone: "5522997615427",
    targetFlatNumber: "907",
    reason: "Hóspede solicitou Flat 907"
  });
  assert.equal(realloc.success, true);
  assert.equal(realloc.code, "RES-1304-1143");
  assert.equal(realloc.newFlat, "907");
  assert.equal(realloc.preCheckinCompleted, true);
  assert.match(realloc.instrucao_para_ia, /JÁ ESTÁ CONCLUÍDO/);
  assert.equal(db.reservations[1].flatNumber, "907");
});

test("4. processAiInboundMessage serializa turnos concorrentes para o mesmo telefone sem sobreposição", async () => {
  const order = [];
  let inFlightNow = 0;
  let maxConcurrent = 0;

  const db = {
    zapiConfig: {
      enabled: true,
      aiAgent: { enabled: true, mode: "autonomous", responseDelaySeconds: 0 },
      channels: { ai_agent: { enabled: true, testMode: false, blacklist: [] } }
    },
    whatsappConversations: [
      { id: "conv_1", phone: "5522997615427", name: "Cris", messages: [] }
    ],
    reservations: [],
    flats: []
  };

  const makeMockClient = (label, delayMs) => ({
    callGeminiAi: async () => {
      inFlightNow += 1;
      maxConcurrent = Math.max(maxConcurrent, inFlightNow);
      order.push(`start_${label}`);
      assert.equal(isPhoneAiTurnInFlight("5522997615427"), true);
      await new Promise((r) => setTimeout(r, delayMs));
      order.push(`end_${label}`);
      inFlightNow -= 1;
      return { ok: true, text: `Resposta ${label}`, model: "mock" };
    }
  });

  const p1 = processAiInboundMessage({
    db,
    cleanTarget: "5522997615427",
    incomingInfo: { text: "Mensagem 1", fromMe: false, isGroup: false, phone: "5522997615427" },
    sendZapiMessage: async () => ({ success: true }),
    appendMessageFn: () => {},
    aiClientMock: makeMockClient("1", 60)
  });

  const p2 = processAiInboundMessage({
    db,
    cleanTarget: "5522997615427",
    incomingInfo: { text: "Mensagem 2", fromMe: false, isGroup: false, phone: "5522997615427" },
    sendZapiMessage: async () => ({ success: true }),
    appendMessageFn: () => {},
    aiClientMock: makeMockClient("2", 20)
  });

  await Promise.all([p1, p2]);
  assert.equal(maxConcurrent, 1);
  assert.deepEqual(order, ["start_1", "end_1", "start_2", "end_2"]);
  assert.equal(isPhoneAiTurnInFlight("5522997615427"), false);
});

test("5. cleanWhatsAppPhone normaliza zero de DDD após +55 (550DD) preservando internacionais", () => {
  assert.equal(cleanWhatsAppPhone("+55 022 99761-5427"), "5522997615427");
  assert.equal(cleanWhatsAppPhone("55022997615427"), "5522997615427");
  assert.equal(cleanWhatsAppPhone("+55 022 2722-1234"), "552227221234");
  assert.equal(cleanWhatsAppPhone("022997615427"), "5522997615427");
  assert.equal(cleanWhatsAppPhone("+1 832 361 9294"), "18323619294");
});

test("6. Importação OTA de hóspede CRM com faturamento em empresa (mesmo telefone) não é bloqueada pelo Stay Guard", async () => {
  const db = {
    settings: { wbp_integration_mode: "auto" },
    flats: [{ id: 18, number: "907", isActive: true, status: "clean", bedType: "queen" }],
    guests: [
      {
        id: 50,
        guestCode: "HOSP-00050",
        name: "Cris Azevedo",
        fullName: "Cris Azevedo",
        phone: "(22) 99761-5427",
        email: "cris@empresa.com.br",
        companyId: 7,
        preferredInvoiceRecipient: "company"
      }
    ],
    companies: [
      {
        id: 7,
        corporateName: "Cris Consultoria LTDA",
        cnpj: "12345678000199",
        phone: "(22) 99761-5427",
        email: "cris@empresa.com.br"
      }
    ],
    reservations: [],
    wbpInbox: []
  };

  const triggered = [];
  const res = await processIncomingOTA(
    {
      provider: "channex",
      channel: "airbnb",
      bookingId: "bk_crm_company_1",
      otaReservationCode: "HMCRMCOMP1",
      guestName: "Cris Azevedo",
      phone: "+55 022 99761-5427",
      email: "cris@empresa.com.br",
      checkinDate: "2027-01-10",
      checkoutDate: "2027-01-12",
      adults: 1,
      totalPrice: 380,
      paymentCollect: "Channel"
    },
    {
      db,
      forceAcceptUnmapped: true,
      skipOtaChatWelcome: true,
      triggerImmediateWhatsApp: async (_db, _save, evt, created) => {
        triggered.push({ evt, code: created.code });
      }
    }
  );

  assert.equal(res.success, true);
  const created = db.reservations[0];
  assert.equal(created.companyId, 7);
  assert.equal(created.requesterType, "guest");
  assert.equal(created.requesterIsGuest1, true);
  assert.equal(triggered.length, 1);

  const eligibility = evaluateStayContactEligibility(db, created, {
    targetType: "guest",
    phone: created.guestPhone,
    email: created.guestEmail
  });
  assert.equal(eligibility.phoneAllowedForStay, true);
  assert.equal(eligibility.phoneBlockedReason, null);
});

test("7. Revisão OTA tardia (already_imported e modification) hidrata guestPhone ausente e dispara régua reservation_created", async () => {
  const db = {
    settings: { wbp_integration_mode: "auto" },
    flats: [{ id: 18, number: "907", isActive: true, status: "clean", bedType: "queen" }],
    guests: [],
    reservations: [],
    wbpInbox: [],
    whatsappHistory: []
  };

  const triggered = [];
  const triggerStub = async (_db, _save, evt, resObj) => {
    triggered.push({ evt, code: resObj.code, phone: resObj.guestPhone });
    db.whatsappHistory.push({
      reservationId: resObj.id,
      reservationCode: resObj.code,
      triggerEvent: evt,
      status: "sent"
    });
  };

  // 1) Importação inicial SEM telefone
  const r1 = await processIncomingOTA(
    {
      channel: "airbnb",
      orderId: "bk_late_phone_1",
      otaReservationCode: "HMLATE001",
      guestName: "Maria Teste",
      phone: "",
      checkinDate: "2027-02-10",
      checkoutDate: "2027-02-12",
      adults: 2,
      totalPrice: 400,
      paymentCollect: "Channel"
    },
    { db, forceAcceptUnmapped: true, skipOtaChatWelcome: true, triggerImmediateWhatsApp: triggerStub }
  );
  assert.equal(r1.success, true);
  assert.equal(triggered.length, 0);

  // 2) Redelivery (already_imported) agora COM telefone -> hidrata e dispara
  const r2 = await processIncomingOTA(
    {
      channel: "airbnb",
      orderId: "bk_late_phone_1",
      otaReservationCode: "HMLATE001",
      guestName: "Maria Teste",
      phone: "+55 22 99888-1122",
      checkinDate: "2027-02-10",
      checkoutDate: "2027-02-12",
      adults: 2,
      totalPrice: 400,
      paymentCollect: "Channel"
    },
    { db, forceAcceptUnmapped: true, skipOtaChatWelcome: true, triggerImmediateWhatsApp: triggerStub }
  );
  assert.equal(r2.action, "already_imported");
  assert.equal(r2.phoneBackfilled, true);
  assert.equal(r2.whatsappTriggered, true);
  assert.equal(db.reservations[0].guestPhone, "+55 22 99888-1122");
  assert.equal(triggered.length, 1);

  // 3) Modificação de outra reserva sem telefone agora COM telefone -> hidrata e dispara
  const r3Init = await processIncomingOTA(
    {
      channel: "airbnb",
      orderId: "bk_late_phone_2",
      otaReservationCode: "HMLATE002",
      guestName: "João Mod",
      phone: "",
      checkinDate: "2027-03-10",
      checkoutDate: "2027-03-12",
      adults: 1,
      totalPrice: 300,
      paymentCollect: "Channel"
    },
    { db, forceAcceptUnmapped: true, skipOtaChatWelcome: true, triggerImmediateWhatsApp: triggerStub }
  );
  assert.equal(r3Init.success, true);

  const r3Mod = await processIncomingOTA(
    {
      channel: "airbnb",
      status: "modified",
      orderId: "bk_late_phone_2",
      otaReservationCode: "HMLATE002",
      guestName: "João Mod",
      phone: "+55 22 99777-3344",
      checkinDate: "2027-03-10",
      checkoutDate: "2027-03-13",
      adults: 1,
      totalPrice: 450,
      paymentCollect: "Channel"
    },
    { db, forceAcceptUnmapped: true, skipOtaChatWelcome: true, triggerImmediateWhatsApp: triggerStub }
  );
  assert.equal(r3Mod.action, "modified_same_flat");
  assert.equal(r3Mod.phoneBackfilled, true);
  assert.equal(r3Mod.whatsappTriggered, true);
  assert.equal(triggered.length, 2);
});

test("8. processIncomingOtaChatMessage não sobrescreve guestPhone com número sem WhatsApp e permite captura posterior", async () => {
  const db = {
    settings: { baseUrl: "https://corpflats.com.br" },
    reservations: [
      {
        id: 2001,
        code: "RES-907-2001",
        channel: "airbnb",
        channexBookingId: "bk_chat_nowa_1",
        guestName: "Carlos Chat",
        guestPhone: "",
        status: "confirmada",
        auditLogs: []
      }
    ]
  };
  const sentReplies = [];
  const mockChannex = {
    sendBookingMessage: async (_id, body) => {
      sentReplies.push(body);
    }
  };

  // 1) Hóspede envia número sem conta WhatsApp
  const resNoWa = await processIncomingOtaChatMessage(
    {
      booking_id: "bk_chat_nowa_1",
      sender: "guest",
      message: "Meu numero é (22) 2722-1234"
    },
    {
      db,
      channexClient: mockChannex,
      updateGuestPhoneAndResendInstructions: async () => ({
        ok: false,
        code: "TELEFONE_SEM_WHATSAPP"
      })
    }
  );
  assert.equal(resNoWa.handled, true);
  assert.equal(db.reservations[0].guestPhone, "");
  assert.equal(db.reservations[0].guestPhoneHasNoWhatsApp, true);
  assert.ok(db.reservations[0].contactPhoneFallback);
  assert.equal(db.reservations[0].otaChatPhoneConfirmedPhone, undefined);
  assert.match(sentReplies[0], /não identificamos uma conta ativa de WhatsApp/i);

  // 2) Hóspede envia outro número COM WhatsApp -> captura e dispara normalmente
  let updatedPhone = null;
  const resWithWa = await processIncomingOtaChatMessage(
    {
      booking_id: "bk_chat_nowa_1",
      sender: "guest",
      message: "Desculpe, meu WhatsApp é (22) 99761-5427"
    },
    {
      db,
      channexClient: mockChannex,
      updateGuestPhoneAndResendInstructions: async ({ reservation, newPhone }) => {
        reservation.guestPhone = newPhone;
        updatedPhone = newPhone;
        return { ok: true, whatsappDispatched: true };
      }
    }
  );
  assert.equal(resWithWa.handled, true);
  assert.equal(updatedPhone, "5522997615427");
  assert.equal(db.reservations[0].guestPhoneHasNoWhatsApp, false);
  assert.equal(db.reservations[0].otaChatPhoneConfirmedPhone, "5522997615427");
  assert.match(sentReplies[1], /enviamos o link do Pré-Check-in Digital pelo WhatsApp/i);
});

test("9. Resolução de quarentena single-flat em demo-server aciona scheduleUpcomingReservationTriggers, triggerImmediateWhatsApp e sendOtaWelcomeMessageViaChannex", () => {
  const src = fs.readFileSync(
    path.resolve("artifacts/api-server/demo-server.mjs"),
    "utf8"
  );
  const startIdx = src.indexOf('saveDatabase("wbp_quarantine_resolved")');
  assert.ok(startIdx > 0);
  const snippet = src.slice(startIdx, startIdx + 1800);
  assert.match(snippet, /scheduleUpcomingReservationTriggers\(db,\s*saveDatabase\)/);
  assert.match(snippet, /triggerImmediateWhatsApp\(db,\s*saveDatabase,\s*"reservation_created",\s*newRes\)/);
  assert.match(snippet, /sendOtaWelcomeMessageViaChannex\(/);
});
