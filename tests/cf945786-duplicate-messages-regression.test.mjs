import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

process.env.NODE_ENV = "test";

const ROOT_DIR = process.cwd();
const REAL_DB_PATH = path.join(ROOT_DIR, "data", "database.json");
const realDbExists = fs.existsSync(REAL_DB_PATH);
const initialRealDbHash = realDbExists
  ? crypto.createHash("sha256").update(fs.readFileSync(REAL_DB_PATH)).digest("hex")
  : null;

const {
  DEFAULT_WHATSAPP_TEMPLATES,
  sendZapiMessage,
  sendZapiDocument,
  recordZapiWebhookDeliveryOrStatus,
  clearZapiDeliveryWatchdogStateForTest,
  markZapiOutboundAckAlive,
  syncWhatsappConversationsStore,
  checkAndTriggerCleaningDelayAlerts
} = await import("../artifacts/api-server/zapi-service.mjs");

const originalFetch = globalThis.fetch;

describe("Regressão CF-945786: Proteção anti-duplicata no Watchdog, Carência 13:45, PIX pago e Histórico/Chat", () => {
  after(() => {
    globalThis.fetch = originalFetch;
    clearZapiDeliveryWatchdogStateForTest();
    if (realDbExists && initialRealDbHash) {
      const finalHash = crypto.createHash("sha256").update(fs.readFileSync(REAL_DB_PATH)).digest("hex");
      assert.equal(finalHash, initialRealDbHash, "data/database.json real NÃO pode ser alterado durante o teste");
    }
  });

  it("1. Watchdog adia reenvio quando há PDF pesado recente na fila da Z-API e card ainda não recebeu SENT — evitando duplicata CF-945786", async () => {
    const zapiCalls = [];
    let btnSeq = 0;
    globalThis.fetch = async (url, init) => {
      const u = String(url);
      const body = init?.body ? JSON.parse(init.body) : {};
      zapiCalls.push({ url: u, body });
      if (u.includes("/send-document/")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ messageId: "3EB0MANUAL_PDF_408", zaapId: "ZAAP_PDF_408" })
        };
      }
      if (u.includes("/send-button-actions")) {
        btnSeq++;
        return {
          ok: true,
          status: 200,
          json: async () => ({
            messageId: btnSeq === 1 ? "3EB0CLEAN_DELAY_ORIG" : `3EB0CLEAN_DELAY_DUP_${btnSeq}`,
            zaapId: `ZAAP_CLEAN_${btnSeq}`
          })
        };
      }
      return { ok: true, status: 200, json: async () => ({ messageId: "3EB0FALLBACK_TXT" }) };
    };

    try {
      clearZapiDeliveryWatchdogStateForTest();
      markZapiOutboundAckAlive(Date.now());
      const mockDb = {
        zapiConfig: {
          enabled: true,
          instanceId: "MOCK_INST_CF945786",
          token: "MOCK_TOK_CF945786",
          testModeOnly: false,
          deliveryMode: "buttons",
          portalPreviewImage: "https://corpflats.com.br/previews/v3/portal-preview.jpg"
        },
        whatsappConversations: [],
        whatsappHistory: [],
        reservations: []
      };

      // 1) Envia PDF pesado (Manual do Hóspede) que congestiona a fila interna da Z-API
      const docRes = await sendZapiDocument(mockDb.zapiConfig, {
        phone: "5528981141553",
        document: "https://corpflats.com.br/api/storage/files/documents/Manual_do_Hospede_CorpFlats.pdf",
        fileName: "Manual_do_Hospede_CorpFlats.pdf",
        caption: "Manual do Hóspede",
        channelId: "guest_schedule",
        triggerEvent: "sameday_reservation",
        db: mockDb
      });
      assert.equal(docRes.success, true);

      // 2) Logo atrás, envia card de botões com imagem (sem receber SENT ainda porque está atrás do PDF na Z-API)
      const btnRes = await sendZapiMessage(mockDb.zapiConfig, {
        phone: "5528981141553",
        message: "Olá, *Leonardo*! Nossa equipe de governança está finalizando o Flat 408.",
        footer: "CorpFlats • Governança & Recepção",
        buttons: [
          { id: "btn_portal", type: "URL", label: "🏨 Informar no Portal", url: "https://corpflats.com.br/minha-reserva/CF-945786" }
        ],
        channelId: "guest_schedule",
        triggerEvent: "checkin_cleaning_delay",
        db: mockDb,
        _deliveryWatchdogDelayMs: 60
      });
      assert.equal(btnRes.success, true);
      assert.equal(btnRes.messageId, "3EB0CLEAN_DELAY_ORIG");

      // 3) Após 75ms (> 60ms do 1º timer), watchdog deve ter ADIADO (não reenviou duplicata!)
      await new Promise((r) => setTimeout(r, 75));
      const btnCallsMid = zapiCalls.filter((c) => /\/send-button-actions$/.test(c.url));
      assert.equal(btnCallsMid.length, 1, "Watchdog deve adiar reenvio enquanto PDF pesado anterior drena na Z-API");

      // 4) Z-API finalmente entrega o PDF e o card original logo na janela adiada
      recordZapiWebhookDeliveryOrStatus(
        { type: "MessageStatusCallback", status: "RECEIVED", ids: ["3EB0MANUAL_PDF_408"], phone: "5528981141553" },
        mockDb
      );
      recordZapiWebhookDeliveryOrStatus(
        { type: "MessageStatusCallback", status: "RECEIVED", ids: ["3EB0CLEAN_DELAY_ORIG"], phone: "5528981141553" },
        mockDb
      );

      // 5) Após janela adiada expirar, nenhuma duplicata foi enviada!
      await new Promise((r) => setTimeout(r, 120));
      const btnCallsFinal = zapiCalls.filter((c) => /\/send-button-actions$/.test(c.url));
      assert.equal(btnCallsFinal.length, 1, "Card original entregue na janela adiada NÃO pode gerar duplicata");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("2. checkAndTriggerCleaningDelayAlerts aplica carência de 30min pós-confirmação same-day e respeita ETA informado no Pré-Check-in hoje", async () => {
    const TODAY = "2026-12-22";
    const makeDb = (resOverrides = {}) => ({
      zapiConfig: {
        enabled: true,
        instanceId: "",
        token: "",
        testModeOnly: false,
        channels: { guest_schedule: { enabled: true, testMode: false } }
      },
      settings: { checkinTime: "14:00", checkoutTime: "12:00", emailSettings: { enabled: false } },
      whatsappTemplates: structuredClone(DEFAULT_WHATSAPP_TEMPLATES),
      flats: [{ id: 8, number: "408", isOccupied: false }],
      cleaningRequests: [
        { id: 901, flatId: 8, flatNumber: "408", requestDate: TODAY, status: "cleaning_now" }
      ],
      reservations: [
        {
          id: 1252,
          code: "CF-945786",
          flatId: 8,
          flatNumber: "408",
          guestName: "Leonardo Portugal Federici",
          guestPhone: "5528981141553",
          checkinDate: TODAY,
          checkoutDate: "2026-12-24",
          status: "confirmada",
          paymentStatus: "pago_total",
          createdAt: `${TODAY}T16:44:15.452Z`,
          paidAt: `${TODAY}T16:46:40.393Z`,
          confirmationWhatsappSentAt: `${TODAY}T16:47:01.697Z`,
          ...resOverrides
        }
      ],
      whatsappQueue: [],
      whatsappHistory: [],
      whatsappConversations: [],
      emailQueue: []
    });

    // Cenário A: Reserva confirmada às 13:46 (16:46Z) -> às 13:47 e 14:00 NÃO dispara em cima do sameday_reservation!
    const dbA = makeDb();
    await checkAndTriggerCleaningDelayAlerts(dbA, () => {}, () => {}, "https://corpflats.com.br", new Date(`${TODAY}T13:47:00-03:00`));
    assert.equal(dbA.whatsappHistory.filter((h) => h.triggerEvent === "checkin_cleaning_delay").length, 0, "Não deve disparar 1 min após confirmação same-day");
    assert.equal(dbA.reservations[0].cleaningDelayAlertSentDate, undefined, "Carência não deve marcar alerta como já enviado");

    await checkAndTriggerCleaningDelayAlerts(dbA, () => {}, () => {}, "https://corpflats.com.br", new Date(`${TODAY}T14:05:00-03:00`));
    assert.equal(dbA.whatsappHistory.filter((h) => h.triggerEvent === "checkin_cleaning_delay").length, 0, "Não deve disparar com 18 min pós-confirmação same-day");

    // Passados > 30 min (14:20 BRT) sem ETA informado e flat ainda sujo -> dispara 1 vez de forma limpa
    await checkAndTriggerCleaningDelayAlerts(dbA, () => {}, () => {}, "https://corpflats.com.br", new Date(`${TODAY}T14:20:00-03:00`));
    assert.equal(dbA.whatsappHistory.filter((h) => h.triggerEvent === "checkin_cleaning_delay").length, 1, "Após 30 min sem ETA e flat ainda sujo, deve disparar 1 vez");

    // Cenário B: Hóspede preencheu Pré-Check-in hoje com ETA 16:00 -> às 14:20 NÃO pergunta previsão novamente!
    const dbB = makeDb({
      preCheckinCompleted: true,
      fnhrCompleted: true,
      estimatedArrivalTime: "16:00",
      checkedInAt: `${TODAY}T16:56:52.955Z`,
      updatedAt: `${TODAY}T16:56:52.955Z`
    });
    await checkAndTriggerCleaningDelayAlerts(dbB, () => {}, () => {}, "https://corpflats.com.br", new Date(`${TODAY}T14:20:00-03:00`));
    assert.equal(dbB.whatsappHistory.filter((h) => h.triggerEvent === "checkin_cleaning_delay").length, 0, "Hóspede que já informou ETA futuro (16:00) no Pré-Check-in hoje não deve receber cobrança de previsão");
  });

  it("3. PIX Companion Watchdog NÃO envia PIX em texto puro se a reserva já tiver sido paga/confirmada antes do timer", async () => {
    const zapiCalls = [];
    const pixCode = "00020101021226930014BR.GOV.BCB.PIX2571spi-qrcode.bancointer.com.br/spi/pj/v2/cf945786paidguard6304ABCD";
    globalThis.fetch = async (url, init) => {
      const u = String(url);
      const body = init?.body ? JSON.parse(init.body) : {};
      zapiCalls.push({ url: u, body });
      if (u.includes("/send-button-actions")) {
        return { ok: true, status: 200, json: async () => ({ messageId: "3EB0PRE_PAID_BTN", zaapId: "ZAAP_PRE_PAID" }) };
      }
      if (u.includes("/send-button-otp")) {
        return { ok: true, status: 200, json: async () => ({ messageId: "3EB0PRE_PAID_OTP", zaapId: "ZAAP_PRE_OTP" }) };
      }
      return { ok: true, status: 200, json: async () => ({ messageId: "3EB0RAW_PIX_TXT" }) };
    };

    try {
      clearZapiDeliveryWatchdogStateForTest();
      markZapiOutboundAckAlive(Date.now());
      const mockDb = {
        zapiConfig: {
          enabled: true,
          instanceId: "MOCK_INST_PIX_PAID",
          token: "MOCK_TOK_PIX_PAID",
          testModeOnly: false,
          deliveryMode: "buttons"
        },
        whatsappConversations: [],
        whatsappHistory: [],
        reservations: [
          {
            id: 1252,
            code: "CF-945786",
            status: "pre_reserva",
            paymentStatus: "pendente",
            pixCopiaECola: pixCode
          }
        ]
      };

      await sendZapiMessage(mockDb.zapiConfig, {
        phone: "5528981141553",
        message: "Olá, *Leonardo*! Sua pré-reserva está aguardando PIX.",
        footer: "CorpFlats",
        buttons: [
          { id: "btn_pagar", type: "URL", label: "💳 Ver Reserva", url: "https://corpflats.com.br/minha-reserva/CF-945786" },
          { id: "btn_pix", type: "COPY", label: "📋 Copiar PIX", copyCode: pixCode, url: "https://corpflats.com.br/copiar-pix/CF-945786" }
        ],
        channelId: "guest_schedule",
        triggerEvent: "pre_reservation_created",
        db: mockDb,
        _deliveryWatchdogDelayMs: 30
      });

      // Confirma o card principal, e hóspede PAGA antes do OTP watchdog disparar (~78ms)
      recordZapiWebhookDeliveryOrStatus(
        { type: "MessageStatusCallback", status: "RECEIVED", ids: ["3EB0PRE_PAID_BTN"], phone: "5528981141553" },
        mockDb
      );
      mockDb.reservations[0].status = "confirmada";
      mockDb.reservations[0].paymentStatus = "pago_total";

      await new Promise((r) => setTimeout(r, 130));
      const rawPixTexts = zapiCalls.filter((c) => /\/send-text$/.test(c.url) && c.body?.message === pixCode);
      assert.equal(rawPixTexts.length, 0, "Watchdog do PIX não pode disparar código PIX puro após a reserva já estar paga/confirmada");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("4. syncWhatsappConversationsStore NÃO injeta bolha duplicada de whatsappHistory quando messageId/split_buttons já existe no chat", () => {
    const db = {
      reservations: [],
      whatsappConversations: [
        {
          id: "5528981141553",
          phone: "5528981141553",
          name: "Leonardo Portugal Federici",
          isGroup: false,
          messages: [
            {
              id: "3EB02BA706D523BA45A97B",
              messageId: "3EB02BA706D523BA45A97B",
              zapiMessageId: "01A29EA60E017E9B93CA69ED86EE7CFB",
              fromMe: true,
              triggerEvent: "sameday_reservation",
              reservationCode: "CF-945786",
              text: "🎁 *Benefício Exclusivo — Early Check-in a partir das 10:00:* ...",
              timestamp: "2026-12-22T16:46:55.000Z",
              status: "read"
            }
          ]
        }
      ],
      whatsappHistory: [
        {
          id: "auto_1797958021697_i4tl",
          reservationCode: "CF-945786",
          guestPhone: "5528981141553",
          triggerEvent: "sameday_reservation",
          messageId: "3EB02BA706D523BA45A97B",
          zaapId: "01A29EA60E017E9B93CA69ED86EE7CFB",
          message: "Olá, *Leonardo*! ✅\nSeu pagamento foi confirmado!\n\n🎁 *Benefício Exclusivo — Early Check-in a partir das 10:00:* ...",
          documentUrl: "/api/storage/files/documents/Manual_do_Hospede_CorpFlats.pdf",
          status: "sent",
          deliveryStatus: "pending_ack",
          sentAt: "2026-12-22T16:47:01.697Z"
        }
      ]
    };

    syncWhatsappConversationsStore(db, true);
    const conv = db.whatsappConversations.find((c) => c.phone === "5528981141553");
    assert.equal(conv.messages.length, 1, "syncWhatsappConversationsStore não pode criar bolha fantasma auto_... quando messageId já existe na conversa");
  });

  it("5. syncWhatsappHistoryDeliveryStatus atualiza itens recentes no índice 0 (após pruneDatabase ordenar do mais novo para o mais antigo)", () => {
    const history = [
      {
        id: "auto_newest_cf945786",
        reservationCode: "CF-945786",
        guestPhone: "5528981141553",
        triggerEvent: "checkin_cleaning_delay",
        status: "sent",
        deliveryStatus: "pending_ack",
        messageId: "3EB0234CDCD504772CEC6E",
        zaapId: "01A29EA639A27646A0209214691AE19E",
        sentAt: "2026-12-22T16:47:03.671Z"
      }
    ];
    for (let i = 0; i < 450; i++) {
      history.push({
        id: `auto_old_${i}`,
        reservationCode: `OLD-${i}`,
        guestPhone: "5522999990000",
        status: "sent",
        deliveryStatus: "read",
        messageId: `3EB0OLD_${i}`,
        sentAt: "2026-10-01T12:00:00.000Z"
      });
    }
    const db = { whatsappHistory: history, whatsappConversations: [] };
    const out = recordZapiWebhookDeliveryOrStatus(
      { type: "MessageStatusCallback", status: "READ", ids: ["3EB0234CDCD504772CEC6E"], phone: "5528981141553" },
      db
    );
    assert.equal(out.confirmed, true);
    assert.equal(db.whatsappHistory[0].deliveryStatus, "read", "Item recente no topo do histórico (índice 0 pós-prune) deve ser atualizado para 'read'");
    assert.equal(db.whatsappHistory[0].whatsappSentConfirmed, true);
  });
});
