process.env.NODE_ENV = "test";
process.env.PORT = "0";

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  httpServer,
  db,
  resolveFinancialHubSpecForReservationAndRecipient,
  serializePublicNfseInvoice,
  dispatchFaturadoBillingPackage,
  processBoletoWhatsappRetryQueue,
  sanitizeDuplicateCompaniesAndTypos,
  setCheckoutAutoNfseTestHooks
} from "../artifacts/api-server/demo-server.mjs";
import {
  resolveWhatsAppTags,
  renderTemplateButtons,
  healRequesterPortalUrlWithDb,
  healRequesterPortalUrlsInText,
  classifyOutboundPreviewUrl
} from "../artifacts/api-server/zapi-service.mjs";

let baseUrl = "";

function resetDb() {
  db.reservations = [];
  db.companies = [];
  db.agencies = [];
  db.guests = [];
  db.boletos = [];
  db.invoices = [];
  db.financialHubTokens = [];
  db.boletoRetryQueue = [];
  db.boletoWhatsappRetryQueue = [];
  db.deletedCompanyIds = [];
  db.deletedCompanyCnpjs = [];
  db.deletedCompanyNames = [];
  db.notifications = [];
  db.whatsappConversations = [];
  db.flats = [{ id: 712, number: "712", name: "Flat 712" }];
  setCheckoutAutoNfseTestHooks(null);
}

test.before(async () => {
  await new Promise((resolve) => {
    if (httpServer.listening) return resolve();
    httpServer.once("listening", resolve);
  });
  const addr = httpServer.address();
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

test.after(() => {
  setCheckoutAutoNfseTestHooks(null);
  httpServer.close();
});

test("1. Unificação da Área do Solicitante no WhatsApp (botões, tags, heal e link do Painel Financeiro)", () => {
  resetDb();

  const company = {
    id: 33,
    corporateName: "GOAL VEICULOS E SERVICOS LTDA",
    tradeName: "GOAL PRIME",
    cnpj: "08.332.038/0001-73",
    financialEmail: "financeiro@goalprime.com",
    phone: "21994386129",
    billingEnabled: true,
    defaultPaymentMode: "faturado_boleto"
  };
  db.companies.push(company);

  const resObj = {
    id: 1148,
    code: "RES-712-1148",
    flatNumber: "712",
    checkinDate: "2026-12-08",
    checkoutDate: "2026-12-09",
    status: "confirmada",
    paymentMethod: "boleto_faturado",
    paymentStatus: "pendente",
    totalAmount: 200,
    companyId: 33,
    companyName: "GOAL VEICULOS E SERVICOS LTDA",
    companyCnpj: "08.332.038/0001-73",
    guestName: "Marcello Devezas",
    guestPhone: "21999990001",
    requesterName: "Luiz Henrique Nascimento",
    requesterPhone: "21994386129",
    requesterEmail: "luiz.nascimento@goalprime.com",
    requesterIsGuest1: false,
    requesterPortalToken: "REQ_GOAL_TEST_TOKEN_1148"
  };
  db.reservations.push(resObj);

  // Tags para solicitante distinto -> /solicitante/:code?t=<token>
  const reqText = resolveWhatsAppTags("Acesse: {{link_portal_hospede}}", resObj, db, "https://corpflats.com.br", "requester", "requester_reservation_confirmed");
  assert.ok(
    reqText.includes("https://corpflats.com.br/solicitante/RES-712-1148?t=REQ_GOAL_TEST_TOKEN_1148"),
    `Esperava /solicitante/:code?t=... na tag do solicitante, obteve: ${reqText}`
  );

  // Tags para hóspede -> mantém /minha-reserva/:code sem token do solicitante
  const guestText = resolveWhatsAppTags("Acesse: {{link_portal_hospede}}", resObj, db, "https://corpflats.com.br", "guest", "guest_reservation_confirmed");
  assert.ok(
    guestText.includes("https://corpflats.com.br/minha-reserva/RES-712-1148") && !guestText.includes("REQ_GOAL_TEST_TOKEN_1148"),
    `Hóspede deve manter /minha-reserva sem token do solicitante: ${guestText}`
  );

  // Botões para solicitante em reserva faturada -> botão 1 /solicitante/:code?t=... + botão 2 /painel-financeiro/...
  const buttons = renderTemplateButtons(
    [{ id: "btn_portal", type: "URL", label: "Área do Solicitante", url: "{{link_portal_hospede}}" }],
    resObj,
    db,
    "https://corpflats.com.br",
    "requester",
    "requester_reservation_confirmed"
  );
  assert.equal(buttons.length, 2, `Esperava 2 botões (Área do Solicitante + Boletos e Notas), obteve ${buttons.length}`);
  assert.equal(buttons[0].url, "https://corpflats.com.br/solicitante/RES-712-1148?t=REQ_GOAL_TEST_TOKEN_1148");
  assert.equal(buttons[1].id, "btn_financial_hub");
  assert.ok(buttons[1].url.includes("/painel-financeiro/fhub_"), `Esperava URL da Central Financeira, obteve: ${buttons[1].url}`);

  // Healing de links legados ?requester=1 -> /solicitante/:code?t=... sem alterar /minha-reserva puro do hóspede
  const healedLegacy = healRequesterPortalUrlWithDb("https://corpflats.com.br/minha-reserva/RES-712-1148?requester=1", db);
  assert.equal(healedLegacy, "https://corpflats.com.br/solicitante/RES-712-1148?t=REQ_GOAL_TEST_TOKEN_1148");

  const untouchedGuest = healRequesterPortalUrlWithDb("https://corpflats.com.br/minha-reserva/RES-712-1148", db);
  assert.equal(untouchedGuest, "https://corpflats.com.br/minha-reserva/RES-712-1148");

  const healedText = healRequesterPortalUrlsInText(
    "Portal antigo: https://corpflats.com.br/minha-reserva/RES-712-1148?requester=1 e hóspede: https://corpflats.com.br/minha-reserva/RES-712-1148",
    db
  );
  assert.ok(healedText.includes("/solicitante/RES-712-1148?t=REQ_GOAL_TEST_TOKEN_1148"));
  assert.ok(healedText.includes("hóspede: https://corpflats.com.br/minha-reserva/RES-712-1148"));

  // Preview Z-API para /painel-financeiro e /minha-reserva?requester=1
  const hubPreview = classifyOutboundPreviewUrl("https://corpflats.com.br/painel-financeiro/fhub_abc123", null, db);
  assert.ok(hubPreview.title.includes("Painel Financeiro"), `Título inesperado para hub: ${hubPreview.title}`);
  const legacyReqPreview = classifyOutboundPreviewUrl("https://corpflats.com.br/minha-reserva/RES-712-1148?requester=1", null, db);
  assert.ok(legacyReqPreview.title.includes("Solicitante"), `Esperava classificação como Solicitante para ?requester=1, obteve: ${legacyReqPreview.title}`);
});

test("2. resolveFinancialHubSpecForReservationAndRecipient unifica role 'financialResponsible' (camelCase) na Central da Empresa/Agência", () => {
  resetDb();

  const company = {
    id: 34,
    corporateName: "RPM COMERCIO DE MATERIAL HOSPITALAR LTDA",
    tradeName: "RPM HOSPITALAR",
    cnpj: "40.396.103/0001-37",
    financialEmail: "financeiro@rpmhospitalar.com.br",
    phone: "21975871140"
  };
  db.companies.push(company);

  const agency = {
    id: 9,
    corporateName: "OPUS VIAGENS LTDA",
    tradeName: "Opus Viagens",
    cnpj: "12.345.678/0001-90",
    financialEmail: "financeiro@opus.com.br"
  };
  db.agencies.push(agency);

  const companyRes = {
    id: 1036,
    code: "RES-215-1036",
    companyId: 34,
    companyName: company.corporateName,
    companyCnpj: company.cnpj
  };

  const specCompany = resolveFinancialHubSpecForReservationAndRecipient(companyRes, { role: "company", email: "financeiro@rpmhospitalar.com.br" }, db);
  const specReq = resolveFinancialHubSpecForReservationAndRecipient(companyRes, { role: "requester", email: "jullia@rpmhospitalar.com.br" }, db);
  const specFinCamel = resolveFinancialHubSpecForReservationAndRecipient(companyRes, { role: "financialResponsible", email: "financeiro@rpmhospitalar.com.br" }, db);
  const specFinSnake = resolveFinancialHubSpecForReservationAndRecipient(companyRes, { role: "financial_responsible", email: "financeiro@rpmhospitalar.com.br" }, db);

  assert.equal(specCompany.kind, "company");
  assert.equal(specReq.kind, "company");
  assert.equal(specFinCamel.kind, "company", "role 'financialResponsible' (camelCase) deve gerar token canônico da empresa, não token órfão 'requester'");
  assert.equal(specFinSnake.kind, "company");
  assert.equal(specFinCamel.companyId, 34);
  assert.equal(specFinCamel.companyId, specCompany.companyId);

  const agencyRes = {
    id: 2001,
    code: "RES-313-2001",
    agencyId: 9,
    agencyName: agency.corporateName
  };
  const specAgFinCamel = resolveFinancialHubSpecForReservationAndRecipient(agencyRes, { role: "financialResponsible", email: "financeiro@opus.com.br" }, db);
  assert.equal(specAgFinCamel.kind, "agency");
  assert.equal(specAgFinCamel.agencyId, 9);
});

test("3. Fila de retry exclusiva de WhatsApp para cobrança faturada (sem duplicar e-mail já enviado)", async () => {
  resetDb();

  const company = {
    id: 33,
    corporateName: "GOAL VEICULOS E SERVICOS LTDA",
    tradeName: "GOAL PRIME",
    cnpj: "08.332.038/0001-73",
    financialEmail: "financeiro@goalprime.com",
    phone: "21994386129",
    billingEnabled: true,
    defaultPaymentMode: "faturado_boleto"
  };
  db.companies.push(company);

  const resObj = {
    id: 1148,
    code: "RES-712-1148",
    flatNumber: "712",
    checkinDate: "2026-12-08",
    checkoutDate: "2026-12-09",
    status: "completed",
    paymentMethod: "boleto_faturado",
    paymentStatus: "pendente",
    totalAmount: 200,
    companyId: 33,
    companyName: company.corporateName,
    companyCnpj: company.cnpj,
    guestName: "Marcello Devezas",
    requesterName: "Luiz Henrique Nascimento",
    requesterPhone: "21994386129",
    requesterEmail: "luiz.nascimento@goalprime.com",
    requesterIsGuest1: false,
    billingRecipients: {
      guest: false,
      requester: true,
      company: true,
      financialResponsible: true,
      sendEmail: true,
      sendWhatsapp: true,
      sendWhatsApp: true
    }
  };
  db.reservations.push(resObj);

  const bol = {
    id: 1010,
    code: "BOL-1010",
    reservationId: 1148,
    reservationCode: "RES-712-1148",
    companyId: 33,
    companyName: company.corporateName,
    status: "aberto",
    amount: 200,
    dueDate: "2026-12-16",
    linhaDigitavel: "07790001161200000000000000000000110000000020000",
    pixCopiaECola: "00020126360014br.gov.bcb.pix0114000000000000005204000053039865802BR5910CORPFLATS6006CAMPOS6304ABCD",
    billingRecipients: { ...resObj.billingRecipients }
  };
  db.boletos.push(bol);

  let emailCalls = 0;
  let waMessageCalls = 0;
  let waMode = "fail_paused";

  setCheckoutAutoNfseTestHooks({
    sendEmailAsync: () => {
      emailCalls++;
      return { id: `mock-mail-${emailCalls}`, status: "sent" };
    },
    sendZapiMessage: async (_cfg, _payload) => {
      waMessageCalls++;
      if (waMode === "fail_paused") {
        return { success: false, error: "Canal bloqueado/pausado temporariamente", blockedByChannelPause: true };
      }
      if (waMode === "fail_blacklist") {
        return { success: false, error: "Número em blacklist", blockedByBlacklist: true };
      }
      return { success: true, messageId: `mock-wa-${waMessageCalls}` };
    },
    sendZapiDocument: async () => {
      if (waMode === "fail_paused") {
        return { success: false, error: "Canal bloqueado/pausado temporariamente", blockedByChannelPause: true };
      }
      if (waMode === "fail_blacklist") {
        return { success: false, error: "Número em blacklist", blockedByBlacklist: true };
      }
      return { success: true };
    }
  });

  // 3A. Primeira tentativa: e-mail passa, WhatsApp falha por erro transiente -> enfileira retry SOMENTE WhatsApp
  const firstDisp = await dispatchFaturadoBillingPackage({
    boletos: [bol],
    includeNfse: false
  });
  assert.equal(firstDisp.emailCount, 1, "E-mail deveria ter sido enviado na 1ª tentativa");
  assert.equal(firstDisp.whatsappCount, 0, "WhatsApp falhou na 1ª tentativa");
  assert.equal(db.boletoWhatsappRetryQueue.length, 1, "Deve enfileirar item na fila boletoWhatsappRetryQueue");
  assert.ok(
    Array.isArray(db.boletoWhatsappRetryQueue[0].boletoIds) && db.boletoWhatsappRetryQueue[0].boletoIds.includes(1010),
    `Esperava boletoId 1010 na fila de retry: ${JSON.stringify(db.boletoWhatsappRetryQueue[0])}`
  );

  // 3B. Retry automático quando WhatsApp volta: envia SOMENTE WhatsApp, ZERO e-mails duplicados, limpa fila!
  waMode = "ok";
  const retryRun = await processBoletoWhatsappRetryQueue({ forceAll: true });
  assert.equal(retryRun.succeeded, 1, "Retry deve enviar o WhatsApp pendente");
  assert.equal(emailCalls, 1, "Retry de WhatsApp NÃO pode reenviar e-mail (deve permanecer 1)");
  assert.equal(db.boletoWhatsappRetryQueue.length, 0, "Fila boletoWhatsappRetryQueue deve esvaziar após sucesso");
  assert.equal(bol.dispatchHistory[0].type, "billing_whatsapp_retry");
  assert.equal(bol.dispatchHistory[0].whatsappCount, 1);
  assert.equal(bol.dispatchHistory[0].emailCount, 0);

  // 3C. Falha permanente (blacklist) NÃO deve entrar na fila de retry
  const bol2 = { ...bol, id: 1011, code: "BOL-1011", whatsappSent: false, whatsappCount: 0 };
  db.boletos.push(bol2);
  waMode = "fail_blacklist";
  await dispatchFaturadoBillingPackage({
    boletos: [bol2],
    includeNfse: false,
    skipEmail: true
  });
  assert.equal(db.boletoWhatsappRetryQueue.length, 0, "Erro permanente (blacklist) não deve enfileirar retry");
});

test("4. sanitizeDuplicateCompaniesAndTypos corrige rpmhospitalar.commbr e unifica cascas legadas Goal/RPM", () => {
  const mockDb = {
    companies: [
      { id: 3, tradeName: "Goal", corporateName: "Goal", cnpj: "Isento / Não informado", requesters: [{ id: "old_g", name: "Ana Antiga", phone: "21988887777", isDefault: true }] },
      { id: 4, tradeName: "RPM", corporateName: "RPM", cnpj: "Isento / Não informado" },
      {
        id: 33,
        tradeName: "GOAL PRIME",
        corporateName: "GOAL VEICULOS E SERVICOS LTDA",
        cnpj: "08332038000173",
        requesters: [{ id: "canon_g", name: "Luiz Henrique Nascimento", phone: "21994386129", isDefault: true }]
      },
      {
        id: 34,
        tradeName: "RPM HOSPITALAR",
        corporateName: "RPM COMERCIO DE MATERIAL HOSPITALAR LTDA",
        cnpj: "40.396.103/0001-37",
        financialResponsibleEmail: "jullia.dias@rpmhospitalar.com.br; financeiro@rpmhospitalar.commbr",
        financialResponsible: { name: "Jullia", email: "financeiro@rpmhospitalar.commbr" }
      }
    ],
    guests: [
      { id: 314, name: "Yuri", companyId: 3, companyName: "Goal" }
    ],
    reservations: [
      { id: 1081, code: "RES-113-1081", companyId: 3, companyName: "Goal", companyCnpj: "" },
      { id: 296, code: "RES-212-0296", companyId: 4, companyName: "RPM", companyCnpj: "" },
      { id: 1036, code: "RES-215-1036", companyId: 34, nfDeliveryEmails: ["financeiro@rpmhospitalar.commbr"] }
    ],
    boletos: [
      { id: 1006, code: "BOL-1006", companyId: 3, companyName: "Goal" },
      { id: 1011, code: "BOL-1011", companyId: 34, financialResponsible: { email: "financeiro@rpmhospitalar.commbr" } }
    ],
    invoices: [
      { id: 927, companyId: 3, tomadorEmail: "financeiro@rpmhospitalar.commbr" }
    ],
    agencies: [
      { id: 1, clientCompanyIds: [3, 4, 33] }
    ],
    financialHubTokens: [
      { token: "fhub_old_goal_comp", kind: "company", companyId: 3, revokedAt: null },
      { token: "fhub_old_goal_req", kind: "requester", companyId: 3, revokedAt: null },
      { token: "fhub_rpm_typo", kind: "requester", companyId: 34, email: "financeiro@rpmhospitalar.commbr", revokedAt: null }
    ],
    deletedCompanyIds: [],
    deletedCompanyCnpjs: [],
    deletedCompanyNames: []
  };

  const firstRun = sanitizeDuplicateCompaniesAndTypos(mockDb);
  assert.equal(firstRun, true);

  // Apenas as 2 empresas canônicas permanecem
  assert.deepEqual(mockDb.companies.map(c => c.id).sort((a, b) => a - b), [33, 34]);
  // Typo corrigido em todos os objetos
  const rpm = mockDb.companies.find(c => c.id === 34);
  assert.equal(rpm.financialResponsibleEmail, "jullia.dias@rpmhospitalar.com.br; financeiro@rpmhospitalar.com.br");
  assert.equal(rpm.financialResponsible.email, "financeiro@rpmhospitalar.com.br");
  assert.equal(mockDb.reservations.find(r => r.id === 1036).nfDeliveryEmails[0], "financeiro@rpmhospitalar.com.br");
  assert.equal(mockDb.boletos.find(b => b.id === 1011).financialResponsible.email, "financeiro@rpmhospitalar.com.br");
  assert.equal(mockDb.invoices[0].tomadorEmail, "financeiro@rpmhospitalar.com.br");
  assert.equal(mockDb.financialHubTokens.find(t => t.token === "fhub_rpm_typo").email, "financeiro@rpmhospitalar.com.br");

  // Re-vínculos preservados sem perda
  assert.equal(mockDb.guests[0].companyId, 33);
  assert.equal(mockDb.reservations.find(r => r.id === 1081).companyId, 33);
  assert.equal(mockDb.reservations.find(r => r.id === 1081).companyCnpj, "08332038000173");
  assert.equal(mockDb.reservations.find(r => r.id === 296).companyId, 34);
  assert.equal(mockDb.boletos.find(b => b.id === 1006).companyId, 33);
  assert.equal(mockDb.invoices[0].companyId, 33);
  assert.deepEqual(mockDb.agencies[0].clientCompanyIds.sort((a, b) => a - b), [33, 34]);

  // Solicitante padrão da canônica preservado e antigo mesclado sem virar default
  const goal = mockDb.companies.find(c => c.id === 33);
  assert.equal(goal.requesters.find(rq => rq.name.includes("Luiz")).isDefault, true);
  assert.equal(goal.requesters.find(rq => rq.name.includes("Ana Antiga")).isDefault, false);

  // Tokens da casca legada: kind=company revogado; kind=requester redirecionado para 33
  assert.ok(mockDb.financialHubTokens.find(t => t.token === "fhub_old_goal_comp").revokedAt);
  assert.equal(mockDb.financialHubTokens.find(t => t.token === "fhub_old_goal_req").companyId, 33);
  assert.equal(mockDb.financialHubTokens.find(t => t.token === "fhub_old_goal_req").revokedAt, null);

  // Tombstone gravado para IDs legados 3 e 4 (e nomes curtos "goal"/"rpm", nunca "goal prime")
  assert.ok(mockDb.deletedCompanyIds.includes(3));
  assert.ok(mockDb.deletedCompanyIds.includes(4));
  assert.ok(!mockDb.deletedCompanyNames.includes("goal prime"));

  // Idempotência: 2ª execução não altera nada
  assert.equal(sanitizeDuplicateCompaniesAndTypos(mockDb), false);
});

test("5. Rota frontend GuestPortalWrapper + endpoint /api/pms/guest-portal/:code (financialHubUrl/requesterPortalUrl seguros)", async () => {
  resetDb();

  // Verifica roteamento retroativo em App.tsx
  const appSrc = fs.readFileSync(path.resolve("artifacts/limpeza/src/App.tsx"), "utf8");
  assert.ok(
    appSrc.includes("hasRequesterFlag") && appSrc.includes("/^REQ_/i.test(rawReqTok)") && appSrc.includes("return <RequesterPortal {...props} />;"),
    "GuestPortalWrapper em App.tsx deve rotear ?requester=1 e ?t=REQ_ para <RequesterPortal />"
  );

  const company = {
    id: 33,
    corporateName: "GOAL VEICULOS E SERVICOS LTDA",
    tradeName: "GOAL PRIME",
    cnpj: "08.332.038/0001-73",
    financialEmail: "financeiro@goalprime.com"
  };
  db.companies.push(company);

  db.reservations.push({
    id: 1148,
    code: "RES-712-1148",
    flatNumber: "712",
    channel: "whatsapp",
    checkinDate: "2026-12-08",
    checkoutDate: "2026-12-09",
    status: "confirmada",
    paymentMethod: "boleto_faturado",
    isFaturadoBoleto: true,
    paymentStatus: "pendente",
    totalAmount: 200,
    companyId: 33,
    companyName: company.corporateName,
    guestName: "Marcello Devezas",
    guestPhone: "21999990001",
    requesterType: "company",
    requesterName: "Luiz Henrique Nascimento",
    requesterPhone: "21994386129",
    requesterIsGuest1: false,
    requesterPortalToken: "REQ_VALID_TOKEN_XYZ"
  });

  // 5A. Acesso como solicitante autenticado via ?requester=1&t=<token> -> recebe financialHubUrl e requesterPortalUrl
  const reqRes = await fetch(`${baseUrl}/api/pms/guest-portal/RES-712-1148?requester=1&t=REQ_VALID_TOKEN_XYZ`);
  assert.equal(reqRes.status, 200);
  const reqBody = await reqRes.json();
  assert.ok(reqBody.financialHubUrl && reqBody.financialHubUrl.includes("/painel-financeiro/fhub_"), `Esperava financialHubUrl para solicitante, obteve: ${reqBody.financialHubUrl}`);
  assert.ok(reqBody.requesterPortalUrl && reqBody.requesterPortalUrl.includes("/solicitante/RES-712-1148?t=REQ_VALID_TOKEN_XYZ"));

  // 5B. Acesso como hóspede comum (sem token do solicitante) -> NÃO expõe financialHubUrl nem requesterPortalUrl
  const guestRes = await fetch(`${baseUrl}/api/pms/guest-portal/RES-712-1148`);
  assert.equal(guestRes.status, 200);
  const guestBody = await guestRes.json();
  assert.equal(guestBody.financialHubUrl, null, "Hóspede comum não pode receber financialHubUrl corporativo");
  assert.equal(guestBody.requesterPortalUrl, null, "Hóspede comum não pode receber requesterPortalUrl com token");
});
