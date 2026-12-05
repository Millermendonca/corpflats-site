import test from "node:test";
import assert from "node:assert/strict";
import {
  buildGbpOAuthUrl,
  exchangeGbpOAuthCode,
  syncGoogleReviewsUnified,
  applyLiveGoogleReviewsOverlay,
  getGoogleReviewsSyncStatus,
  clearLiveGooglePlacesCacheForTests
} from "../artifacts/api-server/google-places-reviews-service.mjs";

function jsonRes(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async json() {
      return body;
    },
    async text() {
      return JSON.stringify(body);
    }
  };
}

test("GBP API: herda Client ID/Secret do Google Contatos, autentica OAuth2, pagina 100% das avaliações e persiste 5★ escritos", async () => {
  clearLiveGooglePlacesCacheForTests();
  const db = {
    settings: {
      googleContacts: {
        clientId: "231444843725-test.apps.googleusercontent.com",
        clientSecret: "GOCSPX-test-secret"
      }
    },
    siteConfig: {
      gbpPlaceId: "ChIJV6u4FRTVvQARAKQO7n-p-BA",
      gbpRatingValue: 4.9,
      gbpReviewCount: 48,
      testimonials: [
        { id: 1, name: "Patricia Bonfim", city: "Avaliação 5★ no Google", rating: 5, comment: "Estadia excelente no Soho!" }
      ]
    },
    notifications: []
  };

  const oauthMeta = buildGbpOAuthUrl(db, { protocol: "https", host: "corpflats.com.br" });
  assert.equal(oauthMeta.redirectUri, "https://corpflats.com.br/api/admin/google-reviews/gbp/oauth-callback");
  assert.equal(oauthMeta.hasClientSecret, true);
  assert.match(oauthMeta.authUrl, /business\.manage/);
  assert.match(oauthMeta.authUrl, /access_type=offline/);

  const calls = [];
  const mockFetch = async (url) => {
    const u = String(url);
    calls.push(u);
    if (u.includes("oauth2.googleapis.com/token")) {
      return jsonRes({ access_token: "ya29.gbp-live", refresh_token: "1//gbp-refresh", expires_in: 3600 });
    }
    if (u.includes("oauth2/v3/userinfo")) {
      return jsonRes({ email: "millerpessanha@gmail.com", name: "Miller Pessanha" });
    }
    if (u.includes("mybusinessaccountmanagement.googleapis.com/v1/accounts")) {
      return jsonRes({ accounts: [{ name: "accounts/100200300" }] });
    }
    if (u.includes("mybusinessbusinessinformation.googleapis.com/v1/accounts/100200300/locations")) {
      return jsonRes({
        locations: [
          {
            name: "locations/999888777",
            title: "CorpFlats",
            metadata: { placeId: "ChIJV6u4FRTVvQARAKQO7n-p-BA" }
          }
        ]
      });
    }
    if (u.includes("mybusiness.googleapis.com/v4/accounts/100200300/locations/999888777/reviews")) {
      if (u.includes("pageToken=page2")) {
        return jsonRes({
          averageRating: 4.92,
          totalReviewCount: 51,
          reviews: [
            {
              reviewId: "r3",
              reviewer: { displayName: "Daniela Teste" },
              starRating: "THREE",
              comment: "Ar condicionado demorou para gelar no primeiro dia.",
              updateTime: "2026-12-04T12:00:00Z"
            }
          ]
        });
      }
      return jsonRes({
        averageRating: 4.92,
        totalReviewCount: 51,
        nextPageToken: "page2",
        reviews: [
          {
            reviewId: "r1",
            reviewer: { displayName: "Patricia Bonfim" },
            starRating: "FIVE",
            comment: "Estadia excelente no Soho!",
            updateTime: "2026-11-26T15:51:43Z"
          },
          {
            reviewId: "r2",
            reviewer: { displayName: "Marina Executiva" },
            starRating: "FIVE",
            comment: "(Translated by Google) Amazing stay!\n\n(Original)\nFlat impecável, super limpo e localização perfeita no centro!",
            updateTime: "2026-12-05T10:00:00Z"
          }
        ]
      });
    }
    throw new Error(`URL inesperada no mock: ${u}`);
  };

  let saveCount = 0;
  const exch = await exchangeGbpOAuthCode(db, {
    code: "auth-code-123",
    protocol: "https",
    host: "corpflats.com.br",
    fetchImpl: mockFetch,
    saveDatabase: () => { saveCount += 1; }
  });

  assert.equal(exch.ok, true);
  assert.equal(exch.connectedEmail, "millerpessanha@gmail.com");
  assert.equal(exch.discovery.ok, true);
  assert.equal(exch.discovery.accountName, "accounts/100200300");
  assert.equal(exch.discovery.locationName, "locations/999888777");

  const notifications = [];
  const syncRes = await syncGoogleReviewsUnified({
    db,
    trigger: "scheduled_24h",
    force: true,
    createNotification: (n) => notifications.push(n),
    saveDatabase: () => { saveCount += 1; },
    fetchImpl: mockFetch
  });

  assert.equal(syncRes.ok, true);
  assert.equal(syncRes.source, "google_business_profile_api");
  assert.equal(syncRes.rating, 4.9);
  assert.equal(syncRes.userRatingCount, 51);
  assert.equal(syncRes.reviewsReturned, 3);
  assert.equal(syncRes.addedTestimonialsCount, 1);
  assert.deepEqual(syncRes.addedAuthors, ["Marina Executiva"]);

  // Verifica extração do texto original em português e persistência na vitrine
  const marina = db.siteConfig.testimonials.find((t) => t.name === "Marina Executiva");
  assert.ok(marina);
  assert.equal(marina.comment, "Flat impecável, super limpo e localização perfeita no centro!");
  assert.equal(marina.source, "google_business_profile_synced");

  // Notificações: 1 de incremento de contagem (48->51) + 1 alerta <5★ (Daniela Teste 3★)
  assert.equal(notifications.length, 2);
  assert.equal(notifications[0].category, "review_info");
  assert.equal(notifications[1].category, "review_alert");
  assert.match(notifications[1].title, /3★ no Google \(Daniela Teste\)/);

  const overlay = applyLiveGoogleReviewsOverlay(db.siteConfig);
  assert.equal(overlay.gbpLiveSync.active, true);
  assert.equal(overlay.gbpLiveSync.source, "google_business_profile_api");
  assert.equal(overlay.gbpReviewCount, 51);
  assert.equal(overlay.testimonials.length, 2);

  const status = getGoogleReviewsSyncStatus(db);
  assert.equal(status.activeSource, "google_business_profile_api");
  assert.equal(status.gbp.connected, true);
  assert.equal(status.gbp.active, true);
  assert.equal(status.gbp.quotaPendingApproval, false);
  assert.ok(saveCount >= 2);
});

test("GBP API: quando cota ainda está em 0 QPM (HTTP 429), marca quotaPendingApproval e faz fallback automático para Places API", async () => {
  const prevKey = process.env.GOOGLE_PLACES_API_KEY;
  process.env.GOOGLE_PLACES_API_KEY = "test_places_fallback_key";
  clearLiveGooglePlacesCacheForTests();

  try {
    const db = {
      settings: {
        gbpOAuth: {
          enabled: true,
          clientId: "231444843725-test.apps.googleusercontent.com",
          clientSecret: "GOCSPX-test-secret",
          accessToken: "ya29.valid",
          refreshToken: "1//refresh",
          tokenExpiresAt: Date.now() + 3600_000,
          connectedEmail: "millerpessanha@gmail.com"
        }
      },
      siteConfig: {
        gbpPlaceId: "ChIJV6u4FRTVvQARAKQO7n-p-BA",
        gbpReviewCount: 48
      },
      notifications: []
    };

    const mockFetch = async (url) => {
      const u = String(url);
      if (u.includes("mybusinessaccountmanagement.googleapis.com")) {
        return jsonRes(
          { error: { code: 429, message: "Quota exceeded for quota metric 'Requests' and limit 'Requests per minute' (0)." } },
          429
        );
      }
      if (u.includes("places.googleapis.com/v1/places/")) {
        return jsonRes({
          id: "ChIJV6u4FRTVvQARAKQO7n-p-BA",
          rating: 4.9,
          userRatingCount: 51,
          googleMapsUri: "https://maps.google.com/?cid=1",
          reviews: []
        });
      }
      throw new Error(`URL inesperada: ${u}`);
    };

    const res = await syncGoogleReviewsUnified({
      db,
      trigger: "scheduled_24h",
      force: true,
      fetchImpl: mockFetch
    });

    assert.equal(res.ok, true);
    assert.equal(res.source, "google_places_api_new");
    assert.equal(res.gbpFallbackUsed, true);
    assert.equal(res.gbpQuotaPendingApproval, true);
    assert.equal(res.userRatingCount, 51);
    assert.equal(db.settings.gbpOAuth.quotaPendingApproval, true);

    const status = getGoogleReviewsSyncStatus(db);
    assert.equal(status.activeSource, "google_places_api_new");
    assert.equal(status.gbp.connected, true);
    assert.equal(status.gbp.quotaPendingApproval, true);
  } finally {
    if (prevKey === undefined) delete process.env.GOOGLE_PLACES_API_KEY;
    else process.env.GOOGLE_PLACES_API_KEY = prevKey;
    clearLiveGooglePlacesCacheForTests();
  }
});
