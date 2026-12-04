/**
 * Regressão pontual: Flat 1104 — desativar faturamento + marcar Pré-Reserva.
 *
 * Bug anterior:
 * 1) No frontend (pms-calendar.tsx), clicar em "✓ Reserva Faturada (Boleto a Prazo)"
 *    para desativar o faturamento fazia setFormIsFaturadoBoleto(false), mas NÃO resetava
 *    formPaymentMethod (que continuava "boleto_faturado").
 * 2) Ao salvar como Pré-Reserva, o payload enviava isFaturadoBoleto: false junto com
 *    paymentMethod: "boleto_faturado" (e boletoTermDays: 30).
 * 3) No backend (demo-server.mjs), PUT/POST ignoravam isFaturadoBoleto === false e
 *    reativavam r.isFaturadoBoleto = true ao ver r.paymentMethod === "boleto_faturado",
 *    forçando r.status = "confirmada" e disparando mensagem de confirmação de faturamento em 30 dias.
 *
 * Executar exclusivamente via:
 *   node --test tests/disable-faturado-pre-reserva.test.mjs
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  formatPaymentMethodLabelPt,
  buildRequesterFinancialAndBillingSummary,
  resolveWhatsAppTags,
  DEFAULT_WHATSAPP_TEMPLATES
} from "../artifacts/api-server/zapi-service.mjs";

const serverPath = path.resolve("artifacts/api-server/demo-server.mjs");
const mirrorPath = path.resolve("scripts/demo-server.mjs");
const pmsPath = path.resolve("artifacts/limpeza/src/pages/pms-calendar.tsx");
const helpersPath = path.resolve("artifacts/limpeza/src/lib/simplified-reservation-helpers.ts");

const serverSrc = fs.readFileSync(serverPath, "utf8");
const pmsSrc = fs.readFileSync(pmsPath, "utf8");
const helpersSrc = fs.readFileSync(helpersPath, "utf8");

function extractFunction(src, name) {
  let start = src.indexOf(`export function ${name}(`);
  let stripExport = true;
  if (start < 0) {
    start = src.indexOf(`function ${name}(`);
    stripExport = false;
  }
  assert.ok(start >= 0, `Função não encontrada: ${name}`);
  const headerEnd = src.indexOf(") {", start);
  assert.ok(headerEnd > start, `Assinatura inválida: ${name}`);
  let depth = 0;
  for (let i = headerEnd + 2; i < src.length; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}") {
      depth--;
      if (depth === 0) {
        const raw = src.slice(start, i + 1);
        return stripExport ? raw.replace(/^export\s+/, "") : raw;
      }
    }
  }
  throw new Error(`Fechamento não encontrado: ${name}`);
}

function sliceBetween(src, startMarker, endMarker) {
  const s = src.indexOf(startMarker);
  assert.ok(s >= 0, `Marcador inicial não encontrado: ${startMarker}`);
  const e = src.indexOf(endMarker, s + startMarker.length);
  assert.ok(e > s, `Marcador final não encontrado: ${endMarker}`);
  return src.slice(s, e);
}

const helpersFns = new Function(`
  ${extractFunction(serverSrc, "isFaturadoBoletoMethod")}
  ${extractFunction(serverSrc, "normalizePaymentMethodId")}
  ${extractFunction(serverSrc, "isFaturadoBoletoReservation")}
  return { isFaturadoBoletoMethod, normalizePaymentMethodId, isFaturadoBoletoReservation };
`)();

describe("Desativar Faturamento + Pré-Reserva (incidente Flat 1104)", () => {
  it("1. Paridade byte-a-byte entre artifacts/api-server/demo-server.mjs e scripts/demo-server.mjs", () => {
    assert.equal(fs.readFileSync(serverPath).equals(fs.readFileSync(mirrorPath)), true);
  });

  it("2. PUT /api/pms/reservations/:id respeita isFaturadoBoleto: false mesmo com paymentMethod residual 'boleto_faturado' e mantém status 'pre_reserva'", () => {
    const putRoute = sliceBetween(
      serverSrc,
      'app.put("/api/pms/reservations/:id", async (req, res) => {',
      '  const shouldSyncSchedulers = !isPreReservationBlocked(r);'
    );

    // Extrai o bloco exato de normalização de faturamento do PUT
    const fatNormalizeBlock = sliceBetween(
      putRoute,
      "  if (r.paymentMethod) {",
      "  if (req.body.billingRecipients !== undefined"
    );
    const statusRuleBlock = sliceBetween(
      putRoute,
      "    if (!ruleIsB2b) {",
      "    if ((r.status === \"pre_reserva\" || r.status === \"pendente\")"
    );

    const runPutNormalization = new Function(
      "r",
      "req",
      "isFaturadoBoletoMethod",
      "normalizePaymentMethodId",
      "isFaturadoBoletoReservation",
      "normalizeBoletoConsumptionMode",
      `
      // Simula cópia de fields do PUT
      for (const k of ["status", "channel", "paymentMethod", "isFaturadoBoleto", "isConsumptionFaturado", "boletoTermDays", "boletoConsumptionMode", "b2bPaymentType"]) {
        if (req.body[k] !== undefined) r[k] = req.body[k];
      }
      ${fatNormalizeBlock}
      const isFaturadoPut = isFaturadoBoletoReservation(r);
      const ruleChan = String(r.channel || "").toLowerCase();
      const ruleIsOta = ruleChan.includes("booking") || ruleChan.includes("airbnb");
      const ruleIsB2b = ruleChan === "b2b" || ruleChan.includes("b2b") || Boolean(r.b2bReservationNumber);
      ${statusRuleBlock}
      return { r, isFaturadoPut };
      `
    );

    const normalizeMode = (m) => {
      const s = String(m || "").toLowerCase().trim();
      if (s === "not_billed") return "not_billed";
      return s || "not_billed";
    };

    // Caso 2A: Reserva 1104 estava faturada 30 dias e confirmada; operador desativa faturamento e marca Pré-Reserva,
    // mesmo com paymentMethod antigo "boleto_faturado" vindo no payload.
    const res1104A = {
      id: 1104,
      code: "RES-1104-TEST",
      flatNumber: "1104",
      channel: "whatsapp",
      status: "confirmada",
      isFaturadoBoleto: true,
      isConsumptionFaturado: true,
      paymentMethod: "boleto_faturado",
      boletoTermDays: 30,
      boletoConsumptionMode: "single_boleto",
      totalAmount: 500,
      paidAmount: 0,
      paymentStatus: "pendente",
      checkinDate: "2026-12-10",
      checkoutDate: "2026-12-12",
      guestName: "Hóspede 1104",
      guestPhone: "22999991104"
    };

    const outA = runPutNormalization(
      res1104A,
      {
        body: {
          status: "pre_reserva",
          isFaturadoBoleto: false,
          paymentMethod: "boleto_faturado",
          boletoTermDays: 30,
          boletoConsumptionMode: "single_boleto"
        }
      },
      helpersFns.isFaturadoBoletoMethod,
      helpersFns.normalizePaymentMethodId,
      helpersFns.isFaturadoBoletoReservation,
      normalizeMode
    );

    assert.equal(outA.isFaturadoPut, false);
    assert.equal(outA.r.isFaturadoBoleto, false);
    assert.equal(outA.r.isConsumptionFaturado, false);
    assert.equal(outA.r.boletoConsumptionMode, "not_billed");
    assert.equal(outA.r.paymentMethod, "pix");
    assert.equal(outA.r.status, "pre_reserva");
    assert.equal(helpersFns.isFaturadoBoletoReservation(outA.r), false);

    // Verifica que as mensagens de WhatsApp NÃO mostram faturamento em 30 dias
    assert.equal(formatPaymentMethodLabelPt(outA.r), "PIX");
    const finSummary = buildRequesterFinancialAndBillingSummary(outA.r, { companies: [] });
    assert.ok(!/faturado|30 dias|boleto/i.test(finSummary), `Resumo não deve mencionar faturamento: ${finSummary}`);

    const preTpl = DEFAULT_WHATSAPP_TEMPLATES.find((t) => t.triggerEvent === "pre_reservation_created");
    assert.ok(preTpl, "Template pre_reservation_created deve existir");
    const renderedPre = resolveWhatsAppTags(
      preTpl.body || preTpl.content || "{{instrucao_pagamento}}",
      outA.r,
      { settings: {}, flats: [{ id: 1, number: "1104" }], guests: [], companies: [] },
      "https://corpflats.com.br",
      { triggerEvent: "pre_reservation_created", templateId: preTpl.id }
    );
    assert.ok(!/faturamento|30 dias|boleto corporativo/i.test(renderedPre), `Mensagem pré-reserva não pode mencionar faturamento: ${renderedPre}`);
    assert.ok(/pix/i.test(renderedPre), "Mensagem pré-reserva deve trazer instrução de pagamento PIX");

    // Caso 2B: PUT envia apenas { isFaturadoBoleto: false, status: "pre_reserva" } sem enviar paymentMethod
    const res1104B = {
      ...res1104A,
      status: "confirmada",
      isFaturadoBoleto: true,
      paymentMethod: "faturado_pj",
      b2bPaymentType: "FATURADO"
    };
    const outB = runPutNormalization(
      res1104B,
      { body: { status: "pre_reserva", isFaturadoBoleto: false } },
      helpersFns.isFaturadoBoletoMethod,
      helpersFns.normalizePaymentMethodId,
      helpersFns.isFaturadoBoletoReservation,
      normalizeMode
    );
    assert.equal(outB.isFaturadoPut, false);
    assert.equal(outB.r.isFaturadoBoleto, false);
    assert.equal(outB.r.paymentMethod, "pix");
    assert.equal(outB.r.b2bPaymentType, undefined);
    assert.equal(outB.r.status, "pre_reserva");
  });

  it("3. POST /api/pms/reservations respeita isFaturadoBoleto: false com paymentMethod residual e mantém status 'pre_reserva'", () => {
    const postRoute = sliceBetween(
      serverSrc,
      'app.post("/api/pms/reservations", async (req, res) => {',
      '  const flat = db.flats.find(f => f.id === Number(flatId));'
    );
    const createPayBlock = sliceBetween(
      postRoute,
      "  let resolvedPaymentMethod = normalizePaymentMethodId(paymentMethod);",
      "  ensurePaymentMethodExists(resolvedPaymentMethod);"
    );
    const createStatusBlock = sliceBetween(
      postRoute,
      "  let resolvedStatus = \"pre_reserva\";",
      "  // Regra oficial (canais diretos):"
    );

    const runPost = new Function(
      "req",
      "isFaturadoBoletoMethod",
      "normalizePaymentMethodId",
      `
      const { channel = "whatsapp", paymentMethod = "pix", status = "pre_reserva", b2bPaymentType = "VIRTUAL_CARD", b2bReservationNumber = "" } = req.body;
      const chanLower = String(channel || "").toLowerCase();
      const isB2b = chanLower === "b2b" || chanLower.includes("b2b") || Boolean(b2bReservationNumber);
      const isOta = chanLower.includes("booking") || chanLower.includes("airbnb");
      let resolvedPaidAmount = 0;
      let resolvedPaymentStatus = "pendente";
      ${createPayBlock}
      ${createStatusBlock}
      return { isFaturadoOnCreate, resolvedPaymentMethod, resolvedStatus };
      `
    );

    const out = runPost(
      {
        body: {
          channel: "whatsapp",
          status: "pre_reserva",
          isFaturadoBoleto: false,
          paymentMethod: "boleto_faturado"
        }
      },
      helpersFns.isFaturadoBoletoMethod,
      helpersFns.normalizePaymentMethodId
    );

    assert.equal(out.isFaturadoOnCreate, false);
    assert.equal(out.resolvedPaymentMethod, "pix");
    assert.equal(out.resolvedStatus, "pre_reserva");
  });

  it("4. POST /api/pms/reservations/package respeita payload.isFaturadoBoleto === false com paymentMethod residual", () => {
    const pkgBlock = sliceBetween(
      serverSrc,
      "  const isExplicitlyDisabledFaturadoPkg = payload?.isFaturadoBoleto === false;",
      "  if (typeof ensurePaymentMethodExists === \"function\") {"
    );
    const runPkg = new Function(
      "payload",
      "isFaturadoBoletoMethod",
      "normalizePaymentMethodId",
      `
      const { channel = "whatsapp", paymentMethod = "pix", isFaturadoBoleto = false, b2bPaymentType = null } = payload;
      const isB2b = false;
      const isExplicitlyDisabledFaturadoPkg = payload?.isFaturadoBoleto === false;
      ${pkgBlock.replace("  const isExplicitlyDisabledFaturadoPkg = payload?.isFaturadoBoleto === false;", "")}
      return { isFaturadoPkg, effectivePayMethod };
      `
    );

    const out = runPkg(
      { channel: "whatsapp", isFaturadoBoleto: false, paymentMethod: "boleto_faturado" },
      helpersFns.isFaturadoBoletoMethod,
      helpersFns.normalizePaymentMethodId
    );
    assert.equal(out.isFaturadoPkg, false);
    assert.equal(out.effectivePayMethod, "pix");
  });

  it("5. Frontend (pms-calendar.tsx e simplified-reservation-helpers.ts) limpa paymentMethod ao desativar faturamento ou marcar Pré-Reserva", () => {
    // 5A: Botão de alternar faturamento no modal completo limpa formPaymentMethod quando desativado
    const toggleBtnIdx = pmsSrc.indexOf('{formIsFaturadoBoleto ? "✓ Reserva Faturada (Boleto a Prazo)"');
    assert.ok(toggleBtnIdx > 0, "Botão de faturamento não encontrado");
    const toggleBlock = pmsSrc.slice(toggleBtnIdx - 1800, toggleBtnIdx);
    assert.ok(toggleBlock.includes("if (isFaturadoPaymentMethodId(formPaymentMethod))"), "Toggle deve resetar formPaymentMethod ao desativar faturamento");
    assert.ok(toggleBlock.includes('setFormB2bPaymentType("VIRTUAL_CARD")'), "Toggle deve resetar formB2bPaymentType ao desativar faturamento");

    // 5B: handleSelectPreReserva desativa faturamento e limpa formPaymentMethod
    const preFnStart = pmsSrc.indexOf("const handleSelectPreReserva = () => {");
    const preFnEnd = pmsSrc.indexOf("const handleSelectConfirmada = () => {", preFnStart);
    assert.ok(preFnStart > 0 && preFnEnd > preFnStart);
    const preFnSrc = pmsSrc.slice(preFnStart, preFnEnd);
    assert.ok(preFnSrc.includes("setFormIsFaturadoBoleto(false)"), "handleSelectPreReserva deve desativar formIsFaturadoBoleto");
    assert.ok(preFnSrc.includes('setFormPaymentMethod("pix")'), "handleSelectPreReserva deve resetar formPaymentMethod faturado para pix");

    // 5C: handleSaveReservation sanitiza resolvedMethod quando !formIsFaturadoBoleto
    const saveMethodIdx = pmsSrc.indexOf("let resolvedMethod = formIsFaturadoBoleto");
    assert.ok(saveMethodIdx > 0);
    const saveMethodSnippet = pmsSrc.slice(saveMethodIdx, saveMethodIdx + 350);
    assert.ok(saveMethodSnippet.includes("isFaturadoPaymentMethodId(formPaymentMethod)"), "handleSaveReservation deve sanitizar paymentMethod faturado quando formIsFaturadoBoleto=false");

    // 5D: simplified-reservation-helpers.ts inclui métodos faturados no reset de canal
    assert.ok(helpersSrc.includes('methodLower === "boleto_faturado"'), "computeChannelTransition deve reconhecer boleto_faturado para reset quando faturamento estiver desativado");
  });
});
