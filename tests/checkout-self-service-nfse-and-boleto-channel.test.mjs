process.env.NODE_ENV = "test";
process.env.PORT = "0";

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  httpServer,
  db,
  setCheckoutAutoNfseTestHooks
} from "../artifacts/api-server/demo-server.mjs";
import { evaluateZapiChannelPolicy } from "../artifacts/api-server/zapi-service.mjs";

const CPF_VALID = "52998224725";
const CNPJ_VALID = "11222333000181";

let baseUrl = "";
let emittedWaCalls = [];
let emittedEmailCalls = [];
const origGlobalDispatchNfseWa = globalThis.dispatchNfseInvoiceWhatsApp;

function resetState() {
  emittedWaCalls = [];
  emittedEmailCalls = [];
  db.reservations = [];
  db.invoices = [];
  db.guests = [];
  db.companies = [];
  db.agencies = [];
  db.boletos = [];
  db.cleaningRequests = [];
  db.whatsappConversations = [];
  db.notifications = [];
  db.nfseRetryQueue = [];
  db.flats = [
    { id: 101, number: "509", isOccupied: true },
    { id: 102, number: "604", isOccupied: true }
  ];
  db.nfseConfig = {
    padrao: "nacional_adn",
    cnpjPrestador: "47.964.813/0001-65",
    inscricaoMunicipal: "142591",
    razaoSocial: "Rental Miller's LTDA",
    nomeFantasia: "CorpFlats",
    codigoMunicipio: "3301009",
    regimeTributario: "simples_nacional",
    aliquotaIss: 2.0,
    ambiente: "homologacao",
    autoEmitOnCheckout: true,
    channelRules: {
      direct: true,
      site: true,
      whatsapp: true,
      b2b: true,
      booking: false,
      airbnb: false,
      autoCheckout: true
    }
  };
  db.zapiConfig = {
    enabled: true,
    testModeOnly: true,
    channels: {
      guest_schedule: {
        id: "guest_schedule",
        name: "Régua de Envios de Hóspedes",
        enabled: true,
        testMode: true,
        redirectToWhitelistOnTest: false,
        whitelist: ["22998505276"],
        blacklist: []
      },
      ai_agent: {
        id: "ai_agent",
        name: "Agente IA Sofia & Assistente Fiscal",
        enabled: false,
        testMode: true,
        redirectToWhitelistOnTest: false,
        whitelist: ["22998505276"],
        blacklist: []
      }
    }
  };
  globalThis.dispatchNfseInvoiceWhatsApp = async (inv, opts) => {
    emittedWaCalls.push({ inv, opts });
    return {
      success: true,
      sent: true,
      pdfSent: true,
      phone: opts?.phone || opts?.phones?.[0]?.phone || inv?.tomadorTelefone || ""
    };
  };
  setCheckoutAutoNfseTestHooks({
    sendEmailAsync: (payload) => {
      emittedEmailCalls.push(payload);
      return { id: `mail_${emittedEmailCalls.length}`, status: "sent" };
    },
    dispatchNfseWhatsapp: async (inv, opts) => {
      emittedWaCalls.push({ inv, opts });
      return {
        success: true,
        sent: true,
        pdfSent: true,
        phone: opts?.phone || opts?.phones?.[0]?.phone || inv?.tomadorTelefone || ""
      };
    }
  });
}

test.before(async () => {
  if (!httpServer.listening) {
    await new Promise((resolve) => httpServer.once("listening", resolve));
  }
  const addr = httpServer.address();
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

test.after(async () => {
  setCheckoutAutoNfseTestHooks(null);
  globalThis.dispatchNfseInvoiceWhatsApp = origGlobalDispatchNfseWa;
  await new Promise((resolve) => httpServer.close(resolve));
  setTimeout(() => process.exit(0), 50);
});

test("1. Boleto faturado desvinculado do canal ai_agent (Sofia pausada não bloqueia) e bypass de modo teste ativo", () => {
  resetState();

  // IA Sofia está PAUSADA (channels.ai_agent.enabled === false)
  // Canal guest_schedule está ATIVO (em modo teste, destinatário fora da whitelist)
  const policyResult = evaluateZapiChannelPolicy(db.zapiConfig, {
    phone: "5522999112233",
    channelId: "guest_schedule",
    recipientRole: "company",
    triggerEvent: "boleto_faturado_whatsapp",
    bypassTestMode: false,
    db
  });
  assert.equal(policyResult.allowed, true, "Boleto faturado no canal guest_schedule deve passar mesmo com Sofia pausada e guest_schedule em modo teste");
  assert.equal(policyResult.channelId, "guest_schedule");

  const reminderPolicy = evaluateZapiChannelPolicy(db.zapiConfig, {
    phone: "5522999112233",
    channelId: "guest_schedule",
    recipientRole: "company",
    triggerEvent: "boleto_reminder_whatsapp",
    bypassTestMode: false,
    db
  });
  assert.equal(reminderPolicy.allowed, true, "Lembrete de boleto no canal guest_schedule também deve passar no modo teste");

  // Garante que dispatchFaturadoBillingPackage no servidor usa channelId: "guest_schedule" e não "ai_agent"
  const src = fs.readFileSync(path.join(process.cwd(), "artifacts/api-server/demo-server.mjs"), "utf8");
  const startIdx = src.indexOf("async function dispatchFaturadoBillingPackage(");
  const endIdx = src.indexOf("async function emitCheckoutFaturadoPackage(", startIdx);
  assert.ok(startIdx > 0 && endIdx > startIdx);
  const fnBody = src.slice(startIdx, endIdx);
  assert.equal(fnBody.includes('channelId: "ai_agent"'), false, "dispatchFaturadoBillingPackage não deve usar channelId ai_agent");
  assert.equal(fnBody.includes('channelId: "guest_schedule"'), true, "dispatchFaturadoBillingPackage deve usar channelId guest_schedule");
});

test("2. Autoatendimento NFS-e no check-out (CPF): detecta ausência no CRM, salva no CRM, emite, dispara WhatsApp e respeita checkbox de auto-emissão", async () => {
  resetState();

  db.guests.push({
    id: 501,
    fullName: "Maria Fernanda Costa",
    name: "Maria Fernanda Costa",
    documentNumber: "",
    cpf: "",
    email: "maria@cliente.com",
    phone: "22999887766",
    autoEmitInvoice: false
  });
  db.reservations.push({
    id: 7001,
    code: "RES-CO-CPF-01",
    flatId: 101,
    flatNumber: "509",
    channel: "booking",
    status: "completed",
    checkoutDone: true,
    actualCheckoutAt: new Date().toISOString(),
    paymentStatus: "pago",
    totalAmount: 420,
    paidAmount: 420,
    checkinDate: "2026-12-07",
    checkoutDate: "2026-12-09",
    guestId: 501,
    guestName: "Maria Fernanda Costa",
    guestPhone: "22999887766",
    guestEmail: "maria@cliente.com",
    autoEmitInvoice: false
  });

  // 2A. Contexto inicial mostra CPF ausente no CRM
  const ctxRes = await fetch(`${baseUrl}/api/public/checkout/nfse-context?code=RES-CO-CPF-01`);
  assert.equal(ctxRes.status, 200);
  const ctx = await ctxRes.json();
  assert.equal(ctx.eligible, true);
  assert.equal(ctx.canEmitNow, true);
  assert.equal(ctx.cpfProfile.hasValidCpf, false);
  assert.equal(ctx.cnpjProfile.hasValidCnpj, false);
  assert.equal(ctx.autoEmitInvoice, false);
  assert.equal(ctx.existingInvoice, null);

  // 2B. CPF inválido é rejeitado com 400
  const badRes = await fetch(`${baseUrl}/api/public/checkout/request-nfse`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      code: "RES-CO-CPF-01",
      recipientType: "guest",
      cpf: "11111111111",
      fullName: "Maria Fernanda Costa"
    })
  });
  assert.equal(badRes.status, 400);

  // 2C. Emite com CPF válido -> salva no CRM, emite NFS-e, dispara WhatsApp e NÃO ativa autoEmitInvoice sozinho
  const emitRes = await fetch(`${baseUrl}/api/public/checkout/request-nfse`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      code: "RES-CO-CPF-01",
      recipientType: "guest",
      cpf: CPF_VALID,
      fullName: "Maria Fernanda Costa",
      email: "maria.nf@cliente.com"
    })
  });
  assert.equal(emitRes.status, 200);
  const emitted = await emitRes.json();
  assert.equal(emitted.success, true);
  assert.equal(emitted.alreadyEmitted, false);
  assert.equal(emitted.crmSaved, true);
  assert.equal(emitted.whatsappSent, true);
  assert.equal(emitted.autoEmitInvoice, false, "Não deve forçar autoEmitInvoice=true antes de o hóspede marcar a caixinha");
  assert.ok(emitted.invoice?.numeroNfse);
  assert.ok(emitted.invoice?.pdfUrl.startsWith("/api/nfse/pdf/"));
  assert.ok(emitted.invoice?.danfseUrl.startsWith("/api/nfse/danfse/"));

  // Verifica CRM salvo
  const savedGuest = db.guests.find(g => g.id === 501);
  assert.equal(savedGuest.documentNumber, CPF_VALID);
  assert.equal(savedGuest.cpf, CPF_VALID);
  assert.equal(savedGuest.email, "maria.nf@cliente.com");
  assert.equal(savedGuest.preferredInvoiceRecipient, "guest");
  assert.equal(savedGuest.autoEmitInvoice, false);
  assert.equal(emittedWaCalls.length, 1, "Deve disparar 1 envio automático no WhatsApp");

  // 2D. Idempotência: segunda tentativa retorna alreadyEmitted sem duplicar
  const dupRes = await fetch(`${baseUrl}/api/public/checkout/request-nfse`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      code: "RES-CO-CPF-01",
      recipientType: "guest",
      cpf: CPF_VALID
    })
  });
  assert.equal(dupRes.status, 200);
  const dupBody = await dupRes.json();
  assert.equal(dupBody.alreadyEmitted, true);
  assert.equal(dupBody.invoice.numeroNfse, emitted.invoice.numeroNfse);
  assert.equal(db.invoices.length, 1, "Nunca deve emitir nota duplicada");
});

test("3. Autoatendimento NFS-e no check-out (CNPJ): cria empresa no CRM, vincula ao hóspede, emite e ativa caixinha de auto-emissão futura", async () => {
  resetState();

  db.guests.push({
    id: 601,
    fullName: "Carlos Eduardo Lima",
    name: "Carlos Eduardo Lima",
    documentNumber: CPF_VALID,
    cpf: CPF_VALID,
    email: "carlos@empresa.com",
    phone: "22998881122",
    autoEmitInvoice: false
  });
  db.reservations.push(
    {
      id: 8001,
      code: "RES-CO-CNPJ-01",
      flatId: 102,
      flatNumber: "604",
      channel: "airbnb",
      status: "completed",
      checkoutDone: true,
      actualCheckoutAt: new Date().toISOString(),
      paymentStatus: "pago",
      totalAmount: 780,
      paidAmount: 780,
      checkinDate: "2026-12-06",
      checkoutDate: "2026-12-09",
      guestId: 601,
      guestName: "Carlos Eduardo Lima",
      guestPhone: "22998881122",
      guestEmail: "carlos@empresa.com",
      autoEmitInvoice: false
    },
    {
      id: 8002,
      code: "RES-CO-CNPJ-FUTURA",
      flatId: 102,
      flatNumber: "604",
      channel: "airbnb",
      status: "confirmada",
      paymentStatus: "pago",
      totalAmount: 500,
      paidAmount: 500,
      checkinDate: "2026-12-20",
      checkoutDate: "2026-12-22",
      guestId: 601,
      guestName: "Carlos Eduardo Lima",
      guestPhone: "22998881122",
      guestEmail: "carlos@empresa.com",
      autoEmitInvoice: false
    }
  );

  // 3A. Emite para CNPJ não existente no CRM ainda
  const emitRes = await fetch(`${baseUrl}/api/public/checkout/request-nfse`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      code: "RES-CO-CNPJ-01",
      recipientType: "company",
      cnpj: CNPJ_VALID,
      razaoSocial: "Horizonte Engenharia Ltda",
      email: "fiscal@horizonte.com.br"
    })
  });
  assert.equal(emitRes.status, 200);
  const emitData = await emitRes.json();
  assert.equal(emitData.success, true);
  assert.equal(emitData.whatsappSent, true);
  assert.equal(emitData.invoice.tomadorCpfCnpj, CNPJ_VALID);
  assert.equal(emitData.autoEmitInvoice, false);

  // Verifica empresa criada no CRM e vinculada ao hóspede
  const savedComp = db.companies.find(c => String(c.cnpj || "").replace(/\D/g, "") === CNPJ_VALID);
  assert.ok(savedComp, "Empresa deve ser criada em db.companies");
  const savedGuest = db.guests.find(g => g.id === 601);
  assert.equal(savedGuest.companyId, savedComp.id);
  assert.equal(savedGuest.companyCnpj, CNPJ_VALID);
  assert.equal(savedGuest.preferredInvoiceRecipient, "company");

  // 3B. Na próxima reserva desse hóspede, nfse-context já detecta o CNPJ salvo no CRM!
  const nextCtxRes = await fetch(`${baseUrl}/api/public/checkout/nfse-context?code=RES-CO-CNPJ-FUTURA`);
  const nextCtx = await nextCtxRes.json();
  assert.equal(nextCtx.cnpjProfile.hasValidCnpj, true);
  assert.equal(nextCtx.cnpjProfile.cnpj, CNPJ_VALID);
  assert.equal(nextCtx.preferredRecipientType, "company");

  // 3C. Hóspede marca a checkbox de auto-emissão para futuras hospedagens
  const toggleOn = await fetch(`${baseUrl}/api/public/checkout/nfse-auto-emit`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      code: "RES-CO-CNPJ-01",
      autoEmitInvoice: true,
      recipientType: "company"
    })
  });
  assert.equal(toggleOn.status, 200);
  const toggleOnBody = await toggleOn.json();
  assert.equal(toggleOnBody.autoEmitInvoice, true);
  assert.equal(savedGuest.autoEmitInvoice, true);
  assert.equal(db.reservations.find(r => r.id === 8002).autoEmitInvoice, true, "Reserva futura do hóspede deve herdar autoEmitInvoice=true");

  // 3D. Hóspede desmarca a checkbox
  const toggleOff = await fetch(`${baseUrl}/api/public/checkout/nfse-auto-emit`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      code: "RES-CO-CNPJ-01",
      autoEmitInvoice: false
    })
  });
  assert.equal(toggleOff.status, 200);
  assert.equal(savedGuest.autoEmitInvoice, false);
  assert.equal(db.reservations.find(r => r.id === 8002).autoEmitInvoice, false);
});

test("4. Privacidade B2B / sigilo tarifário: bloqueia autoatendimento de NFS-e sem vazar dados", async () => {
  resetState();

  db.reservations.push({
    id: 9001,
    code: "B2B-PRIV-01",
    flatId: 101,
    flatNumber: "509",
    channel: "b2b",
    isB2b: true,
    nfHideFromGuest: true,
    status: "completed",
    checkoutDone: true,
    totalAmount: 1500,
    guestName: "Viajante Corporativo",
    guestDocument: CPF_VALID,
    companyName: "Empresa Sigilosa S/A",
    companyCnpj: CNPJ_VALID
  });

  const ctxRes = await fetch(`${baseUrl}/api/public/checkout/nfse-context?code=B2B-PRIV-01`);
  assert.equal(ctxRes.status, 200);
  const ctx = await ctxRes.json();
  assert.equal(ctx.eligible, false);
  assert.equal(ctx.hiddenByPrivacy, true);
  assert.equal(ctx.cpfProfile, undefined);
  assert.equal(ctx.cnpjProfile, undefined);
  assert.equal(ctx.accommodationAmount, undefined);

  const reqRes = await fetch(`${baseUrl}/api/public/checkout/request-nfse`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code: "B2B-PRIV-01", recipientType: "guest", cpf: CPF_VALID })
  });
  assert.equal(reqRes.status, 403);
});
