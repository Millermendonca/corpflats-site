import test from "node:test";
import assert from "node:assert/strict";
import {
  getToolsForState,
  executeRegisteredAgentTool,
  injectSessionContext,
} from "../artifacts/api-server/agent-architecture.mjs";
import {
  processAiInboundMessage,
  executeBotAction,
} from "../artifacts/api-server/whatsapp-ai-service.mjs";
import {
  processIncomingOTA,
  buildOtaWelcomeChatMessage,
  sendOtaWelcomeMessageViaChannex,
} from "../artifacts/api-server/wbp/inbox.mjs";
import {
  setIntegrationMode,
  updateChannexConfig,
  WBP_MODES,
} from "../artifacts/api-server/wbp/config.mjs";

function makeBaseDb(extraReservations = []) {
  const today = new Date().toISOString().slice(0, 10);
  const futureCheckin = new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10);
  const futureCheckout = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);

  return {
    settings: {
      baseUrl: "https://corpflats.com.br",
      adminWhatsapp: "5522998505276",
      emailSettings: { enabled: false },
    },
    zapiConfig: {
      enabled: true,
      testModeOnly: false,
      channels: {
        guest_schedule: { enabled: true, testMode: false },
        ai_agent: { enabled: false, testMode: true, whitelist: ["22998505276"] },
      },
    },
    whatsappAiSettings: {
      enabled: false,
      mode: "auto",
      agentName: "Sofia",
    },
    botActionsSettings: {
      apiActionsEnabled: false,
      allowedActions: {},
    },
    whatsappTemplates: [
      {
        id: "tpl_res_created",
        triggerEvent: "reservation_created",
        enabled: true,
        channels: ["airbnb", "booking", "site", "whatsapp"],
        message: "Olá {{guestName}}! Sua reserva {{code}} está confirmada. Pré-check-in: {{preCheckinLink}}",
      },
      {
        id: "tpl_sameday",
        triggerEvent: "sameday_reservation",
        enabled: true,
        channels: ["airbnb", "booking", "site", "whatsapp"],
        message: "Olá {{guestName}}! Check-in hoje ({{code}}). Pré-check-in: {{preCheckinLink}}",
      },
    ],
    whatsappHistory: [],
    whatsappQueue: [],
    whatsappConversations: [],
    adminAiAlerts: [],
    guests: [
      {
        id: "guest_joao",
        fullName: "João Pedro O. de Souza",
        phone: "",
        whatsapp: "",
      },
    ],
    reservations: [
      {
        id: 7790,
        code: "RES-511-7790",
        otaReservationCode: "HMJ3DTXN39",
        ota_reservation_code: "HMJ3DTXN39",
        externalOrderId: "ABB-HMJ3DTXN39",
        channel: "airbnb",
        status: "confirmada",
        paymentStatus: "pago",
        flatId: "flat_511",
        flatNumber: "511",
        guestId: "guest_joao",
        guestName: "João Pedro O. de Souza",
        guestPhone: "",
        whatsappPhone: "",
        guestEmail: "",
        checkinDate: futureCheckin,
        checkoutDate: futureCheckout,
        totalAmount: 245,
        guests: [{ index: 1, isMain: true, name: "João Pedro O. de Souza", phone: "", whatsapp: "" }],
        createdAt: new Date().toISOString(),
        auditLogs: [],
      },
      ...extraReservations,
    ],
    _todayRef: today,
    _futureCheckin: futureCheckin,
    _futureCheckout: futureCheckout,
  };
}

test("1. Tool vincular_reserva_por_codigo está disponível em COMERCIAL_VENDAS e demais estados", () => {
  const comercialTools = getToolsForState("COMERCIAL_VENDAS").map((t) => t.name);
  const preCheckinTools = getToolsForState("PRE_CHECKIN").map((t) => t.name);
  assert.ok(comercialTools.includes("vincular_reserva_por_codigo"));
  assert.ok(preCheckinTools.includes("vincular_reserva_por_codigo"));
});

test("2. Cenário Real João Pedro: Sofia PAUSADA + Modo Teste + apiActions OFF recebe 'Airbnb HMJ3DTXN39', vincula telefone e dispara régua", async () => {
  const db = makeBaseDb();
  const sentMessages = [];
  const appendedMessages = [];
  let savedCount = 0;

  const mockSendZapi = async (cfgOrPhone, payloadOrMsg) => {
    sentMessages.push({ cfgOrPhone, payloadOrMsg });
    return { success: true, data: { messageId: `msg_${sentMessages.length}` } };
  };
  const mockAppend = (_db, msg) => {
    appendedMessages.push(msg);
  };
  const mockSave = () => {
    savedCount += 1;
  };

  // Simula LLM chamando a tool vincular_reserva_por_codigo
  const aiClientMock = {
    async callGeminiAi({ db: callDb, requesterPhone, saveDatabase, sendZapiMessage, guestContext }) {
      const fnArgs = { codigo_reserva: "HMJ3DTXN39", canal: "airbnb" };
      const fnRes = await executeBotAction(callDb, "vincular_reserva_por_codigo", {
        ...fnArgs,
        requesterPhone,
        saveDatabase,
        sendZapiMessage,
        guestContext,
        _allowBypassGlobalApiActions: true,
      });
      return {
        ok: true,
        text: `Perfeito, João! Localizamos sua reserva HMJ3DTXN39 (Airbnb), vinculamos este WhatsApp e já enviamos seu link de Pré-Check-in Digital: ${fnRes.dados.link_pre_checkin}`,
        functionCall: { name: "vincular_reserva_por_codigo", args: fnArgs },
        functionResult: fnRes,
      };
    },
  };

  const result = await processAiInboundMessage({
    db,
    cleanTarget: "5521985345797",
    incomingInfo: {
      phone: "5521985345797",
      senderName: "J.Moraes",
      text: "Airbnb HMJ3DTXN39",
      fromMe: false,
      isGroup: false,
      type: "text",
    },
    saveDatabase: mockSave,
    sendZapiMessage: mockSendZapi,
    appendMessageFn: mockAppend,
    aiClientMock,
  });

  assert.equal(result.handled, true);
  assert.equal(result.autoOtaLinkedInPausedChat, true);

  const res = db.reservations[0];
  assert.equal(res.guestPhone, "5521985345797");
  assert.equal(res.whatsappPhone, "5521985345797");
  assert.equal(res.guests[0].phone, "5521985345797");
  assert.equal(db.guests[0].whatsapp, "5521985345797");
  assert.ok(res.auditLogs.length >= 1, "Deve registrar auditoria de vínculo");
  assert.ok(savedCount >= 1, "Deve persistir no banco");
  assert.ok(sentMessages.length >= 1, "Deve disparar confirmação no WhatsApp");
  assert.ok(
    result.functionResult?.dados?.link_pre_checkin?.includes("/pre-checkin/RES-511-7790"),
    "Deve retornar link oficial do Pré-Check-in Digital"
  );
  assert.ok(
    appendedMessages.some((m) => m.isAutoOtaLinkCapture === true),
    "Deve registrar resposta no histórico da conversa"
  );
});

test("3. Safety-net determinístico: se LLM não chamar a tool para código explícito HMJ3DTXN39, vincula mesmo assim", async () => {
  const db = makeBaseDb();
  const sentMessages = [];

  const aiClientMock = {
    async callGeminiAi() {
      return { ok: true, text: "NO_OTA_LINK_ACTION", functionCall: null, functionResult: null };
    },
  };

  const result = await processAiInboundMessage({
    db,
    cleanTarget: "5521999991111",
    incomingInfo: {
      phone: "5521999991111",
      senderName: "Joao",
      text: "Airbnb #HMJ3DTXN39",
      fromMe: false,
      isGroup: false,
      type: "text",
    },
    saveDatabase: () => {},
    sendZapiMessage: async (_cfg, p) => {
      sentMessages.push(p);
      return { success: true };
    },
    appendMessageFn: () => {},
    aiClientMock,
  });

  assert.equal(result.handled, true);
  assert.equal(result.autoOtaLinkedInPausedChat, true);
  assert.equal(db.reservations[0].guestPhone, "5521999991111");
  assert.ok(sentMessages.length >= 1);
});

test("4. Segurança: se reserva já possui OUTRO telefone cadastrado, bloqueia sobrescrita e notifica admin", async () => {
  const db = makeBaseDb();
  db.reservations[0].guestPhone = "5521988887777";
  db.reservations[0].whatsappPhone = "5521988887777";

  const ctx = injectSessionContext({
    db,
    phone: "5521911112222",
    runtime: { db, suppressExternalSend: true },
  });

  const res = await executeRegisteredAgentTool(
    "vincular_reserva_por_codigo",
    { codigo_reserva: "HMJ3DTXN39", canal: "airbnb" },
    ctx
  );

  assert.equal(res.status, "BLOQUEADO_PELA_REGRA");
  assert.equal(res.codigo_regra_bloqueio, "RESERVA_JA_POSSUI_OUTRO_TELEFONE");
  assert.equal(db.reservations[0].guestPhone, "5521988887777", "Telefone original deve permanecer intacto");
  assert.ok(
    db.adminAiAlerts.some((a) => a.categoria === "VINCULO_RESERVA_TELEFONE_DIVERGENTE"),
    "Deve alertar o administrador sobre divergência de telefone"
  );
});

test("5. Segurança LGPD sem código (#INS-127): primeiro nome isolado bloqueia; nome completo + data de check-in + canal Airbnb vincula match único", async () => {
  const checkinDate = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10);
  const db = makeBaseDb([
    {
      id: 9227,
      code: "RES-905-9227",
      otaReservationCode: "HMMSCN8E3Y",
      channel: "airbnb",
      status: "confirmada",
      paymentStatus: "pago",
      flatId: "flat_905",
      flatNumber: "905",
      guestName: "Gabriel Gomes Botelho Freitas",
      guestPhone: "",
      whatsappPhone: "",
      checkinDate,
      checkoutDate: new Date(Date.now() + 9 * 86400000).toISOString().slice(0, 10),
      totalAmount: 2147,
      guests: [{ index: 1, isMain: true, name: "Gabriel Gomes Botelho Freitas", phone: "" }],
      createdAt: new Date().toISOString(),
      auditLogs: [],
    },
  ]);

  const ctx = injectSessionContext({
    db,
    phone: "5522997490852",
    runtime: { db, suppressExternalSend: true },
  });

  // 5A. Primeiro nome isolado sem data de check-in deve ser BLOQUEADO (evita vazamento LGPD para homônimo/acompanhante)
  const blockedWeak = await executeRegisteredAgentTool(
    "vincular_reserva_por_codigo",
    { canal: "airbnb", nome_titular: "Gabriel" },
    ctx
  );
  assert.equal(blockedWeak.status, "BLOQUEADO_PELA_REGRA");
  assert.equal(blockedWeak.codigo_regra_bloqueio, "DADOS_INSUFICIENTES_VINCULO_SEM_CODIGO");
  assert.equal(db.reservations[1].guestPhone, "");

  // 5B. Primeiro nome isolado mesmo com data de check-in (sem sobrenome) também deve bloquear
  const blockedSingleWord = await executeRegisteredAgentTool(
    "vincular_reserva_por_codigo",
    { canal: "airbnb", nome_titular: "Gabriel", data_checkin: checkinDate },
    ctx
  );
  assert.equal(blockedSingleWord.status, "BLOQUEADO_PELA_REGRA");
  assert.equal(blockedSingleWord.codigo_regra_bloqueio, "DADOS_INSUFICIENTES_VINCULO_SEM_CODIGO");
  assert.equal(db.reservations[1].guestPhone, "");

  // 5C. Nome completo (>= 2 tokens) + data de check-in + canal Airbnb vincula com segurança
  const res = await executeRegisteredAgentTool(
    "vincular_reserva_por_codigo",
    { canal: "airbnb", nome_titular: "Gabriel Freitas", data_checkin: checkinDate },
    ctx
  );

  assert.equal(res.status, "SUCESSO_EXECUTADO");
  assert.equal(res.dados.reserva_id, "RES-905-9227");
  assert.equal(res.dados.matched_by, "nome_e_data");
  assert.equal(db.reservations[1].guestPhone, "5522997490852");
});

test("6. Código Booking numérico localiza reserva e vincula corretamente", async () => {
  const db = makeBaseDb([
    {
      id: 1183,
      code: "RES-511-1183",
      otaReservationCode: "6021533858",
      channel: "booking",
      status: "confirmada",
      paymentStatus: "pago",
      flatId: "flat_511",
      flatNumber: "511",
      guestName: "Andréia da Costa Santos",
      guestPhone: "",
      whatsappPhone: "",
      checkinDate: new Date(Date.now() + 10 * 86400000).toISOString().slice(0, 10),
      checkoutDate: new Date(Date.now() + 13 * 86400000).toISOString().slice(0, 10),
      totalAmount: 459,
      guests: [{ index: 1, isMain: true, name: "Andréia da Costa Santos", phone: "" }],
      createdAt: new Date().toISOString(),
      auditLogs: [],
    },
  ]);

  const ctx = injectSessionContext({
    db,
    phone: "5522991234567",
    runtime: { db, suppressExternalSend: true },
  });

  const res = await executeRegisteredAgentTool(
    "vincular_reserva_por_codigo",
    { codigo_reserva: "6021533858", canal: "booking" },
    ctx
  );

  assert.equal(res.status, "SUCESSO_EXECUTADO");
  assert.equal(res.dados.reserva_id, "RES-511-1183");
  assert.equal(db.reservations[1].guestPhone, "5522991234567");
});

test("7. Channex Messages Auto-Welcome: nova reserva Airbnb sem telefone dispara automaticamente no chat da OTA com link exclusivo de Pré-Check-in", async () => {
  const checkin = new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10);
  const checkout = new Date(Date.now() + 16 * 86400000).toISOString().slice(0, 10);
  const db = {
    settings: { baseUrl: "https://corpflats.com.br" },
    flats: [{ id: "flat_511", number: "511", tags: ["Cama de Casal"] }],
    guests: [],
    reservations: [],
    wbpInbox: [],
    cleaningRequests: [],
    serproQueue: [],
  };
  setIntegrationMode(WBP_MODES.AUTO, db);
  updateChannexConfig(
    {
      environment: "staging",
      propertyId: "52ddf602-3a58-4321-81ef-851ad8df69f7",
      roomTypeId: "aae4ba41-1f20-4e59-833d-baf6f2d11220",
      roomTypes: {
        flat_queen: {
          roomTypeId: "aae4ba41-1f20-4e59-833d-baf6f2d11220",
          title: "Flat Queen",
          ratePlans: {
            sem_cafe: "404f6649-b883-4eb9-a267-54858f0a643b",
            com_cafe: "29309a55-f31d-47af-873d-dd27dd27d123",
          },
        },
        flat_twin: {
          roomTypeId: "e6eb97e9-aa06-41bd-b4a1-a38777f4de14",
          title: "Flat 2 Solteiro",
          ratePlans: {
            sem_cafe: "5baf7b38-c9d9-40a5-bdb6-5caeb4e6f3bb",
          },
        },
      },
    },
    db
  );

  const sentChannexMessages = [];
  const mockChannexClient = {
    async sendBookingMessage(bookingId, messageText) {
      sentChannexMessages.push({ bookingId, messageText });
      return { data: { id: "chx_msg_uuid_001" } };
    },
  };
  let saveCalls = 0;

  const channexBookingUuid = "094e5f08-9fde-4427-a5c0-95c5cd3ab9ca";
  const payload = {
    data: {
      id: "rev_001",
      type: "booking_revision",
      attributes: {
        booking_id: channexBookingUuid,
        ota_name: "Airbnb",
        ota_reservation_code: "HMJ3DTXN39",
        unique_id: "ABB-HMJ3DTXN39",
        status: "new",
        arrival_date: checkin,
        departure_date: checkout,
        currency: "BRL",
        amount: "245.00",
        customer: {
          name: "João Pedro",
          surname: "De Souza",
          phone: null,
          mail: null,
          country: "BR",
        },
        rooms: [
          {
            room_type_id: "aae4ba41-1f20-4e59-833d-baf6f2d11220",
            rate_plan_id: "404f6649-b883-4eb9-a267-54858f0a643b",
            checkin_date: checkin,
            checkout_date: checkout,
            amount: "245.00",
            occupancy: { adults: 2, children: 0 },
            days: { [checkin]: "122.50" },
          },
        ],
      },
    },
  };

  const res = await processIncomingOTA(payload, {
    db,
    channexClient: mockChannexClient,
    saveDatabase: () => {
      saveCalls += 1;
    },
  });

  // Aguarda microtask do envio assíncrono no chat OTA
  await new Promise((r) => setTimeout(r, 30));

  assert.equal(res.success, true, `processIncomingOTA returned: ${JSON.stringify(res)}`);
  assert.equal(res.action, "created");
  assert.equal(sentChannexMessages.length, 1);
  assert.equal(sentChannexMessages[0].bookingId, channexBookingUuid);
  assert.ok(
    sentChannexMessages[0].messageText.includes(`https://corpflats.com.br/pre-checkin/${res.code}`),
    "Mensagem no chat do Airbnb deve conter o link exclusivo do Pré-Check-in Digital"
  );
  assert.ok(sentChannexMessages[0].messageText.includes("#HMJ3DTXN39"));
  assert.ok(sentChannexMessages[0].messageText.includes("Airbnb"));

  const created = db.reservations[0];
  assert.ok(created.otaWelcomeMessageSentAt, "Deve marcar timestamp de envio para idempotência");
  assert.equal(created.otaWelcomeMessageId, "chx_msg_uuid_001");
  assert.ok(saveCalls >= 1);
  assert.ok(
    created.auditLogs.some((l) => l.action === "OTA_WELCOME_CHAT_SENT"),
    "Deve registrar log de auditoria OTA_WELCOME_CHAT_SENT"
  );

  // Cenário 8 — Idempotência rigorosa: 2ª tentativa para o mesmo bookingId não duplica
  const secondTry = await sendOtaWelcomeMessageViaChannex({
    db,
    reservations: [created],
    channexBookingId: channexBookingUuid,
    channexClient: mockChannexClient,
  });
  assert.equal(secondTry.sent, false);
  assert.equal(secondTry.skipped, true);
  assert.equal(secondTry.reason, "already_sent");
  assert.equal(sentChannexMessages.length, 1, "Não pode disparar segunda mensagem duplicada");
});

test("8. Channex Messages Multi-Quarto gera 1 única mensagem consolidada com os 2 links de Pré-Check-in", () => {
  const msg = buildOtaWelcomeChatMessage(
    [
      {
        code: "RES-511-1001",
        otaReservationCode: "6021533858",
        channel: "booking",
        guestName: "Carlos Silva",
        checkinDate: "2027-01-10",
        checkoutDate: "2027-01-12",
      },
      {
        code: "RES-512-1002",
        otaReservationCode: "6021533858",
        channel: "booking",
        guestName: "Carlos Silva",
        checkinDate: "2027-01-10",
        checkoutDate: "2027-01-12",
      },
    ],
    { baseUrl: "https://corpflats.com.br" }
  );

  assert.ok(msg.includes("https://corpflats.com.br/pre-checkin/RES-511-1001"));
  assert.ok(msg.includes("https://corpflats.com.br/pre-checkin/RES-512-1002"));
  assert.ok(msg.includes("Booking.com #6021533858"));
});

test("9. Falha temporária na Channex Messages API registra erro sem quebrar a reserva", async () => {
  const resObj = {
    code: "RES-905-9227",
    channexBookingId: "b1738064-f223-4fdc-bfa9-70cae7ae9472",
    otaReservationCode: "HMMSCN8E3Y",
    channel: "airbnb",
    guestName: "Gabriel Freitas",
    checkinDate: "2027-02-01",
    checkoutDate: "2027-02-05",
    auditLogs: [],
  };
  const failingClient = {
    async sendBookingMessage() {
      throw new Error("Channex 503 temporary error");
    },
  };

  const out = await sendOtaWelcomeMessageViaChannex({
    db: { settings: { baseUrl: "https://corpflats.com.br" }, reservations: [resObj] },
    reservations: [resObj],
    channexBookingId: resObj.channexBookingId,
    channexClient: failingClient,
  });

  assert.equal(out.sent, false);
  assert.ok(out.error.includes("503"));
  assert.equal(resObj.otaWelcomeMessageSentAt, undefined);
  assert.ok(resObj.otaWelcomeMessageError.includes("503"));
  assert.ok(resObj.auditLogs.some((l) => l.action === "OTA_WELCOME_CHAT_FAILED"));
});
