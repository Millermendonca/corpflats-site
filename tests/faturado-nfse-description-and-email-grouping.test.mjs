process.env.NODE_ENV = "test";
process.env.PORT = "0";

import test from "node:test";
import assert from "node:assert/strict";
import {
  httpServer,
  db,
  runCheckoutAutoBillingAndNfse,
  dispatchFaturadoBillingPackage,
  dispatchNfseInvoiceEmail,
  dispatchMissingCompanyBillingEmailsForEmittedDocs,
  setCheckoutAutoNfseTestHooks
} from "../artifacts/api-server/demo-server.mjs";
import {
  buildOfficialNfseDraftForReservation,
  extractNfseBodyInstructionsFromText,
  DEFAULT_FISCAL_TEMPLATE
} from "../artifacts/api-server/chat-service.mjs";
import { parseB2bVoucherText } from "../artifacts/api-server/zoho-mail-service.mjs";

const CPF_GUEST = "52998224725";
const CNPJ_COMP = "11222333000181";
const CNPJ_AGENCY = "11444777000161";

let sentEmails = [];
let sentWhatsapps = [];

function emittedInvoices() {
  return (db.invoices || []).filter(i => i && !["202600184", "202600185"].includes(String(i.numeroNfse)));
}

function resetState() {
  sentEmails = [];
  sentWhatsapps = [];
  db.reservations = [];
  db.invoices = [];
  db.boletos = [];
  db.guests = [];
  db.companies = [];
  db.agencies = [];
  db.notifications = [];
  db.nfseRetryQueue = [];
  db.reservationCommunications = [];
  db.minibarOrders = [];
  db.accountsReceivable = [];
  db.fiscalSettings = {
    descriptionTemplate: DEFAULT_FISCAL_TEMPLATE,
    aliquotaPadrao: 2.0
  };
  db.zapiConfig = { enabled: false, testModeOnly: true };
  db.flats = [
    { id: 101, number: "113", isOccupied: true },
    { id: 102, number: "204", isOccupied: true },
    { id: 103, number: "511", isOccupied: true }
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
    ambiente: "producao",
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
  setCheckoutAutoNfseTestHooks({
    sendZapiMessage: async (_cfg, payload) => {
      sentWhatsapps.push(payload);
      return { success: true };
    },
    sendEmailAsync: (payload) => {
      sentEmails.push(payload);
      const allRecs = [
        payload.recipient,
        ...(Array.isArray(payload.cc) ? payload.cc : (payload.cc ? [payload.cc] : []))
      ].filter(Boolean);
      db.reservationCommunications.unshift({
        id: `mail_${sentEmails.length}`,
        reservation_id: String(payload.reservationId || "0"),
        reservationId: payload.reservationId || null,
        type: "email",
        recipient: payload.recipient,
        cc: Array.isArray(payload.cc) ? payload.cc.join(", ") : (payload.cc || null),
        subject: payload.subject,
        status: "sent",
        metadata: {
          ...(payload.metadata || {}),
          recipients: allRecs
        }
      });
      return { id: `mail_${sentEmails.length}`, status: "sent" };
    },
    dispatchNfseWhatsapp: async () => ({ success: true, sent: true, pdfSent: true })
  });
}

test.before(async () => {
  if (!httpServer.listening) {
    await new Promise(resolve => httpServer.listen(0, resolve));
  }
});

test.after(async () => {
  setCheckoutAutoNfseTestHooks(null);
  if (httpServer.listening) {
    await new Promise(resolve => httpServer.close(resolve));
  }
  setTimeout(() => process.exit(0), 50).unref();
});

test("1. Parser de Voucher B2B extrai exigências do corpo da NFS-e e filtra regras operacionais/e-mails", () => {
  const voucherText = [
    "VOUCHER DE CONFIRMAÇÃO DE HOSPEDAGEM - B2B RESERVAS",
    "Reserva Nº: 987654",
    "Localizador RLOC: RLOC987654",
    "Hóspede: Carlos Eduardo Mendes",
    "Check-in: 10/11/2026",
    "Check-out: 13/11/2026",
    "Pensão: SEM CAFE",
    "Tarifa: NET",
    "Valor Total: R$ 900,00",
    "Agência: Copastur Viagens",
    "Empresa: Vibra Energia S.A.",
    "CNPJ: 11.222.333/0001-81",
    "Centro de Custo: CC-900700",
    "Pedido de Compra: 4500998877",
    "Ordem de Serviço: OS-2026-44",
    "Contrato: CTR-881/2026",
    "Instruções de Faturamento: NÃO ENTREGAR NF AO HÓSPEDE NO BALCÃO. Emitir NF para Vibra Energia S.A. e enviar notas fiscais exclusivamente para vibra@copastur.com.br e conciliacao@copastur.com.br. Informar no corpo da nota: Medição Obra Porto do Açu Lote 2."
  ].join("\n");

  const parsed = parseB2bVoucherText({ rawText: voucherText });
  assert.ok(parsed.nfseBodyInstructions.includes("Pedido de Compra: 4500998877"), "Deve extrair Pedido de Compra");
  assert.ok(parsed.nfseBodyInstructions.includes("OS: OS-2026-44"), "Deve extrair OS");
  assert.ok(parsed.nfseBodyInstructions.includes("Contrato: CTR-881/2026"), "Deve extrair Contrato");
  assert.ok(parsed.nfseBodyInstructions.includes("Medição Obra Porto do Açu Lote 2"), "Deve extrair diretiva explícita do corpo da nota");
  assert.doesNotMatch(parsed.nfseBodyInstructions, /NÃO ENTREGAR/i, "Nunca deve vazar regra operacional de sigilo");
  assert.doesNotMatch(parsed.nfseBodyInstructions, /@/i, "Nunca deve vazar e-mails");
  assert.doesNotMatch(parsed.nfseBodyInstructions, /Emitir NF para/i, "Nunca deve vazar instrução operacional de tomador");

  const fallbackOnly = extractNfseBodyInstructionsFromText(
    "NÃO ENTREGAR NF AO HÓSPEDE. Enviar para fin@empresa.com.br. RLOC obrigatório no corpo da nota.",
    { rloc: "RLOC987654" }
  );
  assert.strictEqual(fallbackOnly, "", "Instruções puramente operacionais ou já cobertas não devem gerar sujeira");
});

test("2. Reserva Faturada PJ B2B emite NFS-e no padrão corporativo do /notas + exigências do voucher e agrupa e-mails (To + Cc) em 1 único disparo", async () => {
  resetState();

  db.companies.push({
    id: 501,
    corporateName: "Goal Prime Engenharia Ltda",
    tradeName: "Goal Prime",
    cnpj: CNPJ_COMP,
    financialEmail: "fin1@goalprime.com.br; fin2@goalprime.com.br; fin3@goalprime.com.br",
    address: "Av. Paulista",
    number: "1000",
    neighborhood: "Bela Vista",
    city: "São Paulo",
    state: "SP",
    cep: "01310100",
    ibgeCode: "3550308",
    defaultBillingRecipients: {
      guest: false,
      requester: false,
      company: true,
      financialResponsible: true,
      sendEmail: true,
      sendWhatsapp: false
    },
    financialResponsible: {
      name: "Financeiro Goal Prime",
      email: "fin2@goalprime.com.br; fin3@goalprime.com.br",
      phone: "",
      document: CNPJ_COMP
    }
  });

  db.agencies.push({
    id: 601,
    corporateName: "Copastur Viagens Ltda",
    tradeName: "Copastur",
    cnpj: CNPJ_AGENCY
  });

  db.guests.push({
    id: 701,
    fullName: "Ricardo Almeida Souza",
    cpf: CPF_GUEST,
    email: "ricardo.pessoal@gmail.com",
    companyId: 501
  });

  const resObj = {
    id: 801,
    code: "RES-801",
    flatId: 101,
    flatNumber: "113",
    guestId: 701,
    guestName: "Ricardo Almeida Souza",
    guestDocument: CPF_GUEST,
    guestEmail: "ricardo.pessoal@gmail.com",
    companyId: 501,
    companyName: "Goal Prime Engenharia Ltda",
    companyCnpj: CNPJ_COMP,
    agencyId: 601,
    agencyName: "Copastur",
    channel: "b2b",
    b2bReservationNumber: "778899",
    b2bLocatorRloc: "RLOC7788",
    costCenter: "CC-404",
    invoicingInstructions: "NÃO ENTREGAR AO HÓSPEDE. Enviar para fin1@goalprime.com.br. Pedido de Compra: PO-554433.",
    nfseBodyInstructions: "Pedido de Compra: PO-554433 | Projeto: Base Campos",
    invoiceRecipientType: "company",
    nfHideFromGuest: true,
    isFaturadoBoleto: true,
    paymentMethod: "faturado_b2b",
    autoEmitBoletoOnCheckout: true,
    boletoConsumptionMode: "not_billed",
    boletoTermDays: 30,
    checkinDate: "2026-11-10",
    checkoutDate: "2026-11-13",
    nights: 3,
    dailyRate: 200,
    totalAmount: 600,
    status: "checked_out",
    checkoutDone: true
  };
  db.reservations.push(resObj);

  const out = await runCheckoutAutoBillingAndNfse(resObj, { triggerSource: "checkout_test" });
  assert.strictEqual(out.autoInvoiceEmitted, true, "NFS-e deve ser emitida");
  assert.strictEqual(out.autoBoletosEmitted, true, "Boleto deve ser emitido");

  const inv = out.invoice;
  assert.ok(inv, "Objeto invoice deve existir");
  assert.match(
    inv.discriminacao,
    /^Nota fiscal de prestação de serviços de hospedagem corporativa referente ao hóspede\/colaborador Ricardo Almeida Souza, no Flat 113\./,
    "Deve iniciar com o padrão corporativo do /notas"
  );
  assert.ok(inv.discriminacao.includes("Local: CorpFlats."), "Deve conter Local: CorpFlats.");
  assert.ok(inv.discriminacao.includes("Rua Conselheiro Otaviano, 209 - Centro, Campos dos Goytacazes - RJ"), "Deve conter endereço CorpFlats");
  assert.ok(inv.discriminacao.includes("Quantidade de diárias: 3"), "Deve conter quantidade de diárias");
  assert.ok(inv.discriminacao.includes("Check-in: 2026-11-10"), "Deve conter Check-in");
  assert.ok(inv.discriminacao.includes("Check-out: 2026-11-13"), "Deve conter Check-out");
  assert.ok(inv.discriminacao.includes("Reserva B2B Nº 778899"), "Deve conter Reserva B2B");
  assert.ok(inv.discriminacao.includes("Localizador RLOC: RLOC7788"), "Deve conter RLOC");
  assert.ok(inv.discriminacao.includes("Centro de Custo: CC-404"), "Deve conter Centro de Custo");
  assert.ok(inv.discriminacao.includes("Observações: Pedido de Compra: PO-554433 | Projeto: Base Campos"), "Deve conter exigências do voucher B2B");
  assert.doesNotMatch(inv.discriminacao, /Nota emitida exclusivamente sobre hospedagem/i, "NÃO deve conter frase fixa antiga");
  assert.doesNotMatch(inv.discriminacao, /NÃO ENTREGAR/i, "NÃO deve conter instrução operacional");

  // Validação de agrupamento de e-mails: 1 único e-mail com Boleto PDF + NFS-e PDF e os 3 endereços em To + Cc
  assert.strictEqual(sentEmails.length, 1, "Deve disparar EXATAMENTE 1 único e-mail agrupado (sem e-mail separado de NFS-e nem 1 e-mail por endereço)");
  const mail = sentEmails[0];
  assert.strictEqual(mail.metadata.category, "boleto_faturado");
  assert.strictEqual(mail.metadata.invoiceId, inv.id, "Deve gravar invoiceId no metadata");
  assert.strictEqual(mail.metadata.numeroNfse, inv.numeroNfse, "Deve gravar numeroNfse no metadata");
  assert.strictEqual(mail.recipient, "fin1@goalprime.com.br");
  assert.deepStrictEqual(mail.cc, ["fin2@goalprime.com.br", "fin3@goalprime.com.br"]);
  const attNames = (mail.attachments || []).map(a => a.filename);
  assert.ok(attNames.some(n => n.startsWith("Boleto-Inter-")), "Anexo do boleto deve estar presente");
  assert.ok(attNames.some(n => n.startsWith("NFSe-")), "Anexo da NFS-e deve estar presente no mesmo e-mail");

  // Validação da Brecha 2: inv.emailedRecipients foi preenchido com todos os 3 endereços e catch-up não reenvia nada
  assert.deepStrictEqual(
    inv.emailedRecipients.sort(),
    ["fin1@goalprime.com.br", "fin2@goalprime.com.br", "fin3@goalprime.com.br"]
  );
  const catchupOut = await dispatchMissingCompanyBillingEmailsForEmittedDocs(db, null, { companyId: 501 });
  assert.strictEqual(catchupOut.boletoGroupsSent, 0, "Catch-up não deve reenviar boletos já enviados");
  assert.strictEqual(catchupOut.standaloneInvoicesSent, 0, "Catch-up não deve disparar e-mail avulso da NFS-e já agrupada");
  assert.strictEqual(sentEmails.length, 1, "Contagem total de e-mails deve permanecer em 1");
});

test("3. Reserva Faturada PF individual gera padrão individual do /notas (sem frase fixa) e respeita autoEmitBoletoOnCheckout=false", async () => {
  resetState();

  db.guests.push({
    id: 702,
    fullName: "Ana Paula Ferreira",
    cpf: CPF_GUEST,
    email: "ana.ferreira@example.com",
    street: "Rua Teste",
    streetNumber: "50",
    neighborhood: "Centro",
    city: "Campos dos Goytacazes",
    state: "RJ",
    cep: "28010000",
    ibgeCode: "3301009"
  });

  // Brecha 3: autoEmitBoletoOnCheckout = false NÃO deve cair no Fluxo 2 e mandar NFS-e isolada
  const resBlocked = {
    id: 802,
    code: "RES-802",
    flatId: 101,
    flatNumber: "113",
    guestId: 702,
    guestName: "Ana Paula Ferreira",
    guestDocument: CPF_GUEST,
    guestEmail: "ana.ferreira@example.com",
    invoiceRecipientType: "guest",
    isFaturadoBoleto: true,
    paymentMethod: "boleto_faturado",
    autoEmitBoletoOnCheckout: false,
    boletoConsumptionMode: "not_billed",
    checkinDate: "2026-11-15",
    checkoutDate: "2026-11-17",
    nights: 2,
    dailyRate: 250,
    totalAmount: 500,
    status: "checked_out",
    checkoutDone: true
  };
  db.reservations.push(resBlocked);

  const blockedOut = await runCheckoutAutoBillingAndNfse(resBlocked, { triggerSource: "checkout_test" });
  assert.strictEqual(blockedOut.skipped, true);
  assert.strictEqual(blockedOut.reason, "faturado_auto_boleto_disabled");
  assert.strictEqual(emittedInvoices().length, 0, "Não deve emitir NFS-e isolada quando auto-boleto está desativado");
  assert.strictEqual(sentEmails.length, 0, "Não deve disparar nenhum e-mail isolado");

  // Agora ativa emissão faturada PF
  resBlocked.autoEmitBoletoOnCheckout = true;
  const out = await runCheckoutAutoBillingAndNfse(resBlocked, { triggerSource: "checkout_test" });
  assert.strictEqual(out.autoInvoiceEmitted, true);
  assert.match(out.invoice.discriminacao, /^Nota relativa à hospedagem de Ana Paula Ferreira, no Flat 113\./);
  assert.ok(out.invoice.discriminacao.includes("Local: CorpFlats."));
  assert.ok(out.invoice.discriminacao.includes("Quantidade de diárias: 2"));
  assert.doesNotMatch(out.invoice.discriminacao, /Nota emitida exclusivamente sobre hospedagem/i);
  assert.strictEqual(sentEmails.length, 1, "Deve enviar exatamente 1 e-mail agrupado com Boleto + NFS-e");
});

test("4. Troca de Flat (Room Move) e Pacote Multi-Flat Consolidado Faturado seguem padrão oficial do /notas", async () => {
  resetState();

  db.companies.push({
    id: 502,
    corporateName: "Offshore Logística S.A.",
    cnpj: CNPJ_COMP,
    financialEmail: "contas@offshore.com.br",
    address: "Av. Rio Branco",
    number: "200",
    neighborhood: "Centro",
    city: "Rio de Janeiro",
    state: "RJ",
    cep: "20040002",
    ibgeCode: "3304557"
  });

  // 4A. Room Move Faturado (Flats 113 -> 204)
  const rmSeg1 = {
    id: 901,
    code: "RES-901",
    flatId: 101,
    flatNumber: "113",
    guestName: "Marcos Vinicius Lima",
    companyId: 502,
    companyName: "Offshore Logística S.A.",
    companyCnpj: CNPJ_COMP,
    invoiceRecipientType: "company",
    isFaturadoBoleto: true,
    paymentMethod: "boleto_faturado",
    autoEmitBoletoOnCheckout: true,
    roomMoveGroupId: "RM-1",
    isRoomMoveHistoricalSegment: true,
    checkinDate: "2026-11-01",
    checkoutDate: "2026-11-03",
    nights: 2,
    dailyRate: 220,
    totalAmount: 440,
    status: "checked_out",
    checkoutDone: true
  };
  const rmSeg2 = {
    id: 902,
    code: "RES-902",
    flatId: 102,
    flatNumber: "204",
    guestName: "Marcos Vinicius Lima",
    companyId: 502,
    companyName: "Offshore Logística S.A.",
    companyCnpj: CNPJ_COMP,
    invoiceRecipientType: "company",
    isFaturadoBoleto: true,
    paymentMethod: "boleto_faturado",
    autoEmitBoletoOnCheckout: true,
    roomMoveGroupId: "RM-1",
    isRoomMoveHistoricalSegment: false,
    checkinDate: "2026-11-03",
    checkoutDate: "2026-11-05",
    nights: 2,
    dailyRate: 220,
    totalAmount: 440,
    status: "checked_out",
    checkoutDone: true
  };
  db.reservations.push(rmSeg1, rmSeg2);

  const rmOut = await runCheckoutAutoBillingAndNfse(rmSeg2, {
    triggerSource: "checkout_test",
    skipMinibarInspectionWait: true
  });
  assert.strictEqual(rmOut.autoInvoiceEmitted, true);
  assert.match(
    rmOut.invoice.discriminacao,
    /^Nota fiscal de prestação de serviços de hospedagem corporativa referente ao hóspede\/colaborador Marcos Vinicius Lima, nos Flats 113 e 204\./
  );
  assert.ok(rmOut.invoice.discriminacao.includes("Quantidade de diárias: 4"));
  assert.ok(rmOut.invoice.discriminacao.includes("Check-in: 2026-11-01"));
  assert.ok(rmOut.invoice.discriminacao.includes("Check-out: 2026-11-05"));
  assert.doesNotMatch(rmOut.invoice.discriminacao, /Nota emitida exclusivamente sobre hospedagem/i);

  // 4B. Pacote Multi-Flat Consolidado Faturado
  const pkgRes1 = {
    id: 910,
    code: "RES-910",
    packageCode: "PKG-500",
    packageId: "PKG-500",
    flatId: 101,
    flatNumber: "113",
    guestName: "João Pedro Silva",
    companyId: 502,
    companyName: "Offshore Logística S.A.",
    companyCnpj: CNPJ_COMP,
    b2bReservationNumber: "B2B-1001",
    nfseBodyInstructions: "Contrato: CTR-OFF-99",
    invoiceRecipientType: "company",
    isFaturadoBoleto: true,
    paymentMethod: "faturado_b2b",
    autoEmitBoletoOnCheckout: true,
    boletoConsumptionMode: "not_billed",
    checkinDate: "2026-11-20",
    checkoutDate: "2026-11-22",
    nights: 2,
    dailyRate: 300,
    totalAmount: 600,
    status: "checked_out",
    checkoutDone: true
  };
  const pkgRes2 = {
    id: 911,
    code: "RES-911",
    packageCode: "PKG-500",
    packageId: "PKG-500",
    flatId: 103,
    flatNumber: "511",
    guestName: "Lucas Ferreira Costa",
    companyId: 502,
    companyName: "Offshore Logística S.A.",
    companyCnpj: CNPJ_COMP,
    b2bReservationNumber: "B2B-1002",
    invoiceRecipientType: "company",
    isFaturadoBoleto: true,
    paymentMethod: "faturado_b2b",
    autoEmitBoletoOnCheckout: true,
    boletoConsumptionMode: "not_billed",
    checkinDate: "2026-11-20",
    checkoutDate: "2026-11-22",
    nights: 2,
    dailyRate: 300,
    totalAmount: 600,
    status: "checked_out",
    checkoutDone: true
  };
  db.reservations.push(pkgRes1, pkgRes2);

  const pkgOut = await runCheckoutAutoBillingAndNfse(pkgRes2, {
    triggerSource: "checkout_test",
    skipMinibarInspectionWait: true
  });
  assert.strictEqual(pkgOut.autoInvoiceEmitted, true);
  const pkgDesc = pkgOut.invoice.discriminacao;
  assert.ok(pkgDesc.startsWith("Faturamento consolidado referente aos serviços de hospedagem corporativa para os seguintes hóspedes/colaboradores:"));
  assert.ok(pkgDesc.includes("• João Pedro Silva (Flat 113, 2026-11-20 a 2026-11-22 - 2 diárias [B2B #B2B-1001]): R$ 600,00"));
  assert.ok(pkgDesc.includes("• Lucas Ferreira Costa (Flat 511, 2026-11-20 a 2026-11-22 - 2 diárias [B2B #B2B-1002]): R$ 600,00"));
  assert.ok(pkgDesc.includes("Valor Total: R$ 1.200,00."));
  assert.ok(pkgDesc.includes("Local: CorpFlats."));
  assert.ok(pkgDesc.includes("Rua Conselheiro Otaviano, 209 - Centro, Campos dos Goytacazes - RJ"));
  assert.ok(pkgDesc.includes("Observações: Contrato: CTR-OFF-99"));
  assert.doesNotMatch(pkgDesc, /Nota emitida exclusivamente sobre hospedagem/i);
});

test("5. Brecha 1: Catch-up de NFS-e faltante em dispatchFaturadoBillingPackage envia APENAS 1 e-mail agrupado (nunca 2 e-mails)", async () => {
  resetState();

  db.companies.push({
    id: 503,
    corporateName: "Energia Campos Ltda",
    cnpj: CNPJ_COMP,
    financialEmail: "faturamento@energiacampos.com.br; fiscal@energiacampos.com.br",
    address: "Rua XV de Novembro",
    number: "100",
    neighborhood: "Centro",
    city: "Campos dos Goytacazes",
    state: "RJ",
    cep: "28010000",
    ibgeCode: "3301009",
    defaultBillingRecipients: {
      guest: false,
      requester: false,
      company: true,
      financialResponsible: false,
      sendEmail: true,
      sendWhatsapp: false
    }
  });

  const resObj = {
    id: 950,
    code: "RES-950",
    flatId: 101,
    flatNumber: "113",
    guestName: "Gabriel Duarte",
    companyId: 503,
    companyName: "Energia Campos Ltda",
    companyCnpj: CNPJ_COMP,
    invoiceRecipientType: "company",
    isFaturadoBoleto: true,
    paymentMethod: "boleto_faturado",
    checkinDate: "2026-11-18",
    checkoutDate: "2026-11-20",
    nights: 2,
    dailyRate: 250,
    totalAmount: 500,
    status: "checked_out",
    checkoutDone: true
  };
  db.reservations.push(resObj);

  // Simula boleto já existente sem NFS-e vinculada
  const existingBol = {
    id: 2001,
    code: "BOL-2001",
    status: "aberto",
    billingScope: "accommodation_only",
    amount: 500,
    dueDate: "2026-12-20",
    reservationId: 950,
    reservationCode: "RES-950",
    flatNumber: "113",
    guestName: "Gabriel Duarte",
    companyId: 503,
    payer: {
      nome: "Energia Campos Ltda",
      cpfCnpj: CNPJ_COMP,
      email: "faturamento@energiacampos.com.br"
    },
    linhaDigitavel: "07790001161200000000100000020010199990000050000"
  };
  db.boletos.push(existingBol);

  const disp = await dispatchFaturadoBillingPackage({
    reservation: resObj,
    boletos: [existingBol],
    invoice: null,
    includeNfse: true
  });

  assert.strictEqual(disp.success, true);
  assert.strictEqual(disp.emailCount, 1);
  assert.strictEqual(sentEmails.length, 1, "Catch-up de NFS-e + envio do boleto deve gerar EXATAMENTE 1 único e-mail");
  assert.strictEqual(sentEmails[0].metadata.category, "boleto_faturado");
  assert.strictEqual(sentEmails[0].recipient, "faturamento@energiacampos.com.br");
  assert.deepStrictEqual(sentEmails[0].cc, ["fiscal@energiacampos.com.br"]);
  assert.ok(existingBol.invoiceId, "Boleto deve ser vinculado à NFS-e emitida no catch-up");

  // Confirma que a NFS-e gerada no catch-up também respeitou o padrão corporativo
  const emittedInv = db.invoices.find(i => i.id === existingBol.invoiceId);
  assert.ok(emittedInv);
  assert.match(emittedInv.discriminacao, /^Nota fiscal de prestação de serviços de hospedagem corporativa referente ao hóspede\/colaborador Gabriel Duarte, no Flat 113\./);
});

test("6. Respeita edição manual salva em confirmedFiscalData e template personalizado em db.fiscalSettings", () => {
  resetState();

  db.companies.push({
    id: 504,
    corporateName: "Empresa Custom Ltda",
    cnpj: CNPJ_COMP,
    financialEmail: "fin@custom.com.br"
  });

  const resManual = {
    id: 960,
    code: "RES-960",
    flatNumber: "511",
    guestName: "Tiago Nogueira",
    companyId: 504,
    companyCnpj: CNPJ_COMP,
    invoiceRecipientType: "company",
    checkinDate: "2026-11-01",
    checkoutDate: "2026-11-04",
    nights: 3,
    totalAmount: 750,
    confirmedFiscalData: {
      tomadorCpfCnpj: CNPJ_COMP,
      tomadorNome: "Empresa Custom Ltda",
      descricaoServico: "Descrição manual aprovada pelo gestor para a reserva RES-960."
    }
  };
  const draftManual = buildOfficialNfseDraftForReservation(db, { reservation: resManual });
  assert.strictEqual(draftManual.descricaoServico, "Descrição manual aprovada pelo gestor para a reserva RES-960.");

  // Template personalizado em /notas + exigência B2B
  db.fiscalSettings.descriptionTemplate = "Hospedagem VIP {nome_hospede} no Flat {flat}\nPeríodo: {checkin} até {checkout} ({diarias} diárias)";
  const resTmpl = {
    id: 961,
    code: "RES-961",
    flatNumber: "511",
    guestName: "Tiago Nogueira",
    companyId: 504,
    companyCnpj: CNPJ_COMP,
    invoiceRecipientType: "company",
    nfseBodyInstructions: "Pedido de Compra: OC-777",
    checkinDate: "2026-11-01",
    checkoutDate: "2026-11-04",
    nights: 3,
    totalAmount: 750
  };
  const draftTmpl = buildOfficialNfseDraftForReservation(db, { reservation: resTmpl });
  assert.ok(draftTmpl.descricaoServico.includes("Hospedagem VIP Tiago Nogueira no Flat 511"));
  assert.ok(draftTmpl.descricaoServico.includes("Observações: Pedido de Compra: OC-777"));
});

test("7. dispatchNfseInvoiceEmail agrupa múltiplos destinatários em 1 único e-mail (To + Cc) e marca todos em emailedRecipients", async () => {
  resetState();
  const inv = {
    id: 7001,
    numeroNfse: "202607001",
    tomadorNome: "Empresa Multi Email S.A.",
    tomadorCpfCnpj: CNPJ_COMP,
    valorServico: 800,
    flatNumber: "113",
    nfDeliveryEmails: ["a@empresa.com.br", "b@empresa.com.br", "c@empresa.com.br"]
  };
  const out = await dispatchNfseInvoiceEmail(inv, { autoTriggered: true });
  assert.strictEqual(out.sent, true);
  assert.strictEqual(sentEmails.length, 1, "Deve disparar 1 único e-mail com To + Cc");
  assert.strictEqual(sentEmails[0].recipient, "a@empresa.com.br");
  assert.deepStrictEqual(sentEmails[0].cc, ["b@empresa.com.br", "c@empresa.com.br"]);
  assert.deepStrictEqual(inv.emailedRecipients, ["a@empresa.com.br", "b@empresa.com.br", "c@empresa.com.br"]);
});
