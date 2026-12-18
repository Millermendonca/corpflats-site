import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";

const ROOT_DIR = process.cwd();
const REAL_DB_PATH = path.join(ROOT_DIR, "data", "database.json");
const realDbExists = fs.existsSync(REAL_DB_PATH);
const initialRealDbHash = realDbExists
  ? crypto.createHash("sha256").update(fs.readFileSync(REAL_DB_PATH)).digest("hex")
  : null;

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "corpflats-regua-fix-"));
const tmpDbPath = path.join(tmpDir, "database.json");
const TEST_PORT = 43917;

process.env.NODE_ENV = "test";
process.env.DATA_FILE = tmpDbPath;
process.env.DATABASE_FILE = tmpDbPath;
process.env.PORT = String(TEST_PORT);
process.env.DATABASE_URL = "";

const todayIso = new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 10);
const plus2Days = new Date(Date.now() - 3 * 3600 * 1000 + 2 * 86400000).toISOString().slice(0, 10);
const plus4Days = new Date(Date.now() - 3 * 3600 * 1000 + 4 * 86400000).toISOString().slice(0, 10);
const plus6Days = new Date(Date.now() - 3 * 3600 * 1000 + 6 * 86400000).toISOString().slice(0, 10);
const plus8Days = new Date(Date.now() - 3 * 3600 * 1000 + 8 * 86400000).toISOString().slice(0, 10);
const plus10Days = new Date(Date.now() - 3 * 3600 * 1000 + 10 * 86400000).toISOString().slice(0, 10);
const plus12Days = new Date(Date.now() - 3 * 3600 * 1000 + 12 * 86400000).toISOString().slice(0, 10);
const plus14Days = new Date(Date.now() - 3 * 3600 * 1000 + 14 * 86400000).toISOString().slice(0, 10);
const plus16Days = new Date(Date.now() - 3 * 3600 * 1000 + 16 * 86400000).toISOString().slice(0, 10);

const initialMockDb = {
  users: [],
  flats: [
    { id: 14, number: "114", colName: "114 Casal", status: "clean", active: true },
    { id: 15, number: "115", colName: "115 Casal", status: "clean", active: true },
    { id: 48, number: "408", colName: "408 Casal", status: "clean", active: true }
  ],
  guests: [],
  companies: [],
  agencies: [],
  reservations: [
    // Caso 2A: Pacote OTA multi-flat confirmado (ex: Booking 2 flats) onde #RES-114-9502 aguarda cadastro do hóspede
    {
      id: 9502,
      code: "RES-114-9502",
      reservationCode: "RES-114-9502",
      packageId: "PKG-OTA9502",
      packageCode: "PKG-OTA9502",
      isPackageReservation: true,
      packageIndex: 1,
      packageTotalFlats: 2,
      packageActiveFlats: 2,
      isPackagePrimary: true,
      requesterPortalToken: "REQ_TEST_9502",
      requesterType: "other_person",
      requesterIsGuest1: false,
      requesterName: "Solicitante Booking",
      requesterPhone: "22998000001",
      requesterEmail: "solicitante@example.com",
      requesterInfo: { name: "Solicitante Booking", phone: "22998000001", whatsapp: "22998000001", email: "solicitante@example.com", type: "other_person" },
      informGuestsLater: true,
      guestPending: true,
      hideFinancialForGuest: true,
      nfHideFromGuest: true,
      flatId: 14,
      flatNumber: "114",
      guestName: "A Definir (Aguardando Solicitante)",
      guestPhone: "",
      guestEmail: "",
      guests: [{ index: 1, isMain: true, name: "", phone: "", email: "", cpf: "", informLater: true }],
      checkinDate: plus2Days,
      checkoutDate: plus4Days,
      checkinTime: "14:00",
      checkoutTime: "12:00",
      guestCount: 1,
      adults: 1,
      totalAmount: 500,
      paidAmount: 500,
      paymentStatus: "pago_total",
      channel: "booking",
      status: "confirmada",
      createdAt: new Date().toISOString()
    },
    {
      id: 9503,
      code: "RES-115-9503",
      reservationCode: "RES-115-9503",
      packageId: "PKG-OTA9502",
      packageCode: "PKG-OTA9502",
      isPackageReservation: true,
      packageIndex: 2,
      packageTotalFlats: 2,
      packageActiveFlats: 2,
      isPackagePrimary: false,
      requesterPortalToken: "REQ_TEST_9502",
      requesterType: "other_person",
      requesterIsGuest1: false,
      requesterName: "Solicitante Booking",
      requesterPhone: "22998000001",
      requesterEmail: "solicitante@example.com",
      requesterInfo: { name: "Solicitante Booking", phone: "22998000001", whatsapp: "22998000001", email: "solicitante@example.com", type: "other_person" },
      informGuestsLater: true,
      guestPending: true,
      hideFinancialForGuest: true,
      nfHideFromGuest: true,
      flatId: 15,
      flatNumber: "115",
      guestName: "A Definir (Aguardando Solicitante)",
      guestPhone: "",
      guestEmail: "",
      guests: [{ index: 1, isMain: true, name: "", phone: "", email: "", cpf: "", informLater: true }],
      checkinDate: plus2Days,
      checkoutDate: plus4Days,
      checkinTime: "14:00",
      checkoutTime: "12:00",
      guestCount: 1,
      adults: 1,
      totalAmount: 500,
      paidAmount: 500,
      paymentStatus: "pago_total",
      channel: "booking",
      status: "confirmada",
      createdAt: new Date().toISOString()
    },
    // Caso 2B: Item de pacote editado individualmente via PUT /api/pms/reservations/:id com informGuestsLater=true
    {
      id: 9504,
      code: "RES-114-9504",
      reservationCode: "RES-114-9504",
      packageId: "PKG-SINGLEEDIT",
      packageCode: "PKG-SINGLEEDIT",
      isPackageReservation: true,
      packageIndex: 1,
      packageTotalFlats: 2,
      packageActiveFlats: 2,
      requesterType: "other_person",
      requesterIsGuest1: false,
      requesterName: "Empresa XYZ",
      requesterPhone: "22998000002",
      requesterInfo: { name: "Empresa XYZ", phone: "22998000002", type: "other_person" },
      informGuestsLater: true,
      guestPending: true,
      hideFinancialForGuest: true,
      flatId: 14,
      flatNumber: "114",
      guestName: "A Definir (Aguardando Solicitante)",
      guestPhone: "",
      guests: [{ index: 1, isMain: true, name: "", phone: "", email: "", cpf: "", informLater: true }],
      checkinDate: plus6Days,
      checkoutDate: plus8Days,
      guestCount: 1,
      adults: 1,
      totalAmount: 480,
      paidAmount: 480,
      paymentStatus: "pago_total",
      channel: "booking",
      status: "confirmada",
      createdAt: new Date().toISOString()
    },
    // Caso 2C: Reserva avulsa que já tinha telefone salvo enquanto nome estava pendente
    {
      id: 9505,
      code: "RES-114-9505",
      reservationCode: "RES-114-9505",
      flatId: 14,
      flatNumber: "114",
      guestName: "A Definir (Aguardando Solicitante)",
      guestPhone: "22997001122",
      guestPending: true,
      informGuestsLater: true,
      guests: [{ index: 1, isMain: true, name: "", phone: "22997001122", informLater: true }],
      checkinDate: plus10Days,
      checkoutDate: plus12Days,
      guestCount: 1,
      adults: 1,
      totalAmount: 450,
      paidAmount: 450,
      paymentStatus: "pago_total",
      channel: "whatsapp",
      status: "confirmada",
      createdAt: new Date().toISOString()
    },
    // Caso 2D: Reserva avulsa atualizada via POST /api/pms/reservations/:code/guest-data
    {
      id: 9506,
      code: "RES-114-9506",
      reservationCode: "RES-114-9506",
      flatId: 14,
      flatNumber: "114",
      guestName: "Hóspede",
      guestPhone: "",
      guestPending: true,
      informGuestsLater: true,
      guests: [{ index: 1, isMain: true, name: "", phone: "", informLater: true }],
      checkinDate: plus14Days,
      checkoutDate: plus16Days,
      guestCount: 1,
      adults: 1,
      totalAmount: 420,
      paidAmount: 420,
      paymentStatus: "pago_total",
      channel: "airbnb",
      status: "confirmada",
      createdAt: new Date().toISOString()
    }
  ],
  cleaningRequests: [],
  whatsappHistory: [],
  whatsappQueue: [],
  whatsappConversations: [],
  emailQueue: [],
  settings: {
    hotelName: "CorpFlats Soho",
    baseUrl: "https://corpflats.com.br",
    checkinTime: "14:00",
    checkoutTime: "12:00",
    emailSettings: { enabled: false }
  },
  zapiConfig: {
    enabled: true,
    instanceId: "",
    token: "",
    testModeOnly: false,
    deliveryMode: "text_links"
  }
};

fs.writeFileSync(tmpDbPath, JSON.stringify(initialMockDb, null, 2), "utf-8");

const serverMod = await import("../artifacts/api-server/demo-server.mjs");
const { db, httpServer } = serverMod;

const zapiMod = await import("../artifacts/api-server/zapi-service.mjs");
const {
  sendZapiMessage,
  recordZapiWebhookDeliveryOrStatus,
  recordZapiDeliveryConfirmation,
  clearZapiDeliveryWatchdogStateForTest,
  markZapiWebhookAlive,
  markZapiOutboundAckAlive,
  isPhoneButtonsUnsupportedRecently,
  isPhoneRichLinkUnsupportedRecently,
  appendMessageToConversation,
  DEFAULT_WHATSAPP_TEMPLATES
} = zapiMod;

const BASE_URL = `http://127.0.0.1:${TEST_PORT}`;

// Intercepta chamadas HTTP apenas para Z-API (nunca para 127.0.0.1 local do Express)
const originalFetch = globalThis.fetch;

describe("Régua WhatsApp: Cadastro de hóspede (#RES-114-9502) e Watchdog/deliveryMode (Flat 408 Ângelo)", () => {
  after(() => {
    globalThis.fetch = originalFetch;
    clearZapiDeliveryWatchdogStateForTest();
    if (httpServer && typeof httpServer.close === "function") {
      httpServer.close();
    }
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch (_) {}
    if (realDbExists && initialRealDbHash) {
      const finalHash = crypto.createHash("sha256").update(fs.readFileSync(REAL_DB_PATH)).digest("hex");
      assert.equal(finalHash, initialRealDbHash, "data/database.json real NÃO pode ser alterado durante o teste");
    }
    setTimeout(() => process.exit(0), 50);
  });

  it("1A. deliveryMode='text_links' salvo no banco NÃO é sobrescrito para 'buttons' na inicialização", () => {
    assert.equal(
      db.zapiConfig.deliveryMode,
      "text_links",
      "Boot do servidor deve preservar deliveryMode='text_links' escolhido pelo administrador"
    );
  });

  it("1B. Flat 408 (Ângelo): Watchdog automático ativo por padrão resgata /send-button-actions descartado silenciosamente quando há ACK outbound (ex: PDF entregue) e NÃO duplica quando há confirmação ou sem ACK outbound", async () => {
    const zapiCalls = [];
      let btnCallSeq = 0;
      globalThis.fetch = async (url, init) => {
      const u = String(url);
      if (u.startsWith(BASE_URL)) return originalFetch(url, init);
      const body = init?.body ? JSON.parse(init.body) : {};
      zapiCalls.push({ url: u, body });
      if (u.includes("/send-button-actions")) {
        btnCallSeq++;
        return {
          ok: true,
          status: 200,
          json: async () => ({
            messageId: btnCallSeq === 1 ? "3EB0ANGELO408DROP" : `3EB0ANGELO408RETRY_${btnCallSeq}`,
            zaapId: `ZAAP_408_${btnCallSeq}`
          })
        };
      }
      if (u.includes("/send-document")) {
        return { ok: true, status: 200, json: async () => ({ messageId: "3EB0ANGELO408PDF1" }) };
      }
      if (u.includes("/send-link")) {
        return { ok: true, status: 200, json: async () => ({ messageId: "3EB0ANGELO408RESCUE" }) };
      }
      return { ok: true, status: 200, json: async () => ({ messageId: "3EB0ANGELO408TXT" }) };
    };

    try {
      // Cenário 1: Sem enableButtonDeliveryWatchdog explícito (padrão produção), botão cai silenciosamente,
      // mas o PDF gera ACK outbound (MessageStatusCallback SENT/RECEIVED) -> Watchdog resgata automaticamente!
      clearZapiDeliveryWatchdogStateForTest();
      const mockDb = {
        zapiConfig: {
          enabled: true,
          instanceId: "MOCK_INST_408",
          token: "MOCK_TOK_408",
          testModeOnly: false,
          deliveryMode: "buttons",
          preCheckinPreviewImage: "https://corpflats.com.br/previews/v3/precheckin-preview.jpg"
        },
        whatsappConversations: [],
        whatsappHistory: [],
        reservations: []
      };

      const msgAngelo = "Olá, *Ângelo*! 🌟✨\nSua reserva no *CorpFlats* (Flat 408) está *Confirmada*!";
      const sendRes = await sendZapiMessage(mockDb.zapiConfig, {
        phone: "5522999114408",
        message: msgAngelo,
        footer: "CorpFlats • Hospedagem Contemporânea",
        buttons: [
          { id: "btn_chk", type: "URL", label: "📝 Fazer Check-in Online", url: "https://corpflats.com.br/pre-checkin/RES-408-0001" },
          { id: "btn_portal", type: "URL", label: "🏨 Ver Minha Reserva", url: "https://corpflats.com.br/minha-reserva/RES-408-0001" }
        ],
        channelId: "guest_schedule",
        triggerEvent: "reservation_created",
        db: mockDb,
        _deliveryWatchdogDelayMs: 45
      });
      assert.equal(sendRes.success, true);
      assert.equal(sendRes.messageId, "3EB0ANGELO408DROP");

      // Simula webhook de ACK outbound de OUTRA mensagem (ex.: o PDF do Manual que chegou 1.2s depois!)
      recordZapiWebhookDeliveryOrStatus(
        { type: "MessageStatusCallback", status: "RECEIVED", ids: ["3EB0ANGELO408PDF1"], phone: "5522999114408" },
        mockDb
      );

      await new Promise((r) => setTimeout(r, 180));

      assert.equal(zapiCalls.length, 4, "Watchdog deve escalar: botões+img -> botões sem img -> /send-link LARGE -> /send-text puro quando nenhum recebe RECEIVED");
      assert.match(zapiCalls[0].url, /\/send-button-actions$/);
      assert.ok(zapiCalls[0].body.image, "1ª tentativa envia card de botões com imagem de cabeçalho");
      assert.match(zapiCalls[1].url, /\/send-button-actions$/);
      assert.equal(zapiCalls[1].body.image, undefined, "Etapa 1 do watchdog retenta botões SEM imagem para preservar botões interativos");
      assert.match(zapiCalls[2].url, /\/send-link$/);
      assert.equal(zapiCalls[2].body.linkType, "LARGE");
      assert.match(zapiCalls[3].url, /\/send-text$/);

      // Cenário 2: Sem ACK outbound (apenas inbound genérico) -> ZERO falso positivo no modo padrão!
      zapiCalls.length = 0;
      clearZapiDeliveryWatchdogStateForTest(mockDb);
      markZapiWebhookAlive(Date.now()); // só inbound, nenhum ACK outbound
      await sendZapiMessage(mockDb.zapiConfig, {
        phone: "5522999114408",
        message: msgAngelo,
        footer: "CorpFlats",
        buttons: [{ id: "btn_portal", type: "URL", label: "🏨 Ver Minha Reserva", url: "https://corpflats.com.br/minha-reserva/RES-408-0001" }],
        channelId: "guest_schedule",
        triggerEvent: "reservation_created",
        db: mockDb,
        _deliveryWatchdogDelayMs: 45
      });
      await new Promise((r) => setTimeout(r, 130));
      assert.equal(zapiCalls.length, 1, "Sem ACK outbound recente no modo padrão, watchdog NÃO deve gerar falso positivo");

      // Cenário 3: MessageStatusCallback com status ERROR/FAILED NÃO confirma entrega e aciona resgate!
      zapiCalls.length = 0;
      clearZapiDeliveryWatchdogStateForTest(mockDb);
      const errRes = await sendZapiMessage(mockDb.zapiConfig, {
        phone: "5522999114408",
        message: msgAngelo,
        footer: "CorpFlats",
        buttons: [{ id: "btn_portal", type: "URL", label: "🏨 Ver Minha Reserva", url: "https://corpflats.com.br/minha-reserva/RES-408-0001" }],
        channelId: "guest_schedule",
        triggerEvent: "reservation_created",
        db: mockDb,
        _deliveryWatchdogDelayMs: 50
      });
      appendMessageToConversation(mockDb, {
        phone: "5522999114408",
        senderName: "CorpFlats",
        fromMe: true,
        text: msgAngelo,
        type: "text",
        status: "sent",
        timestamp: new Date().toISOString(),
        messageId: errRes.messageId
      });
      const failOut = recordZapiWebhookDeliveryOrStatus(
        { type: "MessageStatusCallback", status: "ERROR", ids: [errRes.messageId], phone: "5522999114408" },
        mockDb
      );
      assert.equal(failOut.confirmed, false, "Status ERROR nunca pode confirmar entrega");
      assert.equal(failOut.failed, true, "Status ERROR deve ser marcado como falha explícita");

      await new Promise((r) => setTimeout(r, 180));
      assert.equal(zapiCalls.length, 4, "Status ERROR da Z-API deve tentar botões sem imagem, /send-link e por fim /send-text puro");
      assert.match(zapiCalls[1].url, /\/send-button-actions$/);
      assert.equal(zapiCalls[1].body.image, undefined);
      assert.match(zapiCalls[2].url, /\/send-link$/);
      assert.match(zapiCalls[3].url, /\/send-text$/);

      // Cenário 4: Quando MessageStatusCallback RECEIVED confirma o próprio card (inclusive via zaapId!) -> ZERO duplicata!
      zapiCalls.length = 0;
      clearZapiDeliveryWatchdogStateForTest(mockDb);
      markZapiOutboundAckAlive(Date.now());
      const okRes = await sendZapiMessage(mockDb.zapiConfig, {
        phone: "5522999114408",
        message: msgAngelo,
        footer: "CorpFlats",
        buttons: [{ id: "btn_portal", type: "URL", label: "🏨 Ver Minha Reserva", url: "https://corpflats.com.br/minha-reserva/RES-408-0001" }],
        channelId: "guest_schedule",
        triggerEvent: "reservation_created",
        db: mockDb,
        _deliveryWatchdogDelayMs: 60
      });
      recordZapiWebhookDeliveryOrStatus(
        { type: "MessageStatusCallback", status: "RECEIVED", ids: [okRes.zaapId], phone: "5522999114408" },
        mockDb
      );
      await new Promise((r) => setTimeout(r, 140));
      assert.equal(zapiCalls.length, 1, "Card confirmado por MessageStatusCallback RECEIVED via zaapId não pode acionar watchdog/duplicata");

      // Cenário 5: Card com imagem cai, mas Etapa 1 (botões sem imagem) recebe ACK -> NÃO cai para /send-link sem botões!
      zapiCalls.length = 0;
      clearZapiDeliveryWatchdogStateForTest(mockDb);
      markZapiOutboundAckAlive(Date.now());
      await sendZapiMessage(mockDb.zapiConfig, {
        phone: "5522999114408",
        message: msgAngelo,
        footer: "CorpFlats",
        buttons: [{ id: "btn_portal", type: "URL", label: "🏨 Ver Minha Reserva", url: "https://corpflats.com.br/minha-reserva/RES-408-0001" }],
        channelId: "guest_schedule",
        triggerEvent: "reservation_created",
        db: mockDb,
        _deliveryWatchdogDelayMs: 50
      });
      // Aguarda Etapa 1 disparar (/send-button-actions sem imagem) e confirma com RECEIVED (entrega real no aparelho)
      await new Promise((r) => setTimeout(r, 65));
      assert.equal(zapiCalls.length, 2, "Etapa 1 deve ter disparado retentativa de botões sem imagem");
      recordZapiWebhookDeliveryOrStatus(
        { type: "MessageStatusCallback", status: "RECEIVED", ids: [`3EB0ANGELO408RETRY_${btnCallSeq}`], phone: "5522999114408" },
        mockDb
      );
      await new Promise((r) => setTimeout(r, 120));
      assert.equal(zapiCalls.length, 2, "Quando retentativa de botões sem imagem é confirmada com RECEIVED, NÃO deve enviar fallback /send-link sem botões");

      // Cenário 6 (Paula Lima Souza +55 49 6530-8909 • Meta Cloud API):
      // /send-button-actions + /send-button-otp recebem HTTP 200 e apenas status SENT (1 tique, nunca RECEIVED):
      // Watchdog NÃO pode ser enganado por SENT, deve resgatar card via /send-link LARGE, resgatar PIX via /send-text,
      // atualizar whatsappHistory e marcar contato para envio adaptativo sem botões no próximo disparo (lembrete 11:17)!
      zapiCalls.length = 0;
      clearZapiDeliveryWatchdogStateForTest();
      const paulaDb = {
        zapiConfig: {
          enabled: true,
          instanceId: "MOCK_INST_PAULA",
          token: "MOCK_TOK_PAULA",
          testModeOnly: false,
          deliveryMode: "buttons",
          preReservaPreviewImage: "https://corpflats.com.br/previews/v3/prereserva-preview.jpg"
        },
        whatsappConversations: [{ id: "554965308909", phone: "554965308909", name: "Paula Lima Souza", messages: [] }],
        whatsappHistory: [],
        reservations: []
      };
      const pixSample = "00020126360014br.gov.bcb.pix0114479648130001655204000053039865406230.005802BR5914CORPFLATS LTDA6006CAMPOS62100506RES4916304ABCD";
      const prevFetchForPaula = globalThis.fetch;
      let paulaBtnSeq = 0;
      globalThis.fetch = async (url, init) => {
        const u = String(url);
        if (u.startsWith(BASE_URL)) return originalFetch(url, init);
        const body = init?.body ? JSON.parse(init.body) : {};
        zapiCalls.push({ url: u, body });
        if (u.includes("/send-button-actions")) {
          paulaBtnSeq++;
          return {
            ok: true,
            status: 200,
            json: async () => ({
              messageId: `3EB0PAULA_BTN_${paulaBtnSeq}`,
              zaapId: `ZAAP_PAULA_BTN_${paulaBtnSeq}`
            })
          };
        }
        if (u.includes("/send-button-otp")) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              messageId: "3EB0PAULA_OTP_1",
              zaapId: "ZAAP_PAULA_OTP_1"
            })
          };
        }
        if (u.includes("/send-link")) {
          return { ok: true, status: 200, json: async () => ({ messageId: "3EB0PAULA_RESCUE_LINK", zaapId: "ZAAP_PAULA_RESCUE_LINK" }) };
        }
        return { ok: true, status: 200, json: async () => ({ messageId: "3EB0PAULA_RESCUE_TXT", zaapId: "ZAAP_PAULA_RESCUE_TXT" }) };
      };
      try {
        const paulaRes = await sendZapiMessage(paulaDb.zapiConfig, {
          phone: "(49) 6530-8909",
          message: "Olá, *Paula*! ⏳\nSua *Pré-Reserva* no *CorpFlats* está *Aguardando Pagamento*.\n• PIX (-5%): *R$ 230,00*",
          footer: "CorpFlats • Hospedagem Contemporânea",
          buttons: [
            { id: "btn_pagar", type: "URL", label: "💳 Ver Reserva & Pagar", url: "https://corpflats.com.br/minha-reserva/RES-113-PAULA" },
            { id: "btn_pix", type: "COPY", label: "📋 Copiar Código PIX", copyCode: pixSample, url: "https://corpflats.com.br/copiar-pix?code=RES-113-PAULA" }
          ],
          channelId: "guest_schedule",
          triggerEvent: "pre_reservation_created",
          db: paulaDb,
          _deliveryWatchdogDelayMs: 45
        });
        assert.equal(paulaRes.success, true);
        assert.equal(paulaRes.phone, "554965308909", "Número BR de 8 dígitos (49) 6530-8909 deve ser preservado como 554965308909");

        paulaDb.whatsappHistory.push({
          id: "hist_paula_1",
          reservationCode: "RES-113-PAULA",
          guestPhone: "(49) 6530-8909",
          triggerEvent: "pre_reservation_created",
          message: "Olá, *Paula*! ⏳",
          status: "sent",
          deliveryStatus: "pending_ack",
          messageId: paulaRes.messageId,
          zaapId: paulaRes.zaapId,
          method: paulaRes.method,
          sentAt: new Date().toISOString()
        });

        // Simula Z-API emitindo apenas status SENT (1 tique, nunca RECEIVED) para o card e para o OTP
        const sentAckCard = recordZapiWebhookDeliveryOrStatus(
          { type: "MessageStatusCallback", status: "SENT", ids: [paulaRes.messageId], phone: "554965308909" },
          paulaDb
        );
        assert.equal(sentAckCard.confirmed, false, "Status SENT nunca pode confirmar entrega real de botões");
        assert.equal(sentAckCard.serverAckOnly, true, "Status SENT deve ser tratado apenas como ACK de servidor");
        assert.equal(paulaDb.whatsappHistory[0].deliveryStatus, "sent", "Histórico deve refletir apenas status 'sent' enquanto aguarda RECEIVED");

        recordZapiWebhookDeliveryOrStatus(
          { type: "MessageStatusCallback", status: "SENT", ids: ["3EB0PAULA_OTP_1"], phone: "554965308909" },
          paulaDb
        );

        await new Promise((r) => setTimeout(r, 260));

        assert.ok(
          zapiCalls.some((c) => /\/send-link$/.test(c.url)),
          "Watchdog Etapa 2 tenta /send-link LARGE após botões sem RECEIVED"
        );
        assert.ok(
          zapiCalls.some((c) => /\/send-text$/.test(c.url) && String(c.body?.message || "").includes("Pré-Reserva") && String(c.body?.message || "").includes("https://corpflats.com.br/minha-reserva/RES-113-PAULA")),
          "Watchdog Etapa 3 deve resgatar a mensagem completa da pré-reserva via /send-text puro quando /send-link LARGE também fica sem RECEIVED"
        );
        assert.ok(
          zapiCalls.some((c) => /\/send-text$/.test(c.url) && c.body?.message === pixSample),
          "Watchdog do PIX Companion deve enviar o código PIX puro via /send-text quando /send-button-otp fica sem RECEIVED"
        );
        assert.equal(paulaDb.whatsappHistory[0].watchdogFallbackTriggered, true, "whatsappHistory deve registrar o resgate do watchdog");
        assert.equal(paulaDb.whatsappHistory[0].watchdogFallbackMethod, "watchdog_text_links");
        assert.equal(isPhoneButtonsUnsupportedRecently(paulaDb, "(49) 6530-8909"), true, "Contato com descarte silencioso deve ser marcado para envio adaptativo sem botões");
        assert.equal(isPhoneRichLinkUnsupportedRecently(paulaDb, "(49) 6530-8909"), true, "Contato que descartou /send-link LARGE deve ser marcado para envio direto via /send-text puro");

        // Confirmação RECEIVED no fallback /send-text promove deliveryStatus do histórico para delivered
        const recAck = recordZapiWebhookDeliveryOrStatus(
          { type: "MessageStatusCallback", status: "RECEIVED", ids: ["3EB0PAULA_RESCUE_TXT"], phone: "554965308909" },
          paulaDb
        );
        assert.equal(recAck.confirmed, true);
        assert.equal(paulaDb.whatsappHistory[0].deliveryStatus, "delivered", "RECEIVED no fallback deve promover histórico para delivered");

        // Próximo disparo para Paula (ex.: lembrete 11:17) deve pular botões E /send-link LARGE e enviar direto via /send-text puro!
        zapiCalls.length = 0;
        const reminderRes = await sendZapiMessage(paulaDb.zapiConfig, {
          phone: "(49) 6530-8909",
          message: "Olá, *Paula*! ⏰ Sua pré-reserva expira em 30 minutos.",
          footer: "CorpFlats • Hospedagem Contemporânea",
          buttons: [
            { id: "btn_pagar", type: "URL", label: "💳 Ver Reserva & Pagar", url: "https://corpflats.com.br/minha-reserva/RES-113-PAULA" }
          ],
          channelId: "guest_schedule",
          triggerEvent: "pre_reservation_expiring_soon",
          db: paulaDb,
          _deliveryWatchdogDelayMs: 45
        });
        assert.equal(reminderRes.success, true);
        assert.equal(reminderRes.method, "text_links", "Disparo seguinte para contato que descartou botões e /send-link deve ir direto via /send-text puro");
        assert.equal(zapiCalls.length, 1);
        assert.match(zapiCalls[0].url, /\/send-text$/);

        // Cenário 6B: Reenvio manual "Reenviar (Texto)" (sendMode='text' + disableLinkPreview=true) mesmo em contato novo vai 100% via /send-text (NUNCA /send-link LARGE)
        clearZapiDeliveryWatchdogStateForTest(paulaDb);
        zapiCalls.length = 0;
        const directTextResend = await sendZapiMessage(paulaDb.zapiConfig, {
          phone: "(49) 6530-8909",
          message: "Olá, *Paula*! ⏳\nSua *Pré-Reserva* no *CorpFlats* está *Aguardando Pagamento*.\nToque nos botões abaixo para pagar pelo portal ou copiar o PIX:",
          footer: "CorpFlats • Hospedagem Contemporânea",
          buttons: [
            { id: "btn_pagar", type: "URL", label: "💳 Ver Reserva & Pagar", url: "https://corpflats.com.br/minha-reserva/RES-113-PAULA" },
            { id: "btn_pix", type: "COPY", label: "📋 Copiar Código PIX", copyCode: pixSample, url: "https://corpflats.com.br/copiar-pix?code=RES-113-PAULA" }
          ],
          sendMode: "text",
          disableLinkPreview: true,
          channelId: "guest_schedule",
          triggerEvent: "pre_reservation_created",
          db: paulaDb
        });
        assert.equal(directTextResend.success, true);
        assert.equal(directTextResend.method, "text_links", "Reenviar (Texto) deve usar /send-text puro sem tentar /send-link LARGE");
        assert.equal(zapiCalls.some((c) => /\/send-link$/.test(c.url)), false, "Reenviar (Texto) NÃO pode chamar /send-link LARGE");
        assert.ok(
          zapiCalls.some((c) => /\/send-text$/.test(c.url) && String(c.body?.message || "").includes("Use os links abaixo") && String(c.body?.message || "").includes("https://corpflats.com.br/minha-reserva/RES-113-PAULA")),
          "Reenviar (Texto) deve entregar o corpo completo do orçamento + link do portal via /send-text"
        );
        assert.ok(
          zapiCalls.some((c) => /\/send-text$/.test(c.url) && c.body?.message === pixSample),
          "Reenviar (Texto) também deve entregar o PIX Copia e Cola puro via /send-text logo em seguida"
        );
      } finally {
        globalThis.fetch = prevFetchForPaula;
      }
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("2A. #RES-114-9502 em pacote multi-flat confirmado editado via PUT /api/pms/packages/:packageId dispara régua inicial ao cadastrar nome e telefone (e não duplica ao salvar de novo)", async () => {
    // Em modo simulado (instanceId vazio), sendZapiMessage grava em db.whatsappHistory sem chamadas externas
    db.zapiConfig.enabled = true;
    db.zapiConfig.testModeOnly = false;
    if (db.zapiConfig.channels?.guest_schedule) {
      db.zapiConfig.channels.guest_schedule.enabled = true;
      db.zapiConfig.channels.guest_schedule.testMode = false;
    }
    db.zapiConfig.instanceId = "";
    db.zapiConfig.token = "";
    db.whatsappTemplates = structuredClone(DEFAULT_WHATSAPP_TEMPLATES);

    const histBefore = db.whatsappHistory.length;
    const putResp = await originalFetch(`${BASE_URL}/api/pms/packages/PKG-OTA9502`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        status: "confirmada",
        channel: "booking",
        paymentStatus: "pago_total",
        paidAmount: 1000,
        requesterType: "other_person",
        requesterName: "Solicitante Booking",
        requesterPhone: "22998000001",
        requesterEmail: "solicitante@example.com",
        packageFlats: [
          {
            id: 9502,
            reservationCode: "RES-114-9502",
            flatId: 14,
            checkinDate: plus2Days,
            checkoutDate: plus4Days,
            guestCount: 1,
            requesterIsGuest1: false,
            informGuestsLater: false,
            guestName: "Carlos Eduardo Mendes",
            guestPhone: "22998114950",
            guests: [{ index: 1, name: "Carlos Eduardo Mendes", phone: "22998114950", informLater: false }],
            dailyRate: 250
          },
          {
            id: 9503,
            reservationCode: "RES-115-9503",
            flatId: 15,
            checkinDate: plus2Days,
            checkoutDate: plus4Days,
            guestCount: 1,
            requesterIsGuest1: false,
            informGuestsLater: true,
            guestName: "",
            guestPhone: "",
            guests: [{ index: 1, name: "", phone: "", informLater: true }],
            dailyRate: 250
          }
        ]
      })
    });
    assert.equal(putResp.status, 200);
    await new Promise((r) => setTimeout(r, 120));

    const newHist = db.whatsappHistory.slice(histBefore);
    const forRes114 = newHist.filter(
      (h) => h.reservationCode === "RES-114-9502" && String(h.guestPhone || "").includes("998114950") && h.status === "sent"
    );
    assert.ok(
      forRes114.some((h) => h.triggerEvent === "corpflats_intro"),
      "Deve enviar apresentação (corpflats_intro) para o hóspede recém-cadastrado em #RES-114-9502"
    );
    assert.ok(
      forRes114.some((h) => h.triggerEvent === "reservation_created"),
      "Deve enviar instruções da reserva (reservation_created) para #RES-114-9502"
    );

    const updated114 = db.reservations.find((r) => r.code === "RES-114-9502");
    assert.equal(updated114.guestPending, false);
    assert.equal(updated114.informGuestsLater, false);

    // Salvar novamente o mesmo pacote sem alterar o telefone NÃO pode duplicar o disparo
    const histBefore2 = db.whatsappHistory.length;
    const putResp2 = await originalFetch(`${BASE_URL}/api/pms/packages/PKG-OTA9502`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        status: "confirmada",
        channel: "booking",
        paymentStatus: "pago_total",
        paidAmount: 1000,
        requesterType: "other_person",
        requesterName: "Solicitante Booking",
        requesterPhone: "22998000001",
        packageFlats: [
          {
            id: 9502,
            reservationCode: "RES-114-9502",
            flatId: 14,
            checkinDate: plus2Days,
            checkoutDate: plus4Days,
            guestCount: 1,
            requesterIsGuest1: false,
            informGuestsLater: false,
            guestName: "Carlos Eduardo Mendes",
            guestPhone: "22998114950",
            guests: [{ index: 1, name: "Carlos Eduardo Mendes", phone: "22998114950", informLater: false }],
            notes: "Observação atualizada",
            dailyRate: 250
          },
          {
            id: 9503,
            reservationCode: "RES-115-9503",
            flatId: 15,
            checkinDate: plus2Days,
            checkoutDate: plus4Days,
            guestCount: 1,
            requesterIsGuest1: false,
            informGuestsLater: true,
            guestName: "",
            guestPhone: "",
            guests: [{ index: 1, name: "", phone: "", informLater: true }],
            dailyRate: 250
          }
        ]
      })
    });
    assert.equal(putResp2.status, 200);
    await new Promise((r) => setTimeout(r, 100));
    const dupHist = db.whatsappHistory.slice(histBefore2).filter((h) => h.reservationCode === "RES-114-9502");
    assert.equal(dupHist.length, 0, "Nova edição sem mudar telefone não pode reenviar instruções ao mesmo hóspede");
  });

  it("2B. Item de pacote com informGuestsLater=true editado via PUT /api/pms/reservations/:id limpa informGuestsLater e dispara a régua", async () => {
    const histBefore = db.whatsappHistory.length;
    const putResp = await originalFetch(`${BASE_URL}/api/pms/reservations/9504`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        guestName: "Marina Costa Silva",
        guestPhone: "22998229504"
      })
    });
    assert.equal(putResp.status, 200);
    await new Promise((r) => setTimeout(r, 150));

    const updated = db.reservations.find((r) => r.id === 9504);
    assert.equal(updated.guestPending, false);
    assert.equal(updated.informGuestsLater, false, "PUT /api/pms/reservations/:id deve limpar informGuestsLater ao cadastrar nome real");
    assert.equal(updated.guests[0].informLater, false, "guests[0].informLater também deve ser limpo");

    const sent9504 = db.whatsappHistory
      .slice(histBefore)
      .filter((h) => h.reservationCode === "RES-114-9504" && String(h.guestPhone || "").includes("998229504") && h.status === "sent");
    assert.ok(sent9504.length >= 1, "Deve disparar instruções da régua para RES-114-9504 após limpar informGuestsLater");
  });

  it("2C. Reserva avulsa com nome pendente e telefone já preenchido dispara régua ao preencher nome real via PUT /api/pms/reservations/:id", async () => {
    const histBefore = db.whatsappHistory.length;
    const putResp = await originalFetch(`${BASE_URL}/api/pms/reservations/9505`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        guestName: "Rafael Nogueira",
        guestPhone: "22997001122"
      })
    });
    assert.equal(putResp.status, 200);
    await new Promise((r) => setTimeout(r, 180));

    const sent9505 = db.whatsappHistory
      .slice(histBefore)
      .filter((h) => h.reservationCode === "RES-114-9505" && String(h.guestPhone || "").includes("997001122") && h.status === "sent");
    assert.ok(
      sent9505.some((h) => h.triggerEvent === "reservation_created" || h.triggerEvent === "sameday_reservation"),
      "Deve disparar confirmação inicial quando o hóspede deixa de estar pendente com telefone válido"
    );
  });

  it("2D. POST /api/pms/reservations/:code/guest-data dispara régua inicial ao cadastrar nome e telefone em reserva confirmada", async () => {
    const histBefore = db.whatsappHistory.length;
    const postResp = await originalFetch(`${BASE_URL}/api/pms/reservations/RES-114-9506/guest-data`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Luciana Ribeiro",
        phone: "22998339506"
      })
    });
    assert.equal(postResp.status, 200);
    await new Promise((r) => setTimeout(r, 180));

    const updated = db.reservations.find((r) => r.code === "RES-114-9506");
    assert.equal(updated.guestPending, false);
    assert.equal(updated.informGuestsLater, false);

    const sent9506 = db.whatsappHistory
      .slice(histBefore)
      .filter((h) => h.reservationCode === "RES-114-9506" && String(h.guestPhone || "").includes("998339506") && h.status === "sent");
    assert.ok(
      sent9506.some((h) => h.triggerEvent === "reservation_created" || h.triggerEvent === "sameday_reservation"),
      "POST /guest-data deve disparar confirmação inicial da régua quando telefone é cadastrado"
    );
  });
});
