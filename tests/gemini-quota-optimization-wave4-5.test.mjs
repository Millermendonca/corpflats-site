import test from "node:test";
import assert from "node:assert/strict";

import {
  createGeminiInteraction,
  convertLegacyPartsToInteractionContent,
  estimateGeminiCallCostUsd,
  getGeminiTelemetrySnapshot,
  resetGeminiTelemetry,
  clearGeminiCooldowns,
  GEMINI_LITE_MODEL,
  GEMINI_FLASH_MODEL
} from "../artifacts/api-server/gemini-interactions-client.mjs";

import {
  buildGeminiTools,
  shouldEvaluatePausedVehicleCapture,
  resolveSofiaRoutingTier,
  resolveInboundMediaForGemini,
  callGeminiAi,
  generateAiWhatsAppResponse,
  getBotActionsSettings
} from "../artifacts/api-server/whatsapp-ai-service.mjs";

import { extractB2bVoucherWithGeminiAI } from "../artifacts/api-server/zoho-mail-service.mjs";

test("Item 2: pré-filtro paused vehicle bloqueia mensagens triviais e deixa passar sinais de veículo", () => {
  const trivial = [
    "ok",
    "Obrigado!",
    "Bom dia",
    "👍",
    "Já efetuei o pagamento do PIX",
    "Qual a senha do wi-fi?"
  ];
  for (const text of trivial) {
    const res = shouldEvaluatePausedVehicleCapture({ text });
    assert.equal(res.shouldCall, false, `Esperava bloqueio para: "${text}" (recebeu ${res.reason})`);
  }

  // Comprovante PIX em imagem / PDF genérico também deve ser ignorado
  assert.equal(
    shouldEvaluatePausedVehicleCapture({
      text: "Segue comprovante do PIX",
      incomingInfo: { type: "image", caption: "Segue comprovante do PIX", mediaUrl: "https://ex/pix.jpg" }
    }).shouldCall,
    false
  );
  assert.equal(
    shouldEvaluatePausedVehicleCapture({
      text: "[document]",
      incomingInfo: { type: "document", fileName: "comprovante.pdf", mediaUrl: "https://ex/comprovante.pdf" }
    }).shouldCall,
    false
  );

  // Sinais reais de veículo DEVEM passar
  const vehicleCases = [
    { text: "ABC1D23" },
    { text: "Meu carro é um Onix prata" },
    { text: "Preciso liberar vaga na garagem" },
    { text: "Prata", guestContext: { contextoSessao: { veiculo_rascunho: { model: "Corolla" } } } },
    {
      text: "Flat 408",
      history: [{ fromMe: true, text: "Qual a placa e modelo do veículo para liberar na garagem?" }]
    }
  ];
  for (const vc of vehicleCases) {
    const res = shouldEvaluatePausedVehicleCapture(vc);
    assert.equal(res.shouldCall, true, `Esperava passagem para: ${JSON.stringify(vc)}`);
  }
});

test("Item 3: buildGeminiTools elimina 11 tools legadas duplicadas quando estadoSessao é informado e preserva legado quando omitido", () => {
  const settings = getBotActionsSettings({});

  // Produção (com estadoSessao)
  const inStayTools = buildGeminiTools(settings, "IN_STAY_CONCIERGE");
  const inStayNames = inStayTools[0].functionDeclarations.map(d => d.name);
  const inStayChars = JSON.stringify(inStayTools[0].functionDeclarations).length;

  assert.equal(inStayNames.includes("checkAvailability"), false, "Não deve duplicar checkAvailability");
  assert.equal(inStayNames.includes("calculateQuote"), false, "Não deve duplicar calculateQuote");
  assert.equal(inStayNames.includes("createPreReservation"), false, "Não deve duplicar createPreReservation");
  assert.equal(inStayNames.includes("querySystemData"), false, "Não deve enviar querySystemData na Sofia hóspede");
  assert.equal(inStayNames.includes("consultar_disponibilidade"), true, "Deve manter consultar_disponibilidade");
  assert.equal(inStayNames.includes("atualizar_dados_hospede"), true, "Deve manter atualizar_dados_hospede");
  assert.equal(inStayNames.includes("getFlatAmenities"), true, "Deve manter getFlatAmenities (não duplicada)");
  assert.ok(inStayChars < 19000, `Schema de tools IN_STAY deve estar enxuto (<19k chars), obtido: ${inStayChars}`);

  // Retrocompatibilidade com testes legados (sem estadoSessao)
  const legacyTools = buildGeminiTools({ apiActionsEnabled: true, allowedActions: { checkAvailability: true } });
  const legacyNames = legacyTools[0].functionDeclarations.map(d => d.name);
  assert.equal(legacyNames.includes("checkAvailability"), true, "Sem estadoSessao, preserva compatibilidade legada");
});

test("Item 3: prefixo estático do systemInstruction permanece byte-idêntico entre contatos e perguntas de preço/FAQ", async () => {
  const capturedSys = [];
  const mockDb = {
    flats: [
      { id: 1, number: "113", isActive: true },
      { id: 2, number: "408", isActive: true }
    ],
    faqItems: [
      { id: "faq_1", status: "ativo", category: "cafe", question: "Que horas é o café?", answer: "Das 05h às 09h30." },
      { id: "faq_2", status: "ativo", category: "wifi", question: "Qual o Wi-Fi?", answer: "apto {quarto}." }
    ],
    reservations: []
  };

  const makeMock = () => ({
    callGeminiAi: async ({ systemInstruction, role, thinkingLevel }) => {
      capturedSys.push({ systemInstruction, role, thinkingLevel });
      return { ok: true, text: "Resposta mockada", model: GEMINI_LITE_MODEL };
    }
  });

  await generateAiWhatsAppResponse({
    db: mockDb,
    phone: "5522999000001",
    messageText: "Qual a senha do wi-fi?",
    aiClientMock: makeMock()
  });

  await generateAiWhatsAppResponse({
    db: mockDb,
    phone: "5522999000002",
    messageText: "Quanto tá a diária com café?",
    aiClientMock: makeMock()
  });

  assert.equal(capturedSys.length, 2);
  const splitMarker = "# SESSÃO [";
  const prefix1 = capturedSys[0].systemInstruction.split(splitMarker)[0];
  const prefix2 = capturedSys[1].systemInstruction.split(splitMarker)[0];
  assert.ok(prefix1.length > 5000, "Prefixo estático deve conter as regras, KB, FAQs globais e catálogo");
  assert.equal(prefix1, prefix2, "Prefixo estático deve ser 100% byte-idêntico para maximizar Implicit Caching!");
  assert.equal(capturedSys[0].role, "lite", "Pergunta simples de Wi-Fi deve rotear para lite");
});

test("Item 5: resolveSofiaRoutingTier roteia corretamente entre 3.5-flash-lite e 3.8-flash", () => {
  const greet = resolveSofiaRoutingTier({ messageText: "Bom dia" });
  assert.equal(greet.role, "lite");
  assert.equal(greet.thinkingLevel, "minimal");

  const faq = resolveSofiaRoutingTier({ messageText: "Qual a senha do wi-fi?" });
  assert.equal(faq.role, "lite");
  assert.equal(faq.thinkingLevel, "low");

  const complex = resolveSofiaRoutingTier({ messageText: "Quero prorrogar minha estadia até sexta-feira" });
  assert.equal(complex.role, "reasoning");

  const pkg = resolveSofiaRoutingTier({
    messageText: "Qual o flat?",
    guestContext: { contextoSessao: { reserva_atual: { pacote_multi_flat: { codigo_pacote: "PKG-1" } } } }
  });
  assert.equal(pkg.role, "reasoning");

  const media = resolveSofiaRoutingTier({
    messageText: "[image]",
    mediaContentBlocks: [{ type: "image", mime_type: "image/jpeg", data: "abc" }]
  });
  assert.equal(media.role, "reasoning");
});

test("Item 4: callGeminiAi usa store=true e previous_interaction_id no loop de ferramentas com fallback stateless", async () => {
  resetGeminiTelemetry();
  clearGeminiCooldowns();

  const origFetch = globalThis.fetch;
  const sentPayloads = [];
  let callIndex = 0;

  globalThis.fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    sentPayloads.push(body);
    callIndex++;

    if (callIndex === 1) {
      return new Response(
        JSON.stringify({
          id: "int_stateful_001",
          steps: [
            {
              type: "function_call",
              id: "fc_1",
              name: "getFlatAmenities",
              arguments: { flatNumber: "113" }
            }
          ],
          usage: { total_input_tokens: 4500, total_cached_tokens: 3000, total_output_tokens: 40, total_thought_tokens: 20, total_tokens: 4560 }
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }

    return new Response(
      JSON.stringify({
        id: "int_stateful_002",
        steps: [
          { type: "model_output", content: [{ type: "text", text: "O Flat 113 tem cama de solteiro e ar-condicionado!" }] }
        ],
        usage: { total_input_tokens: 4600, total_cached_tokens: 4400, total_output_tokens: 25, total_thought_tokens: 10, total_tokens: 4635 }
      }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
  };

  try {
    const res = await callGeminiAi({
      apiKey: "test-key-1234567890",
      systemInstruction: "Prompt sistema",
      prompt: "O flat 113 tem ar split?",
      db: { flats: [{ id: 1, number: "113", isActive: true }] },
      tools: [
        {
          functionDeclarations: [
            { name: "getFlatAmenities", description: "Comodidades", parameters: { type: "OBJECT", properties: { flatNumber: { type: "STRING" } } } }
          ]
        }
      ],
      role: "lite",
      thinkingLevel: "low",
      telemetryModule: "sofia_whatsapp"
    });

    assert.equal(res.ok, true);
    assert.equal(sentPayloads.length, 2);
    assert.equal(sentPayloads[0].store, true, "Turno 1 com tools deve usar store=true");
    assert.equal(sentPayloads[1].previous_interaction_id, "int_stateful_001", "Turno 2 deve encadear previous_interaction_id");
    assert.equal(sentPayloads[1].system_instruction, undefined, "Turno 2 stateful não reenvia system_instruction");
    assert.equal(sentPayloads[1].input.length, 1, "Turno 2 stateful envia apenas o function_result");
    assert.equal(sentPayloads[1].input[0].type, "function_result");

    const snap = getGeminiTelemetrySnapshot();
    assert.equal(snap.totals.calls, 2);
    assert.ok(snap.totals.estimatedCostUsd > 0, "Telemetria deve estimar custo em USD");
    assert.ok(snap.totalsByModel[GEMINI_LITE_MODEL]?.calls === 2, "Telemetria deve agrupar por modelo");
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("Item 6: resolution por mídia e B2B voucher text-only Pass 1 + escalonamento com PDF resolution:low", async () => {
  // 1. Conversor legado de mídia aplica resolution
  const converted = convertLegacyPartsToInteractionContent(
    [
      { text: "Leia" },
      { inlineData: { mimeType: "image/jpeg", data: "YWJj" } },
      { inlineData: { mimeType: "application/pdf", data: "ZGVm" } }
    ],
    { imageResolution: "medium", documentResolution: "low" }
  );
  assert.equal(converted[1].resolution, "medium");
  assert.equal(converted[2].resolution, "low");

  // 2. Inbound WhatsApp media aplica resolution medium/low
  const mediaBlocks = await resolveInboundMediaForGemini({
    type: "image",
    mediaBase64: "data:image/jpeg;base64,YWJjZA=="
  });
  assert.equal(mediaBlocks.length, 1);
  assert.equal(mediaBlocks[0].resolution, "medium");

  // 3. B2B Voucher com texto nativo rico (>=300 chars) NÃO envia PDF base64 no Pass 1
  const origFetch = globalThis.fetch;
  const payloads = [];
  globalThis.fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    payloads.push(body);
    return new Response(
      JSON.stringify({
        id: "int_b2b_1",
        steps: [
          {
            type: "model_output",
            content: [
              {
                type: "text",
                text: JSON.stringify({
                  b2bReservationNumber: "88877766",
                  guestName: "JOAO SILVA",
                  checkinDate: "2026-12-10",
                  checkoutDate: "2026-12-12",
                  agencyAgentEmail: "agente@agencia.com.br",
                  companyCnpj: "12345678000199"
                })
              }
            ]
          }
        ]
      }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
  };

  try {
    const richPdfText = "CONFIRMACAO DE RESERVA 88877766 HOSPEDE JOAO SILVA CHECKIN 10/12/2026 CHECKOUT 12/12/2026 CNPJ 12.345.678/0001-99 AGENCIA TESTE ".repeat(4);
    const extracted = await extractB2bVoucherWithGeminiAI({
      pdfText: richPdfText,
      extractedPdfTextLen: richPdfText.length,
      pdfBuffers: [Buffer.from("%PDF-1.4 fake pdf content")],
      apiKey: "test-key-b2b-123456"
    });
    assert.equal(extracted?.b2bReservationNumber, "88877766");
    assert.equal(payloads.length, 1, "Deve resolver no Pass 1 text-only sem chamar novamente");
    assert.equal(payloads[0].model, GEMINI_LITE_MODEL);
    assert.equal(payloads[0].input.some(p => p.type === "document"), false, "Pass 1 não deve anexar PDF visual quando texto nativo é rico");
  } finally {
    globalThis.fetch = origFetch;
  }

  // 4. Estimativa de custo USD: 3.5-flash-lite é mais barato que 3.8-flash
  const usageSample = { inputTokens: 10000, cachedTokens: 8000, outputTokens: 200, thoughtTokens: 100 };
  const liteCost = estimateGeminiCallCostUsd(GEMINI_LITE_MODEL, usageSample);
  const flashCost = estimateGeminiCallCostUsd(GEMINI_FLASH_MODEL, usageSample);
  assert.ok(liteCost > 0 && flashCost > liteCost, `Esperava lite (${liteCost}) < flash (${flashCost})`);
});

test("Contingência heurística local funciona sem erro quando Gemini retorna indisponível", async () => {
  const res = await generateAiWhatsAppResponse({
    db: {
      flats: [{ id: 1, number: "408", isActive: true }],
      faqItems: [{ id: "f1", status: "ativo", category: "wifi", question: "Qual o wi-fi?", answer: "Rede apto 408" }],
      reservations: []
    },
    phone: "5522999887766",
    messageText: "Qual a senha do wi-fi?",
    aiClientMock: {
      callGeminiAi: async () => ({ ok: false, error: "HTTP 429 simulado" })
    }
  });
  assert.ok(res && typeof res.replyText === "string" && res.replyText.length > 10, "Deve responder via fallback heurístico sem ReferenceError");
});
