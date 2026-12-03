import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_WHATSAPP_TEMPLATES,
  resolveWhatsAppTags,
  renderTemplateButtons,
  triggerImmediateWhatsApp,
  sanitizeButtonsForHydratedTemplate,
  extractIncomingMessageInfo,
  appendMessageToConversation,
  ensureCorpFlatsBootMigrations,
  sendZapiMessage,
  recordZapiDeliveryConfirmation,
  recordZapiWebhookDeliveryOrStatus,
  isZapiDeliveryConfirmed,
  markZapiWebhookAlive,
  clearZapiDeliveryWatchdogStateForTest
} from "../artifacts/api-server/zapi-service.mjs";

function createMockDb() {
  return {
    settings: {
      checkinTime: "14:00",
      checkoutTime: "12:00",
      hotelAddress: "Rua Conselheiro Otaviano, 209 - Centro, Campos dos Goytacazes - RJ",
      googleMapsUrl: "https://share.google/LHu3541d5lhkdvbL2",
      adminWhatsApp: "5522997124021",
      emailSettings: { enabled: false }
    },
    siteConfig: {
      branding: { brandName: "CorpFlats" }
    },
    zapiConfig: {
      enabled: true,
      instanceId: "",
      token: "",
      testModeOnly: false,
      wifiNetwork: "apto {quarto}",
      wifiPassword: "1234567890123",
      channels: {
        guest_schedule: {
          id: "guest_schedule",
          enabled: true,
          testMode: false,
          whitelist: [],
          blacklist: []
        }
      }
    },
    whatsappTemplates: JSON.parse(JSON.stringify(DEFAULT_WHATSAPP_TEMPLATES)),
    whatsappHistory: [],
    whatsappQueue: [],
    whatsappConversations: []
  };
}

test("Template tpl_pre_checkin_completed existe e contém todas as instruções obrigatórias da recepção", () => {
  const tpl = DEFAULT_WHATSAPP_TEMPLATES.find(t => t.id === "tpl_pre_checkin_completed");
  assert.ok(tpl, "Template tpl_pre_checkin_completed deve existir em DEFAULT_WHATSAPP_TEMPLATES");
  assert.equal(tpl.triggerEvent, "pre_checkin_completed");
  assert.equal(tpl.enabled, true);
  assert.deepEqual(tpl.channels, ["site", "whatsapp", "booking", "airbnb", "b2b", "outros"]);

  const db = createMockDb();
  const reservation = {
    id: 501,
    code: "RES-204-0501",
    flatNumber: "204",
    guestName: "Lucas Andrade",
    guestPhone: "22998887766",
    checkinDate: "2026-11-10",
    checkoutDate: "2026-11-12",
    guestCount: 1,
    adults: 1,
    channel: "booking",
    status: "confirmada",
    fnhrCompleted: true,
    guests: [
      { index: 1, name: "Lucas Andrade", phone: "22998887766", hasCompletedCheckin: true }
    ]
  };

  const rendered = resolveWhatsAppTags(tpl.message, reservation, db, "https://corpflats.onrender.com", "guest", tpl);

  // Valida que informa que já está tudo pronto, instruções da recepção e link do Maps no texto
  assert.match(rendered, /tudo pronto/i);
  assert.match(rendered, /Identifique-se/i);
  assert.match(rendered, /Check-in Online/i);
  assert.match(rendered, /CorpFlats/);
  assert.match(rendered, /Lucas Andrade/);
  assert.match(rendered, /Flat 204/);
  assert.match(rendered, /https:\/\/share\.google\/LHu3541d5lhkdvbL2/);
  // Sem bloco de acompanhante pendente para reserva de 1 hóspede
  assert.doesNotMatch(rendered, /Acompanhante Pendente/i);

  const buttons = renderTemplateButtons(tpl.buttons, reservation, db, "https://corpflats.onrender.com", "guest", tpl);
  assert.equal(buttons.length, 1);
  assert.equal(buttons[0].id, "btn_portal");
  assert.equal(buttons[0].type, "URL");
  assert.ok(!buttons.some(b => b.type === "CALL" || b.id === "btn_admin"), "Não deve incluir botão CALL no pre_checkin_completed");
});

test("Disparo de pre_checkin_completed em reserva com 2 hóspedes: Titular recebe link do 2º hóspede e Acompanhante recebe confirmação individual", async () => {
  const db = createMockDb();
  db._nowOverride = new Date("2026-11-14T15:00:00Z");
  const reservation = {
    id: 502,
    code: "RES-305-0502",
    flatNumber: "305",
    guestName: "Mariana Costa",
    guestPhone: "21999112233",
    checkinDate: "2026-11-15",
    checkoutDate: "2026-11-18",
    guestCount: 2,
    adults: 2,
    channel: "site",
    status: "confirmada",
    fnhrCompleted: false,
    guests: [
      { index: 1, name: "Mariana Costa", phone: "21999112233", hasCompletedCheckin: true },
      { index: 2, name: "Pedro Costa", phone: "21988776655", hasCompletedCheckin: false }
    ]
  };

  // Agenda um lembrete na fila para testar cancelamento automático quando concluir
  db.whatsappQueue.push(
    {
      id: "q_1",
      reservationId: 502,
      reservationCode: "RES-305-0502",
      recipientType: "guest",
      triggerEvent: "pre_checkin_reminder",
      status: "scheduled"
    },
    {
      id: "q_2",
      reservationId: 502,
      reservationCode: "RES-305-0502",
      recipientType: "guest_2",
      triggerEvent: "pre_checkin_reminder",
      status: "scheduled"
    }
  );

  // 1) Disparo quando o Titular (guestIndex = 1) conclui a ficha digital
  await triggerImmediateWhatsApp(
    db,
    () => {},
    "pre_checkin_completed",
    { ...reservation, _checkinGuestIndex: 1 },
    "https://corpflats.onrender.com"
  );

  assert.equal(db.whatsappHistory.length, 1, "O Hóspede 1 deve receber a confirmação de Check-in Online Concluído");
  assert.equal(db.whatsappHistory[0].triggerEvent, "pre_checkin_completed");
  assert.equal(db.whatsappHistory[0].recipientType, "guest");
  assert.equal(db.whatsappHistory[0].guestPhone, "21999112233");
  assert.match(db.whatsappHistory[0].message, /Acompanhante Pendente \(2º Hóspede\)/);
  assert.match(db.whatsappHistory[0].message, /\/pre-checkin\/RES-305-0502\?guest=2/);

  assert.equal(db.whatsappQueue[0].status, "cancelled", "Lembrete do titular deve ser cancelado");
  assert.equal(db.whatsappQueue[1].status, "scheduled", "Lembrete do 2º hóspede continua agendado até ele preencher");

  // 2) Agora o 2º Hóspede (guestIndex = 2) conclui a sua ficha digital
  reservation.guests[1].hasCompletedCheckin = true;
  reservation.fnhrCompleted = true;

  await triggerImmediateWhatsApp(
    db,
    () => {},
    "pre_checkin_completed",
    { ...reservation, _checkinGuestIndex: 2 },
    "https://corpflats.onrender.com"
  );

  assert.equal(db.whatsappHistory.length, 2, "O 2º Hóspede deve receber sua confirmação individual");
  assert.equal(db.whatsappHistory[1].triggerEvent, "pre_checkin_completed");
  assert.equal(db.whatsappHistory[1].recipientType, "guest_2");
  assert.equal(db.whatsappHistory[1].guestPhone, "21988776655");
  assert.match(db.whatsappHistory[1].message, /Olá, \*Pedro\*!/);
  assert.match(db.whatsappHistory[1].message, /Pedro Costa/);
  assert.match(db.whatsappHistory[1].message, /Flat 305/);
  assert.doesNotMatch(db.whatsappHistory[1].message, /Acompanhante Pendente/);

  assert.equal(db.whatsappQueue[1].status, "cancelled", "Lembrete do 2º hóspede deve ser cancelado após conclusão");
});

test("sanitizeButtonsForHydratedTemplate protege contra descarte silencioso (share.google / domínios mistos / 3 CTAs) e webhook hydratedTemplate deduplica eco", () => {
  // 1) Botão share.google (Google Maps) misturado com corpflats.com.br é movido para texto, preservando o botão do Portal
  const resMaps = sanitizeButtonsForHydratedTemplate([
    { id: "btn_maps", type: "URL", label: "📍 Abrir no Google Maps", url: "https://share.google/LHu3541d5lhkdvbL2" },
    { id: "btn_portal", type: "URL", label: "🏨 Portal do Hóspede", url: "https://corpflats.com.br/minha-reserva/RES-114-1024" }
  ]);
  assert.equal(resMaps.formattedActions.length, 1);
  assert.equal(resMaps.formattedActions[0].id, "btn_portal");
  assert.equal(resMaps.formattedActions[0].url, "https://corpflats.com.br/minha-reserva/RES-114-1024");
  assert.equal(resMaps.demotedUrlButtons.length, 1);
  assert.equal(resMaps.demotedUrlButtons[0].url, "https://share.google/LHu3541d5lhkdvbL2");

  // 2) 2 URLs no mesmo domínio + 1 CALL (3 CTAs) limita a 2 CTAs para evitar descarte silencioso no WhatsApp
  const res3Cta = sanitizeButtonsForHydratedTemplate([
    { id: "btn_pagar", type: "URL", label: "💳 Ver Detalhes & Pagar", url: "https://corpflats.com.br/minha-reserva/RES-212-1002?requester=1" },
    { id: "btn_pix", type: "COPY", label: "📋 Copiar Código PIX", url: "https://corpflats.com.br/copiar-pix/RES-212-1002" },
    { id: "btn_admin", type: "CALL", label: "📞 Falar com Atendimento", phone: "5522997124021" }
  ]);
  assert.equal(res3Cta.formattedActions.length, 2);
  assert.equal(res3Cta.formattedActions[0].id, "btn_pagar");
  assert.equal(res3Cta.formattedActions[1].id, "btn_pix");

  // 3) Webhook ReceivedCallback com hydratedTemplate é extraído e vinculado sem duplicar bolha no chat
  const db = createMockDb();
  const msgText = "Olá, *Efraim*! ✅🎉\nSeu *Check-in Online* foi concluído e já está *tudo pronto* para sua chegada!";
  const tsIso = new Date().toISOString();
  appendMessageToConversation(db, {
    phone: "5528999104646",
    senderName: "CorpFlats",
    fromMe: true,
    text: msgText,
    type: "text",
    timestamp: tsIso,
    messageId: "msg_auto_12345"
  });

  const parsed = extractIncomingMessageInfo({
    type: "ReceivedCallback",
    phone: "5528999104646",
    fromMe: true,
    fromApi: true,
    status: "SENT",
    messageId: "3EB0ABCDEF123456",
    momment: Date.now(),
    hydratedTemplate: {
      message: msgText,
      footer: "CorpFlats • Check-in Online Confirmado",
      hydratedButtons: [{ index: 0, urlButton: { url: "https://corpflats.com.br/minha-reserva/RES-114-1024", displayText: "🏨 Portal do Hóspede" } }]
    }
  });
  assert.equal(parsed.text, msgText);
  assert.equal(parsed.fromMe, true);

  const conv = appendMessageToConversation(db, {
    phone: parsed.phone,
    senderName: parsed.senderName,
    fromMe: parsed.fromMe,
    text: parsed.text,
    type: parsed.type,
    timestamp: parsed.timestamp,
    messageId: parsed.messageId
  });
  assert.equal(conv.messages.length, 1, "Não deve duplicar a bolha da mensagem de confirmação no chat interno");
  assert.equal(conv.messages[0].zapiMessageId, "3EB0ABCDEF123456");
  assert.equal(conv.messages[0].whatsappSentConfirmed, true);
});

test("Migração de boot e renderTemplateButtons removem botão CALL do tpl_pre_checkin_completed (inclusive para acompanhante ?guest=2)", () => {
  const db = createMockDb();
  // Simula banco de produção antigo que já tinha flags de nov/2026 mas ainda possuía btn_admin CALL no template
  db.zapiConfig.corpflatsIntroReactivated20261126 = true;
  db.zapiConfig.whatsappButtonBodyLimit20261126 = true;
  db.zapiConfig.requesterConfirmationMigration20261128 = true;
  const legacyPreTpl = db.whatsappTemplates.find(t => t.id === "tpl_pre_checkin_completed");
  legacyPreTpl.buttons = [
    { id: "btn_portal", type: "URL", label: "🏨 Portal do Hóspede", url: "{{link_portal_hospede}}" },
    { id: "btn_admin", type: "CALL", label: "📞 Falar com Atendimento", phone: "{{telefone_hotel}}" }
  ];

  // 1) Filtro defensivo em runtime já bloqueia CALL mesmo antes da migração
  const reservation = {
    id: 979,
    code: "RES-211-0979",
    flatNumber: "211",
    guestName: "Marcellus Praça Sasso",
    guestPhone: "79988261793",
    checkinDate: "2026-12-02",
    checkoutDate: "2026-12-07",
    guestCount: 2,
    adults: 2,
    channel: "booking",
    status: "confirmada",
    guests: [
      { index: 1, name: "Marcellus Praça Sasso", phone: "79988261793", hasCompletedCheckin: true },
      { index: 2, name: "Janaina Praça Sasso", phone: "21964101225", hasCompletedCheckin: true }
    ]
  };
  const renderedBtnsBeforeMigration = renderTemplateButtons(legacyPreTpl.buttons, reservation, db, "https://corpflats.com.br", "guest_2", legacyPreTpl);
  assert.equal(renderedBtnsBeforeMigration.length, 1);
  assert.equal(renderedBtnsBeforeMigration[0].id, "btn_portal");
  assert.equal(renderedBtnsBeforeMigration[0].url, "https://corpflats.com.br/minha-reserva/RES-211-0979?guest=2");
  assert.ok(!renderedBtnsBeforeMigration.some(b => b.type === "CALL" || b.id === "btn_admin"));

  // 2) ensureCorpFlatsBootMigrations remove definitivamente o CALL salvo no banco e dispara saveDatabase
  let savedCount = 0;
  const migrated = ensureCorpFlatsBootMigrations(db, () => { savedCount++; });
  assert.equal(migrated, true);
  assert.equal(savedCount, 1);
  assert.equal(db.zapiConfig.preCheckinNoCallMigration20261202, true);
  assert.ok(!legacyPreTpl.buttons.some(b => b.type === "CALL" || b.id === "btn_admin"));
  assert.equal(legacyPreTpl.buttons.length, 1);
  assert.equal(legacyPreTpl.buttons[0].id, "btn_portal");
});

test("Por padrão (produção), /send-button-actions aceito pela Z-API NÃO dispara reenvio duplicado de check-out após 20s; parser lê hydratedTemplate mesmo com text.message vazio e MessageStatusCallback confirma entrega", async () => {
  const originalFetch = globalThis.fetch;
  try {
    // 1) Regressão real (check-out com 2 botões): com watchdog desativado por padrão, NÃO envia 2ª msg (/send-link) mesmo sem echo
    clearZapiDeliveryWatchdogStateForTest();
    markZapiWebhookAlive(Date.now());
    const dbDefault = createMockDb();
    dbDefault.zapiConfig.instanceId = "TEST_INST";
    dbDefault.zapiConfig.token = "TEST_TOKEN";
    dbDefault.zapiConfig.portalPreviewImage = "https://corpflats.com.br/previews/v3/portal-preview.jpg";

    const callsDefault = [];
    globalThis.fetch = async (url, init) => {
      callsDefault.push({ url: String(url), body: JSON.parse(init?.body || "{}") });
      return { ok: true, status: 200, json: async () => ({ messageId: "3EB0CHECKOUTOK001" }) };
    };

    const checkoutMsg = "Olá, *Evandro*! 🚪✨\nConfirmamos o seu check-out no *Flat 408* do *CorpFlats*.";
    const resCheckout = await sendZapiMessage(dbDefault.zapiConfig, {
      phone: "5511996439300",
      message: checkoutMsg,
      footer: "CorpFlats • Check-out Concluído",
      buttons: [
        { id: "btn_portal", type: "URL", label: "🏨 Ver Minha Reserva", url: "https://corpflats.com.br/minha-reserva/RES-212-1000" },
        { id: "btn_site", type: "URL", label: "🌐 Reservar Novamente", url: "https://corpflats.com.br" }
      ],
      channelId: "guest_schedule",
      triggerEvent: "checkout_completed",
      db: dbDefault,
      _deliveryWatchdogDelayMs: 30
    });
    assert.equal(resCheckout.success, true);
    await new Promise(r => setTimeout(r, 120));
    assert.equal(callsDefault.length, 1, "Sem opt-in explícito, NÃO pode enviar 2ª mensagem (/send-link) após /send-button-actions aceito");
    assert.match(callsDefault[0].url, /\/send-button-actions$/);

    // 2) Parser extractIncomingMessageInfo: text: { message: "" } não pode bloquear hydratedTemplate.message
    const parsedEmptyTextObj = extractIncomingMessageInfo({
      type: "ReceivedCallback",
      phone: "5511996439300",
      fromMe: true,
      fromApi: true,
      messageId: "3EB0CHECKOUTOK001",
      text: { message: "" },
      hydratedTemplate: {
        message: checkoutMsg,
        footer: "CorpFlats • Check-out Concluído"
      }
    });
    assert.equal(parsedEmptyTextObj.text, checkoutMsg, "Deve extrair hydratedTemplate.message mesmo quando text.message vier vazio");
    assert.equal(parsedEmptyTextObj.fromMe, true);

    // 3) recordZapiWebhookDeliveryOrStatus com MessageStatusCallback confirma entrega e promove sent -> delivered -> read
    appendMessageToConversation(dbDefault, {
      phone: "5511996439300",
      senderName: "CorpFlats",
      fromMe: true,
      text: checkoutMsg,
      type: "text",
      triggerEvent: "checkout_completed",
      reservationCode: "RES-212-1000",
      status: "sent",
      timestamp: new Date().toISOString(),
      messageId: "3EB0CHECKOUTOK001"
    });
    const stDelivered = recordZapiWebhookDeliveryOrStatus({
      type: "MessageStatusCallback",
      status: "RECEIVED",
      ids: ["3EB0CHECKOUTOK001"],
      phone: "5511996439300"
    }, dbDefault);
    assert.equal(stDelivered.confirmed, true);
    assert.equal(isZapiDeliveryConfirmed({ messageId: "3EB0CHECKOUTOK001", phone: "5511996439300", db: dbDefault }), true);
    assert.equal(dbDefault.whatsappConversations[0].messages[0].status, "delivered");
    assert.equal(dbDefault.whatsappConversations[0].messages[0].whatsappSentConfirmed, true);

    const stRead = recordZapiWebhookDeliveryOrStatus({
      type: "MessageStatusCallback",
      status: "READ",
      ids: ["3EB0CHECKOUTOK001"],
      phone: "5511996439300"
    }, dbDefault);
    assert.equal(stRead.confirmed, true);
    assert.equal(dbDefault.whatsappConversations[0].messages[0].status, "read");
  } finally {
    globalThis.fetch = originalFetch;
    clearZapiDeliveryWatchdogStateForTest();
  }
});

test("Watchdog opt-in (_enableDeliveryWatchdog) reenvia automaticamente via /send-link ou /send-text quando /send-button-actions sofre descarte silencioso (sem echo), e NÃO duplica quando o echo chega (inclusive 9º dígito)", async () => {
  const originalFetch = globalThis.fetch;
  try {
    // ── Cenário A: Descarte silencioso (webhook vivo, opt-in ativo, mas sem echo do card) ──
    clearZapiDeliveryWatchdogStateForTest();
    markZapiWebhookAlive(Date.now());
    const dbA = createMockDb();
    dbA.zapiConfig.instanceId = "TEST_INST";
    dbA.zapiConfig.token = "TEST_TOKEN";
    dbA.zapiConfig.portalPreviewImage = "https://corpflats.com.br/previews/v3/portal-preview.jpg";

    const callsA = [];
    globalThis.fetch = async (url, init) => {
      callsA.push({ url: String(url), body: JSON.parse(init?.body || "{}") });
      if (String(url).includes("/send-button-actions")) {
        return { ok: true, status: 200, json: async () => ({ messageId: "3EB0SILENTDROP0001" }) };
      }
      if (String(url).includes("/send-link")) {
        return { ok: true, status: 200, json: async () => ({ messageId: "3EB0WATCHDOGLINK01" }) };
      }
      return { ok: true, status: 200, json: async () => ({ messageId: "3EB0WATCHDOGTXT01" }) };
    };

    const msgA = "Olá, *Janaina*! ✅🎉\nSeu *Check-in Online* foi concluído e já está *tudo pronto* para sua chegada!";
    let savedA = 0;
    const resA = await sendZapiMessage(dbA.zapiConfig, {
      phone: "5521964101225",
      message: msgA,
      footer: "CorpFlats • Check-in Online Confirmado",
      buttons: [{ id: "btn_portal", type: "URL", label: "🏨 Portal do Hóspede", url: "https://corpflats.com.br/minha-reserva/RES-211-0979?guest=2" }],
      channelId: "guest_schedule",
      triggerEvent: "pre_checkin_completed",
      db: dbA,
      saveDatabase: () => { savedA++; },
      _enableDeliveryWatchdog: true,
      _deliveryWatchdogDelayMs: 40
    });
    assert.equal(resA.success, true);
    assert.equal(resA.messageId, "3EB0SILENTDROP0001");

    // Simula persistência feita por dispatchTemplateToTarget com status honesto "sent"
    appendMessageToConversation(dbA, {
      phone: "5521964101225",
      senderName: "CorpFlats",
      fromMe: true,
      text: msgA,
      type: "text",
      triggerEvent: "pre_checkin_completed",
      reservationCode: "RES-211-0979",
      status: "sent",
      timestamp: new Date().toISOString(),
      messageId: resA.messageId
    });
    dbA.whatsappHistory.push({
      id: "auto_test_a",
      reservationCode: "RES-211-0979",
      guestPhone: "5521964101225",
      triggerEvent: "pre_checkin_completed",
      status: "sent",
      sentAt: new Date().toISOString()
    });

    // Aguarda watchdog disparar (40ms + margem)
    await new Promise(r => setTimeout(r, 150));

    assert.equal(callsA.length, 2, "Watchdog deve disparar 1 fallback seguro quando não chega echo");
    assert.match(callsA[0].url, /\/send-button-actions$/);
    assert.match(callsA[1].url, /\/send-link$/);
    assert.equal(dbA.whatsappConversations[0].messages[0].watchdogFallbackTriggered, true);
    assert.equal(dbA.whatsappConversations[0].messages[0].watchdogFallbackMethod, "watchdog_send_link");
    assert.equal(dbA.whatsappConversations[0].messages[0].watchdogFallbackMessageId, "3EB0WATCHDOGLINK01");
    assert.equal(dbA.whatsappHistory[0].watchdogFallbackTriggered, true);
    assert.ok(savedA >= 1, "saveDatabase deve ser chamado após o fallback do watchdog");

    // ── Cenário B: Entrega confirmada pelo echo (com variação de 9º dígito) -> ZERO duplicata ──
    clearZapiDeliveryWatchdogStateForTest();
    markZapiWebhookAlive(Date.now());
    const dbB = createMockDb();
    dbB.zapiConfig.instanceId = "TEST_INST";
    dbB.zapiConfig.token = "TEST_TOKEN";
    const callsB = [];
    globalThis.fetch = async (url, init) => {
      callsB.push({ url: String(url), body: JSON.parse(init?.body || "{}") });
      return { ok: true, status: 200, json: async () => ({ messageId: "3EB0CONFIRMED9DIG" }) };
    };

    const msgB = "Olá, *Marcellus*! ✅🎉\nSeu *Check-in Online* foi concluído e já está *tudo pronto* para sua chegada!";
    const resB = await sendZapiMessage(dbB.zapiConfig, {
      phone: "5579988261793",
      message: msgB,
      footer: "CorpFlats • Check-in Online Confirmado",
      buttons: [{ id: "btn_portal", type: "URL", label: "🏨 Portal do Hóspede", url: "https://corpflats.com.br/minha-reserva/RES-211-0979" }],
      channelId: "guest_schedule",
      triggerEvent: "pre_checkin_completed",
      db: dbB,
      _enableDeliveryWatchdog: true,
      _deliveryWatchdogDelayMs: 60
    });
    appendMessageToConversation(dbB, {
      phone: "5579988261793",
      senderName: "CorpFlats",
      fromMe: true,
      text: msgB,
      type: "text",
      triggerEvent: "pre_checkin_completed",
      reservationCode: "RES-211-0979",
      status: "sent",
      timestamp: new Date().toISOString(),
      messageId: resB.messageId
    });
    // Simula echo chegando no número SEM o 9º dígito antes do timeout do watchdog
    recordZapiDeliveryConfirmation({
      messageId: "3EB0CONFIRMED9DIG",
      phone: "557988261793",
      text: msgB
    });
    appendMessageToConversation(dbB, {
      phone: "557988261793",
      senderName: "CorpFlats",
      fromMe: true,
      text: msgB,
      type: "text",
      status: "delivered",
      timestamp: new Date().toISOString(),
      messageId: "3EB0CONFIRMED9DIG"
    });

    await new Promise(r => setTimeout(r, 140));
    assert.equal(callsB.length, 1, "Watchdog NÃO pode reenviar quando o echo já confirmou a entrega");
    const origConvB = dbB.whatsappConversations.find(c => c.phone === "5579988261793");
    assert.equal(origConvB.messages[0].whatsappSentConfirmed, true, "Echo em conversa irmã sem 9º dígito deve confirmar a mensagem original");
    assert.equal(origConvB.messages[0].status, "delivered", "Status 'sent' deve ser promovido para 'delivered' ao receber echo");

    // ── Cenário C: Webhook globalmente sem atividade (>60min) -> NÃO dispara reenvio em massa ──
    clearZapiDeliveryWatchdogStateForTest();
    const dbC = createMockDb();
    dbC.zapiConfig.instanceId = "TEST_INST";
    dbC.zapiConfig.token = "TEST_TOKEN";
    const callsC = [];
    globalThis.fetch = async (url, init) => {
      callsC.push({ url: String(url), body: JSON.parse(init?.body || "{}") });
      return { ok: true, status: 200, json: async () => ({ messageId: "3EB0NOHOOK00001" }) };
    };
    await sendZapiMessage(dbC.zapiConfig, {
      phone: "5521988887777",
      message: msgA,
      footer: "CorpFlats • Check-in Online Confirmado",
      buttons: [{ id: "btn_portal", type: "URL", label: "🏨 Portal do Hóspede", url: "https://corpflats.com.br/minha-reserva/RES-211-0979" }],
      channelId: "guest_schedule",
      triggerEvent: "pre_checkin_completed",
      db: dbC,
      _enableDeliveryWatchdog: true,
      _deliveryWatchdogDelayMs: 40
    });
    await new Promise(r => setTimeout(r, 120));
    assert.equal(callsC.length, 1, "Watchdog NÃO deve reenviar se o webhook estiver globalmente inativo (>60min)");
  } finally {
    globalThis.fetch = originalFetch;
    clearZapiDeliveryWatchdogStateForTest();
  }
});
