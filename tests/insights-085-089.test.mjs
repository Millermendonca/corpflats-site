/**
 * Teste Pontual: Validação das implementações #INS-085, #INS-086, #INS-087, #INS-088 e #INS-089
 * Execução: node --test tests/insights-085-089.test.mjs
 */

import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawn, execSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import {
  parseConciergeCheckoutMessage,
  handleConciergeGroupMessage,
  findCheckoutTargetReservationsForFlat,
  applyReservationCheckoutAndEarlyRelease,
  getCanonicalPhoneMergeKey,
  findConversationByPhone,
  mergeDuplicateWhatsappConversations,
  appendMessageToConversation,
  syncWhatsappConversationsStore
} from "../artifacts/api-server/zapi-service.mjs";

import {
  executeBotAction,
  processAiInboundMessage,
  reprocessRetroactiveVehicleForReservation
} from "../artifacts/api-server/whatsapp-ai-service.mjs";

import {
  atualizarDadosHospedeTool,
  addDaysIso
} from "../artifacts/api-server/agent-architecture.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, "..");

const todayIso = new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
const yesterdayIso = addDaysIso(todayIso, -1);
const tomorrowIso = addDaysIso(todayIso, 1);

const SAMPLE_SIG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

describe("#INS-085 — Grupo Checkout Flats: filtro anti-negação/conversa + cooldown pós-undo + audit log", () => {
  const registeredFlats = [
    { id: 1, number: "712", isOccupied: true },
    { id: 2, number: "212", isOccupied: true }
  ];

  it("rejeita frases negativas, corretivas e interrogativas sem disparar check-out", () => {
    const r1 = parseConciergeCheckoutMessage("ué, 712 não saiu. Só sai amanhã", registeredFlats);
    assert.equal(r1.matchedFlats.length, 0);
    assert.equal(r1.ignoredReason, "conversational_correction_or_doubt");

    const r2 = parseConciergeCheckoutMessage("712 não saiu. Só sai amanhã", registeredFlats);
    assert.equal(r2.matchedFlats.length, 0);
    assert.equal(r2.ignoredReason, "negated_or_stayover_message");

    const r3 = parseConciergeCheckoutMessage("712 já saiu?", registeredFlats);
    assert.equal(r3.matchedFlats.length, 0);
    assert.equal(r3.ignoredReason, "interrogative_message");

    const r4 = parseConciergeCheckoutMessage("Flat 712 estendeu mais uma diária", registeredFlats);
    assert.equal(r4.matchedFlats.length, 0);
    assert.equal(r4.ignoredReason, "negated_or_stayover_message");
  });

  it("permite cláusulas afirmativas legítimas e isola cláusula negada em mensagem mista", () => {
    const ok1 = parseConciergeCheckoutMessage("712 saiu", registeredFlats);
    assert.deepEqual(ok1.matchedFlats.map(f => f.number), ["712"]);
    assert.equal(ok1.ignoredReason, null);

    const ok2 = parseConciergeCheckoutMessage("Check-out: 712 e 212", registeredFlats);
    assert.deepEqual(ok2.matchedFlats.map(f => f.number), ["712", "212"]);

    const mixed = parseConciergeCheckoutMessage("212 saiu\n712 não saiu ainda", registeredFlats);
    assert.deepEqual(mixed.matchedFlats.map(f => f.number), ["212"]);
    assert.equal(mixed.ignoredReason, null);
  });

  it("respeita cooldown pós-undo_early_checkout e não ressuscita card de limpeza deletado", async () => {
    const nowIso = new Date().toISOString();
    const db = {
      zapiConfig: {
        conciergeMonitoringEnabled: true,
        conciergeGroupId: "120363000001@g.us",
        conciergeGroupName: "Checkout Flats",
        conciergeRequireKeywords: true,
        channels: { reception: { enabled: true } }
      },
      flats: [{ id: 10, number: "712", isOccupied: true }],
      reservations: [
        {
          id: 1080,
          code: "RES-712-1080",
          flatId: 10,
          flatNumber: "712",
          guestName: "Hóspede 712",
          checkinDate: yesterdayIso,
          checkoutDate: tomorrowIso,
          status: "in_house",
          checkoutDone: false,
          _checkoutUndoneDate: todayIso,
          _checkoutUndoneAt: nowIso
        }
      ],
      cleaningRequests: [
        {
          id: 99,
          flatId: 10,
          flatNumber: "712",
          requestDate: todayIso,
          status: "deleted",
          isDeleted: true,
          deletedBy: "undo_early_checkout"
        }
      ],
      breakfastOrders: [],
      whatsappQueue: [],
      conciergeWhatsappLogs: []
    };

    // Caso 1: frase negativa com conciergeRequireKeywords=true (antes "saiu" dentro de "não saiu" passava!)
    const resNeg = await handleConciergeGroupMessage({
      db,
      saveDatabase: () => {},
      createNotification: () => {},
      incomingInfo: {
        isGroup: true,
        groupId: "120363000001@g.us",
        groupName: "Checkout Flats",
        fromMe: true,
        senderName: "Miller",
        text: "ué, 712 não saiu. Só sai amanhã"
      }
    });
    assert.equal(resNeg.ignored, true);
    assert.equal(db.flats[0].isOccupied, true);
    assert.equal(db.reservations[0].checkoutDone, false);
    assert.equal(db.cleaningRequests[0].isDeleted, true);

    // Caso 2: mesmo uma frase afirmativa "712 saiu" dentro da janela pós-undo é bloqueada
    const resCooldown = await handleConciergeGroupMessage({
      db,
      saveDatabase: () => {},
      createNotification: () => {},
      incomingInfo: {
        isGroup: true,
        groupId: "120363000001@g.us",
        groupName: "Checkout Flats",
        fromMe: false,
        senderName: "Portaria",
        text: "712 saiu"
      }
    });
    assert.equal(resCooldown.ignored, true);
    assert.equal(resCooldown.ignoredReason, "undo_early_checkout_cooldown");
    assert.equal(db.flats[0].isOccupied, true);
    assert.equal(db.reservations[0].checkoutDone, false);
    assert.equal(db.cleaningRequests[0].isDeleted, true);

    // findCheckoutTargetReservationsForFlat: respeita cooldown quando solicitado, mas libera checkout manual no PMS
    assert.equal(
      findCheckoutTargetReservationsForFlat(db, 10, "712", todayIso, { respectUndoCooldown: true }).length,
      0
    );
    assert.equal(
      findCheckoutTargetReservationsForFlat(db, 10, "712", todayIso, { respectUndoCooldown: false }).length,
      1
    );
  });

  it("applyReservationCheckoutAndEarlyRelease registra novo auditLog quando houve undo_early_checkout mais recente", async () => {
    const db = { reservations: [], cleaningRequests: [], breakfastOrders: [], zapiConfig: {} };
    const r = {
      id: 1081,
      code: "RES-712-1081",
      flatId: 10,
      flatNumber: "712",
      guestName: "Hóspede Audit",
      checkinDate: yesterdayIso,
      checkoutDate: tomorrowIso,
      status: "in_house",
      checkoutDone: false,
      auditLogs: [
        { id: "a2", action: "undo_early_checkout", timestamp: new Date().toISOString() },
        { id: "a1", action: "early_checkout", details: { earlyCheckoutDate: todayIso }, timestamp: new Date(Date.now() - 60000).toISOString() }
      ]
    };

    const res = await applyReservationCheckoutAndEarlyRelease(db, () => {}, r, {
      source: "manual",
      actorName: "Gestor",
      todayStr: todayIso,
      timeStr: "11:00"
    });
    assert.equal(res.isEarlyCheckout, true);
    assert.equal(r.auditLogs[0].action, "early_checkout");
    assert.equal(r.auditLogs.filter(l => l.action === "early_checkout").length, 2);
  });
});

describe("#INS-087 — Captura de veículos desacoplada de apiActionsEnabled=false (inclusive RES-212-1084)", () => {
  it("executa reprocessRetroactiveVehicleForReservation e captura em conversa com apiActionsEnabled=false, mas respeita atualizar_dados_hospede=false", async () => {
    const sentEmails = [];
    const sentWhatsApp = [];
    globalThis.triggerGarageEmailNotification = (db, _save, res, veh) => {
      sentEmails.push({ code: res.code, plate: veh.plate });
      res.vehicle.garageNotifiedAt = new Date().toISOString();
      return { success: true };
    };

    const db = {
      settings: { garageEmail: "garagem@teste.com" },
      zapiConfig: {
        aiAgent: { enabled: false, mode: "autonomous", agentName: "Sofia" },
        channels: { ai_agent: { enabled: false }, guest_schedule: { enabled: true, testMode: false } }
      },
      botActionsSettings: {
        apiActionsEnabled: false,
        allowedActions: { atualizar_dados_hospede: true, gerar_link_reserva: true }
      },
      flats: [{ id: 5, number: "212" }],
      guests: [],
      reservations: [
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
          guests: [{ index: 1, name: "Mariana Souza", phone: "5521994445566" }]
        }
      ],
      whatsappConversations: [
        {
          id: "5521994445566",
          phone: "5521994445566",
          name: "Mariana Souza",
          messages: [
            { fromMe: false, text: "Meu carro é um Jeep Compass prata placa RJA4B12", timestamp: new Date().toISOString() }
          ]
        }
      ],
      systemMigrations: []
    };

    // 1. Ações comerciais continuam bloqueadas quando apiActionsEnabled=false
    const blockedCommercial = await executeBotAction(db, "gerar_link_reserva", { requesterPhone: "5521994445566" });
    assert.equal(blockedCommercial.error, "ACTION_DISABLED");

    // 2. Backfill RES-212-1084 funciona com apiActionsEnabled=false usando executeBotAction real
    const retro = await reprocessRetroactiveVehicleForReservation({
      db,
      reservationCode: "RES-212-1084",
      migrationKey: "retro_087_test_v1",
      saveDatabase: () => {},
      createNotification: () => {},
      sendZapiMessage: async (_cfg, payload) => {
        sentWhatsApp.push(payload);
        return { success: true, messageId: "wamid_087" };
      },
      appendMessageFn: () => {},
      aiClientMock: {
        callGeminiAi: async (params) => {
          assert.ok(
            Array.isArray(params.allowBypassGlobalApiActionsForTools) &&
            params.allowBypassGlobalApiActionsForTools.includes("atualizar_dados_hospede"),
            "Deve propagar allowBypassGlobalApiActionsForTools=['atualizar_dados_hospede']"
          );
          const fnResult = await executeBotAction(db, "atualizar_dados_hospede", {
            placa_veiculo: "RJA4B12",
            marca_veiculo: "Jeep",
            modelo_veiculo: "Compass",
            cor_veiculo: "Prata",
            codigo_reserva_alvo: "RES-212-1084",
            requesterPhone: params.requesterPhone,
            guestContext: params.guestContext,
            conversation: params.conversation,
            _allowBypassGlobalApiActions: true
          });
          return {
            ok: true,
            functionCall: { name: "atualizar_dados_hospede", args: { placa_veiculo: "RJA4B12" } },
            functionResult: fnResult,
            text: "Veículo RJA4B12 cadastrado com sucesso!"
          };
        }
      }
    });

    assert.equal(retro.executed, true);
    assert.equal(db.reservations[0].vehicle?.plate, "RJA4B12");
    assert.equal(sentEmails.length, 1);
    assert.equal(sentWhatsApp.length, 1);

    // 3. Opt-out explícito allowedActions.atualizar_dados_hospede === false continua bloqueando
    db.botActionsSettings.allowedActions.atualizar_dados_hospede = false;
    const blockedVeh = await executeBotAction(db, "atualizar_dados_hospede", {
      placa_veiculo: "ABC1D23",
      requesterPhone: "5521994445566",
      _allowBypassGlobalApiActions: true
    });
    assert.equal(blockedVeh.error, "ACTION_DISABLED");

    const skippedInbound = await processAiInboundMessage({
      db,
      incomingInfo: { fromMe: false, isGroup: false, text: "Placa ABC1D23 Onix preto", type: "text" },
      cleanTarget: "5521994445566",
      saveDatabase: () => {},
      createNotification: () => {},
      sendZapiMessage: async () => ({ success: true }),
      appendMessageFn: () => {},
      aiClientMock: { callGeminiAi: async () => { throw new Error("Não deveria chamar Gemini com atualizar_dados_hospede=false"); } }
    });
    assert.equal(skippedInbound.skipped, true);
  });
});

describe("#INS-088 — Unificação canônica de conversas WhatsApp (8 vs 9 dígitos BR)", () => {
  it("gera chave canônica equivalente para 12/13 dígitos BR e preserva isolamento por DDD e números internacionais", () => {
    assert.equal(getCanonicalPhoneMergeKey("5579988261793"), "br:79:88261793");
    assert.equal(getCanonicalPhoneMergeKey("557988261793"), "br:79:88261793");
    assert.notEqual(getCanonicalPhoneMergeKey("5521988261793"), getCanonicalPhoneMergeKey("5579988261793"));
    assert.notEqual(getCanonicalPhoneMergeKey("552227221234"), getCanonicalPhoneMergeKey("5522927221234"));
    assert.equal(getCanonicalPhoneMergeKey("+18323619294"), "raw:18323619294");
  });

  it("funde conversas duplicadas (8 vs 9 dígitos) preservando aiPaused, mensagens e sem criar novo split no append", () => {
    const t1 = "2026-12-03T10:00:00.000Z";
    const t2 = "2026-12-03T10:05:00.000Z";
    const t3 = "2026-12-03T10:05:10.000Z";
    const db = {
      reservations: [],
      whatsappHistory: [],
      whatsappConversations: [
        {
          id: "5579988261793",
          phone: "5579988261793",
          name: "Marcellus Praça Sasso",
          isGroup: false,
          aiPaused: true,
          aiPausedAt: t1,
          aiPausedReason: "operator_manual_reply",
          reservationCode: "RES-211-0979",
          unreadCount: 0,
          updatedAt: t2,
          messages: [
            { id: "m1", messageId: "m1", fromMe: true, text: "Olá Marcellus, tudo bem por aí?", timestamp: t1, status: "delivered" },
            { id: "msg_local_2", messageId: "msg_local_2", fromMe: true, text: "Seu check-in online foi confirmado com sucesso!", timestamp: t2, status: "sent" }
          ]
        },
        {
          id: "557988261793",
          phone: "557988261793",
          name: "557988261793",
          isGroup: false,
          aiPaused: false,
          unreadCount: 1,
          updatedAt: t3,
          messages: [
            { id: "3EB0REALID", messageId: "3EB0REALID", zapiMessageId: "3EB0REALID", fromMe: true, text: "Seu check-in online foi confirmado com sucesso!", timestamp: t3, status: "delivered", whatsappSentConfirmed: true },
            { id: "m_in_1", messageId: "m_in_1", fromMe: false, text: "Obrigado, chego às 15h!", timestamp: "2026-12-03T10:10:00.000Z", status: "delivered" }
          ]
        },
        {
          id: "5521988261793",
          phone: "5521988261793",
          name: "Outro DDD",
          isGroup: false,
          aiPaused: false,
          updatedAt: t1,
          messages: []
        }
      ]
    };

    const mergeRes = mergeDuplicateWhatsappConversations(db);
    assert.equal(mergeRes.mergedGroups, 1);
    assert.equal(mergeRes.removedCount, 1);
    assert.equal(db.whatsappConversations.length, 2, "Outro DDD não pode ser fundido");

    const canonical = findConversationByPhone(db, "557988261793");
    assert.ok(canonical);
    assert.equal(canonical.phone, "5579988261793", "Deve manter o formato canônico 13 dígitos");
    assert.equal(canonical.aiPaused, true, "Deve preservar aiPaused=true da conversa irmã");
    assert.equal(canonical.aiPausedReason, "operator_manual_reply");
    assert.equal(canonical.name, "Marcellus Praça Sasso");
    assert.equal(canonical.messages.length, 3, "Eco duplicado deve ser deduplicado preservando confirmação");
    assert.equal(canonical.messages[1].whatsappSentConfirmed, true);
    assert.equal(canonical.messages[1].status, "delivered");
    assert.deepEqual(canonical.alternatePhones, ["557988261793"]);

    // Novo webhook chegando sem 9º dígito deve cair na MESMA conversa
    appendMessageToConversation(db, {
      phone: "557988261793",
      fromMe: false,
      senderName: "Marcellus",
      text: "Já estou na portaria!",
      timestamp: "2026-12-03T10:20:00.000Z",
      messageId: "m_in_2"
    });
    assert.equal(db.whatsappConversations.length, 2, "Não pode abrir nova conversa sem 9º dígito");
    assert.equal(canonical.messages.length, 4);
    assert.equal(canonical.aiPaused, true);

    // syncWhatsappConversationsStore também mantém unificado
    syncWhatsappConversationsStore(db, true);
    assert.equal(db.whatsappConversations.length, 2);
  });
});

describe("#INS-086 & #INS-089 — Pré-Check-in idempotente, veículo preservado, auditLog & Funil monotônico (HTTP isolado)", () => {
  const TEST_PORT = 3992;
  const BASE_URL = `http://127.0.0.1:${TEST_PORT}`;
  const isolatedDbPath = path.join(rootDir, `data/test-ins-085-089-${Date.now()}.json`);
  let serverProcess = null;

  function killProcessTree(pid) {
    if (!pid) return;
    try {
      execSync(`taskkill /F /T /PID ${pid}`, { stdio: "ignore" });
    } catch (_) {}
  }

  function readIsolatedDb() {
    return JSON.parse(fs.readFileSync(isolatedDbPath, "utf-8"));
  }

  before(async () => {
    const seedDb = {
      settings: {
        checkinProvider: "proprio",
        receptionEmail: "portaria@teste.corpflats.local",
        garageEmail: "garagem@teste.corpflats.local",
        buildingName: "Edifício Soho Residence Service",
        emailSettings: { enabled: false }
      },
      zapiConfig: {
        enabled: false,
        instanceId: "",
        token: "",
        testModeOnly: true
      },
      flats: [{ id: 12, number: "212", receptionEmail: "portaria@teste.corpflats.local" }],
      guests: [
        {
          id: 500,
          guestCode: "HOSP-00500",
          name: "Ana Carolina Teste",
          fullName: "Ana Carolina Teste",
          document: "12345678901",
          documentNumber: "12345678901",
          phone: "5522999887766",
          email: "ana.teste@example.com",
          vehiclePlate: "KXV0B59",
          vehicleBrand: "Honda",
          vehicleModel: "HR-V",
          vehicleColor: "Prata"
        }
      ],
      reservations: [
        {
          id: 1100,
          code: "RES-212-1100",
          flatId: 12,
          flatNumber: "212",
          guestId: 500,
          guestCode: "HOSP-00500",
          guestName: "Ana Carolina Teste",
          guestDocument: "12345678901",
          guestPhone: "5522999887766",
          guestEmail: "ana.teste@example.com",
          checkinDate: todayIso,
          checkoutDate: tomorrowIso,
          guestCount: 1,
          adults: 1,
          status: "confirmada",
          paymentStatus: "pago_total",
          totalAmount: 350,
          paidAmount: 350,
          channel: "site_direto",
          vehiclePlate: "KXV0B59",
          vehicle: {
            plate: "KXV0B59",
            brand: "Honda",
            model: "HR-V",
            color: "Prata",
            garageNotifiedAt: "2026-12-03T12:00:00.000Z",
            lastNotifiedPlate: "KXV0B59",
            lastNotifiedSignature: "KXV0B59|HONDA|HR-V|PRATA"
          },
          guests: [
            {
              index: 1,
              guestId: 500,
              name: "Ana Carolina Teste",
              cpf: "12345678901",
              phone: "5522999887766",
              email: "ana.teste@example.com",
              hasCompletedCheckin: false
            }
          ]
        }
      ],
      fnrhWhatsappOtps: [
        {
          id: "otp_test_1100",
          reservationId: 1100,
          reservationCode: "RES-212-1100",
          guestIndex: 1,
          phone: "5522999887766",
          code: "654321",
          superseded: false,
          verified: false,
          consumedByCheckin: false,
          expiresAt: new Date(Date.now() + 10 * 60 * 1000).toISOString()
        }
      ],
      fnrhAuditDocuments: [],
      garageAuthorizations: [],
      reservationCommunications: [],
      notifications: [],
      abandonedCarts: [
        {
          id: 62,
          sessionId: "sess_legacy_62",
          currentStep: 4,
          currentStepName: "personalizacao_extras",
          guestName: "Fabiana Caetano",
          guestPhone: "22998765432",
          guestEmail: "fabiana@example.com",
          checkinDate: tomorrowIso,
          checkoutDate: addDaysIso(todayIso, 3),
          totalAmount: 576.22,
          status: "pesquisando",
          createdAt: new Date(Date.now() - 2 * 3600 * 1000).toISOString(),
          updatedAt: new Date(Date.now() - 2 * 3600 * 1000).toISOString(),
          recoveryMessageSent: false
        }
      ],
      funnelEvents: []
    };

    fs.writeFileSync(isolatedDbPath, JSON.stringify(seedDb, null, 2), "utf-8");

    serverProcess = spawn("node", ["artifacts/api-server/demo-server.mjs"], {
      cwd: rootDir,
      env: {
        ...process.env,
        PORT: String(TEST_PORT),
        DATA_FILE: isolatedDbPath,
        DATABASE_FILE: isolatedDbPath,
        DATABASE_URL: "",
        NODE_ENV: "test"
      },
      stdio: "pipe"
    });

    let ready = false;
    for (let i = 0; i < 60; i++) {
      try {
        const res = await fetch(`${BASE_URL}/api/system/version`);
        if (res.ok) { ready = true; break; }
      } catch (_) {}
      await new Promise(r => setTimeout(r, 250));
    }
    if (!ready) throw new Error(`Servidor isolado não subiu na porta ${TEST_PORT}`);
  });

  after(() => {
    if (serverProcess && serverProcess.pid) killProcessTree(serverProcess.pid);
    try {
      if (fs.existsSync(isolatedDbPath)) fs.unlinkSync(isolatedDbPath);
    } catch (_) {}
  });

  it("#INS-086: preserva garageNotifiedAt, grava auditLog com aridade correta e torna retry com mesmo OTP 100% idempotente", async () => {
    const payload = {
      reservationId: 1100,
      code: "RES-212-1100",
      guestIndex: 1,
      whatsappOtp: "654321",
      fullName: "Ana Carolina Teste",
      document: "12345678901",
      phone: "5522999887766",
      email: "ana.teste@example.com",
      birthDate: "1990-05-15",
      city: "Rio de Janeiro",
      state: "RJ",
      vehiclePlate: "KXV0B59",
      vehicleBrand: "Honda",
      vehicleModel: "HR-V",
      vehicleColor: "Prata",
      signatureBase64: SAMPLE_SIG
    };

    // 1º envio legítimo
    const res1 = await fetch(`${BASE_URL}/api/pms/pre-checkin`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    assert.equal(res1.status, 200);
    const json1 = await res1.json();
    assert.equal(json1.success, true);
    assert.ok(json1.fnrhDocument?.documentUuid, "Deve gerar 1º FNRH PDF");

    const dbAfter1 = readIsolatedDb();
    const rAfter1 = dbAfter1.reservations.find(x => x.id === 1100);
    assert.equal(rAfter1.vehicle.garageNotifiedAt, "2026-12-03T12:00:00.000Z", "syncBidirectionalGuestProfile NÃO pode apagar garageNotifiedAt para a mesma placa");
    assert.equal(dbAfter1.garageAuthorizations.length, 0, "Não deve reenviar autorização de garagem já enviada com a mesma assinatura");

    const preCheckinAudit = (rAfter1.auditLogs || []).find(a => a.action === "pre_checkin_completed");
    assert.ok(preCheckinAudit, "addReservationAuditLog deve gravar action='pre_checkin_completed' corretamente");
    assert.equal(preCheckinAudit.source, "Check-in Digital (FNRH)");
    assert.equal(preCheckinAudit.actor?.name, "Ana Carolina Teste");

    const docsCount1 = dbAfter1.fnrhAuditDocuments.length;
    const notifCount1 = dbAfter1.notifications.filter(n => n.category === "pre_checkin").length;
    const commCount1 = dbAfter1.reservationCommunications.length;
    assert.equal(docsCount1, 1);
    assert.equal(notifCount1, 1);

    // 2º envio duplicado com o MESMO OTP (simulando retry após timeout) -> resposta idempotente 200 sem duplicar efeitos colaterais
    const res2 = await fetch(`${BASE_URL}/api/pms/pre-checkin`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    assert.equal(res2.status, 200);
    const json2 = await res2.json();
    assert.equal(json2.success, true);
    assert.equal(json2.idempotentReplay, true);
    assert.equal(json2.alreadyCompleted, true);
    assert.equal(json2.fnrhDocument?.documentUuid, json1.fnrhDocument.documentUuid, "Deve devolver o MESMO FNRH sem gerar 2º PDF");

    const dbAfter2 = readIsolatedDb();
    assert.equal(dbAfter2.fnrhAuditDocuments.length, docsCount1, "Não pode duplicar FNRH PDF");
    assert.equal(dbAfter2.notifications.filter(n => n.category === "pre_checkin").length, notifCount1, "Não pode duplicar notificação pre_checkin");
    assert.equal(dbAfter2.reservationCommunications.length, commCount1, "Não pode duplicar e-mail de recepção/garagem");

    // 3º teste: tentar reutilizar OTP já consumido em uma re-assinatura -> bloqueado com 400 otpAlreadyConsumed
    const res3 = await fetch(`${BASE_URL}/api/pms/pre-checkin`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...payload, resign: "1", isReSignature: true })
    });
    assert.equal(res3.status, 400);
    const json3 = await res3.json();
    assert.equal(json3.otpAlreadyConsumed, true);
  });

  it("#INS-089: POST /api/funnel/track bloqueia regressão para 'pesquisando' e analytics/abandoned-carts resgatam carrinho legado #62", async () => {
    const sessionId = "sess_monotonic_089";

    // Avança até Etapa 4 (checkout com telefone)
    const rStep4 = await fetch(`${BASE_URL}/api/funnel/track`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sessionId,
        step: 4,
        stepName: "checkout_pagamento",
        guestName: "Lead Quente",
        guestPhone: "22999112233",
        guestEmail: "lead@example.com",
        checkinDate: tomorrowIso,
        checkoutDate: addDaysIso(todayIso, 3),
        totalAmount: 620,
        status: "em_andamento"
      })
    });
    assert.equal(rStep4.status, 200);
    const jStep4 = await rStep4.json();
    assert.equal(jStep4.cart.status, "em_andamento");
    assert.equal(jStep4.cart.currentStep, 4);
    assert.equal(jStep4.cart.currentStepName, "checkout_pagamento");

    // Visitante clica Voltar para Etapa 2 enviando status="pesquisando"
    const rBack2 = await fetch(`${BASE_URL}/api/funnel/track`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sessionId,
        step: 2,
        stepName: "personalizacao_extras",
        status: "pesquisando"
      })
    });
    assert.equal(rBack2.status, 200);
    const jBack2 = await rBack2.json();
    assert.equal(jBack2.cart.status, "em_andamento", "Voltar para Etapa 2 JAMAIS pode rebaixar status para 'pesquisando'");
    assert.equal(jBack2.cart.currentStep, 4);
    assert.equal(jBack2.cart.currentStepName, "checkout_pagamento", "Não deve sobrescrever stepName de etapa mais avançada");

    // GET /api/funnel/analytics e /api/marketing/abandoned-carts contabilizam tanto o carrinho #62 legado quanto o novo lead
    const analyticsRes = await fetch(`${BASE_URL}/api/funnel/analytics`);
    assert.equal(analyticsRes.status, 200);
    const analyticsJson = await analyticsRes.json();
    assert.equal(analyticsJson.funnel.totalAbandonedCount, 2, "Deve contar carrinho #62 legado ('pesquisando' etapa 4) + lead quente atual");
    assert.ok(Math.abs(analyticsJson.funnel.totalAbandonedAmount - (576.22 + 620)) < 0.01);

    const abandonedRes = await fetch(`${BASE_URL}/api/marketing/abandoned-carts`);
    assert.equal(abandonedRes.status, 200);
    const abandonedJson = await abandonedRes.json();
    assert.equal(abandonedJson.stats.totalAbandoned, 2);
    assert.ok(Math.abs(abandonedJson.stats.totalAbandonedAmount - (576.22 + 620)) < 0.01);
  });
});
