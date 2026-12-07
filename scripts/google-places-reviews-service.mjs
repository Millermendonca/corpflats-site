/**
 * artifacts/api-server/google-places-reviews-service.mjs
 *
 * Sincronização automática 24/7 (em nuvem no servidor) das avaliações da CorpFlats com motor duplo:
 * 1) PRIORIDADE 1 — Google Business Profile API (OAuth2 oficial do proprietário da ficha):
 *    - Account Management API v1 (mybusinessaccountmanagement.googleapis.com)
 *    - Business Information API v1 (mybusinessbusinessinformation.googleapis.com)
 *    - Google My Business API v4 Reviews (mybusiness.googleapis.com/v4/.../reviews)
 *    Retorna 100% das avaliações paginadas (textos completos, todas as notas 1★-5★, respostas)
 *    e mantém a vitrine curada + alertas de avaliações < 5★ sempre completos.
 *
 * 2) PRIORIDADE 2 (FALLBACK AUTOMÁTICO) — Google Maps Platform Places API (New):
 *    https://developers.google.com/maps/documentation/places/web-service/place-details?utm_campaign=gmp_git_agentskills_v1
 *    Mantém nota média, total de avaliações, resumo IA e coordenadas 24/7 em cache volátil (<= 24h)
 *    enquanto a conta GBP OAuth não estiver conectada ou estiver aguardando aprovação de cota (0 QPM).
 *
 * Conformidade com os Termos de Serviço do Google Maps Platform:
 * - Usa exclusivamente APIs oficiais server-side (sem scraping nem chamadas CORS de chave).
 * - Solicita apenas o FieldMask mínimo na Places API com X-Goog-Maps-Solution-ID.
 * - Dados oriundos da Places API (New) ficam exclusivamente em cache volátil em memória (TTL <= 24h),
 *   sem persistência definitiva no banco.
 * - Nunca utiliza conteúdo do Google Maps Platform para treinar ou ajustar modelos de IA.
 */

import crypto from "node:crypto";

export const DEFAULT_CORPFLATS_PLACE_ID = "ChIJV6u4FRTVvQARAKQO7n-p-BA";
export const GOOGLE_PLACES_FIELD_MASK = "id,rating,userRatingCount,googleMapsUri,reviews,reviewSummary,location";
export const GOOGLE_MAPS_SOLUTION_ID = "gmp_git_agentskills_v1";
export const GBP_OAUTH_SCOPES =
  "https://www.googleapis.com/auth/business.manage https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/userinfo.profile";
export const GBP_ACCESS_REQUEST_URL = "https://support.google.com/business/workflow/16726127";
export const GBP_CLOUD_PROJECT_NUMBER_HINT = "231444843725";

const DEFAULT_REFRESH_HOURS = 24;
const MIN_REFRESH_HOURS = 6;
const MAX_REFRESH_HOURS = 24;
const MIN_MANUAL_SYNC_COOLDOWN_MS = 60 * 1000;
const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000; // Verifica a cada 6h se o cache de 24h venceu
const REQUEST_TIMEOUT_MS = 15000;
const MAX_PERSISTED_ALERT_KEYS = 100;
const MAX_GBP_REVIEW_PAGES = 20;

const GBP_STAR_RATING_MAP = {
  ONE: 1,
  TWO: 2,
  THREE: 3,
  FOUR: 4,
  FIVE: 5
};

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
    if (meta?.source === "google_places_api_new" || meta?.source === "google_business_profile_api") {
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
  lastSource: null,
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

function extractCleanGbpComment(rawComment) {
  const text = String(rawComment || "").trim();
  if (!text) return "";
  // Quando o Google devolve tradução automática no formato "(Translated by Google) ... (Original)\nTexto original"
  const originalMarker = text.match(/\(Original\)\s*\r?\n([\s\S]+)$/i);
  const chosen = originalMarker ? originalMarker[1] : text;
  return chosen.replace(/\s+/g, " ").trim();
}

function isGbpQuotaPendingError(httpStatus, errorMsg) {
  const msg = String(errorMsg || "").toLowerCase();
  if (httpStatus === 429) return true;
  if (
    httpStatus === 403 &&
    (msg.includes("quota") ||
      msg.includes("resource_exhausted") ||
      msg.includes("not been used") ||
      msg.includes("disabled") ||
      msg.includes("not enabled") ||
      msg.includes("access not configured") ||
      msg.includes("insufficient") ||
      msg.includes("limit") ||
      msg.includes("permission_denied") ||
      msg.includes("not available to this consumer"))
  ) {
    return true;
  }
  return false;
}

async function fetchWithTimeout(fetchImpl, url, options = {}, timeoutMs = REQUEST_TIMEOUT_MS) {
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    return await fetchImpl(url, {
      ...options,
      ...(controller ? { signal: controller.signal } : {})
    });
  } finally {
    if (timer) clearTimeout(timer);
  }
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

export function ensureGbpOAuthConfig(db) {
  if (!db || typeof db !== "object") {
    return {
      enabled: false,
      clientId: "",
      clientSecret: "",
      accessToken: "",
      refreshToken: "",
      tokenExpiresAt: 0,
      connectedEmail: "",
      connectedName: "",
      connectedPicture: "",
      accountName: "",
      locationName: "",
      locationTitle: "",
      quotaPendingApproval: false,
      lastError: null,
      lastSyncAt: null,
      lastReviewsFetchedCount: 0,
      lastAverageRating: null,
      lastTotalReviewCount: null
    };
  }
  if (!db.settings || typeof db.settings !== "object") db.settings = {};
  if (!db.settings.gbpOAuth || typeof db.settings.gbpOAuth !== "object") {
    db.settings.gbpOAuth = {
      enabled: false,
      clientId: "",
      clientSecret: "",
      accessToken: "",
      refreshToken: "",
      tokenExpiresAt: 0,
      connectedEmail: "",
      connectedName: "",
      connectedPicture: "",
      accountName: "",
      locationName: "",
      locationTitle: "",
      quotaPendingApproval: false,
      lastError: null,
      lastSyncAt: null,
      lastReviewsFetchedCount: 0,
      lastAverageRating: null,
      lastTotalReviewCount: null
    };
  }
  return db.settings.gbpOAuth;
}

export function resolveGbpOAuthCredentials(db = null) {
  const cfg = db?.settings?.gbpOAuth && typeof db.settings.gbpOAuth === "object" ? db.settings.gbpOAuth : {};
  const gcCfg =
    db?.googleContactsConfig && typeof db.googleContactsConfig === "object"
      ? db.googleContactsConfig
      : (db?.settings?.googleContacts && typeof db.settings.googleContacts === "object" ? db.settings.googleContacts : {});

  const clientId = String(
    cfg.clientId ||
      process.env.GOOGLE_GBP_CLIENT_ID ||
      process.env.GOOGLE_CLIENT_ID ||
      gcCfg.clientId ||
      db?.siteConfig?.authConfig?.googleClientId ||
      ""
  ).trim();

  const clientSecret = String(
    cfg.clientSecret ||
      process.env.GOOGLE_GBP_CLIENT_SECRET ||
      process.env.GOOGLE_CLIENT_SECRET ||
      gcCfg.clientSecret ||
      ""
  ).trim();

  const refreshToken = String(
    cfg.refreshToken || process.env.GOOGLE_GBP_REFRESH_TOKEN || ""
  ).trim();

  const accessToken = String(cfg.accessToken || "").trim();
  const tokenExpiresAt = Number(cfg.tokenExpiresAt || 0);

  const accountName = String(
    cfg.accountName || process.env.GOOGLE_GBP_ACCOUNT_NAME || ""
  ).trim();

  const locationName = String(
    cfg.locationName || process.env.GOOGLE_GBP_LOCATION_NAME || ""
  ).trim();

  return {
    enabled: Boolean(cfg.enabled || process.env.GOOGLE_GBP_REFRESH_TOKEN),
    clientId,
    clientSecret,
    refreshToken,
    accessToken,
    tokenExpiresAt,
    accountName,
    locationName,
    inheritedClientFromContacts: Boolean(!cfg.clientId && !process.env.GOOGLE_GBP_CLIENT_ID && gcCfg.clientId),
    inheritedSecretFromContacts: Boolean(!cfg.clientSecret && !process.env.GOOGLE_GBP_CLIENT_SECRET && !process.env.GOOGLE_CLIENT_SECRET && gcCfg.clientSecret)
  };
}

export function isGbpOAuthConfigured(db = null) {
  const creds = resolveGbpOAuthCredentials(db);
  const hasRefresh = Boolean(creds.refreshToken && creds.clientId && creds.clientSecret);
  const hasLiveAccess = Boolean(creds.accessToken && creds.tokenExpiresAt > Date.now() + 30000);
  return hasRefresh || hasLiveAccess;
}

export function buildGbpOAuthUrl(db, { protocol = "https", host = "corpflats.com.br", clientId: overrideClientId = "" } = {}) {
  const creds = resolveGbpOAuthCredentials(db);
  const clientId = String(overrideClientId || creds.clientId || "").trim();
  const redirectUri = `${protocol}://${host}/api/admin/google-reviews/gbp/oauth-callback`;

  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: GBP_OAUTH_SCOPES,
    access_type: "offline",
    include_granted_scopes: "true",
    prompt: "consent"
  });

  return {
    authUrl: clientId ? `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}` : "",
    redirectUri,
    clientId,
    hasClientSecret: Boolean(creds.clientSecret)
  };
}

export async function refreshGbpAccessToken(
  db,
  { fetchImpl = globalThis.fetch, saveDatabase = null, forceRefresh = false } = {}
) {
  const cfg = ensureGbpOAuthConfig(db);
  const creds = resolveGbpOAuthCredentials(db);

  if (!forceRefresh && creds.accessToken && creds.tokenExpiresAt > Date.now() + 120000) {
    return { ok: true, accessToken: creds.accessToken };
  }

  if (!creds.refreshToken || !creds.clientId || !creds.clientSecret) {
    const missingMsg = !creds.refreshToken
      ? "Conta Google Business Profile ainda não conectada via OAuth2."
      : "Client ID ou Client Secret OAuth2 ausentes para renovar o token do Google Business Profile.";
    cfg.lastError = missingMsg;
    return { ok: false, error: missingMsg };
  }

  try {
    const res = await fetchWithTimeout(fetchImpl, "https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: creds.clientId,
        client_secret: creds.clientSecret,
        refresh_token: creds.refreshToken,
        grant_type: "refresh_token"
      }).toString()
    });

    if (!res.ok) {
      const rawErr = await res.text().catch(() => "");
      let detail = rawErr.slice(0, 180);
      try {
        const parsed = JSON.parse(rawErr);
        detail = parsed?.error_description || parsed?.error || detail;
      } catch (_) {}
      const friendly =
        detail.toLowerCase().includes("invalid_grant") || detail.toLowerCase().includes("expired")
          ? "Sessão OAuth2 do Google Business Profile expirou (em modo Teste o token expira em 7 dias). Reconecte a conta no painel."
          : `Falha ao renovar token Google Business Profile (HTTP ${res.status}): ${detail}`;
      cfg.lastError = friendly;
      return { ok: false, error: friendly, httpStatus: res.status };
    }

    const tokenData = await res.json();
    if (!tokenData?.access_token) {
      cfg.lastError = "Resposta OAuth2 do Google sem access_token.";
      return { ok: false, error: cfg.lastError };
    }

    cfg.accessToken = String(tokenData.access_token);
    cfg.tokenExpiresAt = Date.now() + Number(tokenData.expires_in || 3599) * 1000;
    if (tokenData.refresh_token) {
      cfg.refreshToken = String(tokenData.refresh_token);
    }
    cfg.lastError = null;
    if (typeof saveDatabase === "function") {
      try {
        saveDatabase("gbp_oauth_token_refresh");
      } catch (_) {}
    }
    return { ok: true, accessToken: cfg.accessToken };
  } catch (err) {
    const msg = err?.name === "AbortError"
      ? "Timeout ao renovar token OAuth2 do Google Business Profile."
      : (err?.message || String(err));
    cfg.lastError = msg;
    return { ok: false, error: msg };
  }
}

export async function discoverGbpAccountAndLocation(
  db,
  { accessToken = null, fetchImpl = globalThis.fetch, saveDatabase = null } = {}
) {
  const cfg = ensureGbpOAuthConfig(db);
  let token = accessToken;
  if (!token) {
    const tokenRes = await refreshGbpAccessToken(db, { fetchImpl, saveDatabase });
    if (!tokenRes.ok) return tokenRes;
    token = tokenRes.accessToken;
  }

  const targetPlaceId = resolveGooglePlaceId(db);

  try {
    const accRes = await fetchWithTimeout(
      fetchImpl,
      "https://mybusinessaccountmanagement.googleapis.com/v1/accounts",
      {
        method: "GET",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json"
        }
      }
    );

    if (!accRes.ok) {
      const rawErr = await accRes.text().catch(() => "");
      let apiMsg = rawErr.slice(0, 220);
      try {
        const parsed = JSON.parse(rawErr);
        apiMsg = parsed?.error?.message || apiMsg;
      } catch (_) {}

      const quotaPending = isGbpQuotaPendingError(accRes.status, apiMsg);
      const nextErr = quotaPending
        ? `Cota da Google Business Profile API ainda em 0 QPM (aguardando aprovação do formulário oficial pelo Google). Detalhe: ${apiMsg}`
        : `Erro ao listar contas GBP (HTTP ${accRes.status}): ${apiMsg}`;
      const statusChanged = cfg.quotaPendingApproval !== quotaPending || cfg.lastError !== nextErr;
      cfg.quotaPendingApproval = quotaPending;
      cfg.lastError = nextErr;
      if (statusChanged && typeof saveDatabase === "function") {
        try { saveDatabase("gbp_discovery_status"); } catch (_) {}
      }
      return {
        ok: false,
        quotaPendingApproval: quotaPending,
        httpStatus: accRes.status,
        error: cfg.lastError
      };
    }

    const accPayload = await accRes.json();
    const accounts = Array.isArray(accPayload?.accounts) ? accPayload.accounts : [];
    if (accounts.length === 0) {
      cfg.lastError = "Nenhuma conta Google Business Profile encontrada para o e-mail conectado.";
      return { ok: false, error: cfg.lastError };
    }

    let matchedAccount = null;
    let matchedLocation = null;
    let firstValidAccount = accounts[0];
    let firstValidLocation = null;

    for (const acc of accounts) {
      const accountName = String(acc?.name || "").trim();
      if (!accountName) continue;

      const locUrl = new URL(`https://mybusinessbusinessinformation.googleapis.com/v1/${accountName}/locations`);
      locUrl.searchParams.set("readMask", "name,title,storefrontAddress,metadata");
      locUrl.searchParams.set("pageSize", "100");

      const locRes = await fetchWithTimeout(fetchImpl, locUrl.toString(), {
        method: "GET",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json"
        }
      });

      if (!locRes.ok) {
        const rawLocErr = await locRes.text().catch(() => "");
        let locMsg = rawLocErr.slice(0, 220);
        try {
          const parsedLoc = JSON.parse(rawLocErr);
          locMsg = parsedLoc?.error?.message || locMsg;
        } catch (_) {}
        if (isGbpQuotaPendingError(locRes.status, locMsg)) {
          const nextLocErr = `Conta GBP detectada (${accountName}), mas Business Information API ainda aguarda liberação de cota (>0 QPM). Detalhe: ${locMsg}`;
          const locStatusChanged =
            cfg.quotaPendingApproval !== true ||
            cfg.accountName !== accountName ||
            cfg.lastError !== nextLocErr;
          cfg.quotaPendingApproval = true;
          cfg.accountName = accountName;
          cfg.lastError = nextLocErr;
          if (locStatusChanged && typeof saveDatabase === "function") {
            try { saveDatabase("gbp_discovery_quota_pending"); } catch (_) {}
          }
          return {
            ok: false,
            quotaPendingApproval: true,
            httpStatus: locRes.status,
            error: cfg.lastError
          };
        }
        continue;
      }

      const locPayload = await locRes.json();
      const locations = Array.isArray(locPayload?.locations) ? locPayload.locations : [];
      for (const loc of locations) {
        if (!firstValidLocation) {
          firstValidAccount = acc;
          firstValidLocation = loc;
        }
        const locPlaceId = String(loc?.metadata?.placeId || "").trim();
        const locTitle = String(loc?.title || "").trim();
        if (
          (targetPlaceId && locPlaceId && locPlaceId === targetPlaceId) ||
          /corp\s*flats/i.test(locTitle)
        ) {
          matchedAccount = acc;
          matchedLocation = loc;
          break;
        }
      }
      if (matchedLocation) break;
    }

    const chosenAccount = matchedAccount || firstValidAccount;
    const chosenLocation = matchedLocation || firstValidLocation;

    if (!chosenAccount?.name || !chosenLocation?.name) {
      cfg.accountName = chosenAccount?.name || cfg.accountName;
      cfg.lastError = "Conta GBP conectada, porém nenhuma ficha (location) verificada foi retornada.";
      return { ok: false, error: cfg.lastError };
    }

    cfg.accountName = String(chosenAccount.name).trim();
    cfg.locationName = String(chosenLocation.name).trim();
    cfg.locationTitle = String(chosenLocation.title || "CorpFlats").trim();
    cfg.quotaPendingApproval = false;
    cfg.lastError = null;

    if (typeof saveDatabase === "function") {
      try {
        saveDatabase("gbp_account_location_discovered");
      } catch (_) {}
    }

    return {
      ok: true,
      accountName: cfg.accountName,
      locationName: cfg.locationName,
      locationTitle: cfg.locationTitle
    };
  } catch (err) {
    const msg = err?.name === "AbortError"
      ? "Timeout ao descobrir conta/ficha na Google Business Profile API."
      : (err?.message || String(err));
    cfg.lastError = msg;
    return { ok: false, error: msg };
  }
}

export async function exchangeGbpOAuthCode(
  db,
  { code, protocol = "https", host = "corpflats.com.br", fetchImpl = globalThis.fetch, saveDatabase = null } = {}
) {
  const cfg = ensureGbpOAuthConfig(db);
  const creds = resolveGbpOAuthCredentials(db);

  if (!code) {
    return { ok: false, error: "Código de autorização OAuth2 ausente." };
  }
  if (!creds.clientId || !creds.clientSecret) {
    const errMsg = "Client ID ou Client Secret OAuth2 não configurados para trocar o código de autorização.";
    cfg.lastError = errMsg;
    return { ok: false, error: errMsg };
  }

  const redirectUri = `${protocol}://${host}/api/admin/google-reviews/gbp/oauth-callback`;

  try {
    const tokenRes = await fetchWithTimeout(fetchImpl, "https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code: String(code),
        client_id: creds.clientId,
        client_secret: creds.clientSecret,
        redirect_uri: redirectUri,
        grant_type: "authorization_code"
      }).toString()
    });

    if (!tokenRes.ok) {
      const rawErr = await tokenRes.text().catch(() => "");
      let detail = rawErr.slice(0, 200);
      try {
        const parsed = JSON.parse(rawErr);
        detail = parsed?.error_description || parsed?.error || detail;
      } catch (_) {}
      cfg.lastError = `Falha na troca do código OAuth2 (HTTP ${tokenRes.status}): ${detail}`;
      return { ok: false, error: cfg.lastError };
    }

    const tokenData = await tokenRes.json();
    if (tokenData.access_token) cfg.accessToken = String(tokenData.access_token);
    if (tokenData.refresh_token) cfg.refreshToken = String(tokenData.refresh_token);
    cfg.tokenExpiresAt = Date.now() + Number(tokenData.expires_in || 3599) * 1000;
    if (!cfg.clientId && creds.clientId) cfg.clientId = creds.clientId;
    if (!cfg.clientSecret && creds.clientSecret) cfg.clientSecret = creds.clientSecret;
    cfg.enabled = true;
    cfg.lastError = null;

    try {
      const uRes = await fetchWithTimeout(fetchImpl, "https://www.googleapis.com/oauth2/v3/userinfo", {
        headers: { Authorization: `Bearer ${cfg.accessToken}` }
      });
      if (uRes.ok) {
        const uInfo = await uRes.json();
        if (uInfo?.email) cfg.connectedEmail = String(uInfo.email);
        if (uInfo?.name) cfg.connectedName = String(uInfo.name);
        if (uInfo?.picture) cfg.connectedPicture = String(uInfo.picture);
      }
    } catch (_) {}

    if (typeof saveDatabase === "function") {
      try {
        saveDatabase("gbp_oauth_connected");
      } catch (_) {}
    }

    // Tenta descobrir automaticamente accountName/locationName (não falha a conexão se a cota ainda estiver em 0 QPM)
    const discovery = await discoverGbpAccountAndLocation(db, {
      accessToken: cfg.accessToken,
      fetchImpl,
      saveDatabase
    });

    return {
      ok: true,
      connectedEmail: cfg.connectedEmail,
      connectedName: cfg.connectedName,
      discovery
    };
  } catch (err) {
    const msg = err?.message || String(err);
    cfg.lastError = msg;
    return { ok: false, error: msg };
  }
}

export function disconnectGbpOAuth(db, { saveDatabase = null } = {}) {
  const cfg = ensureGbpOAuthConfig(db);
  cfg.enabled = false;
  cfg.accessToken = "";
  cfg.refreshToken = "";
  cfg.tokenExpiresAt = 0;
  cfg.connectedEmail = "";
  cfg.connectedName = "";
  cfg.connectedPicture = "";
  cfg.quotaPendingApproval = false;
  cfg.lastError = null;
  if (liveCache?.source === "google_business_profile_api") {
    liveCache = null;
  }
  if (typeof saveDatabase === "function") {
    try {
      saveDatabase("gbp_oauth_disconnected");
    } catch (_) {}
  }
  return { ok: true };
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
  syncTelemetry.lastSource = null;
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

function parseGbpV4Reviews(rawReviews) {
  if (!Array.isArray(rawReviews)) return [];
  const parsed = [];
  for (const item of rawReviews) {
    if (!item || typeof item !== "object") continue;
    const mappedRating = GBP_STAR_RATING_MAP[String(item.starRating || "").toUpperCase()] ?? Number(item.starRating);
    const authorName = String(item.reviewer?.displayName || "").trim();
    const comment = extractCleanGbpComment(item.comment);
    const publishTime = String(item.updateTime || item.createTime || "").trim();
    const reviewId = String(item.reviewId || item.name || "").trim();

    if (!authorName || !Number.isFinite(mappedRating) || mappedRating < 1 || mappedRating > 5) continue;
    parsed.push({
      reviewId,
      name: authorName,
      rating: Math.round(mappedRating),
      comment,
      authorUri: "",
      publishTime,
      relativeTime: "",
      reviewUri: "",
      hasReply: Boolean(item.reviewReply?.comment),
      replyComment: String(item.reviewReply?.comment || "").trim()
    });
  }
  return parsed;
}

function dispatchGoogleReviewNotifications({
  db,
  source,
  ratingFixed,
  totalCount,
  prevCount,
  parsedReviews,
  googleMapsUri,
  createNotification,
  saveDatabase
}) {
  const subFiveNow = parsedReviews.filter((r) => r.rating < 5 && !/^testando$/i.test(r.name));
  syncTelemetry.recentSubFiveAlerts = subFiveNow.slice(0, 20).map((r) => ({
    name: r.name,
    rating: r.rating,
    relativeTime: r.relativeTime || (r.publishTime ? r.publishTime.slice(0, 10) : null),
    comment: r.comment || "",
    hasReply: Boolean(r.hasReply)
  }));

  if (typeof createNotification !== "function") return false;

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
          source,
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
              source,
              rating: r.rating,
              authorName: r.name,
              publishTime: r.publishTime || null,
              reviewUri: r.reviewUri || googleMapsUri || null,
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

  return persistedKeysMutated;
}

/**
 * Persiste novos depoimentos 5★ escritos oriundos da Google Business Profile API (dados próprios do proprietário)
 * na vitrine curada do site, sem duplicar nem remover depoimentos existentes.
 */
function mergeGbpFiveStarTestimonialsIntoDb(db, { ratingFixed, totalCount, parsedReviews, fetchedAtIso }) {
  if (!db || typeof db !== "object") return { mutated: false, addedCount: 0, addedAuthors: [] };
  if (!db.siteConfig || typeof db.siteConfig !== "object") db.siteConfig = {};

  let mutated = false;
  const existingTestimonials = Array.isArray(db.siteConfig.testimonials)
    ? db.siteConfig.testimonials.filter((t) => t && t.source !== "google_places_live")
    : [];

  const existingAuthorKeys = new Set(
    existingTestimonials.map((t) => normalizeAuthorKey(t.name)).filter(Boolean)
  );

  let maxNumericId = existingTestimonials.reduce((acc, item) => {
    const n = Number(item?.id);
    return Number.isFinite(n) && n > acc ? n : acc;
  }, 0);

  const addedAuthors = [];
  for (const r of parsedReviews) {
    if (r.rating !== 5 || r.comment.length < 12 || /^testando$/i.test(r.name)) continue;
    const key = normalizeAuthorKey(r.name);
    if (!key || existingAuthorKeys.has(key)) continue;
    existingAuthorKeys.add(key);
    maxNumericId += 1;
    existingTestimonials.push({
      id: maxNumericId,
      name: r.name,
      city: "Avaliação 5★ no Google",
      rating: 5,
      comment: r.comment,
      avatar: "",
      publishTime: r.publishTime || undefined,
      source: "google_business_profile_synced"
    });
    addedAuthors.push(r.name);
    mutated = true;
  }

  const nextCount = Math.max(totalCount, existingTestimonials.length);
  if (
    Number(db.siteConfig.gbpRatingValue) !== ratingFixed ||
    Number(db.siteConfig.gbpReviewCount) !== nextCount
  ) {
    mutated = true;
  }

  db.siteConfig.testimonials = existingTestimonials;
  db.siteConfig.gbpRatingValue = ratingFixed;
  db.siteConfig.gbpReviewCount = nextCount;
  db.siteConfig.gbpLastSyncedAt = fetchedAtIso;

  // Persiste índice completo de autores que já avaliaram a CorpFlats no Google (1★-5★, com ou sem texto)
  // — dados próprios do proprietário via GBP API, usados pelo filtro NPS para não solicitar nova avaliação no Google
  const knownMap = new Map();
  for (const prev of (Array.isArray(db.siteConfig.gbpKnownReviewerNames) ? db.siteConfig.gbpKnownReviewerNames : [])) {
    if (!prev || !String(prev.name || "").trim()) continue;
    const k = normalizeAuthorKey(prev.name);
    if (k && !knownMap.has(k)) knownMap.set(k, prev);
  }
  for (const r of parsedReviews) {
    const cleanName = String(r?.name || "").trim();
    const k = normalizeAuthorKey(cleanName);
    if (!k || /^testando$/i.test(cleanName)) continue;
    const prev = knownMap.get(k);
    if (!prev || (r.publishTime && (!prev.publishTime || r.publishTime > prev.publishTime))) {
      knownMap.set(k, {
        name: cleanName,
        rating: Number(r.rating) || 5,
        publishTime: r.publishTime || prev?.publishTime || null
      });
      mutated = true;
    }
  }
  db.siteConfig.gbpKnownReviewerNames = Array.from(knownMap.values());

  return { mutated, addedCount: addedAuthors.length, addedAuthors };
}

/**
 * Retorna a lista deduplicada de autores que já avaliaram a CorpFlats no Google
 * (combinando cache ao vivo da GBP/Places API, índice persistido da GBP API, vitrine curada e db.reviews canal Google).
 */
export function getKnownGoogleReviewAuthors(db = null) {
  const byKey = new Map();
  const addAuthor = (rawName, rating = null, publishTime = null, source = "google") => {
    const name = String(rawName || "").trim();
    if (!name || /^testando$/i.test(name)) return;
    const key = normalizeAuthorKey(name);
    if (!key) return;
    const prev = byKey.get(key);
    if (!prev) {
      byKey.set(key, { name, rating: rating != null ? Number(rating) : null, publishTime: publishTime || null, source });
    } else if (publishTime && !prev.publishTime) {
      prev.publishTime = publishTime;
    }
  };

  if (liveCache && Array.isArray(liveCache.reviews)) {
    for (const r of liveCache.reviews) {
      addAuthor(r?.name, r?.rating, r?.publishTime, liveCache.source || "google_live");
    }
  }
  if (Array.isArray(db?.siteConfig?.gbpKnownReviewerNames)) {
    for (const r of db.siteConfig.gbpKnownReviewerNames) {
      addAuthor(r?.name, r?.rating, r?.publishTime, "gbp_known_index");
    }
  }
  if (Array.isArray(db?.siteConfig?.testimonials)) {
    for (const t of db.siteConfig.testimonials) {
      if (!t || !t.name) continue;
      const cityLower = String(t.city || "").toLowerCase();
      const srcLower = String(t.source || "").toLowerCase();
      if (!cityLower || cityLower.includes("google") || srcLower.includes("google")) {
        addAuthor(t.name, t.rating ?? 5, t.publishTime || null, "site_testimonials");
      }
    }
  }
  if (Array.isArray(db?.reviews)) {
    for (const rev of db.reviews) {
      if (!rev || String(rev.channel || "").toLowerCase() !== "google") continue;
      addAuthor(rev.author || rev.guestName, rev.rating, rev.date || rev.createdAt || null, "db_reviews_google");
    }
  }

  return Array.from(byKey.values());
}

/**
 * Executa a consulta completa (100% das avaliações paginadas) via Google Business Profile API (v1 + v4).
 */
export async function syncGoogleReviewsFromBusinessProfileApi({
  db = null,
  trigger = "scheduled",
  force = false,
  createNotification = null,
  logAuditEvent = null,
  saveDatabase = null,
  fetchImpl = globalThis.fetch
} = {}) {
  const cfg = ensureGbpOAuthConfig(db);
  const creds = resolveGbpOAuthCredentials(db);
  const refreshHours = resolveGooglePlacesRefreshHours();
  const ttlMs = refreshHours * 60 * 60 * 1000;
  const nowMs = Date.now();

  if (!isGbpOAuthConfigured(db)) {
    return {
      ok: false,
      skipped: true,
      source: "google_business_profile_api",
      reason: "gbp_not_connected",
      error: "Conta Google Business Profile ainda não conectada via OAuth2.",
      status: getGoogleReviewsSyncStatus(db)
    };
  }

  if (!force && isLiveGooglePlacesCacheFresh(nowMs) && liveCache?.source === "google_business_profile_api") {
    return {
      ok: true,
      cached: true,
      source: "google_business_profile_api",
      reason: "cache_still_fresh",
      status: getGoogleReviewsSyncStatus(db)
    };
  }

  if (typeof fetchImpl !== "function") {
    return {
      ok: false,
      source: "google_business_profile_api",
      error: "Cliente HTTP fetch indisponível no runtime Node.",
      status: getGoogleReviewsSyncStatus(db)
    };
  }

  const attemptIso = new Date().toISOString();
  syncTelemetry.lastAttemptAt = attemptIso;
  syncTelemetry.lastTrigger = trigger;

  const tokenRes = await refreshGbpAccessToken(db, { fetchImpl, saveDatabase });
  if (!tokenRes.ok) {
    return {
      ok: false,
      source: "google_business_profile_api",
      reason: "gbp_token_error",
      error: tokenRes.error,
      status: getGoogleReviewsSyncStatus(db)
    };
  }

  let accountName = creds.accountName;
  let locationName = creds.locationName;

  if (!accountName || !locationName) {
    const disc = await discoverGbpAccountAndLocation(db, {
      accessToken: tokenRes.accessToken,
      fetchImpl,
      saveDatabase
    });
    if (!disc.ok) {
      return {
        ok: false,
        source: "google_business_profile_api",
        quotaPendingApproval: Boolean(disc.quotaPendingApproval),
        reason: disc.quotaPendingApproval ? "gbp_quota_pending_approval" : "gbp_discovery_failed",
        error: disc.error,
        status: getGoogleReviewsSyncStatus(db)
      };
    }
    accountName = disc.accountName;
    locationName = disc.locationName;
  }

  const normalizedParent = locationName.startsWith("accounts/")
    ? locationName
    : `${accountName.replace(/\/+$/, "")}/${locationName.replace(/^\/+/, "")}`;

  try {
    const allRawReviews = [];
    let pageToken = "";
    let pagesFetched = 0;
    let averageRatingRaw = null;
    let totalReviewCountRaw = null;

    do {
      const url = new URL(`https://mybusiness.googleapis.com/v4/${normalizedParent}/reviews`);
      url.searchParams.set("pageSize", "50");
      url.searchParams.set("orderBy", "updateTime desc");
      if (pageToken) url.searchParams.set("pageToken", pageToken);

      const response = await fetchWithTimeout(fetchImpl, url.toString(), {
        method: "GET",
        headers: {
          Authorization: `Bearer ${tokenRes.accessToken}`,
          "Content-Type": "application/json"
        }
      });

      syncTelemetry.lastHttpStatus = response.status;

      if (!response.ok) {
        const rawErr = await response.text().catch(() => "");
        let apiMsg = rawErr.slice(0, 220);
        try {
          const parsedErr = JSON.parse(rawErr);
          apiMsg = parsedErr?.error?.message || apiMsg;
        } catch (_) {}

        const quotaPending = isGbpQuotaPendingError(response.status, apiMsg);
        cfg.quotaPendingApproval = quotaPending;
        cfg.lastError = quotaPending
          ? `Google Business Profile API v4 aguardando aprovação/cota (>0 QPM). Detalhe: ${apiMsg}`
          : `Google Business Profile Reviews API retornou HTTP ${response.status}: ${apiMsg}`;
        syncTelemetry.lastError = cfg.lastError;

        if (typeof logAuditEvent === "function") {
          try {
            logAuditEvent({
              level: "warning",
              category: "seo_reviews",
              action: "GOOGLE_GBP_SYNC_FAILED",
              details: { trigger, parent: normalizedParent, httpStatus: response.status, quotaPending, error: cfg.lastError }
            });
          } catch (_) {}
        }
        if (typeof saveDatabase === "function") {
          try { saveDatabase("gbp_sync_error_status"); } catch (_) {}
        }

        return {
          ok: false,
          source: "google_business_profile_api",
          quotaPendingApproval: quotaPending,
          reason: quotaPending ? "gbp_quota_pending_approval" : "gbp_http_error",
          error: cfg.lastError,
          status: getGoogleReviewsSyncStatus(db)
        };
      }

      const payload = await response.json();
      if (Number.isFinite(Number(payload?.averageRating))) {
        averageRatingRaw = Number(payload.averageRating);
      }
      if (Number.isFinite(Number(payload?.totalReviewCount))) {
        totalReviewCountRaw = Math.round(Number(payload.totalReviewCount));
      }
      if (Array.isArray(payload?.reviews)) {
        allRawReviews.push(...payload.reviews);
      }
      pageToken = String(payload?.nextPageToken || "").trim();
      pagesFetched += 1;
    } while (pageToken && pagesFetched < MAX_GBP_REVIEW_PAGES);

    const parsedReviews = parseGbpV4Reviews(allRawReviews);
    const totalCount =
      Number.isFinite(totalReviewCountRaw) && totalReviewCountRaw > 0
        ? totalReviewCountRaw
        : parsedReviews.length;

    let ratingNum = averageRatingRaw;
    if (!Number.isFinite(ratingNum) || ratingNum < 1 || ratingNum > 5) {
      if (parsedReviews.length > 0) {
        ratingNum = parsedReviews.reduce((acc, r) => acc + r.rating, 0) / parsedReviews.length;
      } else {
        ratingNum = Number(db?.siteConfig?.gbpRatingValue || 4.9);
      }
    }

    const ratingFixed = Math.round(ratingNum * 10) / 10;
    const prevCount = liveCache?.userRatingCount ?? Number(db?.siteConfig?.gbpReviewCount || 0);
    const fetchedAtMs = Date.now();
    const fetchedAtIso = new Date(fetchedAtMs).toISOString();
    const expiresAtMs = fetchedAtMs + ttlMs;
    const expiresAtIso = new Date(expiresAtMs).toISOString();

    const existingLocation = liveCache?.location || null;
    const existingSummary = liveCache?.reviewSummary || null;
    const existingMapsUri = liveCache?.googleMapsUri || db?.siteConfig?.gbpReviewsUrl || null;

    liveCache = {
      source: "google_business_profile_api",
      placeId: resolveGooglePlaceId(db),
      accountName,
      locationName,
      rating: ratingFixed,
      userRatingCount: totalCount,
      googleMapsUri: existingMapsUri,
      location: existingLocation,
      reviewSummary: existingSummary,
      reviews: parsedReviews,
      fetchedAt: fetchedAtIso,
      fetchedAtMs,
      expiresAt: expiresAtIso,
      expiresAtMs,
      refreshHours
    };

    cfg.quotaPendingApproval = false;
    cfg.lastError = null;
    cfg.lastSyncAt = fetchedAtIso;
    cfg.lastReviewsFetchedCount = parsedReviews.length;
    cfg.lastAverageRating = ratingFixed;
    cfg.lastTotalReviewCount = totalCount;

    syncTelemetry.lastSuccessAt = fetchedAtIso;
    syncTelemetry.lastError = null;
    syncTelemetry.lastSource = "google_business_profile_api";
    syncTelemetry.totalSyncSuccessCount += 1;

    const merged = mergeGbpFiveStarTestimonialsIntoDb(db, {
      ratingFixed,
      totalCount,
      parsedReviews,
      fetchedAtIso
    });

    const notifMutated = dispatchGoogleReviewNotifications({
      db,
      source: "google_business_profile_api",
      ratingFixed,
      totalCount,
      prevCount,
      parsedReviews,
      googleMapsUri: existingMapsUri,
      createNotification,
      saveDatabase
    });

    if ((merged.mutated || !notifMutated) && typeof saveDatabase === "function") {
      try {
        saveDatabase("google_business_profile_sync");
      } catch (_) {}
    }

    if (typeof logAuditEvent === "function") {
      try {
        logAuditEvent({
          level: "info",
          category: "seo_reviews",
          action: "GOOGLE_GBP_SYNC_OK",
          details: {
            trigger,
            parent: normalizedParent,
            rating: ratingFixed,
            userRatingCount: totalCount,
            reviewsReturned: parsedReviews.length,
            addedTestimonialsCount: merged.addedCount,
            addedAuthors: merged.addedAuthors
          }
        });
      } catch (_) {}
    }

    return {
      ok: true,
      cached: false,
      source: "google_business_profile_api",
      rating: ratingFixed,
      userRatingCount: totalCount,
      reviewsReturned: parsedReviews.length,
      addedTestimonialsCount: merged.addedCount,
      addedAuthors: merged.addedAuthors,
      fetchedAt: fetchedAtIso,
      expiresAt: expiresAtIso,
      status: getGoogleReviewsSyncStatus(db)
    };
  } catch (err) {
    const msg = err?.name === "AbortError"
      ? `Timeout (${REQUEST_TIMEOUT_MS / 1000}s) ao consultar a Google Business Profile API.`
      : (err?.message || String(err));
    cfg.lastError = msg;
    syncTelemetry.lastError = msg;
    return {
      ok: false,
      source: "google_business_profile_api",
      error: msg,
      status: getGoogleReviewsSyncStatus(db)
    };
  }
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
      source: "google_places_api_new",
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
        source: liveCache?.source || "google_places_api_new",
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
      source: liveCache?.source || "google_places_api_new",
      reason: "cache_still_fresh",
      status: getGoogleReviewsSyncStatus(db)
    };
  }

  if (typeof fetchImpl !== "function") {
    return {
      ok: false,
      source: "google_places_api_new",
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
      const response = await fetchWithTimeout(fetchImpl, url.toString(), {
        method: "GET",
        headers: {
          "Content-Type": "application/json",
          "X-Goog-Api-Key": apiKey,
          "X-Goog-Maps-Solution-ID": GOOGLE_MAPS_SOLUTION_ID,
          "X-Goog-FieldMask": GOOGLE_PLACES_FIELD_MASK
        }
      });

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
          source: "google_places_api_new",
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
          source: "google_places_api_new",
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
        source: "google_places_api_new",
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
      syncTelemetry.lastSource = "google_places_api_new";
      syncTelemetry.totalSyncSuccessCount += 1;

      dispatchGoogleReviewNotifications({
        db,
        source: "google_places_api_new",
        ratingFixed,
        totalCount,
        prevCount,
        parsedReviews,
        googleMapsUri: liveCache.googleMapsUri,
        createNotification,
        saveDatabase
      });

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
        source: "google_places_api_new",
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
        source: "google_places_api_new",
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
 * Orquestrador unificado 24/7:
 * 1) Tenta a Google Business Profile API (100% das avaliações) quando conectada;
 * 2) Caso ainda não conectada ou aguardando liberação de cota (0 QPM), faz fallback automático
 *    transparente para a Places API (New) para manter nota e contador ao vivo sem interrupção.
 */
export async function syncGoogleReviewsUnified({
  db = null,
  trigger = "scheduled",
  force = false,
  preferredSource = "auto",
  createNotification = null,
  logAuditEvent = null,
  saveDatabase = null,
  fetchImpl = globalThis.fetch
} = {}) {
  const gbpReady = preferredSource !== "places" && isGbpOAuthConfigured(db) && db?.settings?.gbpOAuth?.enabled !== false;

  if (gbpReady) {
    const gbpResult = await syncGoogleReviewsFromBusinessProfileApi({
      db,
      trigger,
      force,
      createNotification,
      logAuditEvent,
      saveDatabase,
      fetchImpl
    });

    if (gbpResult.ok) {
      return gbpResult;
    }

    // Se GBP falhou (ex.: cota ainda em 0 QPM) mas Places API está configurada, mantém fallback 24/7 ativo
    if (preferredSource !== "gbp_only" && resolveGooglePlacesApiKey()) {
      const fallbackRes = await syncGoogleReviewsFromPlacesApi({
        db,
        trigger: `${trigger}_places_fallback`,
        force,
        createNotification,
        logAuditEvent,
        saveDatabase,
        fetchImpl
      });
      return {
        ...fallbackRes,
        gbpFallbackUsed: true,
        gbpError: gbpResult.error,
        gbpQuotaPendingApproval: Boolean(gbpResult.quotaPendingApproval),
        status: getGoogleReviewsSyncStatus(db)
      };
    }

    return gbpResult;
  }

  return syncGoogleReviewsFromPlacesApi({
    db,
    trigger,
    force,
    createNotification,
    logAuditEvent,
    saveDatabase,
    fetchImpl
  });
}

/**
 * Sobrepõe de forma limpa e compatível com os Termos de Serviço os dados ao vivo
 * da Business Profile API (ou cache volátil <= 24h da Places API) sobre a configuração base do site.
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

  const liveSource = liveCache.source || "google_places_api_new";
  const testimonialSourceTag =
    liveSource === "google_business_profile_api" ? "google_business_profile_synced" : "google_places_live";

  // Mapa dos depoimentos já persistidos para preservar IDs/edições curadas ao mesclar
  const fallbackByAuthor = new Map();
  for (const item of fallbackTestimonials) {
    if (!item || !String(item.name || "").trim()) continue;
    const key = normalizeAuthorKey(item.name);
    if (key && !fallbackByAuthor.has(key)) fallbackByAuthor.set(key, item);
  }

  // Combina comentários 5★ escritos frescos da API (deduplicados por autor) sem perder a vitrine curada
  const seenAuthors = new Set();
  const mergedTestimonials = [];

  for (const r of liveCache.reviews) {
    if (r.rating !== 5 || r.comment.length < 12 || /^testando$/i.test(r.name)) continue;
    const key = normalizeAuthorKey(r.name);
    if (!key || seenAuthors.has(key)) continue;
    seenAuthors.add(key);
    const existingItem = fallbackByAuthor.get(key);
    if (existingItem) {
      mergedTestimonials.push({
        ...existingItem,
        comment: existingItem.comment || r.comment,
        publishTime: r.publishTime || existingItem.publishTime
      });
    } else {
      mergedTestimonials.push({
        id: `${liveSource === "google_business_profile_api" ? "gbp" : "gp"}_${key}`,
        name: r.name,
        city: "Avaliação 5★ no Google",
        rating: 5,
        comment: r.comment,
        avatar: "",
        authorUri: r.authorUri || undefined,
        publishTime: r.publishTime || undefined,
        source: testimonialSourceTag
      });
    }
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
      source: liveSource,
      fetchedAt: liveCache.fetchedAt,
      expiresAt: liveCache.expiresAt,
      reviewsReturned: liveCache.reviews.length,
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
 * Retorna um clone raso de `db` com `siteConfig` enriquecido pelos dados ao vivo da API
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
 * Retorna o status administrativo completo da sincronização (sem nunca expor chaves ou secrets).
 */
export function getGoogleReviewsSyncStatus(db = null) {
  const configured = Boolean(resolveGooglePlacesApiKey());
  const browserEmbedConfigured = Boolean(String(process.env.GOOGLE_MAPS_BROWSER_KEY || "").trim());
  const placeId = resolveGooglePlaceId(db);
  const refreshIntervalHours = resolveGooglePlacesRefreshHours();
  const liveFresh = isLiveGooglePlacesCacheFresh();
  const gbpCfg = db?.settings?.gbpOAuth && typeof db.settings.gbpOAuth === "object" ? db.settings.gbpOAuth : {};
  const gbpCreds = resolveGbpOAuthCredentials(db);
  const gbpHasRefresh = Boolean(gbpCreds.refreshToken && gbpCreds.clientId && gbpCreds.clientSecret);
  const gbpHasAccess = Boolean(gbpCreds.accessToken && gbpCreds.tokenExpiresAt > Date.now() + 30000);
  const gbpConnected = Boolean(gbpHasRefresh || gbpHasAccess);
  const activeSource = liveFresh ? (liveCache.source || "google_places_api_new") : "curated_fallback";

  return {
    configured,
    browserEmbedConfigured,
    keyEnvVarName: resolveGooglePlacesApiKeyEnvName(),
    placeId,
    refreshIntervalHours,
    liveActive: liveFresh,
    activeSource,
    inFlight: Boolean(inFlightSyncPromise),
    liveData: liveFresh
      ? {
          source: liveCache.source || "google_places_api_new",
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
    gbp: {
      enabled: Boolean(gbpCreds.enabled),
      connected: gbpConnected,
      active: Boolean(liveFresh && liveCache?.source === "google_business_profile_api"),
      hasRefreshToken: gbpHasRefresh,
      connectedEmail: String(gbpCfg.connectedEmail || ""),
      connectedName: String(gbpCfg.connectedName || ""),
      clientId: gbpCreds.clientId || "",
      hasClientSecret: Boolean(gbpCreds.clientSecret),
      inheritedFromGoogleContacts: Boolean(gbpCreds.inheritedClientFromContacts || gbpCreds.inheritedSecretFromContacts),
      accountName: gbpCreds.accountName || "",
      locationName: gbpCreds.locationName || "",
      locationTitle: String(gbpCfg.locationTitle || ""),
      quotaPendingApproval: Boolean(gbpCfg.quotaPendingApproval),
      lastSyncAt: gbpCfg.lastSyncAt || null,
      lastReviewsFetchedCount: Number(gbpCfg.lastReviewsFetchedCount || 0),
      lastAverageRating: gbpCfg.lastAverageRating ?? null,
      lastTotalReviewCount: gbpCfg.lastTotalReviewCount ?? null,
      lastError: gbpCfg.lastError || null,
      projectNumberHint: GBP_CLOUD_PROJECT_NUMBER_HINT,
      accessRequestUrl: GBP_ACCESS_REQUEST_URL,
      callbackPath: "/api/admin/google-reviews/gbp/oauth-callback"
    },
    lastAttemptAt: syncTelemetry.lastAttemptAt,
    lastSuccessAt: syncTelemetry.lastSuccessAt,
    lastError: syncTelemetry.lastError,
    lastTrigger: syncTelemetry.lastTrigger,
    lastHttpStatus: syncTelemetry.lastHttpStatus,
    lastSource: syncTelemetry.lastSource,
    totalSyncSuccessCount: syncTelemetry.totalSyncSuccessCount,
    recentSubFiveAlerts: syncTelemetry.recentSubFiveAlerts
  };
}

/**
 * Inicia o agendador 24/7 em nuvem no servidor (boot + renovação periódica a cada 24h).
 * Prioriza Google Business Profile API (100% das avaliações) com fallback automático para Places API (New).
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
    if (!resolveGooglePlacesApiKey() && !isGbpOAuthConfigured(db)) return;
    syncGoogleReviewsUnified({
      db,
      trigger,
      force: false,
      createNotification,
      logAuditEvent,
      saveDatabase
    }).catch((err) => {
      console.warn(`[Google Reviews Sync] Aviso (${trigger}):`, err?.message || err);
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
