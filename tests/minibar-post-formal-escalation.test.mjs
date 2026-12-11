/**
 * Teste pontual — Motor Automático de Escalonamento Pós-Notificação Formal (Frigobar)
 * Cobre exclusivamente os fluxos implementados nesta demanda (zero disparo externo real).
 */
process.env.NODE_ENV = "test";
process.env.PORT = "0";

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const DB_JSON_PATH = path.resolve(process.cwd(), "data", "database.json");
const originalDbJson = fs.existsSync(DB_JSON_PATH) ? fs.readFileSync(DB_JSON_PATH, "utf8") : null;
const LEGAL_PDF_DIR = path.resolve(process.cwd(), "artifacts", "api-server", "secure_uploads", "minibar_legal");
const pdfsBefore = new Set(fs.existsSync(LEGAL_PDF_DIR) ? fs.readdirSync(LEGAL_PDF_DIR) : []);

const serverMod = await import("../artifacts/api-server/demo-server.mjs");
const {
  app,
  db,
  setMinibarTestHooks,
  processMinibarPostFormalEscalations,
  checkGuestMinibarRestriction,
  applyMinibarRestrictionHoldIfNeeded,
  settleMinibarOrder,
  buildReservationMinibarStatement
} = serverMod;

const {
  isValidRealCpfCnpj,
  computeMinibarLateCharges,
  generateMinibarLegalDossierPdf,
  generateMinibarClearanceLetterPdf
} = await import("../artifacts/api-server/minibar-escalation-service.mjs");

const agentMod = await import("../artifacts/api-server/agent-architecture.mjs");
const { ALL_AGENT_TOOLS, gerarLinkReservaTool } = agentMod;

// Servidor HTTP efêmero local para testar os endpoints HTTP
const srv = await new Promise((resolve) => {
  const s = app.listen(0, "127.0.0.1", () => resolve(s));
});
const baseUrl = `http://127.0.0.1:${srv.address().port}`;

async function apiJson(method, path, body = null) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

function seedOverdueFormalMinibarReservation({
  code,
  flatNumber = "211",
  guestName = "Carlos Inadimplente",
  guestPhone = "5522999887766",
  guestEmail = "carlos.teste@example.com",
  guestDocument = "52998224725", // CPF matematicamente válido
  amount = 60.0,
  formalSentIso = new Date(Date.now() - 72 * 3600 * 1000).toISOString(),
  checkoutDaysAgo = 25, // > 15d lookbackDays para testar retroativos!
  isCorporate = false
}) {
  const checkoutDate = new Date(Date.now() - checkoutDaysAgo * 86400000).toISOString().slice(0, 10);
  const checkinDate = new Date(Date.now() - (checkoutDaysAgo + 2) * 86400000).toISOString().slice(0, 10);
  const nextResId = (db.reservations || []).reduce((m, r) => Math.max(m, Number(r?.id) || 0), 50000) + 1;
  const resObj = {
    id: nextResId,
    code,
    flatId: 4,
    flatNumber,
    guestName,
    guestPhone,
    guestEmail,
    guestDocument,
    checkinDate,
    checkoutDate,
    status: "checked_out",
    checkoutDone: true,
    actualCheckoutAt: `${checkoutDate}T11:30:00.000Z`,
    finalMinibarInspectionAt: `${checkoutDate}T12:15:00.000Z`,
    channel: isCorporate ? "corporativo" : "direta",
    requesterType: isCorporate ? "company" : "guest",
    companyName: isCorporate ? "Empresa Parceira Teste LTDA" : "",
    requesterInfo: isCorporate
      ? { name: "Ana RH", email: "rh@empresaparceira.com.br", phone: "5522998881122" }
      : undefined,
    minibarReminderState: {
      "1": {
        reminderCount: 7,
        lastSentDate: formalSentIso.slice(0, 10),
        lastSentAt: formalSentIso,
        formalNoticeSentAt: formalSentIso,
        paused: false,
        history: [
          {
            step: 7,
            stepNumber: 7,
            type: "formal_notice",
            formalNotice: true,
            date: formalSentIso.slice(0, 10),
            sentAt: formalSentIso,
            amount,
            whatsappSent: true,
            emailSent: true
          }
        ]
      }
    }
  };
  db.reservations.push(resObj);
  const launchOrd = {
    id: `ORD-MB-LANC-${code}`,
    reservationId: nextResId,
    reservationCode: code,
    flatNumber,
    guestIndex: 1,
    guestName,
    guestPhone,
    guestEmail,
    guestDocument,
    source: "restocker_launch",
    paymentStatus: "pendente",
    totalAmount: amount,
    remainingAmount: amount,
    launchDate: checkoutDate,
    createdAt: `${checkoutDate}T12:15:00.000Z`,
    items: [
      {
        productId: "prod_heineken_long",
        productName: "Cerveja Heineken Long Neck 330ml",
        quantity: 3,
        unitPrice: 20.0,
        totalPrice: amount,
        remainingQuantity: 3,
        paidQuantity: 0,
        isCourtesy: false
      }
    ]
  };
  db.minibarOrders.push(launchOrd);
  db.minibarInspections.push({
    id: `INSP-${code}`,
    reservationId: nextResId,
    reservationCode: code,
    flatNumber,
    type: "checkout",
    isFinalCheckout: true,
    inspectorName: "Maria Repositora",
    inspectedAt: `${checkoutDate}T12:15:00.000Z`,
    launchDate: checkoutDate
  });
  return { resObj, launchOrd };
}

test.after(() => {
  setMinibarTestHooks(null);
  srv.close();
  // Restaura data/database.json e remove PDFs gerados apenas pelo teste
  if (originalDbJson !== null) {
    try { fs.writeFileSync(DB_JSON_PATH, originalDbJson, "utf8"); } catch (_) {}
  }
  try {
    if (fs.existsSync(LEGAL_PDF_DIR)) {
      for (const f of fs.readdirSync(LEGAL_PDF_DIR)) {
        if (!pdfsBefore.has(f)) {
          fs.unlinkSync(path.join(LEGAL_PDF_DIR, f));
        }
      }
    }
  } catch (_) {}
});

test("1. Validação estrita de CPF/CNPJ rejeita documento sintético 00000000191", () => {
  assert.equal(isValidRealCpfCnpj("00000000191"), false);
  assert.equal(isValidRealCpfCnpj("11111111111"), false);
  assert.equal(isValidRealCpfCnpj("52998224725"), true);
  assert.equal(isValidRealCpfCnpj("47964813000165"), true); // CNPJ CorpFlats
});

test("2. Trava automática pausa Etapa 1 se hóspede respondeu no WhatsApp após D+7", async () => {
  const waSent = [];
  const emailsSent = [];
  setMinibarTestHooks({
    sendZapiMessage: async (_cfg, payload) => { waSent.push(payload); return { success: true }; },
    sendEmailAsync: (payload) => { emailsSent.push(payload); return { id: "m1" }; },
    appendMessageToConversation: () => {}
  });

  const code = `RES-ESC-WA-${Date.now()}`;
  const phone = "5522991112233";
  const formalIso = new Date(Date.now() - 60 * 3600 * 1000).toISOString();
  const replyIso = new Date(Date.now() - 10 * 3600 * 1000).toISOString();

  seedOverdueFormalMinibarReservation({ code, guestPhone: phone, guestEmail: "contest@example.com", formalSentIso: formalIso });
  if (!Array.isArray(db.whatsappConversations)) db.whatsappConversations = [];
  db.whatsappConversations.push({
    phone,
    messages: [{ fromMe: false, text: "Já paguei ontem, vou mandar o comprovante", timestamp: replyIso }]
  });

  const now11h = new Date();
  now11h.setHours(14, 0, 0, 0);
  const out = await processMinibarPostFormalEscalations({
    force: false,
    targetReservationCode: code,
    nowOverride: now11h
  });

  assert.equal(out.contestationPausedCount, 1);
  assert.equal(out.stage1Count, 0);
  const resObj = db.reservations.find(r => r.code === code);
  assert.equal(resObj.minibarReminderState["1"].escalation.stage, 0);
  assert.equal(resObj.minibarReminderState["1"].escalation.contestationHold.active, true);
  assert.ok(waSent.some(m => m.triggerEvent === "minibar_escalation_contestation_hold"));
});

test("3. Ciclo completo: Retroativo >15d -> Etapa 1 (Restrição + Encargos + Corp Discreto) -> Bloqueio nos 4 Canais -> Etapa 2 (Boleto Inter + Dossiê PDF) -> Quitação & Reabilitação Total", async () => {
  const waSent = [];
  const emailsSent = [];
  const issuedBoletos = [];
  const cancelledBoletos = [];

  setMinibarTestHooks({
    sendZapiMessage: async (_cfg, payload) => { waSent.push(payload); return { success: true }; },
    sendEmailAsync: (payload) => { emailsSent.push(payload); return { id: `em_${emailsSent.length}` }; },
    appendMessageToConversation: () => {},
    issueInterBoleto: async (params) => {
      issuedBoletos.push(params);
      return {
        seuNumero: params.seuNumero,
        nossoNumero: "0099887766",
        codigoSolicitacao: "SOL-INTER-TEST-01",
        linhaDigitavel: "07790.00116 12000.000018 09988.776601 1 99990000006122",
        codigoBarras: "07791999900000061220001112000000010998877660",
        pixCopiaECola: "00020126580014br.gov.bcb.pix0136inter-bolepix-test"
      };
    },
    cancelInterBoleto: async (bol, reason) => {
      cancelledBoletos.push({ boletoId: bol.id, code: bol.code, reason });
      return { cancelled: true, remoteCancelled: true };
    },
    generateBoletoPdfBuffer: async () => Buffer.from("%PDF-1.4\n%fake-boleto\n")
  });

  db.minibarSettings.escalationLegalEmails = "juridico@corpflats.com.br, cobranca@corpflats.com.br";
  const code = `RES-ESC-FULL-${Date.now()}`;
  const cpf = "52998224725";
  const phone = "5522997776655";
  const email = "devedor.ciclo@example.com";

  // 25 dias atrás (> 15d lookbackDays) e formal enviado há 72h (> 48h)
  const formalIso = new Date(Date.now() - 72 * 3600 * 1000).toISOString();
  const { resObj } = seedOverdueFormalMinibarReservation({
    code,
    guestName: "Roberto Ciclo Completo",
    guestPhone: phone,
    guestEmail: email,
    guestDocument: cpf,
    amount: 100.0,
    formalSentIso: formalIso,
    checkoutDaysAgo: 25,
    isCorporate: true
  });

  // 3A. ETAPA 1 automática (mesmo sendo retroativo de 25 dias, entra na Etapa 1 e NUNCA pula direto pra 2)
  const dayStage1 = new Date();
  dayStage1.setHours(14, 0, 0, 0);
  const s1Out = await processMinibarPostFormalEscalations({
    force: false,
    targetReservationCode: code,
    nowOverride: dayStage1
  });
  assert.equal(s1Out.stage1Count, 1);
  assert.equal(s1Out.stage2Count, 0);
  assert.equal(resObj.minibarReminderState["1"].escalation.stage, 1);

  // Confirma encargos moratórios (Multa 2% = R$ 2,00 + Juros 1 dia ~ R$ 0,03 = R$ 102,03)
  const stmt1 = buildReservationMinibarStatement(resObj, resObj.flatNumber);
  assert.equal(stmt1.lateChargesSummary.active, true);
  assert.ok(stmt1.totalWithLateCharges > 102.0);

  // Confirma comunicado corporativo DISCRETO (CDC/LGPD: NÃO pode conter "Heineken" ou "Cerveja")
  const corpEmail = emailsSent.find(e => e.metadata?.trigger === "minibar_escalation_stage1_corporate");
  const corpWa = waSent.find(w => w.triggerEvent === "minibar_escalation_stage1_corporate");
  assert.ok(corpEmail, "Deveria enviar e-mail corporativo discreto");
  assert.ok(corpWa, "Deveria enviar WhatsApp corporativo discreto");
  assert.equal(/heineken|cerveja/i.test(corpEmail.bodyHtml), false, "Comunicado corporativo não pode expor produtos individuais");
  assert.equal(/heineken|cerveja/i.test(corpWa.message), false, "WA corporativo não pode expor produtos individuais");

  // 3B. BLOQUEIO INTELIGENTE NOS 4 CANAIS
  // Canal 1: Motor de Reservas Público -> HTTP 403 com link de regularização
  const directRes = await apiJson("POST", "/api/reservations/direct-booking", {
    guestName: "Roberto Ciclo Completo",
    guestPhone: phone,
    guestEmail: email,
    guestDocument: cpf,
    checkinDate: "2027-02-10",
    checkoutDate: "2027-02-12"
  });
  assert.equal(directRes.status, 403);
  assert.equal(directRes.data.code, "GUEST_MINIBAR_RESTRICTION");
  assert.ok(directRes.data.restriction?.primaryPaymentUrl?.includes(code));

  // Canal 2: IA Sofia (tool gerar_link_reserva) -> BLOQUEADO_PELA_REGRA com instrucao_para_ia + link
  const gerarTool = gerarLinkReservaTool || ALL_AGENT_TOOLS.find(t => t.name === "gerar_link_reserva");
  assert.ok(gerarTool);
  const sofiaOut = await gerarTool.execute(
    { data_checkin: "2027-02-10", data_checkout: "2027-02-12", confirmacao_hospede: false, nome_hospede: "Roberto Ciclo Completo" },
    { telefone_remetente: phone, runtime: { db } }
  );
  assert.equal(sofiaOut.status, "BLOQUEADO_PELA_REGRA");
  assert.equal(sofiaOut.codigo_regra_bloqueio, "RESTRICAO_CADASTRAL_FRIGOBAR");
  assert.ok(sofiaOut.instrucao_para_ia.includes(code));

  // Canal 3: PMS -> HTTP 409 sem override
  const pmsRes = await apiJson("POST", "/api/pms/reservations", {
    flatId: 4,
    guestName: "Roberto Ciclo Completo",
    guestPhone: phone,
    guestEmail: email,
    guestDocument: cpf,
    checkinDate: "2027-02-15",
    checkoutDate: "2027-02-17"
  });
  assert.equal(pmsRes.status, 409);
  assert.equal(pmsRes.data.code, "GUEST_MINIBAR_RESTRICTION_OVERRIDE_REQUIRED");

  // Canal 4: Reserva OTA/B2B -> Retém senha da porta automaticamente no portal
  const otaResCode = `RES-OTA-HOLD-${Date.now()}`;
  const otaRes = {
    id: 987654,
    code: otaResCode,
    flatId: 5,
    flatNumber: "212",
    guestName: "Roberto Ciclo Completo",
    guestPhone: phone,
    guestEmail: email,
    guestDocument: cpf,
    channel: "booking",
    status: "in_house",
    paymentStatus: "pago_total",
    checkinDate: new Date().toISOString().slice(0, 10),
    checkoutDate: new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10),
    doorPassword: "9988#",
    accessCode: "9988#"
  };
  db.reservations.push(otaRes);
  applyMinibarRestrictionHoldIfNeeded(otaRes, { source: "booking" });
  assert.equal(otaRes.minibarRestrictionHold.active, true);
  const portalHeld = await apiJson("GET", `/api/pms/guest-portal/${encodeURIComponent(otaResCode)}`);
  assert.equal(portalHeld.status, 200);
  assert.equal(portalHeld.data.reservation.doorPassword, null, "Senha da porta deve ficar oculta enquanto restrito");
  assert.equal(portalHeld.data.reservation.minibarRestrictionHold.active, true);

  // 3C. ETAPA 2 automática (+6 dias após Etapa 1 -> Boleto Inter sem multa duplicada + Dossiê PDF)
  const dayStage2 = new Date(dayStage1.getTime() + 6 * 86400000);
  dayStage2.setHours(14, 0, 0, 0);
  const s2Out = await processMinibarPostFormalEscalations({
    force: false,
    targetReservationCode: code,
    nowOverride: dayStage2
  });
  assert.equal(s2Out.stage2Count, 1);
  assert.equal(resObj.minibarReminderState["1"].escalation.stage, 2);
  assert.equal(issuedBoletos.length, 1);
  assert.equal(issuedBoletos[0].finePct, 0, "Multa no boleto Inter deve ser 0 para evitar cobrança duplicada (bis in idem)");
  assert.equal(issuedBoletos[0].payer.cpfCnpj, cpf);
  assert.ok(emailsSent.some(e => e.metadata?.trigger === "minibar_escalation_stage2_legal_dossier" && e.recipient.includes("juridico@corpflats.com.br")));

  // Endpoint Dossiê PDF retorna PDF válido
  const dosResp = await fetch(`${baseUrl}/api/minibar/collections/dossier-pdf?reservationCode=${encodeURIComponent(code)}&guestIndex=1`);
  assert.equal(dosResp.status, 200);
  const dosBuf = Buffer.from(await dosResp.arrayBuffer());
  assert.equal(dosBuf.subarray(0, 5).toString("utf8"), "%PDF-");

  // 3D. QUITAÇÃO VIA PIX -> Cancela Boleto Inter paralelo + Remove Restrição + Libera Senha OTA + Carta de Anuência PDF ao Hóspede e Jurídico
  const payOrder = {
    id: `ORD-MB-PAY-${Date.now()}`,
    flatNumber: resObj.flatNumber,
    reservationId: resObj.id,
    reservationCode: code,
    guestIndex: 1,
    guestName: "Roberto Ciclo Completo",
    guestPhone: phone,
    guestEmail: email,
    guestDocument: cpf,
    principalAmount: 100.0,
    lateChargesAmount: 2.2,
    totalAmount: 102.2,
    paymentMethod: "pix",
    paymentStatus: "pendente",
    settlesLaunchOrders: true,
    items: [
      { productId: "prod_heineken_long", productName: "Cerveja Heineken Long Neck 330ml", quantity: 3, unitPrice: 20, totalPrice: 60 },
      { productId: "minibar_late_charges", productName: "Encargos Moratórios", quantity: 1, unitPrice: 2.2, totalPrice: 2.2 }
    ]
  };
  db.minibarOrders.push(payOrder);
  settleMinibarOrder(payOrder, {
    paidAt: new Date().toISOString(),
    pixEndToEndId: "E0041696820261211150000000012345",
    amount: 102.2,
    paymentMethod: "pix",
    source: "test_pix_settlement"
  });

  // Aguarda microtasks/promises da reabilitação assíncrona
  await new Promise(r => setTimeout(r, 250));

  assert.equal(cancelledBoletos.length, 1, "Deve cancelar automaticamente o Boleto Inter paralelo");
  assert.equal(checkGuestMinibarRestriction({ guestDocument: cpf }).restricted, false, "Restrição cadastral deve ser removida automaticamente");
  assert.equal(otaRes.minibarRestrictionHold.active, false, "Senha da reserva OTA futura deve ser desbloqueada automaticamente");
  assert.ok(emailsSent.some(e => e.metadata?.trigger === "minibar_clearance_legal"), "Carta de Anuência deve ser enviada ao jurídico (Súmula 548 STJ)");
  assert.ok(emailsSent.some(e => e.metadata?.trigger === "minibar_clearance_guest"), "Carta de Quitação deve ser enviada ao hóspede");

  // Endpoint Carta de Quitação PDF retorna PDF válido
  const clrResp = await fetch(`${baseUrl}/api/minibar/collections/clearance-pdf?reservationCode=${encodeURIComponent(code)}&guestIndex=1`);
  assert.equal(clrResp.status, 200);
  const clrBuf = Buffer.from(await clrResp.arrayBuffer());
  assert.equal(clrBuf.subarray(0, 5).toString("utf8"), "%PDF-");
});

test("4. Etapa 2 SEM CPF válido NÃO emite Boleto Inter com CPF fictício, mas gera Dossiê sinalizando ausência", async () => {
  const issuedBoletos = [];
  setMinibarTestHooks({
    sendZapiMessage: async () => ({ success: true }),
    sendEmailAsync: () => ({ id: "em_nocpf" }),
    appendMessageToConversation: () => {},
    issueInterBoleto: async (params) => { issuedBoletos.push(params); return {}; }
  });

  const code = `RES-ESC-NOCPF-${Date.now()}`;
  const { resObj } = seedOverdueFormalMinibarReservation({
    code,
    guestName: "Sem Cpf Teste",
    guestPhone: "5522993334455",
    guestEmail: "semcpf@example.com",
    guestDocument: "", // Sem CPF!
    amount: 45.0
  });

  // Força Etapa 1 -> Etapa 2
  const r1 = await processMinibarPostFormalEscalations({ force: true, targetReservationCode: code, targetStage: 1 });
  assert.equal(r1.stage1Count, 1);
  const r2 = await processMinibarPostFormalEscalations({ force: true, targetReservationCode: code, targetStage: 2 });
  assert.equal(r2.stage2Count, 1);
  assert.equal(issuedBoletos.length, 0, "NUNCA deve emitir Boleto Inter sem CPF/CNPJ real válido");
  assert.ok(resObj.minibarReminderState["1"].escalation.boletoSkippedReason?.includes("CPF/CNPJ"));
  assert.ok(resObj.minibarReminderState["1"].escalation.dossierProtocol?.startsWith("DOS-MB-"));
});
