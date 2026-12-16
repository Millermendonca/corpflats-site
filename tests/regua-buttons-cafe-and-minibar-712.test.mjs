import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "corpflats-regua-minibar-712-"));
const tmpDbPath = path.join(tmpDir, "database.json");
const REAL_DB_PATH = path.resolve("data/database.json");
const realDbExists = fs.existsSync(REAL_DB_PATH);
const initialRealDbHash = realDbExists
  ? crypto.createHash("sha256").update(fs.readFileSync(REAL_DB_PATH)).digest("hex")
  : null;

process.env.NODE_ENV = "test";
process.env.PORT = "0";
process.env.DATA_FILE = tmpDbPath;
process.env.DATABASE_FILE = tmpDbPath;
process.env.DATABASE_URL = "";
process.env.DISABLE_POSTGRES = "true";

fs.writeFileSync(
  tmpDbPath,
  JSON.stringify({
    users: [],
    flats: [{ id: 712, number: "712", colName: "712 Casal", status: "available", isActive: true }],
    reservations: [],
    guests: [],
    cleaningRequests: [],
    minibarProducts: [
      { id: "prod_agua_sem_gas", name: "Água Mineral", price: 6, cost: 2, isCourtesy: false },
      { id: "prod_heineken", name: "Heineken", price: 15, cost: 6, isCourtesy: false }
    ],
    minibarOrders: [],
    minibarInspections: [],
    whatsappHistory: [],
    whatsappQueue: [],
    whatsappConversations: [],
    zapiConfig: { enabled: true, testModeOnly: false, deliveryMode: "buttons", instanceId: "", token: "" }
  }),
  "utf8"
);

const {
  DEFAULT_WHATSAPP_TEMPLATES,
  renderTemplateButtons,
  sanitizeButtonsForHydratedTemplate,
  deliverQueueItem,
  classifyOutboundPreviewUrl,
  sendZapiMessage
} = await import("../artifacts/api-server/zapi-service.mjs");

const { dispatchPackagePreReservationCreated } = await import("../artifacts/api-server/package-reservations-service.mjs");

const serverMod = await import("../artifacts/api-server/demo-server.mjs");
const {
  db,
  httpServer,
  setMinibarTestHooks,
  processDailyMinibarPaymentReminders
} = serverMod;

await new Promise((resolve) => {
  if (httpServer.listening) return resolve();
  httpServer.once("listening", resolve);
});
const BASE_URL = `http://127.0.0.1:${httpServer.address().port}`;

describe("Regressão Produção (16/12): Botões da régua, Café da Manhã e Frigobar Flat 712", () => {
  after(() => {
    setMinibarTestHooks(null);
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

  it("1. Café da manhã: botão btn_cafe aparece como CTA nativo nas confirmações, pré-check-in concluído, dia do check-in, quarto pronto, check-in realizado e pacotes", async () => {
    const mockDb = {
      settings: { baseUrl: "https://corpflats.com.br", checkinTime: "14:00", checkoutTime: "12:00" },
      zapiConfig: { enabled: true, deliveryMode: "buttons" },
      flats: [{ id: 12, number: "712", status: "available" }],
      cleaningRequests: [],
      reservations: []
    };

    const resComCafe = {
      id: 71201,
      code: "RES-712-CAFE",
      flatId: 12,
      flatNumber: "712",
      guestName: "Mariana Oliveira",
      guestPhone: "5522999120001",
      checkinDate: "2026-12-18",
      checkoutDate: "2026-12-20",
      status: "confirmada",
      paymentStatus: "pago_total",
      totalAmount: 500,
      paidAmount: 500,
      includeBreakfast: true
    };
    const resComCafePreDone = {
      ...resComCafe,
      fnhrCompleted: true,
      preCheckinCompleted: true,
      guests: [{ index: 1, name: "Mariana Oliveira", phone: "5522999120001", hasCompletedCheckin: true }]
    };

    const checkList = [
      { id: "tpl_new_reservation_direct", r: resComCafe },
      { id: "tpl_new_reservation_ota", r: { ...resComCafe, channel: "booking" } },
      { id: "tpl_payment_confirmed", r: resComCafe },
      { id: "tpl_sameday_reservation_instructions", r: resComCafe },
      { id: "tpl_pre_checkin_completed", r: resComCafePreDone },
      { id: "tpl_checkin_day_instructions", r: resComCafePreDone },
      { id: "tpl_room_ready_direct", r: resComCafePreDone },
      { id: "tpl_checkin_completed", r: { ...resComCafePreDone, status: "in_house", guestSelfCheckin: true } },
      { id: "tpl_breakfast_reminder", r: resComCafePreDone }
    ];

    for (const { id, r } of checkList) {
      const tpl = DEFAULT_WHATSAPP_TEMPLATES.find((t) => t.id === id);
      assert.ok(tpl, `Template ${id} deve existir`);
      const btns = renderTemplateButtons(tpl.buttons, r, mockDb, "https://corpflats.com.br", "guest", tpl);
      const sanitized = sanitizeButtonsForHydratedTemplate(btns, { config: mockDb.zapiConfig });
      assert.ok(sanitized.formattedActions.length <= 2, `Template ${id} deve respeitar limite de 2 CTAs`);
      assert.ok(
        sanitized.formattedActions.some((a) => a.id === "btn_cafe" && String(a.url || "").includes("/cafe/RES-712-CAFE")),
        `Template ${id} deve entregar btn_cafe como botão nativo quando café está incluso`
      );
    }

    // Sem café incluso: NENHUM template (exceto breakfast explícito) pode receber btn_cafe
    const resSemCafe = { ...resComCafePreDone, includeBreakfast: false, hasBreakfast: false };
    for (const id of ["tpl_new_reservation_direct", "tpl_pre_checkin_completed", "tpl_checkin_completed"]) {
      const tpl = DEFAULT_WHATSAPP_TEMPLATES.find((t) => t.id === id);
      const btns = renderTemplateButtons(tpl.buttons, resSemCafe, mockDb, "https://corpflats.com.br", "guest", tpl);
      assert.equal(
        btns.some((b) => b.id === "btn_cafe" || String(b.url || "").includes("/cafe/")),
        false,
        `Template ${id} sem café não pode incluir botão de café`
      );
    }

    // Pacote multi-flat com hasBreakfast=true / ratePlan='with_breakfast' inclui btn_cafe nos 2 primeiros CTAs
    const pkgSent = [];
    const pkgDb = {
      ...mockDb,
      zapiConfig: { enabled: true, testModeOnly: false, deliveryMode: "buttons", instanceId: "", token: "" },
      whatsappTemplates: structuredClone(DEFAULT_WHATSAPP_TEMPLATES),
      whatsappHistory: [],
      whatsappConversations: [],
      whatsappQueue: [],
      reservations: [
        {
          id: 71202,
          code: "RES-712-PKG1",
          packageId: "PKG-712CAFE",
          packageCode: "PKG-712CAFE",
          isPackageReservation: true,
          flatId: 12,
          flatNumber: "712",
          guestName: "Lucas Pacote",
          guestPhone: "5522999120002",
          requesterName: "Empresa ABC",
          requesterPhone: "5522999129999",
          requesterType: "other_person",
          checkinDate: "2026-12-20",
          checkoutDate: "2026-12-22",
          status: "confirmada",
          paymentStatus: "pago_total",
          ratePlan: "with_breakfast",
          guests: [{ index: 1, name: "Lucas Pacote", phone: "5522999120002" }]
        }
      ]
    };

    await dispatchPackagePreReservationCreated(pkgDb, "PKG-712CAFE", "https://corpflats.com.br", {
      fastDelay: true,
      skipWhatsAppPreCheck: true,
      sendZapiMessage: async (_cfg, opts) => {
        pkgSent.push(opts);
        return { success: true, messageId: `pkg_m_${pkgSent.length}` };
      }
    });
    const pkgMainMsg = pkgSent.find((m) => String(m.phone || "").endsWith("99120002") && m.triggerEvent !== "corpflats_intro");
    assert.ok(pkgMainMsg, "Pacote deve enviar mensagem principal ao hóspede");
    const pkgSan = sanitizeButtonsForHydratedTemplate(pkgMainMsg.buttons || [], { config: pkgDb.zapiConfig });
    assert.ok(
      pkgSan.formattedActions.some((a) => a.id === "btn_cafe" && String(a.url || "").includes("/cafe/RES-712-PKG1")),
      "Hóspede de pacote com ratePlan='with_breakfast' deve receber btn_cafe como botão nativo"
    );
  });

  it("2. deliverQueueItem reidrata botões vazios/obsoletos da fila (incluindo btn_cafe) antes de enviar via Z-API", async () => {
    const queueDb = {
      settings: { baseUrl: "https://corpflats.com.br", checkinTime: "14:00", checkoutTime: "12:00" },
      zapiConfig: { enabled: true, testModeOnly: false, deliveryMode: "buttons", instanceId: "", token: "" },
      whatsappTemplates: structuredClone(DEFAULT_WHATSAPP_TEMPLATES),
      whatsappHistory: [],
      whatsappConversations: [],
      whatsappQueue: [],
      flats: [{ id: 12, number: "712", status: "available" }],
      cleaningRequests: [],
      reservations: [
        {
          id: 71203,
          code: "RES-712-QUEUE",
          flatId: 12,
          flatNumber: "712",
          guestName: "João Fila",
          guestPhone: "5522999120003",
          checkinDate: "2026-12-20",
          checkoutDate: "2026-12-22",
          status: "confirmada",
          paymentStatus: "pago_total",
          includeBreakfast: true,
          fnhrCompleted: true,
          guests: [{ index: 1, name: "João Fila", phone: "5522999120003", hasCompletedCheckin: true }]
        }
      ]
    };

    const staleItem = {
      id: "q_stale_712",
      reservationId: 71203,
      reservationCode: "RES-712-QUEUE",
      templateId: "tpl_checkin_day_instructions",
      triggerEvent: "checkin_day_instructions",
      title: "Dia do Check-in",
      footer: "CorpFlats",
      guestName: "João Fila",
      guestPhone: "5522999120003",
      recipientType: "guest",
      recipientName: "João Fila",
      renderedMessage: "Bom dia, João!",
      renderedButtons: [], // Simula item antigo na fila sem botões
      status: "scheduled"
    };

    await deliverQueueItem(queueDb, () => {}, staleItem, { method: "automated" });
    assert.ok(staleItem.renderedButtons.length >= 1, "deliverQueueItem deve reidratar botões quando item da fila estiver vazio");
    assert.ok(
      staleItem.renderedButtons.some((b) => b.id === "btn_cafe"),
      "deliverQueueItem deve injetar btn_cafe para reserva com café incluso"
    );
  });

  it("3. Frigobar Flat 712: lançamento diário anterior, inspeção legada ou pedido órfão NUNCA dispara cobrança no dia do check-out antes da vistoria final real", async () => {
    const waSent = [];
    setMinibarTestHooks({
      sendZapiMessage: async (_cfg, payload) => {
        waSent.push(payload);
        return { success: true, messageId: `mb_712_${waSent.length}` };
      },
      sendEmailAsync: () => null
    });

    if (!Array.isArray(db.flats)) db.flats = [];
    if (!db.flats.some((f) => String(f.number) === "712")) {
      db.flats.push({ id: 712, number: "712", status: "available", isActive: true });
    }
    const flat712 = db.flats.find((f) => String(f.number) === "712");

    // Reserva anterior no 712 (10/12 -> 12/12) + pedido órfão sem reservationCode/reservationId
    const res712Prev = {
      id: 71290,
      code: "RES-712-PREV",
      flatId: flat712.id,
      flatNumber: "712",
      guestName: "Carlos Anterior",
      guestPhone: "5522999712000",
      checkinDate: "2026-12-10",
      checkoutDate: "2026-12-12",
      status: "completed",
      checkoutDone: true
    };

    // Reserva atual do Flat 712 que saiu em 2026-12-15 (estadia 13/12 -> 15/12)
    const res712Departed = {
      id: 71291,
      code: "RES-712-1512",
      flatId: flat712.id,
      flatNumber: "712",
      guestName: "Eduardo Rocha",
      guestPhone: "5522999712001",
      checkinDate: "2026-12-13",
      checkoutDate: "2026-12-15",
      status: "completed",
      checkoutDone: true,
      actualCheckoutAt: "2026-12-15T11:30:00.000Z", // 08:30 BRT
      // Simula carimbo prematuro de dia anterior sem inspeção final real
      finalMinibarInspectionAt: "2026-12-14T15:00:00.000Z"
    };

    db.reservations.push(res712Prev, res712Departed);

    // 1) Pedido órfão de outro hóspede em 11/12 no Flat 712 (NÃO pode vazar para RES-712-1512!)
    db.minibarOrders.push({
      id: "ORD-MB-DIV-ORPHAN-712",
      flatNumber: "712",
      guestName: "Carlos Anterior",
      launchDate: "2026-12-11",
      items: [{ productId: "prod_heineken", productName: "Heineken", quantity: 2, unitPrice: 15, totalPrice: 30 }],
      totalAmount: 30,
      remainingAmount: 30,
      paymentStatus: "pendente",
      source: "restocker_launch",
      createdAt: "2026-12-11T16:00:00.000Z"
    });

    // 2) Consumo diário real do dia 14/12 (durante estadia) + inspeção legada sem isFinalCheckoutInspection
    db.minibarOrders.push({
      id: "ORD-MB-DIV-712-D14",
      flatNumber: "712",
      reservationId: res712Departed.id,
      reservationCode: res712Departed.code,
      guestName: res712Departed.guestName,
      guestPhone: res712Departed.guestPhone,
      launchDate: "2026-12-14",
      items: [{ productId: "prod_agua_sem_gas", productName: "Água Mineral", quantity: 1, unitPrice: 6, totalPrice: 6 }],
      totalAmount: 6,
      remainingAmount: 6,
      paymentStatus: "pendente",
      source: "restocker_launch",
      createdAt: "2026-12-14T15:00:00.000Z"
    });
    db.minibarInspections.push({
      id: "INSP-712-D14-LEGACY",
      flatNumber: "712",
      reservationId: res712Departed.id,
      reservationCode: res712Departed.code,
      status: "divergencia",
      launchDate: "2026-12-14",
      inspectedAt: "2026-12-14T15:00:00.000Z"
      // isFinalCheckoutInspection: undefined (legado durante estadia!)
    });
    // 3) Inspeção interna sem hóspede no 712 em 15/12 NÃO pode contar como conferência final de RES-712-1512
    db.minibarInspections.push({
      id: "INSP-712-D15-INTERNAL",
      flatNumber: "712",
      reservationId: null,
      reservationCode: "",
      unoccupiedLaunchMode: "internal_adjustment",
      noActiveGuestInFlat: true,
      status: "ocorrencia_interna",
      launchDate: "2026-12-15",
      inspectedAt: "2026-12-15T12:00:00.000Z"
    });

    // A) Extrato da reserva RES-712-1512 antes da conferência final real:
    //    - hasFinalCheckoutInspection DEVE ser false!
    //    - pendingBalance DEVE ser R$ 6,00 (NUNCA R$ 36,00 somando o pedido órfão de 11/12!)
    const ctxResp = await fetch(`${BASE_URL}/api/minibar/reservation-context/${res712Departed.code}`);
    assert.equal(ctxResp.status, 200);
    const ctxData = await ctxResp.json();
    assert.equal(ctxData.hasFinalCheckoutInspection, false, "Inspeção de dia anterior / carimbo prematuro / ajuste interno NÃO pode marcar hasFinalCheckoutInspection=true");
    assert.equal(ctxData.pendingBalance, 6, "Pedido órfão de outro hóspede/data no Flat 712 NÃO pode vazar para o extrato do hóspede atual");

    // B) Cron diário de lembretes rodando às 10:00 BRT no PRÓPRIO dia do check-out (2026-12-15):
    //    NENHUMA cobrança pode disparar antes da conferência final e nunca no próprio dia do check-out!
    const cronOut = await processDailyMinibarPaymentReminders({
      targetReservationCode: res712Departed.code,
      nowOverride: new Date("2026-12-15T13:00:00.000Z") // 10:00 BRT de 15/12
    });
    assert.equal(cronOut.sentCount, 0, "Nenhuma cobrança automática de frigobar pode disparar no dia do check-out antes da vistoria final");
    assert.equal(waSent.length, 0, "WhatsApp do hóspede do Flat 712 não deve receber cobrança prematura");

    // C) Mesmo se um lançamento diário explícito (isFinalCheckoutInspection: false) chegar via POST /api/minibar/inspections,
    //    NÃO pode virar conferência final nem disparar mensagem de conferência pós-check-out!
    const nonFinalResp = await fetch(`${BASE_URL}/api/minibar/inspections`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-test-token": "test-token" },
      body: JSON.stringify({
        flatNumber: "712",
        reservationCode: res712Departed.code,
        status: "lancamento_diario",
        isDailyLaunch: true,
        isFinalCheckoutInspection: false,
        launchDate: "2026-12-15",
        consumedItems: []
      })
    });
    assert.equal(nonFinalResp.status, 200);
    const nonFinalData = await nonFinalResp.json();
    assert.equal(nonFinalData.inspection.isFinalCheckoutInspection, false, "Lançamento com isFinalCheckoutInspection=false nunca deve virar conferência final");
    assert.equal(waSent.length, 0, "Lançamento não-final sem consumo novo não deve disparar cobrança pós-check-out");
  });

  it("4. Link Preview de /minha-reserva/:code/frigobar resolve capa de Frigobar (não Minha Reserva) com Flat e nome corretos", () => {
    const previewDb = {
      reservations: [
        {
          id: 71204,
          code: "RES-712-1204",
          flatNumber: "712",
          guestName: "Leonardo da Silva Rodrigues",
          status: "completed"
        }
      ]
    };

    const mbPreview = classifyOutboundPreviewUrl(
      "https://corpflats.com.br/minha-reserva/RES-712-1204/frigobar?ord=ORD-MB-SPLIT-RES-712-1204-G1",
      {},
      previewDb
    );
    assert.ok(mbPreview, "Deve classificar link aninhado de frigobar");
    assert.equal(mbPreview.slot, "minibar", "Link /minha-reserva/:code/frigobar deve usar slot 'minibar' (não 'portal')");
    assert.match(String(mbPreview.publicImageUrl || ""), /frigobar-preview\.jpg/i, "Deve usar capa frigobar-preview.jpg");
    assert.match(String(mbPreview.title || ""), /Frigobar.*Flat 712/i, "Título deve mencionar Frigobar e Flat 712");
    assert.match(String(mbPreview.linkDescription || ""), /Leonardo.*frigobar/i, "Descrição deve ser do frigobar para Leonardo (não Wi-Fi/Minha Reserva)");
    assert.doesNotMatch(String(mbPreview.linkDescription || ""), /Wi-Fi|garagem/i);

    const cafePreview = classifyOutboundPreviewUrl(
      "https://corpflats.com.br/minha-reserva/RES-712-1204/cafe",
      {},
      previewDb
    );
    assert.equal(cafePreview.slot, "breakfast");
    assert.match(String(cafePreview.publicImageUrl || ""), /breakfast-preview\.jpg/i);

    const outPreview = classifyOutboundPreviewUrl(
      "https://corpflats.com.br/minha-reserva/RES-712-1204/checkout",
      {},
      previewDb
    );
    assert.equal(outPreview.slot, "checkout");
    assert.match(String(outPreview.publicImageUrl || ""), /checkout-preview\.jpg/i);
  });

  it("5. Mensagens de Frigobar (conferência pós-check-out, resumo diário e lembrete) enviam botão interativo nativo + capa de Frigobar sem URL duplicada no corpo", async () => {
    // A) Verifica via sendZapiMessage com fetch mockado que /send-button-actions recebe botão URL, capa de frigobar e corpo limpo
    const capturedCalls = [];
    const origFetch = globalThis.fetch;
    globalThis.fetch = async (url, init) => {
      capturedCalls.push({ url: String(url), body: JSON.parse(init.body) });
      return new Response(JSON.stringify({ zaapId: "ZAAP_MB_712_BTN", messageId: "MSG_MB_712_BTN" }), {
        status: 200,
        headers: { "Content-Type": "application/json" }
      });
    };

    try {
      const paymentUrl = "https://corpflats.com.br/minha-reserva/RES-712-1204/frigobar?ord=ORD-MB-SPLIT-RES-712-1204-G1";
      const rawMsg =
        "Olá, Leonardo! Nossa equipe concluiu a conferência final:\n\n" +
        "💰 *Total do consumo na estadia: R$ 26.00*\n\n" +
        "O pagamento já está liberado! Acesse a sua área do frigobar pelo link abaixo:\n" +
        `🔗 ${paymentUrl}\n\n` +
        "Qualquer dúvida estamos à disposição!";

      const resSend = await sendZapiMessage(
        {
          enabled: true,
          instanceId: "test-inst",
          token: "test-tok",
          deliveryMode: "buttons",
          buttonWatchdogDelayMs: 60000
        },
        {
          phone: "5522999712004",
          message: rawMsg,
          buttons: [{ id: "btn_frigobar", type: "URL", label: "💳 Pagar Frigobar", url: paymentUrl }],
          stripCoveredUrlsInButtonBody: true,
          channelId: "stay_operations",
          recipientRole: "guest",
          triggerEvent: "minibar_discrepancy",
          db: {
            reservations: [{ id: 71204, code: "RES-712-1204", flatNumber: "712", guestName: "Leonardo da Silva Rodrigues" }]
          }
        }
      );

      assert.equal(resSend.success, true);
      assert.equal(capturedCalls.length, 1);
      assert.match(capturedCalls[0].url, /\/send-button-actions$/);
      assert.equal(capturedCalls[0].body.buttonActions.length, 1);
      assert.equal(capturedCalls[0].body.buttonActions[0].type, "URL");
      assert.equal(capturedCalls[0].body.buttonActions[0].url, paymentUrl);
      assert.match(String(capturedCalls[0].body.image || ""), /frigobar-preview\.jpg|base64/i, "Header do botão deve usar capa do frigobar");
      assert.doesNotMatch(String(capturedCalls[0].body.message || ""), /https:\/\/corpflats\.com\.br\/minha-reserva\//, "URL coberta pelo botão não deve ficar duplicada no corpo do card");
      assert.match(String(capturedCalls[0].body.message || ""), /pelo botão abaixo:/i);
    } finally {
      globalThis.fetch = origFetch;
    }

    // B) Verifica que o lembrete D+1 (processDailyMinibarPaymentReminders) passa o botão interativo btn_frigobar no payload
    const remSent = [];
    setMinibarTestHooks({
      sendZapiMessage: async (_cfg, payload) => {
        remSent.push(payload);
        return { success: true, messageId: `rem_${remSent.length}` };
      },
      sendEmailAsync: () => null
    });

    const resRem = {
      id: 71295,
      code: "RES-712-BTNREM",
      flatId: 712,
      flatNumber: "712",
      guestName: "Rafael Botão",
      guestPhone: "5522999712095",
      checkinDate: "2026-12-13",
      checkoutDate: "2026-12-15",
      status: "completed",
      checkoutDone: true,
      actualCheckoutAt: "2026-12-15T13:00:00.000Z",
      finalMinibarInspectionAt: "2026-12-15T14:00:00.000Z"
    };
    db.reservations.push(resRem);
    db.minibarOrders.push({
      id: "ORD-MB-DIV-712-BTNREM",
      flatNumber: "712",
      reservationId: resRem.id,
      reservationCode: resRem.code,
      guestName: resRem.guestName,
      guestPhone: resRem.guestPhone,
      launchDate: "2026-12-15",
      items: [{ productId: "prod_agua_sem_gas", productName: "Água Mineral", quantity: 1, unitPrice: 6, totalPrice: 6 }],
      totalAmount: 6,
      remainingAmount: 6,
      paymentStatus: "pendente",
      source: "restocker_launch",
      createdAt: "2026-12-15T14:00:00.000Z"
    });
    db.minibarInspections.push({
      id: "INSP-712-BTNREM-FINAL",
      flatNumber: "712",
      reservationId: resRem.id,
      reservationCode: resRem.code,
      status: "divergencia",
      isFinalCheckoutInspection: true,
      launchDate: "2026-12-15",
      inspectedAt: "2026-12-15T14:00:00.000Z"
    });

    const remRun = await processDailyMinibarPaymentReminders({
      targetReservationCode: resRem.code,
      nowOverride: new Date("2026-12-16T13:30:00.000Z") // D+1 às 10:30 BRT
    });
    assert.equal(remRun.sentCount, 1);
    assert.equal(remSent.length, 1);
    assert.ok(
      Array.isArray(remSent[0].buttons) &&
        remSent[0].buttons.some((b) => b.id === "btn_frigobar" && b.type === "URL" && String(b.url || "").includes("/minha-reserva/RES-712-BTNREM/frigobar")),
      "Lembrete D+1 de frigobar deve enviar botão interativo URL btn_frigobar"
    );
    assert.equal(remSent[0].stripCoveredUrlsInButtonBody, true);
  });
});
