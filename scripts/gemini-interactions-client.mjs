/**
 * Cliente unificado da Google Gemini Interactions API (v1beta • Api-Revision: 2026-05-20)
 *
 * Centraliza:
 * - Chamadas REST nativas para POST /v1beta/interactions (schema steps[])
 * - Normalização de modelos (upgrade automático de modelos 2.5 / 2.0 / 1.5, liberando 3.x flash-lite)
 * - Extração unificada de texto (steps[].model_output → content[].text, com fallback outputs[])
 * - Extração de function_call steps e conversão de ferramentas/JSON Schema (lowercase types)
 * - Conversão de payloads multimodais legados (contents[].parts[] → Content[] / Step[])
 * - Remoção estrita de parâmetros depreciados (temperature, top_p, top_k, thinkingBudget)
 * - Circuit breaker em memória para 429/402, AbortSignal e telemetria completa de tokens
 */

export const GEMINI_INTERACTIONS_ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/interactions";
export const GEMINI_API_REVISION = "2026-05-20";
export const GEMINI_INTERACTIONS_PROTOCOL = "Interactions API (v1beta)";

export const GEMINI_ULTRA_LITE_MODEL = "gemini-3.1-flash-lite";
export const GEMINI_LITE_MODEL = "gemini-3.5-flash-lite";
export const GEMINI_FLASH_MODEL = "gemini-3.8-flash";
export const GEMINI_ARGON_MODEL = "gemini-4-argon";
export const GEMINI_REASONING_MODEL = "gemini-3.8-flash";

const VALID_MEDIA_RESOLUTIONS = new Set(["low", "medium", "high", "ultra_high"]);

export function normalizeMediaResolution(raw) {
  const clean = String(raw || "").trim().toLowerCase();
  return VALID_MEDIA_RESOLUTIONS.has(clean) ? clean : null;
}

/**
 * Estima custo em USD de uma chamada Gemini (tabela oficial Standard Paid Tier).
 * Nota: gemini-3.8-flash dobra de preço em 2027-01-01 ($0.75/$3.75 -> $1.50/$7.50).
 */
export function estimateGeminiCallCostUsd(model, usage) {
  if (!usage || typeof usage !== "object") return 0;
  const m = String(model || "").toLowerCase();
  const isPost2026 = Date.now() >= Date.UTC(2027, 0, 1);

  let rates;
  if (m.includes("3.1-flash-lite")) {
    rates = { input: 0.25, cachedInput: 0.025, output: 1.50 };
  } else if (m.includes("flash-lite")) {
    rates = { input: 0.30, cachedInput: 0.03, output: 2.50 };
  } else if (m.includes("3.8-flash")) {
    rates = isPost2026
      ? { input: 1.50, cachedInput: 0.15, output: 7.50 }
      : { input: 0.75, cachedInput: 0.075, output: 3.75 };
  } else if (m.includes("3.6-flash")) {
    rates = { input: 1.50, cachedInput: 0.15, output: 7.50 };
  } else if (m.includes("gemini-4")) {
    rates = { input: 2.00, cachedInput: 0.20, output: 12.00 };
  } else {
    rates = { input: 0.75, cachedInput: 0.075, output: 3.75 };
  }

  const inputTokens = Math.max(0, Number(usage.inputTokens) || 0);
  const cachedTokens = Math.min(inputTokens, Math.max(0, Number(usage.cachedTokens) || 0));
  const uncachedInput = Math.max(0, inputTokens - cachedTokens);
  const outputTokens = Math.max(0, Number(usage.outputTokens) || 0);
  const thoughtTokens = Math.max(0, Number(usage.thoughtTokens) || 0);

  const usd =
    (uncachedInput * rates.input +
      cachedTokens * rates.cachedInput +
      (outputTokens + thoughtTokens) * rates.output) /
    1_000_000;
  return Number(usd.toFixed(6));
}

export const GEMINI_LITE_FALLBACK_CHAIN = [
  "gemini-3.5-flash-lite",
  "gemini-3.1-flash-lite"
];

export const GEMINI_FLASH_FALLBACK_CHAIN = [
  "gemini-3.8-flash",
  "gemini-3.5-flash-lite"
];

export const GEMINI_REASONING_FALLBACK_CHAIN = [
  "gemini-3.8-flash",
  "gemini-3.5-flash-lite"
];

// ── Circuit Breaker (Cooldown 429/402) & Telemetria Unificada ─────────────────
const _geminiCooldownMap = new Map();

function getApiKeyFingerprint(apiKey) {
  const k = String(apiKey || "").trim();
  if (!k) return "none";
  if (k.length <= 10) return `${k.slice(0, 3)}:${k.length}`;
  return `${k.slice(0, 6)}:${k.slice(-4)}:${k.length}`;
}

function getCooldownEntry(key) {
  const until = _geminiCooldownMap.get(key);
  if (!until) return 0;
  const remaining = until - Date.now();
  if (remaining <= 0) {
    _geminiCooldownMap.delete(key);
    return 0;
  }
  return remaining;
}

export function getGeminiCooldownRemainingMs(apiKey, model) {
  const fp = getApiKeyFingerprint(apiKey);
  const billingRem = getCooldownEntry(`${fp}:__billing__`);
  const modelRem = model ? getCooldownEntry(`${fp}:${model}`) : 0;
  return Math.max(billingRem, modelRem);
}

export function isGeminiModelCoolingDown(apiKey, model) {
  return getGeminiCooldownRemainingMs(apiKey, model) > 0;
}

export function clearGeminiCooldowns() {
  _geminiCooldownMap.clear();
}

// ── Trava Anti-Loop por Módulo (Rate Limiter Janela Móvel 1h / 24h) ──────────
// Protege a conta contra qualquer bug/loop futuro em background sem impactar operação normal.
export const GEMINI_MODULE_RATE_LIMITS = {
  b2b_vouchers: { maxPerHour: 25, maxPerDay: 80 },
  sofia_paused_vehicle_capture: { maxPerHour: 30, maxPerDay: 120 },
  sentiment_ai: { maxPerHour: 25, maxPerDay: 80 },
  maid_review_triage: { maxPerHour: 20, maxPerDay: 60 },
  reviews_highlights: { maxPerHour: 20, maxPerDay: 60 },
  nps_improvements: { maxPerHour: 20, maxPerDay: 60 },
  shopping_list: { maxPerHour: 30, maxPerDay: 100 },
  faq_suggestions: { maxPerHour: 30, maxPerDay: 100 },
  fiscal_nlu: { maxPerHour: 30, maxPerDay: 120 },
  precheckin_ocr: { maxPerHour: 60, maxPerDay: 250 },
  sofia_whatsapp: { maxPerHour: 120, maxPerDay: 600 },
  admin_copilot: { maxPerHour: 120, maxPerDay: 600 },
  ai_status_probe: { maxPerHour: 20, maxPerDay: 60 },
  __global__: { maxPerHour: 250, maxPerDay: 1000 }
};

const _geminiModuleCallTimestamps = new Map();
const _geminiRateGuardLogCooldown = new Map();

function pruneAndCountTimestamps(key, nowMs) {
  const arr = _geminiModuleCallTimestamps.get(key) || [];
  const dayCutoff = nowMs - 24 * 60 * 60 * 1000;
  const hourCutoff = nowMs - 60 * 60 * 1000;
  const pruned = arr.filter(ts => ts > dayCutoff);
  if (pruned.length !== arr.length) {
    _geminiModuleCallTimestamps.set(key, pruned);
  }
  let lastHour = 0;
  for (let i = pruned.length - 1; i >= 0; i--) {
    if (pruned[i] > hourCutoff) lastHour++;
    else break;
  }
  return { pruned, lastHour, lastDay: pruned.length };
}

export function checkGeminiModuleRateLimit(moduleName, { nowMs = Date.now(), record = false, enforceInTest = false } = {}) {
  if (process.env.NODE_ENV === "test" && !enforceInTest) {
    return { allowed: true };
  }
  const modKey = String(moduleName || "gemini_untagged").trim() || "gemini_untagged";
  const modRule = GEMINI_MODULE_RATE_LIMITS[modKey] || { maxPerHour: 60, maxPerDay: 250 };
  const globalRule = GEMINI_MODULE_RATE_LIMITS.__global__;

  const modStats = pruneAndCountTimestamps(modKey, nowMs);
  if (modStats.lastHour >= modRule.maxPerHour) {
    return {
      allowed: false,
      scope: "module_hour",
      module: modKey,
      count: modStats.lastHour,
      limit: modRule.maxPerHour,
      reason: `Trava anti-loop Gemini ativa para "${modKey}": ${modStats.lastHour}/${modRule.maxPerHour} chamadas na última hora.`
    };
  }
  if (modStats.lastDay >= modRule.maxPerDay) {
    return {
      allowed: false,
      scope: "module_day",
      module: modKey,
      count: modStats.lastDay,
      limit: modRule.maxPerDay,
      reason: `Trava anti-loop Gemini ativa para "${modKey}": ${modStats.lastDay}/${modRule.maxPerDay} chamadas nas últimas 24h.`
    };
  }

  const globalStats = pruneAndCountTimestamps("__global__", nowMs);
  if (globalStats.lastHour >= globalRule.maxPerHour) {
    return {
      allowed: false,
      scope: "global_hour",
      module: modKey,
      count: globalStats.lastHour,
      limit: globalRule.maxPerHour,
      reason: `Trava global anti-loop Gemini ativa: ${globalStats.lastHour}/${globalRule.maxPerHour} chamadas na última hora.`
    };
  }
  if (globalStats.lastDay >= globalRule.maxPerDay) {
    return {
      allowed: false,
      scope: "global_day",
      module: modKey,
      count: globalStats.lastDay,
      limit: globalRule.maxPerDay,
      reason: `Trava global anti-loop Gemini ativa: ${globalStats.lastDay}/${globalRule.maxPerDay} chamadas nas últimas 24h.`
    };
  }

  if (record) {
    modStats.pruned.push(nowMs);
    _geminiModuleCallTimestamps.set(modKey, modStats.pruned);
    globalStats.pruned.push(nowMs);
    _geminiModuleCallTimestamps.set("__global__", globalStats.pruned);
  }
  return { allowed: true };
}

export function resetGeminiModuleRateLimits() {
  _geminiModuleCallTimestamps.clear();
  _geminiRateGuardLogCooldown.clear();
}

export function getGeminiRateLimitStatus() {
  const nowMs = Date.now();
  const out = {};
  for (const [k, rule] of Object.entries(GEMINI_MODULE_RATE_LIMITS)) {
    const st = pruneAndCountTimestamps(k, nowMs);
    out[k] = {
      lastHour: st.lastHour,
      maxPerHour: rule.maxPerHour,
      lastDay: st.lastDay,
      maxPerDay: rule.maxPerDay
    };
  }
  return out;
}

function parseRetryAfterMs(headers, fallbackMs = 60000) {
  try {
    const raw = headers?.get?.("retry-after");
    if (!raw) return fallbackMs;
    const secs = Number(raw);
    if (Number.isFinite(secs) && secs > 0) {
      return Math.min(180000, Math.max(30000, Math.round(secs * 1000)));
    }
    const dateMs = Date.parse(raw);
    if (Number.isFinite(dateMs)) {
      const diff = dateMs - Date.now();
      if (diff > 0) return Math.min(180000, Math.max(30000, diff));
    }
  } catch {}
  return fallbackMs;
}

function createEmptyModuleTotals() {
  return {
    calls: 0,
    ok: 0,
    errors: 0,
    rateLimited429: 0,
    skippedByCooldown: 0,
    inputTokens: 0,
    cachedTokens: 0,
    outputTokens: 0,
    thoughtTokens: 0,
    totalTokens: 0,
    estimatedCostUsd: 0
  };
}

const _geminiTelemetry = {
  maxEntries: 40,
  recentCalls: [],
  totals: createEmptyModuleTotals(),
  totalsByModule: {},
  totalsByModel: {}
};

function accumulateTelemetryBucket(bucket, entry) {
  bucket.calls += 1;
  if (entry.ok) bucket.ok += 1;
  else bucket.errors += 1;
  if (entry.status === 429 && !entry.skippedByCooldown) bucket.rateLimited429 += 1;
  if (entry.skippedByCooldown) bucket.skippedByCooldown += 1;
  if (entry.usage && typeof entry.usage === "object") {
    bucket.inputTokens += Number(entry.usage.inputTokens) || 0;
    bucket.cachedTokens += Number(entry.usage.cachedTokens) || 0;
    bucket.outputTokens += Number(entry.usage.outputTokens) || 0;
    bucket.thoughtTokens += Number(entry.usage.thoughtTokens) || 0;
    bucket.totalTokens += Number(entry.usage.totalTokens) || 0;
  }
  if (Number.isFinite(Number(entry.estimatedCostUsd))) {
    bucket.estimatedCostUsd = Number((bucket.estimatedCostUsd + Number(entry.estimatedCostUsd)).toFixed(6));
  }
}

export function recordGeminiTelemetryCall({
  module = "gemini_untagged",
  model = "unknown",
  protocol = GEMINI_INTERACTIONS_PROTOCOL,
  ok = false,
  status = null,
  latencyMs = 0,
  error = null,
  keySource = null,
  skippedByCooldown = false,
  aborted = false,
  usage = null
} = {}) {
  const modName = String(module || "gemini_untagged").trim() || "gemini_untagged";
  const normalizedModel = String(model || "unknown").trim() || "unknown";
  const normalizedUsage = usage && typeof usage === "object"
    ? {
        inputTokens: Number(usage.inputTokens) || 0,
        cachedTokens: Number(usage.cachedTokens) || 0,
        outputTokens: Number(usage.outputTokens) || 0,
        thoughtTokens: Number(usage.thoughtTokens) || 0,
        totalTokens: Number(usage.totalTokens) || 0
      }
    : null;
  const estimatedCostUsd = normalizedUsage ? estimateGeminiCallCostUsd(normalizedModel, normalizedUsage) : 0;

  const normalizedEntry = {
    at: new Date().toISOString(),
    module: modName,
    model: normalizedModel,
    protocol: String(protocol || GEMINI_INTERACTIONS_PROTOCOL),
    ok: Boolean(ok),
    status: status ?? (ok ? 200 : null),
    latencyMs: Math.max(0, Math.round(Number(latencyMs) || 0)),
    error: error ? String(error).slice(0, 260) : null,
    keySource: keySource || null,
    skippedByCooldown: Boolean(skippedByCooldown),
    aborted: Boolean(aborted),
    usage: normalizedUsage,
    estimatedCostUsd
  };

  _geminiTelemetry.recentCalls.unshift(normalizedEntry);
  if (_geminiTelemetry.recentCalls.length > _geminiTelemetry.maxEntries) {
    _geminiTelemetry.recentCalls.length = _geminiTelemetry.maxEntries;
  }

  accumulateTelemetryBucket(_geminiTelemetry.totals, normalizedEntry);
  if (!_geminiTelemetry.totalsByModule[modName]) {
    _geminiTelemetry.totalsByModule[modName] = createEmptyModuleTotals();
  }
  accumulateTelemetryBucket(_geminiTelemetry.totalsByModule[modName], normalizedEntry);

  if (!_geminiTelemetry.totalsByModel[normalizedModel]) {
    _geminiTelemetry.totalsByModel[normalizedModel] = createEmptyModuleTotals();
  }
  accumulateTelemetryBucket(_geminiTelemetry.totalsByModel[normalizedModel], normalizedEntry);

  return normalizedEntry;
}

export function getGeminiTelemetrySnapshot() {
  const byModuleCopy = {};
  for (const [k, v] of Object.entries(_geminiTelemetry.totalsByModule)) {
    byModuleCopy[k] = { ...v };
  }
  const byModelCopy = {};
  for (const [k, v] of Object.entries(_geminiTelemetry.totalsByModel)) {
    byModelCopy[k] = { ...v };
  }
  return {
    recentCalls: _geminiTelemetry.recentCalls.map(c => ({
      ...c,
      usage: c.usage ? { ...c.usage } : null
    })),
    totals: { ..._geminiTelemetry.totals },
    totalsByModule: byModuleCopy,
    totalsByModel: byModelCopy
  };
}

export function resetGeminiTelemetry() {
  _geminiTelemetry.recentCalls = [];
  _geminiTelemetry.totals = createEmptyModuleTotals();
  _geminiTelemetry.totalsByModule = {};
  _geminiTelemetry.totalsByModel = {};
}

/**
 * Identifica modelos descontinuados, restritos a contas antigas (2.5) ou não adequados
 * (8b, tts, embed, imagen, whisper, etc.), liberando modelos modernos 3.x flash-lite.
 */
export function isLegacyOrRestrictedGeminiModel(rawModel) {
  const clean = String(rawModel || "").trim().toLowerCase();
  if (!clean) return true;
  if (/^gemini-(1\.0|1\.5|2\.0|2\.5)-/.test(clean)) return true;
  if (/(^|[-_])(8b|tts|embed|embedding|imagen|whisper|realtime|aqa)([-_]|$)/.test(clean)) return true;
  if (clean.includes("8b") || clean.includes("tts") || clean.includes("embed")) return true;
  const isModernFlashLite = /^gemini-3\.\d+-flash-lite$/.test(clean);
  if (!isModernFlashLite && (/(^|[-_])lite([-_]|$)/.test(clean) || clean.includes("lite"))) {
    return true;
  }
  return false;
}

/**
 * Normaliza o nome de modelo salvo em banco ou configuração para a geração atual.
 * @param {string} rawModel
 * @param {"flash"|"reasoning"|"lite"} [role="flash"]
 */
export function normalizeGeminiModel(rawModel, role = "flash") {
  const defaultModel =
    role === "lite"
      ? GEMINI_LITE_MODEL
      : (role === "reasoning" ? GEMINI_REASONING_MODEL : GEMINI_FLASH_MODEL);
  const clean = String(rawModel || "").trim();
  if (!clean || isLegacyOrRestrictedGeminiModel(clean)) {
    return defaultModel;
  }
  return clean;
}

/**
 * Extrai o texto final de resposta do payload da Interactions API.
 * Prioriza o schema atual `steps[]` (Api-Revision: 2026-05-20) e mantém fallback para `outputs[]`.
 */
export function extractTextFromInteractionResponse(data) {
  if (!data || typeof data !== "object") return "";

  if (typeof data.output_text === "string" && data.output_text.trim()) {
    return data.output_text.trim();
  }

  if (Array.isArray(data.steps) && data.steps.length > 0) {
    const texts = [];
    for (const step of data.steps) {
      if (step?.type !== "model_output") continue;
      if (Array.isArray(step.content)) {
        for (const item of step.content) {
          if (item?.type === "text" && typeof item.text === "string") {
            texts.push(item.text);
          } else if (!item?.type && typeof item?.text === "string" && !item.thought) {
            texts.push(item.text);
          }
        }
      } else if (typeof step.content === "string") {
        texts.push(step.content);
      }
    }
    const joined = texts.join("").trim();
    if (joined) return joined;
  }

  if (Array.isArray(data.outputs) && data.outputs.length > 0) {
    const texts = data.outputs
      .filter(o => o?.type === "text" && typeof o.text === "string")
      .map(o => o.text);
    const joined = texts.join("").trim();
    if (joined) return joined;
  }

  return "";
}

/**
 * Extrai chamadas de função (`function_call`) retornadas pela Interactions API.
 */
export function extractFunctionCallsFromInteractionResponse(data) {
  if (!data || typeof data !== "object") return [];
  const calls = [];

  if (Array.isArray(data.steps)) {
    for (const step of data.steps) {
      if (step?.type === "function_call" && step?.name) {
        calls.push({
          id: String(step.id || ""),
          name: String(step.name),
          arguments: (step.arguments && typeof step.arguments === "object")
            ? step.arguments
            : ((step.args && typeof step.args === "object") ? step.args : {}),
          rawStep: step
        });
      }
    }
  }

  if (calls.length === 0 && Array.isArray(data.outputs)) {
    for (const out of data.outputs) {
      if (out?.type === "function_call" && out?.name) {
        calls.push({
          id: String(out.id || ""),
          name: String(out.name),
          arguments: (out.arguments && typeof out.arguments === "object")
            ? out.arguments
            : ((out.args && typeof out.args === "object") ? out.args : {}),
          rawStep: out
        });
      }
    }
  }

  return calls;
}

/**
 * Converte parts legados (`{ text }`, `{ inlineData }`, `{ inline_data }`) para Content[] da Interactions API,
 * preservando `resolution` ("low" | "medium" | "high" | "ultra_high") em imagens e PDFs.
 */
export function convertLegacyPartsToInteractionContent(parts = [], options = {}) {
  if (!Array.isArray(parts)) return [];
  const defaultImgRes = normalizeMediaResolution(options?.imageResolution);
  const defaultDocRes = normalizeMediaResolution(options?.documentResolution);
  const blocks = [];

  for (const part of parts) {
    if (!part || typeof part !== "object") continue;

    if (typeof part.text === "string") {
      blocks.push({ type: "text", text: part.text });
      continue;
    }

    const inline = part.inlineData || part.inline_data;
    if (inline && inline.data) {
      const rawMime = String(inline.mimeType || inline.mime_type || "image/jpeg").trim().toLowerCase();
      const cleanData = String(inline.data).replace(/^data:[^;]+;base64,/, "").trim();
      if (!cleanData) continue;

      const explicitRes = normalizeMediaResolution(part.resolution || inline.resolution);

      if (rawMime.startsWith("image/")) {
        const res = explicitRes || defaultImgRes;
        blocks.push({ type: "image", mime_type: rawMime, data: cleanData, ...(res ? { resolution: res } : {}) });
      } else if (rawMime === "application/pdf" || rawMime.startsWith("text/")) {
        const res = explicitRes || defaultDocRes;
        blocks.push({ type: "document", mime_type: rawMime, data: cleanData, ...(res ? { resolution: res } : {}) });
      } else if (rawMime.startsWith("audio/")) {
        blocks.push({ type: "audio", mime_type: rawMime, data: cleanData });
      } else if (rawMime.startsWith("video/")) {
        blocks.push({ type: "video", mime_type: rawMime, data: cleanData });
      } else {
        const res = explicitRes || defaultImgRes;
        blocks.push({ type: "image", mime_type: "image/jpeg", data: cleanData, ...(res ? { resolution: res } : {}) });
      }
      continue;
    }

    // Já está no formato Interactions Content
    if (typeof part.type === "string") {
      if ((part.type === "image" || part.type === "document") && !part.resolution) {
        const fallbackRes = part.type === "image" ? defaultImgRes : defaultDocRes;
        if (fallbackRes) {
          blocks.push({ ...part, resolution: fallbackRes });
          continue;
        }
      }
      blocks.push(part);
    }
  }

  return blocks;
}

/**
 * Converte o formato legado `contents` (`[{ role?, parts: [...] }]`) para `input` da Interactions API.
 */
export function convertLegacyContentsToInteractionsInput(contents, options = {}) {
  if (typeof contents === "string") return contents;
  if (!Array.isArray(contents) || contents.length === 0) return "";

  const isSingleUserTurn =
    contents.length === 1 &&
    String(contents[0]?.role || "user").toLowerCase() !== "model";

  if (isSingleUserTurn) {
    const blocks = convertLegacyPartsToInteractionContent(contents[0]?.parts || [], options);
    return blocks.length > 0 ? blocks : [{ type: "text", text: "" }];
  }

  const steps = [];
  for (const turn of contents) {
    const blocks = convertLegacyPartsToInteractionContent(turn?.parts || [], options);
    if (blocks.length === 0) continue;
    const role = String(turn?.role || "user").toLowerCase();
    steps.push({
      type: role === "model" ? "model_output" : "user_input",
      content: blocks
    });
  }

  // Gemini 3.6+ e Gemini 4 rejeitam prefill terminando em turno de modelo
  while (steps.length > 1 && steps[steps.length - 1]?.type === "model_output") {
    steps.pop();
  }

  return steps.length > 0 ? steps : [{ type: "text", text: "" }];
}

/**
 * Normaliza tipos de JSON Schema para o padrão lowercase exigido pela Interactions API
 * (ex: "OBJECT" → "object", "STRING" → "string", "ARRAY" → "array").
 */
export function normalizeJsonSchemaForInteractions(schema) {
  if (!schema || typeof schema !== "object") return schema;
  if (Array.isArray(schema)) {
    return schema.map(item => normalizeJsonSchemaForInteractions(item));
  }

  const out = {};
  for (const [key, value] of Object.entries(schema)) {
    if (key === "type" && typeof value === "string") {
      out.type = value.toLowerCase();
    } else if (key === "properties" && value && typeof value === "object" && !Array.isArray(value)) {
      const normProps = {};
      for (const [pKey, pVal] of Object.entries(value)) {
        normProps[pKey] = normalizeJsonSchemaForInteractions(pVal);
      }
      out.properties = normProps;
    } else if (key === "items" && value && typeof value === "object") {
      out.items = normalizeJsonSchemaForInteractions(value);
    } else if ((key === "anyOf" || key === "oneOf" || key === "allOf") && Array.isArray(value)) {
      out[key] = value.map(item => normalizeJsonSchemaForInteractions(item));
    } else {
      out[key] = value;
    }
  }
  return out;
}

/**
 * Converte declarações legadas `[{ functionDeclarations: [...] }]` ou ferramentas já no padrão
 * Interactions API para o formato flat `[{ type: "function", name, description, parameters }]`.
 */
export function convertLegacyToolsToInteractionsTools(tools = []) {
  if (!Array.isArray(tools) || tools.length === 0) return [];
  const result = [];
  const seen = new Set();

  const pushFn = (decl) => {
    if (!decl || typeof decl !== "object" || !decl.name) return;
    const name = String(decl.name).trim();
    if (!name || seen.has(name)) return;
    seen.add(name);
    const entry = {
      type: "function",
      name,
      ...(decl.description ? { description: String(decl.description) } : {})
    };
    if (decl.parameters && typeof decl.parameters === "object") {
      entry.parameters = normalizeJsonSchemaForInteractions(decl.parameters);
    }
    result.push(entry);
  };

  for (const item of tools) {
    if (!item || typeof item !== "object") continue;
    if (Array.isArray(item.functionDeclarations)) {
      for (const decl of item.functionDeclarations) {
        pushFn(decl);
      }
    } else if (item.type === "function" && item.name) {
      pushFn(item);
    } else if (item.type && item.type !== "function") {
      result.push(item);
    }
  }

  return result;
}

/**
 * Constrói `generation_config` compatível com Gemini 3.6+ e Gemini 4
 * (sem `temperature`, `top_p`, `top_k` ou `thinkingBudget`).
 */
export function buildInteractionsGenerationConfig(model, { thinkingLevel = "low", maxOutputTokens = null } = {}) {
  const cfg = {};
  const cleanModel = String(model || "").toLowerCase();

  if (thinkingLevel && String(thinkingLevel).toLowerCase() !== "none") {
    let effLevel = String(thinkingLevel).toLowerCase();
    // gemini-3.8-flash, gemini-3.6-flash e gemini-4-argon rejeitam "minimal" com erro 400
    if (effLevel === "minimal" && !cleanModel.includes("flash-lite")) {
      effLevel = "low";
    }
    if (["minimal", "low", "medium", "high"].includes(effLevel)) {
      cfg.thinking_level = effLevel;
    }
  }

  if (Number.isFinite(Number(maxOutputTokens)) && Number(maxOutputTokens) > 0) {
    cfg.max_output_tokens = Math.round(Number(maxOutputTokens));
  }

  return Object.keys(cfg).length > 0 ? cfg : undefined;
}

function stripResolutionFromInput(inputVal) {
  if (!Array.isArray(inputVal)) return inputVal;
  return inputVal.map(item => {
    if (!item || typeof item !== "object") return item;
    const clone = { ...item };
    if ("resolution" in clone) delete clone.resolution;
    if (Array.isArray(clone.content)) {
      clone.content = stripResolutionFromInput(clone.content);
    }
    return clone;
  });
}

/**
 * Executa uma chamada nativa à Google Gemini Interactions API (POST /v1beta/interactions).
 * Suporta continuação stateful (`previousInteractionId` + `store: true`) e `resolution` por mídia.
 */
export async function createGeminiInteraction({
  apiKey,
  model = GEMINI_FLASH_MODEL,
  input,
  systemInstruction = null,
  tools = null,
  responseFormat = null,
  thinkingLevel = "low",
  maxOutputTokens = null,
  store = false,
  previousInteractionId = null,
  timeoutMs = 25000,
  telemetryModule = null,
  keySourceLabel = null,
  signal = null,
  bypassCooldown = false
} = {}) {
  const resolvedModule = telemetryModule || "gemini_untagged";

  if (!apiKey) {
    return {
      ok: false,
      status: null,
      latencyMs: 0,
      interactionId: null,
      data: null,
      rawText: "",
      text: "",
      functionCalls: [],
      steps: [],
      usage: null,
      error: "Chave de API Gemini não configurada.",
      model,
      protocol: GEMINI_INTERACTIONS_PROTOCOL
    };
  }

  const fp = getApiKeyFingerprint(apiKey);
  if (!bypassCooldown) {
    const cooldownRem = getGeminiCooldownRemainingMs(apiKey, model);
    if (cooldownRem > 0) {
      const isBillingCooldown = getCooldownEntry(`${fp}:__billing__`) > 0;
      const waitSecs = Math.max(1, Math.ceil(cooldownRem / 1000));
      const cooldownStatus = isBillingCooldown ? 402 : 429;
      const cooldownErr = isBillingCooldown
        ? `Circuit breaker ativo (créditos 402 esgotados) — aguarde ${waitSecs}s.`
        : `Circuit breaker ativo para ${model} (HTTP 429 recente) — aguarde ${waitSecs}s.`;

      recordGeminiTelemetryCall({
        module: resolvedModule,
        model,
        protocol: GEMINI_INTERACTIONS_PROTOCOL,
        ok: false,
        status: cooldownStatus,
        latencyMs: 0,
        error: cooldownErr,
        keySource: keySourceLabel,
        skippedByCooldown: true
      });

      return {
        ok: false,
        status: cooldownStatus,
        skippedByCooldown: true,
        latencyMs: 0,
        interactionId: null,
        data: null,
        rawText: "",
        text: "",
        functionCalls: [],
        steps: [],
        usage: null,
        error: cooldownErr,
        model,
        protocol: GEMINI_INTERACTIONS_PROTOCOL
      };
    }
  }

  // Trava anti-loop por módulo (evita consumo descontrolado em background caso algum loop volte a ocorrer)
  const rateGuard = checkGeminiModuleRateLimit(resolvedModule, { record: true });
  if (!rateGuard.allowed) {
    const lastLogMs = _geminiRateGuardLogCooldown.get(resolvedModule) || 0;
    if (Date.now() - lastLogMs > 60000) {
      _geminiRateGuardLogCooldown.set(resolvedModule, Date.now());
      console.warn(`[Gemini Anti-Loop Guard] ${rateGuard.reason}`);
    }
    recordGeminiTelemetryCall({
      module: resolvedModule,
      model,
      protocol: GEMINI_INTERACTIONS_PROTOCOL,
      ok: false,
      status: 429,
      latencyMs: 0,
      error: rateGuard.reason,
      keySource: keySourceLabel,
      skippedByCooldown: true
    });
    return {
      ok: false,
      status: 429,
      skippedByCooldown: true,
      skippedByRateGuard: true,
      latencyMs: 0,
      interactionId: null,
      data: null,
      rawText: "",
      text: "",
      functionCalls: [],
      steps: [],
      usage: null,
      error: rateGuard.reason,
      model,
      protocol: GEMINI_INTERACTIONS_PROTOCOL
    };
  }

  const normalizedTools = Array.isArray(tools) && tools.length > 0
    ? convertLegacyToolsToInteractionsTools(tools)
    : [];

  const generationConfig = buildInteractionsGenerationConfig(model, {
    thinkingLevel,
    maxOutputTokens
  });

  const cleanPrevId = String(previousInteractionId || "").trim();

  const buildPayload = ({ includeThinking = true, includeResolution = true, includeStore = true } = {}) => {
    const payload = {
      model,
      store: includeStore ? Boolean(store || cleanPrevId) : false,
      input: includeResolution ? input : stripResolutionFromInput(input)
    };
    if (cleanPrevId) {
      payload.previous_interaction_id = cleanPrevId;
    }
    if (systemInstruction && String(systemInstruction).trim() && !cleanPrevId) {
      payload.system_instruction = String(systemInstruction);
    }
    if (normalizedTools.length > 0) {
      payload.tools = normalizedTools;
    }
    if (responseFormat && typeof responseFormat === "object") {
      payload.response_format = responseFormat;
    }
    if (generationConfig) {
      const gc = { ...generationConfig };
      if (!includeThinking) delete gc.thinking_level;
      if (Object.keys(gc).length > 0) {
        payload.generation_config = gc;
      }
    }
    return payload;
  };

  const startedAt = Date.now();
  const headers = {
    "Content-Type": "application/json",
    "x-goog-api-key": apiKey,
    "Api-Revision": GEMINI_API_REVISION
  };

  const timeoutSig = AbortSignal.timeout(timeoutMs);
  const combinedSignal = signal
    ? (typeof AbortSignal.any === "function" ? AbortSignal.any([signal, timeoutSig]) : signal)
    : timeoutSig;

  try {
    let includeThinking = true;
    let includeResolution = true;
    let includeStore = true;
    let resp = await fetch(GEMINI_INTERACTIONS_ENDPOINT, {
      method: "POST",
      headers,
      body: JSON.stringify(buildPayload({ includeThinking, includeResolution, includeStore })),
      signal: combinedSignal
    });

    let rawText = await resp.text();

    // Retry automático sem thinking_level, resolution ou store se o modelo/conta específico rejeitar o campo com HTTP 400
    if (resp.status === 400 && generationConfig?.thinking_level && /thinking/i.test(rawText)) {
      includeThinking = false;
      resp = await fetch(GEMINI_INTERACTIONS_ENDPOINT, {
        method: "POST",
        headers,
        body: JSON.stringify(buildPayload({ includeThinking, includeResolution, includeStore })),
        signal: combinedSignal
      });
      rawText = await resp.text();
    }
    if (resp.status === 400 && /resolution/i.test(rawText)) {
      includeResolution = false;
      resp = await fetch(GEMINI_INTERACTIONS_ENDPOINT, {
        method: "POST",
        headers,
        body: JSON.stringify(buildPayload({ includeThinking, includeResolution, includeStore })),
        signal: combinedSignal
      });
      rawText = await resp.text();
    }
    if (resp.status === 400 && store && !cleanPrevId && /store/i.test(rawText)) {
      includeStore = false;
      resp = await fetch(GEMINI_INTERACTIONS_ENDPOINT, {
        method: "POST",
        headers,
        body: JSON.stringify(buildPayload({ includeThinking, includeResolution, includeStore })),
        signal: combinedSignal
      });
      rawText = await resp.text();
    }

    const latencyMs = Date.now() - startedAt;
    let parsed = null;
    try {
      parsed = JSON.parse(rawText);
    } catch {}

    const usage = parsed?.usage
      ? {
          inputTokens: Number(parsed.usage.total_input_tokens ?? parsed.usage.prompt_tokens ?? 0) || 0,
          cachedTokens: Number(parsed.usage.total_cached_tokens ?? 0) || 0,
          outputTokens: Number(parsed.usage.total_output_tokens ?? parsed.usage.completion_tokens ?? 0) || 0,
          thoughtTokens: Number(parsed.usage.total_thought_tokens ?? 0) || 0,
          totalTokens: Number(parsed.usage.total_tokens ?? 0) || 0
        }
      : null;

    if (!resp.ok) {
      if (resp.status === 429) {
        const waitMs = parseRetryAfterMs(resp.headers, 60000);
        _geminiCooldownMap.set(`${fp}:${model}`, Date.now() + waitMs);
      } else if (resp.status === 402) {
        _geminiCooldownMap.set(`${fp}:__billing__`, Date.now() + 60000);
      }

      const apiErrMsg = parsed?.error?.message || rawText.replace(/\s+/g, " ").trim().slice(0, 400) || `HTTP ${resp.status}`;
      recordGeminiTelemetryCall({
        module: resolvedModule,
        model,
        protocol: GEMINI_INTERACTIONS_PROTOCOL,
        ok: false,
        status: resp.status,
        latencyMs,
        error: apiErrMsg,
        keySource: keySourceLabel,
        usage
      });

      return {
        ok: false,
        status: resp.status,
        latencyMs,
        interactionId: parsed?.id ? String(parsed.id) : null,
        data: parsed,
        rawText,
        text: "",
        functionCalls: [],
        steps: [],
        usage,
        error: apiErrMsg,
        model,
        protocol: GEMINI_INTERACTIONS_PROTOCOL
      };
    }

    // Limpa eventuais cooldowns antigos após sucesso real do modelo/chave
    _geminiCooldownMap.delete(`${fp}:${model}`);
    _geminiCooldownMap.delete(`${fp}:__billing__`);

    const text = extractTextFromInteractionResponse(parsed);
    const functionCalls = extractFunctionCallsFromInteractionResponse(parsed);
    const steps = Array.isArray(parsed?.steps) ? parsed.steps : [];

    recordGeminiTelemetryCall({
      module: resolvedModule,
      model,
      protocol: GEMINI_INTERACTIONS_PROTOCOL,
      ok: true,
      status: resp.status,
      latencyMs,
      keySource: keySourceLabel,
      usage
    });

    return {
      ok: true,
      status: resp.status,
      latencyMs,
      interactionId: parsed?.id ? String(parsed.id) : null,
      data: parsed,
      rawText,
      text,
      functionCalls,
      steps,
      usage,
      error: null,
      model,
      protocol: GEMINI_INTERACTIONS_PROTOCOL
    };
  } catch (err) {
    const latencyMs = Date.now() - startedAt;
    const isAborted = Boolean(signal?.aborted) || err?.name === "AbortError";
    const errMsg = err?.message || "Erro de rede ao contatar Interactions API";

    recordGeminiTelemetryCall({
      module: resolvedModule,
      model,
      protocol: GEMINI_INTERACTIONS_PROTOCOL,
      ok: false,
      status: null,
      latencyMs,
      error: errMsg,
      keySource: keySourceLabel,
      aborted: isAborted
    });

    return {
      ok: false,
      status: null,
      aborted: isAborted,
      latencyMs,
      interactionId: null,
      data: null,
      rawText: "",
      text: "",
      functionCalls: [],
      steps: [],
      usage: null,
      error: errMsg,
      model,
      protocol: GEMINI_INTERACTIONS_PROTOCOL
    };
  }
}

/**
 * Monta envelope de compatibilidade preservando `candidates[0].content.parts[0].text`
 * junto aos campos nativos da Interactions API (`steps`, `output_text`).
 */
export function buildCompatGenerateContentData(interactionData, extractedText) {
  const safeText = String(extractedText || "");
  return {
    ...(interactionData && typeof interactionData === "object" ? interactionData : {}),
    output_text: safeText,
    candidates: [
      {
        content: {
          role: "model",
          parts: [{ text: safeText }]
        }
      }
    ]
  };
}
