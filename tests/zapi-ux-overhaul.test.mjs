import test from "node:test";
import assert from "node:assert/strict";

process.env.NODE_ENV = "test";
globalThis.__CORPFLATS_TEST_MODE__ = true;

import {
  DEFAULT_WHATSAPP_TEMPLATES,
  WHATSAPP_INTERACTIVE_BODY_SAFE_LIMIT,
  resolveWhatsAppTags,
  renderTemplateButtons,
  sanitizeButtonsForHydratedTemplate,
  splitWhatsAppInteractiveOverflow,
  evaluateZapiChannelPolicy,
  scheduleUpcomingReservationTriggers,
  handleInboundNpsScoreOrComment,
  resolveSundayUpsellDuration,
  calculateSundayUpsellOfferPrices,
  dispatchSundayUpsellTwoBalloons,
  checkAndTriggerSundayUpsellMorningReminder
} from "../artifacts/api-server/zapi-service.mjs";

import { DEFAULT_ALERT_SETTINGS } from "../artifacts/api-server/wbp/alerts.mjs";
import { dispatchPackagePreReservationCreated } from "../artifacts/api-server/package-reservations-service.mjs";
import { handleMaidReviewHook } from "../artifacts/api-server/maid-automation-service.mjs";

function makeBaseDb() {
  return {
    settings: {
      hotelName: "CorpFlats - Soho Residence",
      hotelAddress: "Rua Conselheiro Otaviano, 209 - Centro, Campos dos Goytacazes/RJ",
      baseUrl: "https://corpflats.com.br",
      adminWhatsApp: "5522997124021",
      wifiNetwork: "CorpFlats-Flat113",
      wifiPassword: "soho2026"
    },
    zapiConfig: {
      enabled: true,
      testModeOnly: false,
      instanceId: "",
      token: "",
      googleReviewUrl: "https://search.google.com/local/writereview?placeid=ChIJV6u4FRTVvQARAKQO7n-p-BA",
      channels: {
        guest_schedule: { id: "guest_schedule", enabled: true, testMode: false, whitelist: ["22998505276"], blacklist: [] },
        ai_agent: { id: "ai_agent", enabled: true, testMode: false, whitelist: ["22998505276"], blacklist: [] },
        stay_operations: { id: "stay_operations", enabled: true, testMode: false, whitelist: ["22998505276"], blacklist: [] },
        transactional_chat: { id: "transactional_chat", enabled: true, testMode: false, whitelist: ["22998505276"], blacklist: [] },
        reception: { id: "reception", enabled: true, testMode: false, whitelist: ["22998505276"], blacklist: [] },
        maids: { id: "maids", enabled: true, testMode: false, whitelist: ["22998505276"], blacklist: [] },
        service_providers: { id: "service_providers", enabled: true, testMode: false, whitelist: ["22998505276"], blacklist: [] }
      }
    },
    sundayUpsellConfig: {
      enabled: true,
      sundayUpsellDiscountPercent: 35,
      morningReminderEnabled: true
    },
    whatsappTemplates: JSON.parse(JSON.stringify(DEFAULT_WHATSAPP_TEMPLATES)),
    whatsappQueue: [],
    whatsappHistory: [],
    whatsappConversations: [],
    npsResponses: [],
    reviews: [],
    observations: [],
    reservations: [],
    flats: [
      { id: 1, number: "113", status: "available", isActive: true },
      { id: 2, number: "114", status: "available", isActive: true }
    ],
    guests: [],
    users: [],
    cleaningRequests: []
  };
}

test("1. Templates críticos ficam abaixo de 980 chars e com no máximo 2 botões CTA válidos (sem Maps rebaixado e com botão de café quando incluso)", () => {
  const db = makeBaseDb();
  const sampleRes = {
    id: 101,
    code: "CF-113-0101",
    flatNumber: "113",
    guestName: "Carlos Eduardo Silva",
    guestPhone: "5522999112233",
    checkinDate: "2026-12-10",
    checkoutDate: "2026-12-12",
    checkinTime: "14:00",
    checkoutTime: "12:00",
    guestCount: 2,
    includeBreakfast: true,
    channel: "site",
    status: "confirmada",
    paymentStatus: "pago_total",
    paymentMethod: "pix",
    totalAmount: 450,
    paidAmount: 450,
    pixCopiaECola: "00020126580014br.gov.bcb.pix013647964813000165520400005303986540450.005802BR5919CORPFLATS6014CAMPOS62070503***6304ABCD"
  };
  const sampleResNoBreakfast = { ...sampleRes, includeBreakfast: false };

  const criticalIds = [
    "tpl_b2b_agency_credential",
    "tpl_pre_reserva_lembrete",
    "tpl_pre_reserva_expirada",
    "tpl_new_reservation_direct",
    "tpl_new_reservation_ota",
    "tpl_room_ready_direct",
    "tpl_room_ready_ota",
    "tpl_room_ready_regular",
    "tpl_pre_checkin_completed",
    "tpl_checkin_day_instructions",
    "tpl_checkin_completed",
    "tpl_checkout_not_detected",
    "tpl_payment_confirmed",
    "tpl_sameday_reservation_instructions",
    "tpl_sunday_upsell",
    "tpl_sunday_upsell_reminder"
  ];

  const templatesWithCafeBtn = new Set([
    "tpl_new_reservation_direct",
    "tpl_new_reservation_ota",
    "tpl_room_ready_direct",
    "tpl_room_ready_ota",
    "tpl_room_ready_regular",
    "tpl_pre_checkin_completed",
    "tpl_checkin_day_instructions",
    "tpl_checkin_completed",
    "tpl_payment_confirmed",
    "tpl_sameday_reservation_instructions"
  ]);

  for (const id of criticalIds) {
    const tpl = DEFAULT_WHATSAPP_TEMPLATES.find(t => t.id === id);
    assert.ok(tpl, `Template ${id} deve existir`);
    const rendered = resolveWhatsAppTags(tpl.message, sampleRes, db, "https://corpflats.com.br", "guest", tpl);
    const overflow = splitWhatsAppInteractiveOverflow(rendered, WHATSAPP_INTERACTIVE_BODY_SAFE_LIMIT);
    assert.equal(overflow.needsSplit, false, `Template ${id} estourou limite (${rendered.length} chars)`);

    // Sem café incluso: 0 botões rebaixados e no máximo 2 CTAs
    const btnsNoCafe = renderTemplateButtons(tpl.buttons, sampleResNoBreakfast, db, "https://corpflats.com.br", "guest", tpl);
    const sanitizedNoCafe = sanitizeButtonsForHydratedTemplate(btnsNoCafe, { config: db.zapiConfig });
    assert.ok(sanitizedNoCafe.formattedActions.length <= 2, `Template ${id} (sem café) tem mais de 2 botões CTA`);
    assert.equal(sanitizedNoCafe.demotedUrlButtons.length, 0, `Template ${id} (sem café) rebaixou botão para URL no texto: ${JSON.stringify(sanitizedNoCafe.demotedUrlButtons)}`);

    // Com café incluso: sempre <= 2 CTAs nativos no WhatsApp, sem Maps rebaixado e btn_cafe nos templates elegíveis
    const btns = renderTemplateButtons(tpl.buttons, sampleRes, db, "https://corpflats.com.br", "guest", tpl);
    const sanitized = sanitizeButtonsForHydratedTemplate(btns, { config: db.zapiConfig });
    assert.ok(sanitized.formattedActions.length <= 2, `Template ${id} tem mais de 2 botões CTA`);
    assert.equal(
      sanitized.demotedUrlButtons.some(d => /maps|share\.google/i.test(String(d.url || ""))),
      false,
      `Template ${id} rebaixou Maps para texto: ${JSON.stringify(sanitized.demotedUrlButtons)}`
    );
    if (templatesWithCafeBtn.has(id)) {
      assert.ok(
        sanitized.formattedActions.some(a => a.id === "btn_cafe" && String(a.url || "").includes("/cafe/")),
        `Template ${id} com café incluso deve entregar botão nativo btn_cafe`
      );
    }
  }

  const dayTpl = DEFAULT_WHATSAPP_TEMPLATES.find(t => t.id === "tpl_checkin_day_instructions");
  assert.equal(dayTpl.fixedTime, "08:30", "checkin_day_instructions deve disparar às 08:30");

  const preCompTpl = DEFAULT_WHATSAPP_TEMPLATES.find(t => t.id === "tpl_pre_checkin_completed");
  assert.equal(preCompTpl.message.includes("{{wifi_rede}}"), false, "pre_checkin_completed não deve repetir Wi-Fi");
  assert.equal(preCompTpl.message.includes("{{endereco_hotel}}"), false, "pre_checkin_completed não deve repetir endereço");
});

test("2. Pré-reserva com lembrete de expiração suprime payment_pending (+1h) redundante", () => {
  const db = makeBaseDb();
  const now = new Date("2026-12-07T15:00:00.000Z"); // 12:00 BRT
  db.reservations.push({
    id: 201,
    code: "CF-113-0201",
    flatNumber: "113",
    guestName: "João Teste",
    guestPhone: "5522999223344",
    checkinDate: "2026-12-10",
    checkoutDate: "2026-12-12",
    status: "pre_reserva",
    paymentStatus: "pendente",
    channel: "site",
    totalAmount: 300,
    paidAmount: 0,
    createdAt: "2026-12-07T14:50:00.000Z",
    reminderAt: "2026-12-07T16:30:00.000Z",
    expiresAt: "2026-12-07T17:00:00.000Z",
    sendExpirationReminder: true
  });

  scheduleUpcomingReservationTriggers(db, null, { nowOverride: now });

  const hasPaymentPending = db.whatsappQueue.some(q => q.triggerEvent === "payment_pending" && q.status === "scheduled");
  const hasExpiringSoon = db.whatsappQueue.some(q => q.triggerEvent === "pre_reservation_expiring_soon" && q.status === "scheduled");
  assert.equal(hasPaymentPending, false, "payment_pending (+1h) deve ser suprimido quando há reminderAt");
  assert.equal(hasExpiringSoon, true, "pre_reservation_expiring_soon deve continuar agendado");
});

test("3. Backfill de NPS na madrugada é agendado para 09:00 BRT (nunca dispara às 03:00)", () => {
  const db = makeBaseDb();
  // 2026-12-08 03:00 BRT = 2026-12-08T06:00:00.000Z
  const nowNight = new Date("2026-12-08T06:00:00.000Z");
  db.reservations.push({
    id: 301,
    code: "CF-113-0301",
    flatNumber: "113",
    guestName: "Maria Madrugada",
    guestPhone: "5522999334455",
    checkinDate: "2026-12-05",
    checkoutDate: "2026-12-06", // +24h pós 12:00 = 2026-12-07 12:00 BRT (15h atrás em 08/12 03:00 BRT)
    status: "completed",
    checkoutDone: true,
    channel: "site"
  });

  scheduleUpcomingReservationTriggers(db, null, { nowOverride: nowNight });

  const npsItem = db.whatsappQueue.find(q => q.triggerEvent === "post_checkout_review" && q.status === "scheduled");
  assert.ok(npsItem, "NPS deve estar agendado na fila");
  assert.equal(npsItem.scheduledFor, "2026-12-08T12:00:00.000Z", "Backfill na madrugada deve agendar para 09:00 BRT (12:00 UTC)");
});

test("4. NPS Nota 1–4 com comentário inline responde com agradecimento (tpl_nps_feedback_thanks) e não pergunta de novo o que faltou", async () => {
  const db = makeBaseDb();
  const sentMessages = [];
  db.reservations.push({
    id: 401,
    code: "CF-113-0401",
    flatNumber: "113",
    guestName: "Pedro Silva",
    guestPhone: "5522999445566",
    checkinDate: "2026-12-05",
    checkoutDate: "2026-12-06",
    status: "completed"
  });
  db.npsResponses.push({
    id: "nps_401",
    reservationId: 401,
    reservationCode: "CF-113-0401",
    guestPhone: "5522999445566",
    guestName: "Pedro Silva",
    flatNumber: "113",
    sentAt: "2026-12-07T15:00:00.000Z",
    surveyVerifiedSent: true,
    pendingResponse: true
  });

  const mockSend = async (_cfg, opts) => {
    sentMessages.push(opts);
    return { success: true, messageId: "mock_nps_1" };
  };

  await handleInboundNpsScoreOrComment({
    db,
    saveDatabase: () => {},
    phone: "5522999445566",
    senderName: "Pedro Silva",
    cleanText: "4 - o chuveiro estava um pouco morno",
    sendZapiFn: mockSend
  });

  const guestReply = sentMessages.find(m => String(m.phone).includes("999445566"));
  assert.ok(guestReply, "Deve responder ao hóspede");
  assert.equal(guestReply.triggerEvent, "nps_feedback_thanks", "Nota < 5 com comentário inline deve enviar tpl_nps_feedback_thanks");
  assert.match(guestReply.message, /obrigado pelo seu retorno/i);
  assert.doesNotMatch(guestReply.message, /o que você acha que faltou/i);
});

test("5. Sunday Upsell: default 35%, validade até check-out 12h, 1 único balão editável e lembrete 10:30 com revalidação de disponibilidade", async () => {
  const db = makeBaseDb();
  const pricing = calculateSundayUpsellOfferPrices({ dailyRate: 200, numNights: 1 });
  assert.equal(pricing.discountPercent, 35, "Desconto padrão deve ser 35%");
  assert.equal(pricing.promotionalPrice, 130, "35% OFF em R$ 200 deve ser R$ 130");

  // Sábado 2026-12-12 19:00 BRT (22:00 UTC) -> Domingo 2026-12-13 12:00 BRT (15:00 UTC) = 17h (1020 min)
  const sat19h = new Date("2026-12-12T22:00:00.000Z");
  const dur = resolveSundayUpsellDuration("until_checkout", "2026-12-13", sat19h, "12:00");
  assert.equal(dur.expiresAt, "2026-12-13T15:00:00.000Z");
  assert.equal(dur.durationMinutes, 1020);

  // Disparo sábado 19h deve enviar em 1 balão único usando tpl_sunday_upsell
  const singleRes = await dispatchSundayUpsellTwoBalloons(db, {
    reservation: { id: 501, code: "CF-113-0501", flatNumber: "113", guestName: "Lucas", guestPhone: "5522999556677" },
    guestPhone: "5522999556677",
    guestFirstName: "Lucas",
    flatNumber: "113",
    sundayUpsellPrice: 130,
    normalDailyRate: 200,
    sundayUpsellDiscountPercent: 35,
    pixCopiaECola: "00020126580014br.gov.bcb.pix013647964813000165520400005303986540130.005802BR5919CORPFLATS6014CAMPOS62070503***6304ABCD",
    txid: "UPSELL_SUN_501"
  });
  assert.equal(singleRes.singleBalloon, true, "Sunday Upsell deve disparar em 1 único balão");
  assert.equal(singleRes.balloon2, undefined, "Não deve existir Balão 2");
  assert.equal(singleRes.balloon3, undefined, "Não deve existir Balão 3");

  // Lembrete domingo 10:30 BRT (13:30 UTC):
  // - Res 501 (Flat 113 livre dom->seg, não saiu): DEVE enviar
  // - Res 502 (Flat 114 já fez checkout): NÃO deve enviar e expira
  db.reservations.push(
    {
      id: 501,
      code: "CF-113-0501",
      flatNumber: "113",
      guestName: "Lucas Silva",
      guestPhone: "5522999556677",
      checkinDate: "2026-12-11",
      checkoutDate: "2026-12-13",
      status: "in_house",
      pendingSundayUpsell: {
        status: "pending_payment",
        originalCheckoutDate: "2026-12-13",
        originalCheckoutTime: "12:00",
        discountPercent: 35,
        promotionalPrice: 130,
        normalDailyRate: 200,
        pixCopiaECola: "00020126580014br.gov.bcb.pix013647964813000165520400005303986540130.005802BR5919CORPFLATS6014CAMPOS62070503***6304ABCD",
        expiresAt: "2026-12-13T15:00:00.000Z"
      }
    },
    {
      id: 502,
      code: "CF-114-0502",
      flatNumber: "114",
      guestName: "Ana Saiu",
      guestPhone: "5522999667788",
      checkinDate: "2026-12-11",
      checkoutDate: "2026-12-13",
      status: "completed",
      checkoutDone: true,
      pendingSundayUpsell: {
        status: "pending_payment",
        originalCheckoutDate: "2026-12-13",
        originalCheckoutTime: "12:00",
        discountPercent: 35,
        promotionalPrice: 130,
        normalDailyRate: 200,
        pixCopiaECola: "00020126580014br.gov.bcb.pix013647964813000165520400005303986540130.005802BR5919CORPFLATS6014CAMPOS62070503***6304ABCD",
        expiresAt: "2026-12-13T15:00:00.000Z"
      }
    }
  );

  const sun1030 = new Date("2026-12-13T13:30:00.000Z"); // Domingo 10:30 BRT
  const remRes = await checkAndTriggerSundayUpsellMorningReminder(db, null, sun1030);
  assert.equal(remRes.sentCount, 1);
  assert.deepEqual(remRes.sentCodes, ["CF-113-0501"]);
  assert.equal(remRes.skippedCheckedOut, 1);
  assert.equal(db.reservations[1].pendingSundayUpsell.status, "expired");
});

test("6. Canais fantasma normalizam para os 7 canais oficiais e alertas críticos do gestor não são bloqueados ao pausar guest_schedule", () => {
  const db = makeBaseDb();
  db.zapiConfig.channels.guest_schedule.enabled = false; // Pausa régua de hóspedes

  const polAdmin = evaluateZapiChannelPolicy(db.zapiConfig, {
    phone: "5522998505276",
    channelId: "internal_alerts",
    recipientRole: "manager",
    bypassTestMode: true,
    isAdminAlert: true,
    db
  });
  assert.equal(polAdmin.allowed, true, "Alerta crítico ao gestor não pode ser silenciado ao pausar guest_schedule");
  assert.equal(polAdmin.channelId, "ai_agent");

  const polRes = evaluateZapiChannelPolicy(db.zapiConfig, {
    phone: "5522999112233",
    channelId: "reservations",
    recipientRole: "guest",
    db
  });
  assert.equal(polRes.channelId, "guest_schedule");
  assert.equal(polRes.allowed, false, "Alias 'reservations' deve obedecer pausa de guest_schedule");
});

test("7. Pacote multi-flat confirmado quando solicitante = Hóspede 1 não gera rajada duplicada no mesmo telefone", async () => {
  const db = makeBaseDb();
  const sentCalls = [];
  const res1 = {
    id: 701,
    code: "CF-113-0701",
    packageId: "PKG-700",
    packageCode: "PKG-700",
    isPackageReservation: true,
    packageIndex: 1,
    isPackagePrimary: true,
    requesterIsGuest1: true,
    flatNumber: "113",
    guestName: "Roberto Gestor",
    guestPhone: "5522999778899",
    requesterName: "Roberto Gestor",
    requesterPhone: "5522999778899",
    requesterType: "guest",
    checkinDate: "2026-12-15",
    checkoutDate: "2026-12-17",
    status: "confirmada",
    paymentStatus: "pago_total",
    totalAmount: 400,
    paidAmount: 400,
    guests: [{ index: 1, name: "Roberto Gestor", phone: "5522999778899" }]
  };
  const res2 = {
    id: 702,
    code: "CF-114-0702",
    packageId: "PKG-700",
    packageCode: "PKG-700",
    isPackageReservation: true,
    packageIndex: 2,
    requesterIsGuest1: false,
    flatNumber: "114",
    guestName: "Juliana Colega",
    guestPhone: "5522999889900",
    requesterName: "Roberto Gestor",
    requesterPhone: "5522999778899",
    requesterType: "other_person",
    checkinDate: "2026-12-15",
    checkoutDate: "2026-12-17",
    status: "confirmada",
    paymentStatus: "pago_total",
    totalAmount: 400,
    paidAmount: 400,
    guests: [{ index: 1, name: "Juliana Colega", phone: "5522999889900" }]
  };
  db.reservations.push(res1, res2);

  await dispatchPackagePreReservationCreated(db, "PKG-700", "https://corpflats.com.br", {
    fastDelay: true,
    skipWhatsAppPreCheck: true,
    sendZapiMessage: async (_cfg, opts) => {
      sentCalls.push(opts);
      return { success: true, messageId: `m_${sentCalls.length}` };
    }
  });

  const msgsToRequester = sentCalls.filter(c => String(c.phone).endsWith("99778899"));
  assert.equal(msgsToRequester.length, 1, "Solicitante que também é Hóspede 1 deve receber apenas 1 mensagem consolidada (com PDF e Check-in Online)");
  assert.ok(msgsToRequester[0].documentUrl, "Mensagem consolidada ao Solicitante/Hóspede 1 deve anexar o Manual PDF");
  assert.ok((msgsToRequester[0].buttons || []).length <= 2, "Pacote deve ter no máximo 2 botões CTA");

  const msgsToGuest2 = sentCalls.filter(c => String(c.phone).endsWith("99889900"));
  assert.ok(msgsToGuest2.length >= 1, "Outro hóspede com telefone distinto deve receber suas instruções individuais normalmente");
});

test("8. Bug WBP alerts default destino corrigido (gestor 5522998505276 em vez do bot) e camareira não duplica avaliação às 18h", async () => {
  assert.equal(DEFAULT_ALERT_SETTINGS.recipients.adminWhatsApp, "5522998505276");

  const db = makeBaseDb();
  db.users.push({ id: 9, name: "Cris Camareira", role: "cleaner", whatsapp: "5522999123456" });
  db.cleaningRequests.push({
    id: 901,
    flatNumber: "113",
    requestDate: "2026-12-06",
    assignedUserId: 9,
    status: "clean",
    completedAt: "2026-12-06T14:00:00.000Z"
  });
  const npsItem = {
    id: "nps_901",
    reservationCode: "CF-113-0901",
    flatNumber: "113",
    guestName: "Cliente",
    score: 4,
    comment: "Faltou limpar o espelho do banheiro",
    realtimeMaidAlertDispatched: false
  };
  db.npsResponses.push(npsItem);

  await handleMaidReviewHook(db, {
    hookType: "sub5_comment_received",
    npsItem,
    score: 4,
    comment: "Faltou limpar o espelho do banheiro",
    flatNumber: "113",
    reservation: { code: "CF-113-0901", flatNumber: "113", checkinDate: "2026-12-06", checkoutDate: "2026-12-07" }
  }, {
    saveDatabase: () => {},
    sendZapiFn: async () => ({ success: true, messageId: "maid_rt_1" })
  });

  if (npsItem.realtimeMaidAlertDispatched) {
    assert.ok(npsItem.dispatchedToMaidAt, "Após envio em tempo real para a camareira, deve marcar dispatchedToMaidAt para não reenviar às 18h");
  }
});
