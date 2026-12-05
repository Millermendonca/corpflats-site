import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_WHATSAPP_TEMPLATES,
  ensureCorpFlatsBootMigrations,
  shouldUseReturningNpsSurvey,
  getEffectivePostCheckoutSurveyTemplate,
  hasGuestAlreadyReviewedOnGoogle,
  markGuestGoogleReviewed,
  registerNpsSurveySent,
  processInboundNpsAndSentiment
} from "../artifacts/api-server/zapi-service.mjs";

function makeBaseDb() {
  return {
    zapiConfig: {
      enabled: true,
      testModeOnly: false,
      instanceId: "TEST_INST",
      token: "TEST_TOK",
      clientToken: "TEST_CLIENT",
      npsManagerAlertPhone: "22998505276"
    },
    whatsappTemplates: structuredClone(DEFAULT_WHATSAPP_TEMPLATES),
    siteConfig: {
      gbpRatingValue: 4.9,
      gbpReviewCount: 51,
      testimonials: [
        {
          id: 1,
          name: "Patricia Bonfim",
          city: "Avaliação 5★ no Google",
          rating: 5,
          comment: "Flat maravilhoso, limpeza impecável!"
        }
      ],
      gbpKnownReviewerNames: [
        { name: "Evandro Matthiesen Leister", rating: 5, publishTime: "2026-12-04T18:00:00Z" },
        { name: "Aline", rating: 5, publishTime: "2026-12-04T17:00:00Z" }
      ]
    },
    guests: [],
    reservations: [],
    npsResponses: [],
    reviews: [],
    observations: [],
    whatsappQueue: [],
    whatsappHistory: [],
    whatsappConversations: []
  };
}

test("1ª estadia recebe pesquisa padrão; 2ª reserva recebe pesquisa recorrente de melhoria contínua", () => {
  const db = makeBaseDb();
  const baseTpl = db.whatsappTemplates.find(t => t.id === "tpl_nps_satisfaction_check");

  const res1 = {
    id: 1001,
    code: "RES-101-1001",
    guestName: "João Primeira Vez",
    guestPhone: "5522999110001",
    flatNumber: "101",
    checkinDate: "2026-11-10",
    checkoutDate: "2026-11-12",
    status: "checked_out",
    channel: "site"
  };
  db.reservations.push(res1);

  assert.equal(shouldUseReturningNpsSurvey(db, res1, { phone: res1.guestPhone, name: res1.guestName }), false);
  const eff1 = getEffectivePostCheckoutSurveyTemplate(db, baseTpl, res1, { phone: res1.guestPhone, name: res1.guestName });
  assert.equal(eff1.id, "tpl_nps_satisfaction_check");

  // Registra envio da 1ª pesquisa e nota 4 na estadia 1
  const nps1 = registerNpsSurveySent(db, {
    phone: res1.guestPhone,
    guestName: res1.guestName,
    reservationId: res1.id,
    reservationCode: res1.code,
    flatNumber: res1.flatNumber,
    sentAt: "2026-11-13T12:00:00Z"
  });
  nps1.score = 4;
  nps1.pendingResponse = false;
  nps1.respondedAt = "2026-11-13T13:00:00Z";

  // 2ª reserva do mesmo hóspede
  const res2 = {
    id: 1002,
    code: "RES-202-1002",
    guestName: "João Primeira Vez",
    guestPhone: "5522999110001",
    flatNumber: "202",
    checkinDate: "2026-12-01",
    checkoutDate: "2026-12-03",
    status: "checked_out",
    channel: "site"
  };
  db.reservations.push(res2);

  assert.equal(shouldUseReturningNpsSurvey(db, res2, { phone: res2.guestPhone, name: res2.guestName }), true);
  const eff2 = getEffectivePostCheckoutSurveyTemplate(db, baseTpl, res2, { phone: res2.guestPhone, name: res2.guestName });
  assert.equal(eff2.id, "tpl_nps_satisfaction_check_returning");
  assert.equal(eff2.triggerEvent, "post_checkout_review");
  assert.match(eff2.message, /Como foi a sua experiência nesta última hospedagem\?/i);
  assert.match(eff2.message, /qualidade e melhoria contínua/i);

  // registerNpsSurveySent na 2ª reserva cria NOVO registro pendente sem sobrescrever a 1ª reserva
  const nps2 = registerNpsSurveySent(db, {
    phone: res2.guestPhone,
    guestName: res2.guestName,
    reservationId: res2.id,
    reservationCode: res2.code,
    flatNumber: res2.flatNumber,
    sentAt: "2026-12-04T12:00:00Z",
    isReturningSurvey: true
  });
  assert.equal(db.npsResponses.length, 2);
  assert.notEqual(nps2.id, nps1.id);
  assert.equal(nps1.score, 4, "Histórico da 1ª reserva deve ser preservado intacto");
  assert.equal(nps2.pendingResponse, true);
  assert.equal(nps2.isReturningSurvey, true);
});

test("Hóspede que JÁ avaliou no Google (match por nome ou confirmação no WhatsApp) responde 5 e recebe agradecimento SEM link Google", async () => {
  const db = makeBaseDb();
  const sent = [];
  const mockSend = async (_cfg, payload) => {
    sent.push(payload);
    return { success: true, method: "mock_zapi", messageId: `M-${sent.length}` };
  };

  // Caso A: Patricia Bonfim já está na lista de avaliadores do Google
  const resPat = {
    id: 2001,
    code: "RES-301-2001",
    guestName: "Patricia Bonfim da Silva",
    guestPhone: "5522999220001",
    flatNumber: "301",
    checkinDate: "2026-12-01",
    checkoutDate: "2026-12-03",
    status: "checked_out",
    channel: "site"
  };
  db.reservations.push(resPat);
  registerNpsSurveySent(db, {
    phone: resPat.guestPhone,
    guestName: resPat.guestName,
    reservationId: resPat.id,
    reservationCode: resPat.code,
    flatNumber: resPat.flatNumber,
    sentAt: "2026-12-04T12:00:00Z",
    isReturningSurvey: true
  });

  const checkPat = hasGuestAlreadyReviewedOnGoogle(db, {
    phone: resPat.guestPhone,
    guestName: resPat.guestName,
    reservation: resPat
  });
  assert.equal(checkPat.alreadyReviewed, true);
  assert.equal(checkPat.reason, "google_reviews_author_match");
  assert.equal(checkPat.matchedAuthor, "Patricia Bonfim");

  const replyPat = await processInboundNpsAndSentiment({
    db,
    phone: resPat.guestPhone,
    senderName: resPat.guestName,
    text: "5",
    reservation: resPat,
    saveDatabase: () => {},
    sendZapiFn: mockSend
  });
  assert.equal(replyPat.npsHandled, true);
  assert.equal(replyPat.npsItem.score, 5);
  assert.equal(replyPat.npsItem.googleLinkSent, false, "NÃO deve enviar link Google para quem já avaliou");
  assert.equal(replyPat.npsItem.autoAction, "thanked_already_reviewed_google");
  assert.equal(sent.length, 1);
  assert.equal(sent[0].triggerEvent, "nps_approved_already_reviewed");
  assert.doesNotMatch(sent[0].message, /writereview|google\.com/i);

  // Caso B: Hóspede recebe link Google na 1ª estadia, responde "Já avaliei lá!" -> na 2ª estadia não recebe mais link Google
  const resB1 = {
    id: 2002,
    code: "RES-401-2002",
    guestName: "Lucas Novo Hospede",
    guestPhone: "5522999220002",
    flatNumber: "401",
    checkinDate: "2026-11-01",
    checkoutDate: "2026-11-03",
    status: "checked_out",
    channel: "site"
  };
  db.reservations.push(resB1);
  registerNpsSurveySent(db, {
    phone: resB1.guestPhone,
    guestName: resB1.guestName,
    reservationId: resB1.id,
    reservationCode: resB1.code,
    flatNumber: resB1.flatNumber,
    sentAt: "2026-11-04T12:00:00Z"
  });

  // 1ª vez dando nota 5 -> RECEBE link Google
  const rB1 = await processInboundNpsAndSentiment({
    db,
    phone: resB1.guestPhone,
    senderName: resB1.guestName,
    text: "5",
    reservation: resB1,
    saveDatabase: () => {},
    sendZapiFn: mockSend
  });
  assert.equal(rB1.npsItem.googleLinkSent, true);
  assert.match(sent.at(-1).message, /writereview\?placeid=/);

  // Hóspede confirma no WhatsApp que já avaliou
  const confirmRes = await processInboundNpsAndSentiment({
    db,
    phone: resB1.guestPhone,
    senderName: resB1.guestName,
    text: "Pronto, já avaliei lá no Google!",
    reservation: resB1,
    saveDatabase: () => {},
    sendZapiFn: mockSend
  });
  assert.equal(confirmRes.googleReviewConfirmed, true);
  assert.equal(rB1.npsItem.googleReviewed, true);

  // 2ª estadia do Lucas: recebe pesquisa recorrente e responde 5 -> NÃO recebe mais link Google
  const resB2 = {
    id: 2003,
    code: "RES-402-2003",
    guestName: "Lucas Novo Hospede",
    guestPhone: "5522999220002",
    flatNumber: "402",
    checkinDate: "2026-12-01",
    checkoutDate: "2026-12-03",
    status: "checked_out",
    channel: "site"
  };
  db.reservations.push(resB2);
  registerNpsSurveySent(db, {
    phone: resB2.guestPhone,
    guestName: resB2.guestName,
    reservationId: resB2.id,
    reservationCode: resB2.code,
    flatNumber: resB2.flatNumber,
    sentAt: "2026-12-04T12:00:00Z",
    isReturningSurvey: true
  });

  const rB2 = await processInboundNpsAndSentiment({
    db,
    phone: resB2.guestPhone,
    senderName: resB2.guestName,
    text: "5",
    reservation: resB2,
    saveDatabase: () => {},
    sendZapiFn: mockSend
  });
  assert.equal(rB2.npsItem.googleLinkSent, false);
  assert.equal(rB2.npsItem.autoAction, "thanked_already_reviewed_google");
  assert.equal(sent.at(-1).triggerEvent, "nps_approved_already_reviewed");
  assert.doesNotMatch(sent.at(-1).message, /writereview|google\.com/i);
});

test("Anti-falso-positivo: nome simples 'Aline' no Google NÃO bloqueia nova hóspede 'Aline Ferreira' que nunca recebeu convite Google", () => {
  const db = makeBaseDb();
  const check = hasGuestAlreadyReviewedOnGoogle(db, {
    phone: "5522999330009",
    guestName: "Aline Ferreira"
  });
  assert.equal(check.alreadyReviewed, false);

  // Marcação manual via markGuestGoogleReviewed passa a bloquear imediatamente
  markGuestGoogleReviewed(db, {
    phone: "5522999330009",
    guestName: "Aline Ferreira",
    reviewed: true,
    reason: "manual_admin_toggle"
  });
  db.guests.push({ id: "g1", name: "Aline Ferreira", phone: "5522999330009" });
  markGuestGoogleReviewed(db, {
    phone: "5522999330009",
    guestName: "Aline Ferreira",
    reviewed: true,
    reason: "manual_admin_toggle"
  });
  const checkAfter = hasGuestAlreadyReviewedOnGoogle(db, {
    phone: "5522999330009",
    guestName: "Aline Ferreira"
  });
  assert.equal(checkAfter.alreadyReviewed, true);
});

test("Boot migration injeta os 2 novos templates NPS em bases legadas sem duplicar", () => {
  const legacyDb = {
    zapiConfig: {},
    whatsappTemplates: DEFAULT_WHATSAPP_TEMPLATES.filter(
      t => t.id !== "tpl_nps_satisfaction_check_returning" && t.id !== "tpl_nps_score_5_already_reviewed"
    ).map(t => structuredClone(t))
  };
  ensureCorpFlatsBootMigrations(legacyDb);
  assert.ok(legacyDb.whatsappTemplates.some(t => t.id === "tpl_nps_satisfaction_check_returning"));
  assert.ok(legacyDb.whatsappTemplates.some(t => t.id === "tpl_nps_score_5_already_reviewed"));
});
