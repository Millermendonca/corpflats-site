import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// Isola banco de dados e desativa disparos externos reais antes de carregar demo-server.mjs
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "gfm-resig-comp-test-"));
const tempDbPath = path.join(tempDir, "database.json");
process.env.DATA_FILE = tempDbPath;
process.env.DATABASE_URL = "";
process.env.NODE_ENV = "test";
process.env.PORT = "0";

const demoMod = await import("../artifacts/api-server/demo-server.mjs");
const zapiMod = await import("../artifacts/api-server/zapi-service.mjs");
const mailMod = await import("../artifacts/api-server/mail-service.mjs");
const roomMoveMod = await import("../artifacts/api-server/room-move-service.mjs");

const {
  httpServer,
  db,
  healReservationReSignatureState,
  invalidateReservationCheckinSignatures,
  getCheckinUrlSync,
  triggerPreCheckinGuestRulerCatchUp
} = demoMod;

const {
  resolveWhatsAppTags,
  renderTemplateButtons,
  buildMirrorEmailSubject,
  triggerImmediateWhatsApp,
  getCheckinUrlSync: zapiGetCheckinUrlSync
} = zapiMod;

const { evaluateReceptionCheckinStage } = mailMod;
const { executeRoomMove } = roomMoveMod;

// Aguarda httpServer escutar porta efêmera
await new Promise((resolve) => {
  if (httpServer.listening) return resolve();
  httpServer.once("listening", resolve);
});
const port = httpServer.address().port;
const BASE_URL = `http://127.0.0.1:${port}`;

// Garante modo offline/mock da Z-API no db isolado para registrar no whatsappHistory sem enviar mensagens externas
db.zapiConfig = {
  ...(db.zapiConfig || {}),
  enabled: true,
  instanceId: "",
  token: "",
  clientToken: "",
  testModeOnly: false,
  allowedTestPhones: ["5522999110001", "5522999220002", "5522999334455"],
  channels: {
    guest_schedule: { enabled: true, testMode: false, redirectToWhitelistOnTest: false, whitelist: ["5522999110001", "5522999220002", "5522999334455"], blacklist: [] },
    stay_operations: { enabled: true, testMode: false, redirectToWhitelistOnTest: false, whitelist: ["5522999110001", "5522999220002", "5522999334455"], blacklist: [] },
    reception: { enabled: true, testMode: false, redirectToWhitelistOnTest: false, whitelist: [], blacklist: [] }
  }
};
if (!Array.isArray(db.whatsappHistory)) db.whatsappHistory = [];
if (!Array.isArray(db.whatsappQueue)) db.whatsappQueue = [];

const futureCin = "2027-06-15";
const futureCout = "2027-06-18";

function createTestReservationFixture(overrides = {}) {
  const id = Math.floor(8100 + Math.random() * 800);
  const code = overrides.code || `RES-313-${id}`;
  const flat313 = (db.flats || []).find(f => String(f.number) === "313") || { id: 7, number: "313" };
  return {
    id,
    code,
    reservationCode: code,
    flatId: flat313.id,
    flatNumber: "313",
    checkinDate: futureCin,
    checkoutDate: futureCout,
    checkinTime: "14:00",
    checkoutTime: "12:00",
    status: "confirmada",
    channel: "whatsapp",
    guestCount: 2,
    adults: 2,
    guestName: "Mariana Costa",
    guestPhone: "22999110001",
    guestEmail: "mariana@example.com",
    guestDocument: "11122233344",
    requesterType: "guest",
    requesterIsGuest1: true,
    includeBreakfast: false,
    hasBreakfast: false,
    breakfastIncluded: false,
    totalAmount: 600,
    paidAmount: 600,
    paymentStatus: "pago_total",
    paymentMethod: "pix",
    dailyRate: 200,
    dailyRates: [
      { date: "2027-06-15", rate: 200, channel: "whatsapp" },
      { date: "2027-06-16", rate: 200, channel: "whatsapp" },
      { date: "2027-06-17", rate: 200, channel: "whatsapp" }
    ],
    charges: [],
    payments: [{ id: "pay_1", amount: 600, method: "pix", date: "2027-06-01" }],
    fnhrCompleted: false,
    preCheckinCompleted: true,
    hasPreCheckin: true,
    hadCompletedCheckinBefore: true,
    needsReSignature: false,
    fnrhDocumentUuid: `uuid-titular-${id}`,
    fnrhSignedAt: "2027-06-02T14:00:00.000Z",
    signatureUrl: "data:image/png;base64,iVBORw0KGgo=",
    guests: [
      {
        index: 1,
        name: "Mariana Costa",
        cpf: "11122233344",
        phone: "22999110001",
        email: "mariana@example.com",
        birthDate: "1990-05-10",
        address: "Rua A, 100",
        docPhotoUrl: "/api/media/blob/doc1",
        selfieUrl: "/api/media/blob/selfie1",
        signatureUrl: "data:image/png;base64,iVBORw0KGgo=",
        hasCompletedCheckin: true,
        hadCompletedCheckinBefore: true,
        needsReSignature: false,
        status: "CHECKED_IN",
        checkinCompletedAt: "2027-06-02T14:00:00.000Z",
        fnrhDocumentUuid: `uuid-titular-${id}`,
        fnrhSignedAt: "2027-06-02T14:00:00.000Z"
      },
      {
        index: 2,
        name: "Leonardo Mendes",
        cpf: "",
        phone: "22999220002",
        email: "leonardo@example.com",
        hasCompletedCheckin: false,
        hadCompletedCheckinBefore: false,
        needsReSignature: false,
        status: "PENDING"
      }
    ],
    ...overrides
  };
}

test("1. Trocar Sem Café -> Com Café (com aumento de valor e pagamento posterior) NUNCA exige re-assinatura e preserva check-in em r.guests", async () => {
  const r = createTestReservationFixture({ code: "RES-313-1083-TEST1" });
  db.reservations.push(r);

  // Simula payload real do pms-calendar.tsx: envia guests enxuto (sem campos FNRH) + café incluso + valor maior + tentativa de hold pre_reserva
  const putRes1 = await fetch(`${BASE_URL}/api/pms/reservations/${r.id}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      flatId: r.flatId,
      flatNumber: r.flatNumber,
      checkinDate: r.checkinDate,
      checkoutDate: r.checkoutDate,
      includeBreakfast: true,
      hasBreakfast: true,
      dailyRate: 240,
      dailyRates: [
        { date: "2027-06-15", rate: 240, channel: "whatsapp" },
        { date: "2027-06-16", rate: 240, channel: "whatsapp" },
        { date: "2027-06-17", rate: 240, channel: "whatsapp" }
      ],
      totalAmount: 720,
      paidAmount: 600,
      paymentStatus: "sinal_pago",
      extensionHoldMode: "pre_reserva",
      guests: [
        { index: 1, name: "Mariana Costa", cpf: "11122233344", phone: "22999110001", email: "mariana@example.com", informLater: false },
        { index: 2, name: "Leonardo Mendes", cpf: "", phone: "22999220002", email: "leonardo@example.com", informLater: false }
      ]
    })
  });
  assert.equal(putRes1.status, 200);

  // Verifica preservação de check-in e ausência de re-assinatura / pré-reserva de extensão
  assert.equal(r.needsReSignature, false, "Reserva não deve exigir re-assinatura ao trocar café");
  assert.equal(r.guests[0].needsReSignature, false, "Titular não deve exigir re-assinatura ao trocar café");
  assert.equal(r.guests[1].needsReSignature, false, "Acompanhante não deve exigir re-assinatura");
  assert.equal(r.guests[0].hasCompletedCheckin, true, "hasCompletedCheckin do titular deve ser preservado");
  assert.equal(r.guests[0].fnrhDocumentUuid, `uuid-titular-${r.id}`, "fnrhDocumentUuid do titular deve ser preservado");
  assert.equal(r.guests[0].birthDate, "1990-05-10", "birthDate do titular deve ser preservado");
  assert.equal(r.pendingStayExtension?.isPreReservationHold, false, "Acréscimo de café não pode virar pré-reserva com prazo");
  assert.equal(r.pendingStayExtension?.extensionHoldMode, "charge_only", "Deve ser cobrança complementar simples (charge_only)");
  assert.equal(r.pendingStayExtension?.extraNights, 0, "extraNights deve ser 0");
  assert.equal(r.pendingStayExtension?.requiresDeferredReSignature, false, "requiresDeferredReSignature deve ser false");

  // Agora simula o pagamento dos R$ 120 complementares do café
  const putRes2 = await fetch(`${BASE_URL}/api/pms/reservations/${r.id}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      flatId: r.flatId,
      flatNumber: r.flatNumber,
      checkinDate: r.checkinDate,
      checkoutDate: r.checkoutDate,
      includeBreakfast: true,
      totalAmount: 720,
      paidAmount: 720,
      paymentStatus: "pago_total",
      payments: [
        { id: "pay_1", amount: 600, method: "pix", date: "2027-06-01" },
        { id: "pay_2", amount: 120, method: "pix", date: "2027-06-03" }
      ],
      guests: [
        { index: 1, name: "Mariana Costa", cpf: "11122233344", phone: "22999110001", email: "mariana@example.com", informLater: false },
        { index: 2, name: "Leonardo Mendes", cpf: "", phone: "22999220002", email: "leonardo@example.com", informLater: false }
      ]
    })
  });
  assert.equal(putRes2.status, 200);
  await new Promise(resolve => setTimeout(resolve, 120));

  assert.equal(r.needsReSignature, false, "Pagar o café complementar NUNCA deve disparar re-assinatura");
  assert.equal(r.guests[0].needsReSignature, false);
  assert.equal(r.guests[0].hasCompletedCheckin, true);
  assert.equal(r.guests[1].needsReSignature, false);
});

test("2. Re-assinatura 100% individual por hóspede (flat/datas) — acompanhante não assinado não herda re-assinatura e titular liberado não fica travado", async () => {
  const r = createTestReservationFixture({ code: "RES-313-1083-TEST2" });
  db.reservations.push(r);

  // Muda flat -> invalida APENAS quem realmente já assinou (Hóspede 1)
  invalidateReservationCheckinSignatures(r, "Alteração de acomodação (flat)");

  assert.equal(r.needsReSignature, true);
  assert.equal(r.guests[0].needsReSignature, true, "Titular que já assinou deve precisar re-assinar");
  assert.equal(r.guests[0].hasCompletedCheckin, false);
  assert.equal(r.guests[1].needsReSignature, false, "Acompanhante que NUNCA assinou não deve receber needsReSignature");

  const urlG1Resign = getCheckinUrlSync(r, 1, "https://corpflats.com.br", db);
  const urlG2Normal = getCheckinUrlSync(r, 2, "https://corpflats.com.br", db);
  assert.match(urlG1Resign, /resign=1/, "Link do titular deve trazer resign=1");
  assert.doesNotMatch(urlG2Normal, /resign=1/, "Link do acompanhante sem assinatura prévia NÃO deve trazer resign=1");
  assert.doesNotMatch(zapiGetCheckinUrlSync(r, 2, "https://corpflats.com.br", db), /resign=1/);

  // Simula cenário em que o Titular JÁ RE-ASSINOU, mas um 2º hóspede ainda tem needsReSignature = true
  r.guests[0].hasCompletedCheckin = true;
  r.guests[0].needsReSignature = false;
  r.guests[0].status = "CHECKED_IN";
  r.guests[0].fnrhDocumentUuid = "uuid-titular-resigned";
  r.guests[0].fnrhSignedAt = new Date().toISOString();
  r.guests[1].needsReSignature = true;
  r.needsReSignature = true;

  assert.doesNotMatch(getCheckinUrlSync(r, 1, "https://corpflats.com.br", db), /resign=1/, "Titular já re-assinado não deve receber resign=1");
  assert.match(getCheckinUrlSync(r, 2, "https://corpflats.com.br", db), /resign=1/, "Acompanhante ainda pendente de re-assinatura recebe resign=1");

  const stage = evaluateReceptionCheckinStage(r);
  assert.equal(stage.completedGuests, 1, "MailService deve contar titular re-assinado como concluído");
  assert.equal(stage.stage, "partial");

  const btnsTitular = renderTemplateButtons(
    [{ id: "btn_checkin", type: "URL", label: "Fazer Check-in", url: "{{link_checkin_digital}}" }],
    { ...r, _changesContext: [{ field: "includeBreakfast", oldValue: "Não", newValue: "Sim" }] },
    db,
    "https://corpflats.com.br",
    "guest",
    { id: "tpl_reservation_updated", triggerEvent: "reservation_updated" }
  );
  assert.equal(
    btnsTitular.some(b => /re-?assinar|ficha atualizada|check-in digital/i.test(String(b.label || ""))),
    false,
    "Titular já re-assinado NÃO pode continuar vendo botão pedindo assinatura"
  );

  // Verifica endpoint /checkin-link-info por hóspede
  const linkInfoRes = await fetch(`${BASE_URL}/api/reception/reservations/${r.id}/checkin-link-info`);
  assert.equal(linkInfoRes.status, 200);
  const linkInfo = await linkInfoRes.json();
  assert.equal(linkInfo.guests[0].hasCompletedCheckin, true);
  assert.equal(linkInfo.guests[0].needsReSignature, false);
  assert.equal(linkInfo.guests[1].hasCompletedCheckin, false);
  assert.equal(linkInfo.guests[1].needsReSignature, true);

  // Verifica room-move-service também mantém isolamento per-guest
  const rMove = createTestReservationFixture({ code: "RES-313-MOVE-TEST" });
  const targetFlat = (db.flats || []).find(f => String(f.number) !== "313") || { id: 8, number: "408" };
  const moveDb = { flats: db.flats, reservations: [rMove], cleaningRequests: [], breakfastOrders: [] };
  await executeRoomMove(moveDb, {
    reservationId: rMove.id,
    targetFlatId: targetFlat.id,
    mode: "full",
    actor: { name: "Test", role: "admin" }
  });
  assert.equal(rMove.guests[0].needsReSignature, true, "Room move exige re-assinatura do titular que já assinou");
  assert.equal(rMove.guests[1].needsReSignature, false, "Room move NÃO exige re-assinatura do acompanhante que nunca assinou");
});

test("3. Privacidade financeira total para acompanhante (Leonardo / guest_2): zero valores/PIX e bloqueio em atualizações financeiras", async () => {
  const r = createTestReservationFixture({
    code: "RES-313-1083-TEST3",
    includeBreakfast: true,
    hasBreakfast: true,
    totalAmount: 720,
    paidAmount: 600,
    paymentStatus: "sinal_pago"
  });
  db.reservations.push(r);

  // A) Renderização de tags e assunto para acompanhante (guest_2) em reserva direta (requesterIsGuest1 = true)
  const tplMsg =
    "Olá, *{{primeiro_nome}}*! 🔄\nSua reserva (*{{numero_reserva}}*) no *{{nome_hotel}}* foi alterada. Confira o que foi atualizado:\n\n{{resumo_alteracoes}}\n• Valor Total: *{{valor_total}}*\n• Saldo: *{{valor_pendente}}*\n• PIX: {{pix_copia_e_cola}}";

  const renderedComp = resolveWhatsAppTags(
    tplMsg,
    {
      ...r,
      _isExtensionPaymentConfirmed: true,
      _isStayExtensionPayment: false,
      _extensionPaidAmount: 120,
      _changesContext: [
        { field: "includeBreakfast", label: "Café da Manhã", oldValue: "Sem Café", newValue: "Com Café Incluso" },
        { field: "totalAmount", label: "Valor Total", oldValue: "R$ 600,00", newValue: "R$ 720,00" }
      ]
    },
    db,
    "https://corpflats.com.br",
    "guest_2",
    { id: "tpl_reservation_updated", triggerEvent: "reservation_updated" }
  );

  assert.doesNotMatch(renderedComp, /R\$\s*\d/, "Mensagem do acompanhante NÃO pode conter nenhum R$");
  assert.doesNotMatch(renderedComp, /720|600|120/, "Mensagem do acompanhante NÃO pode vazar valores da reserva");
  assert.doesNotMatch(renderedComp, /PIX|Pago Integralmente|Pagamento Confirmado/i, "Mensagem do acompanhante NÃO pode conter texto financeiro/PIX");
  assert.match(renderedComp, /Caf[ée] da Manh[ãa]/i, "Mensagem operacional do acompanhante preserva a mudança de café");

  const compButtons = renderTemplateButtons(
    [
      { id: "btn_pagar", type: "URL", label: "💳 Pagar Saldo PIX", url: "{{link_pagamento}}" },
      { id: "btn_pix", type: "COPY", label: "📋 Copiar PIX", copyCode: "00020126580014BR.GOV.BCB.PIX" },
      { id: "btn_portal", type: "URL", label: "📱 Portal do Hóspede", url: "{{link_portal_hospede}}" }
    ],
    r,
    db,
    "https://corpflats.com.br",
    "guest_2",
    { id: "tpl_reservation_updated", triggerEvent: "reservation_updated" }
  );
  assert.equal(compButtons.some(b => /pix|pagar|pagamento/i.test(String(b.label || ""))), false, "Botões financeiros devem ser removidos para acompanhante");
  assert.ok(compButtons.some(b => String(b.url || "").includes("?guest=2")), "Link do portal do acompanhante deve manter ?guest=2");

  const compSubject = buildMirrorEmailSubject(
    { id: "tpl_reservation_updated", triggerEvent: "reservation_updated" },
    { ...r, _isExtensionPaymentConfirmed: true, _isStayExtensionPayment: false },
    db,
    "https://corpflats.com.br",
    "guest_2"
  );
  assert.doesNotMatch(compSubject, /Pagamento/i, "Assunto do e-mail do acompanhante não deve mencionar Pagamento");

  // B) Disparo de reservation_updated com alterações puramente financeiras NÃO envia nada para Leonardo (guest_2)
  const histBeforeFinOnly = db.whatsappHistory.length;
  await triggerImmediateWhatsApp(
    db,
    () => {},
    "reservation_updated",
    {
      ...r,
      _changesContext: [
        { field: "totalAmount", label: "Valor Total", oldValue: "R$ 600,00", newValue: "R$ 720,00" },
        { field: "paidAmount", label: "Valor Pago", oldValue: "R$ 600,00", newValue: "R$ 720,00" }
      ]
    },
    "https://corpflats.com.br"
  );
  const sentToCompFinOnly = db.whatsappHistory
    .slice(0, db.whatsappHistory.length - histBeforeFinOnly)
    .filter(h => h.reservationCode === r.code && (h.recipientType === "guest_2" || String(h.guestPhone || "").includes("999220002")));
  assert.equal(sentToCompFinOnly.length, 0, "Acompanhante não deve receber reservation_updated quando a alteração é exclusivamente financeira");
});

test("4. Acompanhante cadastrado no /pre-checkin/:code (Passo 1 -> Passo 2 + fallback na conclusão) recebe régua inicial sem preços, botão de café e agendamento futuro", async () => {
  const r = createTestReservationFixture({
    code: "RES-313-1083-TEST4",
    includeBreakfast: true,
    hasBreakfast: true,
    breakfastIncluded: true,
    guests: [
      {
        index: 1,
        name: "Mariana Costa",
        cpf: "11122233344",
        phone: "22999110001",
        email: "mariana@example.com",
        hasCompletedCheckin: true,
        needsReSignature: false,
        status: "CHECKED_IN"
      },
      {
        index: 2,
        name: "Hóspede 2",
        cpf: "",
        phone: "",
        email: "",
        hasCompletedCheckin: false,
        needsReSignature: false,
        status: "PENDING"
      }
    ]
  });
  db.reservations.push(r);

  // Passo 1 ainda em digitação (step: 1) -> autosave salva dados mas NÃO dispara régua ainda
  const saveStep1 = await fetch(`${BASE_URL}/api/pms/pre-checkin/${r.code}/autosave`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      guestIndex: 2,
      step: 1,
      fullName: "Leonardo Mendes",
      phone: "(22) 99933-4455",
      email: "leonardo.mendes@example.com"
    })
  });
  assert.equal(saveStep1.status, 200);
  assert.equal(r.guests[1].name, "Leonardo Mendes");
  assert.match(String(r.guests[1].phone), /99933/);

  const sentBeforeStep2 = db.whatsappHistory.filter(
    h => h.reservationCode === r.code && String(h.guestPhone || h.phone || "").replace(/\D/g, "").includes("999334455")
  );
  assert.equal(sentBeforeStep2.length, 0, "No Passo 1 ainda não deve disparar a régua");

  // Disparo ao avançar Passo 1 -> Passo 2 via triggerPreCheckinGuestRulerCatchUp (mesma função acionada pelo autosave step=2)
  const catchUpRes = await triggerPreCheckinGuestRulerCatchUp(r, 2, "https://corpflats.com.br", { fastDelay: true });
  assert.equal(catchUpRes.dispatched, true, "Deve disparar régua inicial para o acompanhante ao concluir o Passo 1");

  const leonardoHistory = db.whatsappHistory.filter(
    h => h.reservationCode === r.code && (h.recipientType === "guest_2" || String(h.guestPhone || h.phone || "").replace(/\D/g, "").includes("999334455"))
  );
  assert.ok(leonardoHistory.length > 0, "Leonardo deve ter recebido a mensagem inicial da régua");
  const mainMsg = leonardoHistory.find(h => h.triggerEvent === "reservation_created" || h.triggerEvent === "sameday_reservation");
  assert.ok(mainMsg, "Leonardo deve receber reservation_created ou sameday_reservation com dados da reserva");
  assert.doesNotMatch(String(mainMsg.message || ""), /R\$\s*\d/, "Mensagem inicial do acompanhante NÃO deve conter preços");
  assert.match(String(mainMsg.message || ""), /313/, "Mensagem inicial do acompanhante deve informar o número do flat");
  assert.match(String(mainMsg.message || ""), /Rua Conselheiro Otaviano|Soho/i, "Mensagem inicial do acompanhante deve informar o endereço");
  const allMsgAndBtnUrls = `${mainMsg.message || ""} ${(mainMsg.buttons || []).map(b => b?.url || "").join(" ")}`;
  assert.match(allMsgAndBtnUrls, /\/minha-reserva\/RES-313-1083-TEST4\?guest=2/i, "Deve incluir botão/link do portal do acompanhante (?guest=2)");
  assert.match(allMsgAndBtnUrls, /\/cafe\/RES-313-1083-TEST4/i, "Deve incluir botão/link do café da manhã");
  const scheduledForLeonardo = db.whatsappQueue.filter(
    q => q.reservationCode === r.code && q.recipientType === "guest_2" && (q.status === "scheduled" || q.status === "pending")
  );
  assert.ok(scheduledForLeonardo.length > 0, "Gatilhos futuros da régua devem ser agendados para Leonardo (guest_2)");

  // Fallback na conclusão não deve duplicar
  const secondCall = await triggerPreCheckinGuestRulerCatchUp(r, 2, "https://corpflats.com.br", { fastDelay: true });
  assert.equal(secondCall.dispatched, false);
  assert.equal(secondCall.reason, "already_dispatched");

  // Botão de café deve constar no pre_checkin_completed quando a reserva inclui café
  const postCheckinBtns = renderTemplateButtons(
    [{ id: "btn_portal", type: "URL", label: "📱 Portal do Hóspede", url: "{{link_portal_hospede}}" }],
    r,
    db,
    "https://corpflats.com.br",
    "guest_2",
    { id: "tpl_pre_checkin_completed", triggerEvent: "pre_checkin_completed" }
  );
  assert.ok(
    postCheckinBtns.some(b => b.id === "btn_cafe" && String(b.url || "").includes(`/cafe/${r.code}`)),
    "pre_checkin_completed deve incluir botão do café da manhã quando incluso"
  );
});

test("5. Saneamento silencioso na inicialização (healReservationReSignatureState) cura reserva afetada tipo RES-313-1083 sem tocar re-assinatura legítima", () => {
  // Caso A: reserva corrompida pela troca de Sem Café -> Com Café (exatamente como RES-313-1083)
  const broken313 = createTestReservationFixture({
    code: "RES-313-1083",
    includeBreakfast: true,
    needsReSignature: true,
    reSignatureReason: "Alteração do período da estadia (diária extra confirmada)",
    pendingStayExtension: {
      status: "paid",
      oldCheckinDate: futureCin,
      newCheckinDate: futureCin,
      oldCheckoutDate: futureCout,
      newCheckoutDate: futureCout,
      addedDates: [],
      extraNights: 1,
      isPreReservationHold: true,
      extensionHoldMode: "pre_reserva",
      requiresDeferredReSignature: true,
      fnrhInvalidatedAt: "2027-06-03T12:00:00.000Z"
    }
  });
  broken313.guests[0].hasCompletedCheckin = true;
  broken313.guests[0].needsReSignature = false;
  broken313.guests[1].needsReSignature = true;
  broken313.guests[1].previousCheckinSignedAt = "2027-06-02T14:00:00.000Z";
  broken313.previousCheckinSignedAt = "2027-06-02T14:00:00.000Z";

  const healed = healReservationReSignatureState(broken313);
  assert.equal(healed, true);
  assert.equal(broken313.needsReSignature, false);
  assert.equal(broken313.guests[0].needsReSignature, false);
  assert.equal(broken313.guests[0].hasCompletedCheckin, true);
  assert.equal(broken313.guests[1].needsReSignature, false);
  assert.equal(broken313.pendingStayExtension.requiresDeferredReSignature, false);
  assert.equal(broken313.pendingStayExtension.extensionHoldMode, "charge_only");
  assert.equal(broken313.pendingStayExtension.isPreReservationHold, false);

  // Caso B: r.guests[0] perdeu hasCompletedCheckin após edição antiga do PMS, mas topo tem FNRH válida
  const wipedSlotRes = createTestReservationFixture({ code: "RES-313-WIPED" });
  wipedSlotRes.guests[0] = {
    index: 1,
    name: "Mariana Costa",
    cpf: "11122233344",
    phone: "22999110001",
    email: "mariana@example.com"
  };
  const healedWiped = healReservationReSignatureState(wipedSlotRes);
  assert.equal(healedWiped, true);
  assert.equal(wipedSlotRes.guests[0].hasCompletedCheckin, true);
  assert.equal(wipedSlotRes.guests[0].fnrhDocumentUuid, wipedSlotRes.fnrhDocumentUuid);

  // Caso C: re-assinatura LEGÍTIMA por mudança de flat (titular realmente assinou antes e ainda não re-assinou; acompanhante nunca assinou)
  const legitReSign = createTestReservationFixture({ code: "RES-313-LEGIT-RESIGN" });
  legitReSign.needsReSignature = true;
  legitReSign.reSignatureReason = "Alteração de acomodação (flat) ou período da estadia";
  legitReSign.guests[0].hasCompletedCheckin = false;
  legitReSign.guests[0].needsReSignature = true;
  legitReSign.guests[0].hadCompletedCheckinBefore = true;
  legitReSign.guests[1].hasCompletedCheckin = false;
  legitReSign.guests[1].needsReSignature = true; // contaminado pelo bug antigo
  legitReSign.guests[1].previousCheckinSignedAt = legitReSign.previousCheckinSignedAt;

  healReservationReSignatureState(legitReSign);
  assert.equal(legitReSign.needsReSignature, true, "Re-assinatura legítima do titular deve permanecer ativa");
  assert.equal(legitReSign.guests[0].needsReSignature, true, "Titular ainda precisa re-assinar");
  assert.equal(legitReSign.guests[1].needsReSignature, false, "Acompanhante sem check-in prévio tem flag indevida limpa");
});

test.after(() => {
  try {
    httpServer.close();
  } catch (_) {}
  try {
    fs.rmSync(tempDir, { recursive: true, force: true });
  } catch (_) {}
  // Encerra timers de background do demo-server após conclusão dos testes
  setTimeout(() => process.exit(0), 50).unref();
});
