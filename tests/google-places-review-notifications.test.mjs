import test from "node:test";
import assert from "node:assert/strict";
import {
  syncGoogleReviewsFromPlacesApi,
  clearLiveGooglePlacesCacheForTests
} from "../artifacts/api-server/google-places-reviews-service.mjs";

function makeMockPlacesFetch({ rating = 4.9, userRatingCount = 48, reviews = [] } = {}) {
  return async () => ({
    ok: true,
    status: 200,
    async json() {
      return {
        id: "ChIJV6u4FRTVvQARAKQO7n-p-BA",
        rating,
        userRatingCount,
        googleMapsUri: "https://maps.google.com/?cid=123456",
        reviews
      };
    }
  });
}

test("#INS-082: avaliação negativa (<5★) emite notificação estruturada para /avaliacoes-ia e persiste deduplicação após restart", async () => {
  const prevKey = process.env.GOOGLE_PLACES_API_KEY;
  process.env.GOOGLE_PLACES_API_KEY = "test_places_key_ins_082";
  clearLiveGooglePlacesCacheForTests();

  try {
    const db = {
      siteConfig: { gbpReviewCount: 48 },
      notifications: []
    };
    const emitted = [];
    let saveCalls = 0;

    const reviewsPayload = [
      {
        rating: 2,
        authorAttribution: { displayName: "Daniela Lopes" },
        text: { text: "O lençol estava com mau cheiro e uma das toalhas estava suja." },
        publishTime: "2026-12-01T18:10:00Z",
        googleMapsUri: "https://maps.google.com/?cid=rev1"
      },
      {
        rating: 5,
        authorAttribution: { displayName: "Cliente Satisfeito" },
        text: { text: "Excelente estadia, tudo impecável!" },
        publishTime: "2026-12-02T10:00:00Z"
      }
    ];

    // 1º boot: deve emitir exatamente 1 notificação estruturada
    const res1 = await syncGoogleReviewsFromPlacesApi({
      db,
      trigger: "boot",
      force: true,
      createNotification: (payload) => emitted.push(payload),
      saveDatabase: () => { saveCalls += 1; },
      fetchImpl: makeMockPlacesFetch({ userRatingCount: 48, reviews: reviewsPayload })
    });

    assert.equal(res1.ok, true);
    assert.equal(emitted.length, 1);
    assert.equal(typeof emitted[0], "object");
    assert.equal(emitted[0].category, "review_alert");
    assert.equal(emitted[0].targetUrl, "/avaliacoes-ia");
    assert.equal(emitted[0].severity, "critical");
    assert.match(emitted[0].title, /Nova Avaliação 2★ no Google/i);
    assert.doesNotMatch(emitted[0].title, /FNRH|SERPRO/i);
    assert.equal(saveCalls, 1);

    // Verifica que apenas hash opaco (sem nome/texto) foi salvo em db.siteConfig.gbpSeenReviewAlertKeys
    assert.ok(Array.isArray(db.siteConfig.gbpSeenReviewAlertKeys));
    assert.equal(db.siteConfig.gbpSeenReviewAlertKeys.length, 1);
    const savedHash = db.siteConfig.gbpSeenReviewAlertKeys[0];
    assert.match(savedHash, /^[a-f0-9]{24}$/);
    assert.equal(savedHash.includes("daniela"), false);

    // Simula restart do servidor (zera cache e Set volátil em memória, mantendo o db persistido)
    clearLiveGooglePlacesCacheForTests();

    const res2 = await syncGoogleReviewsFromPlacesApi({
      db,
      trigger: "boot",
      force: true,
      createNotification: (payload) => emitted.push(payload),
      saveDatabase: () => { saveCalls += 1; },
      fetchImpl: makeMockPlacesFetch({ userRatingCount: 48, reviews: reviewsPayload })
    });

    assert.equal(res2.ok, true);
    assert.equal(emitted.length, 1, "Não deve re-emitir alerta já persistido após restart/boot");
    assert.equal(saveCalls, 1, "Não deve chamar saveDatabase quando nenhuma nova chave foi adicionada");

    // Chega nova avaliação 3★ + incremento de contagem (48 -> 49)
    clearLiveGooglePlacesCacheForTests();
    const res3 = await syncGoogleReviewsFromPlacesApi({
      db,
      trigger: "scheduled_24h",
      force: true,
      createNotification: (payload) => emitted.push(payload),
      saveDatabase: () => { saveCalls += 1; },
      fetchImpl: makeMockPlacesFetch({
        userRatingCount: 49,
        reviews: [
          ...reviewsPayload,
          {
            rating: 3,
            authorAttribution: { displayName: "Carlos Teste" },
            text: { text: "Bom flat, porém o ar-condicionado demorou a gelar." },
            publishTime: "2026-12-03T09:00:00Z"
          }
        ]
      })
    });

    assert.equal(res3.ok, true);
    assert.equal(emitted.length, 3);
    const infoNotif = emitted[1];
    const warnNotif = emitted[2];
    assert.equal(infoNotif.category, "review_info");
    assert.equal(infoNotif.targetUrl, "/avaliacoes-ia");
    assert.equal(warnNotif.category, "review_alert");
    assert.equal(warnNotif.severity, "warning");
    assert.equal(warnNotif.targetUrl, "/avaliacoes-ia");
    assert.match(warnNotif.title, /3★ no Google \(Carlos Teste\)/i);

    // Restart seguinte com contagem 49 ainda não deve repetir review_info nem review_alert
    clearLiveGooglePlacesCacheForTests();
    await syncGoogleReviewsFromPlacesApi({
      db,
      trigger: "boot",
      force: true,
      createNotification: (payload) => emitted.push(payload),
      saveDatabase: () => { saveCalls += 1; },
      fetchImpl: makeMockPlacesFetch({
        userRatingCount: 49,
        reviews: [
          ...reviewsPayload,
          {
            rating: 3,
            authorAttribution: { displayName: "Carlos Teste" },
            text: { text: "Bom flat, porém o ar-condicionado demorou a gelar." },
            publishTime: "2026-12-03T09:00:00Z"
          }
        ]
      })
    });
    assert.equal(emitted.length, 3, "Não deve repetir review_info nem review_alert após restart");
  } finally {
    if (prevKey === undefined) delete process.env.GOOGLE_PLACES_API_KEY;
    else process.env.GOOGLE_PLACES_API_KEY = prevKey;
    clearLiveGooglePlacesCacheForTests();
  }
});

test("#INS-082: migração retroativa evita re-disparo de alerta legado já existente em db.notifications no 1º boot", async () => {
  const prevKey = process.env.GOOGLE_PLACES_API_KEY;
  process.env.GOOGLE_PLACES_API_KEY = "test_places_key_ins_082_legacy";
  clearLiveGooglePlacesCacheForTests();

  try {
    const db = {
      siteConfig: { gbpReviewCount: 48 },
      notifications: [
        {
          id: 1796260855300,
          category: "contingency",
          title: "⚠️ Contingência FNRH SERPRO",
          message: "Nova avaliação 2★ no Google (Daniela Lopes): O lençol estava com mau cheiro e uma das toalhas estava suja."
        }
      ]
    };
    const emitted = [];
    let saveCalls = 0;

    await syncGoogleReviewsFromPlacesApi({
      db,
      trigger: "boot",
      force: true,
      createNotification: (payload) => emitted.push(payload),
      saveDatabase: () => { saveCalls += 1; },
      fetchImpl: makeMockPlacesFetch({
        userRatingCount: 48,
        reviews: [
          {
            rating: 2,
            authorAttribution: { displayName: "Daniela Lopes" },
            text: { text: "O lençol estava com mau cheiro e uma das toalhas estava suja." },
            publishTime: "2026-12-01T18:10:00Z"
          }
        ]
      })
    });

    assert.equal(emitted.length, 0, "Não deve re-disparar notificação para avaliação já presente no histórico legado");
    assert.equal(db.siteConfig.gbpSeenReviewAlertKeys.length, 1, "Deve consolidar o hash persistido para próximos boots");
    assert.equal(saveCalls, 1);
  } finally {
    if (prevKey === undefined) delete process.env.GOOGLE_PLACES_API_KEY;
    else process.env.GOOGLE_PLACES_API_KEY = prevKey;
    clearLiveGooglePlacesCacheForTests();
  }
});
