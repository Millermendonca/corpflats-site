/**
 * artifacts/api-server/google-places-reviews-service.mjs
 *
 * Sincronização automática 24/7 (em nuvem no servidor) da nota média, total de avaliações
 * e avaliações recentes da CorpFlats via Google Maps Platform — Places API (New).
 *
 * Documentação oficial (Places API New — Place Details):
 * https://developers.google.com/maps/documentation/places/web-service/place-details?utm_campaign=gmp_git_agentskills_v1
 *
 * Conformidade com os Termos de Serviço do Google Maps Platform:
 * - Usa exclusivamente a Places API (New) server-side (sem chamadas CORS do navegador).
 * - Solicita apenas o FieldMask mínimo necessário (id,rating,userRatingCount,googleMapsUri,reviews).
 * - Inclui cabeçalho de atribuição X-Goog-Maps-Solution-ID: gmp_git_agentskills_v1.
 * - Mantém os dados recebidos da Places API apenas em cache volátil em memória com TTL curto
 *   (máximo 24h, com renovação automática), sem persistência definitiva/scraping no banco.
 * - Nunca utiliza conteúdo do Google Maps Platform para treinar ou ajustar modelos de IA.
 */

import crypto from "node:crypto";

export const DEFAULT_CORPFLATS_PLACE_ID = "ChIJV6u4FRTVvQARAKQO7n-p-BA";
export const GOOGLE_PLACES_FIELD_MASK = "id,rating,userRatingCount,googleMapsUri,reviews,reviewSummary,location";
export const GOOGLE_MAPS_SOLUTION_ID = "gmp_git_agentskills_v1";

const DEFAULT_REFRESH_HOURS = 24;
const MIN_REFRESH_HOURS = 6;
const MAX_REFRESH_HOURS = 24;
const MIN_MANUAL_SYNC_COOLDOWN_MS = 60 * 1000;
const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000; // Verifica a cada 6h se o cache de 24h venceu
const REQUEST_TIMEOUT_MS = 12000;
const MAX_PERSISTED_ALERT_KEYS = 100;

let liveCache = null;
let inFlightSyncPromise = null;
let schedulerIntervalHandle = null;
let schedulerBootTimeoutHandle = null;

const seenAlertKeys = new Set();

function buildReviewAlertHash(rawAlertKey) {
  return crypto.createHash("sha256").update(String(rawAlertKey || ""), "utf8").digest("hex").slice(0, 24);
}

function getPersistedAlertKeySet(db) {
  const arr = db?.siteConfig?.gbpSeenReviewAlertKeys;
  if (!Array.isArray(arr)) return new Set();
  return new Set(arr.filter((item) => typeof item === "string" && item.trim().length > 0));
}

function persistReviewAlertHash(db, alertHash) {
  if (!db || typeof db !== "object" || !alertHash) return false;
  if (!db.siteConfig || typeof db.siteConfig !== "object") {
    db.siteConfig = {};
  }
  const current = Array.isArray(db.siteConfig.gbpSeenReviewAlertKeys)
    ? db.siteConfig.gbpSeenReviewAlertKeys.filter((item) => typeof item === "string" && item.trim().length > 0)
    : [];
  if (current.includes(alertHash)) return false;
  current.push(alertHash);
  db.siteConfig.gbpSeenReviewAlertKeys = current.slice(-MAX_PERSISTED_ALERT_KEYS);
  return true;
}

function hasExistingNotificationForReview(db, review) {
  if (!db || !Array.isArray(db.notifications) || !review) return false;
  const ratingStr = String(review.rating || "");
  const normAuthor = normalizeAuthorKey(review.name);
  if (!normAuthor || !ratingStr) return false;
  const normCommentPrefix = normalizeAuthorKey(String(review.comment || "").slice(0, 40));

  return db.notifications.some((n) => {
    if (!n || typeof n !== "object") return false;
    const meta = n.metadata && typeof n.metadata === "object" ? n.metadata : null;
    if (meta?.source === "google_places_api_new") {
      if (review.publishTime && meta.publishTime && String(meta.publishTime) === String(review.publishTime)) {
        return true;
      }
      if (normalizeAuthorKey(meta.authorName) === normAuthor && String(meta.rating || "") === ratingStr) {
        return true;
      }
    }
    // Compatibilidade retroativa com notificações antigas emitidas antes da migração estruturada
    const combined = normalizeAuthorKey(`${n.title || ""} ${n.message || ""}`);
    if (!combined.includes("google") || !combined.includes(normAuthor)) return false;
    if (!combined.includes(`${ratingStr}★`) && !combined.includes(`avaliacao ${ratingStr}`)) return false;
    if (normCommentPrefix.length >= 12) {
      return combined.includes(normCommentPrefix.slice(0, 24));
    }
    return true;
  });
}

const syncTelemetry = {
  lastAttemptAt: null,
  lastSuccessAt: null,
  lastError: null,
  lastTrigger: null,
  lastHttpStatus: null,
  totalSyncSuccessCount: 0,
  recentSubFiveAlerts: []
};

function normalizeAuthorKey(name) {
  return String(name || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

export function resolveGooglePlacesRefreshHours() {
  const raw = Number(process.env.GOOGLE_PLACES_REFRESH_HOURS);
  if (!Number.isFinite(raw) || raw <= 0) return DEFAULT_REFRESH_HOURS;
  return Math.min(MAX_REFRESH_HOURS, Math.max(MIN_REFRESH_HOURS, Math.round(raw)));
}

export function resolveGooglePlacesApiKey() {
  const key = String(
    process.env.GOOGLE_PLACES_API_KEY || process.env.GOOGLE_MAPS_API_KEY || ""
  ).trim();
  return key || null;
}

export function resolveGooglePlacesApiKeyEnvName() {
  if (String(process.env.GOOGLE_PLACES_API_KEY || "").trim()) return "GOOGLE_PLACES_API_KEY";
  if (String(process.env.GOOGLE_MAPS_API_KEY || "").trim()) return "GOOGLE_MAPS_API_KEY";
  return "GOOGLE_PLACES_API_KEY";
}

export function resolveGooglePlaceId(db = null) {
  const envPlaceId = String(process.env.GOOGLE_PLACES_PLACE_ID || "").trim();
  if (envPlaceId) return envPlaceId;
  const cfgPlaceId = String(db?.siteConfig?.gbpPlaceId || "").trim();
  if (cfgPlaceId) return cfgPlaceId;
  return DEFAULT_CORPFLATS_PLACE_ID;
}

export function isLiveGooglePlacesCacheFresh(nowMs = Date.now()) {
  if (!liveCache) return false;
  return Number(liveCache.expiresAtMs || 0) > nowMs;
}

export function clearLiveGooglePlacesCacheForTests() {
  liveCache = null;
  inFlightSyncPromise = null;
  seenAlertKeys.clear();
  syncTelemetry.lastAttemptAt = null;
  syncTelemetry.lastSuccessAt = null;
  syncTelemetry.lastError = null;
  syncTelemetry.lastTrigger = null;
  syncTelemetry.lastHttpStatus = null;
  syncTelemetry.totalSyncSuccessCount = 0;
  syncTelemetry.recentSubFiveAlerts = [];
}

function parsePlacesReviews(rawReviews) {
  if (!Array.isArray(rawReviews)) return [];
  const parsed = [];
  for (const item of rawReviews) {
    if (!item || typeof item !== "object") continue;
    const rating = Number(item.rating);
    const authorName = String(item.authorAttribution?.displayName || "").trim();
    const text = String(item.text?.text || item.originalText?.text || "")
      .replace(/\s+/g, " ")
      .trim();
    const authorUri = String(item.authorAttribution?.uri || "").trim();
    const publishTime = String(item.publishTime || "").trim();
    const relativeTime = String(item.relativePublishTimeDescription || "").trim();
    const reviewUri = String(item.googleMapsUri || "").trim();

    if (!authorName || !Number.isFinite(rating) || rating < 1 || rating > 5) continue;
    parsed.push({
      name: authorName,
      rating: Math.round(rating),
      comment: text,
      authorUri,
      publishTime,
      relativeTime,
      reviewUri
    });
  }
  return parsed;
}

/**
 * Executa a consulta oficial à Google Places API (New) para atualizar o cache volátil em memória.
 */
export async function syncGoogleReviewsFromPlacesApi({
  db = null,
  trigger = "scheduled",
  force = false,
  createNotification = null,
  logAuditEvent = null,
  saveDatabase = null,
  fetchImpl = globalThis.fetch
} = {}) {
  const apiKey = resolveGooglePlacesApiKey();
  const placeId = resolveGooglePlaceId(db);
  const refreshHours = resolveGooglePlacesRefreshHours();
  const ttlMs = refreshHours * 60 * 60 * 1000;
  const nowMs = Date.now();

  if (!apiKey) {
    return {
      ok: false,
      skipped: true,
      reason: "not_configured",
      error: "Variável de ambiente GOOGLE_PLACES_API_KEY não configurada no servidor.",
      status: getGoogleReviewsSyncStatus(db)
    };
  }

  if (inFlightSyncPromise) {
    return inFlightSyncPromise;
  }

  // Cooldown contra cliques repetidos no botão manual
  if (force && syncTelemetry.lastAttemptAt) {
    const elapsedSinceAttempt = nowMs - new Date(syncTelemetry.lastAttemptAt).getTime();
    if (elapsedSinceAttempt >= 0 && elapsedSinceAttempt < MIN_MANUAL_SYNC_COOLDOWN_MS && isLiveGooglePlacesCacheFresh(nowMs)) {
      const waitSec = Math.ceil((MIN_MANUAL_SYNC_COOLDOWN_MS - elapsedSinceAttempt) / 1000);
      return {
        ok: true,
        cached: true,
        reason: "cooldown_active",
        message: `Avaliações já sincronizadas há poucos segundos. Aguarde ${waitSec}s para nova consulta à API.`,
        status: getGoogleReviewsSyncStatus(db)
      };
    }
  }

  // Em chamadas agendadas, respeita o TTL para economizar cota (~30 chamadas/mês)
  if (!force && isLiveGooglePlacesCacheFresh(nowMs)) {
    return {
      ok: true,
      cached: true,
      reason: "cache_still_fresh",
      status: getGoogleReviewsSyncStatus(db)
    };
  }

  if (typeof fetchImpl !== "function") {
    return {
      ok: false,
      error: "Cliente HTTP fetch indisponível no runtime Node.",
      status: getGoogleReviewsSyncStatus(db)
    };
  }

  const runTask = (async () => {
    const attemptIso = new Date().toISOString();
    syncTelemetry.lastAttemptAt = attemptIso;
    syncTelemetry.lastTrigger = trigger;

    const url = new URL(`https://places.googleapis.com/v1/places/${encodeURIComponent(placeId)}`);
    url.searchParams.set("languageCode", "pt-BR");
    url.searchParams.set("regionCode", "BR");

    try {
      const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
      const timer = controller ? setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS) : null;

      let response;
      try {
        response = await fetchImpl(url.toString(), {
          method: "GET",
          headers: {
            "Content-Type": "application/json",
            "X-Goog-Api-Key": apiKey,
            "X-Goog-Maps-Solution-ID": GOOGLE_MAPS_SOLUTION_ID,
            "X-Goog-FieldMask": GOOGLE_PLACES_FIELD_MASK
          },
          ...(controller ? { signal: controller.signal } : {})
        });
      } finally {
        if (timer) clearTimeout(timer);
      }

      syncTelemetry.lastHttpStatus = response.status;

      if (!response.ok) {
        const rawErr = await response.text().catch(() => "");
        let friendlyErr = `Google Places API retornou HTTP ${response.status}`;
        try {
          const parsedErr = JSON.parse(rawErr);
          const apiMsg = parsedErr?.error?.message;
          if (apiMsg) friendlyErr = `HTTP ${response.status}: ${apiMsg}`;
        } catch (_) {
          if (rawErr) friendlyErr = `HTTP ${response.status}: ${rawErr.slice(0, 180)}`;
        }
        syncTelemetry.lastError = friendlyErr;
        if (typeof logAuditEvent === "function") {
          try {
            logAuditEvent({
              level: "warning",
              category: "seo_reviews",
              action: "GOOGLE_PLACES_SYNC_FAILED",
              details: { trigger, placeId, httpStatus: response.status, error: friendlyErr }
            });
          } catch (_) {}
        }
        return {
          ok: false,
          error: friendlyErr,
          status: getGoogleReviewsSyncStatus(db)
        };
      }

      const payload = await response.json();
      const ratingNum = Number(payload?.rating);
      const totalCount = Math.round(Number(payload?.userRatingCount));

      if (!Number.isFinite(ratingNum) || ratingNum < 1 || ratingNum > 5 || !Number.isFinite(totalCount) || totalCount < 1) {
        const invalidMsg = "Resposta da Places API sem rating ou userRatingCount válidos.";
        syncTelemetry.lastError = invalidMsg;
        return {
          ok: false,
          error: invalidMsg,
          status: getGoogleReviewsSyncStatus(db)
        };
      }

      const ratingFixed = Math.round(ratingNum * 10) / 10;
      const parsedReviews = parsePlacesReviews(payload?.reviews);
      const rawSummary = payload?.reviewSummary && typeof payload.reviewSummary === "object" ? payload.reviewSummary : null;
      const reviewSummary = rawSummary?.text?.text
        ? {
            text: String(rawSummary.text.text).trim(),
            languageCode: String(rawSummary.text.languageCode || "pt-BR"),
            disclosureText: String(rawSummary.disclosureText?.text || "Resumido com o Gemini").trim(),
            reviewsUri: String(rawSummary.reviewsUri || payload?.googleMapsUri || "").trim() || null,
            flagContentUri: String(rawSummary.flagContentUri || "").trim() || null
          }
        : null;
      const liveLocation =
        Number.isFinite(Number(payload?.location?.latitude)) &&
        Number.isFinite(Number(payload?.location?.longitude))
          ? {
              latitude: Number(payload.location.latitude),
              longitude: Number(payload.location.longitude)
            }
          : null;
      const prevCount = liveCache?.userRatingCount ?? Number(db?.siteConfig?.gbpReviewCount || 0);
      const fetchedAtMs = Date.now();
      const fetchedAtIso = new Date(fetchedAtMs).toISOString();
      const expiresAtMs = fetchedAtMs + ttlMs;
      const expiresAtIso = new Date(expiresAtMs).toISOString();

      liveCache = {
        placeId: String(payload?.id || placeId),
        rating: ratingFixed,
        userRatingCount: totalCount,
        googleMapsUri: String(payload?.googleMapsUri || "").trim() || null,
        location: liveLocation,
        reviewSummary,
        reviews: parsedReviews,
        fetchedAt: fetchedAtIso,
        fetchedAtMs,
        expiresAt: expiresAtIso,
        expiresAtMs,
        refreshHours
      };

      syncTelemetry.lastSuccessAt = fetchedAtIso;
      syncTelemetry.lastError = null;
      syncTelemetry.totalSyncSuccessCount += 1;

      // Detecta avaliações abaixo de 5 estrelas no snapshot ao vivo para alerta interno ao gestor
      const subFiveNow = parsedReviews.filter((r) => r.rating < 5 && !/^testando$/i.test(r.name));
      syncTelemetry.recentSubFiveAlerts = subFiveNow.map((r) => ({
        name: r.name,
        rating: r.rating,
        relativeTime: r.relativeTime || null,
        comment: r.comment || ""
      }));

      if (typeof createNotification === "function") {
        let persistedKeysMutated = false;
        const lastAlertedCount = Number(db?.siteConfig?.gbpLastAlertedReviewCount || 0);
        const effectivePrevCount = Math.max(prevCount, lastAlertedCount);

        if (effectivePrevCount > 0 && totalCount > effectivePrevCount) {
          const delta = totalCount - effectivePrevCount;
          if (db && typeof db === "object") {
            if (!db.siteConfig || typeof db.siteConfig !== "object") db.siteConfig = {};
            db.siteConfig.gbpLastAlertedReviewCount = totalCount;
            persistedKeysMutated = true;
          }
          try {
            createNotification({
              category: "review_info",
              title: `⭐ Google Avaliações Atualizado (${ratingFixed.toFixed(1).replace(".", ",")} ★)`,
              message: `Total atualizado automaticamente para ${totalCount} avaliações (+${delta} nova${delta > 1 ? "s" : ""}).`,
              severity: "info",
              metadata: {
                source: "google_places_api_new",
                rating: ratingFixed,
                userRatingCount: totalCount,
                delta
              },
              targetUrl: "/avaliacoes-ia"
            });
          } catch (_) {}
        }

        const persistedAlertKeys = getPersistedAlertKeySet(db);

        for (const r of subFiveNow) {
          const alertKey = `${normalizeAuthorKey(r.name)}|${r.rating}|${r.publishTime || r.comment.slice(0, 40)}`;
          const alertHash = buildReviewAlertHash(alertKey);
          const alreadySeen =
            seenAlertKeys.has(alertKey) ||
            seenAlertKeys.has(alertHash) ||
            persistedAlertKeys.has(alertHash);

          if (!alreadySeen) {
            seenAlertKeys.add(alertKey);
            seenAlertKeys.add(alertHash);
            persistedAlertKeys.add(alertHash);
            if (persistReviewAlertHash(db, alertHash)) {
              persistedKeysMutated = true;
            }

            // Se já existe notificação anterior dessa mesma avaliação no painel (ex.: alerta legado pré-migração),
            // apenas consolida o hash persistido sem re-emitir duplicata no boot
            if (!hasExistingNotificationForReview(db, r)) {
              try {
                createNotification({
                  category: "review_alert",
                  title: `⭐ Nova Avaliação ${r.rating}★ no Google (${r.name})`,
                  message: r.comment
                    ? r.comment.slice(0, 200)
                    : "Avaliação sem comentário escrito.",
                  severity: r.rating <= 2 ? "critical" : "warning",
                  metadata: {
                    source: "google_places_api_new",
                    rating: r.rating,
                    authorName: r.name,
                    publishTime: r.publishTime || null,
                    reviewUri: r.reviewUri || liveCache.googleMapsUri || null,
                    alertHash
                  },
                  targetUrl: "/avaliacoes-ia"
                });
              } catch (_) {}
            }
          }
        }

        if (persistedKeysMutated && typeof saveDatabase === "function") {
          try {
            saveDatabase("google_places_review_alert_keys");
          } catch (_) {}
        }
      }

      if (typeof logAuditEvent === "function") {
        try {
          logAuditEvent({
            level: "info",
            category: "seo_reviews",
            action: "GOOGLE_PLACES_SYNC_OK",
            details: {
              trigger,
              placeId: liveCache.placeId,
              rating: ratingFixed,
              userRatingCount: totalCount,
              reviewsReturned: parsedReviews.length
            }
          });
        } catch (_) {}
      }

      return {
        ok: true,
        cached: false,
        rating: ratingFixed,
        userRatingCount: totalCount,
        reviewsReturned: parsedReviews.length,
        fetchedAt: fetchedAtIso,
        expiresAt: expiresAtIso,
        status: getGoogleReviewsSyncStatus(db)
      };
    } catch (err) {
      const msg = err?.name === "AbortError"
        ? `Timeout (${REQUEST_TIMEOUT_MS / 1000}s) ao consultar a Google Places API (New).`
        : (err?.message || String(err));
      syncTelemetry.lastError = msg;
      return {
        ok: false,
        error: msg,
        status: getGoogleReviewsSyncStatus(db)
      };
    } finally {
      inFlightSyncPromise = null;
    }
  })();

  inFlightSyncPromise = runTask;
  return runTask;
}

/**
 * Sobrepõe de forma limpa e compatível com os Termos de Serviço os dados ao vivo
 * do cache volátil (TTL <= 24h) da Places API sobre a configuração base do site.
 */
export function applyLiveGoogleReviewsOverlay(baseSiteConfig, defaultSiteConfig = null) {
  const current = baseSiteConfig && typeof baseSiteConfig === "object" ? baseSiteConfig : {};
  const fallback = defaultSiteConfig && typeof defaultSiteConfig === "object" ? defaultSiteConfig : {};

  const fallbackTestimonials = Array.isArray(current.testimonials)
    ? current.testimonials
    : (Array.isArray(fallback.testimonials) ? fallback.testimonials : []);

  const fallbackRating = Number.isFinite(Number(current.gbpRatingValue)) && Number(current.gbpRatingValue) >= 1 && Number(current.gbpRatingValue) <= 5
    ? Number(current.gbpRatingValue)
    : (Number(fallback.gbpRatingValue) || 4.9);

  const fallbackCount = Math.max(
    Number(fallback.gbpReviewCount || 0),
    Number(current.gbpReviewCount || 0),
    fallbackTestimonials.length
  );

  const fallbackReviewsUrl = current.gbpReviewsUrl || fallback.gbpReviewsUrl || "";
  const fallbackLastSyncedAt = current.gbpLastSyncedAt || fallback.gbpLastSyncedAt || null;
  const resolvedPlaceId = String(current.gbpPlaceId || process.env.GOOGLE_PLACES_PLACE_ID || DEFAULT_CORPFLATS_PLACE_ID).trim();

  if (!isLiveGooglePlacesCacheFresh()) {
    return {
      gbpPlaceId: resolvedPlaceId,
      gbpRatingValue: fallbackRating,
      gbpReviewCount: fallbackCount,
      gbpReviewsUrl: fallbackReviewsUrl,
      gbpLastSyncedAt: fallbackLastSyncedAt,
      testimonials: fallbackTestimonials,
      gbpLiveSync: {
        active: false,
        source: "curated_fallback",
        fetchedAt: fallbackLastSyncedAt,
        expiresAt: null
      }
    };
  }

  // Combina comentários 5★ escritos frescos da Places API (deduplicados por autor) sem perder a vitrine curada
  const seenAuthors = new Set();
  const mergedTestimonials = [];

  for (const r of liveCache.reviews) {
    if (r.rating !== 5 || r.comment.length < 12 || /^testando$/i.test(r.name)) continue;
    const key = normalizeAuthorKey(r.name);
    if (!key || seenAuthors.has(key)) continue;
    seenAuthors.add(key);
    mergedTestimonials.push({
      id: `gp_${key}`,
      name: r.name,
      city: "Avaliação 5★ no Google",
      rating: 5,
      comment: r.comment,
      avatar: "",
      authorUri: r.authorUri || undefined,
      publishTime: r.publishTime || undefined,
      source: "google_places_live"
    });
  }

  for (const item of fallbackTestimonials) {
    if (!item || !String(item.name || "").trim() || !String(item.comment || "").trim()) continue;
    const key = normalizeAuthorKey(item.name);
    if (!key || seenAuthors.has(key)) continue;
    seenAuthors.add(key);
    mergedTestimonials.push(item);
  }

  return {
    gbpPlaceId: liveCache.placeId || resolvedPlaceId,
    gbpRatingValue: liveCache.rating,
    gbpReviewCount: Math.max(liveCache.userRatingCount, mergedTestimonials.length),
    gbpReviewsUrl: fallbackReviewsUrl || liveCache.googleMapsUri || "",
    gbpGoogleMapsUri: liveCache.googleMapsUri || undefined,
    gbpReviewSummary: liveCache.reviewSummary || null,
    gbpLastSyncedAt: liveCache.fetchedAt,
    testimonials: mergedTestimonials,
    gbpLiveSync: {
      active: true,
      source: "google_places_api_new",
      fetchedAt: liveCache.fetchedAt,
      expiresAt: liveCache.expiresAt,
      hasReviewSummary: Boolean(liveCache.reviewSummary)
    }
  };
}

export function getLiveGooglePlaceLocation() {
  if (!isLiveGooglePlacesCacheFresh()) return null;
  return liveCache?.location || null;
}

export function getLiveGoogleReviewSummary() {
  if (!isLiveGooglePlacesCacheFresh()) return null;
  return liveCache?.reviewSummary || null;
}

/**
 * Retorna um clone raso de `db` com `siteConfig` enriquecido pelos dados ao vivo da Places API
 * para uso transparente no SSR (`buildSeoHeadExtraHtml` e `buildSsrSemanticSnapshotHtml`).
 */
export function buildEffectiveDbWithLiveGoogleReviews(db, defaultSiteConfig = null) {
  if (!db || !isLiveGooglePlacesCacheFresh()) return db;
  const overlay = applyLiveGoogleReviewsOverlay(db.siteConfig, defaultSiteConfig);
  return {
    ...db,
    siteConfig: {
      ...(db.siteConfig || {}),
      gbpPlaceId: overlay.gbpPlaceId,
      gbpRatingValue: overlay.gbpRatingValue,
      gbpReviewCount: overlay.gbpReviewCount,
      gbpReviewsUrl: overlay.gbpReviewsUrl,
      gbpLastSyncedAt: overlay.gbpLastSyncedAt,
      testimonials: overlay.testimonials
    }
  };
}

/**
 * Retorna o status administrativo completo da sincronização (sem nunca expor a chave de API).
 */
export function getGoogleReviewsSyncStatus(db = null) {
  const configured = Boolean(resolveGooglePlacesApiKey());
  const browserEmbedConfigured = Boolean(String(process.env.GOOGLE_MAPS_BROWSER_KEY || "").trim());
  const placeId = resolveGooglePlaceId(db);
  const refreshIntervalHours = resolveGooglePlacesRefreshHours();
  const liveFresh = isLiveGooglePlacesCacheFresh();

  return {
    configured,
    browserEmbedConfigured,
    keyEnvVarName: resolveGooglePlacesApiKeyEnvName(),
    placeId,
    refreshIntervalHours,
    liveActive: liveFresh,
    inFlight: Boolean(inFlightSyncPromise),
    liveData: liveFresh
      ? {
          rating: liveCache.rating,
          userRatingCount: liveCache.userRatingCount,
          reviewsReturned: liveCache.reviews.length,
          fiveStarWrittenReturned: liveCache.reviews.filter((r) => r.rating === 5 && r.comment.length >= 12).length,
          hasReviewSummary: Boolean(liveCache.reviewSummary),
          googleMapsUri: liveCache.googleMapsUri,
          fetchedAt: liveCache.fetchedAt,
          expiresAt: liveCache.expiresAt
        }
      : null,
    lastAttemptAt: syncTelemetry.lastAttemptAt,
    lastSuccessAt: syncTelemetry.lastSuccessAt,
    lastError: syncTelemetry.lastError,
    lastTrigger: syncTelemetry.lastTrigger,
    lastHttpStatus: syncTelemetry.lastHttpStatus,
    totalSyncSuccessCount: syncTelemetry.totalSyncSuccessCount,
    recentSubFiveAlerts: syncTelemetry.recentSubFiveAlerts
  };
}

/**
 * Inicia o agendador 24/7 em nuvem no servidor (boot + renovação periódica a cada 24h).
 */
export function startGooglePlacesReviewsScheduler({
  db,
  isDatabaseReady = () => true,
  createNotification = null,
  logAuditEvent = null,
  saveDatabase = null
} = {}) {
  if (schedulerBootTimeoutHandle) clearTimeout(schedulerBootTimeoutHandle);
  if (schedulerIntervalHandle) clearInterval(schedulerIntervalHandle);

  const runIfReady = (trigger) => {
    if (!isDatabaseReady()) return;
    if (!resolveGooglePlacesApiKey()) return;
    syncGoogleReviewsFromPlacesApi({
      db,
      trigger,
      force: false,
      createNotification,
      logAuditEvent,
      saveDatabase
    }).catch((err) => {
      console.warn(`[Google Places Reviews Sync] Aviso (${trigger}):`, err?.message || err);
    });
  };

  // Primeira sincronização automática 25s após o boot do servidor
  schedulerBootTimeoutHandle = setTimeout(() => {
    runIfReady("boot");
  }, 25000);
  if (typeof schedulerBootTimeoutHandle.unref === "function") {
    schedulerBootTimeoutHandle.unref();
  }

  // Checagem periódica (a cada 6h verifica se o TTL de 24h venceu — total ~30 chamadas/mês)
  schedulerIntervalHandle = setInterval(() => {
    runIfReady("scheduled_24h");
  }, CHECK_INTERVAL_MS);
  if (typeof schedulerIntervalHandle.unref === "function") {
    schedulerIntervalHandle.unref();
  }
}
