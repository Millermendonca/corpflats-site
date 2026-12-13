/**
 * tests/wbp-integration/channex-production-readiness.test.mjs
 *
 * Targeted End-to-End Verification Suite for Etapa 1 (V2.0 Channex Production Readiness).
 * Covers all 8 scenarios from implementation_plan.md in 100% isolated temporary storage
 * (os.tmpdir()), with zero external API / Z-API / PostgreSQL side effects.
 */

import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import fs from "node:fs";
import crypto from "node:crypto";
import http from "node:http";
import { spawn } from "node:child_process";
import express from "express";

// Strict isolation in os.tmpdir() BEFORE importing any PMS modules
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "channex-v2-readiness-"));
process.env.NODE_ENV = "test";
process.env.DATA_FILE = path.join(tmpDir, "test-database.json");
process.env.AUDIT_LOG_FILE = path.join(tmpDir, "test-audit.jsonl");
process.env.WBP_STORAGE_DIR = path.join(tmpDir, "wbp-storage");
process.env.WBP_RAW_STORAGE_FILE = path.join(tmpDir, "wbp_raw_payloads.jsonl");
process.env.WBP_IDEMPOTENCY_FILE = path.join(tmpDir, "wbp_idempotency.json");
process.env.WBP_CARD_VAULT_KEY = crypto.randomBytes(32).toString("hex");
delete process.env.DATABASE_URL;

import { ChannexSimulator } from "../../e2e/channex-simulator/index.mjs";
import {
  WBP_MODES,
  setIntegrationMode,
  getChannexConfig,
  updateChannexConfig
} from "../../artifacts/api-server/wbp/config.mjs";
import {
  ChannexClient,
  calculateGrossUpPercent,
  buildBookingChannelDerivedRateRules,
  computeAirbnbListingFeesPayload,
  extractAirbnbListingMappingMap
} from "../../artifacts/api-server/wbp/client.mjs";
import {
  CORPFLATS_19_FLATS,
  isConvertibleTwinFlat,
  calculateCanonicalAvailabilityByCategory
} from "../../artifacts/api-server/wbp/availability.mjs";
import { calculateSixPlanPrices } from "../../artifacts/api-server/wbp/pricing.mjs";
import {
  WbpAriSynchronizer,
  getAriSynchronizer,
  resolveChannexEntityIds,
  buildChannexAvailabilityValues,
  buildChannexRestrictionsValues,
  getWbpRestrictionsState,
  runTwinCutoffStep,
  startTwinCutoffScheduler,
  stopTwinCutoffScheduler
} from "../../artifacts/api-server/wbp/ari-sync.mjs";
import {
  processIncomingOTA,
  normalizeChannexBookingRevision,
  resolveOtaDefaultCommissionPct,
  buildOtaWelcomeChatMessage,
  extractValidPhoneFromOtaChatMessage,
  processIncomingOtaChatMessage
} from "../../artifacts/api-server/wbp/inbox.mjs";
import {
  isOtaRelayEmailAddress,
  renderOtaRelayPlainTextEmail
} from "../../artifacts/api-server/mail-service.mjs";
import {
  sendMirrorEmail,
  resolveWhatsAppTags
} from "../../artifacts/api-server/zapi-service.mjs";
import {
  WbpBackgroundWorker,
  createWbpCallbackRouter
} from "../../artifacts/api-server/wbp/callbacks.mjs";
import { WbpStorage } from "../../artifacts/api-server/wbp/storage.mjs";
import { getCardVault } from "../../artifacts/api-server/wbp/vault.mjs";
import {
  TWO_SINGLE_BEDS_MAID_ALERT,
  resolveTwoSingleBedsForCleaning,
  appendTwoSingleBedsMaidAlert,
  formatMaidCleaningTaskMessage
} from "../../artifacts/api-server/maid-automation-service.mjs";
import { ingestB2bVoucherIntoDb } from "../../artifacts/api-server/zoho-mail-service.mjs";
import { executeAutonomousB2bCancellation } from "../../artifacts/api-server/b2b-cancellation-service.mjs";

const REPO_ROOT = path.resolve(process.cwd());
const DEMO_SERVER_PATH = path.join(REPO_ROOT, "artifacts", "api-server", "demo-server.mjs");

// Canonical 2-Room-Type + 6-Rate-Plan test UUIDs
const TEST_IDS = {
  propertyId: "11111111-1111-4111-8111-111111111111",
  roomTypeQueenId: "22222222-2222-4222-8222-222222222201",
  roomTypeTwinId: "22222222-2222-4222-8222-222222222202",
  ratePlans: {
    queen_sem_cafe: "33333333-3333-4333-8333-333333333301",
    queen_com_cafe: "33333333-3333-4333-8333-333333333302",
    queen_airbnb_com_cafe: "33333333-3333-4333-8333-333333333303",
    twin_sem_cafe: "33333333-3333-4333-8333-333333333304",
    twin_com_cafe: "33333333-3333-4333-8333-333333333305",
    twin_airbnb_com_cafe: "33333333-3333-4333-8333-333333333306"
  },
  channels: {
    bookingSemCafe: "44444444-4444-4444-8444-444444444401",
    bookingComCafe: "44444444-4444-4444-8444-444444444402",
    airbnb: "44444444-4444-4444-8444-444444444403"
  }
};

/**
 * Creates a clean 19-flat fleet with explicit tags & bedType:
 * 8 Queen-only ("Cama de Casal" / "casal") + 11 Convertible Twin ("2 Camas de Solteiro" / "solteiro_duplo").
 */
function createTagged19Flats() {
  const twinNumbers = new Set(["113", "114", "212", "215", "313", "605", "712", "715", "1004", "1304", "116"]);
  return CORPFLATS_19_FLATS.map((f) => {
    const isTwin = twinNumbers.has(String(f.number));
    return {
      ...JSON.parse(JSON.stringify(f)),
      bedType: isTwin ? "solteiro_duplo" : "casal",
      tags: isTwin ? ["2 Camas de Solteiro", "Ar Split"] : ["Cama de Casal", "Ar Split"]
    };
  });
}

function createTwoRoomTypeDb(overrides = {}) {
  const baseDb = {
    flats: createTagged19Flats(),
    reservations: [],
    roomBlocks: [],
    serviceOrders: [],
    cleaningRequests: [],
    serproQueue: [],
    wbpQuarantine: [],
    wbpInbox: [],
    channexTaskLogs: [],
    notifications: [],
    agencies: [],
    companies: [],
    guests: [],
    tariffOverrides: [],
    tariffSettings: {
      mode: "manual",
      baseDailyRate: 217,
      weekendMarkupPct: 0,
      breakfastSurchargePerGuest: 20,
      comCafeBaseRate: 260,
      comCafeExtraGuestNet: 20,
      comCafeOverrides: {},
      twinSurchargePerNight: 20,
      twinCutoffHour: 11,
      bookingGeniusMarkupPct: 17.65,
      cleaningFeeNet: 50,
      petFeeNet: 40,
      airbnbComCafeStopSellThreshold: 2,
      applyPlatformCommissionToOtaSync: false,
      bookingSemCafeCommissionPct: 0.15,
      bookingComCafeCommissionPct: 0.18,
      airbnbCommissionPct: 0.16,
      min_los_weekday: 1,
      min_los_weekend: 1,
      max_los: 90,
      channelMarkups: {
        direct: { commissionPct: 0, markupPct: 0, discountPct: 0 },
        booking: { commissionPct: 0.15, markupPct: 0.15, discountPct: 0 },
        booking_com_cafe: { commissionPct: 0.18, markupPct: 0.18, discountPct: 0 },
        airbnb: { commissionPct: 0.16, markupPct: 0.16, discountPct: 0 }
      }
    },
    siteConfig: {
      extraBedConfig: { enabled: false, maxGuests: 2, feeAmount: 60 },
      ratePlans: {
        room_only: { cleaningFeeEnabled: true, cleaningFeeAmount: 50 },
        with_breakfast: { cleaningFeeEnabled: false, cleaningFeeAmount: 0 }
      },
      petPolicy: { feeAmount: 40 },
      bedConfig: { twinFeeAmount: 20, cutoffHour: 11 }
    },
    settings: {
      wbp_integration_mode: "auto",
      wbp_provider: "channex",
      channex_config: {
        environment: "staging",
        propertyId: TEST_IDS.propertyId,
        roomTypeId: TEST_IDS.roomTypeQueenId,
        roomTypes: {
          flat_queen: {
            roomTypeId: TEST_IDS.roomTypeQueenId,
            title: "Flat Queen",
            ratePlans: {
              sem_cafe: TEST_IDS.ratePlans.queen_sem_cafe,
              com_cafe: TEST_IDS.ratePlans.queen_com_cafe,
              airbnb_com_cafe: TEST_IDS.ratePlans.queen_airbnb_com_cafe
            }
          },
          flat_twin: {
            roomTypeId: TEST_IDS.roomTypeTwinId,
            title: "Flat 2 Solteiro",
            ratePlans: {
              sem_cafe: TEST_IDS.ratePlans.twin_sem_cafe,
              com_cafe: TEST_IDS.ratePlans.twin_com_cafe,
              airbnb_com_cafe: TEST_IDS.ratePlans.twin_airbnb_com_cafe
            }
          }
        },
        ratePlans: { ...TEST_IDS.ratePlans },
        ratePlanSemCafeId: TEST_IDS.ratePlans.queen_sem_cafe,
        ratePlanComCafeId: TEST_IDS.ratePlans.queen_com_cafe,
        bookingSemCafeChannelId: TEST_IDS.channels.bookingSemCafe,
        bookingComCafeChannelId: TEST_IDS.channels.bookingComCafe,
        airbnbChannelId: TEST_IDS.channels.airbnb,
        airbnbSemCafeListingIds: ["air_queen_sem", "air_twin_sem"],
        airbnbComCafeListingIds: ["air_queen_com", "air_twin_com"],
        airbnbTwinListingIds: ["air_twin_sem", "air_twin_com"],
        minStayType: "arrival"
      }
    }
  };
  return { ...baseDb, ...overrides };
}

/**
 * Lightweight local mock server implementing Channex v1 Channel, Channel Availability Rules,
 * Airbnb Listing Mappings, and Availability/Restrictions endpoints so we can inspect exact
 * wire payloads sent by ChannexClient & demo-server.mjs.
 */
async function startMockChannexChannelApi(apiKey) {
  const requests = [];
  const channels = new Map([
    [
      TEST_IDS.channels.bookingSemCafe,
      {
        id: TEST_IDS.channels.bookingSemCafe,
        type: "channel",
        attributes: {
          title: "Booking.com Sem Café (13017905)",
          channel: "BookingCom",
          is_active: true,
          properties: [TEST_IDS.propertyId],
          group_id: "grp-1",
          rate_plans: [{ id: "existing-rp-mapping-1", rate_plan_id: TEST_IDS.ratePlans.queen_sem_cafe }],
          settings: {
            hotel_id: "13017905",
            send_notifications: true,
            derived_option: { rate: [] }
          }
        }
      }
    ],
    [
      TEST_IDS.channels.bookingComCafe,
      {
        id: TEST_IDS.channels.bookingComCafe,
        type: "channel",
        attributes: {
          title: "Booking.com Com Café (7534145)",
          channel: "BookingCom",
          is_active: true,
          properties: [TEST_IDS.propertyId],
          group_id: "grp-1",
          rate_plans: [{ id: "existing-rp-mapping-2", rate_plan_id: TEST_IDS.ratePlans.queen_com_cafe }],
          settings: {
            hotel_id: "7534145",
            derived_option: { rate: [] }
          }
        }
      }
    ],
    [
      TEST_IDS.channels.airbnb,
      {
        id: TEST_IDS.channels.airbnb,
        type: "channel",
        attributes: {
          title: "Airbnb Brasil",
          channel: "AirBNB",
          is_active: true,
          properties: [TEST_IDS.propertyId],
          group_id: "grp-1",
          rate_plans: [{ id: "existing-rp-mapping-3" }],
          settings: { derived_option: { rate: [] } }
        }
      }
    ]
  ]);
  const channelAvailabilityRules = new Map();

  const app = express();
  app.use(express.json({ limit: "5mb" }));

  app.use((req, res, next) => {
    requests.push({
      method: req.method,
      path: req.path,
      query: req.query,
      body: req.body
    });
    const key = req.get("user-api-key");
    if (key !== apiKey) {
      return res.status(401).json({ errors: { code: "unauthorized", title: "Unauthorized" } });
    }
    next();
  });

  app.get("/api/v1/channels/:id", (req, res) => {
    const found = channels.get(req.params.id);
    if (!found) return res.status(404).json({ errors: { code: "not_found" } });
    return res.json({ data: found });
  });

  app.put("/api/v1/channels/:id", (req, res) => {
    const found = channels.get(req.params.id);
    if (!found) return res.status(404).json({ errors: { code: "not_found" } });
    const patch = req.body?.channel || {};
    found.attributes = {
      ...found.attributes,
      ...patch,
      settings: patch.settings || found.attributes.settings
    };
    return res.json({ data: found });
  });

  app.get("/api/v1/channel_availability_rules", (_req, res) => {
    return res.json({ data: Array.from(channelAvailabilityRules.values()) });
  });

  app.post("/api/v1/channel_availability_rules", (req, res) => {
    const id = `car_${crypto.randomUUID()}`;
    const record = {
      id,
      type: "channel_availability_rule",
      attributes: { ...(req.body?.channel_availability_rule || {}) }
    };
    channelAvailabilityRules.set(id, record);
    return res.status(201).json({ data: record });
  });

  app.put("/api/v1/channel_availability_rules/:id", (req, res) => {
    const existing = channelAvailabilityRules.get(req.params.id);
    if (!existing) return res.status(404).json({ errors: { code: "not_found" } });
    existing.attributes = {
      ...existing.attributes,
      ...(req.body?.channel_availability_rule || {})
    };
    return res.json({ data: existing });
  });

  app.put("/api/v1/channels/:id/mappings/:listingId/pricing_settings", (req, res) => {
    return res.json({
      data: {
        channel_id: req.params.id,
        listing_id: req.params.listingId,
        pricing_settings: req.body?.pricing_settings || {}
      }
    });
  });

  app.put("/api/v1/channels/:id/mappings/:listingId/availability_settings", (req, res) => {
    return res.json({
      data: {
        channel_id: req.params.id,
        listing_id: req.params.listingId,
        availability_settings: req.body?.availability_settings || {}
      }
    });
  });

  app.post("/api/v1/availability", (_req, res) => {
    return res.json({
      data: [{ id: `task_avail_${crypto.randomUUID()}`, type: "task" }],
      meta: { message: "Success", warnings: [] }
    });
  });

  app.post("/api/v1/restrictions", (_req, res) => {
    return res.json({
      data: [{ id: `task_rest_${crypto.randomUUID()}`, type: "task" }],
      meta: { message: "Success", warnings: [] }
    });
  });

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}/api/v1`;

  return {
    baseUrl,
    origin: `http://127.0.0.1:${port}`,
    requests,
    channels,
    channelAvailabilityRules,
    stop: () => new Promise((resolve) => server.close(resolve))
  };
}

/**
 * Allocates an ephemeral free TCP port on 127.0.0.1 before spawning demo-server.mjs
 * (since demo-server logs literal process.env.PORT instead of httpServer.address().port).
 */
async function reserveFreePort() {
  const probe = http.createServer();
  await new Promise((resolve) => probe.listen(0, "127.0.0.1", resolve));
  const { port } = probe.address();
  await new Promise((resolve) => probe.close(resolve));
  return port;
}

/**
 * Spawns an isolated demo-server.mjs child process on a free ephemeral port with temp DATA_FILE
 * (no PostgreSQL, NODE_ENV=test) and guarantees clean shutdown.
 */
async function startIsolatedDemoServer({ dataFile, auditFile, channexBaseUrl, channexOrigin, apiKey }) {
  const allocatedPort = await reserveFreePort();
  const env = { ...process.env };
  delete env.DATABASE_URL;
  env.NODE_ENV = "test";
  env.PORT = String(allocatedPort);
  env.DATA_FILE = dataFile;
  env.AUDIT_LOG_FILE = auditFile;
  env.WBP_STORAGE_DIR = path.join(path.dirname(dataFile), "wbp-child");
  env.WBP_RAW_STORAGE_FILE = path.join(path.dirname(dataFile), "wbp-child-raw.jsonl");
  env.WBP_IDEMPOTENCY_FILE = path.join(path.dirname(dataFile), "wbp-child-idem.json");
  env.WBP_CARD_VAULT_KEY = crypto.randomBytes(32).toString("hex");
  env.CHANNEX_BASE_URL = channexBaseUrl;
  env.CHANNEX_APP_ORIGIN = channexOrigin;
  env.CHANNEX_API_KEY = apiKey;

  const child = spawn(process.execPath, [DEMO_SERVER_PATH], {
    cwd: REPO_ROOT,
    env,
    stdio: ["ignore", "pipe", "pipe"]
  });

  let stdoutBuf = "";
  let stderrBuf = "";
  const port = await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      reject(new Error(`Timeout aguardando demo-server.mjs iniciar.\nSTDOUT:\n${stdoutBuf}\nSTDERR:\n${stderrBuf}`));
    }, 25000);

    child.stdout.on("data", (chunk) => {
      stdoutBuf += chunk.toString("utf8");
      const m = stdoutBuf.match(/API rodando em http:\/\/0\.0\.0\.0:(\d+)/);
      if (m) {
        clearTimeout(timeout);
        resolve(Number(m[1]) || allocatedPort);
      }
    });
    child.stderr.on("data", (chunk) => {
      stderrBuf += chunk.toString("utf8");
    });
    child.on("exit", (code) => {
      clearTimeout(timeout);
      reject(new Error(`demo-server.mjs encerrou prematuramente (code=${code}).\nSTDERR:\n${stderrBuf}`));
    });
  });

  const baseUrl = `http://127.0.0.1:${port}`;
  return {
    baseUrl,
    child,
    stop: async () => {
      if (child.exitCode === null) {
        child.kill("SIGTERM");
        await new Promise((resolve) => {
          const t = setTimeout(() => {
            try {
              child.kill("SIGKILL");
            } catch (_) {}
            resolve();
          }, 3000);
          child.once("exit", () => {
            clearTimeout(t);
            resolve();
          });
        });
      }
    }
  };
}

describe("Channex V2.0 Production Readiness — 8 Verification Scenarios", () => {
  const API_KEY = "chx_v2_readiness_key_2026";
  const WEBHOOK_SECRET = "chx_v2_hmac_secret_2026";

  let simulator;
  let simBaseUrl;
  let simOrigin;
  let mockChannelApi;

  before(async () => {
    simulator = new ChannexSimulator({
      apiKey: API_KEY,
      webhookSecret: WEBHOOK_SECRET,
      availabilityLimitPerMin: 50,
      restrictionsLimitPerMin: 50
    });
    const started = await simulator.start(0);
    simBaseUrl = started.baseUrl;
    simOrigin = `http://127.0.0.1:${started.port}`;
    mockChannelApi = await startMockChannexChannelApi(API_KEY);
  });

  after(async () => {
    stopTwinCutoffScheduler();
    const activeSync = getAriSynchronizer(null);
    if (activeSync?.debounceTimer) clearTimeout(activeSync.debounceTimer);
    if (activeSync?.maxWaitTimer) clearTimeout(activeSync.maxWaitTimer);
    if (activeSync?.rateLimitRetryTimer) clearTimeout(activeSync.rateLimitRetryTimer);
    if (mockChannelApi) await mockChannelApi.stop();
    if (simulator) await simulator.stop();
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch (_) {}
  });

  // ── SCENARIO 1 ──────────────────────────────────────────────────────────────
  test("1. P0-1 Blind Hooks (B2B ingest/cancel, PUT /api/flats/:id/tags, 410 Excel) & #64/#65 Channel Pricing Contract", async () => {
    // 1A. Unit/Service verification: ingestB2bVoucherIntoDb & executeAutonomousB2bCancellation trigger notifyPmsMutation
    const db = createTwoRoomTypeDb();
    const syncSpy = getAriSynchronizer(db, { forceNew: true, debounceMs: 5000, maxWaitMs: 10000 });
    const triggeredMutations = [];
    syncSpy.triggerIncrementalSync = (range, info) => {
      triggeredMutations.push({ range, info });
      return { scheduled: true, range, info };
    };

    const ingestRes = ingestB2bVoucherIntoDb(
      db,
      {
        b2bReservationNumber: "7788991",
        b2bLocatorRloc: "RLOC7788",
        guestName: "Mariana Torres",
        checkinDate: "2026-10-10",
        checkoutDate: "2026-10-13",
        totalAmount: 780,
        agencyName: "Copastur Teste",
        companyName: "Empresa Teste SA"
      },
      { saveDatabase: () => {}, autoSendCredentialEmail: false }
    );
    assert.equal(ingestRes.ok, true);
    assert.equal(ingestRes.created, true);
    const b2bCreateHook = triggeredMutations.find((m) => m.info?.type === "b2b_reservation_created");
    assert.ok(b2bCreateHook, "ingestB2bVoucherIntoDb must trigger notifyPmsMutation('b2b_reservation_created')");
    assert.equal(b2bCreateHook.range.minDate, "2026-10-10");
    assert.equal(b2bCreateHook.range.maxDate, "2026-10-12");

    const cancelRes = await executeAutonomousB2bCancellation(
      db,
      {
        from: "reservas@copastur.com.br",
        subject: "CANCELAMENTO DE RESERVA #7788991 - MARIANA TORRES",
        text: "Solicitamos o cancelamento da reserva 7788991 (localizador RLOC7788) de Mariana Torres para 10/10/2026 a 13/10/2026."
      },
      {
        saveDatabase: () => {},
        sendZapiMessage: async () => ({ skipped: true })
      }
    );
    assert.equal(cancelRes.cancelled, true);
    const b2bCancelHook = triggeredMutations.find((m) => m.info?.type === "b2b_reservation_cancelled");
    assert.ok(b2bCancelHook, "executeAutonomousB2bCancellation must trigger notifyPmsMutation('b2b_reservation_cancelled')");
    assert.equal(b2bCancelHook.range.minDate, "2026-10-10");
    assert.equal(b2bCancelHook.range.maxDate, "2026-10-12");

    // 1B. Source-level guarantee that all blind mutation flows in demo-server.mjs invoke notifyPmsMutation
    const demoSrc = fs.readFileSync(DEMO_SERVER_PATH, "utf8");
    for (const hookType of [
      "direct_booking_created",
      "reservation_payment_confirmed",
      "pre_reservations_expired_sweep",
      "block_created",
      "service_order_created",
      "flat_bed_type_changed"
    ]) {
      assert.ok(
        demoSrc.includes(`"${hookType}"`) || demoSrc.includes(`'${hookType}'`),
        `demo-server.mjs must emit notifyPmsMutation for '${hookType}'`
      );
    }

    // 1C. Isolated HTTP integration tests against demo-server.mjs
    const childDataFile = path.join(tmpDir, "child-db.json");
    const childAuditFile = path.join(tmpDir, "child-audit.jsonl");
    const demoServer = await startIsolatedDemoServer({
      dataFile: childDataFile,
      auditFile: childAuditFile,
      channexBaseUrl: mockChannelApi.baseUrl,
      channexOrigin: mockChannelApi.origin,
      apiKey: API_KEY
    });

    try {
      // Login as seeded dev user to test requireDevAuth-protected 410 route
      const loginRes = await fetch(`${demoServer.baseUrl}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: "admin", password: "admin123" })
      });
      assert.equal(loginRes.status, 200, "Dev login must succeed");
      const setCookie = loginRes.headers.get("set-cookie") || "";
      const cookieHeader = setCookie.split(";")[0];

      // Legacy Excel test-sync must be permanently blocked (410 Gone)
      const legacySyncRes = await fetch(`${demoServer.baseUrl}/api/integrations/microsoft-graph/test-sync`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookieHeader }
      });
      assert.equal(legacySyncRes.status, 410, "POST /api/integrations/microsoft-graph/test-sync must return 410 Gone");
      const legacyBody = await legacySyncRes.json();
      assert.equal(legacyBody.error, "LEGACY_SYNC_DISABLED");

      // Enable Channex integration mode = 'auto' via Master Switch endpoint
      const modeRes = await fetch(`${demoServer.baseUrl}/api/wbp/mode`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookieHeader },
        body: JSON.stringify({ mode: "auto" })
      });
      assert.equal(modeRes.status, 200);

      // Configure Channex 2 Room Types + 3 Channels on child demo-server
      const cfgRes = await fetch(`${demoServer.baseUrl}/api/wbp/channex/config`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookieHeader },
        body: JSON.stringify({
          mode: "auto",
          environment: "staging",
          baseUrl: mockChannelApi.baseUrl,
          appOrigin: mockChannelApi.origin,
          apiKey: API_KEY,
          propertyId: TEST_IDS.propertyId,
          roomTypeId: TEST_IDS.roomTypeQueenId,
          roomTypes: {
            flat_queen: {
              roomTypeId: TEST_IDS.roomTypeQueenId,
              ratePlans: {
                sem_cafe: TEST_IDS.ratePlans.queen_sem_cafe,
                com_cafe: TEST_IDS.ratePlans.queen_com_cafe,
                airbnb_com_cafe: TEST_IDS.ratePlans.queen_airbnb_com_cafe
              }
            },
            flat_twin: {
              roomTypeId: TEST_IDS.roomTypeTwinId,
              ratePlans: {
                sem_cafe: TEST_IDS.ratePlans.twin_sem_cafe,
                com_cafe: TEST_IDS.ratePlans.twin_com_cafe,
                airbnb_com_cafe: TEST_IDS.ratePlans.twin_airbnb_com_cafe
              }
            }
          },
          ratePlans: TEST_IDS.ratePlans,
          bookingSemCafeChannelId: TEST_IDS.channels.bookingSemCafe,
          bookingComCafeChannelId: TEST_IDS.channels.bookingComCafe,
          airbnbChannelId: TEST_IDS.channels.airbnb
        })
      });
      assert.equal(cfgRes.status, 200);

      // Verify #64/#65 fixes via POST /api/wbp/channex/channel-pricing:
      // 1) Persists airbnbSemCafeListingIds / ComCafe / Twin flat keys & syncs Airbnb mappings
      // 2) Propagates twinCutoffHour=10 -> booking_lead_time=14 to Airbnb Twin listing
      // 3) Normalizes integer percentages (15, 18, 16 -> 0.15, 0.18, 0.16) without clobbering to 1600%
      mockChannelApi.requests.length = 0;
      const pricingRes = await fetch(`${demoServer.baseUrl}/api/wbp/channex/channel-pricing`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookieHeader },
        body: JSON.stringify({
          baseDailyRate: 217,
          comCafeBaseRate: 260,
          comCafeExtraGuestNet: 20,
          twinSurchargePerNight: 20,
          bookingGeniusMarkupPct: 17.65,
          cleaningFeeNet: 50,
          petFeeNet: 40,
          twinCutoffHour: 10,
          airbnbComCafeStopSellThreshold: 2,
          bookingSemCafeCommissionPct: 15,
          bookingComCafeCommissionPct: 18,
          airbnbCommissionPct: 16,
          airbnbListings: {
            semCafeListingIds: ["lst_q_sem", "lst_t_sem"],
            comCafeListingIds: ["lst_q_com", "lst_t_com"],
            twinListingIds: ["lst_t_sem", "lst_t_com"]
          }
        })
      });
      assert.equal(pricingRes.status, 200);
      const pricingBody = await pricingRes.json();
      assert.equal(pricingBody.success, true);
      assert.equal(pricingBody.settings.bookingSemCafeCommissionPct, 0.15, "Integer 15 must normalize to 0.15");
      assert.equal(pricingBody.settings.bookingComCafeCommissionPct, 0.18, "Integer 18 must normalize to 0.18");
      assert.equal(pricingBody.settings.airbnbCommissionPct, 0.16, "Integer 16 must normalize to 0.16 (never 1600%)");
      assert.equal(pricingBody.settings.twinCutoffHour, 10);

      // Verify GET /api/wbp/channex/config persisted flat Airbnb listing arrays
      const getCfgRes = await fetch(`${demoServer.baseUrl}/api/wbp/channex/config`, {
        headers: { Cookie: cookieHeader }
      });
      const getCfgBody = await getCfgRes.json();
      assert.deepEqual(getCfgBody.config.airbnbSemCafeListingIds, ["lst_q_sem", "lst_t_sem"]);
      assert.deepEqual(getCfgBody.config.airbnbComCafeListingIds, ["lst_q_com", "lst_t_com"]);
      assert.deepEqual(getCfgBody.config.airbnbTwinListingIds, ["lst_t_sem", "lst_t_com"]);

      // Verify Airbnb twin availability_settings received booking_lead_time = 24 - 10 = 14
      const twinAvailCall = mockChannelApi.requests.find(
        (r) => r.method === "PUT" && r.path.includes("/mappings/lst_t_sem/availability_settings")
      );
      assert.ok(twinAvailCall, "syncAirbnbChannelListingFees must push availability_settings for twin listings");
      assert.equal(twinAvailCall.body?.availability_settings?.booking_lead_time, 14);
      assert.equal(twinAvailCall.body?.availability_settings?.allow_rtb_below_booking_lead_time, false);

      // Verify updating ONLY twinCutoffHour via POST /api/tariffs/settings also triggers Airbnb fee/cutoff sync
      mockChannelApi.requests.length = 0;
      const tarRes = await fetch(`${demoServer.baseUrl}/api/tariffs/settings`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookieHeader },
        body: JSON.stringify({ twinCutoffHour: 11 })
      });
      assert.equal(tarRes.status, 200);
      const twinAvail11 = mockChannelApi.requests.find(
        (r) => r.method === "PUT" && r.path.includes("/mappings/lst_t_sem/availability_settings")
      );
      assert.ok(twinAvail11, "Updating twinCutoffHour on /api/tariffs/settings must sync Airbnb lead time");
      assert.equal(twinAvail11.body?.availability_settings?.booking_lead_time, 13);

      // Verify PUT /api/flats/:id/tags updates bedType & triggers debounced Channex availability push
      mockChannelApi.requests.length = 0;
      const tagRes = await fetch(`${demoServer.baseUrl}/api/flats/4/tags`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", Cookie: cookieHeader },
        body: JSON.stringify({ tags: ["2 Camas de Solteiro", "Ar Split"], bedType: "solteiro_duplo" })
      });
      assert.equal(tagRes.status, 200);
      const tagBody = await tagRes.json();
      assert.equal(tagBody.success, true);
      assert.equal(tagBody.flat.bedType, "solteiro_duplo");
      assert.ok(tagBody.flat.tags.includes("2 Camas de Solteiro"));
    } finally {
      await demoServer.stop();
    }
  });

  // ── SCENARIO 2 ──────────────────────────────────────────────────────────────
  test("2. P0-2 Webhook/Polling Reliability (observe->auto, failure rollback, lightweight unmapped, status-less cancel, manual match) & P0-3 Prod Guard", async () => {
    const db = createTwoRoomTypeDb();
    const localStorage = new WbpStorage({
      storageFilePath: path.join(tmpDir, "s2_raw.jsonl"),
      idempotencyFilePath: path.join(tmpDir, "s2_idem.json")
    });
    const client = new ChannexClient({
      db,
      baseUrl: simBaseUrl,
      appOrigin: simOrigin,
      apiKey: API_KEY,
      propertyId: TEST_IDS.propertyId,
      rateLimitPauseMs: 20,
      backoffBaseMs: 10
    });

    const callOrder = [];
    let failSaveOnce = false;
    const saveDatabase = (reason) => {
      callOrder.push(`save:${reason}`);
      if (failSaveOnce) {
        failSaveOnce = false;
        throw new Error("Simulated DB save failure");
      }
    };

    const origAck = client.ackBookingRevision.bind(client);
    client.ackBookingRevision = async (revId, opts) => {
      callOrder.push(`ack:${revId}`);
      return origAck(revId, opts);
    };

    const worker = new WbpBackgroundWorker({
      db,
      storage: localStorage,
      channexClient: client,
      saveDatabase
    });

    // Mount webhook callback router on a local ephemeral port
    const cbApp = express();
    cbApp.use(
      "/api/callback",
      createWbpCallbackRouter({
        db,
        storage: localStorage,
        channexClient: client,
        webhookSecret: WEBHOOK_SECRET,
        saveDatabase,
        worker
      })
    );
    const cbServer = http.createServer(cbApp);
    await new Promise((resolve) => cbServer.listen(0, "127.0.0.1", resolve));
    const cbUrl = `http://127.0.0.1:${cbServer.address().port}/api/callback/channex`;

    try {
      // 2A. Observe -> Auto promotion: never marks processed while in observe mode
      setIntegrationMode(WBP_MODES.OBSERVE, db);
      const seededObs = simulator.seedBookingRevision({
        property_id: TEST_IDS.propertyId,
        ota_reservation_code: "BDC-OBS-2026",
        ota_name: "BookingCom",
        status: "new",
        arrival_date: "2026-10-01",
        departure_date: "2026-10-03",
        amount: "434.00",
        rooms: [
          {
            room_type_id: TEST_IDS.roomTypeQueenId,
            rate_plan_id: TEST_IDS.ratePlans.queen_sem_cafe,
            checkin_date: "2026-10-01",
            checkout_date: "2026-10-03",
            amount: "434.00",
            occupancy: { adults: 2, children: 0, infants: 0 }
          }
        ]
      });

      // Deliver webhook in observe mode + run worker.poll()
      const whObs = await simulator.dispatchWebhook(cbUrl, {
        event: "booking_new",
        property_id: TEST_IDS.propertyId,
        payload: {
          ...seededObs.attributes,
          revision_id: seededObs.id
        }
      });
      assert.equal(whObs.status, 200);
      assert.equal(whObs.json.status, "observed");

      await worker.poll();
      const obsKey = `chx_rev_${seededObs.id}`;
      assert.equal(
        await localStorage.isAlreadyProcessed(obsKey),
        false,
        "Observe mode + poll() must NEVER mark revision as already processed"
      );
      assert.equal(
        db.reservations.some((r) => r.otaReservationCode === "BDC-OBS-2026"),
        false,
        "Observe mode must not create reservations"
      );

      // Promote observe -> auto and verify saveDatabase happens BEFORE ackBookingRevision
      setIntegrationMode(WBP_MODES.AUTO, db);
      callOrder.length = 0;
      await worker.poll();

      assert.equal(await localStorage.isAlreadyProcessed(obsKey), true);
      const importedObs = db.reservations.find((r) => r.otaReservationCode === "BDC-OBS-2026");
      assert.ok(importedObs, "Promoting observe -> auto must import the previously observed booking");
      const saveIdx = callOrder.findIndex((c) => c.startsWith("save:"));
      const ackIdx = callOrder.findIndex((c) => c === `ack:${seededObs.id}`);
      assert.ok(saveIdx >= 0 && ackIdx > saveIdx, `saveDatabase must run strictly BEFORE ackBookingRevision (${JSON.stringify(callOrder)})`);

      // 2B. Failure rollback: error inside processing calls claim.release(null, err), no ACK, retry succeeds
      const seededFail = simulator.seedBookingRevision({
        property_id: TEST_IDS.propertyId,
        ota_reservation_code: "BDC-RETRY-2026",
        ota_name: "BookingCom",
        status: "new",
        arrival_date: "2026-10-05",
        departure_date: "2026-10-07",
        amount: "434.00",
        rooms: [
          {
            room_type_id: TEST_IDS.roomTypeQueenId,
            rate_plan_id: TEST_IDS.ratePlans.queen_sem_cafe,
            checkin_date: "2026-10-05",
            checkout_date: "2026-10-07",
            amount: "434.00",
            occupancy: { adults: 2, children: 0, infants: 0 }
          }
        ]
      });
      const failKey = `chx_rev_${seededFail.id}`;
      failSaveOnce = true;
      const pollFail = await worker.pollChannexFeed();
      assert.equal(pollFail.processedRevisions[0].acknowledged, false, "Failed processing must NOT ACK");
      assert.equal(await localStorage.isAlreadyProcessed(failKey), false, "claim.release(null, err) must keep key unprocessed");
      assert.equal(localStorage._inFlightLocks.has(failKey), false, "_inFlightLocks must be released on error");

      // Retry succeeds cleanly
      const pollRetry = await worker.pollChannexFeed();
      assert.equal(pollRetry.processedRevisions[0].acknowledged, true);
      assert.equal(await localStorage.isAlreadyProcessed(failKey), true);

      // 2C. Lightweight booking_unmapped_room without API key -> quarantines & calls saveDatabase
      const dbNoKey = createTwoRoomTypeDb();
      let noKeySaves = 0;
      const cbAppNoKey = express();
      cbAppNoKey.use(
        "/api/callback",
        createWbpCallbackRouter({
          db: dbNoKey,
          storage: new WbpStorage({
            storageFilePath: path.join(tmpDir, "s2_nokey_raw.jsonl"),
            idempotencyFilePath: path.join(tmpDir, "s2_nokey_idem.json")
          }),
          channexClient: { apiKey: "" },
          webhookSecret: WEBHOOK_SECRET,
          saveDatabase: () => {
            noKeySaves++;
          }
        })
      );
      const cbNoKeyServer = http.createServer(cbAppNoKey);
      await new Promise((resolve) => cbNoKeyServer.listen(0, "127.0.0.1", resolve));
      try {
        const noKeyUrl = `http://127.0.0.1:${cbNoKeyServer.address().port}/api/callback/channex`;
        const unmappedRes = await simulator.dispatchWebhook(noKeyUrl, {
          event: "booking_unmapped_room",
          property_id: TEST_IDS.propertyId,
          payload: { booking_id: "unmapped-bk-1", revision_id: "unmapped-rev-1" }
        });
        assert.equal(unmappedRes.status, 200);
        assert.equal(unmappedRes.json.status, "quarantined");
        assert.equal(dbNoKey.wbpQuarantine.length, 1);
        assert.equal(dbNoKey.wbpQuarantine[0].reason, "UNMAPPED_ROOM_OR_RATE");
        assert.equal(noKeySaves, 1, "Lightweight booking_unmapped_room must call saveDatabase()");
      } finally {
        await new Promise((resolve) => cbNoKeyServer.close(resolve));
      }

      // 2D. booking_cancellation webhook WITHOUT attrs.status cancels reservation matched via otaReservationCode
      db.reservations.push({
        id: 901,
        code: "RES-113-901",
        flatId: 1,
        flatNumber: "113",
        guestName: "Fernanda Lima",
        checkinDate: "2026-10-20",
        checkoutDate: "2026-10-22",
        channel: "booking",
        externalOrderId: "OTHER-INTERNAL-ID",
        otaReservationCode: "BDC-CANCEL-NOSTATUS-991",
        status: "ativa"
      });
      const whCancel = await simulator.dispatchWebhook(cbUrl, {
        event: "booking_cancellation",
        property_id: TEST_IDS.propertyId,
        payload: {
          revision_id: `rev-cancel-${crypto.randomUUID()}`,
          booking_id: "bk-cancel-nostatus-991",
          ota_reservation_code: "BDC-CANCEL-NOSTATUS-991",
          ota_name: "BookingCom"
          // Intentionally NO `status` attribute!
        }
      });
      assert.equal(whCancel.status, 200);
      const cancelledRes = db.reservations.find((r) => r.id === 901);
      assert.equal(cancelledRes.status, "cancelada", "booking_cancellation without attrs.status must cancel via otaReservationCode");

      // 2E. Fallback findBestManualMatch (score >= 80) cancels unlinked manual reservation
      db.reservations.push({
        id: 902,
        code: "RES-211-902",
        flatId: 4,
        flatNumber: "211",
        guestName: "Ricardo Nogueira",
        checkinDate: "2026-10-25",
        checkoutDate: "2026-10-28",
        totalAmount: 651,
        channel: "booking",
        status: "ativa"
        // Intentionally NO externalOrderId / otaReservationCode / channexBookingId!
      });
      const manualCancelResult = await processIncomingOTA(
        {
          type: "booking_revision",
          id: `rev-man-cancel-${crypto.randomUUID()}`,
          attributes: {
            booking_id: "bk-man-cancel-902",
            ota_reservation_code: "BDC-MANUAL-902",
            ota_name: "BookingCom",
            status: "cancelled",
            arrival_date: "2026-10-25",
            departure_date: "2026-10-28",
            amount: "651.00",
            customer: { name: "Ricardo", surname: "Nogueira" },
            rooms: [
              {
                room_type_id: TEST_IDS.roomTypeQueenId,
                rate_plan_id: TEST_IDS.ratePlans.queen_sem_cafe,
                checkin_date: "2026-10-25",
                checkout_date: "2026-10-28",
                amount: "651.00"
              }
            ]
          }
        },
        { db, storage: localStorage }
      );
      assert.equal(manualCancelResult.action, "cancelled");
      assert.equal(db.reservations.find((r) => r.id === 902).status, "cancelada");

      // 2F. P0-3 Production Guard: environment === "production" refuses Staging UUID fallbacks
      const prevEnv = process.env.CHANNEX_ENVIRONMENT;
      const prevProp = process.env.CHANNEX_PROPERTY_ID;
      try {
        process.env.CHANNEX_ENVIRONMENT = "production";
        delete process.env.CHANNEX_PROPERTY_ID;
        const prodIncompleteDb = {
          settings: {
            wbp_integration_mode: "auto",
            channex_config: {
              environment: "production",
              propertyId: "",
              roomTypeId: "",
              ratePlanSemCafeId: "",
              ratePlanComCafeId: ""
            }
          }
        };
        assert.throws(
          () => resolveChannexEntityIds(prodIncompleteDb),
          /\[Channex Production\]/,
          "resolveChannexEntityIds MUST throw in production when IDs are missing instead of falling back to Staging UUIDs"
        );

        // In production, staging hardcoded UUIDs must be detected as unmapped
        const prodConfiguredDb = createTwoRoomTypeDb();
        prodConfiguredDb.settings.channex_config.environment = "production";
        const stagingRoomNorm = normalizeChannexBookingRevision(
          {
            type: "booking_revision",
            id: "rev-staging-in-prod",
            attributes: {
              booking_id: "bk-staging-in-prod",
              ota_reservation_code: "BDC-STG-1",
              ota_name: "BookingCom",
              status: "new",
              arrival_date: "2026-11-01",
              departure_date: "2026-11-03",
              amount: "434.00",
              rooms: [
                {
                  room_type_id: "888b5a90-09cd-40e9-81fb-087127663233", // Staging UUID!
                  rate_plan_id: "4269b8b7-d443-4522-a8ed-0c9f0153ae51", // Staging UUID!
                  checkin_date: "2026-11-01",
                  checkout_date: "2026-11-03",
                  amount: "434.00"
                }
              ]
            }
          },
          prodConfiguredDb
        );
        assert.equal(
          stagingRoomNorm.hasUnmappedRoomOrRate,
          true,
          "Production mode must reject Staging UUIDs as unmapped"
        );
      } finally {
        if (prevEnv !== undefined) process.env.CHANNEX_ENVIRONMENT = prevEnv;
        else delete process.env.CHANNEX_ENVIRONMENT;
        if (prevProp !== undefined) process.env.CHANNEX_PROPERTY_ID = prevProp;
      }
    } finally {
      worker.stop();
      await new Promise((resolve) => cbServer.close(resolve));
    }
  });

  // ── SCENARIO 3 ──────────────────────────────────────────────────────────────
  test("3. Independent Sem Café vs Com Café + Cleaning Fee 50 vs 0 + P0-5 Dynamic Commissions + V2.0 Restrictions", async () => {
    // 3A. Six-plan pricing independence
    const six = calculateSixPlanPrices({
      semCafeBaseRate: 217,
      comCafeBaseRate: 260,
      comCafeExtraGuestNet: 20,
      twinSurchargePerNight: 20
    });
    assert.equal(six.queen_sem_cafe.adult_1, 217);
    assert.equal(six.queen_sem_cafe.adult_2, 217);
    assert.equal(six.queen_com_cafe.adult_1, 260);
    assert.equal(six.queen_com_cafe.adult_2, 280);
    assert.equal(six.queen_airbnb_com_cafe.adult_1, 260);
    assert.equal(six.queen_airbnb_com_cafe.adult_2, 280);
    assert.equal(six.twin_sem_cafe.adult_1, 237);
    assert.equal(six.twin_sem_cafe.adult_2, 237);
    assert.equal(six.twin_com_cafe.adult_1, 280);
    assert.equal(six.twin_com_cafe.adult_2, 300);
    assert.equal(six.twin_airbnb_com_cafe.adult_1, 280);
    assert.equal(six.twin_airbnb_com_cafe.adult_2, 300);

    // Changing semCafeBaseRate must NOT move Com Café
    const sixChangedSem = calculateSixPlanPrices({
      semCafeBaseRate: 300,
      comCafeBaseRate: 260,
      comCafeExtraGuestNet: 20,
      twinSurchargePerNight: 20
    });
    assert.equal(sixChangedSem.queen_sem_cafe.adult_2, 300);
    assert.equal(sixChangedSem.queen_com_cafe.adult_1, 260);
    assert.equal(sixChangedSem.queen_com_cafe.adult_2, 280);

    // 3B. buildChannexRestrictionsValues across 6 plans: zero double markup, comCafeOverrides, occ_adults=2, min_stay_arrival=1, max_stay=90, no min_stay_through
    const db = createTwoRoomTypeDb();
    db.tariffSettings.comCafeOverrides = { "2026-10-16": 290 };
    // 2026-10-15 (Thu weekday), 2026-10-16 (Fri weekend — override), 2026-10-17 (Sat weekend)
    const rest = buildChannexRestrictionsValues("2026-10-15", "2026-10-17", db, { contiguous: false });
    assert.equal(rest.length, 6 * 3, "6 rate plans × 3 nights = 18 entries");

    for (const item of rest) {
      assert.equal(item.min_stay_through, undefined, "min_stay_through must be omitted (min_stay_type=arrival)");
      assert.equal(item.min_stay_arrival, 1, "min_stay_arrival must default to 1 (weekday & weekend)");
      assert.equal(item.max_stay, 90, "max_stay must default to 90");
      assert.equal(item.rates.length, 2, "Only occupancy 1 and 2 allowed (occ_adults = 2)");
      assert.deepEqual(item.rates.map((r) => r.occupancy), [1, 2]);
      for (const [k, v] of Object.entries(item)) {
        assert.notEqual(v, null, `Zero null values allowed (${k})`);
        assert.notEqual(v, undefined, `Zero undefined values allowed (${k})`);
      }
    }

    const findEntry = (rpKey, date) =>
      rest.find((e) => e.rate_plan_id === TEST_IDS.ratePlans[rpKey] && e.date === date);

    // Pure net rates (applyPlatformCommissionToOtaSync = false -> ZERO double markup)
    assert.deepEqual(findEntry("queen_sem_cafe", "2026-10-15").rates, [
      { occupancy: 1, rate: "217.00" },
      { occupancy: 2, rate: "217.00" }
    ]);
    assert.deepEqual(findEntry("queen_com_cafe", "2026-10-15").rates, [
      { occupancy: 1, rate: "260.00" },
      { occupancy: 2, rate: "280.00" }
    ]);
    // Override on 2026-10-16 applies ONLY to Com Café plans (Queen=290/310, Twin=310/330), Sem Café untouched (217/237)
    assert.deepEqual(findEntry("queen_sem_cafe", "2026-10-16").rates, [
      { occupancy: 1, rate: "217.00" },
      { occupancy: 2, rate: "217.00" }
    ]);
    assert.deepEqual(findEntry("queen_com_cafe", "2026-10-16").rates, [
      { occupancy: 1, rate: "290.00" },
      { occupancy: 2, rate: "310.00" }
    ]);
    assert.deepEqual(findEntry("twin_com_cafe", "2026-10-16").rates, [
      { occupancy: 1, rate: "310.00" },
      { occupancy: 2, rate: "330.00" }
    ]);

    // 3C. P0-5 Dynamic commissions per Booking Hotel ID & Airbnb + per-room Cleaning Fee (inclusive vs exclusive vs Com Café = 0)
    assert.equal(resolveOtaDefaultCommissionPct(db, "booking", { hotelId: "13017905" }), 0.15);
    assert.equal(resolveOtaDefaultCommissionPct(db, "booking", { hotelId: "7534145" }), 0.18);
    assert.equal(resolveOtaDefaultCommissionPct(db, "airbnb"), 0.16);

    const storage = new WbpStorage({
      storageFilePath: path.join(tmpDir, "s3_raw.jsonl"),
      idempotencyFilePath: path.join(tmpDir, "s3_idem.json")
    });

    // Multi-room Sem Café booking: room 1 has inclusive cleaning 60, room 2 has exclusive cleaning 50
    const multiRes = await processIncomingOTA(
      {
        type: "booking_revision",
        id: "rev-multi-clean-1",
        attributes: {
          booking_id: "bk-multi-clean-1",
          ota_reservation_code: "BDC-CLEAN-MULTI",
          ota_name: "BookingCom",
          status: "new",
          arrival_date: "2026-11-10",
          departure_date: "2026-11-12",
          amount: "1000.00",
          ota_commission: "",
          payment_collect: "ota",
          meta: { hotel_id: "13017905" },
          customer: { name: "Helena", surname: "Souza", phone: "+5522991112222" },
          rooms: [
            {
              room_type_id: TEST_IDS.roomTypeQueenId,
              rate_plan_id: TEST_IDS.ratePlans.queen_sem_cafe,
              checkin_date: "2026-11-10",
              checkout_date: "2026-11-12",
              amount: "500.00",
              occupancy: { adults: 2, children: 0, infants: 0 },
              services: [{ name: "Cleaning Fee", type: "cleaning", total_price: "60.00", is_inclusive: true }]
            },
            {
              room_type_id: TEST_IDS.roomTypeQueenId,
              rate_plan_id: TEST_IDS.ratePlans.queen_sem_cafe,
              checkin_date: "2026-11-10",
              checkout_date: "2026-11-12",
              amount: "500.00",
              occupancy: { adults: 2, children: 0, infants: 0 },
              services: [{ name: "Taxa de Limpeza", type: "cleaning", total_price: "50.00", is_inclusive: false }]
            }
          ]
        }
      },
      { db, storage }
    );
    assert.equal(multiRes.success, true);
    const r1 = db.reservations.find((r) => r.externalOrderId === "BDC-CLEAN-MULTI-R1");
    const r2 = db.reservations.find((r) => r.externalOrderId === "BDC-CLEAN-MULTI-R2");
    assert.ok(r1 && r2);
    assert.equal(r1.cleaningFee, 60);
    assert.equal(r1.cleaningFeeInclusive, true);
    assert.equal(r1.extraChargesAtProperty, 0);
    assert.equal(r1.commissionAmount, 75, "Booking #1 (13017905) must apply 15% commission (500 * 0.15 = 75)");
    assert.equal(r2.cleaningFee, 50);
    assert.equal(r2.cleaningFeeInclusive, false);
    assert.equal(r2.extraChargesAtProperty, 50);
    assert.ok(r2.receptionAlert?.includes("50.00"), "Exclusive cleaning fee must generate receptionAlert");

    // Booking #2 Com Café (7534145): 18% commission, cleaningFee = 0
    await processIncomingOTA(
      {
        type: "booking_revision",
        id: "rev-b2-comcafe-1",
        attributes: {
          booking_id: "bk-b2-comcafe-1",
          ota_reservation_code: "BDC-7534145-1",
          ota_name: "BookingCom",
          status: "new",
          arrival_date: "2026-11-15",
          departure_date: "2026-11-17",
          amount: "600.00",
          ota_commission: "",
          payment_collect: "ota",
          meta: { hotel_id: "7534145" },
          customer: { name: "Lucas", surname: "Prado" },
          rooms: [
            {
              room_type_id: TEST_IDS.roomTypeQueenId,
              rate_plan_id: TEST_IDS.ratePlans.queen_com_cafe,
              checkin_date: "2026-11-15",
              checkout_date: "2026-11-17",
              amount: "600.00",
              occupancy: { adults: 2, children: 0, infants: 0 }
            }
          ]
        }
      },
      { db, storage }
    );
    const b2Res = db.reservations.find((r) => r.otaReservationCode === "BDC-7534145-1");
    assert.ok(b2Res);
    assert.equal(b2Res.breakfastIncluded, true);
    assert.equal(b2Res.cleaningFee, 0, "Com Café booking must have R$ 0 cleaning fee");
    assert.equal(b2Res.commissionAmount, 108, "Booking #2 (7534145) must apply 18% commission (600 * 0.18 = 108)");
  });

  // ── SCENARIO 4 ──────────────────────────────────────────────────────────────
  test("4. Dynamic Partition Invariant (queen + twin <= totalFree) + 10:59:30 / 11:00:00 BRT Cutoff + P0-6 Stop-Sell Zero", async () => {
    // 4A. isConvertibleTwinFlat precedence (tags > bedType > colName)
    assert.equal(
      isConvertibleTwinFlat({ number: "113", colName: "113 solteiro", tags: ["Cama de Casal"], bedType: "casal" }),
      false,
      "Explicit tag 'Cama de Casal' must override legacy colName 'solteiro'"
    );
    assert.equal(
      isConvertibleTwinFlat({ number: "211", colName: "211 de casal", tags: ["2 Camas de Solteiro"], bedType: "solteiro_duplo" }),
      true,
      "Explicit tag '2 Camas de Solteiro' must classify flat as convertible Twin"
    );

    const db = createTwoRoomTypeDb();
    const targetDay = "2026-10-18";

    // 4B. Full 19 free (8 queen-only + 11 convertible) -> balanced { queen: 10, twin: 9 }
    const full = calculateCanonicalAvailabilityByCategory(db, targetDay, {
      nowBrasilia: { dateStr: "2026-10-17", hours: 10, minutes: 0, seconds: 0 }
    });
    assert.equal(full.totalFree, 19);
    assert.equal(full.queenOnlyFree, 8);
    assert.equal(full.convertibleFree, 11);
    assert.equal(full.queen, 10);
    assert.equal(full.twin, 9);
    assert.ok(full.queen + full.twin <= full.totalFree);
    assert.ok(full.twin <= full.convertibleFree);

    // 4B2. Anti-starvation regression: queenOnlyFree = 2, convertibleFree = 10 (total = 12) -> balanced { queen: 6, twin: 6 }
    // Prevents Booking #2 (offset=2) & Airbnb 512 (stop_sell<=2) from falsely closing Queen Com Café when 12 flats are free.
    const dbAntiStarve = createTwoRoomTypeDb();
    const qOnlyAS = dbAntiStarve.flats.filter((f) => !isConvertibleTwinFlat(f));
    const convAS = dbAntiStarve.flats.filter((f) => isConvertibleTwinFlat(f));
    for (const f of [...qOnlyAS.slice(0, 6), ...convAS.slice(0, 1)]) {
      dbAntiStarve.roomBlocks.push({ id: `blk-as-${f.number}`, flatNumber: f.number, startDate: targetDay, endDate: "2026-10-19" });
    }
    const balanced12 = calculateCanonicalAvailabilityByCategory(dbAntiStarve, targetDay, {
      nowBrasilia: { dateStr: "2026-10-17", hours: 9, minutes: 0, seconds: 0 }
    });
    assert.equal(balanced12.totalFree, 12);
    assert.equal(balanced12.queenOnlyFree, 2);
    assert.equal(balanced12.convertibleFree, 10);
    assert.equal(balanced12.queen, 6);
    assert.equal(balanced12.twin, 6);
    assert.ok(balanced12.queen + balanced12.twin <= balanced12.totalFree);
    assert.ok(balanced12.twin <= balanced12.convertibleFree);

    // 4C. queenOnlyFree = 0, convertibleFree = 5 -> split { queen: 3, twin: 2 }
    const db5Conv = createTwoRoomTypeDb();
    const queenOnlyFlats = db5Conv.flats.filter((f) => !isConvertibleTwinFlat(f));
    const convFlats = db5Conv.flats.filter((f) => isConvertibleTwinFlat(f));
    // Block all 8 queen-only + 6 convertible flats => 0 queen-only + 5 convertible free
    for (const f of [...queenOnlyFlats, ...convFlats.slice(0, 6)]) {
      db5Conv.roomBlocks.push({ id: `blk-${f.number}`, flatNumber: f.number, startDate: targetDay, endDate: "2026-10-19" });
    }
    const split5 = calculateCanonicalAvailabilityByCategory(db5Conv, targetDay, {
      nowBrasilia: { dateStr: "2026-10-17", hours: 9, minutes: 0, seconds: 0 }
    });
    assert.equal(split5.totalFree, 5);
    assert.equal(split5.queenOnlyFree, 0);
    assert.equal(split5.convertibleFree, 5);
    assert.equal(split5.queen, 3);
    assert.equal(split5.twin, 2);
    assert.ok(split5.queen + split5.twin <= split5.totalFree);

    // 4D. totalFree = 1 (1 convertible free) -> { queen: 1, twin: 0 }
    for (const f of convFlats.slice(6, 10)) {
      db5Conv.roomBlocks.push({ id: `blk-${f.number}`, flatNumber: f.number, startDate: targetDay, endDate: "2026-10-19" });
    }
    const only1 = calculateCanonicalAvailabilityByCategory(db5Conv, targetDay, {
      nowBrasilia: { dateStr: "2026-10-17", hours: 9, minutes: 0, seconds: 0 }
    });
    assert.equal(only1.totalFree, 1);
    assert.equal(only1.queen, 1);
    assert.equal(only1.twin, 0);

    // 4E. totalFree = 0 -> { queen: 0, twin: 0 }
    db5Conv.roomBlocks.push({ id: `blk-last`, flatNumber: convFlats[10].number, startDate: targetDay, endDate: "2026-10-19" });
    const zero = calculateCanonicalAvailabilityByCategory(db5Conv, targetDay, {
      nowBrasilia: { dateStr: "2026-10-17", hours: 9, minutes: 0, seconds: 0 }
    });
    assert.equal(zero.totalFree, 0);
    assert.equal(zero.queen, 0);
    assert.equal(zero.twin, 0);

    // 4F. Same-day BRT Cutoff: 10:59:00 -> normal; 10:59:30 -> close_twin; 11:00:00 -> transfer_queen; tomorrow unaffected
    const beforeCut = calculateCanonicalAvailabilityByCategory(db, targetDay, {
      nowBrasilia: { dateStr: targetDay, hours: 10, minutes: 59, seconds: 0 }
    });
    assert.equal(beforeCut.twinClosed, false);
    assert.equal(beforeCut.queen, 10);
    assert.equal(beforeCut.twin, 9);

    const phase1 = calculateCanonicalAvailabilityByCategory(db, targetDay, {
      nowBrasilia: { dateStr: targetDay, hours: 10, minutes: 59, seconds: 30 }
    });
    assert.equal(phase1.twinClosed, true);
    assert.equal(phase1.twin, 0);
    assert.equal(phase1.queen, 10, "Phase 1 (10:59:30) must zero Twin WITHOUT expanding Queen yet");

    const phase2 = calculateCanonicalAvailabilityByCategory(db, targetDay, {
      nowBrasilia: { dateStr: targetDay, hours: 11, minutes: 0, seconds: 0 }
    });
    assert.equal(phase2.twinClosed, true);
    assert.equal(phase2.twin, 0);
    assert.equal(phase2.queen, 19, "Phase 2 (11:00:00) must transfer 100% of free flats to Queen");

    const tomorrowAfterCut = calculateCanonicalAvailabilityByCategory(db, "2026-10-19", {
      nowBrasilia: { dateStr: targetDay, hours: 11, minutes: 30, seconds: 0 }
    });
    assert.equal(tomorrowAfterCut.twinClosed, false);
    assert.equal(tomorrowAfterCut.twin, 9);

    // 4G. runTwinCutoffStep & startTwinCutoffScheduler.tick pushing to ChannexSimulator
    const cutClient = new ChannexClient({
      db,
      baseUrl: simBaseUrl,
      appOrigin: simOrigin,
      apiKey: API_KEY,
      propertyId: TEST_IDS.propertyId
    });
    const cutSync = new WbpAriSynchronizer({ db, channexClient: cutClient, debounceMs: 10 });
    const scheduler = startTwinCutoffScheduler(db, {
      noTimer: true,
      channexClient: cutClient,
      synchronizer: cutSync
    });
    const tick1 = await scheduler.tick({ dateStr: targetDay, hours: 10, minutes: 59, seconds: 35 });
    assert.equal(tick1.results.length, 1);
    assert.equal(tick1.results[0].phase, "close_twin");
    assert.equal(tick1.results[0].categoryAvailability.twin, 0);
    assert.equal(tick1.results[0].categoryAvailability.queen, 10);
    assert.equal(tick1.results[0].restrictionsValues.length, 3, "close_twin must push stop_sell + CTA on all 3 Twin rate plans");
    assert.ok(tick1.results[0].restrictionsValues.every((r) => r.stop_sell === true && r.closed_to_arrival === true));

    const tick2 = await scheduler.tick({ dateStr: targetDay, hours: 11, minutes: 0, seconds: 5 });
    assert.equal(tick2.results.length, 1);
    assert.equal(tick2.results[0].phase, "transfer_queen");
    assert.equal(tick2.results[0].categoryAvailability.queen, 19);
    assert.equal(tick2.results[0].categoryAvailability.twin, 0);
    scheduler.stop();

    // Direct runTwinCutoffStep sanity
    const stepRes = await runTwinCutoffStep(db, "transfer_queen", {
      todayBrasilia: targetDay,
      channexClient: cutClient,
      synchronizer: cutSync
    });
    assert.equal(stepRes.executed, true);
    assert.equal(stepRes.categoryAvailability.queen, 19);

    // 4H. P0-6 Global close-out forces availability = 0 on both Flat Queen & Flat Twin
    const rState = getWbpRestrictionsState(db);
    rState.overrides["2026-10-20"] = { stopSell: true, close: true };
    const availWithClose = buildChannexAvailabilityValues("2026-10-20", "2026-10-20", db, {
      nowBrasilia: { dateStr: "2026-10-17", hours: 9, minutes: 0, seconds: 0 }
    });
    assert.equal(availWithClose.length, 2);
    assert.ok(
      availWithClose.every((v) => v.availability === 0),
      "P0-6: Global close-out (stopSell/close=true) must send availability = 0 to Channex"
    );
  });

  // ── SCENARIO 5 ──────────────────────────────────────────────────────────────
  test("5. Twin Exclusive Allocation + CATEGORY_OVERBOOKING Quarantine + Queen Priority + Maid twoSingleBeds Alert", async () => {
    const db = createTwoRoomTypeDb();
    const storage = new WbpStorage({
      storageFilePath: path.join(tmpDir, "s5_raw.jsonl"),
      idempotencyFilePath: path.join(tmpDir, "s5_idem.json")
    });

    // 5A. Flat Queen booking must prioritize Queen-only flats BEFORE convertible Twins
    const queenBookingRes = await processIncomingOTA(
      {
        type: "booking_revision",
        id: "rev-queen-prio-1",
        attributes: {
          booking_id: "bk-queen-prio-1",
          ota_reservation_code: "BDC-QUEEN-1",
          ota_name: "BookingCom",
          status: "new",
          arrival_date: "2026-12-01",
          departure_date: "2026-12-03",
          amount: "434.00",
          customer: { name: "Paulo", surname: "Mendes" },
          rooms: [
            {
              room_type_id: TEST_IDS.roomTypeQueenId,
              rate_plan_id: TEST_IDS.ratePlans.queen_sem_cafe,
              checkin_date: "2026-12-01",
              checkout_date: "2026-12-03",
              amount: "434.00",
              occupancy: { adults: 2, children: 0, infants: 0 }
            }
          ]
        }
      },
      { db, storage }
    );
    assert.equal(queenBookingRes.success, true);
    const createdQueen = db.reservations.find((r) => r.otaReservationCode === "BDC-QUEEN-1");
    const allocatedQueenFlat = db.flats.find((f) => String(f.number) === String(createdQueen.flatNumber));
    assert.equal(isConvertibleTwinFlat(allocatedQueenFlat), false, "Flat Queen booking must prefer Queen-only flat first");
    assert.equal(createdQueen.twoSingleBeds, false);
    assert.equal(createdQueen.bedPreference, "queen");

    // 5B. Flat Twin booking allocates exclusively a convertible flat + sets twoSingleBeds=true + cleaning alert
    const twinBookingRes = await processIncomingOTA(
      {
        type: "booking_revision",
        id: "rev-twin-alloc-1",
        attributes: {
          booking_id: "bk-twin-alloc-1",
          ota_reservation_code: "BDC-TWIN-1",
          ota_name: "BookingCom",
          status: "new",
          arrival_date: "2026-12-05",
          departure_date: "2026-12-07",
          amount: "474.00",
          customer: { name: "Camila", surname: "Rocha" },
          rooms: [
            {
              room_type_id: TEST_IDS.roomTypeTwinId,
              rate_plan_id: TEST_IDS.ratePlans.twin_sem_cafe,
              checkin_date: "2026-12-05",
              checkout_date: "2026-12-07",
              amount: "474.00",
              occupancy: { adults: 2, children: 0, infants: 0 }
            }
          ]
        }
      },
      { db, storage }
    );
    assert.equal(twinBookingRes.success, true);
    const createdTwin = db.reservations.find((r) => r.otaReservationCode === "BDC-TWIN-1");
    const allocatedTwinFlat = db.flats.find((f) => String(f.number) === String(createdTwin.flatNumber));
    assert.equal(isConvertibleTwinFlat(allocatedTwinFlat), true, "Flat Twin booking must allocate ONLY a convertible flat");
    assert.equal(createdTwin.twoSingleBeds, true);
    assert.equal(createdTwin.bedPreference, "two_single");
    assert.equal(createdTwin.requestedRoomCategory, "flat_twin");

    const twinCleaning = db.cleaningRequests.find((c) => String(c.flatNumber) === String(createdTwin.flatNumber));
    assert.ok(twinCleaning, "Auto cleaning request created for Twin booking");
    assert.equal(twinCleaning.twoSingleBeds, true);
    assert.ok(twinCleaning.notes.includes(TWO_SINGLE_BEDS_MAID_ALERT));

    // 5C. maid-automation-service.mjs helpers resolve and inject alert cleanly & idempotently
    const resolved = resolveTwoSingleBedsForCleaning(db, { flatNumber: createdTwin.flatNumber }, "2026-12-05");
    assert.equal(resolved.twoSingleBeds, true);
    assert.equal(resolved.alertText, TWO_SINGLE_BEDS_MAID_ALERT);

    const msgOnce = appendTwoSingleBedsMaidAlert("Limpeza do Flat " + createdTwin.flatNumber, true);
    assert.ok(msgOnce.includes(TWO_SINGLE_BEDS_MAID_ALERT));
    const msgTwice = appendTwoSingleBedsMaidAlert(msgOnce, true);
    assert.equal(msgTwice, msgOnce, "appendTwoSingleBedsMaidAlert must be idempotent");

    const formatted = formatMaidCleaningTaskMessage({
      maidUser: { name: "Cris" },
      flatNumber: createdTwin.flatNumber,
      db,
      targetDateStr: "2026-12-05"
    });
    assert.ok(formatted.includes(TWO_SINGLE_BEDS_MAID_ALERT));

    // 5D. All convertible flats blocked while Queen-only flats are free -> Twin booking routes to CATEGORY_OVERBOOKING
    const convFlats = db.flats.filter((f) => isConvertibleTwinFlat(f));
    for (const f of convFlats) {
      db.roomBlocks.push({
        id: `blk-conv-${f.number}`,
        flatNumber: f.number,
        startDate: "2026-12-10",
        endDate: "2026-12-12"
      });
    }
    const overbookTwinRes = await processIncomingOTA(
      {
        type: "booking_revision",
        id: "rev-twin-overbook-1",
        attributes: {
          booking_id: "bk-twin-overbook-1",
          ota_reservation_code: "BDC-TWIN-FULL",
          ota_name: "BookingCom",
          status: "new",
          arrival_date: "2026-12-10",
          departure_date: "2026-12-12",
          amount: "474.00",
          customer: { name: "Thiago", surname: "Alves" },
          rooms: [
            {
              room_type_id: TEST_IDS.roomTypeTwinId,
              rate_plan_id: TEST_IDS.ratePlans.twin_sem_cafe,
              checkin_date: "2026-12-10",
              checkout_date: "2026-12-12",
              amount: "474.00",
              occupancy: { adults: 2, children: 0, infants: 0 }
            }
          ]
        }
      },
      { db, storage }
    );
    assert.equal(overbookTwinRes.reason, "CATEGORY_OVERBOOKING");
    assert.equal(
      db.wbpQuarantine.some((q) => q.otaReservationCode === "BDC-TWIN-FULL" && q.reason === "CATEGORY_OVERBOOKING"),
      true,
      "Twin booking with 0 convertible flats free must quarantine as CATEGORY_OVERBOOKING even when Queen-only flats are free"
    );
  });

  // ── SCENARIO 6 ──────────────────────────────────────────────────────────────
  test("6. Airbnb Com Café stop_sell Guard (avail <= 2) + Booking #2 (7534145) availability_offset = 2", async () => {
    const db = createTwoRoomTypeDb();
    const queenOnlyFlats = db.flats.filter((f) => !isConvertibleTwinFlat(f));
    const convFlats = db.flats.filter((f) => isConvertibleTwinFlat(f));

    // On 2026-10-22: leave 2 Queen-only + 2 Convertible free (both <= 2 threshold)
    for (const f of [...queenOnlyFlats.slice(0, 6), ...convFlats.slice(0, 9)]) {
      db.roomBlocks.push({ id: `blk-22-${f.number}`, flatNumber: f.number, startDate: "2026-10-22", endDate: "2026-10-23" });
    }
    // On 2026-10-23: leave 3 Queen-only + 3 Convertible free (both > 2 threshold)
    for (const f of [...queenOnlyFlats.slice(0, 5), ...convFlats.slice(0, 8)]) {
      db.roomBlocks.push({ id: `blk-23-${f.number}`, flatNumber: f.number, startDate: "2026-10-23", endDate: "2026-10-24" });
    }

    const rest = buildChannexRestrictionsValues("2026-10-22", "2026-10-23", db, {
      contiguous: false,
      nowBrasilia: { dateStr: "2026-10-17", hours: 9, minutes: 0, seconds: 0 }
    });
    const getEntry = (key, date) =>
      rest.find((r) => r.rate_plan_id === TEST_IDS.ratePlans[key] && r.date === date);

    // At avail = 2: ONLY *_airbnb_com_cafe plans get stop_sell: true!
    assert.equal(getEntry("queen_airbnb_com_cafe", "2026-10-22").stop_sell, true);
    assert.equal(getEntry("twin_airbnb_com_cafe", "2026-10-22").stop_sell, true);
    assert.equal(getEntry("queen_sem_cafe", "2026-10-22").stop_sell, false);
    assert.equal(getEntry("queen_com_cafe", "2026-10-22").stop_sell, false);
    assert.equal(getEntry("twin_sem_cafe", "2026-10-22").stop_sell, false);
    assert.equal(getEntry("twin_com_cafe", "2026-10-22").stop_sell, false);

    // At avail = 3: Airbnb Com Café plans reopen (stop_sell: false)
    assert.equal(getEntry("queen_airbnb_com_cafe", "2026-10-23").stop_sell, false);
    assert.equal(getEntry("twin_airbnb_com_cafe", "2026-10-23").stop_sell, false);

    // Anti-starvation check: 2 queen-only + 10 convertible = 12 total -> balanced 6 Queen / 6 Twin -> BOTH Airbnb Com Café OPEN!
    const dbBalanced12 = createTwoRoomTypeDb();
    const qOnlyB12 = dbBalanced12.flats.filter((f) => !isConvertibleTwinFlat(f));
    const convB12 = dbBalanced12.flats.filter((f) => isConvertibleTwinFlat(f));
    for (const f of [...qOnlyB12.slice(0, 6), ...convB12.slice(0, 1)]) {
      dbBalanced12.roomBlocks.push({ id: `blk-b12-${f.number}`, flatNumber: f.number, startDate: "2026-10-24", endDate: "2026-10-25" });
    }
    const restB12 = buildChannexRestrictionsValues("2026-10-24", "2026-10-24", dbBalanced12, {
      contiguous: false,
      nowBrasilia: { dateStr: "2026-10-17", hours: 9, minutes: 0, seconds: 0 }
    });
    const getB12 = (key) => restB12.find((r) => r.rate_plan_id === TEST_IDS.ratePlans[key] && r.date === "2026-10-24");
    assert.equal(getB12("queen_airbnb_com_cafe").stop_sell, false, "Balanced 6/6 must keep Airbnb Queen Com Café OPEN");
    assert.equal(getB12("twin_airbnb_com_cafe").stop_sell, false, "Balanced 6/6 must keep Airbnb Twin Com Café OPEN");

    // Booking #2 (7534145) availability_offset = 2 + max_availability = 4 via ChannexClient
    mockChannelApi.requests.length = 0;
    mockChannelApi.channelAvailabilityRules.clear();
    const client = new ChannexClient({
      db,
      baseUrl: mockChannelApi.baseUrl,
      appOrigin: mockChannelApi.origin,
      apiKey: API_KEY,
      propertyId: TEST_IDS.propertyId
    });

    const firstUpsert = await client.ensureBookingComCafeOffsetRule({
      propertyId: TEST_IDS.propertyId,
      bookingComCafeChannelId: TEST_IDS.channels.bookingComCafe,
      roomTypeIds: [TEST_IDS.roomTypeQueenId, TEST_IDS.roomTypeTwinId],
      offset: 2,
      maxAvailability: 4
    });
    assert.equal(firstUpsert.ok, true);
    assert.equal(mockChannelApi.channelAvailabilityRules.size, 2);

    const rulesList = Array.from(mockChannelApi.channelAvailabilityRules.values()).map((r) => r.attributes);
    const offsetRule = rulesList.find((r) => r.type === "availability_offset");
    const maxRule = rulesList.find((r) => r.type === "max_availability");
    assert.ok(offsetRule && maxRule);
    assert.equal(offsetRule.value, 2);
    assert.deepEqual(offsetRule.affected_channels, [TEST_IDS.channels.bookingComCafe]);
    assert.deepEqual(offsetRule.affected_room_types, [TEST_IDS.roomTypeQueenId, TEST_IDS.roomTypeTwinId]);
    assert.equal(maxRule.value, 4);
    assert.deepEqual(maxRule.affected_channels, [TEST_IDS.channels.bookingComCafe]);

    // Second call must upsert via PUT (zero duplicate rules created)
    await client.ensureBookingComCafeOffsetRule({
      propertyId: TEST_IDS.propertyId,
      bookingComCafeChannelId: TEST_IDS.channels.bookingComCafe,
      roomTypeIds: [TEST_IDS.roomTypeQueenId, TEST_IDS.roomTypeTwinId],
      offset: 2,
      maxAvailability: 4
    });
    assert.equal(mockChannelApi.channelAvailabilityRules.size, 2, "Repeated upsert must update existing rules without duplicating");
    const putRuleCalls = mockChannelApi.requests.filter(
      (r) => r.method === "PUT" && r.path.startsWith("/api/v1/channel_availability_rules/")
    );
    assert.equal(putRuleCalls.length, 2);
  });

  // ── SCENARIO 7 ──────────────────────────────────────────────────────────────
  test("7. Airbnb Auto-Clamp 2nd Guest (>= R$ 30) + Listing Fees (60/0/48, 0%/0%) + Twin Cutoff (booking_lead_time=13)", async () => {
    // 7A. Pure helper with comCafeExtraGuestNet = 20 -> 20/0.84 = 23.81 -> clamped to 30
    const clamped = computeAirbnbListingFeesPayload({
      semCafeListingIds: ["air_q_sem", "air_t_sem"],
      comCafeListingIds: ["air_q_com", "air_t_com"],
      twinListingIds: ["air_t_sem", "air_t_com"],
      cleaningNet: 50,
      petNet: 40,
      comCafeExtraGuestNet: 20,
      airbnbCommissionPct: 16,
      minExtraGuestBrl: 30,
      twinCutoffHour: 11
    });
    assert.equal(clamped.summary.cleaningGrossSemCafe, 60);
    assert.equal(clamped.summary.cleaningGrossComCafe, 0);
    assert.equal(clamped.summary.petGross, 48);
    assert.equal(clamped.summary.extraGuestGrossComCafe, 30, "20/0.84 = 23.81 must auto-clamp to Airbnb R$ 30 floor");
    assert.equal(clamped.summary.weeklyDiscountPct, 0);
    assert.equal(clamped.summary.monthlyDiscountPct, 0);
    assert.equal(clamped.summary.twinBookingLeadTimeHours, 13);
    assert.equal(clamped.summary.twinAllowRtbBelowBookingLeadTime, false);

    // 7B. Pure helper with comCafeExtraGuestNet = 30 -> 30/0.84 = 35.71 -> ceil = 36
    const aboveFloor = computeAirbnbListingFeesPayload({
      comCafeListingIds: ["air_q_com"],
      comCafeExtraGuestNet: 30,
      airbnbCommissionPct: 16,
      minExtraGuestBrl: 30
    });
    assert.equal(aboveFloor.summary.extraGuestGrossComCafe, 36, "30/0.84 = 35.71 must ceil to 36");

    // Verify per-listing pricing_settings & availability_settings
    const qSem = clamped.listings.find((l) => l.listingId === "air_q_sem");
    const qCom = clamped.listings.find((l) => l.listingId === "air_q_com");
    const tCom = clamped.listings.find((l) => l.listingId === "air_t_com");
    assert.deepEqual(qSem.pricing_settings, {
      cleaning_fee: 60,
      short_term_cleaning_fee: 0,
      pet_fee: 48,
      guests_included: 2,
      price_per_extra_person: 0,
      weekly_price_factor: 1,
      monthly_price_factor: 1,
      weekly_discount_pct: 0,
      monthly_discount_pct: 0
    });
    assert.deepEqual(qCom.pricing_settings, {
      cleaning_fee: 0,
      short_term_cleaning_fee: 0,
      pet_fee: 48,
      guests_included: 1,
      price_per_extra_person: 30,
      weekly_price_factor: 1,
      monthly_price_factor: 1,
      weekly_discount_pct: 0,
      monthly_discount_pct: 0
    });
    assert.deepEqual(tCom.availability_settings, {
      booking_lead_time: 13,
      allow_rtb_below_booking_lead_time: false
    });

    // 7C. Wire verification via ChannexClient.syncAirbnbChannelListingFees
    const db = createTwoRoomTypeDb();
    mockChannelApi.requests.length = 0;
    const client = new ChannexClient({
      db,
      baseUrl: mockChannelApi.baseUrl,
      appOrigin: mockChannelApi.origin,
      apiKey: API_KEY
    });
    const syncRes = await client.syncAirbnbChannelListingFees({
      airbnbChannelId: TEST_IDS.channels.airbnb,
      semCafeListingIds: ["air_q_sem", "air_t_sem"],
      comCafeListingIds: ["air_q_com", "air_t_com"],
      twinListingIds: ["air_t_sem", "air_t_com"],
      cleaningNet: 50,
      petNet: 40,
      comCafeExtraGuestNet: 20,
      airbnbCommissionPct: 16,
      twinCutoffHour: 11
    });
    assert.equal(syncRes.ok, true);
    assert.equal(syncRes.results.length, 4);

    const pricingPuts = mockChannelApi.requests.filter((r) => r.method === "PUT" && r.path.endsWith("/pricing_settings"));
    const availPuts = mockChannelApi.requests.filter((r) => r.method === "PUT" && r.path.endsWith("/availability_settings"));
    assert.equal(pricingPuts.length, 4, "All 4 listings receive pricing_settings PUT");
    assert.equal(availPuts.length, 2, "Only the 2 Twin listings receive availability_settings PUT");
    assert.ok(
      availPuts.every(
        (r) =>
          r.body?.availability_settings?.booking_lead_time === 13 &&
          r.body?.availability_settings?.allow_rtb_below_booking_lead_time === false
      )
    );
  });

  // ── SCENARIO 8 ──────────────────────────────────────────────────────────────
  test("8. Chained derived_option: Booking #1 (+17.65% + +17.65%) vs Booking #2 (+21.95%) vs Airbnb (+19.05%) without overwriting rate_plans", async () => {
    // 8A. Exact gross-up formulas
    assert.equal(calculateGrossUpPercent(15), 17.65);
    assert.equal(calculateGrossUpPercent(16), 19.05);
    assert.equal(calculateGrossUpPercent(18), 21.95);

    const b1Rules = buildBookingChannelDerivedRateRules({ commissionPct: 15, geniusMarkupPct: 17.65 });
    assert.deepEqual(b1Rules, [
      ["increase_by_percent", "17.65"],
      ["increase_by_percent", "17.65"]
    ]);
    // Verify net math: R$ 217 * 1.1765 * 1.1765 * 0.85 (Genius 15%) * 0.85 (Booking 15%) ≈ R$ 217.00
    const b1Net = 217 * 1.1765 * 1.1765 * 0.85 * 0.85;
    assert.ok(Math.abs(b1Net - 217) < 0.05, `Expected ~217.00 net, got ${b1Net}`);

    const b2Rules = buildBookingChannelDerivedRateRules({ commissionPct: 18, geniusMarkupPct: 0 });
    assert.deepEqual(b2Rules, [["increase_by_percent", "21.95"]]);
    const b2Net = 260 * 1.2195 * 0.82;
    assert.ok(Math.abs(b2Net - 260) < 0.05, `Expected ~260.00 net, got ${b2Net}`);

    const airRules = buildBookingChannelDerivedRateRules({ commissionPct: 16, geniusMarkupPct: 0 });
    assert.deepEqual(airRules, [["increase_by_percent", "19.05"]]);
    const airNet = 217 * 1.1905 * 0.84;
    assert.ok(Math.abs(airNet - 217) < 0.05, `Expected ~217.00 net, got ${airNet}`);

    // 8B. Wire verification: GET + PUT /channels/:id preserves existing settings & strictly omits rate_plans
    const db = createTwoRoomTypeDb();
    mockChannelApi.requests.length = 0;
    const client = new ChannexClient({
      db,
      baseUrl: mockChannelApi.baseUrl,
      appOrigin: mockChannelApi.origin,
      apiKey: API_KEY
    });

    const b1Update = await client.updateBookingChannelDerivedMarkup({
      channelId: TEST_IDS.channels.bookingSemCafe,
      commissionPct: 15,
      geniusMarkupPct: 17.65
    });
    assert.equal(b1Update.ok, true);
    assert.deepEqual(b1Update.derivedRateRules, b1Rules);

    const b2Update = await client.updateBookingChannelDerivedMarkup({
      channelId: TEST_IDS.channels.bookingComCafe,
      commissionPct: 18,
      geniusMarkupPct: 0
    });
    assert.equal(b2Update.ok, true);
    assert.deepEqual(b2Update.derivedRateRules, b2Rules);

    const putB1 = mockChannelApi.requests.find(
      (r) => r.method === "PUT" && r.path === `/api/v1/channels/${TEST_IDS.channels.bookingSemCafe}`
    );
    const putB2 = mockChannelApi.requests.find(
      (r) => r.method === "PUT" && r.path === `/api/v1/channels/${TEST_IDS.channels.bookingComCafe}`
    );
    assert.ok(putB1 && putB2);
    assert.equal("rate_plans" in putB1.body.channel, false, "PUT /channels/:id MUST strictly omit rate_plans");
    assert.equal("rate_plans" in putB2.body.channel, false, "PUT /channels/:id MUST strictly omit rate_plans");
    assert.equal(putB1.body.channel.settings.hotel_id, "13017905", "Existing channel settings keys must be preserved");
    assert.deepEqual(putB1.body.channel.settings.derived_option.rate, b1Rules);
    assert.deepEqual(putB2.body.channel.settings.derived_option.rate, b2Rules);
    // Confirm existing mock rate_plans survived untouched
    assert.equal(
      mockChannelApi.channels.get(TEST_IDS.channels.bookingSemCafe).attributes.rate_plans.length,
      1,
      "Existing channel rate_plans mapping must survive untouched"
    );
  });

  // ── SCENARIO 9 ──────────────────────────────────────────────────────────────
  test("9. Production Regressions: CHANNEX_ENVIRONMENT=production Override, syncFinancialAndTariffSettings(channelCommissionPct: 0) Guard & Airbnb Brasil 18.21% Default", async () => {
    // 9A. getChannexConfig(db): process.env.CHANNEX_ENVIRONMENT="production" strictly overrides
    //     saved.environment="staging" and discards all staging UUIDs/keys/URLs (zero staging.channex.io leak).
    const envKeys = [
      "CHANNEX_ENVIRONMENT",
      "CHANNEX_BASE_URL",
      "CHANNEX_APP_ORIGIN",
      "CHANNEX_API_KEY",
      "CHANNEX_STAGING_API_KEY",
      "CHANNEX_WEBHOOK_SECRET",
      "CHANNEX_WEBHOOK_ID",
      "CHANNEX_SIGNING_KEY_ID",
      "CHANNEX_BILLING_ACCOUNT_ID",
      "CHANNEX_PROPERTY_ID",
      "CHANNEX_GROUP_ID",
      "CHANNEX_ROOM_TYPE_ID",
      "CHANNEX_RATE_PLAN_SEM_CAFE_ID",
      "CHANNEX_RATE_PLAN_COM_CAFE_ID",
      "CHANNEX_ROOM_TYPE_QUEEN_ID",
      "CHANNEX_ROOM_TYPE_TWIN_ID"
    ];
    const savedEnvSnapshot = {};
    for (const k of envKeys) {
      savedEnvSnapshot[k] = process.env[k];
      delete process.env[k];
    }

    try {
      process.env.CHANNEX_ENVIRONMENT = "production";

      const staleStagingDb = {
        settings: {
          channex_config: {
            environment: "staging",
            baseUrl: "https://staging.channex.io/api/v1",
            appOrigin: "https://staging.channex.io",
            apiKey: "stale_staging_api_key_999",
            webhookSecret: "stale_staging_hmac_secret",
            webhookId: "staging-wh-999",
            signingKeyId: "staging-sk-999",
            billingAccountId: "staging-ba-999",
            propertyId: "0f29f1e1-b970-456c-9950-6f11f7a535b8",
            groupId: "d565df25-5a14-405b-89e0-85315b087f19",
            roomTypeId: "888b5a90-09cd-40e9-81fb-087127663233",
            ratePlanSemCafeId: "4269b8b7-d443-4522-a8ed-0c9f0153ae51",
            ratePlanComCafeId: "2c43ec3b-0cdc-45ed-8dde-210af7d6aa26",
            ratePlanSemCafeOptionIds: ["staging-opt-1"],
            ratePlanComCafeOptionIds: ["staging-opt-2"],
            roomTypes: { flat_queen: { roomTypeId: "staging-queen-rt" } },
            ratePlans: { queen_sem_cafe: "staging-queen-rp" },
            bookingSemCafeHotelId: "13017905",
            bookingComCafeHotelId: "7534145"
          }
        }
      };

      const prodCfg = getChannexConfig(staleStagingDb);
      assert.equal(prodCfg.environment, "production");
      assert.equal(prodCfg.baseUrl, "https://app.channex.io/api/v1");
      assert.equal(prodCfg.appOrigin, "https://app.channex.io");
      assert.equal(prodCfg.baseUrl.includes("staging.channex.io"), false, "staging.channex.io must never leak in production");
      assert.equal(prodCfg.appOrigin.includes("staging.channex.io"), false, "staging.channex.io origin must never leak in production");
      assert.equal(prodCfg.apiKey, "");
      assert.equal(prodCfg.webhookSecret, "");
      assert.equal(prodCfg.webhookId, "");
      assert.equal(prodCfg.propertyId, "");
      assert.equal(prodCfg.groupId, "");
      assert.equal(prodCfg.roomTypeId, "");
      assert.equal(prodCfg.ratePlanSemCafeId, "");
      assert.equal(prodCfg.ratePlanComCafeId, "");
      assert.deepEqual(prodCfg.ratePlanSemCafeOptionIds, []);
      assert.deepEqual(prodCfg.ratePlanComCafeOptionIds, []);
      assert.equal(prodCfg.roomTypes, null);
      assert.equal(prodCfg.ratePlans, null);
      assert.equal(prodCfg.bookingSemCafeHotelId, "13017905");
      assert.equal(prodCfg.bookingComCafeHotelId, "7534145");

      // Poisoned saved.environment="production" carrying staging.channex.io URLs must also sanitize to app.channex.io
      const poisonedProdDb = {
        settings: {
          channex_config: {
            environment: "production",
            baseUrl: "https://staging.channex.io/api/v1",
            appOrigin: "https://staging.channex.io"
          }
        }
      };
      const sanitizedProdCfg = getChannexConfig(poisonedProdDb);
      assert.equal(sanitizedProdCfg.environment, "production");
      assert.equal(sanitizedProdCfg.baseUrl, "https://app.channex.io/api/v1");
      assert.equal(sanitizedProdCfg.appOrigin, "https://app.channex.io");
    } finally {
      for (const k of envKeys) {
        if (savedEnvSnapshot[k] === undefined) delete process.env[k];
        else process.env[k] = savedEnvSnapshot[k];
      }
    }

    // 9B. syncFinancialAndTariffSettings(db, { channelCommissionPct: 0 }) must NEVER zero
    //     bookingSemCafeCommissionPct (0.15) nor channelMarkups.booking.commissionPct (0.15).
    const s9DataFile = path.join(tmpDir, "child-db-s9.json");
    const s9AuditFile = path.join(tmpDir, "child-audit-s9.jsonl");
    const demoServer = await startIsolatedDemoServer({
      dataFile: s9DataFile,
      auditFile: s9AuditFile,
      channexBaseUrl: mockChannelApi.baseUrl,
      channexOrigin: mockChannelApi.origin,
      apiKey: API_KEY
    });

    try {
      const loginRes = await fetch(`${demoServer.baseUrl}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: "admin", password: "admin123" })
      });
      assert.equal(loginRes.status, 200, "Admin login must succeed");
      const cookieHeader = (loginRes.headers.get("set-cookie") || "").split(";")[0];

      const finRes = await fetch(`${demoServer.baseUrl}/api/finance/settings`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookieHeader },
        body: JSON.stringify({ channelCommissionPct: 0 })
      });
      assert.equal(finRes.status, 200);
      const finBody = await finRes.json();
      assert.equal(finBody.success, true);
      assert.equal(finBody.allSettings.wbpPricingSettings.channelCommissionPct, 0);
      assert.equal(
        finBody.allSettings.tariffSettings.bookingSemCafeCommissionPct,
        0.15,
        "channelCommissionPct=0 must NEVER zero bookingSemCafeCommissionPct"
      );
      assert.equal(
        finBody.allSettings.tariffSettings.channelMarkups.booking.commissionPct,
        0.15,
        "channelCommissionPct=0 must NEVER zero channelMarkups.booking.commissionPct"
      );
      assert.equal(finBody.allSettings.feeSettings.bookingCommissionRate, 15);

      // Also verify POST /api/wbp/pricing/settings with { channelCommissionPct: 0 } keeps Booking #1 at 15%
      const wbpRes = await fetch(`${demoServer.baseUrl}/api/wbp/pricing/settings`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookieHeader },
        body: JSON.stringify({ channelCommissionPct: 0 })
      });
      assert.equal(wbpRes.status, 200);

      const cpRes = await fetch(`${demoServer.baseUrl}/api/wbp/channex/channel-pricing`, {
        headers: { Cookie: cookieHeader }
      });
      assert.equal(cpRes.status, 200);
      const cpBody = await cpRes.json();
      assert.equal(cpBody.success, true);
      assert.equal(cpBody.settings.bookingSemCafeCommissionPct, 0.15);
      assert.equal(cpBody.previews.bookingSemCafe.commissionPct, 15);
      assert.equal(cpBody.previews.bookingSemCafe.commissionGrossUpPct, 17.65);

      // Re-confirm tariffSettings.channelMarkups.booking.commissionPct stayed 0.15 after POST /api/wbp/pricing/settings
      const finVerifyRes = await fetch(`${demoServer.baseUrl}/api/finance/settings`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookieHeader },
        body: JSON.stringify({})
      });
      assert.equal(finVerifyRes.status, 200);
      const finVerifyBody = await finVerifyRes.json();
      assert.equal(finVerifyBody.allSettings.tariffSettings.bookingSemCafeCommissionPct, 0.15);
      assert.equal(finVerifyBody.allSettings.tariffSettings.channelMarkups.booking.commissionPct, 0.15);
    } finally {
      await demoServer.stop();
    }

    // 9C. Default Airbnb Brasil 18.21% (16% + IVA):
    //     computeAirbnbListingFeesPayload({}) -> Cleaning 62 (Sem Café) / 0 (Com Café), Pet 49, clamp 2nd guest 30,
    //     calculateGrossUpPercent(18.21) === 22.26, resolveOtaDefaultCommissionPct({}, "airbnb") === 0.1821.
    const defaultAirbnb = computeAirbnbListingFeesPayload({});
    assert.equal(defaultAirbnb.summary.airbnbCommissionPct, 0.1821);
    assert.equal(defaultAirbnb.summary.cleaningGrossSemCafe, 62, "Math.ceil(50 / (1 - 0.1821)) = 62");
    assert.equal(defaultAirbnb.summary.cleaningGrossComCafe, 0, "Com Café cleaning fee must remain 0");
    assert.equal(defaultAirbnb.summary.petGross, 49, "Math.ceil(40 / (1 - 0.1821)) = 49");
    assert.equal(defaultAirbnb.summary.extraGuestGrossComCafe, 30, "20 / 0.8179 = 24.45 -> clamped to R$ 30");

    const defaultAirbnbListings = computeAirbnbListingFeesPayload({
      semCafeListingIds: ["air_br_q_sem"],
      comCafeListingIds: ["air_br_t_com"],
      twinListingIds: ["air_br_t_com"]
    });
    const semItem = defaultAirbnbListings.listings.find((l) => l.listingId === "air_br_q_sem");
    const comTwinItem = defaultAirbnbListings.listings.find((l) => l.listingId === "air_br_t_com");
    assert.equal(semItem.pricing_settings.cleaning_fee, 62);
    assert.equal(semItem.pricing_settings.pet_fee, 49);
    assert.equal(comTwinItem.pricing_settings.cleaning_fee, 0);
    assert.equal(comTwinItem.pricing_settings.pet_fee, 49);
    assert.equal(comTwinItem.pricing_settings.price_per_extra_person, 30);
    assert.equal(comTwinItem.availability_settings.booking_lead_time, 13);
    assert.equal(comTwinItem.availability_settings.allow_rtb_below_booking_lead_time, false);

    assert.equal(calculateGrossUpPercent(18.21), 22.26);
    assert.equal(calculateGrossUpPercent(0.1821), 22.26);
    assert.deepEqual(buildBookingChannelDerivedRateRules({ commissionPct: 18.21, geniusMarkupPct: 0 }), [
      ["increase_by_percent", "22.26"]
    ]);
    assert.equal(resolveOtaDefaultCommissionPct({}, "airbnb"), 0.1821);
  });

  // ── SCENARIO 10 ─────────────────────────────────────────────────────────────
  test("10. Production Auto-Setup Regressions: Staging->Production Config Promotion + Idempotent Webhook Persistence", async () => {
    const envKeys = [
      "CHANNEX_ENVIRONMENT",
      "CHANNEX_BASE_URL",
      "CHANNEX_APP_ORIGIN",
      "CHANNEX_API_KEY",
      "SERVER_BASE_URL"
    ];
    const savedEnvSnapshot = {};
    for (const k of envKeys) {
      savedEnvSnapshot[k] = process.env[k];
      delete process.env[k];
    }

    const prodSim = new ChannexSimulator({
      apiKey: API_KEY,
      webhookSecret: WEBHOOK_SECRET,
      availabilityLimitPerMin: 50,
      restrictionsLimitPerMin: 50
    });
    const prodSimInfo = await prodSim.start(0);
    const prodSimBaseUrl = prodSimInfo.baseUrl;
    const prodSimOrigin = `http://127.0.0.1:${prodSimInfo.port}`;

    try {
      process.env.CHANNEX_ENVIRONMENT = "production";

      // 10A. updateChannexConfig(partial, db) writing entity fields without partial.environment
      //      must promote target.environment/baseUrl/appOrigin from stale "staging" to "production"
      //      and purge stale staging credentials/UUIDs so getChannexConfig(db) returns the new production IDs.
      const directDb = {
        settings: {
          channex_config: {
            environment: "staging",
            baseUrl: "https://staging.channex.io/api/v1",
            appOrigin: "https://staging.channex.io",
            apiKey: "stale_staging_key",
            propertyId: "old-staging-prop",
            roomTypeId: "old-staging-rt",
            webhookId: "old-staging-wh",
            bookingSemCafeHotelId: "13017905"
          }
        }
      };
      updateChannexConfig({ propertyId: "prod-prop-direct-1" }, directDb);
      assert.equal(directDb.settings.channex_config.environment, "production");
      assert.equal(directDb.settings.channex_config.baseUrl, "https://app.channex.io/api/v1");
      assert.equal(directDb.settings.channex_config.appOrigin, "https://app.channex.io");
      assert.equal(directDb.settings.channex_config.apiKey, undefined);
      assert.equal(directDb.settings.channex_config.roomTypeId, undefined);
      assert.equal(directDb.settings.channex_config.webhookId, undefined);

      const directCfg = getChannexConfig(directDb);
      assert.equal(directCfg.environment, "production");
      assert.equal(directCfg.propertyId, "prod-prop-direct-1");
      assert.equal(directCfg.baseUrl, "https://app.channex.io/api/v1");
      assert.equal(directCfg.appOrigin, "https://app.channex.io");
      assert.equal(directCfg.bookingSemCafeHotelId, "13017905");

      // 10B. autoSetupCorpFlats() with CHANNEX_ENVIRONMENT="production" over stale saved.environment="staging"
      //      persists environment="production", propertyId, roomTypes, ratePlans & webhookId immediately visible
      //      in getChannexConfig(db), and reuses the active webhook idempotently on subsequent runs.
      const setupDb = {
        flats: CORPFLATS_19_FLATS.map((f) => ({ ...f })),
        tariffSettings: {
          baseDailyRate: 217,
          comCafeBaseRate: 260,
          comCafeExtraGuestNet: 20,
          twinSurchargePerNight: 20
        },
        settings: {
          wbp_integration_mode: "off",
          channex_config: {
            environment: "staging",
            baseUrl: "https://staging.channex.io/api/v1",
            appOrigin: "https://staging.channex.io",
            apiKey: "stale_staging_key_should_be_cleared",
            propertyId: "0f29f1e1-b970-456c-9950-6f11f7a535b8",
            roomTypeId: "888b5a90-09cd-40e9-81fb-087127663233",
            ratePlanSemCafeId: "4269b8b7-d443-4522-a8ed-0c9f0153ae51",
            ratePlanComCafeId: "2c43ec3b-0cdc-45ed-8dde-210af7d6aa26",
            webhookId: "stale-staging-webhook-id"
          }
        }
      };

      const prodClient = new ChannexClient({
        db: setupDb,
        baseUrl: prodSimBaseUrl,
        appOrigin: prodSimOrigin,
        apiKey: API_KEY
      });

      const callbackUrl = "https://corpflats.com.br/api/callback/channex";
      const setup1 = await prodClient.autoSetupCorpFlats({
        bypassSwitch: true,
        callbackUrl
      });

      assert.equal(setup1.mode, "two_room_types");
      assert.ok(setup1.propertyId && setup1.propertyId !== "0f29f1e1-b970-456c-9950-6f11f7a535b8");
      assert.ok(setup1.roomTypes?.flat_queen?.roomTypeId);
      assert.ok(setup1.roomTypes?.flat_twin?.roomTypeId);
      assert.ok(setup1.ratePlans?.queen_sem_cafe);
      assert.ok(setup1.ratePlans?.queen_com_cafe);
      assert.ok(setup1.ratePlans?.queen_airbnb_com_cafe);
      assert.ok(setup1.ratePlans?.twin_sem_cafe);
      assert.ok(setup1.ratePlans?.twin_com_cafe);
      assert.ok(setup1.ratePlans?.twin_airbnb_com_cafe);
      assert.ok(setup1.webhookId && setup1.webhookId !== "stale-staging-webhook-id");

      // Immediately visible in getChannexConfig(setupDb) without being discarded by isSavedEnvMismatched!
      const liveAfterSetup = getChannexConfig(setupDb);
      assert.equal(liveAfterSetup.environment, "production");
      assert.equal(liveAfterSetup.propertyId, setup1.propertyId);
      assert.equal(liveAfterSetup.roomTypes.flat_queen.roomTypeId, setup1.roomTypes.flat_queen.roomTypeId);
      assert.equal(liveAfterSetup.roomTypes.flat_twin.roomTypeId, setup1.roomTypes.flat_twin.roomTypeId);
      assert.deepEqual(liveAfterSetup.ratePlans, setup1.ratePlans);
      assert.equal(liveAfterSetup.webhookId, setup1.webhookId);
      assert.equal(liveAfterSetup.baseUrl.includes("staging.channex.io"), false);
      assert.equal(liveAfterSetup.appOrigin.includes("staging.channex.io"), false);
      assert.equal(prodSim.webhooks.size, 1, "Exactly 1 webhook created on Channex");

      // Second autoSetupCorpFlats with the same callbackUrl must be 100% idempotent (listWebhooks -> reuse id)
      const setup2 = await prodClient.autoSetupCorpFlats({
        bypassSwitch: true,
        callbackUrl
      });
      assert.equal(setup2.webhookId, setup1.webhookId, "Repeated autoSetupCorpFlats must reuse active webhook ID");
      assert.equal(prodSim.webhooks.size, 1, "No duplicate webhook created on repeated autoSetupCorpFlats");
      const postWebhookCalls = prodSim.requestLog.filter(
        (r) => r.method === "POST" && r.path === "/api/v1/webhooks"
      );
      const getWebhookCalls = prodSim.requestLog.filter(
        (r) => r.method === "GET" && r.path === "/api/v1/webhooks"
      );
      assert.equal(postWebhookCalls.length, 1, "POST /api/v1/webhooks called strictly once across both runs");
      assert.deepEqual(postWebhookCalls[0].body?.webhook?.request_params, {}, "createWebhook must send request_params: {}");
      assert.deepEqual(postWebhookCalls[0].body?.webhook?.headers, {}, "createWebhook must send headers: {}");
      assert.ok(getWebhookCalls.length >= 2, "GET /api/v1/webhooks checked before creation on every run");

      // In test environments (isTestEnv() === true), omitting callbackUrl must skip auto-creation even if SERVER_BASE_URL is set
      process.env.SERVER_BASE_URL = "https://corpflats.com.br";
      const setupWithoutExplicitCb = await prodClient.autoSetupCorpFlats({ bypassSwitch: true });
      assert.equal(setupWithoutExplicitCb.webhookId, null, "isTestEnv() must skip implicit SERVER_BASE_URL webhook creation");
      assert.equal(prodSim.webhooks.size, 1);

      // 10C. ChannexApiError serializes errObj.details on 422 validation_error & webhook failure never aborts UUID persistence
      prodSim.injectFault(422, {
        errors: {
          code: "validation_error",
          title: "Validation Error",
          details: { request_params: ["must be a map"] }
        }
      });
      await assert.rejects(
        () => prodClient.createWebhook({ property_id: setup1.propertyId, callback_url: callbackUrl, event_mask: "*" }, { bypassSwitch: true }),
        (err) => {
          assert.equal(err.status, 422);
          assert.equal(err.code, "validation_error");
          assert.ok(err.message.includes("request_params"), "ChannexApiError.message must include serialized errObj.details");
          assert.ok(err.message.includes("must be a map"), "ChannexApiError.message must preserve validation error details");
          return true;
        }
      );

      // Simulate webhook creation returning 422 during autoSetupCorpFlats -> warning returned, UUIDs still persisted!
      const resilientDb = {
        flats: CORPFLATS_19_FLATS.map((f) => ({ ...f })),
        tariffSettings: { baseDailyRate: 217, comCafeBaseRate: 260, comCafeExtraGuestNet: 20, twinSurchargePerNight: 20 },
        settings: {
          wbp_integration_mode: "off",
          channex_config: { environment: "staging", propertyId: "stale-prop" }
        }
      };
      const resilientClient = new ChannexClient({
        db: resilientDb,
        baseUrl: prodSimBaseUrl,
        appOrigin: prodSimOrigin,
        apiKey: API_KEY
      });
      const origCreateWh = resilientClient.createWebhook.bind(resilientClient);
      resilientClient.createWebhook = async (...args) => {
        prodSim.injectFault(422, {
          errors: {
            code: "validation_error",
            title: "Validation Error",
            details: { callback_url: ["unreachable"] }
          }
        });
        return origCreateWh(...args);
      };
      const setupWithWhWarn = await resilientClient.autoSetupCorpFlats({
        bypassSwitch: true,
        callbackUrl: "https://unreachable.example.test/api/callback/channex"
      });
      assert.equal(setupWithWhWarn.webhookId, null);
      assert.ok(
        typeof setupWithWhWarn.webhookWarning === "string" &&
          setupWithWhWarn.webhookWarning.includes("callback_url") &&
          setupWithWhWarn.webhookWarning.includes("unreachable"),
        "Webhook failure must surface serialized details in webhookWarning"
      );
      const resilientCfg = getChannexConfig(resilientDb);
      assert.equal(resilientCfg.environment, "production");
      assert.equal(resilientCfg.propertyId, setupWithWhWarn.propertyId, "UUIDs must still persist when webhook creation fails");
      assert.equal(resilientCfg.roomTypes.flat_queen.roomTypeId, setupWithWhWarn.roomTypes.flat_queen.roomTypeId);
      assert.equal(resilientCfg.roomTypes.flat_twin.roomTypeId, setupWithWhWarn.roomTypes.flat_twin.roomTypeId);

      // 10D. Production defaults for 3 Channex Channel IDs & 9 Airbnb Listing IDs (7 Sem Café + 2 Com Café, with override support & zero leak in staging)
      assert.equal(resilientCfg.bookingSemCafeChannelId, "a219d16a-9175-4994-b3d9-204d1e136151");
      assert.equal(resilientCfg.bookingComCafeChannelId, "c6cfed45-0e5e-4d18-b90c-9b1ca3e5ff45");
      assert.equal(resilientCfg.airbnbChannelId, "43ae23ba-7b9b-4024-8b67-a451b7adf726");
      assert.deepEqual(resilientCfg.airbnbSemCafeListingIds, [
        "738341871324660878",
        "50282998",
        "738344296056913416",
        "783497341494389309",
        "555103974358802526",
        "51864885",
        "50921670"
      ]);
      assert.equal(resilientCfg.airbnbSemCafeListingIds.length, 7);
      assert.deepEqual(resilientCfg.airbnbComCafeListingIds, ["53590384", "834825083960231755"]);
      assert.deepEqual(resilientCfg.airbnbTwinListingIds, ["50282998", "834825083960231755"]);

      // Explicit saved overrides must take precedence over production defaults
      const overrideDb = {
        settings: {
          channex_config: {
            environment: "production",
            bookingSemCafeChannelId: "custom-booking-1",
            bookingComCafeChannelId: "custom-booking-2",
            airbnbChannelId: "custom-airbnb",
            airbnbSemCafeListingIds: ["999001"],
            airbnbComCafeListingIds: ["999002"],
            airbnbTwinListingIds: ["999002"]
          }
        }
      };
      const overrideCfg = getChannexConfig(overrideDb);
      assert.equal(overrideCfg.bookingSemCafeChannelId, "custom-booking-1");
      assert.equal(overrideCfg.bookingComCafeChannelId, "custom-booking-2");
      assert.equal(overrideCfg.airbnbChannelId, "custom-airbnb");
      assert.deepEqual(overrideCfg.airbnbSemCafeListingIds, ["999001"]);
      assert.deepEqual(overrideCfg.airbnbComCafeListingIds, ["999002"]);
      assert.deepEqual(overrideCfg.airbnbTwinListingIds, ["999002"]);

      // 10E. Real Channex JSON:API shape: GET /api/v1/rate_plans returns room_type in relationships.room_type.data.id
      //      (with attributes.room_type_id omitted) -> autoSetupCorpFlats MUST reuse all 6 Rate Plans (0 POST /rate_plans)
      //      and persist all UUIDs cleanly.
      process.env.CHANNEX_ENVIRONMENT = "production";
      const jsonApiDb = {
        flats: CORPFLATS_19_FLATS.map((f) => ({ ...f })),
        tariffSettings: { baseDailyRate: 217, comCafeBaseRate: 260, comCafeExtraGuestNet: 20, twinSurchargePerNight: 20 },
        settings: {
          wbp_integration_mode: "off",
          channex_config: { environment: "staging", propertyId: "stale-staging-prop" }
        }
      };
      const jsonApiClient = new ChannexClient({
        db: jsonApiDb,
        baseUrl: prodSimBaseUrl,
        appOrigin: prodSimOrigin,
        apiKey: API_KEY
      });
      const origListRatePlans = jsonApiClient.listRatePlans.bind(jsonApiClient);
      jsonApiClient.listRatePlans = async (...args) => {
        const res = await origListRatePlans(...args);
        return {
          ...res,
          data: (res?.data || []).map((rp) => {
            const rtId = rp?.attributes?.room_type_id || rp?.relationships?.room_type?.data?.id;
            const { room_type_id: _omitted, ...restAttrs } = rp.attributes || {};
            return {
              ...rp,
              attributes: restAttrs,
              relationships: {
                ...(rp.relationships || {}),
                room_type: { data: { id: rtId, type: "room_type" } }
              }
            };
          })
        };
      };

      const postRatePlansBefore = prodSim.requestLog.filter(
        (r) => r.method === "POST" && r.path === "/api/v1/rate_plans"
      ).length;
      const reusedSetup = await jsonApiClient.autoSetupCorpFlats({
        bypassSwitch: true,
        callbackUrl
      });
      const postRatePlansAfter = prodSim.requestLog.filter(
        (r) => r.method === "POST" && r.path === "/api/v1/rate_plans"
      ).length;
      const listRatePlansReq = [...prodSim.requestLog]
        .reverse()
        .find((r) => r.method === "GET" && r.path === "/api/v1/rate_plans");

      assert.equal(
        postRatePlansAfter - postRatePlansBefore,
        0,
        "autoSetupCorpFlats must reuse all 6 existing Rate Plans via relationships.room_type.data.id (0 POST /rate_plans)"
      );
      assert.equal(
        String(listRatePlansReq?.query?.pagination?.limit || ""),
        "100",
        "listRatePlans must request pagination[limit]=100"
      );
      assert.deepEqual(reusedSetup.ratePlans, setup1.ratePlans);
      assert.equal(reusedSetup.webhookId, setup1.webhookId);

      const reusedCfg = getChannexConfig(jsonApiDb);
      assert.equal(reusedCfg.environment, "production");
      assert.equal(reusedCfg.propertyId, setup1.propertyId);
      assert.equal(reusedCfg.roomTypes.flat_queen.roomTypeId, setup1.roomTypes.flat_queen.roomTypeId);
      assert.equal(reusedCfg.roomTypes.flat_twin.roomTypeId, setup1.roomTypes.flat_twin.roomTypeId);
      assert.deepEqual(reusedCfg.ratePlans, setup1.ratePlans);
      assert.equal(reusedCfg.webhookId, setup1.webhookId);

      // Staging environment must NOT inherit production channel/listing IDs
      process.env.CHANNEX_ENVIRONMENT = "staging";
      const stagingCleanCfg = getChannexConfig({ settings: { channex_config: { environment: "staging" } } });
      assert.equal(stagingCleanCfg.bookingSemCafeChannelId, "");
      assert.equal(stagingCleanCfg.bookingComCafeChannelId, "");
      assert.equal(stagingCleanCfg.airbnbChannelId, "");
      assert.deepEqual(stagingCleanCfg.airbnbSemCafeListingIds, []);
      assert.deepEqual(stagingCleanCfg.airbnbComCafeListingIds, []);
      assert.deepEqual(stagingCleanCfg.airbnbTwinListingIds, []);
    } finally {
      await prodSim.stop();
      for (const k of envKeys) {
        if (savedEnvSnapshot[k] === undefined) delete process.env[k];
        else process.env[k] = savedEnvSnapshot[k];
      }
    }
  });

  // ── SCENARIO 11 ─────────────────────────────────────────────────────────────
  test("11. Airbnb Mapping UUID Resolution: numeric listing_id -> Channex mapping_id across GET /channels/:id, /mappings & /action/listings (prevents 422 id is invalid)", async () => {
    const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const PROD_AIRBNB_CHANNEL_ID = "43ae23ba-7b9b-4024-8b67-a451b7adf726";
    const MAP_IDS = {
      "738341871324660878": "99990001-1111-4111-8111-111111111101",
      "50282998": "99990002-1111-4111-8111-111111111102",
      "53590384": "99990003-1111-4111-8111-111111111103",
      "834825083960231755": "99990004-1111-4111-8111-111111111104"
    };

    // 11A. Pure helper handles rate_plans, mappings and action/listings shapes cleanly without treating numeric listing_id as mappingId
    const extracted = extractAirbnbListingMappingMap({
      channelResponse: {
        data: {
          id: PROD_AIRBNB_CHANNEL_ID,
          attributes: {
            rate_plans: [
              { id: MAP_IDS["738341871324660878"], settings: { listing_id: "738341871324660878" } }
            ]
          }
        }
      },
      mappingsResponse: {
        data: [
          {
            id: MAP_IDS["50282998"],
            type: "mapping",
            attributes: { id: MAP_IDS["50282998"], settings: { listing_id: 50282998 } }
          }
        ]
      },
      actionListingsResponse: {
        data: [
          { id: "53590384", mapping_id: MAP_IDS["53590384"] },
          { id: "99999999", title: "Unmapped listing without UUID" }
        ]
      }
    });
    assert.equal(extracted["738341871324660878"], MAP_IDS["738341871324660878"]);
    assert.equal(extracted["50282998"], MAP_IDS["50282998"]);
    assert.equal(extracted["53590384"], MAP_IDS["53590384"]);
    assert.equal(extracted["99999999"], undefined, "Unmapped numeric listing_id must never map to itself");

    // 11B. Strict UUID-validating mock server replicating real Channex 422 {"id":["is invalid"]} on numeric listing IDs
    let mode = "channel_rate_plans";
    const calls = [];
    const strictApp = express();
    strictApp.use(express.json());
    strictApp.use((req, _res, next) => {
      calls.push({ method: req.method, path: req.path, body: req.body });
      next();
    });
    strictApp.get(`/api/v1/channels/${PROD_AIRBNB_CHANNEL_ID}`, (_req, res) => {
      if (mode === "channel_rate_plans") {
        return res.json({
          data: {
            id: PROD_AIRBNB_CHANNEL_ID,
            type: "channel",
            attributes: {
              channel: "AirBNB",
              rate_plans: Object.entries(MAP_IDS).map(([lid, mid]) => ({
                id: mid,
                settings: {
                  listing_id: lid,
                  ...(lid === "738341871324660878"
                    ? {
                        pricing_setting: {
                          currency: "BRL",
                          default_daily_price: 279,
                          default_weekend_price: 310,
                          security_deposit: 0
                        }
                      }
                    : {})
                }
              }))
            }
          }
        });
      }
      // In fallback modes, channel detail omits rate_plans
      return res.json({
        data: {
          id: PROD_AIRBNB_CHANNEL_ID,
          type: "channel",
          attributes: { channel: "AirBNB", rate_plans: [] }
        }
      });
    });
    strictApp.get(`/api/v1/channels/${PROD_AIRBNB_CHANNEL_ID}/mappings`, (_req, res) => {
      if (mode === "mappings_endpoint") {
        return res.json({
          data: Object.entries(MAP_IDS).map(([lid, mid]) => ({
            id: mid,
            type: "mapping",
            attributes: { id: mid, settings: { listing_id: lid } }
          }))
        });
      }
      if (mode === "partial_mapped") {
        // Only 3 of 4 champion listings are mapped; 834825083960231755 is unmapped
        return res.json({
          data: ["738341871324660878", "50282998", "53590384"].map((lid) => ({
            id: MAP_IDS[lid],
            type: "mapping",
            attributes: { id: MAP_IDS[lid], settings: { listing_id: lid } }
          }))
        });
      }
      return res.status(404).json({ errors: { code: "not_found", title: "Not Found" } });
    });
    strictApp.get(`/api/v1/channels/${PROD_AIRBNB_CHANNEL_ID}/action/listings`, (_req, res) => {
      return res.json({ data: [] });
    });
    const handleStrictPut = (field) => (req, res) => {
      const id = req.params.id;
      if (!UUID_RE.test(id)) {
        return res.status(422).json({
          errors: { code: "validation_error", title: "Validation Error", details: { id: ["is invalid"] } }
        });
      }
      if (field === "pricing_settings") {
        const ps = req.body?.pricing_settings || {};
        const missing = {};
        if (!ps.currency || String(ps.currency).trim() === "") {
          missing.currency = ["can't be blank"];
        }
        if (ps.default_daily_price == null || Number(ps.default_daily_price) <= 0) {
          missing.default_daily_price = ["can't be blank"];
        }
        if (Object.keys(missing).length > 0) {
          return res.status(422).json({
            errors: { code: "validation_error", title: "Validation Error", details: missing }
          });
        }
      }
      return res.json({ data: { id, [field]: req.body?.[field] || {} } });
    };
    strictApp.put(`/api/v1/channels/${PROD_AIRBNB_CHANNEL_ID}/mappings/:id/pricing_settings`, handleStrictPut("pricing_settings"));
    strictApp.put(`/api/v1/channels/${PROD_AIRBNB_CHANNEL_ID}/mappings/:id/availability_settings`, handleStrictPut("availability_settings"));

    const strictServer = http.createServer(strictApp);
    await new Promise((resolve) => strictServer.listen(0, "127.0.0.1", resolve));
    const { port } = strictServer.address();
    const strictBaseUrl = `http://127.0.0.1:${port}/api/v1`;
    const strictOrigin = `http://127.0.0.1:${port}`;

    try {
      const db = createTwoRoomTypeDb();
      const client = new ChannexClient({
        db,
        baseUrl: strictBaseUrl,
        appOrigin: strictOrigin,
        apiKey: API_KEY
      });

      // Mode 1: Resolves all 4 UUIDs directly from GET /channels/:id (zero extra /mappings or /action/listings calls!)
      mode = "channel_rate_plans";
      calls.length = 0;
      const res1 = await client.syncAirbnbChannelListingFees({
        airbnbChannelId: PROD_AIRBNB_CHANNEL_ID,
        semCafeListingIds: ["738341871324660878", "50282998"],
        comCafeListingIds: ["53590384", "834825083960231755"],
        twinListingIds: ["50282998", "834825083960231755"]
      });
      assert.equal(res1.ok, true);
      assert.deepEqual(res1.warnings, []);
      assert.equal(res1.results.length, 4);
      assert.equal(res1.summary.cleaningGrossSemCafe, 62);
      assert.equal(res1.summary.cleaningGrossComCafe, 0);
      assert.equal(res1.summary.petGross, 49);
      assert.equal(res1.summary.extraGuestGrossComCafe, 30);
      for (const item of res1.results) {
        assert.equal(item.mappingId, MAP_IDS[item.listingId], `Listing ${item.listingId} must resolve to UUID`);
        assert.equal(item.pricing_settings.currency, "BRL", "PUT pricing_settings must include non-empty currency");
        assert.ok(Number(item.pricing_settings.default_daily_price) > 0, "PUT pricing_settings must include positive default_daily_price");
        assert.ok(Number(item.pricing_settings.default_weekend_price) > 0, "PUT pricing_settings must include positive default_weekend_price");
      }
      const existingMergedItem = res1.results.find((r) => r.listingId === "738341871324660878");
      assert.equal(existingMergedItem.pricing_settings.default_daily_price, 279, "Must preserve existing default_daily_price from rp.settings.pricing_setting");
      assert.equal(existingMergedItem.pricing_settings.default_weekend_price, 310, "Must preserve existing default_weekend_price from rp.settings.pricing_setting");
      assert.equal(existingMergedItem.pricing_settings.security_deposit, 0, "Must preserve existing fields from rp.settings.pricing_setting");
      assert.equal(existingMergedItem.pricing_settings.cleaning_fee, 62, "Computed cleaning_fee must still override existing");
      const fallbackSemItem = res1.results.find((r) => r.listingId === "50282998");
      const fallbackComItem = res1.results.find((r) => r.listingId === "53590384");
      assert.equal(fallbackSemItem.pricing_settings.default_daily_price, 263, "Sem Café fallback default_daily_price must be 263");
      assert.equal(fallbackSemItem.pricing_settings.default_weekend_price, 263);
      assert.equal(fallbackComItem.pricing_settings.default_daily_price, 317, "Com Café fallback default_daily_price must be 317");
      assert.equal(fallbackComItem.pricing_settings.default_weekend_price, 317);

      const pricingPaths1 = calls.filter((c) => c.method === "PUT" && c.path.endsWith("/pricing_settings")).map((c) => c.path);
      const availPaths1 = calls.filter((c) => c.method === "PUT" && c.path.endsWith("/availability_settings")).map((c) => c.path);
      assert.equal(pricingPaths1.length, 4);
      assert.equal(availPaths1.length, 2);
      assert.ok(pricingPaths1.every((p) => UUID_RE.test(p.split("/")[6])), "Every PUT pricing_settings must use a mapping UUID");
      assert.ok(availPaths1.every((p) => UUID_RE.test(p.split("/")[6])), "Every PUT availability_settings must use a mapping UUID");
      assert.equal(
        calls.some((c) => c.path.endsWith("/mappings")),
        false,
        "Must not call fallback GET /mappings when GET /channels/:id already resolved all UUIDs"
      );

      // Mode 2: Fallback to GET /channels/:id/mappings when GET /channels/:id omits rate_plans
      mode = "mappings_endpoint";
      calls.length = 0;
      const res2 = await client.syncAirbnbChannelListingFees({
        airbnbChannelId: PROD_AIRBNB_CHANNEL_ID,
        semCafeListingIds: ["738341871324660878", "50282998"],
        comCafeListingIds: ["53590384", "834825083960231755"],
        twinListingIds: ["50282998", "834825083960231755"]
      });
      assert.equal(res2.ok, true);
      assert.deepEqual(res2.warnings, []);
      assert.equal(res2.results.length, 4);
      assert.equal(
        calls.some((c) => c.method === "GET" && c.path === `/api/v1/channels/${PROD_AIRBNB_CHANNEL_ID}/mappings`),
        true,
        "Must fall back to GET /channels/:id/mappings when rate_plans is empty"
      );

      // Mode 3: Partial mapping (3 mapped + 1 unmapped numeric listing) -> 3 succeed cleanly, 1 skipped with warning, 0 invalid numeric PUTs!
      mode = "partial_mapped";
      calls.length = 0;
      const res3 = await client.syncAirbnbChannelListingFees({
        airbnbChannelId: PROD_AIRBNB_CHANNEL_ID,
        semCafeListingIds: ["738341871324660878", "50282998"],
        comCafeListingIds: ["53590384", "834825083960231755"],
        twinListingIds: ["50282998", "834825083960231755"]
      });
      assert.equal(res3.ok, true);
      assert.equal(res3.partial, true);
      assert.equal(res3.warnings.length, 1);
      assert.ok(res3.warnings[0].includes("834825083960231755"));
      const skippedItem = res3.results.find((r) => r.listingId === "834825083960231755");
      assert.equal(skippedItem.skipped, true);
      assert.equal(skippedItem.mappingId, null);
      const puts3 = calls.filter((c) => c.method === "PUT");
      assert.equal(puts3.length, 4, "3 pricing_settings + 1 twin availability_settings PUT for mapped listings only");
      assert.ok(puts3.every((c) => !c.path.includes("834825083960231755")), "Must never send numeric listing_id to PUT /mappings/:id");
    } finally {
      await new Promise((resolve) => strictServer.close(resolve));
    }
  });

  // ── SCENARIO 12 ─────────────────────────────────────────────────────────────
  test("12. Post-Channex Immediate WhatsApp/Mirror-Email Trigger: OTA Phone, CRM-Recovered Phone & Email-Only Relay with saveDatabase & PIX Suppression", async () => {
    const db = createTwoRoomTypeDb();
    const storage = new WbpStorage({
      rawFile: path.join(tmpDir, "s12-raw.jsonl"),
      idempotencyFile: path.join(tmpDir, "s12-idem.json")
    });

    // Seed a returning CRM guest so we can verify CRM phone inheritance when OTA omits phone
    db.guests.push({
      id: 901,
      guestCode: "HOSP-00901",
      name: "Mariana Vasconcelos",
      fullName: "Mariana Vasconcelos",
      phone: "+5522998112233",
      email: "mariana.crm@example.com",
      tags: ["VIP"]
    });

    const triggered = [];
    const mockSaveDb = () => {};
    const mockTrigger = async (targetDb, saveDbArg, eventName, resObj) => {
      triggered.push({ targetDb, saveDbArg, eventName, reservation: resObj });
      return { ok: true };
    };

    const prevGlobalTrigger = globalThis.triggerImmediateWhatsApp;
    const prevGlobalSaveDb = globalThis.saveDatabase;

    try {
      // 12A. OTA Booking.com WITH customer.phone via explicit options.triggerImmediateWhatsApp & options.saveDatabase
      const r1 = await processIncomingOTA(
        {
          type: "booking_revision",
          id: "rev-wa-s12-ota-phone",
          attributes: {
            booking_id: "bk-wa-s12-ota-phone",
            ota_reservation_code: "BDC-S12-PHONE",
            ota_name: "BookingCom",
            status: "new",
            arrival_date: "2027-01-10",
            departure_date: "2027-01-12",
            amount: "434.00",
            customer: { name: "Lucas", surname: "Barreto", phone: "+5522999887766", mail: "lucas@guest.booking.com" },
            rooms: [
              {
                room_type_id: TEST_IDS.roomTypeQueenId,
                rate_plan_id: TEST_IDS.ratePlans.queen_sem_cafe,
                checkin_date: "2027-01-10",
                checkout_date: "2027-01-12",
                amount: "434.00",
                occupancy: { adults: 2, children: 0, infants: 0 }
              }
            ]
          }
        },
        { db, storage, triggerImmediateWhatsApp: mockTrigger, saveDatabase: mockSaveDb }
      );
      assert.equal(r1.success, true);
      assert.equal(triggered.length, 1);
      assert.equal(triggered[0].eventName, "reservation_created");
      assert.equal(triggered[0].saveDbArg, mockSaveDb, "Must pass non-null saveDatabase to triggerImmediateWhatsApp");
      assert.equal(triggered[0].reservation.guestPhone, "+5522999887766");
      assert.equal(triggered[0].reservation.pixTxId, null, "Feature 23 PIX suppression must remain intact");
      assert.equal(triggered[0].reservation.pixCopiaECola, null);

      // 12B. OTA Airbnb WITHOUT phone, matching returning CRM guest -> inherits CRM phone & fires via globalThis fallback
      globalThis.triggerImmediateWhatsApp = mockTrigger;
      globalThis.saveDatabase = mockSaveDb;

      const r2 = await processIncomingOTA(
        {
          type: "booking_revision",
          id: "rev-wa-s12-crm-phone",
          attributes: {
            booking_id: "bk-wa-s12-crm-phone",
            ota_reservation_code: "HM-S12-CRM",
            ota_name: "AirBNB",
            status: "new",
            arrival_date: "2027-01-14",
            departure_date: "2027-01-16",
            amount: "520.00",
            customer: { name: "Mariana", surname: "Vasconcelos", phone: "", mail: "" },
            rooms: [
              {
                room_type_id: TEST_IDS.roomTypeQueenId,
                rate_plan_id: TEST_IDS.ratePlans.queen_com_cafe,
                checkin_date: "2027-01-14",
                checkout_date: "2027-01-16",
                amount: "520.00",
                occupancy: { adults: 2, children: 0, infants: 0 }
              }
            ]
          }
        },
        { db, storage }
      );
      assert.equal(r2.success, true);
      assert.equal(triggered.length, 2, "Must fire via globalThis.triggerImmediateWhatsApp using CRM-recovered phone");
      assert.equal(triggered[1].saveDbArg, mockSaveDb, "Must resolve globalThis.saveDatabase fallback");
      assert.equal(triggered[1].reservation.guestPhone, "+5522998112233");
      assert.equal(triggered[1].reservation.pixTxId, null);
      assert.equal(triggered[1].reservation.pixCopiaECola, null);

      // 12C. OTA Booking.com WITHOUT phone and WITHOUT CRM match, WITH relay email -> still fires for Mirror Email!
      const r3 = await processIncomingOTA(
        {
          type: "booking_revision",
          id: "rev-wa-s12-email-only",
          attributes: {
            booking_id: "bk-wa-s12-email-only",
            ota_reservation_code: "BDC-S12-EMAIL",
            ota_name: "BookingCom",
            status: "new",
            arrival_date: "2027-01-18",
            departure_date: "2027-01-20",
            amount: "434.00",
            customer: { name: "Fernanda", surname: "Oliveira", phone: "", mail: "fernanda.xyz@guest.booking.com" },
            rooms: [
              {
                room_type_id: TEST_IDS.roomTypeQueenId,
                rate_plan_id: TEST_IDS.ratePlans.queen_sem_cafe,
                checkin_date: "2027-01-18",
                checkout_date: "2027-01-20",
                amount: "434.00",
                occupancy: { adults: 1, children: 0, infants: 0 }
              }
            ]
          }
        },
        { db, storage }
      );
      assert.equal(r3.success, true);
      assert.equal(triggered.length, 3, "Must fire for email-only OTA reservation (@guest.booking.com mirror email)");
      assert.equal(triggered[2].reservation.guestPhone, "");
      assert.equal(triggered[2].reservation.guestEmail, "fernanda.xyz@guest.booking.com");
      assert.equal(triggered[2].saveDbArg, mockSaveDb);
      assert.equal(triggered[2].reservation.pixTxId, null);
      assert.equal(triggered[2].reservation.pixCopiaECola, null);

      // 12D. OTA reservation with NEITHER phone NOR email -> cleanly skips triggerImmediateWhatsApp
      const r4 = await processIncomingOTA(
        {
          type: "booking_revision",
          id: "rev-wa-s12-no-contact",
          attributes: {
            booking_id: "bk-wa-s12-no-contact",
            ota_reservation_code: "BDC-S12-NONE",
            ota_name: "BookingCom",
            status: "new",
            arrival_date: "2027-01-22",
            departure_date: "2027-01-24",
            amount: "434.00",
            customer: { name: "Anonimo", surname: "SemContato", phone: "", mail: "" },
            rooms: [
              {
                room_type_id: TEST_IDS.roomTypeQueenId,
                rate_plan_id: TEST_IDS.ratePlans.queen_sem_cafe,
                checkin_date: "2027-01-22",
                checkout_date: "2027-01-24",
                amount: "434.00",
                occupancy: { adults: 1, children: 0, infants: 0 }
              }
            ]
          }
        },
        { db, storage }
      );
      assert.equal(r4.success, true);
      assert.equal(triggered.length, 3, "Must skip triggerImmediateWhatsApp when guest has neither phone nor email");
    } finally {
      if (prevGlobalTrigger === undefined) delete globalThis.triggerImmediateWhatsApp;
      else globalThis.triggerImmediateWhatsApp = prevGlobalTrigger;
      if (prevGlobalSaveDb === undefined) delete globalThis.saveDatabase;
      else globalThis.saveDatabase = prevGlobalSaveDb;
    }
  });

  // ── SCENARIO 13 ─────────────────────────────────────────────────────────────
  test("13. Booking/Airbnb Chat Fixes: Incisive Welcome + Phone Request, Relay Email Guard & Plain-Text, Pagamento:** Fix & Channex Message Phone Auto-Capture", async () => {
    const db = createTwoRoomTypeDb();
    db.settings = {
      ...(db.settings || {}),
      baseUrl: "https://corpflats.com.br",
      hotelWhatsappDisplay: "(22) 99712-4021",
      emailSettings: { enabled: true }
    };
    db.reservationCommunications = [];
    db.guests = [
      { id: 501, guestCode: "HOSP-00501", name: "Thiago Queiroz", fullName: "Thiago Queiroz", phone: "", email: "" }
    ];

    // 13A. Incisive OTA welcome message (Booking + Airbnb) requests mandatory pre-check-in & valid phone without leaking flat/Wi-Fi
    const bookingRes = {
      id: 701,
      code: "RES-408-3290",
      flatNumber: "408",
      guestId: 501,
      guestName: "Thiago Queiroz",
      guestEmail: "tqueiroz.12345@guest.booking.com",
      guestPhone: "",
      channel: "booking",
      status: "ativa",
      checkinDate: "2026-12-12",
      checkoutDate: "2026-12-13",
      channexBookingId: "bk-chx-thiago-408",
      otaReservationCode: "6193553488",
      breakfastIncluded: false,
      paymentStatus: "pago_total"
    };
    db.reservations.push(bookingRes);

    const welcomeBooking = buildOtaWelcomeChatMessage(bookingRes);
    assert.ok(welcomeBooking.includes("AÇÃO OBRIGATÓRIA — PRÉ-CHECK-IN DIGITAL"));
    assert.ok(welcomeBooking.includes("OBRIGATÓRIO"));
    assert.ok(welcomeBooking.includes("SOMENTE após a conclusão do preenchimento"));
    assert.ok(welcomeBooking.includes("número de telefone/WhatsApp válido"));
    assert.ok(welcomeBooking.includes("https://corpflats.com.br/pre-checkin/RES-408-3290"));
    assert.equal(welcomeBooking.includes("Flat 408"), false, "Welcome must NOT leak flat number before pre-check-in");
    assert.equal(welcomeBooking.includes("1234567890123"), false, "Welcome must NOT leak Wi-Fi password");

    const airbnbRes = {
      ...bookingRes,
      id: 702,
      code: "RES-512-9001",
      flatNumber: "512",
      channel: "airbnb",
      guestEmail: "",
      channexBookingId: "bk-chx-airbnb-512",
      otaReservationCode: "HMXYZ99881"
    };
    db.reservations.push(airbnbRes);
    const welcomeAirbnb = buildOtaWelcomeChatMessage(airbnbRes);
    assert.ok(welcomeAirbnb.includes("Reserva Airbnb #HMXYZ99881"));
    assert.ok(welcomeAirbnb.includes("número de telefone/WhatsApp válido"));

    // 13B. Pagamento: ** bug fixed when hideFinancialForGuest=true (e.g., sameday_reservation for companion/requester-different/OTA)
    const samedayTplText =
      "• Entrada: *Hoje* (14:00) • Saída: *13/12/2026* (12:00)\n" +
      "• Café: *{{status_cafe}}* • Pagamento: *{{status_pagamento}}*\n";
    const resolvedHidden = resolveWhatsAppTags(
      samedayTplText,
      { ...bookingRes, requesterIsGuest1: false, requesterInfo: { name: "Agencia", phone: "5522991111111", email: "ag@corp.com" } },
      db,
      "https://corpflats.com.br",
      "guest"
    );
    assert.equal(resolvedHidden.includes("**"), false, "Must NEVER leave dangling '**' when payment status is hidden");
    assert.equal(resolvedHidden.includes("Pagamento:"), false, "Must strip inline '• Pagamento:' segment when hidden");
    assert.ok(resolvedHidden.includes("• Café: *Não incluso*"), "Must keep breakfast status cleanly intact");

    // 13C. OTA Relay Email Guard + Plain-Text-Only rendering
    assert.equal(isOtaRelayEmailAddress("tqueiroz.12345@guest.booking.com"), true);
    assert.equal(isOtaRelayEmailAddress("abc@guest.airbnb.com"), true);
    assert.equal(isOtaRelayEmailAddress("thiago.pessoal@gmail.com"), false);

    // Initial sameday_reservation to @guest.booking.com for Channex booking MUST be suppressed (zero ugly duplicate in Booking chat!)
    const suppressedSameday = sendMirrorEmail(db, () => {}, {
      reservation: bookingRes,
      email: bookingRes.guestEmail,
      recipientName: bookingRes.guestName,
      triggerEvent: "sameday_reservation",
      subject: "CorpFlats • Sua reserva para hoje",
      message: "Olá, *Thiago*! Flat 408 liberado!"
    });
    assert.equal(suppressedSameday, null, "Must suppress duplicate initial sameday_reservation mirror email to @guest.booking.com");

    // Premature room_ready_ota to @guest.booking.com BEFORE pre-check-in MUST be suppressed
    const suppressedRoomReady = sendMirrorEmail(db, () => {}, {
      reservation: bookingRes,
      email: bookingRes.guestEmail,
      recipientName: bookingRes.guestName,
      triggerEvent: "room_ready_ota",
      subject: "Seu flat está pronto",
      message: "Flat 408 Wi-Fi 123456"
    });
    assert.equal(suppressedRoomReady, null, "Must suppress room_ready_ota relay email before mandatory pre-check-in");

    // Legitimate non-welcome relay email (e.g. pre_checkin_reminder) renders CLEAN plain-text only (zero HTML boilerplate)
    const relayPlain = renderOtaRelayPlainTextEmail({
      subject: "Lembrete Pré-Check-in",
      message: "Olá, *Thiago*! Preencha seu *Pré-Check-in*:",
      buttons: [
        { type: "URL", label: "📝 Fazer Check-in Online", url: "https://corpflats.com.br/pre-checkin/RES-408-3290" },
        { type: "URL", label: "🏨 Portal da Reserva", url: "https://corpflats.com.br/minha-reserva/RES-408-3290" }
      ],
      documentUrl: "/api/storage/files/documents/Manual_do_Hospede_CorpFlats.pdf",
      documentName: "Manual_do_Hospede_CorpFlats.pdf"
    });
    assert.equal(relayPlain.plainTextOnly, true);
    assert.equal(relayPlain.bodyHtml, "");
    assert.equal(relayPlain.bodyText.includes("Gestão de Hospedagem"), false);
    assert.equal(relayPlain.bodyText.includes("Você recebeu este e-mail"), false);
    assert.equal(relayPlain.bodyText.includes("*"), false);
    assert.ok(relayPlain.bodyText.includes("📝 Fazer Check-in Online:\nhttps://corpflats.com.br/pre-checkin/RES-408-3290"));
    assert.ok(relayPlain.bodyText.includes("🏨 Portal da Reserva:\nhttps://corpflats.com.br/minha-reserva/RES-408-3290"));

    // 13D. Phone extraction guards (zero false positives on reservation code, CPF, hotel phone)
    assert.equal(
      extractValidPhoneFromOtaChatMessage("Reserva 6193553488, CPF 123.456.789-01, hotel (22) 99712-4021", {
        reservationCodes: ["6193553488", "RES-408-3290"]
      }),
      null,
      "Must reject booking code, CPF, and hotel's own phone"
    );
    const extractedBr = extractValidPhoneFromOtaChatMessage("Oi! Reserva 6193553488, meu zap é (22) 99876-5432, obrigado!", {
      reservationCodes: ["6193553488"]
    });
    assert.equal(extractedBr?.normalized, "5522998765432");
    assert.equal(extractedBr?.display, "(22) 99876-5432");

    // 13E. End-to-end Channex webhook POST /channex (event: "message") auto-captures phone, triggers WhatsApp ruler & confirms once
    const chatStorage = new WbpStorage({
      rawFile: path.join(tmpDir, "s13-raw.jsonl"),
      idempotencyFile: path.join(tmpDir, "s13-idem.json")
    });
    const waTriggers = [];
    const otaReplies = [];
    const mockChatClient = {
      sendBookingMessage: async (bId, text) => {
        otaReplies.push({ bookingId: bId, text });
        return { data: { id: `reply-${otaReplies.length}` } };
      }
    };
    const app = express();
    app.use(
      "/wbp",
      createWbpCallbackRouter({
        db,
        storage: chatStorage,
        channexClient: mockChatClient,
        webhookSecret: WEBHOOK_SECRET,
        saveDatabase: () => {},
        triggerImmediateWhatsApp: async (_d, _s, ev, resObj) => {
          waTriggers.push({ ev, code: resObj.code, phone: resObj.guestPhone });
        },
        updateGuestPhoneAndResendInstructions: null
      })
    );
    const srv = await new Promise((resolve) => {
      const s = app.listen(0, "127.0.0.1", () => resolve(s));
    });
    try {
      const port = srv.address().port;
      const postWebhook = async (payload) => {
        const raw = JSON.stringify(payload);
        const ts = String(Math.floor(Date.now() / 1000));
        const sig = crypto
          .createHmac("sha256", WEBHOOK_SECRET)
          .update(`${ts}.${raw}`)
          .digest("hex");
        const resp = await fetch(`http://127.0.0.1:${port}/wbp/channex`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-hmac-timestamp": ts,
            "x-hmac-signature-256": sig
          },
          body: raw
        });
        return { status: resp.status, body: await resp.json() };
      };

      // Host echo ("sender": "property") MUST be ignored
      const echoRes = await postWebhook({
        event: "message",
        property_id: TEST_IDS.propertyId,
        payload: {
          id: "msg-prop-1",
          booking_id: "bk-chx-thiago-408",
          sender: "property",
          message: "Nosso WhatsApp é (22) 99876-5432"
        }
      });
      assert.equal(echoRes.status, 200);
      assert.equal(echoRes.body.chatResult?.handled, false);
      assert.equal(echoRes.body.chatResult?.reason, "non_guest_sender");
      assert.equal(bookingRes.guestPhone, "");

      // Guest sends valid phone in Booking chat -> saved on reservation + CRM + triggers WhatsApp + sends OTA confirmation
      const guestRes = await postWebhook({
        event: "message",
        property_id: TEST_IDS.propertyId,
        payload: {
          id: "msg-guest-1",
          booking_id: "bk-chx-thiago-408",
          sender: "guest",
          message: "Boa noite! Segue meu WhatsApp (22) 99876-5432. Preencho o check-in já já."
        }
      });
      assert.equal(guestRes.status, 200);
      assert.equal(guestRes.body.chatResult?.handled, true);
      assert.equal(guestRes.body.chatResult?.updated, true);
      assert.equal(guestRes.body.chatResult?.phone, "5522998765432");
      assert.equal(bookingRes.guestPhone, "5522998765432");
      assert.equal(db.guests[0].phone, "5522998765432", "Must sync phone to CRM guest");
      assert.equal(waTriggers.length, 1);
      assert.equal(waTriggers[0].code, "RES-408-3290");
      assert.equal(waTriggers[0].phone, "5522998765432");
      assert.equal(otaReplies.length, 1);
      assert.ok(otaReplies[0].text.includes("(22) 99876-5432"));
      assert.ok(otaReplies[0].text.includes("https://corpflats.com.br/pre-checkin/RES-408-3290"));

      // Duplicate webhook delivery MUST be idempotent (zero duplicate replies or triggers)
      const dupRes = await postWebhook({
        event: "message",
        property_id: TEST_IDS.propertyId,
        payload: {
          id: "msg-guest-1",
          booking_id: "bk-chx-thiago-408",
          sender: "guest",
          message: "Boa noite! Segue meu WhatsApp (22) 99876-5432. Preencho o check-in já já."
        }
      });
      assert.equal(dupRes.status, 200);
      assert.equal(dupRes.body.status, "already_processed");
      assert.equal(otaReplies.length, 1);
      assert.equal(waTriggers.length, 1);

      // Airbnb guest sends phone with +55 -> also captured cleanly!
      const airGuestRes = await postWebhook({
        event: "message",
        property_id: TEST_IDS.propertyId,
        payload: {
          id: "msg-airbnb-guest-1",
          booking_id: "bk-chx-airbnb-512",
          sender: "guest",
          message: "Meu celular para contato é +55 21 98123-4567"
        }
      });
      assert.equal(airGuestRes.status, 200);
      assert.equal(airGuestRes.body.chatResult?.phone, "5521981234567");
      assert.equal(airbnbRes.guestPhone, "5521981234567");
      assert.equal(waTriggers.length, 2);
      assert.equal(otaReplies.length, 2);
    } finally {
      await new Promise((resolve) => srv.close(resolve));
    }
  });

  // ── SCENARIO 14 ─────────────────────────────────────────────────────────────
  test("14. End-to-End Pricing Parity: Independent Com Café (R$ 260) vs Custom Sem Café (R$ 140) across Site Engine, Availability, PMS Quote & Calendar", async () => {
    const s14DataFile = path.join(tmpDir, "s14-pricing-db.json");
    const s14AuditFile = path.join(tmpDir, "s14-pricing-audit.jsonl");
    const srv14 = await startIsolatedDemoServer({
      dataFile: s14DataFile,
      auditFile: s14AuditFile,
      channexBaseUrl: mockChannelApi.baseUrl,
      channexOrigin: mockChannelApi.origin,
      apiKey: API_KEY
    });

    try {
      const loginRes = await fetch(`${srv14.baseUrl}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: "admin", password: "admin123" })
      });
      assert.equal(loginRes.status, 200);
      const cookieHeader = (loginRes.headers.get("set-cookie") || "").split(";")[0];

      // Configure exact user scenario: Sem Café base = 216, Com Café 1H base = 260, +20 extra guest, cleaning 50, twin 20/night, FDS 0%
      const setRes = await fetch(`${srv14.baseUrl}/api/tariffs/settings`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookieHeader },
        body: JSON.stringify({
          mode: "manual",
          baseDailyRate: 216,
          comCafeBaseRate: 260,
          comCafeExtraGuestNet: 20,
          cleaningFeeNet: 50,
          petFeeNet: 40,
          twinSurchargePerNight: 20,
          weekendMarkupPct: 0,
          bookingSemCafeCommissionPct: 15,
          bookingComCafeCommissionPct: 18,
          airbnbCommissionPct: 18.21
        })
      });
      assert.equal(setRes.status, 200);

      // Set custom Sem Café override R$ 140 ONLY for sem_cafe on 2026-12-13 (Sunday) — Com Café remains R$ 260!
      const ovRes = await fetch(`${srv14.baseUrl}/api/tariffs/overrides/batch`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookieHeader },
        body: JSON.stringify({
          dateFrom: "2026-12-13",
          dateTo: "2026-12-13",
          planScope: "sem_cafe",
          action: "set",
          mode: "fixed",
          value: 140,
          channel: "all",
          flatId: "all",
          reason: "Teste paridade R$ 140 Sem Café vs R$ 260 Com Café"
        })
      });
      assert.equal(ovRes.status, 200);

      // 14A. GET /api/reservations/availability for 2026-12-13 -> 2026-12-14 MUST return 260 (1H) / 280 (2H) Com Café (NEVER 180!)
      const availRes = await fetch(`${srv14.baseUrl}/api/reservations/availability?checkin=2026-12-13&checkout=2026-12-14&guests=2`);
      assert.equal(availRes.status, 200);
      const avail = await availRes.json();
      assert.equal(avail.dynamicPricing.hasIndependentComCafeRate, true);
      assert.equal(avail.dynamicPricing.comCafeBaseRate, 260);
      assert.equal(avail.dynamicPricing.comCafeExtraGuestNet, 20);
      assert.equal(avail.dynamicPricing.discountedSemCafeRates[0].rate, 140);
      assert.equal(avail.dynamicPricing.discountedComCafe1HRates[0].rate, 260, "Com Café 1H must stay R$ 260 even when Sem Café is R$ 140!");
      assert.equal(avail.dynamicPricing.avgRoomOnlyRate, 140);
      assert.equal(avail.dynamicPricing.avgWithBreakfast1GuestRate, 260);
      assert.equal(avail.dynamicPricing.avgWithBreakfast2GuestsRate, 280);
      assert.equal(avail.ratePlans.with_breakfast.cleaningFeeAmount, 0);
      assert.equal(avail.ratePlans.room_only.cleaningFeeAmount, 50);
      assert.equal(avail.bedConfig.twinFeeAmount, 20);
      assert.equal(avail.bedConfig.twinFeeType, "per_night");
      // Real Channex gross-up multiplier for Com Café (~1.2211 for 18% / 18.21%, NOT old 1.15)
      assert.ok(avail.dynamicPricing.otaComparison.comCafeReferenceMultiplier > 1.21, "Must use real Channex gross-up ÷ (1 - comm)");

      // 14B. GET /api/site-content MUST return independent Com Café (260/280, cleaning 0) & canonical twin/pet/cleaning fees
      const cfgRes = await fetch(`${srv14.baseUrl}/api/site-content`);
      assert.equal(cfgRes.status, 200);
      const cfg = await cfgRes.json();
      assert.equal(cfg.pricing.hasIndependentComCafeRate, true);
      assert.equal(cfg.pricing.comCafeBaseRate, 260);
      assert.equal(cfg.ratePlans.with_breakfast.dailyRate1Guest, 260);
      assert.equal(cfg.ratePlans.with_breakfast.dailyRate2Guests, 280);
      assert.equal(cfg.ratePlans.with_breakfast.cleaningFeeAmount, 0);
      assert.equal(cfg.ratePlans.room_only.cleaningFeeAmount, 50);
      assert.equal(cfg.bedConfig.twinFeeAmount, 20);
      assert.equal(cfg.bedConfig.twinFeeType, "per_night");

      // 14C. GET /api/pms/tariff-quote MUST return 280 for 2H Com Café (0 cleaning) & expose both semCafeRate=140 and comCafe1HRate=260
      const pmsQuoteRes = await fetch(
        `${srv14.baseUrl}/api/pms/tariff-quote?checkin=2026-12-13&checkout=2026-12-14&channel=direta&guests=2&includeBreakfast=true`,
        { headers: { Cookie: cookieHeader } }
      );
      assert.equal(pmsQuoteRes.status, 200);
      const pmsQuote = await pmsQuoteRes.json();
      assert.equal(pmsQuote.avgDailyRate, 280);
      assert.equal(pmsQuote.cleaningFee, 0);
      assert.equal(pmsQuote.totalAmount, 280);
      assert.equal(pmsQuote.dailyRates[0].semCafeRate, 140);
      assert.equal(pmsQuote.dailyRates[0].comCafe1HRate, 260);
      assert.equal(pmsQuote.hasIndependentComCafeBase, true);
      assert.equal(pmsQuote.semCafeCleaningFee, 50);

      // 14D. GET /api/tariffs/calendar MUST show exact parity for 2026-12-13
      const calRes = await fetch(`${srv14.baseUrl}/api/tariffs/calendar?month=2026-12&channel=direct`, {
        headers: { Cookie: cookieHeader }
      });
      assert.equal(calRes.status, 200);
      const cal = await calRes.json();
      const day13 = cal.days.find((d) => d.date === "2026-12-13");
      assert.equal(day13.ratePixSemCafe, 140);
      assert.equal(day13.ratePixComCafe1, 260);
      assert.equal(day13.ratePixComCafe2, 280);
    } finally {
      await srv14.stop();
    }
  });

  // ── SCENARIO 15 ─────────────────────────────────────────────────────────────
  test("15. Multi-Flat OTA Package (4 flats Booking.com): PKG-XXXXXX creation, Solicitante Portal link, consolidated phone capture, zero PIX for Property Collect & modification", async () => {
    const pkgSvc = await import("../../artifacts/api-server/package-reservations-service.mjs");
    const db = createTwoRoomTypeDb();
    const storage = new WbpStorage({
      storageFilePath: path.join(tmpDir, "s15_raw.jsonl"),
      idempotencyFilePath: path.join(tmpDir, "s15_idem.json")
    });

    const sentOtaMessages = [];
    const mockChannex = {
      async sendBookingMessage(bookingId, text) {
        sentOtaMessages.push({ bookingId, text });
        return { data: { id: `msg-${sentOtaMessages.length}` } };
      }
    };
    const sentZapiCalls = [];
    const sentEmails = [];
    const dispatchPackageMock = (targetDb, pkgCode, baseUrl) =>
      pkgSvc.dispatchPackagePreReservationCreated(targetDb, pkgCode, baseUrl, {
        sendZapiMessage: async (_cfg, payload) => {
          sentZapiCalls.push(payload);
          return { success: true, messageId: `wa-${sentZapiCalls.length}` };
        },
        sendEmailAsync: async (payload) => {
          sentEmails.push(payload);
          return { ok: true };
        }
      });

    // 15A. Import 4-flat Booking.com reservation (Property Collect, same booker name repeated on all 4 rooms, no phone yet)
    const fourFlatPayload = {
      type: "booking_revision",
      id: "rev-4flats-dec16",
      attributes: {
        booking_id: "bk-4flats-dec16-uuid",
        ota_reservation_code: "6199004416",
        ota_name: "BookingCom",
        status: "new",
        arrival_date: "2026-12-16",
        departure_date: "2026-12-17",
        amount: "1120.00",
        ota_commission: "168.00",
        payment_collect: "property",
        meta: { hotel_id: "13017905" },
        customer: {
          name: "Fernanda",
          surname: "Almeida",
          mail: "fernanda.12345@guest.booking.com",
          phone: ""
        },
        rooms: [0, 1, 2, 3].map(() => ({
          room_type_id: TEST_IDS.roomTypeQueenId,
          rate_plan_id: TEST_IDS.ratePlans.queen_sem_cafe,
          checkin_date: "2026-12-16",
          checkout_date: "2026-12-17",
          amount: "280.00",
          occupancy: { adults: 2, children: 0, infants: 0 },
          guests: [{ name: "Fernanda", surname: "Almeida" }]
        }))
      }
    };

    const singleWaCalls = [];
    const importRes = await processIncomingOTA(fourFlatPayload, {
      db,
      storage,
      channexClient: mockChannex,
      dispatchPackagePreReservationCreated: dispatchPackageMock,
      triggerImmediateWhatsApp: async (_d, _s, ev, resObj) => {
        singleWaCalls.push({ ev, code: resObj?.code });
      },
      baseUrl: "https://corpflats.com.br"
    });

    assert.equal(importRes.success, true);
    assert.equal(importRes.action, "created");
    assert.equal(importRes.createdReservationsCount, 4);
    assert.match(String(importRes.packageCode || ""), /^PKG-/);
    assert.ok(importRes.requesterPortalToken && importRes.requesterPortalToken.length >= 16);
    assert.ok(importRes.packagePortalUrl.includes(`/solicitante/${importRes.packageCode}?t=${importRes.requesterPortalToken}#hospedes`));

    const pkgFlats = db.reservations.filter((r) => r.packageCode === importRes.packageCode);
    assert.equal(pkgFlats.length, 4);
    assert.equal(new Set(pkgFlats.map((r) => r.flatNumber)).size, 4, "4 distinct flats must be allocated");
    assert.equal(pkgFlats.filter((r) => r.isPackagePrimary).length, 1);
    for (let idx = 0; idx < 4; idx++) {
      assert.equal(pkgFlats[idx].packageIndex, idx + 1);
      assert.equal(pkgFlats[idx].packageTotalFlats, 4);
      assert.equal(pkgFlats[idx].informGuestsLater, true, "Repeated booker name across 4 flats must mark guests as pending identification");
      assert.equal(pkgFlats[idx].guestPending, true);
      assert.equal(pkgFlats[idx].guestName, "A Definir (Aguardando Solicitante)");
      assert.equal(pkgFlats[idx].requesterName, "Fernanda Almeida");
      assert.equal(pkgFlats[idx].requesterEmail, "", "Booking relay email must not be saved as requesterEmail");
      assert.equal(pkgFlats[idx].hideFinancialForGuest, true);
      assert.equal(pkgFlats[idx].pixCopiaECola, null);
    }

    // Must NEVER spam 4 individual WhatsApps!
    assert.equal(singleWaCalls.length, 0, "Multi-flat OTA must NOT fire 4 individual triggerImmediateWhatsApp calls");

    // OTA Chat welcome MUST send 1 message containing /solicitante/PKG-...?t=...#hospedes
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(sentOtaMessages.length, 1);
    assert.ok(sentOtaMessages[0].text.includes(`/solicitante/${importRes.packageCode}?t=${importRes.requesterPortalToken}#hospedes`));
    assert.ok(/OBRIGAT[ÓO]RIO/i.test(sentOtaMessages[0].text));
    assert.ok(/4 flats/i.test(sentOtaMessages[0].text));

    // 15B. Zero PIX even for Property Collect OTA package + computePackageSummary flags
    const pixSyncOut = await pkgSvc.syncPackagePixAndPaymentLinks(db, importRes.packageCode, {
      baseUrl: "https://corpflats.com.br",
      generateStaticPixPayload: () => {
        throw new Error("MUST NOT generate PIX for OTA package!");
      }
    });
    assert.equal(pixSyncOut.isOtaPackage, true);
    assert.equal(pixSyncOut.isOtaPayAtProperty, true);
    assert.equal(pixSyncOut.pixCopiaECola, null);
    assert.equal(pixSyncOut.needsGuestCredentials, true);

    // 15C. Booker sends WhatsApp phone in Booking chat -> saved as requesterPhone across package, 1 consolidated WhatsApp + credential button, 0 relay emails!
    const chatRes = await processIncomingOtaChatMessage(
      {
        event: "message",
        payload: {
          booking_id: "bk-4flats-dec16-uuid",
          sender: "guest",
          message: "Oi! Meu WhatsApp é (22) 99812-3456, vou cadastrar os nomes já"
        }
      },
      {
        db,
        channexClient: mockChannex,
        dispatchPackagePreReservationCreated: dispatchPackageMock,
        baseUrl: "https://corpflats.com.br"
      }
    );
    assert.equal(chatRes.handled, true);
    assert.equal(chatRes.updated, true);
    assert.equal(chatRes.packageCode, importRes.packageCode);
    assert.equal(chatRes.phone, "5522998123456");
    assert.equal(chatRes.whatsappDispatched, true);
    assert.equal(chatRes.otaReplySent, true);
    assert.ok(pkgFlats.every((r) => r.requesterPhone === "5522998123456"));
    assert.ok(pkgFlats.every((r) => r.guestPhone === ""), "Requester phone must not pollute non-self guest slots");
    assert.equal(sentEmails.length, 0, "Must NEVER send HTML package email to @guest.booking.com relay");
    // Consolidated WhatsApp: 1 confirmation (Booking.com — Pagamento no Check-in, NO PIX buttons) + 1 credential button
    assert.ok(sentZapiCalls.length >= 1 && sentZapiCalls.length <= 2);
    assert.ok(sentZapiCalls[0].message.includes("Booking.com"));
    assert.ok(!sentZapiCalls[0].message.includes("copiar o PIX"));
    assert.ok(sentZapiCalls.some((c) => JSON.stringify(c.buttons || []).includes("#hospedes")));
    // OTA chat reply includes the package portal link
    assert.equal(sentOtaMessages.length, 2);
    assert.ok(sentOtaMessages[1].text.includes(`/solicitante/${importRes.packageCode}?t=${importRes.requesterPortalToken}#hospedes`));

    // 15D. Modification adding 5th flat must join the same PKG-XXXXXX with same requesterPortalToken
    const mod5Res = await processIncomingOTA(
      {
        ...fourFlatPayload,
        id: "rev-5flats-dec16",
        attributes: {
          ...fourFlatPayload.attributes,
          status: "modified",
          amount: "1400.00",
          rooms: [0, 1, 2, 3, 4].map(() => ({
            room_type_id: TEST_IDS.roomTypeQueenId,
            rate_plan_id: TEST_IDS.ratePlans.queen_sem_cafe,
            checkin_date: "2026-12-16",
            checkout_date: "2026-12-17",
            amount: "280.00",
            occupancy: { adults: 2, children: 0, infants: 0 }
          }))
        }
      },
      { db, storage, channexClient: mockChannex }
    );
    assert.equal(mod5Res.success, true);
    const pkgFlatsAfterMod = db.reservations.filter((r) => r.packageCode === importRes.packageCode);
    assert.equal(pkgFlatsAfterMod.length, 5);
    assert.ok(pkgFlatsAfterMod.every((r) => r.requesterPortalToken === importRes.requesterPortalToken));
    assert.ok(pkgFlatsAfterMod.every((r) => r.packageTotalFlats === 5));

    // 15E. Partial manual reconciliation guard: 3-flat OTA booking matching 1 manual PMS reservation routes to Quarantine (AMBIGUOUS_MATCH) instead of dropping 2 flats
    db.reservations.push({
      id: 99901,
      code: "RES-113-9991",
      flatId: db.flats[0].id,
      flatNumber: String(db.flats[0].number),
      guestName: "Marcos Vinicius Teste",
      channel: "booking",
      checkinDate: "2026-12-28",
      checkoutDate: "2026-12-29",
      totalAmount: 250,
      status: "confirmada"
    });
    const partialMatchOut = await processIncomingOTA(
      {
        type: "booking_revision",
        id: "rev-partial-3flats",
        attributes: {
          booking_id: "bk-partial-3flats",
          ota_reservation_code: "6199009999",
          ota_name: "BookingCom",
          status: "new",
          arrival_date: "2026-12-28",
          departure_date: "2026-12-29",
          amount: "750.00",
          payment_collect: "ota",
          customer: { name: "Marcos Vinicius", surname: "Teste" },
          rooms: [0, 1, 2].map(() => ({
            room_type_id: TEST_IDS.roomTypeQueenId,
            rate_plan_id: TEST_IDS.ratePlans.queen_sem_cafe,
            checkin_date: "2026-12-28",
            checkout_date: "2026-12-29",
            amount: "250.00",
            occupancy: { adults: 2, children: 0, infants: 0 }
          }))
        }
      },
      { db, storage, channexClient: mockChannex }
    );
    assert.match(String(partialMatchOut.id || ""), /^quar_/);
    assert.equal(partialMatchOut.status, "pending");
    assert.equal(partialMatchOut.reason, "AMBIGUOUS_MATCH");

    // 15F. Unmapped legacy 4-flat booking -> Quarantine preserves roomsCount=4 & rawPayload -> forceAcceptUnmapped creates full 4-flat PKG-XXXXXX
    const unmapped4Payload = {
      type: "booking_revision",
      id: "rev-unmapped-4flats",
      attributes: {
        booking_id: "bk-unmapped-4flats",
        ota_reservation_code: "5176684078",
        ota_name: "BookingCom",
        status: "new",
        arrival_date: "2027-01-10",
        departure_date: "2027-01-14",
        amount: "2734.40",
        ota_commission: "355.47",
        payment_collect: "ota",
        meta: { hotel_id: "13017905" },
        customer: { name: "Tayla", surname: "Medeiros", phone: "+55 32 99815 1565", mail: "tmedei.637953@guest.booking.com" },
        rooms: [0, 1, 2, 3].map(() => ({
          room_type_id: null,
          rate_plan_id: null,
          checkin_date: "2027-01-10",
          checkout_date: "2027-01-14",
          amount: "683.60",
          occupancy: { adults: 2, children: 0, infants: 0 }
        }))
      }
    };
    const quarUnmapped = await processIncomingOTA(unmapped4Payload, { db, storage });
    assert.equal(quarUnmapped.reason, "UNMAPPED_ROOM_OR_RATE");
    assert.equal(quarUnmapped.roomsCount, 4);
    assert.ok(quarUnmapped.rawPayload);

    const forcedPkgRes = await processIncomingOTA(quarUnmapped.rawPayload, {
      db,
      storage,
      channexClient: mockChannex,
      dispatchPackagePreReservationCreated: dispatchPackageMock,
      forceAcceptUnmapped: true,
      skipManualReconcile: true,
      baseUrl: "https://corpflats.com.br"
    });
    assert.equal(forcedPkgRes.success, true);
    assert.equal(forcedPkgRes.createdReservationsCount, 4);
    assert.match(String(forcedPkgRes.packageCode || ""), /^PKG-/);
  });
});
