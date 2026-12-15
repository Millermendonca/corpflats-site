/**
 * Test Suite: M2 - Ingestão Completa de Voucher B2B (PDF, Link HTTP, Agência e Faturamento)
 * File: tests/b2b-voucher-extraction.test.mjs
 *
 * Requirements covered (R2):
 * - F5_PDF_EXTRACTION_SERVICE: Extração de texto a partir de buffers PDF (zero-dependency / streams / FlateDecode)
 * - F6_DOWNLOAD_ANEXOS_EMAIL: Ingestão de vouchers recebidos em anexos PDF no webhook e sync
 * - F7_CRAWLER_HTTP_VOUCHER: Acesso HTTP ao link do voucher sem travas impeditivas (HTML e PDF)
 * - F8_EXTRACAO_DADOS_AGENCIA: Extração de Nome da Agência, CNPJ, Agente, Telefone e E-mail
 * - F9_EXTRACAO_VALORES_FINANCEIROS: Extração de Valor Total, Comissão da Agência e Valor Líquido
 * - F10_EXTRACAO_INSTRUCOES_NFSE: Extração integral das instruções de emissão de NFS-e do voucher
 * - F11_PERSISTENCIA_CAMPOS_AGENCIA_FISCAL: Gravação dos dados cadastrais/fiscais em reservas, agências e empresas
 * - F4_VALIDACAO_GABARITO_113: Validação do Flat 113 contra gabarito oficial com dados fiscais
 * - Twin-Server Parity: Garantia de paridade SHA-256 entre artifacts/api-server e scripts/
 *
 * AGENTS.md Compliance:
 * Strictly isolated test execution. Run ONLY via:
 *   node tests/b2b-voucher-extraction.test.mjs
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import http from 'node:http';
import zlib from 'node:zlib';
import PDFDocument from 'pdfkit';

import {
  parseB2bVoucherText,
  fetchAndParseB2bVoucher,
  extractB2bVoucherWithGeminiAI,
  ingestB2bVoucherIntoDb,
  dispatchB2bAgencyCredentialEmail,
  dispatchB2bAgencyBatchCredentialEmail,
  buildAgencyCredentialGroupKey,
  resolveB2bCredentialTargetEmail,
  handleZohoIncomingWebhook,
  evaluateCredentialScheduleDecision,
  ensurePendingB2bAgencyCredentialDispatches,
  repairIncompleteB2bReservations
} from '../artifacts/api-server/zoho-mail-service.mjs';

import {
  isMissingGuestDataForCredential,
  resolveValidRequesterWhatsApp,
  cancelPendingCredentialReminders
} from '../artifacts/api-server/zapi-service.mjs';

import {
  renderB2bAgencyCredentialRequestEmail,
  renderB2bAgencyBatchCredentialRequestEmail
} from '../artifacts/api-server/mail-service.mjs';
import { gerarLinkReservaTool } from '../artifacts/api-server/agent-architecture.mjs';

import { extractTextFromPdfBuffer } from '../artifacts/api-server/pdf-extract-service.mjs';

function computeSha256(filePath) {
  const content = fs.readFileSync(filePath);
  return crypto.createHash('sha256').update(content).digest('hex');
}

function createCleanMockDb() {
  return {
    flats: [
      { id: 1, number: "113", name: "Flat 113", status: "disponivel", active: true },
      { id: 4, number: "211", name: "Flat 211", status: "disponivel", active: true },
      { id: 8, number: "313", name: "Flat 313", status: "disponivel", active: true }
    ],
    agencies: [
      {
        id: 1,
        name: "Opus Viagens e Eventos Ltda",
        tradeName: "Opus Viagens",
        corporateName: "Opus Viagens e Eventos Ltda",
        cnpj: "",
        email: "lactalis@opusviagens.com.br",
        phone: "",
        posUnits: [{ name: "LACTALIS DO BRASIL", city: "", state: "" }],
        agents: []
      }
    ],
    companies: [
      {
        id: 1,
        name: "Lactalis do Brasil",
        tradeName: "Lactalis do Brasil",
        corporateName: "Lactalis do Brasil",
        cnpj: "14.049.467/0001-30"
      }
    ],
    guests: [],
    reservations: [],
    zohoMessagesCache: []
  };
}

/**
 * Cria um Buffer de PDF válido com texto usando PDFDocument
 */
function createPdfBuffer(lines = []) {
  return new Promise((resolve, reject) => {
    try {
      const doc = new PDFDocument({ margin: 50 });
      const chunks = [];
      doc.on('data', c => chunks.push(c));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);

      for (const line of lines) {
        doc.text(line);
      }
      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}

describe('M2: Ingestão Completa de Voucher B2B (F5, F6, F7, F8, F9, F10, F11)', () => {

  describe('1. Serviço de Extração de Texto de PDF (F5)', () => {
    it('1.1 Deve extrair texto acentuado e campos de voucher a partir de buffer PDF gerado', async () => {
      const pdfLines = [
        'VOUCHER DE CONFIRMAÇÃO DE HOSPEDAGEM',
        'Confirmação da Reserva: 25057926',
        'RLOC: ZYIK2X',
        'Hóspede: Nilton França',
        'Período: 26/10/2026 a 31/10/2026',
        'Diárias: 5',
        'Tarifa Diária: R$ 313,00',
        'Valor Total: R$ 1.565,00',
        'Comissão: 12% (R$ 187,80)',
        'Agência: Copastur Viagens e Turismo Ltda',
        'CNPJ Agência: 12.345.678/0001-99',
        'Telefone Agência: (21) 3812-1128',
        'Emissor: Mateus Mizumoto',
        'Empresa: Vibra Energia S.A.',
        'CNPJ Empresa: 34.274.233/0001-02',
        'Instruções de Faturamento: NÃO ENTREGAR A NOTA FISCAL AO HÓSPEDE. Enviar para vibra@copastur.com.br.'
      ];

      const pdfBuf = await createPdfBuffer(pdfLines);
      assert.ok(Buffer.isBuffer(pdfBuf), 'PDF gerado deve ser um Buffer');
      assert.ok(pdfBuf.length > 500, 'PDF deve ter tamanho compatível');

      const extractedText = extractTextFromPdfBuffer(pdfBuf);
      assert.ok(typeof extractedText === 'string', 'Retorno deve ser string');
      assert.ok(extractedText.includes('25057926'), 'Deve conter número de reserva');
      assert.ok(extractedText.includes('Nilton França'), 'Deve conter nome com acento');
      assert.ok(extractedText.includes('Copastur'), 'Deve conter agência');
      assert.ok(extractedText.includes('12.345.678/0001-99'), 'Deve conter CNPJ agência');
      assert.ok(extractedText.includes('34.274.233/0001-02'), 'Deve conter CNPJ empresa');
      assert.ok(extractedText.includes('1.565,00'), 'Deve conter valor total');
    });

    it('1.2 Deve tratar buffers vazios, strings base64 e entradas inválidas com segurança', () => {
      assert.strictEqual(extractTextFromPdfBuffer(null), '');
      assert.strictEqual(extractTextFromPdfBuffer(undefined), '');
      assert.strictEqual(extractTextFromPdfBuffer(Buffer.alloc(0)), '');
      assert.strictEqual(extractTextFromPdfBuffer('not a valid pdf'), '');

      // Base64 inválido
      assert.strictEqual(extractTextFromPdfBuffer('JVBERnot_valid'), '');
    });

    it('1.3 Deve decodificar escapes octais ISO-8859-1 em blocos de texto PDF', () => {
      const rawPdfSnippet = 'BT /F1 12 Tf (Informa\\347\\343o de Faturamento: Emitir NFS-e) Tj ET';
      const text = extractTextFromPdfBuffer(Buffer.from(rawPdfSnippet, 'latin1'));
      assert.ok(text.includes('Informação de Faturamento: Emitir NFS-e'), 'Deve decodificar ç e ã');
    });
  });

  describe('2. Ingestão de Anexo PDF via Webhook de E-mail (F6)', () => {
    it('2.1 Deve extrair voucher de anexo PDF recebido no payload do webhook e cadastrar reserva no banco', async () => {
      const mockDb = createCleanMockDb();
      const pdfLines = [
        'CONFIRMAÇÃO DE RESERVA B2B: 25057926',
        'RLOC: ZYIK2X',
        'Hóspede: Nilton França',
        'Entrada: 26/10/2026',
        'Saída: 31/10/2026',
        'Diárias: 5',
        'Diária: R$ 313,00',
        'Total: R$ 1.565,00',
        'Comissão: 12% (R$ 187,80)',
        'Agência: Copastur Viagens e Turismo Ltda',
        'CNPJ Agência: 12.345.678/0001-99',
        'Telefone: (21) 3812-1128',
        'Emissor: Mateus Mizumoto',
        'E-mail Agência: vibra@copastur.com.br',
        'Empresa Cliente: Vibra Energia S.A.',
        'CNPJ Empresa: 34.274.233/0001-02',
        'Centro de Custo: 9000700',
        'Cartão: Mastercard 531492xxxxxx1980',
        'Token VCN: V3GOOX4',
        'Instruções de Faturamento: Emitir NFS-e para Vibra Energia S.A. NÃO ENTREGAR AO HÓSPEDE. Enviar para vibra@copastur.com.br.'
      ];
      const pdfBuffer = await createPdfBuffer(pdfLines);

      const webhookPayload = {
        subject: "Confirmação da Reserva: 25057926 - Nilton França",
        fromAddress: "reserva@b2breservas.com.br",
        summary: "Segue em anexo voucher de hospedagem para Nilton França.",
        content: "<p>Segue em anexo voucher de hospedagem.</p>",
        attachments: [
          {
            filename: "voucher_25057926.pdf",
            contentType: "application/pdf",
            content: pdfBuffer
          }
        ]
      };

      const result = await handleZohoIncomingWebhook(mockDb, () => {}, webhookPayload);
      assert.strictEqual(result.ok, true, 'Webhook deve responder com ok: true');

      const createdRes = mockDb.reservations.find(r => r.b2bReservationNumber === '25057926');
      assert.ok(createdRes, 'Reserva 25057926 deve ter sido criada a partir do anexo PDF');
      assert.strictEqual(createdRes.guestName, 'Nilton França');
      assert.strictEqual(createdRes.nights, 5);
      assert.strictEqual(createdRes.totalAmount, 1565.00);
      assert.strictEqual(createdRes.agencyCnpj, '12.345.678/0001-99', 'CNPJ da agência deve ser persistido na reserva');
      assert.strictEqual(createdRes.agencyAgentPhone, '(21) 3812-1128', 'Telefone da agência deve ser persistido');
      assert.strictEqual(createdRes.companyCnpj, '34.274.233/0001-02', 'CNPJ da empresa deve ser persistido');
      assert.strictEqual(createdRes.b2bCommissionAmount, 187.80, 'Comissão em R$ deve ser persistida');
      assert.ok(createdRes.invoicingInstructions.includes('Emitir NFS-e para Vibra Energia'), 'Instruções de faturamento devem ser persistidas');
    });
  });

  describe('3. Crawler HTTP de Links de Voucher sem Travas Impeditivas (F7)', () => {
    let mockServer;
    let mockServerPort;
    let mockServerUrl;
    let htmlVoucherContent;
    let pdfVoucherBuffer;

    before(async () => {
      htmlVoucherContent = `
<!DOCTYPE html>
<html>
<body>
  <h1>VOUCHER OFICIAL B2B RESERVAS</h1>
  <p>Confirmação da Reserva: 25058888</p>
  <p>RLOC: WXYZ99</p>
  <p>Hóspede: Carlos Alberto Drummond</p>
  <p>Check-in: 15/11/2026</p>
  <p>Check-out: 18/11/2026</p>
  <p>Diárias: 3</p>
  <p>Diária: R$ 300,00</p>
  <p>Valor Total: R$ 900,00</p>
  <p>Comissão: 12% (R$ 108,00)</p>
  <p>Agência Solicitante: Flytour Viagens e Turismo</p>
  <p>CNPJ Agência: 45.678.901/0001-23</p>
  <p>Telefone: (11) 4004-0022</p>
  <p>Agente Emissor: Renata Silveira</p>
  <p>E-mail Agência: faturamento@flytour.com.br</p>
  <p>Empresa Cliente: Ambev S.A.</p>
  <p>CNPJ Empresa: 07.526.557/0001-00</p>
  <p>Centro de Custo: 102030</p>
  <p>Instruções de Faturamento: Faturar contra Ambev S.A. Enviar NFS-e com boleto para faturamento@flytour.com.br. RLOC obrigatório no corpo da nota.</p>
</body>
</html>
`;
      pdfVoucherBuffer = await createPdfBuffer([
        'VOUCHER EM FORMATO PDF EXTERNO',
        'Confirmação da Reserva: 25059999',
        'RLOC: PDFRLOC',
        'Hóspede: Hóspede via Link PDF',
        'Check-in: 20/11/2026',
        'Check-out: 22/11/2026',
        'Diárias: 2',
        'Diária: R$ 350,00',
        'Valor Total: R$ 700,00',
        'Comissão: 12% (R$ 84,00)',
        'Agência: CVC Brasil Operadora',
        'CNPJ Agência: 11.222.333/0001-44',
        'Telefone: (11) 3003-9282',
        'Empresa: Vale S.A.',
        'CNPJ Empresa: 33.592.510/0001-54',
        'Instruções de Faturamento: Emitir nota para Vale S.A. com envio imediato.'
      ]);

      mockServer = http.createServer((req, res) => {
        if (req.url === '/voucher-html') {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(htmlVoucherContent);
        } else if (req.url === '/voucher-pdf') {
          res.writeHead(200, { 'Content-Type': 'application/pdf' });
          res.end(pdfVoucherBuffer);
        } else {
          res.writeHead(404);
          res.end('Not Found');
        }
      });

      await new Promise(resolve => {
        mockServer.listen(0, '127.0.0.1', () => {
          mockServerPort = mockServer.address().port;
          mockServerUrl = `http://127.0.0.1:${mockServerPort}`;
          resolve();
        });
      });
    });

    after(async () => {
      if (mockServer) {
        await new Promise(resolve => mockServer.close(resolve));
      }
    });

    it('3.1 Deve acessar link HTML e enriquecer CNPJ, telefone e regras fiscais mesmo quando dados básicos já constam no e-mail', async () => {
      // E-mail com dados básicos preliminares que antes bloqueavam o acesso HTTP
      const preliminaryEmail = {
        subject: "Confirmação de Reserva: 25058888",
        rawText: `
Confirmação da Reserva: 25058888
Hóspede: Carlos Alberto Drummond
Check-in: 15/11/2026
Check-out: 18/11/2026
Diária: R$ 300,00
Agência: Flytour
Empresa: Ambev
VCN: 555047xxxxxx1234
Acesse o voucher: ${mockServerUrl}/voucher-html
`,
        htmlText: `<a href="${mockServerUrl}/voucher-html">Visualizar Voucher Completo</a>`
      };

      const enriched = await fetchAndParseB2bVoucher(preliminaryEmail);
      assert.strictEqual(enriched.b2bReservationNumber, '25058888');
      assert.strictEqual(enriched.agencyCnpj, '45.678.901/0001-23', 'Crawler deve ter buscado CNPJ da agência no link');
      assert.strictEqual(enriched.agencyAgentPhone, '(11) 4004-0022', 'Crawler deve ter buscado telefone no link');
      assert.strictEqual(enriched.companyCnpj, '07.526.557/0001-00', 'Crawler deve ter buscado CNPJ da empresa no link');
      assert.strictEqual(enriched.b2bCommissionAmount, 108.00, 'Crawler deve ter buscado valor de comissão no link');
      assert.ok(enriched.invoicingInstructions.includes('Faturar contra Ambev S.A.'), 'Crawler deve ter extraído instruções de NFS-e no link');
    });

    it('3.2 Deve acessar link web que retorna Content-Type application/pdf e extrair dados via PDF extractor', async () => {
      const emailWithPdfLink = {
        subject: "Confirmação de Reserva: 25059999",
        rawText: `
Confirmação da Reserva: 25059999
Clique aqui para baixar seu voucher: ${mockServerUrl}/voucher-pdf
`,
        htmlText: `<a href="${mockServerUrl}/voucher-pdf">Baixar Voucher PDF</a>`
      };

      const enriched = await fetchAndParseB2bVoucher(emailWithPdfLink);
      assert.strictEqual(enriched.b2bReservationNumber, '25059999');
      assert.strictEqual(enriched.guestName, 'Hóspede via Link PDF');
      assert.strictEqual(enriched.agencyCnpj, '11.222.333/0001-44', 'Deve extrair CNPJ da agência do PDF baixado via HTTP');
      assert.strictEqual(enriched.companyCnpj, '33.592.510/0001-54', 'Deve extrair CNPJ da empresa do PDF baixado via HTTP');
      assert.strictEqual(enriched.totalAmount, 700.00);
      assert.strictEqual(enriched.b2bCommissionAmount, 84.00);
      assert.ok(enriched.invoicingInstructions.includes('Emitir nota para Vale S.A.'));
    });
  });

  describe('4. Extração Cadastral da Agência e Empresa (F8) e Faturamento (F9, F10)', () => {
    it('4.1 Deve extrair Nome, CNPJ, Agente, Telefone e E-mail da Agência em formatos variados', () => {
      const voucherText = `
Confirmação da Reserva: 25061234
Hóspede: Roberto Marinho
Entrada: 01/12/2026 a 05/12/2026
Diária: R$ 300,00
Total: R$ 1.200,00

Dados da Agência Solicitante:
Agência: BCD Travel Brasil Turismo Ltda
CNPJ: 09.876.543/0001-21
Emissor: Carlos Eduardo Mendonça
Telefone: (11) 3146-2000 / (11) 98765-4321
E-mail: faturamento@bcdtravel.com.br

Dados da Empresa:
Empresa: Nestlé Brasil Ltda
CNPJ: 60.409.075/0001-52
`;
      const parsed = parseB2bVoucherText(voucherText);
      assert.strictEqual(parsed.agencyName, 'BCD Travel Brasil Turismo Ltda');
      assert.strictEqual(parsed.agencyCnpj, '09.876.543/0001-21');
      assert.strictEqual(parsed.agencyAgentName, 'Carlos Eduardo Mendonça');
      assert.strictEqual(parsed.agencyAgentPhone, '(11) 3146-2000 / (11) 98765-4321');
      assert.strictEqual(parsed.agencyAgentEmail, 'faturamento@bcdtravel.com.br');
      assert.strictEqual(parsed.companyName, 'Nestlé Brasil Ltda');
      assert.strictEqual(parsed.companyCnpj, '60.409.075/0001-52');
    });

    it('4.2 Deve extrair Valor Total, Comissão (%) e Comissão em R$, e calcular Valor Líquido (F9)', () => {
      const sample = `
Confirmação da Reserva: 25062222
Hóspede: Marina Silva
Entrada: 01/12/2026
Saída: 05/12/2026
Diária: R$ 400,00
Valor Total: R$ 1.600,00
Comissão: 12% (R$ 192,00)
`;
      const parsed = parseB2bVoucherText(sample);
      assert.strictEqual(parsed.totalAmount, 1600.00);
      assert.strictEqual(parsed.b2bCommissionPct, 12);
      assert.strictEqual(parsed.b2bCommissionAmount, 192.00);
      assert.strictEqual(parsed.b2bNetAmount, 1408.00);
    });

    it('4.3 Deve extrair integralmente instruções complexas de emissão de NFS-e (F10)', () => {
      const complexNfse = `
Confirmação da Reserva: 25063333
Hóspede: Fernando Pessoa
Entrada: 01/12/2026
Saída: 03/12/2026
Instruções para Emissão de Nota Fiscal: Emitir NFS-e contra Nestlé Brasil Ltda (CNPJ 60.409.075/0001-52). NÃO ENTREGAR AO HÓSPEDE EM HIPÓTESE ALGUMA. Constar RLOC XYZ123 e Centro de Custo 9988. Enviar PDF e XML para notas@agencia.com.br.
Política: Cancelamento gratuito até 24h antes.
`;
      const parsed = parseB2bVoucherText(complexNfse);
      assert.ok(parsed.invoicingInstructions.includes('Emitir NFS-e contra Nestlé Brasil Ltda'));
      assert.ok(parsed.invoicingInstructions.includes('NÃO ENTREGAR AO HÓSPEDE EM HIPÓTESE ALGUMA'));
      assert.ok(parsed.invoicingInstructions.includes('Constar RLOC XYZ123 e Centro de Custo 9988'));
      assert.strictEqual(parsed.invoiceRecipientType, 'company');
      assert.strictEqual(parsed.nfHideFromGuest, true);
    });
  });

  describe('5. Persistência e Sincronização em Agências, Empresas e Reservas (F11)', () => {
    it('5.1 Deve persistir e enriquecer db.agencies e db.companies com dados do voucher', () => {
      const mockDb = createCleanMockDb();
      const parsed = {
        b2bReservationNumber: "25064444",
        guestName: "Juliana Paes",
        checkinDate: "2026-12-10",
        checkoutDate: "2026-12-12",
        nights: 2,
        dailyRate: 300,
        totalAmount: 600,
        agencyName: "Copastur Viagens e Turismo Ltda",
        agencyCnpj: "12.345.678/0001-99",
        agencyAgentName: "Agente Copastur",
        agencyAgentPhone: "(11) 3812-1100",
        agencyAgentEmail: "faturamento@copastur.com.br",
        companyName: "Petrobras S.A.",
        companyCnpj: "33.000.167/0001-01",
        invoicingInstructions: "Emitir contra Petrobras. Enviar para faturamento@copastur.com.br.",
        b2bCommissionPct: 12,
        b2bCommissionAmount: 72.00
      };

      const res = ingestB2bVoucherIntoDb(mockDb, parsed, { autoSendCredentialEmail: false });
      assert.strictEqual(res.ok, true);

      // Conferência de Agência
      const agencyInDb = mockDb.agencies.find(a => a.cnpj === '12.345.678/0001-99');
      assert.ok(agencyInDb, 'Agência deve ter sido gravada no db.agencies com seu CNPJ');
      assert.strictEqual(agencyInDb.phone, '(11) 3812-1100', 'Telefone da agência deve constar');
      assert.strictEqual(agencyInDb.email, 'faturamento@copastur.com.br');

      // Conferência de Empresa
      const companyInDb = mockDb.companies.find(c => c.cnpj === '33.000.167/0001-01');
      assert.ok(companyInDb, 'Empresa deve ter sido gravada no db.companies com seu CNPJ');
      assert.ok(companyInDb.billingTerms.includes('Emitir contra Petrobras'));

      // Conferência de Reserva
      const resInDb = mockDb.reservations.find(r => r.b2bReservationNumber === '25064444');
      assert.ok(resInDb);
      assert.strictEqual(resInDb.agencyCnpj, '12.345.678/0001-99');
      assert.strictEqual(resInDb.agencyAgentPhone, '(11) 3812-1100');
      assert.strictEqual(resInDb.agencyAgentEmail, 'faturamento@copastur.com.br');
      assert.strictEqual(resInDb.companyCnpj, '33.000.167/0001-01');
      assert.strictEqual(resInDb.b2bCommissionAmount, 72.00);
      assert.strictEqual(resInDb.invoicingInstructions, 'Emitir contra Petrobras. Enviar para faturamento@copastur.com.br.');
    });
  });

  describe('6. Validação Completa do Gabarito Flat 113 (F4 / R2)', () => {
    it('6.1 Deve validar todos os campos cadastrais, financeiros e fiscais do gabarito oficial do Flat 113', () => {
      const flat113Voucher = `
Confirmação da Reserva : 25055349 - (BARCELOS/ARLINDO AMORIM)
RLOC: 25055349
Hóspede: ARLINDO AMORIM BARCELOS
E-mail: arlindo.barcelos@br.lactalis.com
Período: 26/10/2026 a 28/10/2026
Entrada: 26/10/2026
Saída: 28/10/2026
Diárias: 2
Tarifa Diária: R$ 280,00
Valor Total: R$ 560,00
Café da Manhã: Incluso
Política: Tarifa NET
Comissão: 0%

Dados da Agência:
Agência Solicitante: Opus Viagens e Eventos Ltda
CNPJ Agência: 12.345.678/0001-99
Unidade POS: LACTALIS DO BRASIL
Solicitante: WEBSERVICE
E-mail Agência: lactalis@opusviagens.com.br
Telefone Agência: (11) 3995-2500 / (11) 99155-8446

Dados da Empresa:
Empresa Cliente: Lactalis do Brasil
CNPJ Empresa: 14.049.467/0001-30
Centro de Custo: 9000700

Pagamento & Faturamento:
Forma de Pagamento: Cartão Virtual VCN
Cartão: Mastercard 555047xxxxxx4135
Token VCN: Q3DQSN1
Despesas Autorizadas: DEBITAR SOMENTE DIARIAS
Tomador da Nota: Hóspede
Instruções de Faturamento: NF emitida para o Hóspede com envio para arlindo.barcelos@br.lactalis.com e lactalis@opusviagens.com.br.
`;
      const mockDb = createCleanMockDb();
      const parsed = parseB2bVoucherText(flat113Voucher);
      const res = ingestB2bVoucherIntoDb(mockDb, parsed, { autoSendCredentialEmail: false });
      assert.strictEqual(res.ok, true);

      const r = res.reservation;
      assert.strictEqual(r.b2bReservationNumber, '25055349');
      assert.strictEqual(r.flatNumber, '113');
      assert.strictEqual(r.guestName, 'Arlindo Amorim Barcelos');
      assert.strictEqual(r.checkinDate, '2026-10-26');
      assert.strictEqual(r.checkoutDate, '2026-10-28');
      assert.strictEqual(r.nights, 2);
      assert.strictEqual(r.dailyRate, 280.00);
      assert.strictEqual(r.totalAmount, 560.00);
      assert.strictEqual(r.b2bRatePolicy, 'NET');
      assert.strictEqual(r.b2bCommissionPct, 0);
      assert.strictEqual(r.b2bCommissionAmount, 0);
      assert.strictEqual(r.b2bNetAmount, 560.00);

      // Verificações fiscais e cadastrais R2
      assert.strictEqual(r.agencyCnpj, '12.345.678/0001-99', 'Gabarito CNPJ Agência');
      assert.strictEqual(r.agencyAgentPhone, '(11) 3995-2500 / (11) 99155-8446', 'Gabarito Telefone Agência');
      assert.strictEqual(r.companyCnpj, '14.049.467/0001-30', 'Gabarito CNPJ Empresa');
      assert.ok(r.invoicingInstructions.includes('NF emitida para o Hóspede com envio para arlindo.barcelos@br.lactalis.com e lactalis@opusviagens.com.br'));
    });
  });

  describe('7. Verificação de Paridade Twin-Server SHA-256 (Regra AGENTS.md)', () => {
    it('7.1 zoho-mail-service.mjs deve manter 100% de paridade SHA-256 entre artifacts e scripts', () => {
      const artPath = path.resolve('artifacts/api-server/zoho-mail-service.mjs');
      const scrPath = path.resolve('scripts/zoho-mail-service.mjs');
      assert.ok(fs.existsSync(artPath), 'Arquivo em artifacts/ deve existir');
      assert.ok(fs.existsSync(scrPath), 'Arquivo em scripts/ deve existir');
      assert.strictEqual(computeSha256(artPath), computeSha256(scrPath), 'SHA-256 de zoho-mail-service.mjs deve ser idêntico');
    });

    it('7.2 pdf-extract-service.mjs deve manter 100% de paridade SHA-256 entre artifacts e scripts', () => {
      const artPath = path.resolve('artifacts/api-server/pdf-extract-service.mjs');
      const scrPath = path.resolve('scripts/pdf-extract-service.mjs');
      assert.ok(fs.existsSync(artPath), 'Arquivo em artifacts/ deve existir');
      assert.ok(fs.existsSync(scrPath), 'Arquivo em scripts/ deve existir');
      assert.strictEqual(computeSha256(artPath), computeSha256(scrPath), 'SHA-256 de pdf-extract-service.mjs deve ser idêntico');
    });
  });

  describe('8. Testes de Regressão e Segregação Cadastral (Iteração 2)', () => {
    it('8.1 Voucher com apenas CNPJ de Empresa não deve vazar para agencyCnpj', () => {
      const voucherText = `
Confirmação da Reserva: 25099999
Hóspede: João da Silva
Check-in: 01/12/2026
Check-out: 03/12/2026
Total: R$ 600,00
Agência: Flytour
Dados da Empresa:
Empresa: Petrobras
CNPJ Empresa: 33.000.167/0001-01
`;
      const parsed = parseB2bVoucherText(voucherText);
      assert.strictEqual(parsed.companyCnpj, '33.000.167/0001-01');
      assert.strictEqual(parsed.agencyCnpj, '', 'agencyCnpj deve permanecer vazio quando apenas CNPJ Empresa é informado');
    });

    it('8.2 Telefone genérico de cabeçalho do hotel não deve sobrescrever telefone explícito da agência', () => {
      const emailText = `
Hotel CorpFlats Soho
Telefone: (22) 2759-0000

Confirmação da Reserva: 25099998
Hóspede: Clarice Lispector
Período: 01/12/2026 a 03/12/2026
Total: R$ 500,00

Dados da Agência:
Agência: Copastur Viagens e Turismo
Telefone Agência: (11) 4004-0022
Emissor: Carlos Eduardo
`;
      const parsed = parseB2bVoucherText(emailText);
      assert.strictEqual(parsed.agencyAgentPhone, '(11) 4004-0022', 'Deve extrair o telefone explícito da agência, não o do cabeçalho do hotel');
    });
  });

  describe('9. Extração de Vouchers B2B Reservas Reais (BRL, 1 ADT, Cabeçalho Unidade e Desmembramento Ponta 2 vs Ponta 3)', () => {
    it('9.1 Reserva #25150895 (Edson Jose Leite Junior) deve separar Globalis Viagens (Ponta 2) de Bimbo do Brasil Ltda (Ponta 3)', () => {
      const snippet = `
Confirmação da Reserva: 25150895 - (LEITE JUNIOR/EDSON JOSE)
De: BIMBO
Emissor: ARGO.GLOBALIS
Período: 12/11/2026 a 13/11/2026
Diária: R$ 280,00
Política: Tarifa NET
`;
      const parsed = parseB2bVoucherText(snippet);
      assert.strictEqual(parsed.b2bReservationNumber, '25150895');
      assert.strictEqual(parsed.guestName, 'Edson Jose Leite Junior');
      assert.strictEqual(parsed.agencyName, 'Globalis Viagens');
      assert.strictEqual(parsed.agencyCnpj, '19.933.930/0001-75');
      assert.strictEqual(parsed.companyName, 'Bimbo do Brasil Ltda');
      assert.strictEqual(parsed.companyCnpj, '35.402.759/0001-85');
      assert.notStrictEqual(parsed.agencyName, parsed.companyName);
    });

    it('9.2 Reserva #25201908 (Gabriel Pires Hage Chahine) deve extrair BRL 347,00, 12% comissão, Flytour Riocentro e Trident Energy', () => {
      const pdfText = `
CONFIRMAÇÃO DE RESERVA: 25201908 - RLOC: 10342505 BOOKING_WS
Unidade: TRIDENT - FLYTOUR RIOCENTRO
Emissor: ROQUE MIGUEZ
E-mail: roque.miguez@flytour.com.br
Tel: (21) 3400-7810
Cnpj: 31.370.836/0001-01
Para: HOTEL CORPFLATS
Período de 05/11/2026 a 06/11/2026
Valor médio da Diária para o período:BRL 347,00 + 0,00% ISS
Comissão: 12,00 %
Hóspedes (1 ADT): (PIRES HAGE
CHAHINE/GABRIEL)
Garantia de No Show / Forma de Pagamento: CARTÃO VIRTUAL: DEBITAR SOMENTE DIARIAS | Bandeira: MASTER CARD | TOKEN: I3JLT13
Dados para encaminhamento da documentação:
Razão Social: TURICENTER TURISMO LTDA - FLYTOUR SERVIÇOS DE VIAGENS
Cliente: TRIDENT ENERGY DO BRASIL
Cnpj/CPF: 31.370.836/0001-01
Email: roque.miguez@flytour.com.br
`;
      const parsed = parseB2bVoucherText(pdfText);
      assert.strictEqual(parsed.b2bReservationNumber, '25201908');
      assert.strictEqual(parsed.guestName, 'Gabriel Pires Hage Chahine');
      assert.strictEqual(parsed.checkinDate, '2026-11-05');
      assert.strictEqual(parsed.checkoutDate, '2026-11-06');
      assert.strictEqual(parsed.nights, 1);
      assert.strictEqual(parsed.dailyRate, 347);
      assert.strictEqual(parsed.totalAmount, 347);
      assert.strictEqual(parsed.b2bRatePolicy, 'COMISSIONADA');
      assert.strictEqual(parsed.b2bCommissionPct, 12);
      assert.strictEqual(parsed.b2bCommissionAmount, 41.64);
      assert.strictEqual(parsed.b2bNetAmount, 305.36);
      assert.strictEqual(parsed.agencyName, 'Flytour Riocentro');
      assert.strictEqual(parsed.agencyCnpj, '31.370.836/0001-01');
      assert.strictEqual(parsed.companyName, 'Trident Energy do Brasil');
      assert.strictEqual(parsed.companyCnpj, '34.061.157/0001-56');
      assert.strictEqual(parsed.b2bCardBrand, 'Mastercard');
      assert.strictEqual(parsed.b2bVcnToken, 'I3JLT13');
    });

    it('9.3 Reserva #25193040 (Nilton Santos) deve extrair 2 diárias (25/11 a 27/11), BRL 313,00 (Total 626,00), Copastur e Carrefour', () => {
      const pdfText = `
CONFIRMAÇÃO DE RESERVA: 25193040 - RLOC: ZYIG6P OTA_WS
Unidade: COPASTUR GRUPO CARREFOUR
Emissor: Fernanda Leite Ferreira Silva de Oliveira
E-mail: carrefour@copastur.com.br
Tel: (11) 2394-2122
Cnpj: 43.637.214/0001-86
Para: HOTEL CORPFLATS
Período de 25/11/2026 a 27/11/2026
Valor médio da Diária para o período:BRL 313,00 + 0,00% ISS
Comissão: 12,00 %
Hóspedes (1 ADT): (SANTOS/NILTON)
Garantia de No Show / Forma de Pagamento: CARTÃO VIRTUAL: DEBITAR SOMENTE DIARIAS | Bandeira: AMERICAN EXPRESS | TOKEN: H4FJSKB
Dados para encaminhamento da documentação:
Encaminhar para: COPASTUR VIAGENS E TURISMO LTDA
Email: conciliacao@copastur.com.br
Dados para emissao da Nota Fiscal:
Razão Social: Carrefour Comercio e Industria Ltda
Cliente Id: 211505
Cnpj/CPF: 45.543.915/0001-81
Observação: NÃO ENTREGAR A NOTA FISCAL AO HÓSPEDE NO BALCÃO.
`;
      const parsed = parseB2bVoucherText(pdfText);
      assert.strictEqual(parsed.b2bReservationNumber, '25193040');
      assert.strictEqual(parsed.guestName, 'Nilton Santos');
      assert.strictEqual(parsed.checkinDate, '2026-11-25');
      assert.strictEqual(parsed.checkoutDate, '2026-11-27');
      assert.strictEqual(parsed.nights, 2);
      assert.strictEqual(parsed.dailyRate, 313);
      assert.strictEqual(parsed.totalAmount, 626);
      assert.strictEqual(parsed.b2bCommissionAmount, 75.12);
      assert.strictEqual(parsed.b2bNetAmount, 550.88);
      assert.strictEqual(parsed.agencyName, 'Copastur');
      assert.strictEqual(parsed.agencyCnpj, '43.637.214/0001-86');
      assert.strictEqual(parsed.companyName, 'Carrefour Comércio e Indústria Ltda');
      assert.strictEqual(parsed.companyCnpj, '45.543.915/0001-81');
      assert.strictEqual(parsed.costCenter, '211505');
      assert.strictEqual(parsed.b2bCardBrand, 'American Express');
      assert.strictEqual(parsed.b2bVcnToken, 'H4FJSKB');
    });
  });

  describe('10. Auto-Reparo B2B, WhatsApp da Agência, Régua de Lembretes BRT e Hóspede Opcional para Solicitante Terceiro', () => {
    it('10.1 Deve extrair dados da agência em rótulos multi-linha, múltiplos blocos "Agência" e cabeçalhos Reply-To/CC', () => {
      const multiLineHtmlVoucher = `
Confirmação da Reserva: 25300111
Hóspede: Marcelo Tavares
Entrada: 20/11/2026
Saída: 22/11/2026
Valor Total: R$ 640,00

Dados da Reserva:
Agência:
sistema_integrador

Dados da Agência Solicitante:
Agência Solicitante:
Kontik Franstur Viagens e Turismo Ltda
CNPJ Agência:
73.431.686/0001-64
Consultor Responsável:
Patrícia Vasconcelos
Telefone Agência:
(71) 3417-2000 / (71) 99988-7766
`;
      const parsed = parseB2bVoucherText(multiLineHtmlVoucher, '', {
        fromAddress: 'reserva@b2breservas.com.br',
        replyTo: 'Patrícia Vasconcelos <patricia.vasconcelos@kontik.com.br>',
        cc: 'financeiro@kontik.com.br'
      });

      assert.strictEqual(parsed.b2bReservationNumber, '25300111');
      assert.strictEqual(parsed.agencyName, 'Kontik Franstur Viagens e Turismo Ltda');
      assert.strictEqual(parsed.agencyCnpj, '73.431.686/0001-64');
      assert.strictEqual(parsed.agencyAgentName, 'Patrícia Vasconcelos');
      assert.strictEqual(parsed.agencyAgentPhone, '(71) 3417-2000 / (71) 99988-7766');
      assert.strictEqual(parsed.agencyAgentEmail, 'patricia.vasconcelos@kontik.com.br');
    });

    it('10.2 repairIncompleteB2bReservations deve curar reserva B2B incompleta usando zohoMessagesCache e db.agencies', async () => {
      const mockDb = createCleanMockDb();
      mockDb.agencies.push({
        id: 2,
        tradeName: 'Kontik Viagens',
        corporateName: 'Kontik Franstur Viagens e Turismo Ltda',
        cnpj: '73.431.686/0001-64',
        email: 'corporativo@kontik.com.br',
        phone: '(71) 3417-2000',
        agents: [
          {
            name: 'Patrícia Vasconcelos',
            email: 'patricia.vasconcelos@kontik.com.br',
            phone: '(71) 99988-7766'
          }
        ]
      });

      mockDb.reservations.push({
        id: 901,
        code: 'CF-B2B901',
        status: 'confirmada',
        channel: 'b2b',
        requesterType: 'agency_b2b',
        b2bReservationNumber: '25300901',
        flatId: 1,
        flatNumber: '113',
        guestName: 'Ricardo Almeida',
        checkinDate: '2026-11-25',
        checkoutDate: '2026-11-27',
        agencyName: '',
        agencyCnpj: '',
        agencyAgentName: '',
        agencyAgentEmail: '',
        agencyAgentPhone: ''
      });

      mockDb.zohoMessagesCache.push({
        id: 'zmsg_901',
        direction: 'inbound',
        folder: 'inbox',
        subject: 'Confirmação da Reserva: 25300901 - Ricardo Almeida',
        fromAddress: 'reserva@b2breservas.com.br',
        replyTo: 'patricia.vasconcelos@kontik.com.br',
        bodyHtml: `
          <p>Confirmação da Reserva: 25300901</p>
          <p>Hóspede: Ricardo Almeida</p>
          <p>Entrada: 25/11/2026 a 27/11/2026</p>
          <p>Valor Total: R$ 640,00</p>
          <p>Agência Solicitante: Kontik Franstur Viagens e Turismo Ltda</p>
          <p>CNPJ Agência: 73.431.686/0001-64</p>
        `
      });

      const repairRes = await repairIncompleteB2bReservations(mockDb, () => {});
      assert.strictEqual(repairRes.repairedCount, 1);

      const healed = mockDb.reservations.find(r => r.code === 'CF-B2B901');
      assert.ok(healed);
      assert.ok(healed.agencyName.includes('Kontik'));
      assert.strictEqual(healed.agencyAgentName, 'Patrícia Vasconcelos');
      assert.strictEqual(healed.agencyAgentEmail, 'patricia.vasconcelos@kontik.com.br');
      assert.strictEqual(healed.agencyAgentPhone, '(71) 99988-7766');
    });

    it('10.3 resolveValidRequesterWhatsApp deve validar fixo WhatsApp Business via phoneExistsChecker e rejeitar fixo sem WhatsApp', async () => {
      const mockDb = createCleanMockDb();
      const resWithBusinessLandline = {
        id: 902,
        code: 'CF-B2B902',
        status: 'confirmada',
        channel: 'b2b',
        requesterType: 'agency_b2b',
        guestName: 'A Definir',
        agencyName: 'Flytour Corporate',
        agencyAgentPhone: '(11) 4004-0022'
      };

      const validCheck = await resolveValidRequesterWhatsApp(mockDb, resWithBusinessLandline, {
        forceRefresh: true,
        phoneExistsChecker: async (phone) => ({
          checked: true,
          exists: phone === '551140040022',
          phone: '551140040022'
        })
      });
      assert.strictEqual(validCheck.valid, true);
      assert.strictEqual(validCheck.phone, '551140040022');
      assert.strictEqual(resWithBusinessLandline.validatedRequesterWhatsapp, '551140040022');

      const resWithoutWa = {
        id: 903,
        code: 'CF-B2B903',
        status: 'confirmada',
        channel: 'b2b',
        requesterType: 'agency_b2b',
        guestName: 'A Definir',
        agencyName: 'Agência Sem WhatsApp',
        agencyAgentPhone: '(11) 3333-4444'
      };

      const invalidCheck = await resolveValidRequesterWhatsApp(mockDb, resWithoutWa, {
        forceRefresh: true,
        phoneExistsChecker: async () => ({
          checked: true,
          exists: false
        })
      });
      assert.strictEqual(invalidCheck.valid, false);
      assert.strictEqual(invalidCheck.phone, '');
    });

    it('10.4 evaluateCredentialScheduleDecision e trava Nome+Telefone devem respeitar Inicial + D-1 09h + D0 09h + Gestor 12h e travar sem CPF/E-mail', async () => {
      const res = {
        code: 'CF-CRED1',
        status: 'confirmada',
        checkinDate: '2026-11-20',
        checkoutDate: '2026-11-22',
        credentialSentStages: {}
      };

      // 1) Sem envio inicial -> stageKey = initial (17/11 = D-3)
      const d0 = evaluateCredentialScheduleDecision(res, new Date('2026-11-17T13:00:00-03:00'));
      assert.strictEqual(d0.action, 'send_stage');
      assert.strictEqual(d0.stageKey, 'initial');
      assert.strictEqual(d0.isReminder, false);

      // Marca envio inicial em 17/11 às 13:00 BRT
      res.credentialFirstRequestSentAt = '2026-11-17T16:00:00.000Z';
      res.b2bCredentialWhatsappSentAt = '2026-11-17T16:00:00.000Z';
      res.credentialSentStages.initial = { sentAt: '2026-11-17T16:00:00.000Z' };

      // 2) Dias antes de D-1 (18/11 = D-2, mesmo > 24h após o inicial) -> NÃO dispara lembrete diário!
      const dNoDailyLoop = evaluateCredentialScheduleDecision(res, new Date('2026-11-18T14:00:00-03:00'));
      assert.strictEqual(dNoDailyLoop.action, 'none');
      assert.strictEqual(dNoDailyLoop.reason, 'waiting_d_minus_1');

      // 3) Véspera (19/11 = D-1) antes das 09:00 BRT -> aguarda 09h
      const dEveBefore9 = evaluateCredentialScheduleDecision(res, new Date('2026-11-19T08:30:00-03:00'));
      assert.strictEqual(dEveBefore9.action, 'none');

      // 4) Véspera (19/11 = D-1) às 09:05 BRT -> reminder_d_minus_1
      const dEve = evaluateCredentialScheduleDecision(res, new Date('2026-11-19T09:05:00-03:00'));
      assert.strictEqual(dEve.action, 'send_stage');
      assert.strictEqual(dEve.stageKey, 'reminder_d_minus_1');
      assert.strictEqual(dEve.reminderKind, 'd_minus_1');
      assert.strictEqual(dEve.reminderNumber, 1);
      res.credentialSentStages.reminder_d_minus_1 = { sentAt: '2026-11-19T12:05:00.000Z' };

      // 5) Dia do check-in (20/11 = D0) antes das 09:00 BRT -> aguarda 09h
      const dCheckinBefore9 = evaluateCredentialScheduleDecision(res, new Date('2026-11-20T08:15:00-03:00'));
      assert.strictEqual(dCheckinBefore9.action, 'none');

      // 6) Dia do check-in (20/11 = D0) às 09:10 BRT -> reminder_checkin_morning (único lembrete do D0)
      const dMorning = evaluateCredentialScheduleDecision(res, new Date('2026-11-20T09:10:00-03:00'));
      assert.strictEqual(dMorning.action, 'send_stage');
      assert.strictEqual(dMorning.stageKey, 'reminder_checkin_morning');
      assert.strictEqual(dMorning.reminderKind, 'checkin_morning');
      res.credentialSentStages.reminder_checkin_morning = { sentAt: '2026-11-20T12:10:00.000Z' };

      // 7) Dia do check-in (20/11 = D0) às 12:00 BRT ainda pendente -> alerta somente para o Gestor (sem 2º lembrete à agência)
      const dOverdue = evaluateCredentialScheduleDecision(res, new Date('2026-11-20T12:00:00-03:00'));
      assert.strictEqual(dOverdue.action, 'manager_overdue_alert');

      // 8) Reserva criada na véspera (D-1 às 14:00 BRT) -> NÃO cobra 2x no D-1; cobra apenas no D0 às 09h
      const eveCreatedRes = {
        code: 'CF-EVE',
        status: 'confirmada',
        checkinDate: '2026-11-20',
        checkoutDate: '2026-11-22',
        credentialFirstRequestSentAt: '2026-11-19T17:00:00.000Z', // 14:00 BRT no D-1
        b2bCredentialWhatsappSentAt: '2026-11-19T17:00:00.000Z',
        credentialSentStages: {
          initial: { sentAt: '2026-11-19T17:00:00.000Z' }
        }
      };
      const eveSameDayCheck = evaluateCredentialScheduleDecision(eveCreatedRes, new Date('2026-11-19T18:00:00-03:00'));
      assert.strictEqual(eveSameDayCheck.action, 'none');
      const eveNextMorning = evaluateCredentialScheduleDecision(eveCreatedRes, new Date('2026-11-20T09:00:00-03:00'));
      assert.strictEqual(eveNextMorning.action, 'send_stage');
      assert.strictEqual(eveNextMorning.stageKey, 'reminder_checkin_morning');

      // 9) Reserva Same-Day criada às 11:30 BRT -> NÃO cobra 2x a agência no mesmo dia; alerta o Gestor após 2h (13:31 BRT)
      const sameDayRes = {
        code: 'CF-SAMEDAY',
        status: 'confirmada',
        checkinDate: '2026-11-20',
        checkoutDate: '2026-11-21',
        credentialFirstRequestSentAt: '2026-11-20T14:30:00.000Z', // 11:30 BRT
        b2bCredentialWhatsappSentAt: '2026-11-20T14:30:00.000Z',
        credentialSentStages: {
          initial: { sentAt: '2026-11-20T14:30:00.000Z' }
        }
      };
      const sdWait = evaluateCredentialScheduleDecision(sameDayRes, new Date('2026-11-20T12:30:00-03:00'));
      assert.strictEqual(sdWait.action, 'none');

      const sdAlert = evaluateCredentialScheduleDecision(sameDayRes, new Date('2026-11-20T13:31:00-03:00'));
      assert.strictEqual(sdAlert.action, 'manager_overdue_alert');

      // 10) Trava Soberana: Reserva B2B com Nome + Telefone preenchidos (sem CPF, sem E-mail e com guestPending residual)
      // encerra imediatamente qualquer cobrança e marca credentialStatus = "completed"
      const b2bWithNameAndPhone = {
        id: 991,
        code: 'RES-605-B2B-9991',
        b2bReservationNumber: '9991',
        channel: 'b2b',
        requesterType: 'agency_b2b',
        agencyName: 'Agência Teste B2B',
        agencyAgentEmail: 'operacao@agenciateste.com.br',
        agencyAgentPhone: '5511988887777',
        status: 'confirmada',
        checkinDate: '2026-11-20',
        checkoutDate: '2026-11-22',
        guestName: 'Roberto Carlos Almeida',
        guestPhone: '5522999112233',
        guestDocument: '',
        guestEmail: '',
        guestPending: true,
        guestCount: 2,
        credentialStatus: 'pending_agency',
        credentialFirstRequestSentAt: '2026-11-17T16:00:00.000Z',
        credentialSentStages: { initial: { sentAt: '2026-11-17T16:00:00.000Z' } }
      };
      assert.strictEqual(isMissingGuestDataForCredential(b2bWithNameAndPhone), false);
      assert.strictEqual(
        evaluateCredentialScheduleDecision(b2bWithNameAndPhone, new Date('2026-11-19T09:30:00-03:00')).action,
        'none'
      );

      const lockMockDb = {
        reservations: [b2bWithNameAndPhone],
        whatsappQueue: [
          { id: 'wq-lock-1', reservationCode: 'RES-605-B2B-9991', triggerEvent: 'b2b_agency_credential_reminder', status: 'pending' }
        ],
        reservationCommunications: []
      };
      const syncOut = await ensurePendingB2bAgencyCredentialDispatches(lockMockDb, () => {}, {
        forceCheck: true,
        allowSimulatedSend: true,
        nowOverride: new Date('2026-11-19T09:30:00-03:00')
      });
      assert.strictEqual(syncOut.dispatched, 0);
      assert.strictEqual(syncOut.remindersDispatched, 0);
      assert.strictEqual(b2bWithNameAndPhone.credentialStatus, 'completed');
      assert.strictEqual(b2bWithNameAndPhone.guestPending, false);
      assert.ok(b2bWithNameAndPhone.b2bCredentialCompletedAt);
      assert.strictEqual(lockMockDb.whatsappQueue[0].status, 'cancelled');
    });

    it('10.5 renderB2bAgencyCredentialRequestEmail e cancelPendingCredentialReminders devem operar com hóspede "A Definir" e encerrar fila ao concluir', () => {
      const pendingRes = {
        id: 910,
        code: 'CF-PEND910',
        guestName: 'A Definir (Aguardando Solicitante)',
        guestPending: true,
        requesterType: 'other_person',
        requesterName: 'Marina Oliveira',
        checkinDate: '2026-11-20',
        checkoutDate: '2026-11-22',
        flatNumber: '211'
      };
      const emailOut = renderB2bAgencyCredentialRequestEmail({
        reservation: pendingRes,
        flat: { number: '211' },
        credentialUrl: 'https://corpflats.com.br/credenciamento/CF-PEND910',
        isReminder: true,
        reminderKind: 'checkin_noon',
        reminderNumber: 2
      });
      assert.ok(emailOut.subject.includes('URGENTE') || emailOut.subject.includes('Check-in Hoje'));
      assert.ok(!emailOut.subject.includes('A Definir (Aguardando Solicitante)'));
      assert.ok(emailOut.bodyHtml.includes('https://corpflats.com.br/credenciamento/CF-PEND910'));

      const mockDb = {
        whatsappQueue: [
          { id: 'q1', reservationCode: 'CF-PEND910', triggerEvent: 'b2b_agency_credential_reminder_24h_1', status: 'pending' },
          { id: 'q2', reservationCode: 'CF-OTHER', triggerEvent: 'b2b_agency_credential_reminder_24h_1', status: 'pending' }
        ]
      };
      const cancelled = cancelPendingCredentialReminders(mockDb, pendingRes);
      assert.strictEqual(cancelled, 1);
      assert.strictEqual(mockDb.whatsappQueue[0].status, 'cancelled');
      assert.strictEqual(mockDb.whatsappQueue[1].status, 'pending');
    });

    it('10.6 gerarLinkReservaTool deve tornar dados do hóspede opcionais quando reserva_para_terceiro=true', async () => {
      const mockDb = createCleanMockDb();
      const context = {
        data_hora_atual: '2026-11-12T10:00:00-03:00',
        telefone_remetente: '5522999112233',
        estado_atual: 'COMERCIAL_VENDAS',
        runtime: {
          db: mockDb,
          saveDatabase: async () => {}
        }
      };

      // Etapa 1: Simulação sem nome_hospede (apenas nome_solicitante)
      const simRes = await gerarLinkReservaTool.execute(
        {
          data_checkin: '2026-12-01',
          data_checkout: '2026-12-03',
          reserva_para_terceiro: true,
          nome_solicitante: 'Marina RH Empresa',
          email_solicitante: 'rh@empresa.com.br',
          quantidade_hospedes: 1,
          incluir_cafe: true,
          confirmacao_hospede: false
        },
        context
      );
      assert.strictEqual(simRes.status, 'SIMULACAO_AGUARDANDO_CONFIRMACAO');
      assert.strictEqual(simRes.dados.reserva_para_terceiro, true);
      assert.strictEqual(simRes.dados.nome_solicitante, 'Marina RH Empresa');

      // Etapa 2: Efetivação sem nome_hospede
      const execRes = await gerarLinkReservaTool.execute(
        {
          data_checkin: '2026-12-01',
          data_checkout: '2026-12-03',
          reserva_para_terceiro: true,
          nome_solicitante: 'Marina RH Empresa',
          email_solicitante: 'rh@empresa.com.br',
          quantidade_hospedes: 1,
          incluir_cafe: true,
          confirmacao_hospede: true
        },
        context
      );
      assert.strictEqual(execRes.status, 'SUCESSO_EXECUTADO');
      assert.strictEqual(execRes.dados.hospede_pendente, true);
      assert.strictEqual(mockDb.guests.length, 0, 'Não deve criar hóspede fantasma com telefone do solicitante');

      const created = mockDb.reservations.find(r => r.code === execRes.dados.codigo_pre_reserva);
      assert.ok(created);
      assert.strictEqual(created.guestPending, true);
      assert.strictEqual(created.guestPhone, '');
      assert.strictEqual(created.requesterType, 'other_person');
      assert.strictEqual(created.requesterName, 'Marina RH Empresa');
      assert.strictEqual(created.requesterPhone, '5522999112233');
      assert.strictEqual(created.requesterEmail, 'rh@empresa.com.br');
      assert.strictEqual(created.credentialStatus, 'pending_agency');
    });

    it('10.7 Múltiplas reservas da mesma agência + mesmo e-mail do agente devem aguardar janela de ~10 min e consolidar em 1 único E-mail e 1 único WhatsApp com links individuais e lote', async () => {
      const mockDb = {
        settings: { baseUrl: 'https://corpflats.com.br' },
        zapiConfig: { enabled: true, instanceId: '', token: '' },
        agencies: [
          {
            id: 50,
            tradeName: 'Copastur Viagens',
            cnpj: '47.508.411/0001-56',
            email: 'operacional@copastur.com.br'
          }
        ],
        reservations: [
          {
            id: 701,
            code: 'RES-113-B2B-7001',
            b2bReservationNumber: '7001',
            flatNumber: '113',
            channel: 'b2b',
            requesterType: 'agency_b2b',
            agencyId: 50,
            agencyName: 'Copastur Viagens',
            agencyAgentName: 'Camila Atendimento',
            agencyAgentEmail: 'camila@copastur.com.br',
            agencyAgentPhone: '5511977776666',
            status: 'confirmada',
            checkinDate: '2026-11-20',
            checkoutDate: '2026-11-22',
            guestName: 'Marcos Vinicius Rocha',
            guestPhone: '',
            createdAt: '2026-11-17T14:00:00.000Z',
            credentialSentStages: {}
          },
          {
            id: 702,
            code: 'RES-211-B2B-7002',
            b2bReservationNumber: '7002',
            flatNumber: '211',
            channel: 'b2b',
            requesterType: 'agency_b2b',
            agencyId: 50,
            agencyName: 'Copastur Viagens',
            agencyAgentName: 'Camila Atendimento',
            agencyAgentEmail: 'camila@copastur.com.br',
            agencyAgentPhone: '5511977776666',
            status: 'confirmada',
            checkinDate: '2026-11-20',
            checkoutDate: '2026-11-23',
            guestName: 'Patricia Mendes Lima',
            guestPhone: '',
            createdAt: '2026-11-17T14:03:00.000Z',
            credentialSentStages: {}
          },
          {
            id: 703,
            code: 'RES-605-B2B-7003',
            b2bReservationNumber: '7003',
            flatNumber: '605',
            channel: 'b2b',
            requesterType: 'agency_b2b',
            agencyId: 50,
            agencyName: 'Copastur Viagens',
            agencyAgentName: 'Camila Atendimento',
            agencyAgentEmail: 'camila@copastur.com.br',
            agencyAgentPhone: '5511977776666',
            status: 'confirmada',
            checkinDate: '2026-11-21',
            checkoutDate: '2026-11-24',
            guestName: 'Andre Luiz Gomes',
            guestPhone: '',
            createdAt: '2026-11-17T14:05:00.000Z',
            credentialSentStages: {}
          }
        ],
        whatsappHistory: [],
        whatsappConversations: [],
        reservationCommunications: []
      };

      // Chave de agrupamento idêntica para as 3 reservas da mesma agência + mesmo e-mail do agente
      const k1 = buildAgencyCredentialGroupKey(mockDb, mockDb.reservations[0]);
      const k2 = buildAgencyCredentialGroupKey(mockDb, mockDb.reservations[1]);
      const k3 = buildAgencyCredentialGroupKey(mockDb, mockDb.reservations[2]);
      assert.strictEqual(k1, k2);
      assert.strictEqual(k2, k3);
      assert.ok(k1.startsWith('AGENCY:'));

      // 1) Aos 6 minutos após a 1ª (e 1 min após a 3ª, às 14:06 UTC): ainda dentro da janela de consolidação de 10 min -> 0 envios!
      const holdCheck = await ensurePendingB2bAgencyCredentialDispatches(mockDb, () => {}, {
        forceCheck: true,
        allowSimulatedSend: true,
        nowOverride: new Date('2026-11-17T14:06:00.000Z'),
        phoneExistsChecker: async () => ({ checked: true, exists: true })
      });
      assert.strictEqual(holdCheck.dispatched, 0);
      assert.strictEqual(mockDb.whatsappHistory.length, 0);

      // 2) Aos 11 minutos após a última reserva do lote (14:16 UTC): consolida as 3 em 1 ÚNICO envio agrupado!
      const batchSend = await ensurePendingB2bAgencyCredentialDispatches(mockDb, () => {}, {
        forceCheck: true,
        allowSimulatedSend: true,
        nowOverride: new Date('2026-11-17T14:16:00.000Z'),
        phoneExistsChecker: async () => ({ checked: true, exists: true })
      });
      assert.strictEqual(batchSend.batchesDispatched, 1);
      assert.strictEqual(batchSend.dispatched, 1);
      // Apenas 1 bolha de conversa enviada no WhatsApp da agência (com os 3 links individuais + link unificado ?codes=...)
      assert.strictEqual(mockDb.whatsappConversations.length, 1);
      assert.strictEqual(mockDb.whatsappConversations[0].messages.length, 1);
      const sentWaMsg = mockDb.whatsappConversations[0].messages[0].text;
      assert.ok(sentWaMsg.includes('RES-113-B2B-7001'));
      assert.ok(sentWaMsg.includes('RES-211-B2B-7002'));
      assert.ok(sentWaMsg.includes('RES-605-B2B-7003'));
      assert.ok(sentWaMsg.includes('codes='));

      // Verifica renderização do E-mail consolidado com os 3 links individuais + botão em lote
      const batchEmailRendered = renderB2bAgencyBatchCredentialRequestEmail({
        reservations: mockDb.reservations,
        agency: mockDb.agencies[0],
        baseUrl: 'https://corpflats.com.br',
        isReminder: false,
        db: mockDb
      });
      assert.ok(batchEmailRendered.subject.includes('3 Reservas'));
      assert.ok(batchEmailRendered.bodyHtml.includes('/credenciamento/RES-113-B2B-7001'));
      assert.ok(batchEmailRendered.bodyHtml.includes('/credenciamento/RES-211-B2B-7002'));
      assert.ok(batchEmailRendered.bodyHtml.includes('/credenciamento/RES-605-B2B-7003'));
      assert.ok(batchEmailRendered.bodyHtml.includes('codes=RES-113-B2B-7001%2CRES-211-B2B-7002%2CRES-605-B2B-7003'));

      // 3) Se a agência preencher Nome + Telefone da Reserva #1 (701), no D-1 (19/11 às 09:05 BRT) apenas as 2 pendentes (701 fora; 702 em D-1) entram!
      mockDb.reservations[0].guestPhone = '5522998112233'; // 701 concluída!
      mockDb.reservations[2].checkinDate = '2026-11-20';   // coloca 703 também com check-in em 20/11 para vencer D-1 junto com 702

      const dMinus1Batch = await ensurePendingB2bAgencyCredentialDispatches(mockDb, () => {}, {
        forceCheck: true,
        allowSimulatedSend: true,
        nowOverride: new Date('2026-11-19T09:05:00-03:00'),
        phoneExistsChecker: async () => ({ checked: true, exists: true })
      });
      assert.strictEqual(mockDb.reservations[0].credentialStatus, 'completed');
      assert.strictEqual(dMinus1Batch.remindersDispatched, 1);
      assert.strictEqual(dMinus1Batch.batchesDispatched, 1);
      assert.strictEqual(mockDb.whatsappConversations[0].messages.length, 2, 'Apenas 1 única mensagem consolidada de lembrete D-1 para as 2 restantes');
      const remWaMsg = mockDb.whatsappConversations[0].messages[1].text;
      assert.ok(!remWaMsg.includes('RES-113-B2B-7001'), 'Reserva já preenchida não deve aparecer no lembrete agrupado');
      assert.ok(remWaMsg.includes('RES-211-B2B-7002'));
      assert.ok(remWaMsg.includes('RES-605-B2B-7003'));
    });
  });

  describe('11. Isolamento Absoluto de E-mail do Solicitante vs NFS-e & Extração Integral Multipágina B2B', () => {
    it('11.1 Voucher Multipágina Bimbo / Globalis (#25150895) deve isolar "Reservado por", NF exclusiva Tier 1 e Endereço Soberano', () => {
      const multiPageVoucherText = `
CONFIRMAÇÃO DE RESERVA: 25150895 - RLOC: 25150895 BOOKING_WS
Unidade: BIMBO
Emissor: ARGO.GLOBALIS
Reservado por: viagens.bimbo@globalis.com.br
Tel: (11) 3136-1600
Cnpj: 19.933.930/0001-75
Para: HOTEL CORPFLATS
Período de 12/11/2026 a 13/11/2026
Valor médio da Diária para o período: BRL 280,00 + 0,00% ISS
Comissão: 0,00 %
Política: Tarifa NET
Hóspedes (1 ADT): (LEITE JUNIOR/EDSON JOSE)
Garantia de No Show / Forma de Pagamento: CARTÃO VIRTUAL: DEBITAR SOMENTE DIARIAS | Bandeira: MASTERCARD | TOKEN: G3KLP91

1. Emitir uma nota fiscal para cada UH (Unidade Habitacional).
2. Nas notas fiscais deverão constar:
   1. Nome de Hóspede
   2. Descrição das despesas
   3. Código Identificador (RLOC)
   4. Período de Hospedagem (IN/OUT)
3. Em caso de No Show, especificar na nota fiscal/hospedagem.

Dados para encaminhamento da documentação / Emissão de Nota Fiscal / Hospedagem
Instruções para envio da documentação
Enviar notas fiscais para nfebimbobr@grupobimbo.com
Nome: BIMBO DO BRASIL LTDA
RUA ERICO VERISSIMO, 342, 0, , Bairro: JARDIM CAMBARA, CEP: 0556000, SAO PAULO
atendimentonacional@globalis.com.br

Dados para emissão de nota fiscal
Nome: BIMBO DO BRASIL LTDA
CNPJ: 35402759000185
RUA ERICO VERISSIMO, 342, 0, , Bairro: JARDIM CAMBARA, CEP: 0556000, SAO PAULO
Powered by B2B Reserv@S
`;
      const parsed = parseB2bVoucherText(multiPageVoucherText);
      assert.strictEqual(parsed.b2bReservationNumber, '25150895');
      assert.strictEqual(parsed.guestName, 'Edson Jose Leite Junior');
      assert.strictEqual(parsed.agencyName, 'Globalis Viagens');
      assert.strictEqual(parsed.agencyAgentEmail, 'viagens.bimbo@globalis.com.br');
      assert.deepStrictEqual(
        parsed.nfDeliveryEmails,
        ['nfebimbobr@grupobimbo.com'],
        'Deve capturar EXCLUSIVAMENTE o e-mail explícito de envio de NF (Tier 1), sem misturar atendimentonacional@ ou viagens.bimbo@'
      );
      assert.strictEqual(parsed.companyName, 'Bimbo do Brasil Ltda');
      assert.strictEqual(parsed.companyCnpj, '35.402.759/0001-85');
      assert.match(parsed.companyAddress, /erico\s+verissimo/i);
      assert.strictEqual(parsed.companyNumber, '342');
      assert.strictEqual(parsed.companyComplement, '');
      assert.match(parsed.companyNeighborhood, /jardim\s+cambara/i);
      assert.strictEqual(parsed.companyCep, '05560000', 'CEP truncado de 7 dígitos (0556000) deve ser normalizado para 05560000');
      assert.strictEqual(parsed.companyCity, 'São Paulo');
      assert.strictEqual(parsed.companyState, 'SP');
      assert.strictEqual(parsed.companyIbgeCode, '3550308');

      // Valida soberania do voucher sobre endereço antigo no CRM
      const mockDb = createCleanMockDb();
      mockDb.companies.push({
        id: 77,
        name: 'Bimbo do Brasil Ltda',
        corporateName: 'Bimbo do Brasil Ltda',
        tradeName: 'Bimbo do Brasil',
        cnpj: '35.402.759/0001-85',
        address: 'Rua Engenheiro Luís Carlos Berrini',
        number: '105',
        neighborhood: 'Cidade Monções',
        cep: '04571010',
        city: 'São Paulo',
        state: 'SP',
        financialEmail: 'antigo@errado.com'
      });

      const ing = ingestB2bVoucherIntoDb(mockDb, parsed, { autoSendCredentialEmail: false });
      assert.strictEqual(ing.ok, true);
      assert.strictEqual(ing.reservation.agencyAgentEmail, 'viagens.bimbo@globalis.com.br');
      assert.strictEqual(ing.reservation.requesterInfo.email, 'viagens.bimbo@globalis.com.br');
      assert.deepStrictEqual(ing.reservation.nfDeliveryEmails, ['nfebimbobr@grupobimbo.com']);
      assert.match(ing.company.address, /erico\s+verissimo/i);
      assert.strictEqual(ing.company.number, '342');
      assert.strictEqual(ing.company.cep, '05560000');
      assert.strictEqual(ing.company.financialEmail, 'nfebimbobr@grupobimbo.com');
      assert.match(ing.reservation.companyAddress, /erico\s+verissimo/i);
      assert.strictEqual(ing.reservation.companyCep, '05560000');
    });

    it('11.2 dispatchB2bAgencyCredentialEmail NUNCA deve enviar nem copiar (CC) para e-mails de NFS-e / conciliação', async () => {
      const mockDb = createCleanMockDb();
      mockDb.agencies.push({
        id: 50,
        tradeName: 'Globalis Viagens',
        corporateName: 'Globalis Brasil Viagens Corporativas Ltda',
        cnpj: '19.933.930/0001-75',
        email: '',
        financialEmail: 'atendimentonacional@globalis.com.br',
        agents: [{ name: 'ARGO.GLOBALIS', email: 'viagens.bimbo@globalis.com.br' }]
      });
      mockDb.companies.push({
        id: 60,
        tradeName: 'Bimbo do Brasil',
        corporateName: 'Bimbo do Brasil Ltda',
        cnpj: '35.402.759/0001-85',
        financialEmail: 'nfebimbobr@grupobimbo.com'
      });

      const reservation = {
        id: 901,
        code: 'RES-113-B2B-25150895',
        b2bReservationNumber: '25150895',
        flatId: 1,
        flatNumber: '113',
        channel: 'b2b',
        requesterType: 'agency_b2b',
        guestName: 'Edson Jose Leite Junior',
        checkinDate: '2026-11-12',
        checkoutDate: '2026-11-13',
        agencyId: 50,
        agencyName: 'Globalis Viagens',
        agencyAgentEmail: 'viagens.bimbo@globalis.com.br',
        companyId: 60,
        companyName: 'Bimbo do Brasil Ltda',
        nfDeliveryEmails: ['nfebimbobr@grupobimbo.com', 'conciliacao@b2breservas.com.br']
      };

      const sendResult = await dispatchB2bAgencyCredentialEmail(mockDb, () => {}, reservation, {
        force: true
      });
      assert.strictEqual(sendResult.recipient, 'viagens.bimbo@globalis.com.br');
      assert.deepStrictEqual(sendResult.cc, [], 'CC deve ser SEMPRE vazio em solicitações de credenciamento B2B');
      assert.strictEqual(reservation.b2bCredentialEmailRecipient, 'viagens.bimbo@globalis.com.br');

      // Caso sem e-mail do solicitante (apenas e-mails de NF e financeiro presentes): DEVE BLOQUEAR e gerar alerta!
      const reservationMissingSolicitante = {
        ...reservation,
        id: 902,
        code: 'RES-211-B2B-99998888',
        b2bReservationNumber: '99998888',
        agencyAgentEmail: '',
        requesterInfo: { name: 'ARGO.GLOBALIS', email: '' },
        b2bCredentialEmailSentAt: null
      };
      const blockedRes = await dispatchB2bAgencyCredentialEmail(mockDb, () => {}, reservationMissingSolicitante, {
        force: true
      });
      assert.strictEqual(blockedRes.ok, false);
      assert.strictEqual(blockedRes.blockedMissingSolicitanteEmail, true);
      assert.ok(
        Array.isArray(mockDb.b2bMissingDataAlerts) &&
          mockDb.b2bMissingDataAlerts.some(a => a.reservationCode === 'RES-211-B2B-99998888'),
        'Deve registrar alerta de dados ausentes para o gestor sem inventar e-mails'
      );

      // Caso com fallback operacional válido no CRM da agência (não-financeiro)
      mockDb.agencies.push({
        id: 51,
        tradeName: 'Agência Operacional Teste',
        corporateName: 'Agência Operacional Teste Ltda',
        cnpj: '11.222.333/0001-81',
        email: 'atendimento.corporativo@agenciateste.com.br',
        financialEmail: 'faturamento@agenciateste.com.br'
      });
      const fallbackTarget = resolveB2bCredentialTargetEmail(
        {
          channel: 'b2b',
          requesterType: 'agency_b2b',
          agencyId: 51,
          agencyAgentEmail: '',
          nfDeliveryEmails: ['faturamento@agenciateste.com.br']
        },
        mockDb
      );
      assert.strictEqual(fallbackTarget, 'atendimento.corporativo@agenciateste.com.br');
    });

    it('11.3 Extrator PDF Multipágina (/ToUnicode + ordenação de páginas) deve ler 100% de todas as páginas', async () => {
      const pdfChunks = [];
      const pdfBuf = await new Promise((resolve, reject) => {
        const doc = new PDFDocument({ autoFirstPage: false });
        doc.on('data', chunk => pdfChunks.push(chunk));
        doc.on('end', () => resolve(Buffer.concat(pdfChunks)));
        doc.on('error', reject);

        // Página 1
        doc.addPage();
        doc.fontSize(11).text('CONFIRMACAO DE RESERVA: 25150895 - RLOC: 25150895 BOOKING_WS');
        doc.text('Reservado por: viagens.bimbo@globalis.com.br');
        doc.text('Hospedes (1 ADT): (LEITE JUNIOR/EDSON JOSE)');
        doc.text('Periodo de 12/11/2026 a 13/11/2026');
        doc.text('Valor medio da Diaria para o periodo: BRL 280,00');

        // Página 2
        doc.addPage();
        doc.fontSize(11).text('Instrucoes para envio da documentacao');
        doc.text('Enviar notas fiscais para nfebimbobr@grupobimbo.com');
        doc.text('Dados para emissao de nota fiscal');
        doc.text('Nome: BIMBO DO BRASIL LTDA');
        doc.text('CNPJ: 35402759000185');
        doc.text('RUA ERICO VERISSIMO, 342, 0, , Bairro: JARDIM CAMBARA, CEP: 0556000, SAO PAULO');

        doc.end();
      });

      const extractedFullText = extractTextFromPdfBuffer(pdfBuf);
      assert.ok(extractedFullText.includes('viagens.bimbo@globalis.com.br'), 'Página 1 deve ser extraída');
      assert.ok(extractedFullText.includes('nfebimbobr@grupobimbo.com'), 'Página 2 deve ser extraída integralmente');

      const parsedFromPdf = await fetchAndParseB2bVoucher({
        rawText: '',
        pdfBuffers: [pdfBuf],
        skipRemoteFetch: true
      });
      assert.strictEqual(parsedFromPdf.agencyAgentEmail, 'viagens.bimbo@globalis.com.br');
      assert.deepStrictEqual(parsedFromPdf.nfDeliveryEmails, ['nfebimbobr@grupobimbo.com']);
      assert.strictEqual(parsedFromPdf.companyCnpj, '35.402.759/0001-85');
      assert.strictEqual(parsedFromPdf.companyNumber, '342');
      assert.strictEqual(parsedFromPdf.companyCep, '05560000');

      // Teste sintético de stream /ToUnicode CMap (glifo customizado -> Unicode)
      const syntheticCmapPdf = Buffer.from(
        `%PDF-1.4
1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj
2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj
3 0 obj << /Type /Page /Parent 2 0 R /Resources << /Font << /F1 4 0 R >> >> /Contents 6 0 R >> endobj
4 0 obj << /Type /Font /Subtype /Type0 /ToUnicode 5 0 R >> endobj
5 0 obj << /Length 120 >> stream
/CIDInit /ProcSet findresource begin
1 beginbfchar
<0001> <004E>
endbfchar
1 beginbfrange
<0002> <0003> <0046>
endbfrange
endstream endobj
6 0 obj << /Length 42 >> stream
BT /F1 12 Tf 72 720 Td <000100020003> Tj ET
endstream endobj
%%EOF`,
        'latin1'
      );
      const cmapDecoded = extractTextFromPdfBuffer(syntheticCmapPdf);
      assert.ok(cmapDecoded.includes('NFG'), `Deve decodificar glifos via /ToUnicode CMap, obteve: ${cmapDecoded}`);
    });
  });

  describe('12. Novo Layout B2B Reservas (Card "Reservado por"), Blindagem Anti-CNPJ e Fusão PDF + Corpo do E-mail', () => {
    it('12.1 Deve extrair Emissor, E-mail, Telefone cru (1122734343 -> (11) 2273-4343), Agência, Ponto de venda e CNPJ no novo layout em linha única e multilinhas', () => {
      const sameLineLayout = `
Confirmação de Reserva
Reserva: 25545077 Confirmada Emissão: 01/12/2026 15:03
Reservado por
Emissor: Giovanna Email: corporativo@orleanstur.com.br Telefone: 1122734343
Agência: ORLEANSTUR Ponto de venda: ORLEANSTUR- NET CNPJ: 21331404000138
Reservado para
Hóspede: JOAO DA SILVA
Check-in: 02/12/2026
Check-out: 04/12/2026
Diária: R$ 280,00
`;
      const p1 = parseB2bVoucherText({ rawText: sameLineLayout });
      assert.strictEqual(p1.b2bReservationNumber, '25545077');
      assert.strictEqual(p1.agencyName, 'ORLEANSTUR');
      assert.strictEqual(p1.agencyPosUnit, 'ORLEANSTUR- NET');
      assert.strictEqual(p1.agencyCnpj, '21.331.404/0001-38');
      assert.strictEqual(p1.agencyAgentName, 'Giovanna');
      assert.strictEqual(p1.agencyAgentEmail, 'corporativo@orleanstur.com.br');
      assert.strictEqual(p1.agencyAgentPhone, '(11) 2273-4343');

      const multilinePdfLayout = `
Confirmação de Reserva
Reserva:
25545077
Confirmada
Emissão:
01/12/2026 15:03
Reservado por
Emissor:
Giovanna
Email:
corporativo@orleanstur.com.br
Telefone:
1122734343
Agência:
ORLEANSTUR
Ponto de venda:
ORLEANSTUR- NET
CNPJ:
21331404000138
Reservado para
Hóspede: JOAO DA SILVA
Check-in: 02/12/2026
Check-out: 04/12/2026
Diária: R$ 280,00
`;
      const p2 = parseB2bVoucherText({
        htmlText: '<p>Confirmação da Reserva: 25545077</p><p>Reservado por: Giovanna</p><p>Agência: ORLEANSTUR</p><p>Forma de pagamento: Faturado</p>',
        pdfText: multilinePdfLayout,
        rawText: multilinePdfLayout
      });
      assert.strictEqual(p2.agencyName, 'ORLEANSTUR');
      assert.strictEqual(p2.agencyPosUnit, 'ORLEANSTUR- NET');
      assert.strictEqual(p2.agencyCnpj, '21.331.404/0001-38');
      assert.strictEqual(p2.agencyAgentName, 'Giovanna');
      assert.strictEqual(p2.agencyAgentEmail, 'corporativo@orleanstur.com.br');
      assert.strictEqual(p2.agencyAgentPhone, '(11) 2273-4343');
    });

    it('12.2 Jamais deve capturar dígitos de CNPJ sem pontuação (ex: 21331404000138) como telefone do solicitante', () => {
      const noPhoneVoucher = `
Confirmação de Reserva
Reserva: 25545078
Reservado por
Emissor:
Giovanna
Email:
corporativo@orleanstur.com.br
Agência:
ORLEANSTUR
Ponto de venda:
ORLEANSTUR- NET
CNPJ:
21331404000138
Reservado para
Hóspede: MARIA SOUZA
Check-in: 05/12/2026
Check-out: 06/12/2026
`;
      const parsed = parseB2bVoucherText({ rawText: noPhoneVoucher });
      assert.strictEqual(parsed.agencyCnpj, '21.331.404/0001-38');
      assert.strictEqual(parsed.agencyAgentName, 'Giovanna');
      assert.strictEqual(parsed.agencyAgentEmail, 'corporativo@orleanstur.com.br');
      assert.strictEqual(parsed.agencyAgentPhone, '', 'Telefone deve ficar vazio quando ausente, jamais pegar pedaço do CNPJ');
    });

    it('12.3 Deve mesclar instruções de NF e e-mails fiscais do corpo do e-mail + PDF sem duplicar, prevalecendo o corpo em conflito explícito', async () => {
      const mockDb = createCleanMockDb();
      const pdfLines = [
        'Confirmacao de Reserva',
        'Reserva: 25545090',
        'Reservado por',
        'Emissor: Giovanna',
        'Email: corporativo@orleanstur.com.br',
        'Telefone: 1122734343',
        'Agencia: ORLEANSTUR',
        'Ponto de venda: ORLEANSTUR- NET',
        'CNPJ: 21331404000138',
        'Reservado para',
        'Hospede: Carlos Henrique Souza',
        'Check-in: 10/12/2026',
        'Check-out: 12/12/2026',
        'Diaria: R$ 280,00',
        'Instrucoes para envio da documentacao',
        'Enviar notas fiscais para faturamento@orleanstur.com.br',
        'Dados para emissao de nota fiscal',
        'Nome: EMPRESA PADRAO PDF LTDA',
        'CNPJ: 12.345.678/0001-99'
      ];
      const pdfBuffer = await createPdfBuffer(pdfLines);

      // Caso A: Corpo do e-mail complementa com instrução fiscal extra + e-mail extra + pedido/PO -> deve unir sem duplicar
      const webhookPayloadMerge = {
        subject: 'Confirmação da Reserva: 25545090 - Carlos Henrique Souza',
        fromAddress: 'reserva@b2breservas.com.br',
        summary: 'Segue voucher em anexo.',
        content: `
          <p>Olá, segue voucher da reserva 25545090.</p>
          <p>Observação para Nota Fiscal: NÃO ENTREGAR A NOTA FISCAL AO HÓSPEDE. Pedido de Compra: PO-98765. Enviar notas fiscais para fiscal.cliente@empresa.com.br.</p>
        `,
        attachments: [
          {
            filename: 'voucher_25545090.pdf',
            contentType: 'application/pdf',
            content: pdfBuffer
          }
        ]
      };

      const resMerge = await handleZohoIncomingWebhook(mockDb, () => {}, webhookPayloadMerge);
      assert.strictEqual(resMerge.ok, true);
      const created = mockDb.reservations.find(r => r.b2bReservationNumber === '25545090');
      assert.ok(created, 'Reserva 25545090 deve ser criada via webhook');
      assert.strictEqual(created.agencyName, 'ORLEANSTUR');
      assert.strictEqual(created.agencyAgentName, 'Giovanna');
      assert.strictEqual(created.agencyAgentEmail, 'corporativo@orleanstur.com.br');
      assert.strictEqual(created.agencyAgentPhone, '(11) 2273-4343');
      assert.strictEqual(created.requesterInfo.name, 'Giovanna');
      assert.strictEqual(created.requesterInfo.email, 'corporativo@orleanstur.com.br');
      assert.strictEqual(created.requesterInfo.phone, '(11) 2273-4343');
      assert.strictEqual(created.costCenter, 'PO-98765');
      assert.strictEqual(created.nfHideFromGuest, true);
      assert.ok(created.nfDeliveryEmails.includes('fiscal.cliente@empresa.com.br'), 'Deve incluir e-mail de NF do corpo do e-mail');
      assert.ok(created.nfDeliveryEmails.includes('faturamento@orleanstur.com.br'), 'Deve incluir e-mail de NF do PDF');
      assert.ok(created.invoicingInstructions.includes('PO-98765'), 'Deve preservar instrução fiscal do corpo do e-mail');

      // Caso B: Conflito explícito no corpo do e-mail (novo CNPJ tomador e e-mail exclusivo) -> corpo do e-mail prevalece
      const conflictParsed = parseB2bVoucherText({
        htmlText: `
          <p>Atenção faturamento: Emitir a Nota Fiscal em nome da Nova Contratante S.A. (CNPJ 98.765.432/0001-10) e enviar notas fiscais exclusivamente para nf.exclusiva@novacontratante.com.br.</p>
        `,
        pdfText: pdfLines.join('\n'),
        rawText: pdfLines.join('\n')
      });
      assert.strictEqual(conflictParsed.agencyAgentName, 'Giovanna');
      assert.strictEqual(conflictParsed.agencyAgentEmail, 'corporativo@orleanstur.com.br');
      assert.strictEqual(conflictParsed.agencyAgentPhone, '(11) 2273-4343');
      assert.strictEqual(conflictParsed.companyCnpj, '98.765.432/0001-10');
      assert.strictEqual(conflictParsed.companyName, 'Nova Contratante S.A.');
      assert.deepStrictEqual(conflictParsed.nfDeliveryEmails, ['nf.exclusiva@novacontratante.com.br']);
    });

    it('12.4 Fallback de CRM não deve atribuir e-mail/telefone de outro agente da mesma agência quando o emissor do voucher for diferente', () => {
      const mockDb = createCleanMockDb();
      mockDb.agencies.push({
        id: 88,
        tradeName: 'ORLEANSTUR',
        corporateName: 'ORLEANSTUR',
        cnpj: '21.331.404/0001-38',
        email: 'atendimento@orleanstur.com.br',
        phone: '(11) 3000-0000',
        agents: [
          { name: 'Outro Agente', email: 'outro@orleanstur.com.br', phone: '(11) 98888-1111' }
        ]
      });

      const parsedWithoutContact = {
        b2bReservationNumber: '25545099',
        guestName: 'Pedro Alvares',
        checkinDate: '2026-12-15',
        checkoutDate: '2026-12-17',
        nights: 2,
        dailyRate: 280,
        totalAmount: 560,
        agencyName: 'ORLEANSTUR',
        agencyCnpj: '21.331.404/0001-38',
        agencyAgentName: 'Giovanna',
        agencyAgentEmail: '',
        agencyAgentPhone: ''
      };

      const res = ingestB2bVoucherIntoDb(mockDb, parsedWithoutContact, { autoSendCredentialEmail: false });
      assert.strictEqual(res.ok, true);
      assert.strictEqual(res.reservation.agencyAgentName, 'Giovanna');
      assert.strictEqual(res.reservation.agencyAgentEmail, 'atendimento@orleanstur.com.br', 'Deve cair no e-mail geral da agência, não no e-mail pessoal de Outro Agente');
      assert.strictEqual(res.reservation.agencyAgentPhone, '(11) 3000-0000', 'Deve cair no telefone geral da agência, não no celular de Outro Agente');
    });
  });

  describe('13. Regressão RES-113-B2B-25668503 (PDF Chromium/Skia CIDFont por glifo, /Font indireto, Pass 2 visual & Webhook com anexo)', () => {
    function buildChromiumStyleCidPdf(rows) {
      // Monta tabela CID (/ToUnicode + /W) e stream idêntico ao Chromium/Skia (0.24 0 0 -0.24 cm + dx 0 Td <XXXX> Tj por glifo + múltiplos BT..ET na mesma linha Y)
      const uniqueChars = Array.from(new Set(rows.flatMap(r => r.spans.flatMap(s => [...s.text]))));
      const charToCid = new Map();
      const bfCharLines = [];
      const wEntries = [];
      uniqueChars.forEach((ch, idx) => {
        const cid = idx + 3;
        charToCid.set(ch, cid);
        const srcHex = cid.toString(16).toUpperCase().padStart(4, '0');
        const dstHex = ch.codePointAt(0).toString(16).toUpperCase().padStart(4, '0');
        bfCharLines.push(`<${srcHex}> <${dstHex}>`);
        const w = ch === ' ' ? 274 : 'ilIjtf.,:;|!'.includes(ch) ? 260 : ch === '@' || ch === 'M' || ch === 'W' ? 880 : 540;
        wEntries.push(`${cid} [${w}]`);
      });

      const cmapStr = [
        '/CIDInit /ProcSet findresource begin',
        '12 dict begin begincmap',
        '1 begincodespacerange',
        '<0000> <FFFF>',
        'endcodespacerange',
        `${bfCharLines.length} beginbfchar`,
        ...bfCharLines,
        'endbfchar',
        'endcmap CMapName currentdict /CMap defineresource pop end end'
      ].join('\n');

      const fontSize = 10.66;
      const streamLines = [
        '.24 0 0 -.24 0 841.92 cm',
        'q',
        '3.125 0 0 3.125 0 0 cm'
      ];
      for (const row of rows) {
        for (const span of row.spans) {
          streamLines.push('BT');
          streamLines.push(`/F4 ${fontSize} Tf`);
          streamLines.push(`1 0 0 -1 ${span.x} ${row.y} Tm`);
          let prevAdvance = 0;
          const chars = [...span.text];
          for (let ci = 0; ci < chars.length; ci++) {
            const ch = chars[ci];
            const cid = charToCid.get(ch);
            const hex = cid.toString(16).toUpperCase().padStart(4, '0');
            const w = ch === ' ' ? 274 : 'ilIjtf.,:;|!'.includes(ch) ? 260 : ch === '@' || ch === 'M' || ch === 'W' ? 880 : 540;
            if (ci === 0) {
              streamLines.push(`<${hex}> Tj`);
            } else {
              streamLines.push(`${prevAdvance.toFixed(4)} 0 Td <${hex}> Tj`);
            }
            prevAdvance = (w / 1000) * fontSize;
          }
          streamLines.push('ET');
        }
      }
      streamLines.push('Q');

      const cmapZ = zlib.deflateSync(Buffer.from(cmapStr, 'latin1'));
      const contentZ = zlib.deflateSync(Buffer.from(streamLines.join('\n'), 'latin1'));

      const parts = [
        Buffer.from('%PDF-1.5\n', 'latin1'),
        Buffer.from('2 0 obj\n<< /Type /Page /Resources 3 0 R /Contents 8 0 R >>\nendobj\n', 'latin1'),
        Buffer.from('3 0 obj\n<< /Font 4 0 R >>\nendobj\n', 'latin1'),
        Buffer.from('4 0 obj\n<< /F4 5 0 R >>\nendobj\n', 'latin1'),
        Buffer.from('5 0 obj\n<< /Type /Font /Subtype /Type0 /Encoding /Identity-H /DescendantFonts [6 0 R] /ToUnicode 7 0 R >>\nendobj\n', 'latin1'),
        Buffer.from(`6 0 obj\n<< /Type /Font /Subtype /CIDFontType2 /DW 540 /W [${wEntries.join(' ')}] >>\nendobj\n`, 'latin1'),
        Buffer.from(`7 0 obj\n<< /Length ${cmapZ.length} /Filter /FlateDecode >>\nstream\n`, 'latin1'),
        cmapZ,
        Buffer.from('\nendstream\nendobj\n', 'latin1'),
        Buffer.from(`8 0 obj\n<< /Length ${contentZ.length} /Filter /FlateDecode >>\nstream\n`, 'latin1'),
        contentZ,
        Buffer.from('\nendstream\nendobj\n%%EOF\n', 'latin1')
      ];
      return Buffer.concat(parts);
    }

    it('13.1 Deve extrair integralmente voucher Chromium/Skia CIDFont por glifo (RES-113-B2B-25668503 / MARINGA OBT / ESSILOR) sem fragmentar letras nem omitir e-mail do solicitante', async () => {
      const pdfBuf = buildChromiumStyleCidPdf([
        { y: 100, spans: [{ x: 40, text: 'Confirmação de Reserva' }] },
        { y: 125, spans: [{ x: 40, text: 'Reserva:' }, { x: 100, text: '25668503' }, { x: 190, text: 'Confirmada' }, { x: 280, text: 'Emissão: 15/12/2026 08:24' }] },
        { y: 155, spans: [{ x: 40, text: 'Reservado por' }] },
        { y: 180, spans: [{ x: 40, text: 'Emissor:' }, { x: 105, text: 'MARINGA OBT' }, { x: 220, text: 'Email:' }, { x: 265, text: 'essilorluxottica@maringaturismo.com.br' }, { x: 520, text: 'Telefone:' }, { x: 580, text: '33333333' }] },
        { y: 205, spans: [{ x: 40, text: 'Agência:' }, { x: 105, text: 'FILIAL MARINGA - RIO DE JANEIRO' }, { x: 340, text: 'Ponto de venda:' }, { x: 435, text: 'ESSILOR' }, { x: 510, text: 'CNPJ:' }, { x: 555, text: '30260871000458' }] },
        { y: 235, spans: [{ x: 40, text: 'Reservado para' }] },
        { y: 260, spans: [{ x: 40, text: 'Empresa:' }, { x: 105, text: 'ESSILOR' }] },
        { y: 285, spans: [{ x: 40, text: 'Hóspede:' }, { x: 105, text: 'Rafael Pessanha' }] },
        { y: 310, spans: [{ x: 40, text: 'Check-in:' }, { x: 105, text: '16/12/2026' }, { x: 220, text: 'Check-out:' }, { x: 295, text: '18/12/2026' }] },
        { y: 335, spans: [{ x: 40, text: 'Diária:' }, { x: 105, text: 'R$ 280,00' }] }
      ]);

      const extracted = extractTextFromPdfBuffer(pdfBuf);
      assert.ok(extracted.includes('essilorluxottica@maringaturismo.com.br'), `E-mail deve ser extraído contíguo sem espaços entre letras. Obtido:\n${extracted}`);
      assert.ok(extracted.includes('FILIAL MARINGA - RIO DE JANEIRO'), `Agência deve ser extraída sem fragmentação. Obtido:\n${extracted}`);
      assert.ok(extracted.includes('MARINGA OBT'), 'Emissor com sufixo OBT não pode quebrar parser BT/ET');
      assert.ok(extracted.includes('30260871000458'), 'CNPJ deve ser extraído contíguo');

      const parsed = await fetchAndParseB2bVoucher({
        subject: 'Confirmação de Reserva 25668503 - (PESSANHA/RAFAEL)',
        htmlText: '<p>Confirmação de Reserva 25668503</p><p>Agência: MARINGA OBT</p><p>Empresa: ESSILOR</p><p>Hóspede: Rafael Pessanha</p><p>Check-in: 16/12/2026</p><p>Check-out: 18/12/2026</p>',
        pdfBuffers: [pdfBuf],
        skipAi: true
      });
      assert.strictEqual(parsed.b2bReservationNumber, '25668503');
      assert.strictEqual(parsed.guestName, 'Rafael Pessanha');
      assert.strictEqual(parsed.checkinDate, '2026-12-16');
      assert.strictEqual(parsed.checkoutDate, '2026-12-18');
      assert.strictEqual(parsed.agencyName, 'FILIAL MARINGA - RIO DE JANEIRO');
      assert.strictEqual(parsed.agencyAgentName, 'MARINGA OBT');
      assert.strictEqual(parsed.agencyAgentEmail, 'essilorluxottica@maringaturismo.com.br');
      assert.strictEqual(parsed.agencyCnpj, '30.260.871/0004-58');
      assert.strictEqual(parsed.agencyPosUnit, 'ESSILOR');
      assert.strictEqual(parsed.companyName, 'ESSILOR');
      assert.strictEqual(parsed.agencyAgentPhone, '', 'Telefone inválido de 8 dígitos (33333333) não deve contaminar telefone nem impedir extração do e-mail');

      const mockDb = createCleanMockDb();
      const ingestRes = ingestB2bVoucherIntoDb(mockDb, parsed, { autoSendCredentialEmail: false });
      assert.strictEqual(ingestRes.ok, true);
      assert.strictEqual(ingestRes.reservation.agencyAgentEmail, 'essilorluxottica@maringaturismo.com.br');
      assert.strictEqual(resolveB2bCredentialTargetEmail(ingestRes.reservation, mockDb), 'essilorluxottica@maringaturismo.com.br');
      const alert2566 = (mockDb.b2bMissingDataAlerts || []).find(a => a.b2bReservationNumber === '25668503');
      if (alert2566) {
        assert.ok(
          !alert2566.missingFields.includes('E-mail do Solicitante (Reservado por)'),
          'Jamais deve acusar E-mail do Solicitante ausente quando ele consta no bloco Reservado por do PDF'
        );
      }
    });

    it('13.2 Parser PDF em passagem única não deve quebrar com strings literais contendo OBT ou ETKT', () => {
      const stream = [
        'BT',
        '/F1 10 Tf',
        '1 0 0 1 50 750 Tm',
        '(ETKT Confirmacao de Reserva 25668599) Tj',
        '0 -14 Td',
        '(Reservado por) Tj',
        '0 -14 Td',
        '(Emissor: MARINGA OBT Email: essilorluxottica@maringaturismo.com.br) Tj',
        '0 -14 Td',
        '(Agencia: FILIAL MARINGA - RIO DE JANEIRO) Tj',
        'ET'
      ].join('\n');
      const zStream = zlib.deflateSync(Buffer.from(stream, 'latin1'));
      const rawPdf = Buffer.concat([
        Buffer.from(`%PDF-1.4\n1 0 obj\n<< /Length ${zStream.length} /Filter /FlateDecode >>\nstream\n`, 'latin1'),
        zStream,
        Buffer.from('\nendstream\nendobj\n%%EOF\n', 'latin1')
      ]);
      const txt = extractTextFromPdfBuffer(rawPdf);
      assert.ok(txt.includes('MARINGA OBT'));
      assert.ok(txt.includes('essilorluxottica@maringaturismo.com.br'));
      assert.ok(txt.includes('FILIAL MARINGA - RIO DE JANEIRO'));
    });

    it('13.3 extractB2bVoucherWithGeminiAI deve escalar para Pass 2 visual quando PDF real (>500B) não retornar e-mail no Pass 1 ou texto nativo estiver fragmentado', async () => {
      const origFetch = globalThis.fetch;
      const calls = [];
      globalThis.fetch = async (_url, opts) => {
        const body = JSON.parse(opts.body);
        const hasPdfDoc = Array.isArray(body.input) && body.input.some(p => p.type === 'document');
        calls.push({ model: body.model, hasPdfDoc });
        const payload = hasPdfDoc
          ? {
              b2bReservationNumber: '25668503',
              guestName: 'Rafael Pessanha',
              checkinDate: '2026-12-16',
              checkoutDate: '2026-12-18',
              agencyName: 'FILIAL MARINGA - RIO DE JANEIRO',
              agencyAgentName: 'MARINGA OBT',
              agencyAgentEmail: 'essilorluxottica@maringaturismo.com.br',
              companyName: 'ESSILOR',
              companyCnpj: '',
              nfDeliveryEmails: []
            }
          : {
              b2bReservationNumber: '25668503',
              guestName: 'Rafael Pessanha',
              checkinDate: '2026-12-16',
              checkoutDate: '2026-12-18',
              agencyName: 'MARINGA OBT',
              agencyAgentName: 'MARINGA OBT',
              agencyAgentEmail: '',
              companyName: 'ESSILOR',
              companyCnpj: '',
              nfDeliveryEmails: []
            };
        return new Response(
          JSON.stringify({
            id: `int_b2b_vis_${calls.length}`,
            steps: [{ type: 'model_output', content: [{ type: 'text', text: JSON.stringify(payload) }] }]
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      };

      try {
        const bigPdfBuf = Buffer.concat([Buffer.from('%PDF-1.5\n'), Buffer.alloc(1200, 0x20)]);
        const richTextNoEmail = 'Confirmacao de Reserva 25668503 Hospede Rafael Pessanha Check-in 16/12/2026 Check-out 18/12/2026 Agencia MARINGA OBT Empresa ESSILOR '.repeat(4);
        const resEscalate = await extractB2bVoucherWithGeminiAI({
          pdfText: richTextNoEmail,
          extractedPdfTextLen: richTextNoEmail.length,
          pdfBuffers: [bigPdfBuf],
          apiKey: 'test-key-escalate-pass2'
        });
        assert.strictEqual(calls.length, 2, 'PDF real sem nenhum e-mail extraído no Pass 1 deve escalar para Pass 2 visual');
        assert.strictEqual(calls[0].hasPdfDoc, false);
        assert.strictEqual(calls[1].hasPdfDoc, true);
        assert.strictEqual(resEscalate?.agencyAgentEmail, 'essilorluxottica@maringaturismo.com.br');

        // Caso B: texto fragmentado letra-a-letra deve ir direto para leitura visual do PDF na primeira chamada
        calls.length = 0;
        const fragmentedText = 'C o n f i r m a c a o d e R e s e r v a R e s e r v a d o p o r E m i s s o r M A R I N G A O B T E m a i l '.repeat(5);
        const resFrag = await extractB2bVoucherWithGeminiAI({
          pdfText: fragmentedText,
          extractedPdfTextLen: fragmentedText.length,
          pdfBuffers: [bigPdfBuf],
          apiKey: 'test-key-fragmented-direct-visual'
        });
        assert.strictEqual(calls.length, 1, 'Texto nativo fragmentado letra-a-letra deve acionar leitura visual direto sem desperdiçar Pass 1');
        assert.strictEqual(calls[0].hasPdfDoc, true);
        assert.strictEqual(resFrag?.agencyAgentEmail, 'essilorluxottica@maringaturismo.com.br');
      } finally {
        globalThis.fetch = origFetch;
      }
    });

    it('13.4 handleZohoIncomingWebhook com hasAttachment=1 sem PDF baixável no webhook deve delegar ao syncZohoMessagesToCache sem envenenar ledger nem disparar alerta falso', async () => {
      const origFetch = globalThis.fetch;
      const pdfBuf = buildChromiumStyleCidPdf([
        { y: 100, spans: [{ x: 40, text: 'Confirmação de Reserva' }] },
        { y: 125, spans: [{ x: 40, text: 'Reserva:' }, { x: 100, text: '25668503' }, { x: 190, text: 'Confirmada' }] },
        { y: 155, spans: [{ x: 40, text: 'Reservado por' }] },
        { y: 180, spans: [{ x: 40, text: 'Emissor:' }, { x: 105, text: 'MARINGA OBT' }, { x: 220, text: 'Email:' }, { x: 265, text: 'essilorluxottica@maringaturismo.com.br' }, { x: 520, text: 'Telefone:' }, { x: 580, text: '33333333' }] },
        { y: 205, spans: [{ x: 40, text: 'Agência:' }, { x: 105, text: 'FILIAL MARINGA - RIO DE JANEIRO' }, { x: 340, text: 'Ponto de venda:' }, { x: 435, text: 'ESSILOR' }, { x: 510, text: 'CNPJ:' }, { x: 555, text: '30260871000458' }] },
        { y: 235, spans: [{ x: 40, text: 'Reservado para' }] },
        { y: 260, spans: [{ x: 40, text: 'Empresa:' }, { x: 105, text: 'ESSILOR' }] },
        { y: 285, spans: [{ x: 40, text: 'Hóspede:' }, { x: 105, text: 'Rafael Pessanha' }] },
        { y: 310, spans: [{ x: 40, text: 'Check-in:' }, { x: 105, text: '16/12/2026' }, { x: 220, text: 'Check-out:' }, { x: 295, text: '18/12/2026' }] },
        { y: 335, spans: [{ x: 40, text: 'Diária:' }, { x: 105, text: 'R$ 280,00' }] },
        { y: 365, spans: [{ x: 40, text: 'Instruções para envio da documentação' }] },
        { y: 390, spans: [{ x: 40, text: 'Enviar notas fiscais para faturamento@maringaturismo.com.br' }] }
      ]);

      let attInfoCalls = 0;
      globalThis.fetch = async (url) => {
        const u = String(url);
        if (u.includes('/oauth/v2/token')) {
          return new Response(JSON.stringify({ access_token: 'tok_test', expires_in: 3600 }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' }
          });
        }
        if (u.endsWith('/folders')) {
          return new Response(
            JSON.stringify({ data: [{ folderId: 'f_inbox', folderName: 'Inbox', folderType: 'Inbox' }] }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (u.includes('/messages/view')) {
          return new Response(
            JSON.stringify({
              data: [
                {
                  messageId: '1797334468001',
                  folderId: 'f_inbox',
                  fromAddress: 'naoresponda@b2breservas.com.br',
                  toAddress: 'reservas@corpflats.com.br',
                  subject: 'Confirmação de Reserva 25668503 - (PESSANHA/RAFAEL)',
                  summary: 'Reserva 25668503 MARINGA OBT ESSILOR',
                  hasAttachment: '1',
                  receivedTime: Date.now() - 5000
                }
              ]
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (u.includes('/content')) {
          return new Response(
            JSON.stringify({
              data: {
                content: '<p>Confirmação de Reserva 25668503</p><p>Agência: MARINGA OBT</p><p>Empresa: ESSILOR</p><p>Hóspede: Rafael Pessanha</p><p>Check-in: 16/12/2026</p><p>Check-out: 18/12/2026</p>'
              }
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (u.includes('/attachmentinfo')) {
          attInfoCalls++;
          // Simula atraso de indexação do Zoho na 1ª tentativa (durante webhook), respondendo OK na 2ª (sync imediato)
          if (attInfoCalls === 1) {
            return new Response(JSON.stringify({ status: { description: 'Not ready' } }), {
              status: 404,
              headers: { 'Content-Type': 'application/json' }
            });
          }
          return new Response(
            JSON.stringify({
              data: {
                attachments: [
                  { attachmentId: 'att_25668503', attachmentName: 'voucher_25668503.pdf', contentType: 'application/octet-stream' }
                ]
              }
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (u.includes('/attachments/att_25668503')) {
          return new Response(pdfBuf, {
            status: 200,
            headers: { 'Content-Type': 'application/octet-stream' }
          });
        }
        return new Response('{}', { status: 404 });
      };

      try {
        const mockDb = createCleanMockDb();
        mockDb.settings = {
          zohoOAuth: {
            clientId: 'cid',
            clientSecret: 'csec',
            refreshToken: 'rtok',
            accountId: 'acc_1',
            apiDomain: 'https://mail.zoho.com'
          }
        };
        await handleZohoIncomingWebhook(mockDb, () => {}, {
          messageId: '1797334468001',
          folderId: 'f_inbox',
          fromAddress: 'naoresponda@b2breservas.com.br',
          subject: 'Confirmação de Reserva 25668503 - (PESSANHA/RAFAEL)',
          summary: 'Reserva 25668503',
          hasAttachment: '1',
          content: '<p>Confirmação de Reserva 25668503</p><p>Agência: MARINGA OBT</p><p>Empresa: ESSILOR</p><p>Hóspede: Rafael Pessanha</p><p>Check-in: 16/12/2026</p><p>Check-out: 18/12/2026</p>'
        });

        const created = mockDb.reservations.find(r => r.b2bReservationNumber === '25668503');
        assert.ok(created, 'Reserva 25668503 deve ser criada pelo sync com o PDF real');
        assert.strictEqual(created.agencyName, 'FILIAL MARINGA - RIO DE JANEIRO');
        assert.strictEqual(created.agencyAgentName, 'MARINGA OBT');
        assert.strictEqual(created.agencyAgentEmail, 'essilorluxottica@maringaturismo.com.br');
        assert.deepStrictEqual(created.nfDeliveryEmails, ['faturamento@maringaturismo.com.br']);
        const alerts = (mockDb.b2bMissingDataAlerts || []).filter(a => a.b2bReservationNumber === '25668503');
        assert.strictEqual(alerts.length, 0, 'Não deve disparar nenhum alerta de Revisão Manual B2B quando o PDF traz os e-mails');
      } finally {
        globalThis.fetch = origFetch;
      }
    });
  });

});

