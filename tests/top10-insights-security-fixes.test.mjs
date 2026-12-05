/**
 * Teste Pontual: Validação das Top 10 Correções do Consultor Autônomo
 * Cobre: #INS-080, #INS-014, #INS-015, #INS-018, #INS-075, #INS-069/#INS-083,
 *        #INS-019, #INS-061/#INS-044, #INS-025 e #INS-016/#INS-020.
 * Execução: NODE_ENV=test node --test --test-force-exit tests/top10-insights-security-fixes.test.mjs
 */

process.env.NODE_ENV = "test";
process.env.PORT = "0";
process.env.DATABASE_URL = "";

import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, "..");

import {
  app,
  httpServer,
  db,
  AUTH_COOKIE_NAME,
  AUTH_SESSION_VERSION,
  createAuthToken,
  reconcileDowngradedPaidReservations,
  compactForensicTrailsAndArchiveColdReservations,
  confirmReservationPayment,
  applyExpiredReservationReactivationGuard,
  buildScopeFromHubToken,
  getUnifiedFinancialHubPayload
} from "../artifacts/api-server/demo-server.mjs";
import { uploadImageToStorage } from "../artifacts/api-server/storage-service.mjs";
import { createPowerOutageController } from "../artifacts/api-server/power-outage-service.mjs";
import { processNationalInvoiceEmission } from "../artifacts/api-server/national-nfse.mjs";

let server;
let baseUrl;
let adminCookie;

function addDays(baseIso, deltaDays) {
  const d = new Date(`${baseIso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + deltaDays);
  return d.toISOString().slice(0, 10);
}

const todayIso = new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });

async function reqJson(urlPath, { method = "GET", headers = {}, body = undefined } = {}) {
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers: {
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...headers
    },
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  let data = null;
  const text = await res.text();
  try {
    data = JSON.parse(text);
  } catch {
    data = text;
  }
  return { status: res.status, headers: res.headers, data };
}

before(async () => {
  await new Promise((resolve) => {
    server = app.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      baseUrl = `http://127.0.0.1:${addr.port}`;
      resolve();
    });
  });

  if (!Array.isArray(db.users)) db.users = [];
  let adminUser = db.users.find(u => u.role === "admin" || u.role === "dev");
  if (!adminUser) {
    adminUser = { id: 99901, username: "test_admin", name: "Admin Teste", role: "admin", active: true };
    db.users.push(adminUser);
  }
  const tok = createAuthToken({
    id: adminUser.id,
    username: adminUser.username,
    role: adminUser.role,
    v: AUTH_SESSION_VERSION
  });
  adminCookie = `${AUTH_COOKIE_NAME}=${tok}`;
});

after(async () => {
  if (server) {
    await new Promise(resolve => server.close(resolve));
  }
  if (httpServer && httpServer.listening) {
    await new Promise(resolve => httpServer.close(resolve));
  }
});

describe("Top 10 Correções do Consultor Autônomo", () => {
  it("1. #INS-080: Idempotência PIX, bloqueio de downgrade pago_total->sinal_pago e auto-cura", async () => {
    const resObj = {
      id: 991001,
      code: "RES-INS080-TEST",
      flatId: 1,
      flatNumber: "113",
      status: "confirmada",
      paymentStatus: "pendente",
      totalAmount: 400,
      paidAmount: 0,
      checkinDate: addDays(todayIso, 5),
      checkoutDate: addDays(todayIso, 7),
      guestName: "Teste PIX Idempotencia",
      paymentHistory: []
    };

    await confirmReservationPayment(resObj, {
      amount: 400,
      paymentMethod: "pix",
      txId: "txid_ins080_full_001",
      source: "Banco Inter Auto-Sync",
      suppressExternalSend: true
    });
    assert.equal(resObj.paymentStatus, "pago_total");
    assert.equal(resObj.paidAmount, 400);
    const paymentsAfterFirst = (resObj.payments || []).length;

    // Mesmo txId novamente -> idempotente, sem duplicar nem somar novamente
    await confirmReservationPayment(resObj, {
      amount: 400,
      paymentMethod: "pix",
      txId: "txid_ins080_full_001",
      source: "Banco Inter Auto-Sync",
      suppressExternalSend: true
    });
    assert.equal(resObj.paidAmount, 400);
    assert.equal((resObj.payments || []).length, paymentsAfterFirst);

    // Pagamento complementar menor numa reserva já pago_total -> NUNCA rebaixa para sinal_pago
    await confirmReservationPayment(resObj, {
      amount: 100,
      paymentMethod: "pix",
      txId: "txid_ins080_extra_002",
      source: "Banco Inter Auto-Sync",
      suppressExternalSend: true
    });
    assert.equal(resObj.paymentStatus, "pago_total");
    assert.ok(resObj.paidAmount >= 400);

    // Auto-cura no boot para reserva corrompida
    const fakeDb = {
      reservations: [
        { id: 1, code: "RES-CORRUPT", totalAmount: 300, paidAmount: 300, paymentStatus: "sinal_pago" }
      ]
    };
    const healed = reconcileDowngradedPaidReservations(fakeDb);
    assert.equal(healed, 1);
    assert.equal(fakeDb.reservations[0].paymentStatus, "pago_total");
  });

  it("2. #INS-014: Proteção de rotas admin, backdoors desativados, CORS allowlist e bloqueio de bypass tokenHeader", async () => {
    const enforceHeaders = { "x-enforce-auth": "true" };

    const rSite = await reqJson("/api/site-content", { method: "POST", headers: enforceHeaders, body: { heroTitle: "Hacked" } });
    assert.equal(rSite.status, 403);

    const rSet = await reqJson("/api/settings", { method: "PATCH", headers: enforceHeaders, body: { buildingName: "Hacked" } });
    assert.equal(rSet.status, 403);

    const rDel = await reqJson("/api/pms/reservations/999999", { method: "DELETE", headers: enforceHeaders });
    assert.equal(rDel.status, 403);

    const rHandyAnon = await reqJson("/api/handyman/settings", { headers: enforceHeaders });
    assert.equal(rHandyAnon.status, 403);

    const rHandyAdmin = await reqJson("/api/handyman/settings", { headers: { ...enforceHeaders, Cookie: adminCookie } });
    assert.equal(rHandyAdmin.status, 200);

    const rCash = await reqJson("/api/finance/cashflow", { headers: enforceHeaders });
    assert.equal(rCash.status, 403);

    const rNfse = await reqJson("/api/nfse/settings", { headers: enforceHeaders });
    assert.equal(rNfse.status, 403);

    const rChat = await reqJson("/api/whatsapp/chat/conversations", { headers: enforceHeaders });
    assert.equal(rChat.status, 401);

    const rTimeTravel = await reqJson("/api/test/time-travel", { headers: enforceHeaders });
    assert.equal(rTimeTravel.status, 404);

    const rDbReset = await reqJson("/api/test/db-reset", { method: "POST", headers: enforceHeaders });
    assert.equal(rDbReset.status, 404);

    const rCopilot = await reqJson("/api/admin/copilot/chat", {
      method: "POST",
      headers: { ...enforceHeaders, "x-test-admin": "1" },
      body: { message: "Resumo financeiro" }
    });
    assert.equal(rCopilot.status, 401);

    // #INS-021 / #INS-014: x-anserve-token arbitrário e Bearer test-token bloqueados
    const rFakeAns = await reqJson("/api/minibar/inspections", {
      method: "POST",
      headers: { ...enforceHeaders, "x-anserve-token": "qualquer-string-forjada" },
      body: { flatNumber: "113" }
    });
    assert.ok(rFakeAns.status === 401 || rFakeAns.status === 403, `Esperava 401/403, recebeu ${rFakeAns.status}`);

    const rFakeBearer = await reqJson("/api/minibar/inspections", {
      method: "POST",
      headers: { ...enforceHeaders, Authorization: "Bearer test-token" },
      body: { flatNumber: "113" }
    });
    assert.ok(rFakeBearer.status === 401 || rFakeBearer.status === 403);

    // CORS: bloqueia origem arbitrária e permite corpflats.com.br
    const rEvilCors = await reqJson("/api/health", { headers: { Origin: "https://evil.attacker.example" } });
    assert.equal(rEvilCors.headers.get("access-control-allow-origin"), null);

    const rGoodCors = await reqJson("/api/health", { headers: { Origin: "https://corpflats.com.br" } });
    assert.equal(rGoodCors.headers.get("access-control-allow-origin"), "https://corpflats.com.br");
  });

  it("3. #INS-015: Storage privado bloqueado, /api/reception/today mascarado sem enumeração e WebAuthn criptográfico real", async () => {
    // A. Storage privado bloqueado para anônimo
    const rPriv = await reqJson("/api/storage/files/guests/doc_secreto.jpg", { headers: { "x-enforce-auth": "true" } });
    assert.equal(rPriv.status, 403);

    const rPub = await reqJson("/api/storage/files/previews/site-preview.jpg", { headers: { "x-enforce-auth": "true" } });
    assert.notEqual(rPub.status, 403);

    // B. /api/reception/today: mascara CPF, omite minorAuthDocUrl e bloqueia ?res=<numérico> para anônimos
    const testResId = 992015;
    const testRes = {
      id: testResId,
      code: "RES-INS015-PORTARIA",
      flatId: 1,
      flatNumber: "113",
      status: "confirmada",
      paymentStatus: "pago_total",
      checkinDate: todayIso,
      checkoutDate: addDays(todayIso, 2),
      guestName: "Responsavel Menor Teste",
      guestDocument: "12345678901",
      hasMinor: true,
      guests: [
        {
          index: 1,
          name: "Menor Teste",
          cpf: "12345678901",
          isMinor: true,
          minorAuthDocUrl: "/api/storage/files/minor_auth/auth_123.pdf"
        }
      ]
    };
    db.reservations.push(testRes);
    try {
      const rAnonNum = await reqJson(`/api/reception/today?res=${testResId}`);
      assert.equal(rAnonNum.status, 200);
      assert.equal(rAnonNum.data.focusedReservation, null, "Anônimo não pode enumerar por ID numérico");

      const arrivalAnon = (rAnonNum.data.arrivals || []).find(a => a.code === "RES-INS015-PORTARIA");
      assert.ok(arrivalAnon, "Reserva de hoje deve continuar visível no tablet da portaria");
      assert.equal(arrivalAnon.guestDocument, "***.456.789-**");
      assert.equal(arrivalAnon.guests[0].minorAuthDocUrl, null);
      assert.equal(arrivalAnon.guests[0].hasMinorAuthDoc, true);

      const rStaff = await reqJson(`/api/reception/today?res=${testResId}`, { headers: { Cookie: adminCookie } });
      assert.equal(rStaff.data.focusedReservation?.code, "RES-INS015-PORTARIA");
      assert.equal(rStaff.data.focusedReservation?.guestDocument, "12345678901");
      assert.equal(rStaff.data.focusedReservation?.guests[0].minorAuthDocUrl, "/api/storage/files/minor_auth/auth_123.pdf");
    } finally {
      db.reservations = db.reservations.filter(r => r.id !== testResId);
    }

    // C. WebAuthn Passkeys com verificação criptográfica real ECDSA P-256
    const accEmail = `passkey_test_${Date.now()}@corpflats.test`;
    const rReg = await reqJson("/api/v2/auth/register", {
      method: "POST",
      body: { name: "Passkey User", email: accEmail, password: "Password123!" }
    });
    assert.equal(rReg.status, 200);
    const setCookieHeader = rReg.headers.get("set-cookie") || "";
    const guestCookie = setCookieHeader.split(";")[0];
    assert.ok(guestCookie.includes("gfm_session="));

    const rOpts = await reqJson("/api/v2/auth/passkeys/register-options", { headers: { Cookie: guestCookie } });
    assert.equal(rOpts.status, 200);
    const regChallenge = rOpts.data.challenge;

    const { publicKey, privateKey } = crypto.generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    const spkiDer = publicKey.export({ format: "der", type: "spki" });
    const regClientData = Buffer.from(JSON.stringify({
      type: "webauthn.create",
      challenge: regChallenge,
      origin: "https://corpflats.com.br"
    })).toString("base64url");
    const credId = `cred_${crypto.randomBytes(12).toString("hex")}`;

    // Rejeita registro sem chave pública SPKI
    const rBadReg = await reqJson("/api/v2/auth/passkeys/register-verify", {
      method: "POST",
      headers: { Cookie: guestCookie },
      body: { credentialId: credId, challenge: regChallenge }
    });
    assert.equal(rBadReg.status, 400);

    // Aceita registro válido com SPKI + clientDataJSON
    const rGoodReg = await reqJson("/api/v2/auth/passkeys/register-verify", {
      method: "POST",
      headers: { Cookie: guestCookie },
      body: {
        credentialId: credId,
        challenge: regChallenge,
        publicKeySpki: spkiDer.toString("base64url"),
        publicKeyAlgorithm: -7,
        clientDataJSON: regClientData
      }
    });
    assert.equal(rGoodReg.status, 200);

    // Tenta login com assinatura forjada -> 401
    const rAuthOpts1 = await reqJson(`/api/v2/auth/passkeys/auth-options?email=${encodeURIComponent(accEmail)}`);
    const ch1 = rAuthOpts1.data.challenge;
    const rpHash = crypto.createHash("sha256").update("corpflats.com.br").digest();
    const authData = Buffer.concat([rpHash, Buffer.from([0x05]), Buffer.from([0, 0, 0, 1])]); // UP+UV, signCount=1
    const clientData1 = Buffer.from(JSON.stringify({
      type: "webauthn.get",
      challenge: ch1,
      origin: "https://corpflats.com.br"
    }));
    const rForged = await reqJson("/api/v2/auth/passkeys/auth-verify", {
      method: "POST",
      body: {
        credentialId: credId,
        challenge: ch1,
        clientDataJSON: clientData1.toString("base64url"),
        authenticatorData: authData.toString("base64url"),
        signature: crypto.randomBytes(64).toString("base64url")
      }
    });
    assert.equal(rForged.status, 401);

    // Login com assinatura ECDSA P-256 genuína -> 200
    const rAuthOpts2 = await reqJson(`/api/v2/auth/passkeys/auth-options?email=${encodeURIComponent(accEmail)}`);
    const ch2 = rAuthOpts2.data.challenge;
    const clientData2 = Buffer.from(JSON.stringify({
      type: "webauthn.get",
      challenge: ch2,
      origin: "https://corpflats.com.br"
    }));
    const clientDataHash2 = crypto.createHash("sha256").update(clientData2).digest();
    const signedPayload2 = Buffer.concat([authData, clientDataHash2]);
    const validSig = crypto.sign("sha256", signedPayload2, privateKey);

    const rValidAuth = await reqJson("/api/v2/auth/passkeys/auth-verify", {
      method: "POST",
      body: {
        credentialId: credId,
        challenge: ch2,
        clientDataJSON: clientData2.toString("base64url"),
        authenticatorData: authData.toString("base64url"),
        signature: validSig.toString("base64url")
      }
    });
    assert.equal(rValidAuth.status, 200);
    assert.equal(rValidAuth.data.success, true);

    // Limpeza da conta de teste
    db.guestAccounts = (db.guestAccounts || []).filter(g => g.email !== accEmail);
  });

  it("4. #INS-018: Webhooks MP/Inter assinados/revalidados e trava de overbooking em reativação tardia", async () => {
    const prevSecret = process.env.MERCADOPAGO_WEBHOOK_SECRET;
    process.env.MERCADOPAGO_WEBHOOK_SECRET = "mp_test_secret_12345";
    try {
      const rBadSig = await reqJson("/api/pms/mercadopago/webhook", {
        method: "POST",
        headers: {
          "x-signature": "ts=1700000000,v1=deadbeef",
          "x-request-id": "req-123",
          "x-enforce-webhook-security": "true"
        },
        body: { type: "payment", data: { id: "999888" }, status: "approved", external_reference: "RES-FAKE" }
      });
      assert.equal(rBadSig.status, 401);
    } finally {
      if (prevSecret === undefined) delete process.env.MERCADOPAGO_WEBHOOK_SECRET;
      else process.env.MERCADOPAGO_WEBHOOK_SECRET = prevSecret;
    }

    // Webhook Inter forjado sem revalidação ativa na API oficial -> rejeitado
    const resInter = {
      id: 993018,
      code: "RES-INTER-SPOOF",
      flatId: 2,
      flatNumber: "114",
      status: "pre_reserva",
      paymentStatus: "pendente",
      totalAmount: 300,
      paidAmount: 0,
      pixTxid: "txid_spoof_inter_999",
      checkinDate: addDays(todayIso, 10),
      checkoutDate: addDays(todayIso, 12)
    };
    db.reservations.push(resInter);
    try {
      await reqJson("/api/pms/inter/webhook", {
        method: "POST",
        headers: { "x-enforce-webhook-security": "true" },
        body: { pix: [{ txid: "txid_spoof_inter_999", valor: "300.00", endToEndId: "E1234567890" }] }
      });
      assert.equal(resInter.paymentStatus, "pendente", "Webhook Inter sem confirmação na API não deve quitar reserva");
    } finally {
      db.reservations = db.reservations.filter(r => r.id !== 993018);
    }

    // Trava de conflito ao reativar reserva expirada cujo flat já foi vendido a outro hóspede
    const rOcc = {
      id: 993501,
      code: "RES-OCCUPIED-TEST",
      flatId: 1,
      flatNumber: "113",
      status: "confirmada",
      paymentStatus: "pago_total",
      checkinDate: "2028-02-10",
      checkoutDate: "2028-02-15"
    };
    const rExp = {
      id: 993502,
      code: "RES-EXPIRED-LATE-TEST",
      flatId: 1,
      flatNumber: "113",
      status: "expirada",
      paymentStatus: "pendente",
      guestName: "Hospede Tardio",
      checkinDate: "2028-02-11",
      checkoutDate: "2028-02-13"
    };
    db.reservations.push(rOcc, rExp);
    try {
      // Passa targetDb sem outros flats livres -> força quarentena de conflito (sem overbooking!)
      const guard = applyExpiredReservationReactivationGuard(rExp, { flats: [] }, "PIX Tardio");
      assert.equal(guard.conflict, true);
      assert.equal(guard.quarantined, true);
      assert.equal(rExp.overbookingPaymentConflict, true);
      assert.equal(rExp.status, "quarentena_pagamento_tardio");
    } finally {
      db.reservations = db.reservations.filter(r => r.id !== 993501 && r.id !== 993502);
    }
  });

  it("5. #INS-075: uploadImageToStorage suporta Data URL > 3MB sem RangeError e sem segredos R2 hardcoded", async () => {
    const storageSrc = fs.readFileSync(path.join(rootDir, "artifacts/api-server/storage-service.mjs"), "utf8");
    assert.ok(!storageSrc.includes("3618558146416d9e413b0a214a988176"), "accountId R2 não deve estar hardcoded");
    assert.ok(!storageSrc.includes("c61c2fb000b1d7315685f4bb27a82089"), "secretAccessKey R2 não deve estar hardcoded");

    const bigPayload = Buffer.alloc(3_200_000, 0x41).toString("base64");
    const bigDataUrl = `data:image/jpeg;base64,${bigPayload}`;
    const savedUrl = await uploadImageToStorage(bigDataUrl, "big_photo", { storageConfig: {} }, "test_ins075");
    assert.equal(typeof savedUrl, "string");
    assert.ok(savedUrl.startsWith("/api/storage/files/test_ins075/"), `Esperava fallback local privado, recebeu ${savedUrl.slice(0, 80)}`);

    // Limpa arquivo temporário gerado no teste
    const relFile = savedUrl.replace("/api/storage/files/", "");
    const absFile = path.join(rootDir, "artifacts", "api-server", "uploads", relFile);
    if (fs.existsSync(absFile)) fs.unlinkSync(absFile);
    const absDir = path.dirname(absFile);
    try { if (fs.existsSync(absDir) && fs.readdirSync(absDir).length === 0) fs.rmdirSync(absDir); } catch {}
  });

  it("6. #INS-069 & #INS-083: Compactação de trilhas forenses + throttle de heartbeat de energia", async () => {
    const oldDate = addDays(todayIso, -90);
    const fakeDb = {
      reservations: [
        {
          id: 601,
          code: "RES-OLD-HEAVY",
          status: "completed",
          checkoutDate: oldDate,
          auditLogs: Array.from({ length: 10 }, (_, i) => ({ msg: "log".repeat(50), i })),
          aiDocInspection: { giant: "x".repeat(5000) }
        },
        {
          id: 602,
          code: "RES-RECENT-ACTIVE",
          status: "confirmada",
          checkoutDate: addDays(todayIso, 5),
          auditLogs: [{ msg: "keep me" }]
        }
      ],
      reservationsArchiveSummary: {}
    };
    const resArchive = await compactForensicTrailsAndArchiveColdReservations(fakeDb, { persistToPg: false, trailRetentionDays: 45, archiveRetentionDays: 180 });
    assert.equal(resArchive.trailsCompacted, 1);
    assert.ok(fakeDb.reservations[0].auditLogs.length <= 5, "auditLogs antigos devem ser compactados para <= 5 entradas");
    assert.equal(fakeDb.reservations[0].aiDocInspection?.archived, true);
    assert.equal(fakeDb.reservations[0].aiDocInspection?.giant, undefined);
    assert.equal(fakeDb.reservations[1].auditLogs.length, 1);

    // #INS-083: Heartbeat throttle (2 chamadas normais em 30s -> apenas 1 saveDatabase; após 16 min -> 2º save)
    let saves = 0;
    const outageDb = {
      powerOutageConfig: { enabled: true },
      powerOutageState: { status: "normal" },
      powerOutageIncidents: [],
      broadcastCampaigns: []
    };
    const ctrl = createPowerOutageController({
      getDb: () => outageDb,
      saveDatabase: () => { saves += 1; },
      sendZapiMessage: async () => ({ success: true }),
      sendEmailAsync: async () => ({ success: true }),
      createNotification: () => {},
      logAuditEvent: () => {}
    });
    const baseMs = Date.now();
    await ctrl.processSensorReading({ primaryOnline: true, source: "tuya_poll", nowMs: baseMs });
    await ctrl.processSensorReading({ primaryOnline: true, source: "tuya_poll", nowMs: baseMs + 30_000 });
    assert.equal(saves, 1, "2 heartbeats still_normal em 30s devem persistir apenas 1 vez dentro da janela de 15 min");
    await ctrl.processSensorReading({ primaryOnline: true, source: "tuya_poll", nowMs: baseMs + 16 * 60_000 });
    assert.equal(saves, 2, "Após 16 min, novo heartbeat still_normal deve persistir normalmente");
  });

  it("7. #INS-019: Bloqueio do exploit Remarcar + Cancelar (<24h), originalCheckinDate e filtro de cashflow", async () => {
    const resNearId = 994019;
    const resNear = {
      id: resNearId,
      code: "RES-INS019-NEAR",
      flatId: 3,
      flatNumber: "116",
      channel: "site",
      status: "confirmada",
      paymentStatus: "pago_total",
      totalAmount: 500,
      paidAmount: 500,
      dailyRate: 250,
      checkinDate: todayIso,
      checkoutDate: addDays(todayIso, 2),
      checkinTime: "14:00",
      guestName: "Teste Exploit",
      guestEmail: "exploit@test.com"
    };
    const resReschedId = 994020;
    const resResched = {
      id: resReschedId,
      code: "RES-INS019-RESCHED",
      flatId: 4,
      flatNumber: "211",
      channel: "site",
      status: "confirmada",
      paymentStatus: "pago_total",
      totalAmount: 600,
      paidAmount: 600,
      dailyRate: 300,
      originalCheckinDate: todayIso, // Data original era hoje (<24h)!
      checkinDate: addDays(todayIso, 30), // Remarcada para 30 dias à frente
      checkoutDate: addDays(todayIso, 32),
      guestName: "Teste Original Date"
    };
    const resCancelledId = 994021;
    const resCancelled = {
      id: resCancelledId,
      code: "RES-INS019-CANCELLED",
      flatId: 5,
      flatNumber: "212",
      channel: "site",
      status: "cancelled",
      paymentStatus: "pendente",
      totalAmount: 9999,
      paidAmount: 0,
      checkinDate: todayIso,
      checkoutDate: addDays(todayIso, 1),
      createdAt: new Date().toISOString()
    };
    db.reservations.push(resNear, resResched, resCancelled);
    try {
      // Tentar alterar data de check-in com < 24h -> 403
      const rMod = await reqJson("/api/pms/guest-portal/RES-INS019-NEAR/modify", {
        method: "POST",
        body: { newCheckinDate: addDays(todayIso, 20), newCheckoutDate: addDays(todayIso, 22) }
      });
      assert.equal(rMod.status, 403, `Esperava 403 ao remarcar com <24h, recebeu ${rMod.status}`);

      // Cancelar reserva que teve originalCheckinDate hoje -> NÃO pode dar 100% reembolso grátis
      const rQuote = await reqJson("/api/pms/guest-portal/RES-INS019-RESCHED/cancellation-quote");
      assert.equal(rQuote.status, 200);
      assert.equal(rQuote.data.isFree, false, "Deve avaliar prazo usando originalCheckinDate");
      assert.equal(rQuote.data.isBeforeDeadline, false);
      assert.equal(rQuote.data.refundPercentage, 0);

      // Cashflow deve ignorar reserva com status 'cancelled' (R$ 9999)
      const rCf = await reqJson(`/api/finance/cashflow?month=${todayIso.slice(0, 7)}`, {
        headers: { Cookie: adminCookie, "x-enforce-auth": "true" }
      });
      assert.equal(rCf.status, 200);
      const cfText = JSON.stringify(rCf.data);
      assert.ok(!cfText.includes("RES-INS019-CANCELLED"), "Reserva com status 'cancelled' não deve entrar no cashflow");
    } finally {
      db.reservations = db.reservations.filter(r => ![resNearId, resReschedId, resCancelledId].includes(r.id));
    }
  });

  it("8. #INS-061 & #INS-044: Isolamento de boletos B2B no hub do hóspede, CNPJ de solicitante e trava em PKG-*", async () => {
    const fakeDb = {
      reservations: [
        {
          id: 701,
          code: "RES-B2B-SECRET",
          packageCode: "PKG-CORP-701",
          channel: "b2b",
          companyId: 77,
          companyName: "Empresa Sigilosa LTDA",
          companyCnpj: "12345678000199",
          guestId: 88,
          guestName: "Funcionario Hospede",
          guestDocument: "11122233344",
          guestEmail: "func@empresa.com",
          hideFinancialForGuest: true,
          nfHideFromGuest: true,
          status: "confirmada",
          checkinDate: addDays(todayIso, 2),
          checkoutDate: addDays(todayIso, 4),
          totalAmount: 1200,
          paidAmount: 0
        }
      ],
      interBoletos: [
        {
          id: "bol_corp_701",
          reservationId: 701,
          reservationCode: "RES-B2B-SECRET",
          packageCode: "PKG-CORP-701",
          payerDocument: "11122233344",
          payerEmail: "func@empresa.com",
          amount: 1200,
          status: "pendente",
          dueDate: addDays(todayIso, 10)
        }
      ],
      invoices: [],
      companies: [{ id: 77, name: "Empresa Sigilosa LTDA", cnpj: "12345678000199" }],
      agencies: [],
      guests: [{ id: 88, name: "Funcionario Hospede", document: "11122233344", email: "func@empresa.com" }]
    };

    const guestScope = buildScopeFromHubToken({ kind: "guest", entityId: 88, document: "11122233344", email: "func@empresa.com" }, fakeDb);
    const guestHub = getUnifiedFinancialHubPayload(guestScope, fakeDb);
    assert.equal(guestHub.boletos.length, 0, "Boleto corporativo B2B NUNCA pode vazar no hub do hóspede");

    const reqScope = buildScopeFromHubToken({ kind: "requester", document: "12.345.678/0001-99" }, fakeDb);
    assert.ok(reqScope.companyCnpjs.has("12345678000199"), "Escopo requester com CNPJ de 14 dígitos deve popular companyCnpjs");

    // #INS-044: /api/pms/requester-portal/PKG-* existente sem ?t= deve retornar 403
    const pkgRes = {
      id: 994701,
      code: "RES-PKG-LOCK-1",
      packageId: "PKG-999888",
      packageCode: "PKG-999888",
      requesterPortalToken: "tok_secret_pkg_999",
      flatId: 6,
      flatNumber: "215",
      status: "confirmada",
      checkinDate: addDays(todayIso, 3),
      checkoutDate: addDays(todayIso, 5)
    };
    db.reservations.push(pkgRes);
    try {
      const rPkgAnon = await reqJson("/api/pms/requester-portal/PKG-999888", { headers: { "x-enforce-auth": "true" } });
      assert.equal(rPkgAnon.status, 403);

      const rPkgToken = await reqJson("/api/pms/requester-portal/PKG-999888?t=tok_secret_pkg_999", { headers: { "x-enforce-auth": "true" } });
      assert.equal(rPkgToken.status, 200);
    } finally {
      db.reservations = db.reservations.filter(r => r.id !== 994701);
    }
  });

  it("9. #INS-025: DELETE /api/pms/guests/:id bloqueia com 409 em reserva ativa e preserva histórico/NFS-e em concluídas", async () => {
    const gActiveId = 995001;
    const gHistId = 995002;
    const gSiblingId = 995003;
    const rActiveId = 995101;
    const rHistId = 995102;
    const invId = "nfse_ins025_keep";

    db.guests.push(
      { id: gActiveId, name: "Hospede Ativo", document: "55566677788", phone: "22999887766" },
      { id: gHistId, name: "Hospede Historico", document: "99988877766", phone: "22999112233" },
      { id: gSiblingId, name: "Conjuge Mesmo Telefone", document: "44433322211", phone: "22999112233" }
    );
    db.reservations.push(
      {
        id: rActiveId,
        code: "RES-INS025-ACTIVE",
        guestId: gActiveId,
        guestName: "Hospede Ativo",
        guestDocument: "55566677788",
        status: "confirmada",
        checkinDate: addDays(todayIso, 3),
        checkoutDate: addDays(todayIso, 5)
      },
      {
        id: rHistId,
        code: "RES-INS025-HIST",
        guestId: gHistId,
        guestName: "Hospede Historico",
        guestDocument: "99988877766",
        status: "completed",
        checkinDate: addDays(todayIso, -20),
        checkoutDate: addDays(todayIso, -18)
      }
    );
    if (!Array.isArray(db.invoices)) db.invoices = [];
    db.invoices.push({
      id: invId,
      reservationId: rHistId,
      reservationCode: "RES-INS025-HIST",
      tomadorCpfCnpj: "99988877766",
      status: "autorizada",
      numeroNfse: "999025"
    });

    try {
      // Sem auth -> 403
      const rNoAuth = await reqJson(`/api/pms/guests/${gActiveId}`, {
        method: "DELETE",
        headers: { "x-enforce-auth": "true" }
      });
      assert.equal(rNoAuth.status, 403);

      // Com reserva ativa -> 409
      const rConflict = await reqJson(`/api/pms/guests/${gActiveId}`, {
        method: "DELETE",
        headers: { Cookie: adminCookie, "x-enforce-auth": "true" }
      });
      assert.equal(rConflict.status, 409);

      // Com apenas reserva concluída + NFS-e autorizada -> exclui perfil CRM mas preserva reserva histórica, NFS-e e cônjuge
      const rOk = await reqJson(`/api/pms/guests/${gHistId}`, {
        method: "DELETE",
        headers: { Cookie: adminCookie, "x-enforce-auth": "true" }
      });
      assert.equal(rOk.status, 200);
      assert.equal(db.guests.some(g => g.id === gHistId), false);
      assert.equal(db.guests.some(g => g.id === gSiblingId), true, "Não pode excluir outro hóspede pelo telefone compartilhado");
      assert.equal(db.reservations.some(r => r.id === rHistId), true, "Reserva histórica deve ser preservada");
      assert.equal(db.invoices.some(i => i.id === invId), true, "NFS-e autorizada deve ser preservada");
    } finally {
      db.guests = db.guests.filter(g => ![gActiveId, gHistId, gSiblingId].includes(g.id));
      db.reservations = db.reservations.filter(r => ![rActiveId, rHistId].includes(r.id));
      db.invoices = db.invoices.filter(i => i.id !== invId);
    }
  });

  it("10. #INS-016 & #INS-020: Bloqueio de XSS SVG/HTML no upload, sem CPF hardcoded na NFS-e, TLS estrito e iframe sandbox", async () => {
    // A. NFS-e rejeita tomador sem CPF/CNPJ válido em vez de usar fallback hardcoded "12585736792"
    const nfseSrc = fs.readFileSync(path.join(rootDir, "artifacts/api-server/national-nfse.mjs"), "utf8");
    assert.ok(!nfseSrc.includes("12585736792"), "CPF hardcoded 12585736792 não pode existir em national-nfse.mjs");
    assert.ok(!nfseSrc.includes("rejectUnauthorized: false\n"), "TLS inseguro hardcoded não deve existir em national-nfse.mjs");

    await assert.rejects(
      () => processNationalInvoiceEmission({
        invoiceData: {
          valorServico: 100,
          dpsPayload: { infDPS: { toma: { xNome: "Sem Doc" } } }
        }
      }),
      /Documento do tomador/i
    );

    // B. Upload de NF de frigobar rejeita SVG e HTML com 400
    const orderId = "MB-TEST-INS016";
    if (!Array.isArray(db.minibarOrders)) db.minibarOrders = [];
    db.minibarOrders.push({ id: orderId, flatNumber: "113", total: 25, status: "paid", items: [] });
    try {
      const svgBase64 = Buffer.from("<svg xmlns='http://www.w3.org/2000/svg' onload='alert(1)'></svg>").toString("base64");
      const rSvg = await reqJson(`/api/minibar/orders/${orderId}/invoice`, {
        method: "POST",
        headers: { Cookie: adminCookie, "x-enforce-auth": "true" },
        body: { fileData: `data:image/svg+xml;base64,${svgBase64}`, fileName: "evil.svg" }
      });
      assert.equal(rSvg.status, 400);

      const htmlBase64 = Buffer.from("<html><body><script>alert(1)</script></body></html>").toString("base64");
      const rHtml = await reqJson(`/api/minibar/orders/${orderId}/invoice`, {
        method: "POST",
        headers: { Cookie: adminCookie, "x-enforce-auth": "true" },
        body: { fileData: `data:application/pdf;base64,${htmlBase64}`, fileName: "fake.pdf" }
      });
      assert.equal(rHtml.status, 400);
    } finally {
      db.minibarOrders = db.minibarOrders.filter(o => o.id !== orderId);
    }

    // C. email-hub.tsx sem dangerouslySetInnerHTML e usando iframe sandbox
    const emailHubSrc = fs.readFileSync(path.join(rootDir, "artifacts/limpeza/src/pages/email-hub.tsx"), "utf8");
    assert.ok(!emailHubSrc.includes("dangerouslySetInnerHTML"), "email-hub.tsx não deve usar dangerouslySetInnerHTML");
    assert.ok(emailHubSrc.includes("sanitizeEmailHtmlStrict") && emailHubSrc.includes('sandbox="allow-popups'), "email-hub.tsx deve usar iframe sandbox");
  });
});
