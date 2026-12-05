import crypto from "crypto";
import {
  fetchHotelWeather,
  resolveActiveHotelCoordinates
} from "./google-maps-platform-service.mjs";
import {
  cleanWhatsAppPhone,
  evaluateStayContactEligibility,
  hasGuestPhysicallyCheckedIn,
  isPendingGuestName,
  isReservationOrFlatCheckedOut
} from "./zapi-service.mjs";

/**
 * CorpFlats — Módulo de Monitoramento & Broadcast Automático de Falta de Energia
 *
 * Funcionalidades:
 * - Integração direta com Tomada Inteligente Tuya / Smart Life / Positivo (OpenAPI v2.0 HMAC-SHA256)
 * - Suporte opcional a 2ª tomada de referência no gerador/nobreak (elimina falso positivo de queda de internet)
 * - Suporte a Webhook genérico (IFTTT / Home Assistant / MacroDroid / Shelly) e acionamento manual 1 clique
 * - Debounce anti-piscão configurável na queda e na estabilização da volta da energia
 * - Cruzamento climático ao vivo em Campos dos Goytacazes (Google Weather API + fallback Open-Meteo)
 * - Segmentação cirúrgica de hóspedes elegíveis (estadia, check-in >=10h, check-out <=12h ou late check-out,
 *   exclusão de check-outs informados, bloqueio B2B/agências e inclusão deduplicada de acompanhantes)
 * - Restabelecimento direcionado exclusivamente a quem recebeu o aviso da queda (excluindo quem saiu no intervalo)
 * - Contexto ao vivo exportado para a IA Sofia (WhatsApp) e Painel de Operações Ao Vivo
 */

export const DEFAULT_POWER_OUTAGE_TEMPLATES = {
  outageNormal:
    `⚡ *Aviso Importante — Falta de Energia Geral*\n\n` +
    `Olá, *{{primeiro_nome}}*! Tudo bem?\n\n` +
    `Passando rapidamente para tranquilizar você sobre o *Flat {{unidade}}*: identificamos neste momento uma *falta de energia geral na rede externa*, que afeta todos os apartamentos do prédio (não é um problema isolado no seu flat).\n\n` +
    `💡 *Por que o corredor e o elevador estão funcionando?*\n` +
    `As áreas comuns do Edifício Soho (corredores, elevadores e recepção) permanecem operando normalmente pois são atendidas pelo *gerador de emergência do condomínio*.\n\n` +
    `Já estamos acompanhando junto à concessionária e avisaremos você por aqui assim que a energia for restabelecida.\n\n` +
    `Qualquer necessidade, nossa equipe segue à disposição!\n` +
    `*Equipe CorpFlats*`,

  outageStorm:
    `⛈️⚡ *Aviso Importante — Falta de Energia Geral*\n\n` +
    `Olá, *{{primeiro_nome}}*! Tudo bem?\n\n` +
    `Passando rapidamente para tranquilizar você sobre o *Flat {{unidade}}*: a rede elétrica de Campos dos Goytacazes está passando por instabilidades devido ao *temporal que atinge a cidade neste momento*, ocasionando uma *falta de energia geral* nos apartamentos do prédio (não é um problema isolado no seu flat).\n\n` +
    `💡 *Por que o corredor e o elevador estão funcionando?*\n` +
    `As áreas comuns do Edifício Soho (corredores, elevadores e recepção) permanecem operando normalmente pois são atendidas pelo *gerador de emergência do condomínio*.\n\n` +
    `Estamos acompanhando de perto junto à concessionária e avisaremos você por aqui assim que a energia for restabelecida.\n\n` +
    `Qualquer necessidade, nossa equipe segue à disposição!\n` +
    `*Equipe CorpFlats*`,

  restored:
    `✅💡 *Energia Restabelecida — Flat {{unidade}}*\n\n` +
    `Olá, *{{primeiro_nome}}*!\n\n` +
    `Ótima notícia: o fornecimento de energia elétrica nos apartamentos do Edifício Soho acabou de ser *restabelecido com estabilidade*!\n\n` +
    `Caso o ar-condicionado ou a TV precisem ser religados, basta acioná-los pelo controle. Se notar qualquer anormalidade no *Flat {{unidade}}*, pode nos chamar por aqui.\n\n` +
    `Agradecemos pela compreensão e desejamos uma excelente continuação de estadia!\n` +
    `*Equipe CorpFlats*`
};

export const TUYA_REGIONS = {
  us: {
    key: "us",
    label: "América Ocidental (Padrão Brasil — Smart Life / Positivo)",
    baseUrl: "https://openapi.tuyaus.com"
  },
  ue: {
    key: "ue",
    label: "América Oriental (Eastern America)",
    baseUrl: "https://openapi-ueaz.tuyaus.com"
  },
  eu: {
    key: "eu",
    label: "Europa Central (Central Europe)",
    baseUrl: "https://openapi.tuyaeu.com"
  },
  cn: {
    key: "cn",
    label: "China (China Data Center)",
    baseUrl: "https://openapi.tuyacn.com"
  },
  in: {
    key: "in",
    label: "Índia (India Data Center)",
    baseUrl: "https://openapi.tuyain.com"
  }
};

const GOOGLE_SEVERE_STORM_CONDITIONS = new Set([
  "THUNDERSTORM",
  "HEAVY_THUNDERSTORM",
  "THUNDERSHOWER",
  "LIGHT_THUNDERSTORM_RAIN",
  "SCATTERED_THUNDERSTORMS",
  "HEAVY_RAIN",
  "HEAVY_RAIN_SHOWERS",
  "WIND_AND_RAIN",
  "HAIL",
  "HAIL_SHOWERS"
]);

const GOOGLE_RAIN_RELATED_CONDITIONS = new Set([
  ...GOOGLE_SEVERE_STORM_CONDITIONS,
  "RAIN",
  "RAIN_SHOWERS",
  "MODERATE_TO_HEAVY_RAIN",
  "LIGHT_TO_MODERATE_RAIN",
  "LIGHT_RAIN",
  "LIGHT_RAIN_SHOWERS",
  "SCATTERED_SHOWERS"
]);

const OPEN_METEO_STORM_CODES = new Set([65, 82, 95, 96, 99]);

const OPEN_METEO_WMO_LABELS_PT = {
  0: "Céu limpo",
  1: "Predominantemente limpo",
  2: "Parcialmente nublado",
  3: "Nublado",
  45: "Neblina",
  48: "Nevoeiro",
  51: "Garoa leve",
  53: "Garoa moderada",
  55: "Garoa intensa",
  61: "Chuva fraca",
  63: "Chuva moderada",
  65: "Chuva forte",
  80: "Pancadas leves de chuva",
  81: "Pancadas moderadas de chuva",
  82: "Pancadas violentas de chuva",
  95: "Tempestade com trovoadas",
  96: "Tempestade com granizo leve",
  99: "Tempestade forte com granizo"
};

const STORM_THRESHOLDS = {
  windSustainedKmh: 40,
  windGustKmh: 55,
  heavyRainMmPerHour: 7.5
};

const TUYA_REQUEST_TIMEOUT_MS = 10000;
const WEATHER_FALLBACK_TIMEOUT_MS = 10000;
const tuyaTokenCache = new Map();

export function generateWebhookToken() {
  return `cf_pwr_${crypto.randomBytes(18).toString("hex")}`;
}

export function createDefaultPowerOutageConfig() {
  return {
    enabled: false,
    dryRunMode: false,
    outageDebounceSeconds: 120,
    recoveryDebounceSeconds: 120,
    pollIntervalSeconds: 30,
    checkinIncludeFromTime: "10:00",
    checkoutCutoffTime: "12:00",
    respectApprovedLateCheckout: true,
    includeCompanions: true,
    minDelaySeconds: 1,
    maxDelaySeconds: 3,
    weatherStormEnabled: true,
    notifyAdminOnEvents: true,
    notifyAdminOnInternetDrop: true,
    webhookToken: generateWebhookToken(),
    tuya: {
      region: "us",
      accessId: "",
      accessSecret: "",
      primaryDeviceId: "",
      primaryDeviceName: "",
      referenceDeviceId: "",
      referenceDeviceName: ""
    },
    templates: {
      outageNormal: DEFAULT_POWER_OUTAGE_TEMPLATES.outageNormal,
      outageStorm: DEFAULT_POWER_OUTAGE_TEMPLATES.outageStorm,
      restored: DEFAULT_POWER_OUTAGE_TEMPLATES.restored
    },
    updatedAt: null
  };
}

export function createDefaultPowerOutageState() {
  return {
    status: "normal", // normal | outage_pending_debounce | outage_active | recovery_pending_debounce
    activeIncidentId: null,
    offlineSince: null,
    onlineStableSince: null,
    lastOutageStartedAt: null,
    lastRestoredAt: null,
    internetSuspectedDown: false,
    internetAlertSentForCurrentDrop: false,
    lastPollAt: null,
    lastPollError: null,
    sensorStatus: {
      primaryOnline: null,
      primaryName: "",
      referenceOnline: null,
      referenceName: "",
      source: "none",
      updatedAt: null
    },
    lastWeatherSnapshot: null
  };
}

export function ensurePowerOutageCollections(db) {
  if (!db || typeof db !== "object") return;
  const defCfg = createDefaultPowerOutageConfig();
  if (!db.powerOutageConfig || typeof db.powerOutageConfig !== "object" || Array.isArray(db.powerOutageConfig)) {
    db.powerOutageConfig = defCfg;
  } else {
    // Preenche padrões IN-PLACE para nunca invalidar referências de objeto em memória
    const cfg = db.powerOutageConfig;
    for (const [k, v] of Object.entries(defCfg)) {
      if (k === "tuya" || k === "templates") continue;
      if (cfg[k] === undefined) cfg[k] = v;
    }
    if (!String(cfg.webhookToken || "").trim()) {
      cfg.webhookToken = defCfg.webhookToken;
    }
    if (!cfg.tuya || typeof cfg.tuya !== "object" || Array.isArray(cfg.tuya)) {
      cfg.tuya = { ...defCfg.tuya };
    } else {
      for (const [tk, tv] of Object.entries(defCfg.tuya)) {
        if (cfg.tuya[tk] === undefined) cfg.tuya[tk] = tv;
      }
    }
    if (!cfg.templates || typeof cfg.templates !== "object" || Array.isArray(cfg.templates)) {
      cfg.templates = { ...defCfg.templates };
    } else {
      if (!String(cfg.templates.outageNormal || "").trim()) {
        cfg.templates.outageNormal = DEFAULT_POWER_OUTAGE_TEMPLATES.outageNormal;
      }
      if (!String(cfg.templates.outageStorm || "").trim()) {
        cfg.templates.outageStorm = DEFAULT_POWER_OUTAGE_TEMPLATES.outageStorm;
      }
      if (!String(cfg.templates.restored || "").trim()) {
        cfg.templates.restored = DEFAULT_POWER_OUTAGE_TEMPLATES.restored;
      }
    }
  }

  const defState = createDefaultPowerOutageState();
  if (!db.powerOutageState || typeof db.powerOutageState !== "object" || Array.isArray(db.powerOutageState)) {
    db.powerOutageState = defState;
  } else {
    const st = db.powerOutageState;
    for (const [k, v] of Object.entries(defState)) {
      if (k === "sensorStatus") continue;
      if (st[k] === undefined) st[k] = v;
    }
    if (!st.sensorStatus || typeof st.sensorStatus !== "object" || Array.isArray(st.sensorStatus)) {
      st.sensorStatus = { ...defState.sensorStatus };
    } else {
      for (const [sk, sv] of Object.entries(defState.sensorStatus)) {
        if (st.sensorStatus[sk] === undefined) st.sensorStatus[sk] = sv;
      }
    }
  }

  if (!Array.isArray(db.powerOutageIncidents)) {
    db.powerOutageIncidents = [];
  }
}

export function getSanitizedPowerOutageConfig(db) {
  ensurePowerOutageCollections(db);
  const cfg = db.powerOutageConfig;
  const rawSecret = String(cfg.tuya?.accessSecret || "").trim();
  const maskedSecret = rawSecret
    ? `${"•".repeat(Math.max(8, Math.min(16, rawSecret.length - 4)))}${rawSecret.slice(-4)}`
    : "";

  return {
    ...cfg,
    tuya: {
      region: cfg.tuya?.region || "us",
      accessId: cfg.tuya?.accessId || "",
      hasAccessSecret: Boolean(rawSecret),
      accessSecretMasked: maskedSecret,
      primaryDeviceId: cfg.tuya?.primaryDeviceId || "",
      primaryDeviceName: cfg.tuya?.primaryDeviceName || "",
      referenceDeviceId: cfg.tuya?.referenceDeviceId || "",
      referenceDeviceName: cfg.tuya?.referenceDeviceName || "",
      configured: Boolean(
        String(cfg.tuya?.accessId || "").trim() &&
          rawSecret &&
          String(cfg.tuya?.primaryDeviceId || "").trim()
      )
    }
  };
}

export function sanitizeTimeHHMM(raw, fallback = "10:00") {
  const s = String(raw || "").trim();
  const m = s.match(/^([01]?\d|2[0-3]):([0-5]\d)$/);
  if (!m) return fallback;
  return `${m[1].padStart(2, "0")}:${m[2]}`;
}

export function parseTimeToMinutes(hhmm, fallbackMinutes = 0) {
  const m = String(hhmm || "").trim().match(/^([01]?\d|2[0-3]):([0-5]\d)/);
  if (!m) return fallbackMinutes;
  return Number(m[1]) * 60 + Number(m[2]);
}

export function getBrasiliaDateTimeInfo(nowInput = Date.now()) {
  const ms = typeof nowInput === "number" ? nowInput : new Date(nowInput).getTime();
  const safeMs = Number.isFinite(ms) ? ms : Date.now();
  // Horário oficial de Brasília (UTC-3 fixo no Brasil desde 2019)
  const brUtcShifted = new Date(safeMs - 3 * 3600 * 1000);
  const dateStr = brUtcShifted.toISOString().substring(0, 10);
  const hours = brUtcShifted.getUTCHours();
  const minutes = brUtcShifted.getUTCMinutes();
  const timeStr = `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
  return {
    ms: safeMs,
    iso: new Date(safeMs).toISOString(),
    dateStr,
    timeStr,
    hours,
    minutes,
    minutesOfDay: hours * 60 + minutes
  };
}

export function formatDurationBr(durationMs) {
  const totalSec = Math.max(0, Math.round(Number(durationMs || 0) / 1000));
  if (totalSec < 60) return `${totalSec}s`;
  const totalMin = Math.round(totalSec / 60);
  if (totalMin < 60) return `${totalMin} min`;
  const h = Math.floor(totalMin / 60);
  const remMin = totalMin % 60;
  return remMin > 0 ? `${h}h ${remMin}min` : `${h}h`;
}

function toTitleCasePtBr(str) {
  const clean = String(str || "").trim().replace(/\s+/g, " ");
  if (!clean) return "";
  const lowerWords = new Set(["de", "da", "do", "das", "dos", "e", "em", "na", "no", "nas", "nos"]);
  return clean
    .split(" ")
    .map((word, idx) => {
      const lower = word.toLowerCase();
      if (idx > 0 && lowerWords.has(lower)) return lower;
      return lower.charAt(0).toUpperCase() + lower.slice(1);
    })
    .join(" ");
}

function formatPhoneDisplayBr(cleanPhone) {
  const digits = String(cleanPhone || "").replace(/\D/g, "");
  if (!digits) return "";
  if (digits.startsWith("55") && (digits.length === 12 || digits.length === 13)) {
    const ddd = digits.slice(2, 4);
    const rest = digits.slice(4);
    if (rest.length === 9) return `(${ddd}) ${rest.slice(0, 5)}-${rest.slice(5)}`;
    return `(${ddd}) ${rest.slice(0, 4)}-${rest.slice(4)}`;
  }
  return `+${digits}`;
}

function formatDateBr(isoDate) {
  const s = String(isoDate || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const [y, m, d] = s.split("-");
  return `${d}/${m}/${y}`;
}

// ══════════════════════════════════════════════════════════════════════════════
// 1. CLIENTE TUYA CLOUD OPENAPI V2.0 (HMAC-SHA256)
// ══════════════════════════════════════════════════════════════════════════════

export function getTuyaBaseUrl(region = "us") {
  const key = String(region || "us").toLowerCase().trim();
  return (TUYA_REGIONS[key] || TUYA_REGIONS.us).baseUrl;
}

function canonicalizeTuyaUrlPath(pathWithQuery) {
  const [pathname, rawQuery] = String(pathWithQuery || "/").split("?");
  if (!rawQuery) return pathname;
  const params = new URLSearchParams(rawQuery);
  const sortedEntries = Array.from(params.entries()).sort(([a], [b]) => a.localeCompare(b));
  const sortedQuery = sortedEntries.map(([k, v]) => `${k}=${v}`).join("&");
  return sortedQuery ? `${pathname}?${sortedQuery}` : pathname;
}

export function signTuyaRequest({
  clientId,
  secret,
  method = "GET",
  pathWithQuery = "/",
  body = "",
  accessToken = "",
  timestamp = String(Date.now()),
  nonce = ""
}) {
  const cleanMethod = String(method || "GET").toUpperCase();
  const bodyStr = typeof body === "string" ? body : body ? JSON.stringify(body) : "";
  const contentHash = crypto.createHash("sha256").update(bodyStr, "utf8").digest("hex");
  const canonicalUrl = canonicalizeTuyaUrlPath(pathWithQuery);
  const stringToSign = [cleanMethod, contentHash, "", canonicalUrl].join("\n");
  const signPayload = accessToken
    ? `${clientId}${accessToken}${timestamp}${nonce}${stringToSign}`
    : `${clientId}${timestamp}${nonce}${stringToSign}`;
  const sign = crypto
    .createHmac("sha256", String(secret || ""))
    .update(signPayload, "utf8")
    .digest("hex")
    .toUpperCase();
  return {
    sign,
    t: String(timestamp),
    nonce: String(nonce || ""),
    stringToSign,
    canonicalUrl
  };
}

export function clearTuyaTokenCacheForTests() {
  tuyaTokenCache.clear();
}

async function tuyaHttpGet({
  baseUrl,
  clientId,
  secret,
  pathWithQuery,
  accessToken = "",
  fetchImpl = globalThis.fetch
}) {
  const t = String(Date.now());
  const { sign, canonicalUrl } = signTuyaRequest({
    clientId,
    secret,
    method: "GET",
    pathWithQuery,
    body: "",
    accessToken,
    timestamp: t
  });

  const headers = {
    client_id: clientId,
    sign,
    t,
    sign_method: "HMAC-SHA256"
  };
  if (accessToken) {
    headers.access_token = accessToken;
  }

  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), TUYA_REQUEST_TIMEOUT_MS) : null;

  try {
    const res = await fetchImpl(`${baseUrl}${canonicalUrl}`, {
      method: "GET",
      headers,
      ...(controller ? { signal: controller.signal } : {})
    });
    const text = await res.text().catch(() => "");
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    if (!res.ok) {
      return {
        ok: false,
        httpStatus: res.status,
        code: json?.code || res.status,
        error: json?.msg || `Tuya HTTP ${res.status}: ${text.slice(0, 140)}`
      };
    }
    if (!json || json.success !== true) {
      return {
        ok: false,
        httpStatus: res.status,
        code: json?.code || "TUYA_ERROR",
        error: json?.msg || "Resposta inválida da Tuya Cloud API."
      };
    }
    return { ok: true, result: json.result, raw: json };
  } catch (err) {
    return {
      ok: false,
      code: "NETWORK_ERROR",
      error: err?.name === "AbortError" ? "Timeout na conexão com a Tuya Cloud API." : err?.message || String(err)
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function fetchTuyaAccessToken(tuyaConfig, { forceRefresh = false, fetchImpl = globalThis.fetch } = {}) {
  const accessId = String(tuyaConfig?.accessId || "").trim();
  const accessSecret = String(tuyaConfig?.accessSecret || "").trim();
  const region = String(tuyaConfig?.region || "us").toLowerCase().trim();
  const baseUrl = getTuyaBaseUrl(region);

  if (!accessId || !accessSecret) {
    return { ok: false, error: "Access ID e Access Secret da Tuya não estão configurados." };
  }

  const cacheKey = `${region}:${accessId}`;
  const nowMs = Date.now();
  const cached = tuyaTokenCache.get(cacheKey);
  if (!forceRefresh && cached && cached.expiresAtMs > nowMs + 120 * 1000) {
    return { ok: true, accessToken: cached.accessToken, cached: true };
  }

  const resp = await tuyaHttpGet({
    baseUrl,
    clientId: accessId,
    secret: accessSecret,
    pathWithQuery: "/v1.0/token?grant_type=1",
    fetchImpl
  });

  if (!resp.ok || !resp.result?.access_token) {
    return {
      ok: false,
      code: resp.code,
      error: resp.error || "Não foi possível obter access_token da Tuya Cloud."
    };
  }

  const expireSec = Math.max(300, Number(resp.result.expire_time) || 7200);
  tuyaTokenCache.set(cacheKey, {
    accessToken: resp.result.access_token,
    expiresAtMs: nowMs + expireSec * 1000
  });

  return { ok: true, accessToken: resp.result.access_token, cached: false };
}

export async function fetchTuyaDeviceStatus(tuyaConfig, deviceId, { fetchImpl = globalThis.fetch } = {}) {
  const cleanDeviceId = String(deviceId || "").trim();
  if (!cleanDeviceId) {
    return { ok: false, error: "Device ID da tomada Tuya não informado." };
  }

  const accessId = String(tuyaConfig?.accessId || "").trim();
  const accessSecret = String(tuyaConfig?.accessSecret || "").trim();
  const region = String(tuyaConfig?.region || "us").toLowerCase().trim();
  const baseUrl = getTuyaBaseUrl(region);

  let tokenResp = await fetchTuyaAccessToken(tuyaConfig, { fetchImpl });
  if (!tokenResp.ok) return tokenResp;

  const queryDevice = async (accessToken) => {
    // Tenta endpoint IoT Core padrão (/v1.0/iot-03/devices/:id) e faz fallback para /v1.0/devices/:id
    let r = await tuyaHttpGet({
      baseUrl,
      clientId: accessId,
      secret: accessSecret,
      pathWithQuery: `/v1.0/iot-03/devices/${encodeURIComponent(cleanDeviceId)}`,
      accessToken,
      fetchImpl
    });
    if (!r.ok && Number(r.code) !== 1010) {
      const legacy = await tuyaHttpGet({
        baseUrl,
        clientId: accessId,
        secret: accessSecret,
        pathWithQuery: `/v1.0/devices/${encodeURIComponent(cleanDeviceId)}`,
        accessToken,
        fetchImpl
      });
      if (legacy.ok) r = legacy;
    }
    return r;
  };

  let devResp = await queryDevice(tokenResp.accessToken);
  // Erro 1010 = token invalid / expired -> renova token uma vez
  if (!devResp.ok && Number(devResp.code) === 1010) {
    tokenResp = await fetchTuyaAccessToken(tuyaConfig, { forceRefresh: true, fetchImpl });
    if (!tokenResp.ok) return tokenResp;
    devResp = await queryDevice(tokenResp.accessToken);
  }

  if (!devResp.ok) {
    return {
      ok: false,
      code: devResp.code,
      error: devResp.error || "Falha ao consultar dispositivo na Tuya Cloud."
    };
  }

  const d = devResp.result || {};
  const online = Boolean(d.online);
  return {
    ok: true,
    deviceId: cleanDeviceId,
    name: String(d.name || d.product_name || "Tomada Inteligente").trim(),
    online,
    category: d.category || null,
    updateTime: d.update_time || null
  };
}

export async function testTuyaConnection(tuyaConfig, { fetchImpl = globalThis.fetch } = {}) {
  const primaryId = String(tuyaConfig?.primaryDeviceId || "").trim();
  const refId = String(tuyaConfig?.referenceDeviceId || "").trim();

  if (!String(tuyaConfig?.accessId || "").trim() || !String(tuyaConfig?.accessSecret || "").trim()) {
    return { ok: false, error: "Preencha Access ID e Access Secret da Tuya Cloud." };
  }
  if (!primaryId) {
    return { ok: false, error: "Preencha o Device ID da tomada principal (ligada na rede externa sem gerador)." };
  }

  const primary = await fetchTuyaDeviceStatus(tuyaConfig, primaryId, { fetchImpl });
  if (!primary.ok) {
    return {
      ok: false,
      error: `Falha na tomada principal: ${primary.error}`,
      primary
    };
  }

  let reference = null;
  if (refId) {
    reference = await fetchTuyaDeviceStatus(tuyaConfig, refId, { fetchImpl });
  }

  return {
    ok: true,
    primary,
    reference,
    checkedAt: new Date().toISOString()
  };
}

// ══════════════════════════════════════════════════════════════════════════════
// 2. CRUZAMENTO CLIMÁTICO RIGOROSO EM CAMPOS DOS GOYTACAZES
// ══════════════════════════════════════════════════════════════════════════════

async function fetchOpenMeteoFallback({ fetchImpl = globalThis.fetch } = {}) {
  const coords = resolveActiveHotelCoordinates();
  const url = new URL("https://api.open-meteo.com/v1/forecast");
  url.searchParams.set("latitude", String(coords.latitude));
  url.searchParams.set("longitude", String(coords.longitude));
  url.searchParams.set("current", "weather_code,temperature_2m,precipitation,rain,showers,wind_speed_10m,wind_gusts_10m");
  url.searchParams.set("timezone", "America/Sao_Paulo");

  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), WEATHER_FALLBACK_TIMEOUT_MS) : null;

  try {
    const res = await fetchImpl(url.toString(), {
      method: "GET",
      ...(controller ? { signal: controller.signal } : {})
    });
    if (!res.ok) {
      return { ok: false, error: `Open-Meteo HTTP ${res.status}` };
    }
    const data = await res.json();
    const cur = data?.current || {};
    const wmoCode = Number.isFinite(Number(cur.weather_code)) ? Number(cur.weather_code) : 0;
    const temperatureC = Number.isFinite(Number(cur.temperature_2m)) ? Math.round(Number(cur.temperature_2m)) : null;
    const windKmh = Number.isFinite(Number(cur.wind_speed_10m)) ? Math.round(Number(cur.wind_speed_10m)) : null;
    const windGustKmh = Number.isFinite(Number(cur.wind_gusts_10m)) ? Math.round(Number(cur.wind_gusts_10m)) : null;
    const precipitationMm = Number.isFinite(Number(cur.precipitation))
      ? Math.round(Number(cur.precipitation) * 10) / 10
      : null;

    return {
      ok: true,
      source: "open_meteo",
      city: "Campos dos Goytacazes, RJ",
      wmoCode,
      conditionType: `WMO_${wmoCode}`,
      conditionLabel: OPEN_METEO_WMO_LABELS_PT[wmoCode] || "Condição monitorada",
      temperatureC,
      windKmh,
      windGustKmh,
      precipitationMm,
      checkedAt: new Date().toISOString()
    };
  } catch (err) {
    return { ok: false, error: err?.message || String(err) };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function evaluateCamposStormCondition({ fetchImpl = globalThis.fetch } = {}) {
  const checkedAt = new Date().toISOString();

  // 1) Fonte Primária: Google Weather API (com forceRefresh = true, sem cache velho)
  try {
    const gw = await fetchHotelWeather({ fetchImpl, forceRefresh: true });
    if (gw && gw.ok) {
      const condType = String(gw.conditionType || "CLEAR").toUpperCase();
      const windKmh = Number.isFinite(Number(gw.windKmh)) ? Number(gw.windKmh) : null;
      const windGustKmh = Number.isFinite(Number(gw.windGustKmh)) ? Number(gw.windGustKmh) : null;
      const precipitationMm = Number.isFinite(Number(gw.precipitationMm)) ? Number(gw.precipitationMm) : null;

      const reasons = [];
      if (GOOGLE_SEVERE_STORM_CONDITIONS.has(condType)) {
        reasons.push(`condição severa (${gw.conditionLabel || condType})`);
      }
      if (windKmh !== null && windKmh >= STORM_THRESHOLDS.windSustainedKmh) {
        reasons.push(`ventos fortes (${windKmh} km/h)`);
      }
      if (windGustKmh !== null && windGustKmh >= STORM_THRESHOLDS.windGustKmh) {
        reasons.push(`rajadas fortes (${windGustKmh} km/h)`);
      }
      if (
        precipitationMm !== null &&
        precipitationMm >= STORM_THRESHOLDS.heavyRainMmPerHour &&
        GOOGLE_RAIN_RELATED_CONDITIONS.has(condType)
      ) {
        reasons.push(`chuva intensa (${precipitationMm} mm/h)`);
      }

      const isStormActive = reasons.length > 0;
      return {
        ok: true,
        source: "google_weather",
        city: gw.city || "Campos dos Goytacazes, RJ",
        isStormActive,
        reason: isStormActive
          ? `Temporal confirmado: ${reasons.join(" + ")}`
          : `Sem temporal ativo (${gw.conditionLabel || condType}${windKmh !== null ? `, vento ${windKmh} km/h` : ""})`,
        conditionType: condType,
        conditionLabel: gw.conditionLabel || "Tempo firme",
        temperatureC: gw.temperatureC ?? null,
        windKmh,
        windGustKmh,
        precipitationMm,
        checkedAt
      };
    }
  } catch (err) {
    console.warn("[PowerOutage] Falha Google Weather, ativando backup Open-Meteo:", err?.message);
  }

  // 2) Fallback Automático: Open-Meteo (gratuito, sem chave, coordenadas exatas do Soho Residence)
  const om = await fetchOpenMeteoFallback({ fetchImpl });
  if (om && om.ok) {
    const reasons = [];
    if (OPEN_METEO_STORM_CODES.has(om.wmoCode)) {
      reasons.push(`condição severa (${om.conditionLabel})`);
    }
    if (om.windKmh !== null && om.windKmh >= STORM_THRESHOLDS.windSustainedKmh) {
      reasons.push(`ventos fortes (${om.windKmh} km/h)`);
    }
    if (om.windGustKmh !== null && om.windGustKmh >= STORM_THRESHOLDS.windGustKmh) {
      reasons.push(`rajadas fortes (${om.windGustKmh} km/h)`);
    }
    if (om.precipitationMm !== null && om.precipitationMm >= STORM_THRESHOLDS.heavyRainMmPerHour) {
      reasons.push(`chuva intensa (${om.precipitationMm} mm/h)`);
    }

    const isStormActive = reasons.length > 0;
    return {
      ok: true,
      source: "open_meteo",
      city: om.city,
      isStormActive,
      reason: isStormActive
        ? `Temporal confirmado (Open-Meteo): ${reasons.join(" + ")}`
        : `Sem temporal ativo (${om.conditionLabel}${om.windKmh !== null ? `, vento ${om.windKmh} km/h` : ""})`,
      conditionType: om.conditionType,
      conditionLabel: om.conditionLabel,
      temperatureC: om.temperatureC,
      windKmh: om.windKmh,
      windGustKmh: om.windGustKmh,
      precipitationMm: om.precipitationMm,
      checkedAt
    };
  }

  return {
    ok: false,
    source: "unavailable",
    city: "Campos dos Goytacazes, RJ",
    isStormActive: false,
    reason: "Não foi possível consultar o clima no momento; adotado texto padrão neutro por segurança.",
    conditionType: "UNKNOWN",
    conditionLabel: "Indisponível",
    temperatureC: null,
    windKmh: null,
    windGustKmh: null,
    precipitationMm: null,
    checkedAt
  };
}

// ══════════════════════════════════════════════════════════════════════════════
// 3. RESOLVEDOR DE PÚBLICO-ALVO (HÓSPEDES ELEGÍVEIS & RESTABELECIMENTO)
// ══════════════════════════════════════════════════════════════════════════════

const INACTIVE_RESERVATION_STATUSES = new Set([
  "cancelada",
  "cancelled",
  "cancelado",
  "expirada",
  "expired",
  "no_show",
  "pre_reserva",
  "pending_payment",
  "aguardando_pagamento"
]);

function resolveApprovedCheckoutCutoff(reservation, defaultCutoffHHMM, respectApprovedLateCheckout) {
  const defaultMinutes = parseTimeToMinutes(defaultCutoffHHMM, 12 * 60);
  if (!respectApprovedLateCheckout) {
    return { cutoffTime: sanitizeTimeHHMM(defaultCutoffHHMM, "12:00"), cutoffMinutes: defaultMinutes, isLateCheckout: false };
  }

  const candidates = [
    reservation?.lateCheckoutApprovedTime,
    reservation?.lateCheckoutTime,
    reservation?.checkoutTime
  ];

  let bestMinutes = defaultMinutes;
  let bestTime = sanitizeTimeHHMM(defaultCutoffHHMM, "12:00");
  let isLate = false;

  for (const cand of candidates) {
    const clean = sanitizeTimeHHMM(cand, "");
    if (!clean) continue;
    const mins = parseTimeToMinutes(clean, -1);
    if (mins > bestMinutes) {
      bestMinutes = mins;
      bestTime = clean;
      isLate = true;
    }
  }

  return { cutoffTime: bestTime, cutoffMinutes: bestMinutes, isLateCheckout: isLate };
}

export function resolvePowerOutageRecipients(db, options = {}) {
  ensurePowerOutageCollections(db);
  const cfg = db.powerOutageConfig;
  const nowInfo = getBrasiliaDateTimeInfo(options.nowMs ?? Date.now());
  const todayStr = nowInfo.dateStr;
  const minutesOfDay = nowInfo.minutesOfDay;

  const checkinFromHHMM = sanitizeTimeHHMM(options.checkinIncludeFromTime ?? cfg.checkinIncludeFromTime, "10:00");
  const checkinFromMinutes = parseTimeToMinutes(checkinFromHHMM, 10 * 60);
  const checkoutCutoffHHMM = sanitizeTimeHHMM(options.checkoutCutoffTime ?? cfg.checkoutCutoffTime, "12:00");
  const respectLateCheckout =
    options.respectApprovedLateCheckout !== undefined
      ? Boolean(options.respectApprovedLateCheckout)
      : cfg.respectApprovedLateCheckout !== false;
  const includeCompanions =
    options.includeCompanions !== undefined
      ? Boolean(options.includeCompanions)
      : cfg.includeCompanions !== false;

  const reservations = Array.isArray(db?.reservations) ? db.reservations : [];
  const rawEligible = [];
  const excluded = [];
  const eligibleFlatSet = new Set();

  for (const r of reservations) {
    if (!r || r.isRoomMoveHistoricalSegment) continue;
    const st = String(r.status || "").toLowerCase().trim();
    if (INACTIVE_RESERVATION_STATUSES.has(st)) continue;

    const checkinDate = String(r.checkinDate || "").slice(0, 10);
    const checkoutDate = String(r.checkoutDate || "").slice(0, 10);
    if (!checkinDate || !checkoutDate) continue;

    // Ignora reservas totalmente fora do dia de hoje
    if (checkinDate > todayStr || checkoutDate < todayStr) continue;

    const fNum = String(r.flatNumber || r.flatId || "").trim();
    const resCode = r.code || r.reservationCode || `RES-${fNum || "000"}-${String(r.id || "0")}`;
    const rawTitularName = String(r.guestName || r.guests?.[0]?.name || "").trim();

    // 1. Exceto para os que já foi informado check-out
    if (isReservationOrFlatCheckedOut(db, r)) {
      excluded.push({
        reservationId: r.id ?? null,
        reservationCode: resCode,
        flatNumber: fNum,
        guestName: rawTitularName || "Hóspede",
        reason: "checkout_informado",
        reasonLabel: "Check-out já informado"
      });
      continue;
    }

    // 2. Avalia janela de data/hora
    let eligibilityReason = null;
    let eligibilityLabel = "";

    const isSameDayCheckin = checkinDate === todayStr;
    const isSameDayCheckout = checkoutDate === todayStr;
    const isStayover = checkinDate < todayStr && checkoutDate > todayStr;

    if (isStayover) {
      eligibilityReason = "hospedado_em_estadia";
      eligibilityLabel = "Em estadia";
    } else if (isSameDayCheckin && !isSameDayCheckout) {
      const physicallyIn = hasGuestPhysicallyCheckedIn(db, r);
      if (physicallyIn) {
        eligibilityReason = "checkin_fisico_antecipado";
        eligibilityLabel = "Check-in hoje (já no flat)";
      } else if (minutesOfDay >= checkinFromMinutes) {
        eligibilityReason = "checkin_hoje_apos_horario";
        eligibilityLabel = `Check-in hoje (>= ${checkinFromHHMM})`;
      } else {
        excluded.push({
          reservationId: r.id ?? null,
          reservationCode: resCode,
          flatNumber: fNum,
          guestName: rawTitularName || "Hóspede",
          reason: "checkin_hoje_antes_horario",
          reasonLabel: `Check-in hoje (entra na lista às ${checkinFromHHMM})`
        });
        continue;
      }
    } else if (isSameDayCheckout) {
      // Day-use (checkin === hoje && checkout === hoje) ou saída hoje
      if (isSameDayCheckin && minutesOfDay < checkinFromMinutes && !hasGuestPhysicallyCheckedIn(db, r)) {
        excluded.push({
          reservationId: r.id ?? null,
          reservationCode: resCode,
          flatNumber: fNum,
          guestName: rawTitularName || "Hóspede",
          reason: "checkin_hoje_antes_horario",
          reasonLabel: `Check-in hoje (entra na lista às ${checkinFromHHMM})`
        });
        continue;
      }
      const { cutoffTime, cutoffMinutes, isLateCheckout } = resolveApprovedCheckoutCutoff(
        r,
        checkoutCutoffHHMM,
        respectLateCheckout
      );
      if (minutesOfDay <= cutoffMinutes) {
        eligibilityReason = isLateCheckout ? "checkout_hoje_late_checkout" : "checkout_hoje_ate_limite";
        eligibilityLabel = isLateCheckout
          ? `Check-out hoje (Late check-out até ${cutoffTime})`
          : `Check-out hoje (até ${cutoffTime})`;
      } else {
        excluded.push({
          reservationId: r.id ?? null,
          reservationCode: resCode,
          flatNumber: fNum,
          guestName: rawTitularName || "Hóspede",
          reason: "checkout_hoje_apos_limite",
          reasonLabel: `Check-out hoje (após ${cutoffTime})`
        });
        continue;
      }
    } else {
      continue;
    }

    if (fNum) eligibleFlatSet.add(fNum);

    // 3. Extrai Titular com proteção anti-agência/solicitante B2B (evaluateStayContactEligibility)
    const titularGuestObj =
      (Array.isArray(r.guests) && (r.guests.find((g) => Number(g?.index) === 1) || r.guests[0])) || null;
    const rawTitularPhone = String(r.guestPhone || titularGuestObj?.phone || "").trim();
    const cleanTitularPhone = cleanWhatsAppPhone(rawTitularPhone);
    const titularElig = evaluateStayContactEligibility(r, db, {
      targetType: "guest",
      candidatePhone: rawTitularPhone
    });

    const isSecondaryMultiFlatSameGuest =
      titularElig.phoneBlockedReason === "DUPLICATE_CONTACT_SECONDARY_FLAT" && !titularElig.isRequesterContactMatch;
    const titularPhoneAllowed =
      Boolean(cleanTitularPhone && cleanTitularPhone.length >= 10) &&
      (titularElig.phoneAllowedForStay || isSecondaryMultiFlatSameGuest);

    if (titularPhoneAllowed) {
      const safeFull = isPendingGuestName(rawTitularName) ? "Hóspede" : rawTitularName;
      const safeFirst = toTitleCasePtBr(safeFull.split(/\s+/)[0] || "Hóspede");
      rawEligible.push({
        phone: cleanTitularPhone,
        formattedPhone: formatPhoneDisplayBr(cleanTitularPhone),
        name: safeFull,
        firstName: safeFirst,
        fullName: safeFull,
        role: "titular",
        isCompanion: false,
        reservationId: r.id ?? null,
        reservationCode: resCode,
        flatNumber: fNum,
        unitsLabel: fNum,
        checkinDate,
        checkoutDate,
        eligibilityReason,
        eligibilityLabel
      });
    } else {
      excluded.push({
        reservationId: r.id ?? null,
        reservationCode: resCode,
        flatNumber: fNum,
        guestName: rawTitularName || "Hóspede",
        reason: titularElig.phoneBlockedReason ? "bloqueado_b2b_ou_solicitante" : "sem_whatsapp_valido",
        reasonLabel: titularElig.phoneBlockedReason
          ? `Contato bloqueado (${titularElig.phoneBlockedReason === "REQUESTER_PHONE_IN_GUEST_FIELD" ? "telefone de solicitante/agência B2B" : "proteção B2B/solicitante"})`
          : "Sem número de WhatsApp válido"
      });
    }

    // 4. Extrai Acompanhantes (Hóspede 2+) com WhatsApp válido, também validados contra agência/solicitante B2B
    if (includeCompanions && Array.isArray(r.guests) && r.guests.length > 1) {
      for (let i = 0; i < r.guests.length; i++) {
        const comp = r.guests[i];
        if (!comp) continue;
        const isFirstSlot = comp === titularGuestObj || Number(comp.index) === 1;
        if (isFirstSlot) continue;

        const rawCompPhone = String(comp.phone || comp.whatsapp || "").trim();
        const cleanCompPhone = cleanWhatsAppPhone(rawCompPhone);
        if (!cleanCompPhone || cleanCompPhone.length < 10) continue;
        if (cleanCompPhone === cleanTitularPhone) continue;

        const compElig = evaluateStayContactEligibility(r, db, {
          targetType: "companion",
          candidatePhone: rawCompPhone
        });
        const compSecondaryDup =
          compElig.phoneBlockedReason === "DUPLICATE_CONTACT_SECONDARY_FLAT" && !compElig.isRequesterContactMatch;
        if (!compElig.phoneAllowedForStay && !compSecondaryDup) {
          excluded.push({
            reservationId: r.id ?? null,
            reservationCode: resCode,
            flatNumber: fNum,
            guestName: String(comp.name || "Acompanhante").trim(),
            reason: "bloqueado_b2b_ou_solicitante",
            reasonLabel: "Acompanhante com telefone de agência/solicitante bloqueado"
          });
          continue;
        }

        const rawCompName = String(comp.name || "").trim();
        const safeFull = isPendingGuestName(rawCompName) ? "Hóspede" : rawCompName;
        const safeFirst = toTitleCasePtBr(safeFull.split(/\s+/)[0] || "Hóspede");
        rawEligible.push({
          phone: cleanCompPhone,
          formattedPhone: formatPhoneDisplayBr(cleanCompPhone),
          name: safeFull,
          firstName: safeFirst,
          fullName: safeFull,
          role: "acompanhante",
          isCompanion: true,
          reservationId: r.id ?? null,
          reservationCode: resCode,
          flatNumber: fNum,
          unitsLabel: fNum,
          checkinDate,
          checkoutDate,
          eligibilityReason,
          eligibilityLabel: `${eligibilityLabel} • Acompanhante`
        });
      }
    }
  }

  // 5. Deduplicação por telefone limpo (mesclando múltiplos flats em unitsLabel)
  const byPhone = new Map();
  for (const item of rawEligible) {
    const existing = byPhone.get(item.phone);
    if (!existing) {
      byPhone.set(item.phone, {
        ...item,
        guestKey: `phone_${item.phone}`,
        flatNumbers: item.flatNumber ? [item.flatNumber] : [],
        reservationIds: item.reservationId !== null ? [item.reservationId] : [],
        reservationCodes: item.reservationCode ? [item.reservationCode] : []
      });
    } else {
      if (item.flatNumber && !existing.flatNumbers.includes(item.flatNumber)) {
        existing.flatNumbers.push(item.flatNumber);
      }
      if (item.reservationId !== null && !existing.reservationIds.includes(item.reservationId)) {
        existing.reservationIds.push(item.reservationId);
      }
      if (item.reservationCode && !existing.reservationCodes.includes(item.reservationCode)) {
        existing.reservationCodes.push(item.reservationCode);
      }
      // Prioriza titular sobre acompanhante caso o mesmo número apareça nos dois
      if (existing.isCompanion && !item.isCompanion) {
        existing.isCompanion = false;
        existing.role = "titular";
        existing.name = item.name;
        existing.firstName = item.firstName;
        existing.fullName = item.fullName;
      }
    }
  }

  const recipients = Array.from(byPhone.values())
    .map((rec) => {
      const sortedFlats = [...rec.flatNumbers].sort(
        (a, b) => Number(a) - Number(b) || String(a).localeCompare(String(b), "pt-BR")
      );
      return {
        ...rec,
        flatNumbers: sortedFlats,
        flatNumber: sortedFlats[0] || rec.flatNumber || "",
        unitsLabel: sortedFlats.length > 0 ? sortedFlats.join(", ") : rec.flatNumber || ""
      };
    })
    .sort((a, b) => {
      const flatDiff = (Number(a.flatNumber) || 9999) - (Number(b.flatNumber) || 9999);
      if (flatDiff !== 0) return flatDiff;
      if (a.isCompanion !== b.isCompanion) return a.isCompanion ? 1 : -1;
      return String(a.name).localeCompare(String(b.name), "pt-BR");
    });

  return {
    recipients,
    excluded,
    evaluatedAt: nowInfo.iso,
    todayStr,
    currentTimeBr: nowInfo.timeStr,
    stats: {
      totalRecipients: recipients.length,
      titularesCount: recipients.filter((r) => !r.isCompanion).length,
      companionsCount: recipients.filter((r) => r.isCompanion).length,
      flatsCount: eligibleFlatSet.size,
      excludedCount: excluded.length,
      excludedCheckoutCount: excluded.filter((e) => e.reason === "checkout_informado").length,
      excludedB2bCount: excluded.filter((e) => e.reason === "bloqueado_b2b_ou_solicitante").length
    }
  };
}

export function resolvePowerRecoveryRecipients(db, incident, options = {}) {
  if (!incident) {
    return { recipients: [], skippedCheckedOut: [], totalNotifiedOnOutage: 0 };
  }
  const nowInfo = getBrasiliaDateTimeInfo(options.nowMs ?? Date.now());
  const todayStr = nowInfo.dateStr;

  // Fonte 1: campanha real de broadcast da queda (somente quem efetivamente recebeu status === "sent")
  let sourceList = [];
  let hasRealCampaignRecord = false;
  if (incident.outageBroadcastCampaignId && Array.isArray(db?.broadcastCampaigns)) {
    const camp = db.broadcastCampaigns.find((c) => c && c.id === incident.outageBroadcastCampaignId);
    if (camp && Array.isArray(camp.recipients)) {
      hasRealCampaignRecord = true;
      sourceList = camp.recipients.filter((r) => r && r.status === "sent");
    }
  }
  // #INS-083: Só utiliza snapshot de notificados quando NÃO existe campanha real vinculada (ex.: dryRun/manual).
  // Se a campanha real existiu mas 0 destinatários receberam status === "sent", NÃO dispara aviso falso de restabelecimento.
  if (!hasRealCampaignRecord && sourceList.length === 0 && Array.isArray(incident.notifiedRecipients)) {
    sourceList = incident.notifiedRecipients;
  }

  const reservations = Array.isArray(db?.reservations) ? db.reservations : [];
  const recipients = [];
  const skippedCheckedOut = [];
  const seenPhones = new Set();

  for (const item of sourceList) {
    const cleanPhone = cleanWhatsAppPhone(item.phone || "");
    if (!cleanPhone || cleanPhone.length < 10 || seenPhones.has(cleanPhone)) continue;

    // Revalida se todas as reservas vinculadas a este destinatário já deram check-out no intervalo
    const linkedCodes = Array.isArray(item.reservationCodes) && item.reservationCodes.length > 0
      ? item.reservationCodes
      : item.reservationCode
        ? [item.reservationCode]
        : [];
    const linkedIds = Array.isArray(item.reservationIds) && item.reservationIds.length > 0
      ? item.reservationIds
      : item.reservationId !== null && item.reservationId !== undefined
        ? [item.reservationId]
        : [];

    const matchedReservations = reservations.filter((r) => {
      if (!r) return false;
      const byId = linkedIds.some((id) => String(r.id) === String(id));
      const byCode = linkedCodes.some((code) => String(r.code || r.reservationCode) === String(code));
      return byId || byCode;
    });

    if (matchedReservations.length > 0) {
      const stillActiveReservations = matchedReservations.filter((r) => {
        const st = String(r.status || "").toLowerCase().trim();
        if (INACTIVE_RESERVATION_STATUSES.has(st)) return false;
        if (String(r.checkoutDate || "").slice(0, 10) < todayStr) return false;
        if (isReservationOrFlatCheckedOut(db, r)) return false;
        return true;
      });
      if (stillActiveReservations.length === 0) {
        skippedCheckedOut.push({
          phone: cleanPhone,
          name: item.name || "Hóspede",
          flatNumber: item.flatNumber || "",
          reason: "checkout_durante_queda"
        });
        continue;
      }
    }

    seenPhones.add(cleanPhone);
    recipients.push({
      ...item,
      phone: cleanPhone,
      formattedPhone: item.formattedPhone || formatPhoneDisplayBr(cleanPhone)
    });
  }

  return {
    recipients,
    skippedCheckedOut,
    totalNotifiedOnOutage: sourceList.length
  };
}

// ══════════════════════════════════════════════════════════════════════════════
// 4. RENDERIZAÇÃO DOS TEMPLATES COM VARIÁVEIS DE ENERGIA & CLIMA
// ══════════════════════════════════════════════════════════════════════════════

export function renderPowerOutageTemplate(templateText, recipient = {}, meta = {}) {
  if (!templateText) return "";
  const nowInfo = getBrasiliaDateTimeInfo(meta.nowMs ?? Date.now());
  const firstName = toTitleCasePtBr(
    String(recipient.firstName || (recipient.name || "Hóspede").split(/\s+/)[0] || "Hóspede")
  );
  const fullName = String(recipient.fullName || recipient.name || "Hóspede").trim();
  const unit = String(recipient.unitsLabel || recipient.flatNumber || "509").trim();
  const checkinBr = formatDateBr(recipient.checkinDate || nowInfo.dateStr);
  const checkoutBr = formatDateBr(recipient.checkoutDate || nowInfo.dateStr);
  const condicaoClima = String(meta.conditionLabel || "Monitorado em tempo real").trim();
  const duracaoQueda = String(meta.durationLabel || formatDurationBr(meta.durationMs || 0)).trim();

  const replacements = {
    "{{primeiro_nome}}": firstName,
    "{{nome_completo}}": fullName,
    "{{unidade}}": unit,
    "{{quarto}}": unit,
    "{{data_checkin}}": checkinBr,
    "{{data_checkout}}": checkoutBr,
    "{{hora_atual}}": nowInfo.timeStr,
    "{{condicao_clima}}": condicaoClima,
    "{{duracao_queda}}": duracaoQueda
  };

  let out = String(templateText);
  for (const [token, val] of Object.entries(replacements)) {
    if (out.includes(token)) {
      out = out.split(token).join(val);
    }
  }
  return out;
}

// ══════════════════════════════════════════════════════════════════════════════
// 5. CONTEXTO AO VIVO PARA A IA SOFIA (WHATSAPP)
// ══════════════════════════════════════════════════════════════════════════════

export function buildSofiaPowerOutageContext(db, nowMs = Date.now()) {
  if (!db?.powerOutageState) return null;
  const st = db.powerOutageState;
  const incidents = Array.isArray(db.powerOutageIncidents) ? db.powerOutageIncidents : [];
  const activeIncident = st.activeIncidentId
    ? incidents.find((i) => i && i.id === st.activeIncidentId)
    : null;

  if (st.status === "outage_active" || st.status === "recovery_pending_debounce") {
    const startedIso = activeIncident?.startedAt || st.lastOutageStartedAt || null;
    const startedInfo = startedIso ? getBrasiliaDateTimeInfo(startedIso) : null;
    const durationLabel = startedIso ? formatDurationBr(Math.max(0, nowMs - new Date(startedIso).getTime())) : null;
    const isStorm = Boolean(activeIncident?.isStormMode || st.lastWeatherSnapshot?.isStormActive);
    const weatherLabel =
      activeIncident?.weatherSnapshot?.conditionLabel ||
      st.lastWeatherSnapshot?.conditionLabel ||
      null;

    return {
      falta_energia_geral_ativa: true,
      inicio_horario_brasilia: startedInfo ? `${startedInfo.dateStr} ${startedInfo.timeStr}` : null,
      duracao_estimada: durationLabel,
      causa_temporal_campos: isStorm,
      resumo_clima: weatherLabel,
      gerador_areas_comuns:
        "Corredores, elevadores e recepção do Edifício Soho seguem funcionando normalmente pois são atendidos pelo gerador de emergência do condomínio.",
      orientacao_atendimento:
        "Tranquilize o hóspede imediatamente explicando que há uma falta de energia geral na rede externa da cidade" +
        (isStorm ? " causada pelo temporal que atinge Campos dos Goytacazes neste momento" : "") +
        ", afetando todos os apartamentos (não é defeito isolado no flat dele). Explique que corredores, elevadores e recepção estão no gerador do condomínio e informe que enviaremos aviso no WhatsApp assim que a energia for restabelecida. NÃO abra chamado de manutenção individual para falta de luz comum durante esta queda geral (exceto se o hóspede relatar faísca, fumaça, cheiro de queimado ou choque elétrico)."
    };
  }

  // Até 30 min após restabelecimento: útil para a Sofia detectar disjuntor desarmado em flat isolado
  if (st.lastRestoredAt) {
    const restoredMs = new Date(st.lastRestoredAt).getTime();
    if (Number.isFinite(restoredMs) && nowMs - restoredMs <= 30 * 60 * 1000) {
      const restoredInfo = getBrasiliaDateTimeInfo(restoredMs);
      return {
        falta_energia_geral_ativa: false,
        energia_recem_restabelecida: true,
        restabelecida_as_brasilia: restoredInfo.timeStr,
        orientacao_atendimento:
          `A energia geral do prédio já foi restabelecida às ${restoredInfo.timeStr}. Se o hóspede relatar que o flat dele CONTINUA sem energia após esse horário, trata-se de um caso isolado (ex: disjuntor desarmado) — acione abrir_chamado_manutencao normalmente.`
      };
    }
  }

  return null;
}

// ══════════════════════════════════════════════════════════════════════════════
// 6. CONTROLADOR DA MÁQUINA DE ESTADOS, POLLING TUYA, WEBHOOK E DISPAROS
// ══════════════════════════════════════════════════════════════════════════════

export function createPowerOutageController({
  getDb,
  saveDatabase,
  startEmergencyBroadcast,
  notifyAdminWhatsApp,
  createNotification,
  logAuditEvent,
  isDatabaseReady = () => true,
  fetchImpl = globalThis.fetch
}) {
  let pollTimer = null;
  let isPollingNow = false;

  const persist = (reason = "power_outage_update") => {
    try {
      if (typeof saveDatabase === "function") saveDatabase(reason);
    } catch (err) {
      console.warn("[PowerOutage] Falha ao salvar banco:", err?.message);
    }
  };

  const emitAdminAlert = (message, triggerEvent = "power_outage_admin_alert") => {
    try {
      const db = getDb();
      if (db?.powerOutageConfig?.notifyAdminOnEvents === false) return;
      if (typeof notifyAdminWhatsApp === "function") {
        notifyAdminWhatsApp(message, triggerEvent);
      }
    } catch (err) {
      console.warn("[PowerOutage] Erro ao notificar admin no WhatsApp:", err?.message);
    }
  };

  const emitPanelNotification = (payload) => {
    try {
      if (typeof createNotification === "function") {
        createNotification(payload);
      }
    } catch (err) {
      console.warn("[PowerOutage] Erro ao criar notificação no painel:", err?.message);
    }
  };

  const emitAudit = (action, details) => {
    try {
      if (typeof logAuditEvent === "function") {
        logAuditEvent({ action, ...details });
      }
    } catch (_) {}
  };

  async function activateOutage({
    source = "tuya_auto",
    weatherMode = "auto", // auto | storm | normal
    dryRunOverride = undefined,
    triggeredBy = "Monitor Automático de Energia",
    nowMs = Date.now()
  } = {}) {
    const db = getDb();
    ensurePowerOutageCollections(db);
    const cfg = db.powerOutageConfig;
    const state = db.powerOutageState;

    // Evita abrir segundo incidente duplicado se já há queda ativa
    if (state.status === "outage_active" && state.activeIncidentId) {
      const existing = db.powerOutageIncidents.find((i) => i && i.id === state.activeIncidentId) || null;
      return { ok: true, alreadyActive: true, incident: existing };
    }

    const nowInfo = getBrasiliaDateTimeInfo(nowMs);
    const dryRun = dryRunOverride !== undefined ? Boolean(dryRunOverride) : Boolean(cfg.dryRunMode);

    // 1. Consulta clima ao vivo em Campos dos Goytacazes
    let weatherSnapshot = null;
    if (cfg.weatherStormEnabled !== false || weatherMode === "auto") {
      weatherSnapshot = await evaluateCamposStormCondition({ fetchImpl });
      state.lastWeatherSnapshot = weatherSnapshot;
    }

    const isStormMode =
      weatherMode === "storm"
        ? true
        : weatherMode === "normal"
          ? false
          : Boolean(cfg.weatherStormEnabled !== false && weatherSnapshot?.isStormActive);

    const templateKey = isStormMode ? "outageStorm" : "outageNormal";
    const rawTemplate =
      String(cfg.templates?.[templateKey] || "").trim() || DEFAULT_POWER_OUTAGE_TEMPLATES[templateKey];

    // Pre-preenche variáveis globais do incidente mantendo {{primeiro_nome}} e {{unidade}} para o Broadcast
    const preparedTemplate = rawTemplate
      .split("{{hora_atual}}")
      .join(nowInfo.timeStr)
      .split("{{condicao_clima}}")
      .join(weatherSnapshot?.conditionLabel || (isStormMode ? "Temporal" : "Normal"))
      .split("{{duracao_queda}}")
      .join("0 min");

    // 2. Resolve público-alvo elegível no instante exato da queda
    const audience = resolvePowerOutageRecipients(db, { nowMs });

    const incidentId = `pwr_${nowMs}_${Math.random().toString(36).slice(2, 6)}`;
    const incident = {
      id: incidentId,
      status: "active",
      source,
      triggeredBy,
      dryRun,
      startedAt: nowInfo.iso,
      startedTimeBr: nowInfo.timeStr,
      restoredAt: null,
      restoredTimeBr: null,
      durationMs: null,
      durationLabel: null,
      weatherMode,
      isStormMode,
      weatherSnapshot,
      eligibleCount: audience.recipients.length,
      eligibleFlatsCount: audience.stats.flatsCount,
      excludedCount: audience.stats.excludedCount,
      outageBroadcastCampaignId: null,
      recoveryBroadcastCampaignId: null,
      notifiedRecipients: audience.recipients.map((r) => ({
        guestKey: r.guestKey,
        phone: r.phone,
        formattedPhone: r.formattedPhone,
        name: r.name,
        firstName: r.firstName,
        fullName: r.fullName,
        role: r.role,
        isCompanion: r.isCompanion,
        reservationId: r.reservationId,
        reservationCode: r.reservationCode,
        reservationIds: r.reservationIds,
        reservationCodes: r.reservationCodes,
        flatNumber: r.flatNumber,
        unitsLabel: r.unitsLabel,
        checkinDate: r.checkinDate,
        checkoutDate: r.checkoutDate
      })),
      createdAt: nowInfo.iso,
      updatedAt: nowInfo.iso
    };

    // 3. Dispara Broadcast Prioritário (exceto em dryRun ou se 0 destinatários)
    let campaign = null;
    if (!dryRun && audience.recipients.length > 0 && typeof startEmergencyBroadcast === "function") {
      campaign = startEmergencyBroadcast({
        name: `⚡ Falta de Energia ${isStormMode ? "(Temporal) " : ""}• ${nowInfo.dateStr.split("-").reverse().join("/")} ${nowInfo.timeStr}`,
        messageTemplate: preparedTemplate,
        recipients: audience.recipients,
        minDelaySeconds: Math.max(1, Number(cfg.minDelaySeconds) || 1),
        maxDelaySeconds: Math.max(1, Number(cfg.maxDelaySeconds) || 3),
        createdBy: triggeredBy,
        category: "power_outage",
        incidentId,
        triggerSource: source
      });
      if (campaign?.id) {
        incident.outageBroadcastCampaignId = campaign.id;
      }
    }

    // 4. Atualiza estado persistente
    state.status = "outage_active";
    state.activeIncidentId = incidentId;
    state.offlineSince = state.offlineSince || nowInfo.iso;
    state.onlineStableSince = null;
    state.lastOutageStartedAt = nowInfo.iso;
    state.internetSuspectedDown = false;

    db.powerOutageIncidents.unshift(incident);
    if (db.powerOutageIncidents.length > 50) {
      db.powerOutageIncidents = db.powerOutageIncidents.slice(0, 50);
    }

    persist("power_outage_activated");

    // 5. Notificações operacionais (Painel + WhatsApp do Administrador)
    const origemLabel =
      source === "tuya_auto"
        ? "Tomada Inteligente Tuya (Automático)"
        : source === "webhook"
          ? "Webhook Externo"
          : `Acionamento Manual (${triggeredBy})`;

    emitPanelNotification({
      type: "power_outage",
      category: "maintenance",
      severity: "critical",
      title: `${dryRun ? "[SIMULAÇÃO] " : ""}⚡ Falta de Energia Geral Detectada`,
      message: `${origemLabel} • ${audience.recipients.length} hóspede(s) em ${audience.stats.flatsCount} flat(s) ${dryRun ? "seriam notificados (Dry-Run)" : "na fila de aviso WhatsApp"}${isStormMode ? " • ⛈️ Temporal em Campos" : ""}.`
    });

    const adminMsg = [
      `${dryRun ? "🧪 *[SIMULAÇÃO — MODO DRY-RUN]*\n" : ""}⚡ *FALTA DE ENERGIA GERAL DETECTADA — CORPFLATS*`,
      ``,
      `• *Origem:* ${origemLabel}`,
      `• *Horário:* ${nowInfo.timeStr} (Brasília)`,
      `• *Clima Campos:* ${weatherSnapshot?.conditionLabel || "N/A"}${isStormMode ? " ⛈️ *(Modo Temporal ATIVADO)*" : " *(Texto padrão neutro)*"}`,
      `• *Hóspedes elegíveis:* ${audience.recipients.length} contato(s) em ${audience.stats.flatsCount} flat(s)${audience.stats.excludedCount > 0 ? ` (${audience.stats.excludedCount} excluído(s): check-out/B2B)` : ""}`,
      dryRun
        ? `• *Status:* Modo Simulação ativo — *nenhuma mensagem foi enviada aos hóspedes*.`
        : audience.recipients.length > 0
          ? `• *Broadcast:* Disparo prioritário iniciado agora (${cfg.minDelaySeconds}–${cfg.maxDelaySeconds}s). A IA Sofia já foi informada da queda geral.`
          : `• *Broadcast:* Nenhum hóspede elegível no momento. A IA Sofia já foi informada da queda geral.`
    ].join("\n");

    emitAdminAlert(adminMsg, "power_outage_started_admin");
    emitAudit("POWER_OUTAGE_ACTIVATED", {
      incidentId,
      source,
      isStormMode,
      dryRun,
      recipientsCount: audience.recipients.length
    });

    return { ok: true, incident, campaign, audience, weatherSnapshot };
  }

  async function completeRecovery({
    source = "tuya_auto",
    sendBroadcast = true,
    triggeredBy = "Monitor Automático de Energia",
    dryRunOverride = undefined,
    nowMs = Date.now()
  } = {}) {
    const db = getDb();
    ensurePowerOutageCollections(db);
    const cfg = db.powerOutageConfig;
    const state = db.powerOutageState;
    const nowInfo = getBrasiliaDateTimeInfo(nowMs);

    const incident = state.activeIncidentId
      ? db.powerOutageIncidents.find((i) => i && i.id === state.activeIncidentId)
      : db.powerOutageIncidents.find((i) => i && i.status === "active") || null;

    if (!incident && state.status === "normal") {
      return { ok: true, alreadyNormal: true };
    }

    const dryRun =
      dryRunOverride !== undefined
        ? Boolean(dryRunOverride)
        : incident?.dryRun !== undefined
          ? Boolean(incident.dryRun)
          : Boolean(cfg.dryRunMode);

    const startedMs = incident?.startedAt ? new Date(incident.startedAt).getTime() : nowMs;
    const durationMs = Math.max(0, nowMs - (Number.isFinite(startedMs) ? startedMs : nowMs));
    const durationLabel = formatDurationBr(durationMs);

    const recoveryAudience = incident
      ? resolvePowerRecoveryRecipients(db, incident, { nowMs })
      : { recipients: [], skippedCheckedOut: [], totalNotifiedOnOutage: 0 };

    const rawTemplate = String(cfg.templates?.restored || "").trim() || DEFAULT_POWER_OUTAGE_TEMPLATES.restored;
    const preparedTemplate = rawTemplate
      .split("{{hora_atual}}")
      .join(nowInfo.timeStr)
      .split("{{duracao_queda}}")
      .join(durationLabel)
      .split("{{condicao_clima}}")
      .join(state.lastWeatherSnapshot?.conditionLabel || "Normal");

    let campaign = null;
    if (
      sendBroadcast &&
      !dryRun &&
      recoveryAudience.recipients.length > 0 &&
      typeof startEmergencyBroadcast === "function"
    ) {
      campaign = startEmergencyBroadcast({
        name: `✅ Energia Restabelecida • ${nowInfo.dateStr.split("-").reverse().join("/")} ${nowInfo.timeStr}`,
        messageTemplate: preparedTemplate,
        recipients: recoveryAudience.recipients,
        minDelaySeconds: Math.max(1, Number(cfg.minDelaySeconds) || 1),
        maxDelaySeconds: Math.max(1, Number(cfg.maxDelaySeconds) || 3),
        createdBy: triggeredBy,
        category: "power_restored",
        incidentId: incident?.id || null,
        triggerSource: source
      });
    }

    if (incident) {
      incident.status = "resolved";
      incident.restoredAt = nowInfo.iso;
      incident.restoredTimeBr = nowInfo.timeStr;
      incident.restoredBy = triggeredBy;
      incident.restoredSource = source;
      incident.durationMs = durationMs;
      incident.durationLabel = durationLabel;
      incident.recoveryRecipientsCount = recoveryAudience.recipients.length;
      incident.recoverySkippedCheckedOutCount = recoveryAudience.skippedCheckedOut.length;
      if (campaign?.id) {
        incident.recoveryBroadcastCampaignId = campaign.id;
      }
      incident.updatedAt = nowInfo.iso;
    }

    state.status = "normal";
    state.activeIncidentId = null;
    state.offlineSince = null;
    state.onlineStableSince = null;
    state.lastRestoredAt = nowInfo.iso;
    state.internetSuspectedDown = false;
    state.internetAlertSentForCurrentDrop = false;

    persist("power_outage_restored");

    emitPanelNotification({
      type: "power_restored",
      category: "maintenance",
      severity: "info",
      title: `${dryRun ? "[SIMULAÇÃO] " : ""}✅ Energia Restabelecida no Edifício Soho`,
      message: `Queda durou ${durationLabel}. ${sendBroadcast ? `${recoveryAudience.recipients.length} hóspede(s) ${dryRun ? "seriam avisados (Dry-Run)" : "na fila de aviso de restabelecimento"}` : "Encerrado sem broadcast"}.`
    });

    const adminMsg = [
      `${dryRun ? "🧪 *[SIMULAÇÃO — MODO DRY-RUN]*\n" : ""}✅ *ENERGIA RESTABELECIDA — CORPFLATS*`,
      ``,
      `• *Horário da volta:* ${nowInfo.timeStr} (Brasília)`,
      `• *Duração total:* ${durationLabel}`,
      `• *Aviso de restabelecimento:* ${
        !sendBroadcast
          ? "Desativado manualmente"
          : dryRun
            ? `Modo Simulação (${recoveryAudience.recipients.length} contato(s) seriam avisados)`
            : `${recoveryAudience.recipients.length} hóspede(s) notificados${recoveryAudience.skippedCheckedOut.length > 0 ? ` (${recoveryAudience.skippedCheckedOut.length} excluído(s) por check-out no intervalo)` : ""}`
      }`,
      `• *IA Sofia:* Retomou operação normal (alertará manutenção caso algum flat siga sem luz).`
    ].join("\n");

    emitAdminAlert(adminMsg, "power_outage_restored_admin");
    emitAudit("POWER_OUTAGE_RESTORED", {
      incidentId: incident?.id || null,
      source,
      durationMs,
      dryRun,
      recoveryRecipientsCount: recoveryAudience.recipients.length
    });

    return { ok: true, incident, campaign, recoveryAudience };
  }

  function cancelActiveOutage({ triggeredBy = "Administrador", reason = "Cancelado manualmente no painel", nowMs = Date.now() } = {}) {
    const db = getDb();
    ensurePowerOutageCollections(db);
    const state = db.powerOutageState;
    const nowInfo = getBrasiliaDateTimeInfo(nowMs);

    const incident = state.activeIncidentId
      ? db.powerOutageIncidents.find((i) => i && i.id === state.activeIncidentId)
      : null;

    if (incident && incident.status === "active") {
      incident.status = "cancelled";
      incident.cancelledAt = nowInfo.iso;
      incident.cancelledBy = triggeredBy;
      incident.cancelReason = reason;
      incident.updatedAt = nowInfo.iso;
    }

    state.status = "normal";
    state.activeIncidentId = null;
    state.offlineSince = null;
    state.onlineStableSince = null;
    state.internetSuspectedDown = false;
    state.internetAlertSentForCurrentDrop = false;

    persist("power_outage_cancelled");
    emitAudit("POWER_OUTAGE_CANCELLED", { incidentId: incident?.id || null, triggeredBy, reason });
    return { ok: true, incident };
  }

  async function processSensorReading({
    primaryOnline,
    primaryName = "",
    referenceOnline = null,
    referenceName = "",
    source = "tuya_auto",
    immediate = false,
    nowMs = Date.now()
  }) {
    const db = getDb();
    ensurePowerOutageCollections(db);
    const cfg = db.powerOutageConfig;
    const state = db.powerOutageState;
    const nowIso = new Date(nowMs).toISOString();

    state.sensorStatus = {
      primaryOnline: typeof primaryOnline === "boolean" ? primaryOnline : state.sensorStatus.primaryOnline,
      primaryName: primaryName || state.sensorStatus.primaryName || cfg.tuya?.primaryDeviceName || "",
      referenceOnline:
        typeof referenceOnline === "boolean"
          ? referenceOnline
          : referenceOnline === null
            ? null
            : state.sensorStatus.referenceOnline,
      referenceName: referenceName || state.sensorStatus.referenceName || cfg.tuya?.referenceDeviceName || "",
      source,
      updatedAt: nowIso
    };

    // 1. Proteção contra queda de internet usando 2ª tomada de referência no gerador/nobreak
    if (primaryOnline === false && referenceOnline === false) {
      const wasAlreadyFlagged = Boolean(state.internetSuspectedDown);
      state.internetSuspectedDown = true;
      // Se estava apenas em debounce de queda, cancela para não disparar falso alarme
      if (state.status === "outage_pending_debounce") {
        state.status = "normal";
        state.offlineSince = null;
      }
      if (!wasAlreadyFlagged && cfg.notifyAdminOnInternetDrop !== false && !state.internetAlertSentForCurrentDrop) {
        state.internetAlertSentForCurrentDrop = true;
        emitAdminAlert(
          `🌐 *Alerta Técnico — Suspeita de Queda de Internet (NÃO é falta de energia)*\n\n` +
            `Ambas as tomadas Tuya (Principal + Referência no Gerador) ficaram *offline* simultaneamente. ` +
            `Por segurança, o disparo de falta de energia para os hóspedes foi *bloqueado automaticamente*.`,
          "power_monitor_internet_drop_admin"
        );
      }
      persist("power_monitor_internet_drop");
      return { ok: true, action: "internet_suspected_down", state: state.status };
    }

    if (primaryOnline === true || referenceOnline === true) {
      state.internetSuspectedDown = false;
      state.internetAlertSentForCurrentDrop = false;
    }

    const outageDebounceMs = immediate ? 0 : Math.max(0, Number(cfg.outageDebounceSeconds ?? 120)) * 1000;
    const recoveryDebounceMs = immediate ? 0 : Math.max(0, Number(cfg.recoveryDebounceSeconds ?? 120)) * 1000;

    // 2. Transições da Máquina de Estados
    if (state.status === "normal") {
      if (primaryOnline === false) {
        state.offlineSince = nowIso;
        if (outageDebounceMs <= 0) {
          return await activateOutage({ source, weatherMode: "auto", nowMs });
        }
        state.status = "outage_pending_debounce";
        persist("power_outage_debounce_started");
        return { ok: true, action: "outage_debounce_started", state: state.status };
      }
      // #INS-083: Evita forçar saveDatabase() de >8MB a cada 30s (2.880x/dia) quando o sensor permanece normal sem transição.
      // Persiste o heartbeat no máximo 1 vez a cada 15 minutos ou em testes/mudança real de leitura.
      const HEARTBEAT_PERSIST_MIN_INTERVAL_MS = 15 * 60 * 1000;
      const lastPersistedMs = Number(state._lastHeartbeatPersistedMs || 0);
      if (!lastPersistedMs || (nowMs - lastPersistedMs) >= HEARTBEAT_PERSIST_MIN_INTERVAL_MS) {
        state._lastHeartbeatPersistedMs = nowMs;
        persist("power_sensor_heartbeat");
      }
      return { ok: true, action: "still_normal", state: state.status };
    }

    if (state.status === "outage_pending_debounce") {
      if (primaryOnline === true) {
        // Piscão rápido — voltou antes do debounce!
        state.status = "normal";
        state.offlineSince = null;
        persist("power_outage_flicker_ignored");
        return { ok: true, action: "flicker_ignored", state: state.status };
      }
      const offlineSinceMs = state.offlineSince ? new Date(state.offlineSince).getTime() : nowMs;
      if (nowMs - offlineSinceMs >= outageDebounceMs) {
        return await activateOutage({ source, weatherMode: "auto", nowMs });
      }
      return {
        ok: true,
        action: "outage_debounce_waiting",
        remainingSeconds: Math.max(0, Math.ceil((outageDebounceMs - (nowMs - offlineSinceMs)) / 1000)),
        state: state.status
      };
    }

    if (state.status === "outage_active") {
      if (primaryOnline === true) {
        state.onlineStableSince = nowIso;
        if (recoveryDebounceMs <= 0) {
          return await completeRecovery({ source, sendBroadcast: true, nowMs });
        }
        state.status = "recovery_pending_debounce";
        persist("power_recovery_debounce_started");
        return { ok: true, action: "recovery_debounce_started", state: state.status };
      }
      return { ok: true, action: "still_outage_active", state: state.status };
    }

    if (state.status === "recovery_pending_debounce") {
      if (primaryOnline === false) {
        // Voltou a cair antes de estabilizar!
        state.status = "outage_active";
        state.onlineStableSince = null;
        persist("power_recovery_relapsed");
        return { ok: true, action: "recovery_relapsed_to_outage", state: state.status };
      }
      const stableSinceMs = state.onlineStableSince ? new Date(state.onlineStableSince).getTime() : nowMs;
      if (nowMs - stableSinceMs >= recoveryDebounceMs) {
        return await completeRecovery({ source, sendBroadcast: true, nowMs });
      }
      return {
        ok: true,
        action: "recovery_debounce_waiting",
        remainingSeconds: Math.max(0, Math.ceil((recoveryDebounceMs - (nowMs - stableSinceMs)) / 1000)),
        state: state.status
      };
    }

    return { ok: true, action: "noop", state: state.status };
  }

  async function pollTuyaOnce({ force = false, nowMs = Date.now() } = {}) {
    if (isPollingNow && !force) return { ok: false, skipped: true, reason: "already_polling" };
    const db = getDb();
    ensurePowerOutageCollections(db);
    const cfg = db.powerOutageConfig;
    const state = db.powerOutageState;

    if (!force && !cfg.enabled) {
      return { ok: false, skipped: true, reason: "monitor_disabled" };
    }
    const tuya = cfg.tuya || {};
    if (!tuya.accessId || !tuya.accessSecret || !tuya.primaryDeviceId) {
      return { ok: false, skipped: true, reason: "tuya_not_configured" };
    }

    isPollingNow = true;
    try {
      const primaryRes = await fetchTuyaDeviceStatus(tuya, tuya.primaryDeviceId, { fetchImpl });
      state.lastPollAt = new Date(nowMs).toISOString();

      if (!primaryRes.ok) {
        state.lastPollError = primaryRes.error || "Erro ao consultar Tuya Cloud.";
        persist("power_tuya_poll_error");
        return { ok: false, error: state.lastPollError };
      }

      if (primaryRes.name && primaryRes.name !== cfg.tuya.primaryDeviceName) {
        cfg.tuya.primaryDeviceName = primaryRes.name;
      }

      let refOnline = null;
      let refName = "";
      if (tuya.referenceDeviceId) {
        const refRes = await fetchTuyaDeviceStatus(tuya, tuya.referenceDeviceId, { fetchImpl });
        if (refRes.ok) {
          refOnline = refRes.online;
          refName = refRes.name || "";
          if (refName && refName !== cfg.tuya.referenceDeviceName) {
            cfg.tuya.referenceDeviceName = refName;
          }
        }
      }

      state.lastPollError = null;
      const transition = await processSensorReading({
        primaryOnline: primaryRes.online,
        primaryName: primaryRes.name,
        referenceOnline: refOnline,
        referenceName: refName,
        source: "tuya_auto",
        nowMs
      });

      return { ok: true, primary: primaryRes, referenceOnline: refOnline, transition };
    } finally {
      isPollingNow = false;
    }
  }

  async function handleWebhook({ event, immediate = false, source = "webhook", deviceName = "", nowMs = Date.now() } = {}) {
    const db = getDb();
    ensurePowerOutageCollections(db);
    const normEvent = String(event || "").toLowerCase().trim();

    if (["power_lost", "offline", "outage", "down", "disconnected"].includes(normEvent)) {
      return await processSensorReading({
        primaryOnline: false,
        primaryName: deviceName || "Sensor Webhook",
        referenceOnline: null,
        source,
        immediate: Boolean(immediate),
        nowMs
      });
    }

    if (["power_restored", "online", "restored", "up", "connected"].includes(normEvent)) {
      return await processSensorReading({
        primaryOnline: true,
        primaryName: deviceName || "Sensor Webhook",
        referenceOnline: null,
        source,
        immediate: Boolean(immediate),
        nowMs
      });
    }

    return {
      ok: false,
      error: "Evento inválido. Use event: 'power_lost' ou 'power_restored'."
    };
  }

  async function refreshWeatherNow() {
    const db = getDb();
    ensurePowerOutageCollections(db);
    const snap = await evaluateCamposStormCondition({ fetchImpl });
    db.powerOutageState.lastWeatherSnapshot = snap;
    persist("power_weather_refreshed");
    return snap;
  }

  function stopPolling() {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  }

  function startPolling() {
    stopPolling();
    const db = getDb();
    ensurePowerOutageCollections(db);
    const intervalSec = Math.max(15, Math.min(300, Number(db.powerOutageConfig?.pollIntervalSeconds) || 30));
    pollTimer = setInterval(() => {
      if (!isDatabaseReady()) return;
      const curDb = getDb();
      if (!curDb?.powerOutageConfig?.enabled) return;
      pollTuyaOnce({ force: false }).catch((err) => {
        console.warn("[PowerOutage Polling] Aviso:", err?.message || err);
      });
    }, intervalSec * 1000);
    if (typeof pollTimer.unref === "function") {
      pollTimer.unref();
    }
  }

  return {
    activateOutage,
    completeRecovery,
    cancelActiveOutage,
    processSensorReading,
    pollTuyaOnce,
    handleWebhook,
    refreshWeatherNow,
    startPolling,
    stopPolling,
    reschedulePolling: startPolling
  };
}
