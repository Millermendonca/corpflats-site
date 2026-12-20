import test from "node:test";
import assert from "node:assert/strict";

import {
  evaluateReservationAssistantGate,
  updateReservationAssistantConfig,
} from "../artifacts/api-server/reservation-assistant-service.mjs";

import {
  processAiInboundMessage,
  generateIsolatedReservationAssistantResponse,
  tryProcessIsolatedReservationAssistant,
  enforceVehicleAndReservationTruthfulnessGuard,
  extractExplicitVehiclePlateFromText,
} from "../artifacts/api-server/whatsapp-ai-service.mjs";

import {
  DEFAULT_WHATSAPP_TEMPLATES,
  resolveWhatsAppTags,
} from "../artifacts/api-server/zapi-service.mjs";

import {
  normalizeChannexBookingRevision,
  processIncomingOTA,
  resolveChannexOccupancyAndPets,
} from "../artifacts/api-server/wbp/inbox.mjs";

import {
  updateGuestPhoneAndResendInstructions,
} from "../artifacts/api-server/package-reservations-service.mjs";

function makeBaseDb() {
  return {
    settings: {
      baseUrl: "https://corpflats.com.br",
      interConfig: { pixKey: "47964813000165" },
      wbp_integration_mode: "auto",
    },
    siteConfig: {
      branding: { brandName: "CorpFlats" },
      pricing: { cardMarkupPercent: 5, breakfastSurchargePerGuest: 35 },
      petPolicy: { enabled: true, feeAmount: 40, feeType: "per_stay", maxPets: 2 },
    },
    tariffSettings: {
      mode: "manual",
      baseDailyRate: 250,
      cleaningFeeNet: 50,
      petFeeNet: 40,
      petFee: 40,
      cardMarkupPercent: 5,
    },
    zapiConfig: {
      enabled: true,
      testModeOnly: false,
      channels: {
        ai_agent: { enabled: false, testMode: false, whitelist: [], blacklist: [] },
        guest_schedule: { enabled: true, testMode: false, whitelist: [], blacklist: [] },
      },
      aiAgent: { enabled: false, testMode: false, agentName: "Sofia" },
      reservationAssistant: {
        enabled: true,
        testMode: false,
        whitelist: [],
        blacklist: [],
        operate24h: true,
      },
    },
    flats: [
      { id: 16, number: "116", colName: "116 casal", bedType: "casal", isActive: true, status: "available" },
      { id: 17, number: "211", colName: "211 casal", bedType: "casal", isActive: true, status: "available" },
    ],
    guests: [],
    reservations: [],
    preReservations: [],
    whatsappConversations: [],
    whatsappHistory: [],
    wbpSettings: {
      mode: "live",
      integrationMode: "live",
      enabled: true,
    },
    wbpState: {
      settings: {
        enabled: true,
        integrationEnabled: true,
        mode: "live",
        provider: "channex",
        channex: { enabled: true },
      },
      inbox: [],
      quarantine: [],
    },
  };
}

test("1. Assistente de Reservas NUNCA sequestra mensagens de reserva existente (Airbnb, Flat 116, placa, 2 pessoas, pet, acks) mesmo com sessão ativa", () => {
  const db = makeBaseDb();
  updateReservationAssistantConfig(db, { enabled: true, testMode: false });

  const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  const afterTomorrow = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10);

  db.reservations.push({
    id: 1161,
    code: "RES-116-9001",
    otaReservationCode: "HMWXYZ1234",
    flatId: 16,
    flatNumber: "116",
    guestName: "Rebecca Oliveira",
    guestPhone: "5527981829299",
    checkinDate: tomorrow,
    checkoutDate: afterTomorrow,
    channel: "airbnb",
    status: "confirmada",
    guestCount: 2,
  });

  const nonBookingMsgs = [
    "Oi, fiz uma reserva pelo Airbnb para amanhã no flat 116",
    "A placa do meu carro é MAR-1234, HB20 branco",
    "Na minha reserva tá constando 1 pessoa, mas no Airbnb são 2 pessoas",
    "Pode corrigir minha reserva para 2 hóspedes?",
    "Qual o valor da taxa pet para levar meu cachorro?",
    "Vou chegar às 16h na portaria",
    "Obrigada!",
    "Ok, perfeito",
  ];

  // Mesmo se havia sessão ativa antiga do Assistente de Reservas E mesmo antes do telefone estar na reserva!
  for (const text of nonBookingMsgs) {
    const gateNoRes = evaluateReservationAssistantGate({
      db,
      conv: { reservationAssistantSession: { active: true, updatedAt: new Date().toISOString() } },
      cleanTarget: "5527981829299",
      incomingInfo: { text },
      guestContext: { hasReservation: false, stayStatus: "sem_reserva" },
      isDev: false,
    });
    assert.equal(gateNoRes.eligible, false, `Assistente de Reservas NÃO deveria sequestrar (lead/unlinked): "${text}"`);

    const gateWithRes = evaluateReservationAssistantGate({
      db,
      conv: {
        reservationCode: "RES-116-9001",
        reservationAssistantSession: { active: true, updatedAt: new Date().toISOString() },
      },
      cleanTarget: "5527981829299",
      incomingInfo: { text },
      guestContext: { hasReservation: true, stayStatus: "reserva_futura" },
      isDev: false,
    });
    assert.equal(gateWithRes.eligible, false, `Assistente de Reservas NÃO deveria sequestrar (hóspede ativo): "${text}"`);
  }

  // Pedido real de NOVA reserva continua funcionando normalmente
  const validNewBooking = evaluateReservationAssistantGate({
    db,
    cleanTarget: "5522999990001",
    incomingInfo: { text: "Olá! Quero fazer uma reserva para amanhã, 2 pessoas com café" },
    guestContext: { hasReservation: false, stayStatus: "sem_reserva" },
    isDev: false,
  });
  assert.equal(validNewBooking.eligible, true);
  assert.equal(validNewBooking.reason, "explicit_reservation_intent");
});

test("2. Envio em 1 única mensagem coesa (sem 3 balões) + supressão anti-duplicidade em janela de 90s", async () => {
  const db = makeBaseDb();
  updateReservationAssistantConfig(db, { enabled: true, testMode: false });

  const conv = {
    id: "conv_lead_1",
    phone: "5522999991234",
    name: "Lead Teste",
    messages: [],
  };
  db.whatsappConversations.push(conv);

  const sent = [];
  const fakeSend = async (_cfg, payload) => {
    sent.push(payload);
    return { success: true, messageId: `msg_${sent.length}` };
  };
  const fakeAppend = (_db, msg) => {
    conv.messages.push(msg);
  };
  const multiParagraphReply =
    "Olá! Sou a Sofia da CorpFlats.\n\nPara consultar disponibilidade, informe as datas e se deseja café.\n\nFico no aguardo!";
  const mockAi = {
    callGeminiAi: async () => ({
      ok: true,
      text: multiParagraphReply,
      model: "gemini-3.8-flash",
    }),
  };

  const first = await tryProcessIsolatedReservationAssistant({
    db,
    conv,
    cleanTarget: "5522999991234",
    incomingInfo: { fromMe: false, isGroup: false, text: "Quero reservar um flat para 2 pessoas" },
    sendZapiMessage: fakeSend,
    appendMessageFn: fakeAppend,
    aiClientMock: mockAi,
  });
  assert.equal(first.handled, true);
  assert.equal(first.suppressedDuplicate, false);
  assert.equal(sent.length, 1, "Deve enviar em 1 única mensagem coesa em vez de dividir em 3 balões");

  // Segunda mensagem rápida (<90s) que produz resposta idêntica -> suprimida!
  const second = await tryProcessIsolatedReservationAssistant({
    db,
    conv,
    cleanTarget: "5522999991234",
    incomingInfo: { fromMe: false, isGroup: false, text: "Quanto fica a diária?" },
    sendZapiMessage: fakeSend,
    appendMessageFn: fakeAppend,
    aiClientMock: mockAi,
  });
  assert.equal(second.handled, true);
  assert.equal(second.suppressedDuplicate, true);
  assert.equal(sent.length, 1, "Resposta redundante em <90s deve ser suprimida");
});

test("3. Extração de placa, prioridade da captura de veículo, Guarda Anti-Alucinação de 2 hóspedes e consumo de pendingVehicle", async () => {
  // 3A. Placas reais com prefixo de 3 letras (MAR-1234, SER1234, QUI-9012) são aceitas; "mar 2026" e "por 1500" continuam rejeitados
  assert.equal(extractExplicitVehiclePlateFromText("Minha placa é MAR-1234"), "MAR1234");
  assert.equal(extractExplicitVehiclePlateFromText("Placa SER1234 carro prata"), "SER1234");
  assert.equal(extractExplicitVehiclePlateFromText("ABC1D23"), "ABC1D23");
  assert.equal(extractExplicitVehiclePlateFromText("Quero reservar em mar 2026"), "");
  assert.equal(extractExplicitVehiclePlateFromText("Ficou por 1500 reais"), "");

  // 3B. Guarda 4 bloqueia alucinação de "corrigi sua reserva para 2 hóspedes" sem tool real
  const guardGuestCount = enforceVehicleAndReservationTruthfulnessGuard({
    replyText: "Perfeito Rebecca! Já registrei sua placa e já corrigi sua reserva do Airbnb para 2 hóspedes!",
    guestContext: { guestName: "Rebecca Oliveira", contextoSessao: { possui_reserva_ativa_ou_futura: true } },
    functionCall: { name: "atualizar_dados_hospede", args: { placa_veiculo: "MAR1234" } },
    functionResult: {
      status: "SUCESSO_EXECUTADO",
      dados: { placa: "MAR1234", reserva_id: "RES-116-9001", flat_number: "116", campos_atualizados: ["veiculo"] },
    },
    messageText: "Minha placa é MAR-1234 e minha reserva tá 1 pessoa mas são 2",
  });
  assert.equal(guardGuestCount.corrected, true);
  assert.equal(guardGuestCount.reason, "hallucinated_guest_count_or_reservation_edit");
  assert.equal(guardGuestCount.notifyAdmin, true);
  assert.match(guardGuestCount.replyText, /n[aã]o consigo alterar esse campo automaticamente/i);
  assert.match(guardGuestCount.replyText, /MAR1234/i);

  // 3C. generateIsolatedReservationAssistantResponse também aplica a guarda anti-alucinação!
  const dbGuard = makeBaseDb();
  const isolatedRes = await generateIsolatedReservationAssistantResponse({
    db: dbGuard,
    phone: "5527981829299",
    messageText: "Placa MAR-1234, pode cadastrar?",
    isCopilot: true,
    aiClientMock: {
      callGeminiAi: async () => ({
        ok: true,
        text: "Pronto! Já cadastrei a placa MAR-1234 na garagem e corrigi sua reserva para 2 pessoas!",
        model: "gemini-3.8-flash",
      }),
    },
  });
  assert.equal(isolatedRes.truthGuardCorrected, true);
  assert.equal(isolatedRes.shouldHandover, true);
  assert.match(isolatedRes.replyText, /Ainda não consegui concluir o cadastro do veículo/i);

  // 3D. Fluxo completo da Rebecca com Sofia Geral OFF e Assistente de Reservas ON:
  // Captura de veículo roda ANTES do Assistente de Reservas, salva MAR1234 de verdade na reserva e NÃO mente sobre 2 hóspedes!
  const db = makeBaseDb();
  const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  const afterTomorrow = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10);
  db.reservations.push({
    id: 1162,
    code: "RES-116-9002",
    flatId: 16,
    flatNumber: "116",
    guestName: "Rebecca Oliveira",
    guestPhone: "5527981829299",
    checkinDate: tomorrow,
    checkoutDate: afterTomorrow,
    channel: "airbnb",
    status: "confirmada",
    guestCount: 1,
  });
  const sentMsgs = [];
  const resRebecca = await processAiInboundMessage({
    db,
    cleanTarget: "5527981829299",
    incomingInfo: {
      fromMe: false,
      isGroup: false,
      senderName: "Rebecca",
      text: "Oi! A placa do meu carro é MAR-1234, e na minha reserva do Airbnb tá constando 1 pessoa mas são 2 hóspedes",
    },
    sendZapiMessage: async (_cfg, payload) => {
      sentMsgs.push(payload);
      return { success: true, messageId: `m_${sentMsgs.length}` };
    },
    aiClientMock: {
      callGeminiAi: async () => ({
        ok: true,
        text: "Pronto, já cadastrei sua placa MAR-1234 e já corrigi sua reserva para 2 hóspedes!",
        model: "gemini-3.8-flash-lite",
      }),
    },
  });
  assert.equal(resRebecca.handled, true);
  assert.equal(db.reservations[0].vehicle?.plate, "MAR1234", "Placa DEVE ser persistida de verdade na reserva!");
  assert.equal(
    sentMsgs.some((m) => /j[aá]\s+corrigi\s+sua\s+reserva\s+para\s+2/i.test(m.message || "")),
    false,
    "Jamais deve enviar alegação falsa de que corrigiu para 2 hóspedes"
  );
  assert.equal(
    sentMsgs.some((m) => /equipe|n[aã]o consigo alterar/i.test(m.message || "")),
    true,
    "Deve informar honestamente que encaminhou a correção de quantidade de hóspedes para a equipe"
  );

  // 3E. Consumo tardio de pendingVehicle quando telefone é vinculado posteriormente via updateGuestPhoneAndResendInstructions
  const dbLate = makeBaseDb();
  dbLate.whatsappConversations.push({
    id: "conv_late",
    phone: "5527981829299",
    name: "Rebecca",
    pendingVehicle: { plate: "XYZ9K88", brand: "Hyundai", model: "HB20", color: "Branco" },
    messages: [],
  });
  const resNoPhone = {
    id: 1163,
    code: "RES-116-9003",
    flatId: 16,
    flatNumber: "116",
    guestName: "Rebecca Oliveira",
    guestPhone: "",
    checkinDate: tomorrow,
    checkoutDate: afterTomorrow,
    channel: "airbnb",
    status: "confirmada",
    guestCount: 2,
    totalAmount: 500,
    paidAmount: 500,
  };
  dbLate.reservations.push(resNoPhone);
  const consumeMock = (targetDb, rawPhone) => {
    const digits = String(rawPhone || "").replace(/\D/g, "").slice(-8);
    const c = targetDb.whatsappConversations.find((x) => String(x.phone || "").replace(/\D/g, "").slice(-8) === digits && x.pendingVehicle?.plate);
    if (!c) return null;
    const v = { ...c.pendingVehicle };
    delete c.pendingVehicle;
    return v;
  };
  const updRes = await updateGuestPhoneAndResendInstructions(
    dbLate,
    { reservation: resNoPhone, guestIndex: 1, newPhone: "5527981829299" },
    { suppressExternalSend: true, consumePendingVehicleForPhone: consumeMock }
  );
  assert.equal(updRes.ok, true);
  assert.equal(resNoPhone.vehicle?.plate, "XYZ9K88", "pendingVehicle deve ser vinculado automaticamente ao cadastrar telefone!");
  assert.equal(dbLate.whatsappConversations[0].pendingVehicle, undefined);
});

test("4. Parser Channex/Airbnb importa corretamente 2 pessoas (raw_message guest_details, infants, roomGuests e notes)", async () => {
  const db = makeBaseDb();
  const checkin = "2027-06-10";
  const checkout = "2027-06-12";

  // 4A. Airbnb envia occupancy.adults=1 mas raw_message.reservation.guest_details.number_of_adults=2
  const payloadRawDetails = {
    id: "rev_rebecca_1",
    attributes: {
      booking_id: "bkg_rebecca_1",
      unique_id: "HMREBECCA01",
      ota_name: "Airbnb",
      status: "new",
      arrival_date: checkin,
      departure_date: checkout,
      amount: "500.00",
      currency: "BRL",
      payment_collect: "ota",
      customer: { name: "Rebecca", surname: "Oliveira", mail: "rebecca@example.com", phone: "" },
      raw_message: JSON.stringify({
        reservation: {
          guest_details: {
            number_of_adults: 2,
            number_of_children: 0,
            number_of_infants: 0,
            number_of_pets: 0,
          },
        },
      }),
      rooms: [
        {
          room_type_id: "888b5a90-09cd-40e9-81fb-087127663233",
          rate_plan_id: "4269b8b7-d443-4522-a8ed-0c9f0153ae51",
          checkin_date: checkin,
          checkout_date: checkout,
          amount: "500.00",
          occupancy: { adults: 1, children: 0, infants: 0 },
          days: { "2027-06-10": "250.00", "2027-06-11": "250.00" },
        },
      ],
    },
  };
  const normA = normalizeChannexBookingRevision(payloadRawDetails, db);
  assert.equal(normA.adults, 2);
  assert.equal(normA.guestCount, 2);
  assert.equal(normA.channexRooms[0].guestCount, 2);

  const createdA = await processIncomingOTA(payloadRawDetails, { db, skipOtaChatWelcome: true });
  assert.equal(createdA.success, true, `processIncomingOTA falhou: ${JSON.stringify(createdA)}`);
  const savedA = db.reservations.find((r) => r.id === createdA.reservationId);
  assert.equal(savedA.guestCount, 2);
  assert.equal(savedA.adults, 2);

  // 4B. 1 adulto + 1 bebê (infants) -> 2 pessoas
  const occB = resolveChannexOccupancyAndPets({ occupancy: { adults: 1, children: 0, infants: 1 } }, {}, [], []);
  assert.equal(occB.guestCount, 2);
  assert.equal(occB.infants, 1);

  // 4C. roomGuests com 2 nomes distintos quando occupancy.adults=1 -> 2 pessoas
  const occC = resolveChannexOccupancyAndPets(
    { occupancy: { adults: 1, children: 0 } },
    {},
    [{ fullName: "Rebecca Oliveira" }, { fullName: "Lucas Oliveira" }],
    []
  );
  assert.equal(occC.guestCount, 2);

  // 4D. notes com "Number of guests: 2" quando occupancy.adults=1 -> 2 pessoas
  const occD = resolveChannexOccupancyAndPets(
    { occupancy: { adults: 1 } },
    { notes: "Number of guests: 2\nCheck-in previsto 15h" },
    [],
    []
  );
  assert.equal(occD.guestCount, 2);
});

test("5. Integração Automática Taxa Pet (Airbnb/Channex PET -> Taxa Pet pendente, PIX, cobrança automática WhatsApp e texto dedicado)", async () => {
  const db = makeBaseDb();
  const checkin = "2027-07-10";
  const checkout = "2027-07-12";

  const dispatchedEvents = [];
  const fakeTrigger = async (_db, _save, event, resv) => {
    dispatchedEvents.push({ event, code: resv.code, pending: Number(resv.totalAmount) - Number(resv.paidAmount), pix: resv.pixCopiaECola });
  };
  const fakeStaticPix = ({ amount, txid }) => `000201PIXSTATIC_${txid}_${amount.toFixed(2)}`;
  const prevTrigger = globalThis.triggerImmediateWhatsApp;
  const prevStaticPix = globalThis.generateStaticPixPayload;
  globalThis.triggerImmediateWhatsApp = fakeTrigger;
  globalThis.generateStaticPixPayload = fakeStaticPix;

  try {
    // 5A. Reserva Airbnb COM PET (1 cão) + telefone já informado -> adiciona R$ 40 pendente, gera PIX e dispara additional_daily_pending!
    const payloadPetWithPhone = {
      id: "rev_pet_1",
      attributes: {
        booking_id: "bkg_pet_1",
        unique_id: "HMPET0001",
        ota_name: "Airbnb",
        status: "new",
        arrival_date: checkin,
        departure_date: checkout,
        amount: "500.00",
        currency: "BRL",
        payment_collect: "ota",
        customer: { name: "Camila", surname: "Pet", mail: "camila@example.com", phone: "+5527999990011" },
        raw_message: {
          reservation: {
            guest_details: { number_of_adults: 2, number_of_children: 0, number_of_infants: 0, number_of_pets: 1 },
          },
        },
        rooms: [
          {
            room_type_id: "888b5a90-09cd-40e9-81fb-087127663233",
            rate_plan_id: "4269b8b7-d443-4522-a8ed-0c9f0153ae51",
            checkin_date: checkin,
            checkout_date: checkout,
            amount: "500.00",
            occupancy: { adults: 2, children: 0 },
            days: { "2027-07-10": "250.00", "2027-07-11": "250.00" },
          },
        ],
      },
    };
    const resPet1 = await processIncomingOTA(payloadPetWithPhone, { db, skipOtaChatWelcome: true });
    assert.equal(resPet1.success, true, `processIncomingOTA pet1 falhou: ${JSON.stringify(resPet1)}`);
    // Aguarda microtasks dos disparos assíncronos de automação
    await new Promise((r) => setTimeout(r, 30));

    const savedPet1 = db.reservations.find((r) => r.id === resPet1.reservationId);
    assert.equal(savedPet1.hasPet, true);
    assert.equal(savedPet1.petCount, 1);
    assert.equal(savedPet1.petFee, 40);
    assert.equal(savedPet1.totalAmount, 540);
    assert.equal(savedPet1.paidAmount, 500);
    assert.equal(savedPet1.paymentStatus, "sinal_pago");
    assert.equal(savedPet1.charges.some((c) => c.type === "pet" && c.amount === 40), true);
    assert.equal(savedPet1.pendingStayExtension?.extensionHoldMode, "charge_only");
    assert.match(String(savedPet1.pixCopiaECola || ""), /40\.00/);
    assert.equal(
      dispatchedEvents.some((e) => e.event === "additional_daily_pending" && e.code === savedPet1.code && e.pending === 40),
      true,
      "Deve disparar cobrança automática additional_daily_pending de R$ 40!"
    );

    // 5B. Texto oficial da cobrança Taxa Pet (resolveWhatsAppTags): wording dedicado Taxa Pet (sem "extensão da sua estadia"!)
    const tplExt = DEFAULT_WHATSAPP_TEMPLATES.find((t) => t.id === "tpl_additional_daily_pending");
    const renderedPetWa = resolveWhatsAppTags(tplExt.message, savedPet1, db, "https://corpflats.com.br", "guest", tplExt);
    assert.match(renderedPetWa, /🐾✨/);
    assert.match(renderedPetWa, /Registramos a \*Taxa Pet\* na sua reserva/i);
    assert.match(renderedPetWa, /Detalhamento da Cobrança/i);
    assert.match(renderedPetWa, /Total Pendente \(no PIX\): R\$\s*40,00/i);
    assert.equal(/extens[aã]o\/altera[cç][aã]o da sua estadia/i.test(renderedPetWa), false);

    // 5C. Reserva Airbnb COM 2 PETS sem telefone -> fica armada (pendingPetFeeDispatchNeeded=true) e dispara ao vincular telefone!
    const payloadPetNoPhone = {
      id: "rev_pet_2",
      attributes: {
        booking_id: "bkg_pet_2",
        unique_id: "HMPET0002",
        ota_name: "Airbnb",
        status: "new",
        arrival_date: "2027-07-15",
        departure_date: "2027-07-17",
        amount: "500.00",
        currency: "BRL",
        payment_collect: "ota",
        customer: { name: "Lucas", surname: "DoisPets", mail: "", phone: "" },
        notes: "Number of pets: 2",
        rooms: [
          {
            room_type_id: "888b5a90-09cd-40e9-81fb-087127663233",
            rate_plan_id: "4269b8b7-d443-4522-a8ed-0c9f0153ae51",
            checkin_date: "2027-07-15",
            checkout_date: "2027-07-17",
            amount: "500.00",
            occupancy: { adults: 2, children: 0 },
            days: { "2027-07-15": "250.00", "2027-07-16": "250.00" },
          },
        ],
      },
    };
    const resPet2 = await processIncomingOTA(payloadPetNoPhone, { db, skipOtaChatWelcome: true });
    assert.equal(resPet2.success, true);
    const savedPet2 = db.reservations.find((r) => r.id === resPet2.reservationId);
    assert.equal(savedPet2.petCount, 2);
    assert.equal(savedPet2.petFee, 80);
    assert.equal(savedPet2.totalAmount, 580);
    assert.equal(savedPet2.paidAmount, 500);
    assert.equal(savedPet2.pendingPetFeeDispatchNeeded, true);

    const linkPhoneRes = await updateGuestPhoneAndResendInstructions(
      db,
      { reservation: savedPet2, guestIndex: 1, newPhone: "5527999990022" },
      {
        dispatchCatchUpGuestRulerMessages: async () => ({ dispatchedStages: ["welcome"] }),
        generateStaticPixPayload: fakeStaticPix,
        triggerImmediateWhatsApp: fakeTrigger,
      }
    );
    assert.equal(linkPhoneRes.ok, true);
    assert.equal(linkPhoneRes.pendingPetFeeDispatched, true);
    assert.equal(savedPet2.pendingPetFeeDispatchNeeded, false);
    assert.match(String(savedPet2.pixCopiaECola || ""), /80\.00/);
    assert.equal(
      dispatchedEvents.some((e) => e.event === "additional_daily_pending" && e.code === savedPet2.code && e.pending === 80),
      true,
      "Ao vincular telefone posteriormente, deve disparar automaticamente a cobrança da Taxa Pet de R$ 80!"
    );

    // 5D. Quando a própria OTA já incluiu/cobrou Pet Fee (is_inclusive: true) -> NÃO cobra em duplicidade!
    const payloadPetInclusive = {
      id: "rev_pet_3",
      attributes: {
        booking_id: "bkg_pet_3",
        unique_id: "HMPET0003",
        ota_name: "Airbnb",
        status: "new",
        arrival_date: "2027-07-20",
        departure_date: "2027-07-22",
        amount: "540.00",
        currency: "BRL",
        payment_collect: "ota",
        customer: { name: "Ana", surname: "PetIncluso", mail: "ana@example.com", phone: "+5527999990033" },
        rooms: [
          {
            room_type_id: "888b5a90-09cd-40e9-81fb-087127663233",
            rate_plan_id: "4269b8b7-d443-4522-a8ed-0c9f0153ae51",
            checkin_date: "2027-07-20",
            checkout_date: "2027-07-22",
            amount: "540.00",
            occupancy: { adults: 2, children: 0, pets: 1 },
            services: [{ name: "Pet Fee", total_price: "40.00", is_inclusive: true }],
            days: { "2027-07-20": "250.00", "2027-07-21": "250.00" },
          },
        ],
      },
    };
    const resPet3 = await processIncomingOTA(payloadPetInclusive, { db, skipOtaChatWelcome: true });
    assert.equal(resPet3.success, true);
    const savedPet3 = db.reservations.find((r) => r.id === resPet3.reservationId);
    assert.equal(savedPet3.hasPet, true);
    assert.equal(savedPet3.petFeeCollectedByOta, true);
    assert.equal(savedPet3.totalAmount, 540);
    assert.equal(savedPet3.paidAmount, 540);
    assert.equal(savedPet3.paymentStatus, "pago_total");
  } finally {
    globalThis.triggerImmediateWhatsApp = prevTrigger;
    globalThis.generateStaticPixPayload = prevStaticPix;
  }
});
