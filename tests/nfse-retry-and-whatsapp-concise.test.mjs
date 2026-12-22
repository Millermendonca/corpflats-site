/**
 * Punctual Dedicated Automated Test: NFS-e Retry Queue Integrity & Concise WhatsApp Fiscal Assistant
 * Covers exact regression scenarios from CF-495684, RES-116-1167, and RES-313-1150.
 * Execution: node --test tests/nfse-retry-and-whatsapp-concise.test.mjs
 */

delete process.env.DATABASE_URL;
process.env.NODE_ENV = "test";
process.env.PORT = "0";

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const prodDbPath = path.resolve(__dirname, "..", "data", "database.json");

function sha256File(filePath) {
  return crypto.createHash("sha256").update(fs.readFileSync(filePath)).digest("hex");
}

const initialProdHash = sha256File(prodDbPath);
const initialProdMtime = fs.statSync(prodDbPath).mtimeMs;

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "gfm-nfse-concise-"));
const tmpDbPath = path.join(tmpDir, "database.json");
fs.copyFileSync(prodDbPath, tmpDbPath);
process.env.DATA_FILE = tmpDbPath;
process.env.DATABASE_FILE = tmpDbPath;
process.env.AUDIT_LOG_FILE = path.join(tmpDir, "audit_logs.jsonl");

const {
  httpServer,
  db,
  runCheckoutAutoBillingAndNfse,
  setCheckoutAutoNfseTestHooks
} = await import("../artifacts/api-server/demo-server.mjs");
const {
  isFiscalIntentMessage,
  handleWhatsAppFiscalFlow,
  processAiInboundMessage,
  buildConferencePresentationMessage
} = await import("../artifacts/api-server/whatsapp-ai-service.mjs");

const CPF_MARCELO = "52998224725";
const CPF_ELIELTON = "11144477735";
const CNPJ_SOPETRA = "11222333000181";

let baseUrl = "";
const origDispatchWa = globalThis.dispatchNfseInvoiceWhatsApp;

test.before(async () => {
  if (!httpServer.listening) {
    await new Promise(resolve => httpServer.once("listening", resolve));
  }
  baseUrl = `http://127.0.0.1:${httpServer.address().port}`;
});

test.after(async () => {
  setCheckoutAutoNfseTestHooks(null);
  globalThis.dispatchNfseInvoiceWhatsApp = origDispatchWa;
  await new Promise(resolve => httpServer.close(resolve));
  try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) {}
  assert.equal(sha256File(prodDbPath), initialProdHash, "data/database.json must not be modified");
  assert.equal(fs.statSync(prodDbPath).mtimeMs, initialProdMtime, "data/database.json mtime must not change");
  setTimeout(() => process.exit(0), 50);
});

function resetState() {
  db.reservations = [];
  db.invoices = [];
  db.guests = [];
  db.companies = [];
  db.agencies = [];
  db.nfseRetryQueue = [];
  db.whatsappConversations = [];
  db.notifications = [];
  db.zapiConfig = {
    enabled: true,
    testModeOnly: false,
    channels: {
      ai_agent: { enabled: true, testMode: false, whitelist: [] },
      guest_schedule: { enabled: true, testMode: false, whitelist: [] }
    }
  };
  db.whatsappAiSettings = {
    enabled: true,
    mode: "autonomous",
    agentName: "Sofia",
    developerPhone: "22998505276",
    isolatedModules: { fiscalMissingDoc: true }
  };
}

test("1. CF-495684: isFiscalIntentMessage ignora nota fiscal do café da manhã / despesa de terceiro", () => {
  assert.equal(isFiscalIntentMessage("Segue nota fiscal do café da manhã."), false);
  assert.equal(isFiscalIntentMessage("Anexo nota fiscal do restaurante para reembolso"), false);
  assert.equal(isFiscalIntentMessage("Segue cupom fiscal do almoço"), false);
  assert.equal(isFiscalIntentMessage("Não recebi a NF, poderia me enviar por favor?"), true);
  assert.equal(isFiscalIntentMessage("Quero a nota fiscal da minha hospedagem"), true);
});

test("2. CF-495684: conversa pausada (aiPaused=true) ou resposta de chave PIX não dispara assistente fiscal", async () => {
  resetState();
  db.guests.push({
    id: 5001,
    fullName: "Dr. Marcelo Quintanilha",
    documentNumber: CPF_MARCELO,
    email: "marcelo@teste.com",
    phone: "21988883657"
  });
  db.reservations.push({
    id: 1246,
    code: "CF-495684",
    flatNumber: "408",
    guestId: 5001,
    guestName: "Dr. Marcelo Quintanilha",
    guestPhone: "21988883657",
    guestDocument: CPF_MARCELO,
    guestEmail: "marcelo@teste.com",
    checkinDate: "2026-12-21",
    checkoutDate: "2026-12-22",
    totalAmount: 252,
    paidAmount: 252,
    paymentStatus: "pago_total",
    status: "hospedado"
  });

  const sent = [];
  const conv = {
    id: "conv_marcelo",
    phone: "5521988883657",
    name: "Dr. Marcelo",
    aiPaused: true,
    messages: [
      { fromMe: true, text: "Bom dia, qual chave pix?", timestamp: new Date().toISOString() }
    ]
  };
  db.whatsappConversations.push(conv);

  // 2A. Mensagem sobre nota do café da manhã em conversa pausada -> 0 respostas
  const r1 = await processAiInboundMessage({
    db,
    incomingInfo: { text: "Segue nota fiscal do café da manhã.", senderName: "Dr. Marcelo", fromMe: false, isGroup: false },
    cleanTarget: "5521988883657",
    sendZapiMessage: async (_cfg, payload) => { sent.push(payload); return { success: true }; },
    appendMessageFn: () => {},
    saveDatabase: () => {},
    createNotification: () => {}
  });
  assert.equal(r1.skipped, true);
  assert.equal(sent.length, 0);

  // 2B. Mesmo se tivesse estado scheduled_for_checkout, responder "CPF ..." à pergunta "qual chave pix?" NÃO dispara
  conv.fiscalConferenceState = {
    status: "scheduled_for_checkout",
    reservationId: 1246,
    reservationCode: "CF-495684",
    tomadorCpfCnpj: CPF_MARCELO,
    tomadorNome: "Dr. Marcelo Quintanilha",
    valorServico: 252
  };
  const r2 = await handleWhatsAppFiscalFlow({
    db,
    cleanTarget: "5521988883657",
    messageText: `CPF ${CPF_MARCELO}`,
    senderName: "Dr. Marcelo",
    conv,
    sendZapiMessage: async (_cfg, payload) => { sent.push(payload); return { success: true }; },
    appendMessageFn: () => {},
    saveDatabase: () => {},
    createNotification: () => {}
  });
  assert.equal(r2.handled, false);
  assert.equal(sent.length, 0);
});

test("3. CF-495684: nota antiga de outro mês (mesmo CPF + R$ 252) NÃO apaga nova reserva da fila de retentativa", async () => {
  resetState();
  db.invoices.push({
    id: 41,
    numeroNfse: "41",
    status: "autorizada",
    reservationId: 904,
    reservationCode: "CF-OLD-904",
    tomadorNome: "Dr. Marcelo Quintanilha",
    tomadorCpfCnpj: CPF_MARCELO,
    valorServico: 252,
    dataEmissao: "2026-11-23T12:00:00Z"
  });
  db.reservations.push({
    id: 1246,
    code: "CF-495684",
    flatNumber: "408",
    guestName: "Dr. Marcelo Quintanilha",
    guestDocument: CPF_MARCELO,
    checkinDate: "2026-12-21",
    checkoutDate: "2026-12-22",
    totalAmount: 252,
    status: "completed",
    checkoutDone: true
  });
  db.nfseRetryQueue.push({
    id: "nfse_retry_marcelo_new",
    engine: "padrao_nacional",
    status: "pending",
    attempts: 1,
    maxAttempts: 24,
    createdAt: new Date().toISOString(),
    payload: {
      reservationId: 1246,
      reservationCode: "CF-495684",
      tomadorNome: "Dr. Marcelo Quintanilha",
      tomadorCpfCnpj: CPF_MARCELO,
      valorServico: 252,
      flatNumber: "408"
    }
  });

  // Simula GET /api/nfse/invoices (chama getFiscalData) e reprocessamento do item da fila
  const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: "admin", password: "admin123" })
  });
  const cookie = (loginRes.headers.get("set-cookie") || "").split(";")[0];

  const invRes = await fetch(`${baseUrl}/api/nfse/invoices`, { headers: { Cookie: cookie } });
  assert.equal(invRes.status, 200);
  assert.equal(db.nfseRetryQueue.length, 1, "Item da nova reserva CF-495684 deve permanecer intacto na fila");

  // Reprocessar o item deve emitir NOVA nota para CF-495684 (não devolver a nota 41 antiga!)
  const retryRes = await fetch(`${baseUrl}/api/nfse/retry-queue/nfse_retry_marcelo_new/retry`, {
    method: "POST",
    headers: { Cookie: cookie }
  });
  assert.equal(retryRes.status, 200);
  const retryData = await retryRes.json();
  assert.equal(retryData.success, true);
  assert.notEqual(String(retryData.invoice.numeroNfse), "41", "Não deve reutilizar NFS-e antiga de outra reserva");
  assert.equal(retryData.invoice.reservationCode, "CF-495684");
  assert.equal(db.nfseRetryQueue.length, 0);
});

test("4. RES-116-1167: troca de PF para PJ limpa/atualiza item antigo na fila e reprocessa com CNPJ (nunca emite PF antigo)", async () => {
  resetState();
  db.companies.push({
    id: 88,
    corporateName: "Sopetra Rolamentos e Pecas LTDA",
    cnpj: CNPJ_SOPETRA,
    financialEmail: "rh@sopetra.com.br",
    address: "Rua Lopes Chaves",
    number: "137",
    neighborhood: "Barra Funda",
    cep: "01154010",
    city: "São Paulo",
    state: "SP",
    ibgeCode: "3550308"
  });
  db.reservations.push({
    id: 1167,
    code: "RES-116-1167",
    flatNumber: "116",
    guestName: "Elielton Oliveira de Almeida",
    guestPhone: "27998686607",
    guestDocument: CPF_ELIELTON,
    companyId: 88,
    companyCnpj: CNPJ_SOPETRA,
    companyName: "Sopetra Rolamentos e Pecas LTDA",
    invoiceRecipientType: "company",
    nfHideFromGuest: true,
    checkinDate: "2026-12-15",
    checkoutDate: "2026-12-17",
    totalAmount: 480,
    paidAmount: 480,
    paymentStatus: "pago_total",
    status: "completed",
    checkoutDone: true,
    confirmedFiscalData: {
      invoiceRecipientType: "company",
      tomadorNome: "Sopetra Rolamentos e Pecas LTDA",
      tomadorCpfCnpj: CNPJ_SOPETRA,
      tomadorEmail: "rh@sopetra.com.br",
      updatedAt: new Date(Date.now() + 60000).toISOString()
    }
  });

  // Simula o item corrompido que existia em produção: invoiceRecipientType="company" mas tomadorCpfCnpj ainda PF!
  db.nfseRetryQueue.push({
    id: "nfse_retry_stale_pf",
    engine: "padrao_nacional",
    status: "pending",
    attempts: 14,
    maxAttempts: 24,
    createdAt: new Date(Date.now() - 3600000).toISOString(),
    payload: {
      reservationId: 1167,
      reservationCode: "RES-116-1167",
      invoiceRecipientType: "company",
      tomadorNome: "Elielton Oliveira de Almeida",
      tomadorCpfCnpj: CPF_ELIELTON,
      tomadorEmail: "rh@sopetra.com.br",
      valorServico: 480,
      flatNumber: "116"
    }
  });

  const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: "admin", password: "admin123" })
  });
  const cookie = (loginRes.headers.get("set-cookie") || "").split(";")[0];

  const retryRes = await fetch(`${baseUrl}/api/nfse/retry-queue/nfse_retry_stale_pf/retry`, {
    method: "POST",
    headers: { Cookie: cookie }
  });
  assert.equal(retryRes.status, 200);
  const retryData = await retryRes.json();
  assert.equal(retryData.success, true);
  assert.equal(retryData.invoice.tomadorCpfCnpj, CNPJ_SOPETRA, "Retry deve sincronizar e emitir no CNPJ da empresa, nunca no CPF antigo");
  assert.match(retryData.invoice.tomadorNome, /Sopetra/i);
});

test("5. Paula (RES-313-1150): quando PDF + legenda já foi enviado via Z-API, NÃO dispara segunda mensagem duplicada", async () => {
  resetState();
  db.reservations.push({
    id: 1150,
    code: "RES-313-1150",
    flatNumber: "313",
    guestName: "Paula Linhares",
    guestPhone: "22998227751",
    guestDocument: CPF_MARCELO,
    guestEmail: "paula@teste.com",
    checkinDate: "2026-12-18",
    checkoutDate: "2026-12-21",
    totalAmount: 880,
    paidAmount: 880,
    paymentStatus: "pago_total",
    status: "completed",
    checkoutDone: true
  });

  let pdfHelperCalls = 0;
  globalThis.dispatchNfseInvoiceWhatsApp = async (inv) => {
    pdfHelperCalls++;
    return {
      success: true,
      sent: true,
      deliveredViaZapi: true,
      pdfSent: true,
      captionText: `Olá, *Paula*! Segue sua *NFS-e Nº ${inv.numeroNfse}* (Flat 313) — *R$ 880,00*. 🧾`
    };
  };

  const extraTextReplies = [];
  const res = await handleWhatsAppFiscalFlow({
    db,
    cleanTarget: "5522998227751",
    messageText: "QUERO A NOTA FISCAL, POR FAVOR",
    senderName: "Paula Linhares",
    sendZapiMessage: async (_cfg, payload) => { extraTextReplies.push(payload); return { success: true }; },
    appendMessageFn: () => {},
    saveDatabase: () => {},
    createNotification: () => {}
  });

  assert.equal(res.handled, true);
  assert.equal(res.action, "emitted_nfse");
  assert.equal(pdfHelperCalls, 1, "Deve chamar o disparo oficial do PDF 1 vez");
  assert.equal(extraTextReplies.length, 0, "NÃO deve enviar segunda mensagem duplicada quando o PDF+legenda já foi entregue via Z-API");
  assert.equal(res.skippedDuplicateText, true);
});

test("6. Mensagens enxutas e sem Markdown quebrado (**) na conferência fiscal", () => {
  const msg = buildConferencePresentationMessage({
    tomadorNome: "Sopetra Rolamentos e Pecas LTDA",
    tomadorCpfCnpj: CNPJ_SOPETRA,
    tomadorEmail: "rh@sopetra.com.br",
    flatNumber: "116",
    descricaoServico:
      "Nota relativa à hospedagem de Elielton Oliveira de Almeida, no Flat 116.\n" +
      "Local: CorpFlats.\n" +
      "Rua Conselheiro Otaviano, 209 - Centro, Campos dos Goytacazes - RJ (Soho Resindence Service)\n" +
      "Quantidade de diárias: 2\n" +
      "Check-in: 2026-12-15\n" +
      "Check-out: 2026-12-17",
    valorServico: 480
  }, { isCheckedOut: true });

  assert.ok(!msg.includes("**"), "Não deve conter duplo asterisco Markdown quebrado no WhatsApp");
  assert.ok(!msg.includes("Conselheiro Otaviano"), "Não deve poluir o WhatsApp com endereço fixo do prédio");
  assert.ok(!msg.includes("Resindence"), "Não deve conter typo Resindence");
  assert.ok(msg.length < 360, `Mensagem de conferência deve ser curta e objetiva (atual: ${msg.length} chars)`);
});
