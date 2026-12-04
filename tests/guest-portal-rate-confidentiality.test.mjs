#!/usr/bin/env node
/**
 * Teste Pontual End-to-End — Blindagem Completa do Sigilo Tarifário p/ Hóspede
 *
 * Sobe o servidor Express real em porta isolada com banco temporário (sem tocar data/database.json)
 * e valida todos os fluxos de sigilo tarifário:
 * 1. Staff autenticado (cookie real gfm_session_v2 de admin/reception) abrindo /api/pms/guest-portal/:code
 *    sem ?t= e sem ?requester=1 DEVE ver o sigilo tarifário 100% ativo (exatamente como o hóspede).
 * 2. Hóspede deslogado (com ou sem tentativa de spoof ?requester=1) DEVE ver sigilo 100% ativo.
 * 3. Solicitante real com token válido (?t=) e Staff com ?requester=1 explícito veem valores normalmente.
 * 4. Portal do Solicitante (/api/pms/requester-portal/:code) continua liberado para Staff sem token e para ?t= válido.
 * 5. GET /api/pms/reservations/:code/payment-status e POST /api/pms/reservations/:code/change-payment-method respeitam sigilo.
 * 6. POST /api/pms/guest-portal/:code/cancel, GET /cancellation-quote e POST /modify-preview bloqueiam reservas individuais sob sigilo.
 * 7. Minha Conta (getUnifiedReservationsForScope) preserva sigilo mesmo quando requesterEmail/Phone espelham o hóspede.
 * 8. WhatsApp (zapi-service), Sofia IA (whatsapp-ai-service) e CorpFlats TV (tv-service) respeitam nfHideFromGuest / hideFinancialForGuest.
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmpDbFile = path.join(os.tmpdir(), `gfm_rate_privacy_test_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.json`);
const tmpAuditFile = path.join(os.tmpdir(), `gfm_rate_privacy_audit_${Date.now()}.jsonl`);
fs.writeFileSync(
  tmpDbFile,
  JSON.stringify({ reservations: [], guests: [], companies: [], agencies: [], boletos: [], invoices: [], guestAccounts: [], financialHubTokens: [] }),
  "utf8"
);

process.env.NODE_ENV = "test";
process.env.PORT = String(5320 + Math.floor(Math.random() * 120));
process.env.DATA_FILE = tmpDbFile;
process.env.AUDIT_LOG_FILE = tmpAuditFile;
process.env.DATABASE_URL = "";
process.env.SERVER_BASE_URL = "https://corpflats.com.br";
process.env.SMTP_USER = "test-user";
process.env.SMTP_PASS = "test-pass";
process.env.SMTP_HOST = "127.0.0.1";
process.env.SMTP_PORT = "9";

const mod = await import("../artifacts/api-server/demo-server.mjs");
const zapi = await import("../artifacts/api-server/zapi-service.mjs");
const ai = await import("../artifacts/api-server/whatsapp-ai-service.mjs");

const {
  httpServer,
  db,
  AUTH_COOKIE_NAME,
  AUTH_SESSION_VERSION,
  createAuthToken,
  buildScopeFromAccount,
  getUnifiedReservationsForScope
} = mod;

db.zapiConfig = { ...(db.zapiConfig || {}), enabled: false, instanceId: "", token: "" };

await new Promise((resolve) => {
  if (httpServer.listening) return resolve();
  httpServer.once("listening", resolve);
});
const addr = httpServer.address();
const BASE = `http://127.0.0.1:${addr.port}`;

async function apiJson(pathname, opts = {}) {
  const res = await fetch(`${BASE}${pathname}`, opts);
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

function isoDaysOffset(days) {
  const nowBr = new Date(Date.now() - 3 * 3600000);
  nowBr.setUTCDate(nowBr.getUTCDate() + days);
  return nowBr.toISOString().slice(0, 10);
}

try {
  console.log("================================================================================");
  console.log("   Teste Pontual E2E: Sigilo Tarifário p/ Hóspede (Portal, Rotas, WA, IA & TV)  ");
  console.log("================================================================================");

  // Garante usuário admin real no db isolado e assina cookie de sessão HMAC real
  const adminUser = (db.users || []).find(u => u.role === "admin") || {
    id: 999,
    username: "admin_test",
    name: "Admin Teste",
    role: "admin"
  };
  if (!db.users.some(u => u.id === adminUser.id)) {
    db.users.push(adminUser);
  }
  const adminToken = createAuthToken({
    id: adminUser.id,
    username: adminUser.username,
    role: adminUser.role,
    v: AUTH_SESSION_VERSION
  });
  const adminHeaders = { Cookie: `${AUTH_COOKIE_NAME}=${adminToken}` };

  // Verifica que o cookie de admin é reconhecido pelo servidor real
  const meCheck = await apiJson("/api/auth/me", { headers: adminHeaders });
  assert.equal(meCheck.status, 200, "Cookie de admin de teste deve autenticar em /api/auth/me");
  assert.equal(meCheck.data.role, "admin");

  const cin = isoDaysOffset(2);
  const cout = isoDaysOffset(4);
  const expiresFuture = new Date(Date.now() + 6 * 3600000).toISOString();

  db.companies = [
    {
      id: 7701,
      corporateName: "Acme Offshore LTDA",
      tradeName: "Acme Offshore",
      cnpj: "12.345.678/0001-99",
      phone: "5522998000001",
      email: "financeiro@acmeoffshore.com",
      financialEmail: "financeiro@acmeoffshore.com"
    }
  ];

  db.guests = [
    {
      id: 5010,
      guestCode: "HOSP-05010",
      name: "Carlos Hóspede",
      email: "carlos@hospede.com",
      phone: "5522997000002"
    }
  ];

  db.reservations = [
    {
      id: 9501,
      code: "RES-504-9501",
      flatId: 1,
      flatNumber: "504",
      checkinDate: cin,
      checkoutDate: cout,
      status: "pre_reserva",
      expiresAt: expiresFuture,
      channel: "whatsapp",
      requesterType: "company",
      requesterIsGuest1: false,
      companyId: 7701,
      companyName: "Acme Offshore LTDA",
      requesterName: "Financeiro Acme",
      requesterPhone: "5522998000001",
      requesterEmail: "financeiro@acmeoffshore.com",
      requesterPortalToken: "TOK_SIGILO_9501",
      hideFinancialForGuest: true,
      nfHideFromGuest: true,
      guestId: 5010,
      guestName: "Carlos Hóspede",
      guestPhone: "5522997000002",
      guestEmail: "carlos@hospede.com",
      guestCount: 1,
      guests: [{ index: 1, name: "Carlos Hóspede", phone: "5522997000002", email: "carlos@hospede.com" }],
      dailyRate: 265.7,
      dailyRates: [
        { date: cin, rate: 265.7, channel: "whatsapp" },
        { date: isoDaysOffset(3), rate: 265.7, channel: "whatsapp" }
      ],
      cleaningFee: 50,
      charges: [{ title: "Taxa de Limpeza", amount: 50, type: "cleaning" }],
      totalAmount: 581.4,
      paidAmount: 0,
      paymentStatus: "aguardando_pix",
      paymentMethod: "pix",
      pixTxId: "TX9501",
      pixCopiaECola: "00020126580014BR.GOV.BCB.PIX_SECRET_9501"
    },
    {
      id: 9502,
      code: "RES-504-9502",
      flatId: 1,
      flatNumber: "504",
      checkinDate: isoDaysOffset(6),
      checkoutDate: isoDaysOffset(8),
      status: "pre_reserva",
      expiresAt: expiresFuture,
      channel: "whatsapp",
      requesterType: "guest",
      requesterIsGuest1: true,
      companyId: 7701,
      companyName: "Acme Offshore LTDA",
      invoiceRecipientType: "company",
      requesterName: "Carlos Hóspede",
      requesterPhone: "5522997000002",
      requesterEmail: "carlos@hospede.com",
      requesterPortalToken: "TOK_SIGILO_9502",
      nfHideFromGuest: true,
      hideFinancialForGuest: true,
      guestId: 5010,
      guestName: "Carlos Hóspede",
      guestPhone: "5522997000002",
      guestEmail: "carlos@hospede.com",
      guestCount: 1,
      guests: [{ index: 1, name: "Carlos Hóspede", phone: "5522997000002", email: "carlos@hospede.com" }],
      totalAmount: 581.4,
      paidAmount: 0,
      paymentStatus: "pendente",
      paymentMethod: "pix",
      pixCopiaECola: "00020126580014BR.GOV.BCB.PIX_SECRET_9502"
    }
  ];

  // ── [1/6] Admin LOGADO abrindo /minha-reserva/:code (sem ?t= e sem ?requester=1) ──
  console.log("\n[1/6] Validando Staff logado abrindo /api/pms/guest-portal/:code (link do hóspede)...");
  const gpAdmin = await apiJson("/api/pms/guest-portal/RES-504-9501", { headers: adminHeaders });
  assert.equal(gpAdmin.status, 200);
  assert.equal(gpAdmin.data.hideFinancialForGuest, true, "Admin abrindo link /minha-reserva/:code deve ver sigilo ativo");
  assert.equal(gpAdmin.data.isRequesterView, false);
  assert.equal(gpAdmin.data.reservation.totalAmount, 0);
  assert.equal(gpAdmin.data.reservation.cardTotalAmount, 0);
  assert.equal(gpAdmin.data.reservation.cardPendingAmount, 0);
  assert.equal(gpAdmin.data.reservation.pixCopiaECola, null);
  assert.equal(gpAdmin.data.reservation.mpInitPoint, null);
  assert.equal(gpAdmin.data.reservation.paymentMethod, null);
  assert.deepEqual(gpAdmin.data.reservation.dailyRates, []);
  assert.deepEqual(gpAdmin.data.reservation.charges, []);
  assert.doesNotMatch(gpAdmin.data.earlyCheckinMessage, /pagamento/i);

  const gpAdminSelfHide = await apiJson("/api/pms/guest-portal/RES-504-9502", { headers: adminHeaders });
  assert.equal(gpAdminSelfHide.status, 200);
  assert.equal(gpAdminSelfHide.data.hideFinancialForGuest, true);
  assert.equal(gpAdminSelfHide.data.reservation.totalAmount, 0);
  assert.equal(gpAdminSelfHide.data.reservation.pixCopiaECola, null);
  assert.equal(gpAdminSelfHide.data.requesterName, "Acme Offshore LTDA");
  console.log("  ✓ Staff logado abrindo /minha-reserva/:code vê exatamente a visão sigilosa do hóspede!");

  // ── [2/6] Hóspede deslogado, spoof ?requester=1, token válido ?t= e Portal do Solicitante ──
  console.log("\n[2/6] Validando Hóspede deslogado, spoof ?requester=1, token válido e /requester-portal...");
  const gpGuestSpoof = await apiJson("/api/pms/guest-portal/RES-504-9501?requester=1");
  assert.equal(gpGuestSpoof.status, 200);
  assert.equal(gpGuestSpoof.data.hideFinancialForGuest, true, "Hóspede com ?requester=1 sem token não pode burlar sigilo");
  assert.equal(gpGuestSpoof.data.reservation.totalAmount, 0);
  assert.equal(gpGuestSpoof.data.reservation.pixCopiaECola, null);

  const gpReqToken = await apiJson("/api/pms/guest-portal/RES-504-9501?t=TOK_SIGILO_9501");
  assert.equal(gpReqToken.status, 200);
  assert.equal(gpReqToken.data.hideFinancialForGuest, false);
  assert.equal(gpReqToken.data.isRequesterView, true);
  assert.equal(gpReqToken.data.reservation.totalAmount, 581.4);
  assert.ok(gpReqToken.data.reservation.pixCopiaECola);

  const gpAdminExplicitReq = await apiJson("/api/pms/guest-portal/RES-504-9501?requester=1", { headers: adminHeaders });
  assert.equal(gpAdminExplicitReq.status, 200);
  assert.equal(gpAdminExplicitReq.data.hideFinancialForGuest, false);
  assert.equal(gpAdminExplicitReq.data.reservation.totalAmount, 581.4);

  const rpAdmin = await apiJson("/api/pms/requester-portal/RES-504-9501", { headers: adminHeaders });
  assert.equal(rpAdmin.status, 200, "Admin continua podendo abrir /solicitante/:code sem ?t=");
  assert.equal(rpAdmin.data.success, true);

  const rpNoToken = await apiJson("/api/pms/requester-portal/RES-504-9501");
  assert.equal(rpNoToken.status, 403, "Visitante sem token continua bloqueado em /solicitante/:code");
  console.log("  ✓ Separação de acessos (hóspede vs solicitante vs staff) 100% validada!");

  // ── [3/6] Rotas financeiras auxiliares (payment-status, change-payment-method, cancel, quote, modify-preview) ──
  console.log("\n[3/6] Validando bloqueio de sigilo em payment-status, change-payment-method, cancel, quote e modify...");
  const psAdminImplicit = await apiJson("/api/pms/reservations/RES-504-9501/payment-status", { headers: adminHeaders });
  assert.equal(psAdminImplicit.status, 200);
  assert.equal(psAdminImplicit.data.hideFinancialForGuest, true);
  assert.equal(psAdminImplicit.data.totalAmount, 0);
  assert.equal(psAdminImplicit.data.pixCopiaECola, null);

  const chPayAdminImplicit = await apiJson("/api/pms/reservations/RES-504-9501/change-payment-method", {
    method: "POST",
    headers: { ...adminHeaders, "Content-Type": "application/json" },
    body: JSON.stringify({ method: "pix" })
  });
  assert.equal(chPayAdminImplicit.status, 403, "change-payment-method deve bloquear staff implícito sob sigilo");

  const chPayGuestSpoof = await apiJson("/api/pms/reservations/RES-504-9501/change-payment-method?requester=1", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ method: "pix" })
  });
  assert.equal(chPayGuestSpoof.status, 403, "change-payment-method deve bloquear spoof ?requester=1");

  const chPayToken = await apiJson("/api/pms/reservations/RES-504-9501/change-payment-method?t=TOK_SIGILO_9501", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ method: "pix" })
  });
  assert.equal(chPayToken.status, 200, "change-payment-method com token válido deve funcionar");

  const cancelAdminImplicit = await apiJson("/api/pms/guest-portal/RES-504-9501/cancel", {
    method: "POST",
    headers: { ...adminHeaders, "Content-Type": "application/json" },
    body: JSON.stringify({ reason: "teste" })
  });
  assert.equal(cancelAdminImplicit.status, 403, "cancel individual sob sigilo deve retornar 403");

  const quoteAdminImplicit = await apiJson("/api/pms/guest-portal/RES-504-9501/cancellation-quote", { headers: adminHeaders });
  assert.equal(quoteAdminImplicit.status, 200);
  assert.equal(quoteAdminImplicit.data.hideFinancialForGuest, true);

  const modAdminImplicit = await apiJson("/api/pms/guest-portal/RES-504-9501/modify-preview", {
    method: "POST",
    headers: { ...adminHeaders, "Content-Type": "application/json" },
    body: JSON.stringify({ newCheckinDate: cin, newCheckoutDate: isoDaysOffset(5) })
  });
  assert.equal(modAdminImplicit.status, 403, "modify-preview sob sigilo deve retornar 403");
  console.log("  ✓ Todas as rotas financeiras auxiliares respeitam estritamente o sigilo!");

  // ── [4/6] Minha Conta (getUnifiedReservationsForScope) ──
  console.log("\n[4/6] Validando Minha Conta quando sigilo explícito está ativo e requesterEmail/Phone espelham o hóspede...");
  const guestScope = buildScopeFromAccount(
    { id: 10, guestId: 5010, name: "Carlos Hóspede", email: "carlos@hospede.com", phone: "5522997000002" },
    db
  );
  const guestRows = getUnifiedReservationsForScope(guestScope, db);
  const r9502Guest = guestRows.find(x => x.code === "RES-504-9502");
  assert.ok(r9502Guest, "Hóspede deve ver sua reserva RES-504-9502 em Minha Conta");
  assert.equal(r9502Guest.hideFinancialForGuest, true, "Hóspede não pode ganhar acesso financeiro em Minha Conta sob sigilo explícito");
  assert.equal(r9502Guest.totalAmount, 0);
  assert.equal(r9502Guest.portalUrl, "/minha-reserva/RES-504-9502", "Link deve ir para /minha-reserva sem token de solicitante");

  const finScope = buildScopeFromAccount(
    { id: 11, name: "Financeiro Acme", email: "financeiro@acmeoffshore.com" },
    db
  );
  const finRows = getUnifiedReservationsForScope(finScope, db);
  const r9502Fin = finRows.find(x => x.code === "RES-504-9502");
  assert.ok(r9502Fin);
  assert.equal(r9502Fin.hideFinancialForGuest, false, "Financeiro da empresa continua com acesso completo");
  assert.equal(r9502Fin.totalAmount, 581.4);
  assert.ok(r9502Fin.portalUrl.startsWith("/solicitante/RES-504-9502?t=TOK_SIGILO_9502"));
  console.log("  ✓ Minha Conta 100% blindada contra espelhamento de contato do hóspede!");

  // ── [5/6] WhatsApp (zapi-service) e Sofia IA (whatsapp-ai-service) ──
  console.log("\n[5/6] Validando WhatsApp (zapi-service) e Sofia IA sob nfHideFromGuest...");
  const resPrivacyOnlyNf = {
    ...db.reservations[1],
    hideFinancialForGuest: undefined,
    nfHideFromGuest: true
  };
  const recWithCo = zapi.getReservationRecipients(resPrivacyOnlyNf, db);
  assert.equal(recWithCo.requester.isDifferentFromGuest, true);
  assert.equal(recWithCo.requester.phone, "5522998000001", "Deve puxar telefone da empresa e ignorar telefone do hóspede");
  assert.equal(recWithCo.requester.email, "financeiro@acmeoffshore.com");

  const recNoCo = zapi.getReservationRecipients(resPrivacyOnlyNf, { companies: [] });
  assert.equal(recNoCo.requester.phone, "");
  const preTpl = zapi.DEFAULT_WHATSAPP_TEMPLATES.find(t => t.id === "tpl_pre_reserva");
  const preTargets = zapi.buildTemplateTargets(preTpl, recNoCo);
  assert.equal(preTargets.length, 0, "Pré-reserva sob sigilo explícito sem contato de empresa não pode cair em fallback pro hóspede");

  assert.equal(ai.isNonRequesterGuestForReservation(resPrivacyOnlyNf, "5522997000002", db), true);
  assert.equal(ai.isNonRequesterGuestForReservation(resPrivacyOnlyNf, "5522998000001", db), false);
  console.log("  ✓ WhatsApp e Sofia IA 100% blindados sob nfHideFromGuest / hideFinancialForGuest!");

  // ── [6/6] CorpFlats TV (tv-service) ──
  console.log("\n[6/6] Validando proteção de extensão de diárias na CorpFlats TV...");
  const tvSrc = fs.readFileSync(path.resolve("artifacts/api-server/tv-service.mjs"), "utf8");
  const previewIdx = tvSrc.indexOf('app.post("/api/tv/extend-preview"');
  const confirmIdx = tvSrc.indexOf('app.post("/api/tv/extend-confirm"');
  const cancelIdx = tvSrc.indexOf('app.post("/api/tv/extend-cancel"');
  const bfIdx = tvSrc.indexOf('app.post("/api/tv/breakfast-order"');
  const mbIdx = tvSrc.indexOf('app.post("/api/tv/minibar-preferences"');
  assert.ok(tvSrc.slice(previewIdx, confirmIdx).includes("isSeparateCorporateRequester"));
  assert.ok(tvSrc.slice(confirmIdx, cancelIdx).includes("isSeparateCorporateRequester"));
  assert.ok(tvSrc.slice(cancelIdx, cancelIdx + 900).includes("isSeparateCorporateRequester"));
  assert.ok(!tvSrc.slice(bfIdx, mbIdx).includes("isSeparateCorporateRequester"));
  assert.ok(!tvSrc.slice(mbIdx, mbIdx + 900).includes("isSeparateCorporateRequester"));
  console.log("  ✓ CorpFlats TV validada!");

  console.log("\n================================================================================");
  console.log("   SUCESSO TOTAL: 6/6 suítes de Sigilo Tarifário passaram 100%!                 ");
  console.log("================================================================================\n");
} catch (err) {
  console.error("\n❌ FALHA NO TESTE DE SIGILO TARIFÁRIO:", err);
  process.exitCode = 1;
} finally {
  try { httpServer.close(); } catch {}
  try { fs.unlinkSync(tmpDbFile); } catch {}
  try { fs.unlinkSync(tmpAuditFile); } catch {}
  process.exit(process.exitCode || 0);
}
