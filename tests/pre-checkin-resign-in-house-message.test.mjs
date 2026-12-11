import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_WHATSAPP_TEMPLATES,
  triggerImmediateWhatsApp,
  ensureCorpFlatsBootMigrations,
  buildMirrorEmailSubject,
  isGuestAlreadyInHouseForPreCheckin,
  shouldUseInHouseReSignPreCheckinTemplate,
  getEffectivePreCheckinCompletedTemplate
} from "../artifacts/api-server/zapi-service.mjs";

function createMockDb(nowIso = "2026-12-11T17:47:00.000Z") {
  return {
    _nowOverride: new Date(nowIso),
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
    whatsappConversations: [],
    reservationCommunications: []
  };
}

test("Re-assinatura de check-in online com hóspede já hospedado (status in_house) envia mensagem simples com botão do portal", async () => {
  const db = createMockDb("2026-12-11T17:47:00.000Z");
  const reservation = {
    id: 901,
    code: "RES-509-0901",
    flatNumber: "509",
    guestName: "Fellipe dos Santos de Menezes",
    guestPhone: "11974056800",
    checkinDate: "2026-12-08",
    checkoutDate: "2026-12-13",
    guestCount: 1,
    adults: 1,
    channel: "airbnb",
    status: "in_house",
    actualCheckinAt: "2026-12-08T18:10:00.000Z",
    fnhrCompleted: true,
    guests: [
      { index: 1, name: "Fellipe dos Santos de Menezes", phone: "11974056800", hasCompletedCheckin: true, hadCompletedCheckinBefore: true }
    ]
  };

  await triggerImmediateWhatsApp(
    db,
    () => {},
    "pre_checkin_completed",
    {
      ...reservation,
      _checkinGuestIndex: 1,
      _wasReSignature: true,
      _targetGuestHadSignedBefore: true,
      _isAlreadyInHouse: true
    },
    "https://corpflats.com.br"
  );

  assert.equal(db.whatsappHistory.length, 1);
  const entry = db.whatsappHistory[0];
  assert.equal(entry.triggerEvent, "pre_checkin_completed");
  assert.equal(entry.templateId, "tpl_pre_checkin_resign_in_house");
  assert.equal(entry.footer, "CorpFlats • Ficha Atualizada");

  // Mensagem simples confirmando atualização sem instruções de chegada/recepção
  assert.match(entry.message, /Olá, \*Fellipe\*!/);
  assert.match(entry.message, /atualização da sua ficha de check-in foi concluída/i);
  assert.match(entry.message, /Flat 509/);
  assert.match(entry.message, /08\/12\/2026 a 13\/12\/2026/);
  assert.match(entry.message, /reserva já está atualizada/i);
  assert.match(entry.message, /não precisa fazer mais nada/i);
  assert.doesNotMatch(entry.message, /Na Recepção 24h/i);
  assert.doesNotMatch(entry.message, /tudo pronto para sua chegada/i);
  assert.doesNotMatch(entry.message, /Excelente viagem/i);

  // Continua indo com o botão do Portal do Hóspede (sem "Já Cheguei" nem CALL)
  assert.equal(entry.buttons.length, 1);
  assert.equal(entry.buttons[0].id, "btn_portal");
  assert.equal(entry.buttons[0].type, "URL");
  assert.equal(entry.buttons[0].label, "🏨 Portal do Hóspede");
  assert.equal(entry.buttons[0].url, "https://corpflats.com.br/minha-reserva/RES-509-0901");

  // Assunto do espelho de e-mail também reflete ficha atualizada (e não chegada)
  const baseTpl = db.whatsappTemplates.find(t => t.id === "tpl_pre_checkin_completed");
  const effTpl = getEffectivePreCheckinCompletedTemplate(db, baseTpl, { ...reservation, _wasReSignature: true }, { type: "guest" });
  const emailSubj = buildMirrorEmailSubject(effTpl, reservation, db, "https://corpflats.com.br", "guest");
  assert.match(emailSubj, /Atualização da ficha concluída • Reserva atualizada/);
  assert.doesNotMatch(emailSubj, /Instruções para sua chegada/i);
});

test("Re-assinatura durante estadia em curso (checkinDate < hoje <= checkoutDate) com status ainda 'confirmada' também usa mensagem simples", async () => {
  const db = createMockDb("2026-12-11T17:47:00.000Z");
  const reservation = {
    id: 902,
    code: "RES-509-0902",
    flatNumber: "509",
    guestName: "Fellipe dos Santos de Menezes",
    guestPhone: "11974056899",
    checkinDate: "2026-12-08",
    checkoutDate: "2026-12-13",
    guestCount: 1,
    adults: 1,
    channel: "site",
    status: "confirmada",
    fnhrCompleted: true,
    guests: [
      { index: 1, name: "Fellipe dos Santos de Menezes", phone: "11974056899", hasCompletedCheckin: true, hadCompletedCheckinBefore: true }
    ]
  };

  assert.equal(isGuestAlreadyInHouseForPreCheckin(db, reservation), true);

  await triggerImmediateWhatsApp(
    db,
    () => {},
    "pre_checkin_completed",
    {
      ...reservation,
      _checkinGuestIndex: 1,
      _wasReSignature: true,
      _targetGuestHadSignedBefore: true
    },
    "https://corpflats.com.br"
  );

  assert.equal(db.whatsappHistory.length, 1);
  assert.equal(db.whatsappHistory[0].templateId, "tpl_pre_checkin_resign_in_house");
  assert.doesNotMatch(db.whatsappHistory[0].message, /Na Recepção 24h/i);
  assert.equal(db.whatsappHistory[0].buttons[0].id, "btn_portal");
});

test("Re-assinatura ANTES da chegada (futura ou hoje sem entrada física) mantém instruções normais de recepção", async () => {
  const db = createMockDb("2026-12-11T12:00:00.000Z");
  const futureReservation = {
    id: 903,
    code: "RES-402-0903",
    flatNumber: "402",
    guestName: "Ana Paula Lima",
    guestPhone: "21999001122",
    checkinDate: "2026-12-15",
    checkoutDate: "2026-12-18",
    guestCount: 1,
    adults: 1,
    channel: "site",
    status: "confirmada",
    fnhrCompleted: true,
    guests: [
      { index: 1, name: "Ana Paula Lima", phone: "21999001122", hasCompletedCheckin: true, hadCompletedCheckinBefore: true }
    ]
  };

  assert.equal(isGuestAlreadyInHouseForPreCheckin(db, futureReservation), false);
  assert.equal(
    shouldUseInHouseReSignPreCheckinTemplate(db, { ...futureReservation, _wasReSignature: true }),
    false
  );

  await triggerImmediateWhatsApp(
    db,
    () => {},
    "pre_checkin_completed",
    {
      ...futureReservation,
      _checkinGuestIndex: 1,
      _wasReSignature: true
    },
    "https://corpflats.com.br"
  );

  assert.equal(db.whatsappHistory.length, 1);
  assert.equal(db.whatsappHistory[0].templateId, "tpl_pre_checkin_completed");
  assert.match(db.whatsappHistory[0].message, /Na Recepção 24h/i);

  // Mesmo dia do check-in, sem entrada física registrada -> ainda não está hospedado
  const sameDayNotArrived = {
    ...futureReservation,
    id: 904,
    code: "RES-402-0904",
    checkinDate: "2026-12-11",
    checkoutDate: "2026-12-13"
  };
  assert.equal(isGuestAlreadyInHouseForPreCheckin(db, sameDayNotArrived), false);
});

test("2º hóspede fazendo 1º check-in enquanto titular já está in_house recebe instruções de chegada; 2º hóspede re-assinando in_house recebe mensagem simples", async () => {
  const db = createMockDb("2026-12-11T17:47:00.000Z");
  const reservation = {
    id: 905,
    code: "RES-509-0905",
    flatNumber: "509",
    guestName: "Carlos Silva",
    guestPhone: "22999111111",
    checkinDate: "2026-12-08",
    checkoutDate: "2026-12-13",
    guestCount: 2,
    adults: 2,
    channel: "booking",
    status: "in_house",
    actualCheckinAt: "2026-12-08T18:00:00.000Z",
    guests: [
      { index: 1, name: "Carlos Silva", phone: "22999111111", hasCompletedCheckin: true, hadCompletedCheckinBefore: true },
      { index: 2, name: "Beatriz Silva", phone: "22999222222", hasCompletedCheckin: true, hadCompletedCheckinBefore: false }
    ]
  };

  // 1) 1º check-in do acompanhante (não é re-assinatura) -> recebe instruções de recepção
  await triggerImmediateWhatsApp(
    db,
    () => {},
    "pre_checkin_completed",
    {
      ...reservation,
      _checkinGuestIndex: 2,
      _wasReSignature: false,
      _targetGuestHadSignedBefore: false,
      _isAlreadyInHouse: true
    },
    "https://corpflats.com.br"
  );

  assert.equal(db.whatsappHistory.length, 1);
  assert.equal(db.whatsappHistory[0].templateId, "tpl_pre_checkin_completed");
  assert.match(db.whatsappHistory[0].message, /Na Recepção 24h/i);

  // 2) Agora o acompanhante re-assina posteriormente (simula >30s após o envio anterior) -> recebe mensagem simples com botão ?guest=2
  db.whatsappHistory[0].sentAt = new Date(Date.now() - 120000).toISOString();
  reservation.guests[1].hadCompletedCheckinBefore = true;

  await triggerImmediateWhatsApp(
    db,
    () => {},
    "pre_checkin_completed",
    {
      ...reservation,
      _checkinGuestIndex: 2,
      _wasReSignature: true,
      _targetGuestHadSignedBefore: true,
      _isAlreadyInHouse: true
    },
    "https://corpflats.com.br"
  );

  assert.equal(db.whatsappHistory.length, 2);
  assert.equal(db.whatsappHistory[1].templateId, "tpl_pre_checkin_resign_in_house");
  assert.match(db.whatsappHistory[1].message, /Olá, \*Beatriz\*!/);
  assert.doesNotMatch(db.whatsappHistory[1].message, /Na Recepção 24h/i);
  assert.equal(db.whatsappHistory[1].buttons.length, 1);
  assert.equal(db.whatsappHistory[1].buttons[0].url, "https://corpflats.com.br/minha-reserva/RES-509-0905?guest=2");
});

test("ensureCorpFlatsBootMigrations injeta tpl_pre_checkin_resign_in_house após tpl_pre_checkin_completed em bancos existentes", () => {
  const db = createMockDb("2026-12-11T17:47:00.000Z");
  db.whatsappTemplates = db.whatsappTemplates.filter(t => t.id !== "tpl_pre_checkin_resign_in_house");
  assert.ok(!db.whatsappTemplates.some(t => t.id === "tpl_pre_checkin_resign_in_house"));

  const changed = ensureCorpFlatsBootMigrations(db, () => {});
  assert.equal(changed, true);

  const preIdx = db.whatsappTemplates.findIndex(t => t.id === "tpl_pre_checkin_completed");
  const resignIdx = db.whatsappTemplates.findIndex(t => t.id === "tpl_pre_checkin_resign_in_house");
  assert.ok(preIdx >= 0);
  assert.equal(resignIdx, preIdx + 1, "Deve ser inserido logo após tpl_pre_checkin_completed");
});
