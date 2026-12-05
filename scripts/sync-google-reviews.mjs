#!/usr/bin/env node
/**
 * scripts/sync-google-reviews.mjs
 * Utilitário determinístico para consultar (--status), sincronizar direto da API ao vivo de produção
 * (--pull-live [url], sem precisar de navegador) ou atualizar manualmente (--rating / --count / --add-json)
 * a nota média oficial do Google, o total de avaliações e novos depoimentos 5★ verificados,
 * mantendo 100% de paridade Twin-Server entre artifacts/api-server/ e scripts/.
 *
 * Exemplos:
 *   node scripts/sync-google-reviews.mjs --status
 *   node scripts/sync-google-reviews.mjs --pull-live
 *   node scripts/sync-google-reviews.mjs --rating 4.9 --count 51 --add-json path/to/new-reviews.json
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, "..");

const DEFAULT_LIVE_API_URL = "https://corpflats.com.br/api/site-content";

const lpPath = path.join(ROOT, "artifacts/limpeza/src/lib/seo-landing-pages.ts");
const prerenderApiPath = path.join(ROOT, "artifacts/api-server/seo-prerender.mjs");
const prerenderScriptPath = path.join(ROOT, "scripts/seo-prerender.mjs");
const demoApiPath = path.join(ROOT, "artifacts/api-server/demo-server.mjs");
const demoScriptPath = path.join(ROOT, "scripts/demo-server.mjs");
const bookingEnginePath = path.join(ROOT, "artifacts/limpeza/src/pages/booking-engine.tsx");

function normalizeAuthorKey(name) {
  return String(name || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function parseArgs(argv) {
  const args = { status: false, pullLive: false, liveUrl: DEFAULT_LIVE_API_URL, dryRun: false };
  for (let i = 2; i < argv.length; i++) {
    const k = argv[i];
    if (k === "--status") args.status = true;
    else if (k === "--pull-live") {
      args.pullLive = true;
      if (argv[i + 1] && !argv[i + 1].startsWith("--")) {
        args.liveUrl = argv[++i];
      }
    } else if (k === "--dry-run") args.dryRun = true;
    else if (k === "--rating" && argv[i + 1]) args.rating = Number(argv[++i]);
    else if (k === "--count" && argv[i + 1]) args.count = Math.round(Number(argv[++i]));
    else if (k === "--add-json" && argv[i + 1]) args.addJson = argv[++i];
  }
  return args;
}

function readCurrentStatus() {
  const lpCode = fs.readFileSync(lpPath, "utf-8");
  const ratingMatch = lpCode.match(/export const DEFAULT_GBP_RATING_VALUE = ([0-9.]+);/);
  const countMatch = lpCode.match(/export const DEFAULT_GBP_REVIEW_COUNT = (\d+);/);

  const demoCode = fs.readFileSync(demoApiPath, "utf-8");
  const lastSyncedMatch = demoCode.match(/gbpLastSyncedAt:\s*"([^"]*)"/);

  const prerenderCode = fs.readFileSync(prerenderApiPath, "utf-8");
  const blockMatch = prerenderCode.match(/const DEFAULT_FALLBACK_TESTIMONIALS = \[([\s\S]*?)\r?\n\];/);
  const existingAuthors = [];
  if (blockMatch) {
    const nameRegex = /name:\s*"([^"]+)"/g;
    let m;
    while ((m = nameRegex.exec(blockMatch[1])) !== null) {
      existingAuthors.push(m[1]);
    }
  }

  return {
    gbpRatingValue: ratingMatch ? Number(ratingMatch[1]) : null,
    gbpReviewCount: countMatch ? Number(countMatch[1]) : null,
    gbpLastSyncedAt: lastSyncedMatch ? lastSyncedMatch[1] : null,
    existingCount: existingAuthors.length,
    existingAuthors,
  };
}

function applyLocalSync({ rating, count, rawReviews = [], dryRun = false }) {
  const current = readCurrentStatus();
  const existingKeys = new Set(current.existingAuthors.map(normalizeAuthorKey));

  const newReviewsToAdd = [];
  if (Array.isArray(rawReviews)) {
    for (const item of rawReviews) {
      const name = String(item?.name || "").trim();
      const comment = String(item?.comment || "").trim();
      const itemRating = Number(item?.rating ?? 5);
      const authorKey = normalizeAuthorKey(name);
      if (
        name &&
        authorKey &&
        comment.length >= 12 &&
        itemRating === 5 &&
        !/^testando$/i.test(name) &&
        !existingKeys.has(authorKey)
      ) {
        existingKeys.add(authorKey);
        newReviewsToAdd.push({
          name,
          city: "Avaliação 5★ no Google",
          rating: 5,
          comment: comment.replace(/\s+/g, " "),
        });
      }
    }
  }

  const ratingFixed = Number(rating.toFixed(1));
  const changed =
    ratingFixed !== current.gbpRatingValue ||
    count !== current.gbpReviewCount ||
    newReviewsToAdd.length > 0;

  if (!changed || dryRun) {
    return {
      ok: true,
      changed,
      dryRun,
      previousRating: current.gbpRatingValue,
      previousCount: current.gbpReviewCount,
      gbpRatingValue: ratingFixed,
      gbpReviewCount: count,
      addedTestimonialsCount: newReviewsToAdd.length,
      addedAuthors: newReviewsToAdd.map((r) => r.name),
      gbpLastSyncedAt: current.gbpLastSyncedAt,
    };
  }

  const nowIso = new Date().toISOString();
  const todayStr = nowIso.slice(0, 10);
  const syncVersion = `${todayStr}-${count}-${current.existingCount + newReviewsToAdd.length}`;

  // 1. Atualiza seo-landing-pages.ts
  let lpCode = fs.readFileSync(lpPath, "utf-8");
  lpCode = lpCode
    .replace(/export const DEFAULT_GBP_RATING_VALUE = [0-9.]+;/, `export const DEFAULT_GBP_RATING_VALUE = ${ratingFixed};`)
    .replace(/export const DEFAULT_GBP_REVIEW_COUNT = \d+;/, `export const DEFAULT_GBP_REVIEW_COUNT = ${count};`);
  fs.writeFileSync(lpPath, lpCode, "utf-8");

  // 2. Atualiza seo-prerender.mjs + espelho scripts/seo-prerender.mjs
  let prerenderCode = fs.readFileSync(prerenderApiPath, "utf-8");
  const prerenderEol = prerenderCode.includes("\r\n") ? "\r\n" : "\n";
  prerenderCode = prerenderCode
    .replace(/export const DEFAULT_GBP_RATING_VALUE = [0-9.]+;/, `export const DEFAULT_GBP_RATING_VALUE = ${ratingFixed};`)
    .replace(/export const DEFAULT_GBP_REVIEW_COUNT = \d+;/, `export const DEFAULT_GBP_REVIEW_COUNT = ${count};`);

  if (newReviewsToAdd.length > 0) {
    let nextId = current.existingCount + 1;
    const entriesStr = newReviewsToAdd
      .map(
        (r) =>
          `  {${prerenderEol}    id: ${nextId++},${prerenderEol}    name: ${JSON.stringify(r.name)},${prerenderEol}    city: "Avaliação 5★ no Google",${prerenderEol}    rating: 5,${prerenderEol}    comment: ${JSON.stringify(r.comment)},${prerenderEol}  },`
      )
      .join(prerenderEol);
    prerenderCode = prerenderCode.replace(
      /(const DEFAULT_FALLBACK_TESTIMONIALS = \[[\s\S]*?)(\r?\n\];)/,
      `$1${prerenderEol}${entriesStr}$2`
    );
  }
  fs.writeFileSync(prerenderApiPath, prerenderCode, "utf-8");
  fs.copyFileSync(prerenderApiPath, prerenderScriptPath);

  // 3. Atualiza demo-server.mjs + espelho scripts/demo-server.mjs
  let demoCode = fs.readFileSync(demoApiPath, "utf-8");
  const demoEol = demoCode.includes("\r\n") ? "\r\n" : "\n";
  demoCode = demoCode
    .replace(/gbpRatingValue:\s*[0-9.]+,/, `gbpRatingValue: ${ratingFixed},`)
    .replace(/gbpReviewCount:\s*\d+,/, `gbpReviewCount: ${count},`)
    .replace(/gbpLastSyncedAt:\s*"[^"]*",/, `gbpLastSyncedAt: "${nowIso}",`)
    .replace(/gbpSyncVersion:\s*"[^"]*",/, `gbpSyncVersion: "${syncVersion}",`);

  if (newReviewsToAdd.length > 0) {
    let nextId = current.existingCount + 1;
    const demoEntries = newReviewsToAdd
      .map(
        (r) =>
          `    {${demoEol}      id: ${nextId++},${demoEol}      name: ${JSON.stringify(r.name)},${demoEol}      city: "Avaliação 5★ no Google",${demoEol}      rating: 5,${demoEol}      comment: ${JSON.stringify(r.comment)},${demoEol}      avatar: ""${demoEol}    }`
      )
      .join(`,${demoEol}`);
    demoCode = demoCode.replace(
      /(gbpSyncVersion:\s*"[^"]*",\s*testimonials:\s*\[[\s\S]*?)(\r?\n  \],)/,
      `$1,${demoEol}${demoEntries}$2`
    );
  }
  fs.writeFileSync(demoApiPath, demoCode, "utf-8");
  fs.copyFileSync(demoApiPath, demoScriptPath);

  // 4. Atualiza booking-engine.tsx se houver novos comentários
  if (newReviewsToAdd.length > 0) {
    let beCode = fs.readFileSync(bookingEnginePath, "utf-8");
    const beEol = beCode.includes("\r\n") ? "\r\n" : "\n";
    let nextId = current.existingCount + 1;
    const beEntries = newReviewsToAdd
      .map(
        (r) =>
          `    {${beEol}      id: ${nextId++},${beEol}      name: ${JSON.stringify(r.name)},${beEol}      city: "Avaliação 5★ no Google",${beEol}      rating: 5,${beEol}      comment: ${JSON.stringify(r.comment)}${beEol}    }`
      )
      .join(`,${beEol}`);
    beCode = beCode.replace(
      /(const DEFAULT_GOOGLE_TESTIMONIALS = \[[\s\S]*?)(\r?\n  \])/,
      `$1,${beEol}${beEntries}$2`
    );
    fs.writeFileSync(bookingEnginePath, beCode, "utf-8");
  }

  return {
    ok: true,
    changed: true,
    dryRun: false,
    previousRating: current.gbpRatingValue,
    previousCount: current.gbpReviewCount,
    gbpRatingValue: ratingFixed,
    gbpReviewCount: count,
    addedTestimonialsCount: newReviewsToAdd.length,
    addedAuthors: newReviewsToAdd.map((r) => r.name),
    gbpLastSyncedAt: nowIso,
    gbpSyncVersion: syncVersion,
  };
}

async function main() {
  const args = parseArgs(process.argv);

  if (args.status) {
    console.log(JSON.stringify(readCurrentStatus(), null, 2));
    process.exit(0);
  }

  if (args.pullLive) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    let res;
    try {
      res = await fetch(args.liveUrl, {
        headers: { Accept: "application/json" },
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }
    if (!res.ok) {
      console.error(JSON.stringify({ ok: false, error: `HTTP ${res.status} ao consultar ${args.liveUrl}` }, null, 2));
      process.exit(1);
    }
    const payload = await res.json();
    const liveRating = Number(payload?.gbpRatingValue);
    const liveCount = Math.round(Number(payload?.gbpReviewCount));
    const liveSync = payload?.gbpLiveSync || {};
    const liveSource = String(liveSync?.source || "curated_fallback");

    if (!Number.isFinite(liveRating) || liveRating < 1 || liveRating > 5 || !Number.isFinite(liveCount) || liveCount < 1) {
      console.error(JSON.stringify({ ok: false, error: "Resposta sem gbpRatingValue/gbpReviewCount válidos." }, null, 2));
      process.exit(1);
    }

    const current = readCurrentStatus();
    // Nunca regride o contador local caso a produção ainda esteja com cache anterior
    const effectiveCount = Math.max(liveCount, Number(current.gbpReviewCount || 0));
    const liveTestimonials = Array.isArray(payload?.testimonials) ? payload.testimonials : [];
    // Só persiste depoimentos oriundos da Business Profile API (dados próprios do proprietário) ou já curados
    const eligibleForFallback = liveTestimonials.filter(
      (t) => t && t.source !== "google_places_live"
    );

    const result = applyLocalSync({
      rating: liveRating,
      count: effectiveCount,
      rawReviews: eligibleForFallback,
      dryRun: args.dryRun,
    });

    console.log(
      JSON.stringify(
        {
          ...result,
          liveApiUrl: args.liveUrl,
          liveSyncActive: Boolean(liveSync?.active),
          liveSource,
          liveFetchedAt: liveSync?.fetchedAt || payload?.gbpLastSyncedAt || null,
          productionCount: liveCount,
          gbpFullApiActive: liveSource === "google_business_profile_api",
        },
        null,
        2
      )
    );
    process.exit(0);
  }

  const { rating, count, addJson, dryRun } = args;
  if (!Number.isFinite(rating) || rating < 1 || rating > 5 || !Number.isFinite(count) || count < 1) {
    console.error(
      "Uso: node scripts/sync-google-reviews.mjs --status | --pull-live [url] [--dry-run] | --rating <1.0-5.0> --count <inteiro> [--add-json <arquivo.json>]"
    );
    process.exit(1);
  }

  let rawReviews = [];
  if (addJson && fs.existsSync(addJson)) {
    const parsed = JSON.parse(fs.readFileSync(addJson, "utf-8"));
    if (Array.isArray(parsed)) rawReviews = parsed;
  }

  const result = applyLocalSync({ rating, count, rawReviews, dryRun });
  console.log(JSON.stringify(result, null, 2));
}

main().catch((err) => {
  console.error(JSON.stringify({ ok: false, error: err?.message || String(err) }, null, 2));
  process.exit(1);
});
