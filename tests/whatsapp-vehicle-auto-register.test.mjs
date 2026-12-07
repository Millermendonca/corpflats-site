import assert from "node:assert/strict";
import {
  processAiInboundMessage,
  resolveInboundMediaForGemini,
  shouldEvaluatePausedVehicleCapture,
  hasExplicitVehiclePlate,
  extractExplicitVehiclePlateFromText,
  enforceVehicleAndReservationTruthfulnessGuard,
  reprocessRetroactiveVehicleForReservation
} from "../artifacts/api-server/whatsapp-ai-service.mjs";
import {
  injectSessionContext,
  buildContextoSessaoJson,
  atualizarDadosHospedeTool,
  consultarDetalhesReservaTool,
  normalizeAndValidateVehiclePlate,
  addDaysIso
} from "../artifacts/api-server/agent-architecture.mjs";
import {
  renderGarageAuthorizationEmail,
  isReservationForFuture
} from "../artifacts/api-server/mail-service.mjs";
import { extractIncomingMessageInfo } from "../artifacts/api-server/zapi-service.mjs";

const todayIso = new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
const tomorrowIso = addDaysIso(todayIso, 1);
const futureCheckinIso = addDaysIso(todayIso, 5);
const futureCheckoutIso = addDaysIso(todayIso, 7);

function createMockGarageTrigger(sentEmails) {
  return function mockTriggerGarageEmailNotification(db, saveDatabase, reservation, vehicleInput = null, options = {}) {
    if (!reservation) return null;
    const vehicle = vehicleInput || reservation.vehicle;
    if (!vehicle || !vehicle.plate) return null;
    const cleanPlate = String(vehicle.plate).toUpperCase().trim();
    if (!cleanPlate) return null;

    if (isReservationForFuture(reservation) && !options.forceImmediate) {
      if (typeof saveDatabase === "function") saveDatabase();
      return {
        success: true,
        deferred: true,
        reason: "future_reservation",
        plate: cleanPlate,
        checkinDate: reservation.checkinDate
      };
    }

    const sig = ["plate", "brand", "model", "color"]
      .map(k => String(vehicle[k] || "").trim().toUpperCase())
      .join("|");
    const lastSig = reservation.vehicle?.lastNotifiedSignature || "";
    const force = Boolean(options.force || options.retriggerIfAlreadySent);
    if (!force && reservation.vehicle?.garageNotifiedAt && lastSig === sig) {
      return null;
    }

    const garageEmail = db.settings?.garageEmail || "promenadesoho@pfbestacionamentos.com.br";
    const { subject, bodyHtml } = renderGarageAuthorizationEmail({
      reservation,
      flat: { number: reservation.flatNumber },
      vehicle,
      settings: db.settings
    });

    sentEmails.push({
      recipient: garageEmail,
      subject,
      bodyHtml,
      plate: cleanPlate,
      trigger: options.trigger || "garage_authorization",
      retriggerReception: Boolean(options.retriggerReceptionIfAlreadyNotified)
    });

    if (!db.garageAuthorizations) db.garageAuthorizations = [];
    const authRecord = {
      id: Date.now() + sentEmails.length,
      plate: cleanPlate,
      brand: vehicle.brand || "",
      model: vehicle.model || "",
      color: vehicle.color || "",
      guestName: reservation.guestName,
      flatNumber: String(reservation.flatNumber),
      checkinDate: reservation.checkinDate,
      checkoutDate: reservation.checkoutDate,
      recipientEmail: garageEmail,
      status: "autorizado",
      reservationCode: reservation.code
    };
    db.garageAuthorizations.unshift(authRecord);
    reservation.vehicle.garageNotifiedAt = new Date().toISOString();
    reservation.vehicle.lastNotifiedPlate = cleanPlate;
    reservation.vehicle.lastNotifiedSignature = sig;
    if (typeof saveDatabase === "function") saveDatabase();
    return { success: true, authRecord };
  };
}

function createBaseDb() {
  return {
    settings: {
      baseUrl: "https://corpflats.com.br",
      garageEmail: "promenadesoho@pfbestacionamentos.com.br"
    },
    zapiConfig: {
      aiAgent: {
        enabled: true,
        testMode: false,
        mode: "autonomous",
        agentName: "Sofia",
        responseDelaySeconds: 0
      },
      channels: {
        ai_agent: { enabled: true, testMode: false },
        guest_schedule: { enabled: true, testMode: false }
      }
    },
    botActionsSettings: {
      apiActionsEnabled: true,
      allowedActions: { atualizar_dados_hospede: true }
    },
    flats: [
      { id: 1, number: "113", isActive: true },
      { id: 2, number: "205", isActive: true }
    ],
    guests: [],
    guestAccounts: [],
    reservations: [],
    garageAuthorizations: [],
    whatsappConversations: [],
    unmetDemands: []
  };
}

async function runTests() {
  console.log("=== Teste Pontual: Cadastro Automático de Veículo no WhatsApp + Gatilho Garagem ===");

  // 1. Validação determinística de placas
  assert.equal(normalizeAndValidateVehiclePlate("rja-4b12").valid, true);
  assert.equal(normalizeAndValidateVehiclePlate("rja-4b12").normalized, "RJA4B12");
  assert.equal(normalizeAndValidateVehiclePlate("ABC 1234").valid, true);
  assert.equal(normalizeAndValidateVehiclePlate("123").valid, false);
  assert.equal(normalizeAndValidateVehiclePlate("RES-113").valid, false);
  console.log("[PASS] 1. Validação determinística de formato de placa (Mercosul / padrão / bloqueio de placa inválida)");

  // 2. Sofia ativa + estadia hoje (envio imediato para garagem + zero unmetDemand + sync preCheckinDrafts)
  {
    const db = createBaseDb();
    const sentEmails = [];
    const sentWhatsApp = [];
    globalThis.triggerGarageEmailNotification = createMockGarageTrigger(sentEmails);

    db.reservations.push({
      id: 101,
      code: "RES-113-0101",
      flatId: 1,
      flatNumber: "113",
      guestName: "Carlos Mendes",
      guestPhone: "5521999112233",
      checkinDate: todayIso,
      checkoutDate: tomorrowIso,
      status: "confirmada",
      paymentStatus: "pago_total",
      totalAmount: 307,
      paidAmount: 307,
      guests: [{ name: "Carlos Mendes", phone: "5521999112233" }],
      preCheckinDrafts: { "1": {} }
    });

    const res = await processAiInboundMessage({
      db,
      incomingInfo: {
        fromMe: false,
        isGroup: false,
        senderName: "Carlos Mendes",
        text: "Oi! Meu carro é um Toyota Corolla Prata, placa RJA-4B12",
        type: "text"
      },
      cleanTarget: "5521999112233",
      saveDatabase: () => {},
      createNotification: () => {},
      sendZapiMessage: async (_cfg, payload) => {
        sentWhatsApp.push(payload);
        return { success: true, messageId: "wamid_1" };
      },
      appendMessageFn: (targetDb, msg) => {
        let c = targetDb.whatsappConversations.find(x => x.phone === msg.phone);
        if (!c) {
          c = { id: "c1", phone: msg.phone, messages: [] };
          targetDb.whatsappConversations.push(c);
        }
        c.messages.push(msg);
        return c;
      },
      aiClientMock: {
        callGeminiAi: async () => ({
          ok: true,
          model: "gemini-3.8-flash",
          functionCall: {
            name: "atualizar_dados_hospede",
            args: {
              placa_veiculo: "RJA-4B12",
              marca_veiculo: "Toyota",
              modelo_veiculo: "Corolla",
              cor_veiculo: "Prata"
            }
          },
          text: "Prontinho, Carlos! Já cadastrei o seu veículo (*Toyota Corolla Prata — Placa RJA4B12*) no *Flat 113* e enviei a liberação para a garagem! 🚗✅"
        })
      }
    });

    assert.equal(res.handled, true);
    assert.equal(db.unmetDemands.length, 0, "Não deve gerar unmetDemand para garagem_veiculo");
    assert.equal(db.reservations[0].vehicle?.plate, "RJA4B12");
    assert.equal(db.reservations[0].vehicle?.model, "Corolla");
    assert.equal(db.reservations[0].guests[0].vehicle?.plate, "RJA4B12");
    assert.equal(db.reservations[0].preCheckinDrafts["1"].vehiclePlate, "RJA4B12");
    assert.equal(sentEmails.length, 1);
    assert.equal(sentEmails[0].recipient, "promenadesoho@pfbestacionamentos.com.br");
    assert.equal(sentEmails[0].plate, "RJA4B12");
    assert.equal(db.garageAuthorizations.length, 1);
    assert.equal(sentWhatsApp.length, 1);
    console.log("[PASS] 2. Sofia ativa em check-in hoje: cadastra na reserva/rascunho, dispara e-mail para garagem e não gera unmetDemand");
  }

  // 3. Só placa -> dispara na hora e pede complemento -> complemento atualiza e reenvia; + 2º carro bloqueia; + troca de placa substitui
  {
    const db = createBaseDb();
    const sentEmails = [];
    const mockTrigger = createMockGarageTrigger(sentEmails);
    globalThis.triggerGarageEmailNotification = mockTrigger;

    const resObj = {
      id: 102,
      code: "RES-113-0102",
      flatId: 1,
      flatNumber: "113",
      guestName: "Ana Paula",
      guestPhone: "5521988776655",
      checkinDate: todayIso,
      checkoutDate: tomorrowIso,
      status: "confirmada",
      paymentStatus: "pago_total",
      guests: [{ name: "Ana Paula", phone: "5521988776655" }]
    };
    db.reservations.push(resObj);
    const conv = { id: "c2", phone: "5521988776655", messages: [] };

    // 3a: Apenas placa (sem modelo/cor) -> já dispara para garagem e aponta campos opcionais faltantes
    let ctx = injectSessionContext({
      db,
      phone: "5521988776655",
      runtime: { db, conversation: conv, triggerGarageEmailNotification: mockTrigger }
    });
    let r1 = await atualizarDadosHospedeTool.execute({ placa_veiculo: "TZN5A80" }, ctx);
    assert.equal(r1.status, "SUCESSO_EXECUTADO");
    assert.equal(sentEmails.length, 1);
    assert.deepEqual(r1.dados.campos_opcionais_faltantes_veiculo, ["modelo", "cor"]);

    // 3b: Complemento no turno seguinte apenas com marca/modelo/cor (sem repetir placa) -> complementa TZN5A80 e reenvia à garagem
    ctx = injectSessionContext({
      db,
      phone: "5521988776655",
      runtime: { db, conversation: conv, triggerGarageEmailNotification: mockTrigger }
    });
    let r2 = await atualizarDadosHospedeTool.execute(
      { marca_veiculo: "Jeep", modelo_veiculo: "Compass", cor_veiculo: "Branco" },
      ctx
    );
    assert.equal(r2.status, "SUCESSO_EXECUTADO");
    assert.equal(resObj.vehicle.plate, "TZN5A80");
    assert.equal(resObj.vehicle.model, "Compass");
    assert.equal(resObj.vehicle.color, "Branco");
    assert.equal(sentEmails.length, 2, "Deve reenviar atualização à garagem quando modelo/cor são adicionados");

    // 3c: Pedido explícito de 2º veículo simultâneo -> bloqueia com LIMITE_UMA_VAGA_POR_FLAT
    ctx = injectSessionContext({
      db,
      phone: "5521988776655",
      runtime: { db, conversation: conv, triggerGarageEmailNotification: mockTrigger }
    });
    let r3 = await atualizarDadosHospedeTool.execute(
      { placa_veiculo: "KXY9C11", modelo_veiculo: "Onix", segundo_veiculo_adicional: true },
      ctx
    );
    assert.equal(r3.status, "BLOQUEADO_PELA_REGRA");
    assert.equal(r3.codigo_regra_bloqueio, "LIMITE_UMA_VAGA_POR_FLAT");
    assert.equal(resObj.vehicle.plate, "TZN5A80", "Não deve sobrescrever quando bloqueado por 2º carro");

    // 3d: Substituição de veículo (troca de carro) -> substitui direto e reenvia
    let r4 = await atualizarDadosHospedeTool.execute(
      { placa_veiculo: "KXY9C11", marca_veiculo: "Chevrolet", modelo_veiculo: "Onix", cor_veiculo: "Preto" },
      ctx
    );
    assert.equal(r4.status, "SUCESSO_EXECUTADO");
    assert.equal(r4.dados.placa_substituida, "TZN5A80");
    assert.equal(resObj.vehicle.plate, "KXY9C11");
    assert.equal(sentEmails.length, 3);
    console.log("[PASS] 3. Placa isolada + complemento multi-turn + bloqueio de 2º carro + substituição de placa");
  }

  // 4. Rascunho sem placa -> placa no turno seguinte + Reserva futura (retenção até manhã do check-in)
  {
    const db = createBaseDb();
    const sentEmails = [];
    const mockTrigger = createMockGarageTrigger(sentEmails);
    globalThis.triggerGarageEmailNotification = mockTrigger;

    const futRes = {
      id: 103,
      code: "RES-205-0103",
      flatId: 2,
      flatNumber: "205",
      guestName: "Marcos Silva",
      guestPhone: "5522999001122",
      checkinDate: futureCheckinIso,
      checkoutDate: futureCheckoutIso,
      status: "confirmada",
      paymentStatus: "pago_total"
    };
    db.reservations.push(futRes);
    const conv = { id: "c3", phone: "5522999001122", messages: [] };

    // Envia apenas modelo e cor sem placa
    let ctx = injectSessionContext({
      db,
      phone: "5522999001122",
      runtime: { db, conversation: conv, triggerGarageEmailNotification: mockTrigger }
    });
    let rDraft = await atualizarDadosHospedeTool.execute({ modelo_veiculo: "Nivus", cor_veiculo: "Cinza" }, ctx);
    assert.equal(rDraft.status, "SUCESSO_EXECUTADO");
    assert.equal(rDraft.dados.aguardando_placa, true);
    assert.equal(sentEmails.length, 0);

    // Envia apenas a placa na mensagem seguinte -> mescla com Nivus Cinza e retém e-mail para o dia do check-in
    ctx = injectSessionContext({
      db,
      phone: "5522999001122",
      runtime: { db, conversation: conv, triggerGarageEmailNotification: mockTrigger }
    });
    let rFinal = await atualizarDadosHospedeTool.execute({ placa_veiculo: "BRA2E19" }, ctx);
    assert.equal(rFinal.status, "SUCESSO_EXECUTADO");
    assert.equal(futRes.vehicle.plate, "BRA2E19");
    assert.equal(futRes.vehicle.model, "Nivus");
    assert.equal(futRes.vehicle.color, "Cinza");
    assert.equal(rFinal.dados.garagem_status?.deferred, true);
    assert.equal(rFinal.dados.garagem_status?.reason, "future_reservation");
    assert.equal(sentEmails.length, 0, "Reserva futura retém o e-mail para as 07h do dia do check-in");
    console.log("[PASS] 4. Rascunho parcial (modelo/cor sem placa) + mesclagem automática + retenção em reserva futura");
  }

  // 5. Solicitante com Pacote Multi-Flat (desambiguação antes de gravar + gravação no flat escolhido)
  {
    const db = createBaseDb();
    const sentEmails = [];
    const mockTrigger = createMockGarageTrigger(sentEmails);
    globalThis.triggerGarageEmailNotification = mockTrigger;

    db.reservations.push(
      {
        id: 201,
        code: "RES-113-0201",
        packageCode: "PKG-CORP01",
        isPackagePrimary: true,
        flatId: 1,
        flatNumber: "113",
        guestName: "João Oliveira",
        guestPhone: "5521977771111",
        requesterPhone: "5511966660000",
        requesterInfo: { name: "RH Empresa", whatsapp: "5511966660000" },
        checkinDate: todayIso,
        checkoutDate: tomorrowIso,
        status: "confirmada",
        paymentStatus: "pago_total"
      },
      {
        id: 202,
        code: "RES-205-0202",
        packageCode: "PKG-CORP01",
        flatId: 2,
        flatNumber: "205",
        guestName: "Maria Fernanda",
        guestPhone: "5521977772222",
        requesterPhone: "5511966660000",
        requesterInfo: { name: "RH Empresa", whatsapp: "5511966660000" },
        checkinDate: todayIso,
        checkoutDate: tomorrowIso,
        status: "confirmada",
        paymentStatus: "pago_total"
      }
    );
    const conv = { id: "c_pkg", phone: "5511966660000", messages: [] };

    // Turno 1: Solicitante manda veículo sem dizer qual flat -> AMBIGUIDADE_RESERVA_ALVO + guarda rascunho
    let ctx = injectSessionContext({
      db,
      phone: "5511966660000",
      runtime: { db, conversation: conv, triggerGarageEmailNotification: mockTrigger }
    });
    let rAmbig = await atualizarDadosHospedeTool.execute(
      { placa_veiculo: "QWE4R56", modelo_veiculo: "HB20", cor_veiculo: "Prata" },
      ctx
    );
    assert.equal(rAmbig.status, "BLOQUEADO_PELA_REGRA");
    assert.equal(rAmbig.codigo_regra_bloqueio, "AMBIGUIDADE_RESERVA_ALVO");
    assert.equal(sentEmails.length, 0);

    // Turno 2: Solicitante responde apenas o flat alvo ("205") -> resgata rascunho QWE4R56 e grava no Flat 205!
    ctx = injectSessionContext({
      db,
      phone: "5511966660000",
      runtime: { db, conversation: conv, triggerGarageEmailNotification: mockTrigger }
    });
    let rTarget = await atualizarDadosHospedeTool.execute({ codigo_reserva_alvo: "205" }, ctx);
    assert.equal(rTarget.status, "SUCESSO_EXECUTADO");
    assert.equal(db.reservations[0].vehicle, undefined);
    assert.equal(db.reservations[1].vehicle?.plate, "QWE4R56");
    assert.equal(sentEmails.length, 1);
    assert.match(sentEmails[0].subject, /Flat 205/);
    console.log("[PASS] 5. Pacote Multi-Flat: desambigua antes de gravar e vincula ao flat correto no turno seguinte");
  }

  // 6. Conversa com IA Pausada / Operador Humano (aiPaused: true) + Mídia Multimodal (Foto/Print e Áudio)
  {
    const db = createBaseDb();
    const sentEmails = [];
    const sentWhatsApp = [];
    const mockTrigger = createMockGarageTrigger(sentEmails);
    globalThis.triggerGarageEmailNotification = mockTrigger;

    db.reservations.push({
      id: 301,
      code: "RES-113-0301",
      flatId: 1,
      flatNumber: "113",
      guestName: "Roberto Alves",
      guestPhone: "5521955554444",
      checkinDate: todayIso,
      checkoutDate: tomorrowIso,
      status: "confirmada",
      paymentStatus: "pago_total"
    });

    const conv = {
      id: "conv_paused_1",
      phone: "5521955554444",
      name: "Roberto Alves",
      aiPaused: true,
      aiPausedAt: new Date().toISOString(),
      aiPausedReason: "operator_manual_reply",
      messages: [
        { fromMe: true, senderName: "Você (CorpFlats)", text: "Boa tarde Roberto! Vai vir de carro? Me manda foto ou placa." }
      ]
    };
    db.whatsappConversations.push(conv);

    // Verifica extração do webhook Z-API com imagem base64 e conversão multimodal para Gemini Interactions API
    const fakePngBase64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
    const parsedZapi = extractIncomingMessageInfo({
      phone: "5521955554444",
      fromMe: false,
      senderName: "Roberto Alves",
      image: {
        base64: `data:image/png;base64,${fakePngBase64}`,
        mimeType: "image/png"
      }
    });
    assert.equal(parsedZapi.type, "image");
    assert.equal(parsedZapi.text, "[image]");

    const mediaBlocks = await resolveInboundMediaForGemini(parsedZapi);
    assert.equal(mediaBlocks.length, 1);
    assert.equal(mediaBlocks[0].type, "image");
    assert.equal(mediaBlocks[0].mime_type, "image/png");
    assert.equal(mediaBlocks[0].data, fakePngBase64);

    let capturedMediaInMock = null;
    const pausedRes = await processAiInboundMessage({
      db,
      incomingInfo: parsedZapi,
      cleanTarget: "5521955554444",
      saveDatabase: () => {},
      createNotification: () => {},
      sendZapiMessage: async (_cfg, payload) => {
        sentWhatsApp.push(payload);
        return { success: true, messageId: "wamid_paused_veh" };
      },
      appendMessageFn: (_targetDb, msg) => {
        conv.messages.push(msg);
        return conv;
      },
      aiClientMock: {
        callGeminiAi: async (callArgs) => {
          capturedMediaInMock = callArgs.mediaContentBlocks;
          return {
            ok: true,
            model: "gemini-3.8-flash",
            functionCall: {
              name: "atualizar_dados_hospede",
              args: {
                placa_veiculo: "LSN8J44",
                marca_veiculo: "Hyundai",
                modelo_veiculo: "Creta",
                cor_veiculo: "Branco"
              }
            },
            text: ""
          };
        }
      }
    });

    assert.equal(pausedRes.handled, true);
    assert.equal(pausedRes.autoVehicleCapturedInPausedChat, true);
    assert.equal(pausedRes.aiPausedPreserved, true);
    assert.equal(conv.aiPaused, true, "A conversa DEVE permanecer com aiPaused = true após confirmar o veículo");
    assert.equal(capturedMediaInMock?.length, 1);
    assert.equal(db.reservations[0].vehicle?.plate, "LSN8J44");
    assert.equal(sentEmails.length, 1);
    assert.equal(sentWhatsApp.length, 1);
    assert.match(sentWhatsApp[0].message, /LSN8J44/);

    // 6b: Mensagem comum na mesma conversa pausada (ex.: "valeu, daqui a pouco chego") NÃO atravessa o operador
    const nonVehRes = await processAiInboundMessage({
      db,
      incomingInfo: {
        fromMe: false,
        isGroup: false,
        senderName: "Roberto Alves",
        text: "Perfeito, obrigado! Daqui a pouco estou chegando",
        type: "text"
      },
      cleanTarget: "5521955554444",
      saveDatabase: () => {},
      createNotification: () => {},
      sendZapiMessage: async (_cfg, payload) => {
        sentWhatsApp.push(payload);
        return { success: true };
      },
      appendMessageFn: (_targetDb, msg) => {
        conv.messages.push(msg);
        return conv;
      },
      aiClientMock: {
        callGeminiAi: async () => ({
          ok: true,
          model: "gemini-3.5-flash-lite",
          text: "NO_VEHICLE_ACTION"
        })
      }
    });
    assert.equal(nonVehRes.skipped, true);
    assert.equal(nonVehRes.reason, "conversation_ai_paused");
    assert.equal(sentWhatsApp.length, 1, "Não deve enviar mensagem quando não houver dados de veículo em conversa pausada");
    console.log("[PASS] 6. Conversa com IA pausada + foto/mídia multimodal: cadastra, dispara garagem, confirma no WhatsApp e preserva aiPaused=true");
  }

  // 7. Regressão #INS-071: Solicitante com reserva histórica status="completed"/checkoutDone + 1 reserva ativa NÃO gera falsa ambiguidade,
  //    modo "copilot" NÃO dispara WhatsApp autônomo ao hóspede, e conversa pausada sem reserva ativa não aciona Gemini
  {
    const db = createBaseDb();
    const sentEmails = [];
    const sentWhatsApp = [];
    const mockTrigger = createMockGarageTrigger(sentEmails);
    globalThis.triggerGarageEmailNotification = mockTrigger;

    const pastCheckoutIso = addDaysIso(todayIso, -5);
    const pastCheckinIso = addDaysIso(todayIso, -7);

    db.reservations.push(
      {
        id: 701,
        code: "RES-113-OLD",
        flatId: 1,
        flatNumber: "113",
        guestName: "Hóspede Antigo",
        guestPhone: "5521977770001",
        requesterPhone: "5511944440000",
        requesterInfo: { name: "Gestor Frota", whatsapp: "5511944440000" },
        checkinDate: pastCheckinIso,
        checkoutDate: pastCheckoutIso,
        status: "completed",
        checkoutDone: true,
        paymentStatus: "pago_total"
      },
      {
        id: 702,
        code: "RES-205-ACTIVE",
        flatId: 2,
        flatNumber: "205",
        guestName: "Hóspede Atual",
        guestPhone: "5521977770002",
        requesterPhone: "5511944440000",
        requesterInfo: { name: "Gestor Frota", whatsapp: "5511944440000" },
        checkinDate: todayIso,
        checkoutDate: tomorrowIso,
        status: "confirmada",
        paymentStatus: "pago_total"
      }
    );

    const convReq = { id: "c_req_completed", phone: "5511944440000", messages: [] };
    const ctxReq = injectSessionContext({
      db,
      phone: "5511944440000",
      runtime: { db, conversation: convReq, triggerGarageEmailNotification: mockTrigger }
    });
    const resCompletedGuard = await atualizarDadosHospedeTool.execute(
      { placa_veiculo: "KRT7F88", modelo_veiculo: "Fastback", cor_veiculo: "Cinza" },
      ctxReq
    );
    assert.equal(resCompletedGuard.status, "SUCESSO_EXECUTADO", "Reserva antiga completed não deve bloquear como ambiguidade");
    assert.equal(db.reservations[1].vehicle?.plate, "KRT7F88");
    assert.equal(db.reservations[0].vehicle, undefined);

    // 7b: Modo copilot cadastra silenciosamente + gera sugestão para o operador, SEM enviar WhatsApp autônomo
    db.zapiConfig.aiAgent.mode = "copilot";
    const convCopilot = { id: "c_copilot", phone: "5521977770002", messages: [] };
    db.whatsappConversations.push(convCopilot);

    const copilotRes = await processAiInboundMessage({
      db,
      incomingInfo: {
        fromMe: false,
        isGroup: false,
        senderName: "Hóspede Atual",
        text: "Troquei de carro, agora é um Polo Branco placa MNB3C21",
        type: "text"
      },
      cleanTarget: "5521977770002",
      saveDatabase: () => {},
      createNotification: () => {},
      sendZapiMessage: async (_cfg, payload) => {
        sentWhatsApp.push(payload);
        return { success: true };
      },
      appendMessageFn: (_targetDb, msg) => {
        convCopilot.messages.push(msg);
        return convCopilot;
      },
      aiClientMock: {
        callGeminiAi: async (params) => {
          const fnRes = await atualizarDadosHospedeTool.execute(
            { placa_veiculo: "MNB3C21", modelo_veiculo: "Polo", cor_veiculo: "Branco" },
            params.guestContext.contextoSessao
          );
          return {
            ok: true,
            model: "gemini-3.5-flash-lite",
            functionCall: {
              name: "atualizar_dados_hospede",
              args: { placa_veiculo: "MNB3C21", modelo_veiculo: "Polo", cor_veiculo: "Branco" }
            },
            functionResult: fnRes,
            text: "Atualizei sua placa para MNB3C21!"
          };
        }
      }
    });
    assert.equal(copilotRes.skipped, true);
    assert.equal(copilotRes.reason, "mode_copilot_only");
    assert.equal(copilotRes.silentVehicleCaptured, true);
    assert.equal(db.reservations[1].vehicle?.plate, "MNB3C21", "Deve atualizar veículo silenciosamente");
    assert.equal(sentWhatsApp.length, 0, "Modo copilot jamais deve enviar WhatsApp autônomo ao hóspede");
    assert.ok(convCopilot.copilotSuggestion?.text, "Deve deixar sugestão pronta para o operador no Copiloto");

    // 7c: Conversa pausada de contato sem reserva ativa NÃO aciona Gemini
    db.zapiConfig.aiAgent.mode = "autonomous";
    let geminiCallsForLead = 0;
    const convLeadPaused = { id: "c_lead_paused", phone: "5521900009999", aiPaused: true, messages: [] };
    db.whatsappConversations.push(convLeadPaused);
    const leadPausedRes = await processAiInboundMessage({
      db,
      incomingInfo: {
        fromMe: false,
        isGroup: false,
        senderName: "Fornecedor Lavanderia",
        text: "Bom dia, entregamos as toalhas na portaria",
        type: "text"
      },
      cleanTarget: "5521900009999",
      saveDatabase: () => {},
      createNotification: () => {},
      sendZapiMessage: async () => ({ success: true }),
      appendMessageFn: () => convLeadPaused,
      aiClientMock: {
        callGeminiAi: async () => {
          geminiCallsForLead++;
          return { ok: true, text: "NO_VEHICLE_ACTION" };
        }
      }
    });
    assert.equal(leadPausedRes.skipped, true);
    assert.equal(leadPausedRes.reason, "conversation_ai_paused");
    assert.equal(geminiCallsForLead, 0, "Contato sem reserva ativa em conversa pausada não deve acionar Gemini");
    console.log("[PASS] 7. Regressão #INS-071: filtro status=completed, modo copilot sem disparo autônomo e zero chamadas Gemini sem estadia ativa");
  }

  // 8. Sofia DESATIVADA (aiAgent.enabled=false e channels.ai_agent.enabled=false):
  //    - Mensagens comuns consomem 0 chamadas Gemini e retornam ai_disabled
  //    - Mensagem com dados de veículo cadastra na reserva/CRM, dispara garagem e confirma via WhatsApp (canal guest_schedule)
  //    - Mesmo se a síntese textual do Gemini falhar pós-tool (ok: false), confirmação determinística é enviada
  {
    const db = createBaseDb();
    db.zapiConfig.aiAgent.enabled = false;
    db.zapiConfig.channels.ai_agent.enabled = false;
    const sentEmails = [];
    const sentWhatsApp = [];
    const mockTrigger = createMockGarageTrigger(sentEmails);
    globalThis.triggerGarageEmailNotification = mockTrigger;

    db.reservations.push({
      id: 801,
      code: "RES-113-0801",
      flatId: 1,
      flatNumber: "113",
      guestName: "Fernanda Costa",
      guestPhone: "5522991234567",
      checkinDate: todayIso,
      checkoutDate: tomorrowIso,
      status: "confirmada",
      paymentStatus: "pago_total",
      guests: [{ name: "Fernanda Costa", phone: "5522991234567" }],
      preCheckinDrafts: { "1": {} }
    });
    const convDisabled = {
      id: "conv_disabled_1",
      phone: "5522991234567",
      name: "Fernanda Costa",
      messages: [
        { fromMe: true, senderName: "Sistema", text: "Olá Fernanda! Acesse o portal com instruções de Wi-Fi, recepção 24h e estacionamento gratuito." }
      ]
    };
    db.whatsappConversations.push(convDisabled);

    let geminiCallsDisabled = 0;
    const commonMsgs = [
      { text: "Bom dia!", type: "text" },
      { text: "Qual a senha do wi-fi?", type: "text" },
      { text: "Obrigado!", type: "text" },
      { text: "Chego às 16h", type: "text" },
      { text: "Segue comprovante pix", caption: "Segue comprovante pix", type: "image", mediaUrl: "https://ex.com/pix.jpg" },
      { text: "[sticker]", type: "sticker", mediaUrl: "https://ex.com/st.webp" }
    ];
    for (const msg of commonMsgs) {
      const r = await processAiInboundMessage({
        db,
        incomingInfo: { fromMe: false, isGroup: false, senderName: "Fernanda Costa", ...msg },
        cleanTarget: "5522991234567",
        saveDatabase: () => {},
        createNotification: () => {},
        sendZapiMessage: async (_cfg, payload) => {
          sentWhatsApp.push(payload);
          return { success: true };
        },
        appendMessageFn: () => convDisabled,
        aiClientMock: {
          callGeminiAi: async () => {
            geminiCallsDisabled++;
            return { ok: true, text: "NO_VEHICLE_ACTION" };
          }
        }
      });
      assert.equal(r.skipped, true, `Msg comum "${msg.text}" deve ser pulada com Sofia desativada`);
      assert.equal(r.reason, "ai_disabled");
    }
    assert.equal(geminiCallsDisabled, 0, "Mensagens comuns com Sofia desativada devem fazer ZERO chamadas Gemini");
    assert.equal(sentWhatsApp.length, 0);

    // 8b: Envio real de veículo com placa espaçada + falha na síntese textual pós-tool -> ainda salva e confirma no WhatsApp!
    const vehDisabledRes = await processAiInboundMessage({
      db,
      incomingInfo: {
        fromMe: false,
        isGroup: false,
        senderName: "Fernanda Costa",
        text: "Oi, meu carro é um Nissan Kicks Cinza, placa RJA - 4B12",
        type: "text"
      },
      cleanTarget: "5522991234567",
      saveDatabase: () => {},
      createNotification: () => {},
      sendZapiMessage: async (_cfg, payload) => {
        sentWhatsApp.push(payload);
        return { success: true, messageId: "wamid_disabled_veh" };
      },
      appendMessageFn: (_targetDb, msg) => {
        convDisabled.messages.push(msg);
        return convDisabled;
      },
      aiClientMock: {
        callGeminiAi: async (params) => {
          geminiCallsDisabled++;
          const fnRes = await atualizarDadosHospedeTool.execute(
            { placa_veiculo: "RJA - 4B12", marca_veiculo: "Nissan", modelo_veiculo: "Kicks", cor_veiculo: "Cinza" },
            params.guestContext.contextoSessao
          );
          // Simula falha da 2ª etapa de síntese textual após tool executada com sucesso
          return {
            ok: false,
            error: "Falha simulada na síntese pós-ferramenta",
            functionCall: {
              name: "atualizar_dados_hospede",
              args: { placa_veiculo: "RJA - 4B12", marca_veiculo: "Nissan", modelo_veiculo: "Kicks", cor_veiculo: "Cinza" }
            },
            functionResult: fnRes,
            text: ""
          };
        }
      }
    });

    assert.equal(geminiCallsDisabled, 1, "Deve acionar Gemini apenas 1x para a mensagem de veículo");
    assert.equal(vehDisabledRes.handled, true, "Captura de veículo deve funcionar com Sofia desativada");
    assert.equal(db.reservations[0].vehicle?.plate, "RJA4B12");
    assert.equal(db.reservations[0].vehicle?.model, "Kicks");
    assert.equal(db.reservations[0].guests[0].vehicle?.plate, "RJA4B12");
    assert.equal(db.reservations[0].preCheckinDrafts["1"].vehiclePlate, "RJA4B12");
    assert.equal(sentEmails.length, 1, "Deve disparar e-mail de liberação para a garagem");
    assert.equal(sentWhatsApp.length, 1, "Deve enviar confirmação no WhatsApp via fallback determinístico");
    assert.equal(sentWhatsApp[0].channelId, "guest_schedule");
    assert.match(sentWhatsApp[0].message, /RJA4B12/);
    console.log("[PASS] 8. Sofia DESATIVADA: 0 chamadas Gemini em msgs comuns + captura, salva, libera garagem e confirma veículo (mesmo com falha na síntese textual)");
  }

  // 9. Sofia em MODO DE TESTE (ai_agent.testMode=true):
  //    - Hóspede real fora da whitelist com msg comum -> 0 Gemini, test_mode_not_allowed
  //    - Hóspede real fora da whitelist com placa -> captura, salva e confirma via WhatsApp
  {
    const db = createBaseDb();
    db.zapiConfig.aiAgent.enabled = true;
    db.zapiConfig.aiAgent.testMode = true;
    db.zapiConfig.channels.ai_agent.enabled = true;
    db.zapiConfig.channels.ai_agent.testMode = true;
    db.zapiConfig.channels.ai_agent.whitelist = ["22998505276"];
    const sentEmails = [];
    const sentWhatsApp = [];
    globalThis.triggerGarageEmailNotification = createMockGarageTrigger(sentEmails);

    db.reservations.push({
      id: 901,
      code: "RES-205-0901",
      flatId: 2,
      flatNumber: "205",
      guestName: "Lucas Pereira",
      guestPhone: "5521981112222",
      checkinDate: todayIso,
      checkoutDate: tomorrowIso,
      status: "confirmada",
      paymentStatus: "pago_total"
    });

    let callsTestMode = 0;
    const skippedNormal = await processAiInboundMessage({
      db,
      incomingInfo: { fromMe: false, isGroup: false, senderName: "Lucas Pereira", text: "Tem ferro de passar no flat?", type: "text" },
      cleanTarget: "5521981112222",
      saveDatabase: () => {},
      createNotification: () => {},
      sendZapiMessage: async (_cfg, payload) => { sentWhatsApp.push(payload); return { success: true }; },
      appendMessageFn: () => {},
      aiClientMock: { callGeminiAi: async () => { callsTestMode++; return { ok: true, text: "NO_VEHICLE_ACTION" }; } }
    });
    assert.equal(skippedNormal.skipped, true);
    assert.equal(skippedNormal.reason, "test_mode_not_allowed");
    assert.equal(callsTestMode, 0);

    const capturedInTestMode = await processAiInboundMessage({
      db,
      incomingInfo: { fromMe: false, isGroup: false, senderName: "Lucas Pereira", text: "Placa KXY9C11, Jeep Compass Preto", type: "text" },
      cleanTarget: "5521981112222",
      saveDatabase: () => {},
      createNotification: () => {},
      sendZapiMessage: async (_cfg, payload) => { sentWhatsApp.push(payload); return { success: true }; },
      appendMessageFn: () => {},
      aiClientMock: {
        callGeminiAi: async (params) => {
          callsTestMode++;
          const fnRes = await atualizarDadosHospedeTool.execute(
            { placa_veiculo: "KXY9C11", marca_veiculo: "Jeep", modelo_veiculo: "Compass", cor_veiculo: "Preto" },
            params.guestContext.contextoSessao
          );
          return {
            ok: true,
            model: "gemini-3.5-flash-lite",
            functionCall: { name: "atualizar_dados_hospede", args: { placa_veiculo: "KXY9C11" } },
            functionResult: fnRes,
            text: "Prontinho! Veículo KXY9C11 cadastrado no Flat 205 e liberado na garagem! 🚗✅"
          };
        }
      }
    });
    assert.equal(callsTestMode, 1);
    assert.equal(capturedInTestMode.handled, true);
    assert.equal(db.reservations[0].vehicle?.plate, "KXY9C11");
    assert.equal(sentEmails.length, 1);
    assert.equal(sentWhatsApp.length, 1);
    console.log("[PASS] 9. Sofia em MODO DE TESTE: 0 Gemini em msgs comuns + captura/confirma veículo de hóspede real");
  }

  // 10. Pré-filtro de placa/veículo (variações brasileiras + exclusão de falsos positivos)
  {
    assert.equal(hasExplicitVehiclePlate("RJA - 4B12"), true);
    assert.equal(hasExplicitVehiclePlate("ABC.1234"), true);
    assert.equal(hasExplicitVehiclePlate("rja 4b 12"), true);
    assert.equal(hasExplicitVehiclePlate("Placa:TZN5A80"), true);
    assert.equal(hasExplicitVehiclePlate("ano 2026"), false);
    assert.equal(hasExplicitVehiclePlate("por 1500"), false);
    assert.equal(hasExplicitVehiclePlate("RES-113-0101"), false);
    assert.equal(shouldEvaluatePausedVehicleCapture({ text: "Ka vermelho" }).shouldCall, true);
    assert.equal(shouldEvaluatePausedVehicleCapture({ text: "C4 Cactus verde" }).shouldCall, true);
    assert.equal(shouldEvaluatePausedVehicleCapture({ text: "Haval cinza" }).shouldCall, true);
    assert.equal(
      shouldEvaluatePausedVehicleCapture({
        text: "[document]",
        incomingInfo: { type: "document", fileName: "CRLV_ABC1D23.pdf", mediaUrl: "https://ex.com/a.pdf" }
      }).shouldCall,
      true
    );
    assert.equal(
      shouldEvaluatePausedVehicleCapture({
        text: "Sim, do flat 205",
        incomingInfo: { quotedText: "Pode me informar a placa e modelo do carro?" }
      }).shouldCall,
      true
    );
    assert.equal(
      shouldEvaluatePausedVehicleCapture({
        text: "Qual o horário do café?",
        history: [{ fromMe: true, text: "Flat completo com estacionamento gratuito e Wi-Fi.", timestamp: new Date().toISOString() }]
      }).shouldCall,
      false
    );
    console.log("[PASS] 10. Pré-filtro de veículo: placas espaçadas/pontuadas, CRLV com underscore, citação e zero falsos positivos");
  }

  // 11. Reprocessamento retroativo exclusivo e idempotente para RES-212-1084 (não toca em outras reservas;
  //     prioriza mensagem de placa mesmo se houver foto posterior sem legenda; executa apenas 1 vez)
  {
    const db = createBaseDb();
    db.zapiConfig.aiAgent.enabled = false;
    db.zapiConfig.channels.ai_agent.enabled = false;
    const sentEmails = [];
    const sentWhatsApp = [];
    const notifications = [];
    globalThis.triggerGarageEmailNotification = createMockGarageTrigger(sentEmails);

    const tBase = Date.now() - 12 * 60 * 60 * 1000;
    db.reservations.push(
      {
        id: 1084,
        code: "RES-212-1084",
        flatId: 5,
        flatNumber: "212",
        guestName: "Mariana Souza",
        guestPhone: "5521994445566",
        checkinDate: todayIso,
        checkoutDate: tomorrowIso,
        status: "confirmada",
        paymentStatus: "pago_total",
        guests: [{ name: "Mariana Souza", phone: "5521994445566" }],
        preCheckinDrafts: { "1": {} }
      },
      {
        id: 1085,
        code: "RES-113-1085",
        flatId: 1,
        flatNumber: "113",
        guestName: "Outro Hóspede",
        guestPhone: "5521993332211",
        checkinDate: todayIso,
        checkoutDate: tomorrowIso,
        status: "confirmada",
        paymentStatus: "pago_total"
      }
    );

    const conv212 = {
      id: "conv_212_1084",
      phone: "5521994445566",
      name: "Mariana Souza",
      messages: [
        { fromMe: false, text: "Oi! Vou de carro", timestamp: new Date(tBase).toISOString() },
        { fromMe: false, text: "Honda HR-V prata placa LQR8D22", timestamp: new Date(tBase + 20 * 1000).toISOString() },
        { fromMe: false, type: "image", text: "[image]", mediaUrl: "https://ex.com/comprovante.jpg", timestamp: new Date(tBase + 3 * 60 * 60 * 1000).toISOString() }
      ]
    };
    const convOther = {
      id: "conv_other_1085",
      phone: "5521993332211",
      name: "Outro Hóspede",
      messages: [
        { fromMe: false, text: "Placa ABC1D23 Onix preto", timestamp: new Date(tBase).toISOString() }
      ]
    };
    db.whatsappConversations.push(conv212, convOther);

    let retroCalls = 0;
    let capturedPrompt = "";
    const runRetro = () => reprocessRetroactiveVehicleForReservation({
      db,
      reservationCode: "RES-212-1084",
      migrationKey: "retroactive_vehicle_capture_RES_212_1084_v1",
      saveDatabase: () => {},
      createNotification: (n) => notifications.push(n),
      sendZapiMessage: async (_cfg, payload) => {
        sentWhatsApp.push(payload);
        return { success: true, messageId: "wamid_retro_212" };
      },
      appendMessageFn: (_targetDb, msg) => {
        conv212.messages.push(msg);
        return conv212;
      },
      aiClientMock: {
        callGeminiAi: async (params) => {
          retroCalls++;
          capturedPrompt = params.prompt;
          const fnRes = await atualizarDadosHospedeTool.execute(
            {
              placa_veiculo: "LQR8D22",
              marca_veiculo: "Honda",
              modelo_veiculo: "HR-V",
              cor_veiculo: "Prata",
              codigo_reserva_alvo: "RES-212-1084"
            },
            params.guestContext.contextoSessao
          );
          return {
            ok: true,
            model: "gemini-3.5-flash-lite",
            functionCall: { name: "atualizar_dados_hospede", args: { placa_veiculo: "LQR8D22" } },
            functionResult: fnRes,
            text: "Prontinho, Mariana! Já cadastrei o seu veículo (*Honda HR-V Prata — Placa LQR8D22*) no *Flat 212* e enviei a autorização para a garagem! 🚗✅"
          };
        }
      }
    });

    const r1 = await runRetro();
    assert.equal(r1.executed, true);
    assert.equal(r1.plate, "LQR8D22");
    assert.equal(retroCalls, 1);
    assert.match(capturedPrompt, /LQR8D22/, "Deve priorizar o cluster da placa explícita sobre imagem genérica posterior");
    assert.equal(db.reservations[0].vehicle?.plate, "LQR8D22");
    assert.equal(db.reservations[0].guests[0].vehicle?.plate, "LQR8D22");
    assert.equal(db.reservations[0].preCheckinDrafts["1"].vehiclePlate, "LQR8D22");
    assert.equal(db.reservations[1].vehicle, undefined, "Jamais deve alterar outras reservas");
    assert.equal(sentEmails.length, 1);
    assert.equal(sentWhatsApp.length, 1);
    assert.equal(sentWhatsApp[0].phone, "5521994445566");
    assert.equal(notifications.length, 1);
    assert.ok(db.systemMigrations.includes("retroactive_vehicle_capture_RES_212_1084_v1"));

    // 2ª execução (restart seguinte): 100% idempotente, 0 chamadas Gemini, 0 reenvios WhatsApp
    const r2 = await runRetro();
    assert.equal(r2.executed, false);
    assert.equal(r2.reason, "already_migrated");
    assert.equal(retroCalls, 1);
    assert.equal(sentWhatsApp.length, 1);
    console.log("[PASS] 11. Reprocessamento retroativo exclusivo RES-212-1084: prioriza placa, salva, dispara garagem, confirma no WhatsApp, isola outras reservas e garante idempotência");
  }

  // 12. Regressão Diogo Rebel (POS_CHECKOUT / ex-hóspede recorrente SEM reserva nova criada ainda):
  //     - NÃO vincula placa à reserva passada/encerrada nem envia e-mail de garagem antigo
  //     - SALVA a placa no cadastro CRM existente (db.guests) + conv.pendingVehicle
  //     - NUNCA confirma reserva ativa/futura (buildContextoSessaoJson expõe reserva_atual: null)
  //     - consultar_detalhes_reserva informa claramente que não há reserva ativa/futura
  {
    const db = createBaseDb();
    const sentEmails = [];
    const mockTrigger = createMockGarageTrigger(sentEmails);
    globalThis.triggerGarageEmailNotification = mockTrigger;

    const pastIn = addDaysIso(todayIso, -12);
    const pastOut = addDaysIso(todayIso, -10);

    db.guests.push({
      id: 42,
      name: "Diogo Rebel",
      fullName: "Diogo Rebel",
      phoneNumber: "5521998887766",
      email: "diogo.rebel@example.com"
    });
    db.reservations.push({
      id: 420,
      code: "RES-212-0420",
      flatId: 1,
      flatNumber: "212",
      guestName: "Diogo Rebel",
      guestPhone: "5521998887766",
      checkinDate: pastIn,
      checkoutDate: pastOut,
      status: "concluida",
      checkoutCompleted: true,
      paymentStatus: "pago_total"
    });
    const convDiogo = {
      id: "conv_diogo_rebel",
      phone: "5521998887766",
      name: "Diogo Rebel",
      messages: []
    };
    db.whatsappConversations.push(convDiogo);

    const ctxDiogo = injectSessionContext({
      db,
      phone: "5521998887766",
      runtime: { db, conversation: convDiogo, triggerGarageEmailNotification: mockTrigger }
    });
    assert.equal(ctxDiogo.estado_atual, "POS_CHECKOUT");
    assert.equal(ctxDiogo.possui_reserva_ativa_ou_futura, false);
    assert.equal(ctxDiogo.cadastro_hospede_existente, true);
    assert.equal(ctxDiogo.reserva_atual.status_reserva, "ENCERRADA_CHECKOUT_CONCLUIDO");
    assert.equal(ctxDiogo.reserva_atual.estadia_encerrada, true);
    assert.equal(ctxDiogo.reserva_atual.link_pre_checkin, null);

    const parsedJsonCtx = JSON.parse(buildContextoSessaoJson(ctxDiogo));
    assert.equal(parsedJsonCtx.contexto_sessao.possui_reserva_ativa_ou_futura, false);
    assert.equal(parsedJsonCtx.contexto_sessao.reserva_atual, null, "LLM jamais deve ver reserva encerrada como reserva_atual");
    assert.equal(parsedJsonCtx.contexto_sessao.ultima_reserva_encerrada?.id, "RES-212-0420");

    // consultar_detalhes_reserva não deve confirmar reserva antiga como vigente
    const detRes = await consultarDetalhesReservaTool.execute({}, ctxDiogo);
    assert.equal(detRes.dados.possui_reserva_ativa_ou_futura, false);
    assert.equal(detRes.dados.estadia_encerrada, true);
    assert.match(detRes.instrucao_para_ia, /NÃO há nenhuma reserva ativa ou futura/i);

    // atualizar_dados_hospede salva no cadastro CRM + conv.pendingVehicle, SEM tocar na reserva passada
    const vehRes = await atualizarDadosHospedeTool.execute(
      { placa_veiculo: "RJA-4B12", marca_veiculo: "Toyota", modelo_veiculo: "Corolla", cor_veiculo: "Prata" },
      ctxDiogo
    );
    assert.equal(vehRes.status, "SUCESSO_EXECUTADO");
    assert.equal(vehRes.dados.reserva_id, null);
    assert.equal(vehRes.dados.possui_reserva_ativa_ou_futura, false);
    assert.equal(vehRes.dados.pre_captura_whatsapp, true);
    assert.equal(vehRes.dados.cadastro_crm_atualizado, true);
    assert.equal(db.reservations[0].vehicle, undefined, "Jamais deve gravar placa nova na reserva passada/encerrada");
    assert.equal(sentEmails.length, 0, "Jamais deve disparar e-mail de garagem para reserva encerrada");
    assert.equal(db.guests[0].vehiclePlate, "RJA4B12");
    assert.equal(db.guests[0].pendingVehicle?.plate, "RJA4B12");
    assert.equal(convDiogo.pendingVehicle?.plate, "RJA4B12");
    assert.match(vehRes.instrucao_para_ia, /NÃO localizou nenhuma reserva ativa ou futura/i);
    console.log("[PASS] 12. Regressão Diogo Rebel (POS_CHECKOUT): salva no cadastro CRM + pendingVehicle sem poluir reserva antiga nem confirmar estadia inexistente");
  }

  // 13. Regressão Anti-Alucinação & Safety-Net:
  //     13a: LLM esquece de chamar tool e alucina "cadastrei placa e reserva confirmada" -> safety-net executa tool real + bloqueia falsa confirmação
  //     13b: LLM alucina cadastro sem placa nem tool -> guarda de veracidade intercepta e corrige
  //     13c: Modo pausado/desativado em POS_CHECKOUT com LLM alucinando confirmação de reserva após pré-captura -> guarda corrige
  {
    const db = createBaseDb();
    const sentEmails = [];
    const sentWhatsApp = [];
    globalThis.triggerGarageEmailNotification = createMockGarageTrigger(sentEmails);

    const pastIn = addDaysIso(todayIso, -15);
    const pastOut = addDaysIso(todayIso, -13);

    db.guests.push({
      id: 43,
      name: "Diogo Rebel",
      fullName: "Diogo Rebel",
      phone: "5521997776655"
    });
    db.reservations.push({
      id: 430,
      code: "RES-212-0430",
      flatId: 1,
      flatNumber: "212",
      guestName: "Diogo Rebel",
      guestPhone: "5521997776655",
      checkinDate: pastIn,
      checkoutDate: pastOut,
      status: "concluida",
      checkoutCompleted: true,
      paymentStatus: "pago_total"
    });
    const conv = { id: "conv_diogo_halluc", phone: "5521997776655", name: "Diogo Rebel", messages: [] };
    db.whatsappConversations.push(conv);

    // 13a: Sofia ativa — LLM alucina texto sem chamar nenhuma tool apesar da placa explícita KXY9C11
    const resHalluc = await processAiInboundMessage({
      db,
      incomingInfo: {
        fromMe: false,
        isGroup: false,
        senderName: "Diogo Rebel",
        text: "Boa tarde! Vou chegar hoje, a placa do meu carro é KXY9C11",
        type: "text"
      },
      cleanTarget: "5521997776655",
      saveDatabase: () => {},
      createNotification: () => {},
      sendZapiMessage: async (_cfg, payload) => {
        sentWhatsApp.push(payload);
        return { success: true, messageId: "wamid_13a" };
      },
      appendMessageFn: (_targetDb, msg) => {
        conv.messages.push(msg);
        return conv;
      },
      aiClientMock: {
        callGeminiAi: async () => ({
          ok: true,
          model: "gemini-3.5-flash-lite",
          // NENHUMA functionCall! Alucinação pura!
          text: "Prontinho, Diogo! Já cadastrei a placa KXY9C11 na sua reserva do Flat 212 e sua reserva está confirmada! 🚗✅"
        })
      }
    });

    assert.equal(resHalluc.handled, true);
    assert.equal(extractExplicitVehiclePlateFromText("a placa do meu carro é KXY9C11"), "KXY9C11");
    assert.equal(db.guests[0].vehiclePlate, "KXY9C11", "Safety-net deve salvar de verdade no CRM");
    assert.equal(db.guests[0].pendingVehicle?.plate, "KXY9C11");
    assert.equal(conv.pendingVehicle?.plate, "KXY9C11");
    assert.equal(db.reservations[0].vehicle, undefined, "Jamais deve alterar a reserva passada");
    assert.equal(sentEmails.length, 0);
    assert.ok(sentWhatsApp.length >= 1, "Deve enviar confirmação honesta no WhatsApp (pode ser dividida em balões)");
    const full13aReply = sentWhatsApp.map(x => x.message).join("\n\n");
    assert.match(full13aReply, /KXY9C11/);
    assert.match(full13aReply, /n[aã]o localizei nenhuma reserva ativa ou futura/i);
    assert.doesNotMatch(full13aReply, /sua reserva est[aá] confirmada/i);

    // 13b: Guarda unitária bloqueia alucinação pura de cadastro sem tool e falsa confirmação sem reserva ativa
    const g1 = enforceVehicleAndReservationTruthfulnessGuard({
      replyText: "Perfeito! Já cadastrei a placa do seu carro no sistema!",
      guestContext: { estadoAtual: "COMERCIAL_VENDAS", contextoSessao: { estado_atual: "COMERCIAL_VENDAS", possui_reserva_ativa_ou_futura: false } },
      functionCall: null,
      functionResult: null
    });
    assert.equal(g1.corrected, true);
    assert.equal(g1.reason, "hallucinated_vehicle_registration_without_tool");
    assert.match(g1.replyText, /Ainda n[aã]o consegui concluir o cadastro/i);

    const g2 = enforceVehicleAndReservationTruthfulnessGuard({
      replyText: "Tudo certo, Diogo! Sua reserva está confirmada para hoje no Flat 212!",
      guestContext: {
        estadoAtual: "POS_CHECKOUT",
        guestName: "Diogo Rebel",
        contextoSessao: {
          estado_atual: "POS_CHECKOUT",
          possui_reserva_ativa_ou_futura: false,
          ultima_reserva_encerrada: { nome_imovel: "Flat 212", data_checkin: pastIn, data_checkout: pastOut }
        }
      },
      functionCall: null,
      functionResult: null
    });
    assert.equal(g2.corrected, true);
    assert.equal(g2.reason, "hallucinated_reservation_confirmation_without_active_stay");
    assert.match(g2.replyText, /n[aã]o localizei nenhuma reserva ativa ou futura/i);

    // 13c: Modo pausado em POS_CHECKOUT — tool executa pré-captura, mas LLM escreve resposta falsa confirmando reserva -> guarda corrige
    conv.aiPaused = true;
    const countBefore13c = sentWhatsApp.length;
    const resPausedHalluc = await processAiInboundMessage({
      db,
      incomingInfo: {
        fromMe: false,
        isGroup: false,
        senderName: "Diogo Rebel",
        text: "Troquei para placa LSN8J44 Corolla branco",
        type: "text"
      },
      cleanTarget: "5521997776655",
      saveDatabase: () => {},
      createNotification: () => {},
      sendZapiMessage: async (_cfg, payload) => {
        sentWhatsApp.push(payload);
        return { success: true, messageId: "wamid_13c" };
      },
      appendMessageFn: (_targetDb, msg) => {
        conv.messages.push(msg);
        return conv;
      },
      aiClientMock: {
        callGeminiAi: async (params) => {
          const fnRes = await atualizarDadosHospedeTool.execute(
            { placa_veiculo: "LSN8J44", modelo_veiculo: "Corolla", cor_veiculo: "Branco" },
            params.guestContext.contextoSessao
          );
          return {
            ok: true,
            model: "gemini-3.5-flash-lite",
            functionCall: { name: "atualizar_dados_hospede", args: { placa_veiculo: "LSN8J44" } },
            functionResult: fnRes,
            // LLM teimou em confirmar reserva e garagem mesmo após pré-captura!
            text: "Prontinho! Cadastrei a placa LSN8J44 na sua reserva do Flat 212 e sua reserva está confirmada, autorização já foi enviada para a garagem!"
          };
        }
      }
    });
    assert.equal(resPausedHalluc.handled, true);
    assert.equal(db.guests[0].vehiclePlate, "LSN8J44");
    assert.equal(db.reservations[0].vehicle, undefined);
    assert.equal(sentWhatsApp.length, countBefore13c + 1);
    const reply13c = sentWhatsApp[sentWhatsApp.length - 1].message;
    assert.match(reply13c, /LSN8J44/);
    assert.match(reply13c, /n[aã]o localizei nenhuma reserva ativa ou futura/i);
    assert.doesNotMatch(reply13c, /Flat 212/i);

    // 13d: Hóspede já cadastrado no CRM enviando mensagem de outro telefone mas com nome completo -> localiza cadastro existente sem duplicar!
    const convAltPhone = { id: "conv_diogo_alt", phone: "5522988001122", name: "Diogo Rebel", messages: [] };
    const ctxAlt = injectSessionContext({
      db,
      phone: "5522988001122",
      runtime: { db, conversation: convAltPhone }
    });
    assert.equal(ctxAlt.cadastro_hospede_existente, true);
    const resAltName = await atualizarDadosHospedeTool.execute(
      { placa_veiculo: "BRA2E19", nome_hospede_alvo: "Diogo Rebel" },
      ctxAlt
    );
    assert.equal(resAltName.status, "SUCESSO_EXECUTADO");
    assert.equal(resAltName.dados.cadastro_crm_atualizado, true);
    assert.equal(db.guests.length, 1, "Deve atualizar o cadastro existente de Diogo Rebel sem duplicar no CRM");
    assert.equal(db.guests[0].vehiclePlate, "BRA2E19");
    assert.equal(db.guests[0].pendingVehicle?.plate, "BRA2E19");
    console.log("[PASS] 13. Anti-Alucinação, Safety-Net & CRM Lookup: impede falsa confirmação de placa/reserva (ativo + pausado) e atualiza CRM existente sem duplicar");
  }

  console.log("\n✅ TODOS OS CENÁRIOS DO TESTE PONTUAL PASSARAM COM SUCESSO!");
}

runTests().catch(err => {
  console.error("❌ Falha no teste pontual:", err);
  process.exit(1);
});
