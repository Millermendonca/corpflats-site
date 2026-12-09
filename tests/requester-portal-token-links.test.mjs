/**
 * Teste Pontual: Correção completa de REQUESTER_TOKEN_REQUIRED no Portal do Solicitante (PKG-* e avulsas)
 * Valida:
 *  1. Backfill idempotente ensureAllReservationsRequesterTokens (mesmo token compartilhado por pacote)
 *  2. renderTemplateButtons & resolveWhatsAppTags sempre emitem /solicitante/PKG-...?t=<token> (inclusive requesterIsGuest1=true e target=guest)
 *  3. healRequesterPortalUrlWithDb & healRequesterPortalUrlsInText reparam qualquer link /solicitante/PKG-* ou /minha-reserva/PKG-* sem ?t=
 *  4. #INS-044 mantido: GET /api/pms/requester-portal/PKG-* exige ?t= válido (403 com message amigável) e libera com ?t= ou sessão de staff
 *  5. POST /api/pms/requester-portal/:code/request-access-link: zero vazamento de dados, cooldown 429 e resposta genérica segura
 *  6. resolveSpaOpenGraphMetadata & classifyOutboundPreviewUrl reconhecem /solicitante/PKG-*
 *  7. Código-fonte do frontend não exibe REQUESTER_TOKEN_REQUIRED cru e não gera links PKG-* sem ?t=
 *
 * Execução: NODE_ENV=test node --test --test-force-exit tests/requester-portal-token-links.test.mjs
 */

process.env.NODE_ENV = "test";
process.env.PORT = "0";
process.env.DATABASE_URL = "";

import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, "..");

import {
  httpServer,
  db,
  ensureAllReservationsRequesterTokens,
  resolveSpaOpenGraphMetadata
} from "../artifacts/api-server/demo-server.mjs";
import {
  resolveWhatsAppTags,
  renderTemplateButtons,
  resolveOrEnsureRequesterPortalToken,
  healRequesterPortalUrlWithDb,
  healRequesterPortalUrlsInText,
  classifyOutboundPreviewUrl,
  DEFAULT_WHATSAPP_TEMPLATES
} from "../artifacts/api-server/zapi-service.mjs";

let server;
let baseUrl;

const todayIso = new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
function addDays(baseIso, deltaDays) {
  const d = new Date(`${baseIso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + deltaDays);
  return d.toISOString().slice(0, 10);
}

async function reqJson(urlPath, { method = "GET", headers = {}, body = undefined } = {}) {
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers: {
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...headers
    },
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  const text = await res.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {
    data = { raw: text };
  }
  return { status: res.status, data };
}

describe("Portal do Solicitante — Links Autenticados (?t=), Backfill, Recuperação Segura e UX", () => {
  before(async () => {
    server = httpServer.listen(0);
    await new Promise((resolve) => server.once("listening", resolve));
    const addr = server.address();
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it("1. ensureAllReservationsRequesterTokens propaga o mesmo token para todos os flats de um pacote legado e gera token para avulsas", () => {
    const fakeDb = {
      reservations: [
        { id: 1, code: "RES-113-9001", packageCode: "PKG-965508", packageId: "PKG-965508", flatNumber: "113" },
        { id: 2, code: "RES-114-9002", packageCode: "PKG-965508", packageId: "PKG-965508", flatNumber: "114" },
        { id: 3, code: "RES-212-9003", packageCode: "PKG-771122", packageId: "PKG-771122", requesterPortalToken: "REQ_EXISTING_771122" },
        { id: 4, code: "RES-215-9004", packageCode: "PKG-771122", packageId: "PKG-771122" },
        { id: 5, code: "RES-504-9005" }
      ]
    };

    const mutated = ensureAllReservationsRequesterTokens(fakeDb);
    assert.equal(mutated, true);
    assert.ok(fakeDb.reservations[0].requesterPortalToken && fakeDb.reservations[0].requesterPortalToken.length >= 16);
    assert.equal(
      fakeDb.reservations[0].requesterPortalToken,
      fakeDb.reservations[1].requesterPortalToken,
      "Todos os flats de PKG-965508 devem compartilhar exatamente o mesmo requesterPortalToken"
    );
    assert.equal(
      fakeDb.reservations[3].requesterPortalToken,
      "REQ_EXISTING_771122",
      "Flat irmão sem token deve herdar o token já existente no pacote"
    );
    assert.ok(fakeDb.reservations[4].requesterPortalToken && fakeDb.reservations[4].requesterPortalToken.length >= 16);

    const mutatedAgain = ensureAllReservationsRequesterTokens(fakeDb);
    assert.equal(mutatedAgain, false, "Segunda execução deve ser idempotente");
  });

  it("2. renderTemplateButtons & resolveWhatsAppTags SEMPRE geram /solicitante/PKG-...?t=<token> mesmo com requesterIsGuest1=true ou target='guest'", () => {
    const fakeDb = {
      settings: { checkinTime: "14:00", checkoutTime: "12:00" },
      reservations: [
        {
          id: 88001,
          code: "RES-113-8801",
          packageId: "PKG-965508",
          packageCode: "PKG-965508",
          flatNumber: "113",
          guestName: "Carlos Titular",
          guestPhone: "22999001122",
          requesterName: "Carlos Titular",
          requesterPhone: "22999001122",
          requesterType: "guest",
          requesterIsGuest1: true,
          status: "pre_reserva",
          paymentStatus: "pendente",
          totalAmount: 544,
          paidAmount: 0,
          checkinDate: addDays(todayIso, 2),
          checkoutDate: addDays(todayIso, 4),
          pixCopiaECola: "00020126360014br.gov.bcb.pix0114479648130001655204000053039865802BR5914CORPFLATS LTDA6006CAMPOS62070503***6304ABCD"
        }
      ]
    };

    // Caso crítico que originava o bug: payload consolidado com code='PKG-965508', sem requesterPortalToken prévio, requesterIsGuest1=true e target='guest'
    const pkgPayload = {
      ...fakeDb.reservations[0],
      code: "PKG-965508",
      packageCode: "PKG-965508",
      flatNumber: "113 e 114",
      totalAmount: 1088,
      paidAmount: 0
    };

    const preTpl = DEFAULT_WHATSAPP_TEMPLATES.find((t) => t.id === "tpl_pre_reserva");
    const remTpl = DEFAULT_WHATSAPP_TEMPLATES.find((t) => t.id === "tpl_pre_reserva_lembrete");
    assert.ok(preTpl && remTpl);

    for (const targetRole of ["guest", "requester"]) {
      const btnsPre = renderTemplateButtons(preTpl.buttons, pkgPayload, fakeDb, "https://corpflats.com.br", targetRole, preTpl);
      const payBtnPre = btnsPre.find((b) => b.id === "btn_pagar" || b.id === "btn_portal");
      assert.ok(payBtnPre?.url, `Botão de pagamento deve existir para target=${targetRole}`);
      assert.match(
        payBtnPre.url,
        /^https:\/\/corpflats\.com\.br\/solicitante\/PKG-965508\?t=[A-Za-z0-9_-]{8,}$/,
        `Botão pre_reserva (target=${targetRole}) deve apontar para /solicitante/PKG-965508?t=<token>, recebido: ${payBtnPre.url}`
      );

      const btnsRem = renderTemplateButtons(remTpl.buttons, pkgPayload, fakeDb, "https://corpflats.com.br", targetRole, remTpl);
      const payBtnRem = btnsRem.find((b) => b.id === "btn_pagar" || b.id === "btn_portal");
      assert.match(
        payBtnRem.url,
        /^https:\/\/corpflats\.com\.br\/solicitante\/PKG-965508\?t=[A-Za-z0-9_-]{8,}$/,
        `Botão lembrete (target=${targetRole}) deve apontar para /solicitante/PKG-965508?t=<token>, recebido: ${payBtnRem.url}`
      );
    }

    // Token gerado deve ter sido propagado de volta para db.reservations
    const persistedTok = fakeDb.reservations[0].requesterPortalToken;
    assert.ok(persistedTok && persistedTok.length >= 16);

    const resolvedTagUrl = resolveWhatsAppTags("{{link_portal_hospede}}", pkgPayload, fakeDb, "https://corpflats.com.br", "guest", preTpl);
    assert.equal(resolvedTagUrl, `https://corpflats.com.br/solicitante/PKG-965508?t=${persistedTok}`);
  });

  it("3. healRequesterPortalUrlWithDb & healRequesterPortalUrlsInText consertam links /minha-reserva/PKG-* e /solicitante/PKG-* sem token", () => {
    const fakeDb = {
      reservations: [
        {
          id: 88010,
          code: "RES-215-8810",
          packageCode: "PKG-965508",
          requesterPortalToken: "REQ_TOKEN_965508_VALID"
        }
      ]
    };

    assert.equal(
      healRequesterPortalUrlWithDb("https://corpflats.com.br/minha-reserva/PKG-965508", fakeDb),
      "https://corpflats.com.br/solicitante/PKG-965508?t=REQ_TOKEN_965508_VALID"
    );
    assert.equal(
      healRequesterPortalUrlWithDb("https://corpflats.com.br/minha-reserva/PKG-965508?requester=1", fakeDb),
      "https://corpflats.com.br/solicitante/PKG-965508?t=REQ_TOKEN_965508_VALID"
    );
    assert.equal(
      healRequesterPortalUrlWithDb("https://corpflats.com.br/solicitante/PKG-965508#hospedes", fakeDb),
      "https://corpflats.com.br/solicitante/PKG-965508?t=REQ_TOKEN_965508_VALID#hospedes"
    );
    // Links individuais de hóspede NÃO devem ser alterados (preserva sigilo tarifário)
    assert.equal(
      healRequesterPortalUrlWithDb("https://corpflats.com.br/minha-reserva/RES-215-8810", fakeDb),
      "https://corpflats.com.br/minha-reserva/RES-215-8810"
    );

    const healedMsg = healRequesterPortalUrlsInText(
      "Acesse seu pacote: https://corpflats.com.br/minha-reserva/PKG-965508?requester=1 ou https://corpflats.com.br/solicitante/PKG-965508.",
      fakeDb
    );
    assert.ok(healedMsg.includes("https://corpflats.com.br/solicitante/PKG-965508?t=REQ_TOKEN_965508_VALID"));
    assert.ok(!healedMsg.includes("/minha-reserva/PKG-965508"));
  });

  it("4. GET /api/pms/requester-portal/:code mantém #INS-044 (403 sem token, 200 com token) e POST /request-access-link é seguro contra vazamento e spam", async () => {
    const pkgRes = {
      id: 998655,
      code: "RES-113-9655",
      packageId: "PKG-965508",
      packageCode: "PKG-965508",
      requesterPortalToken: "REQ_TEST_PKG965508",
      requesterName: "Ana Solicitante",
      requesterPhone: "22999112233",
      requesterEmail: "ana.solicitante@empresa.com.br",
      requesterType: "company",
      requesterIsGuest1: false,
      guestName: "João Hóspede",
      guestPhone: "22988001122",
      flatId: 1,
      flatNumber: "113",
      status: "pre_reserva",
      paymentStatus: "pendente",
      totalAmount: 544,
      paidAmount: 0,
      checkinDate: addDays(todayIso, 3),
      checkoutDate: addDays(todayIso, 5)
    };
    db.reservations.push(pkgRes);
    try {
      const noTok = await reqJson("/api/pms/requester-portal/PKG-965508", {
        headers: { "x-enforce-auth": "true" }
      });
      assert.equal(noTok.status, 403);
      assert.equal(noTok.data.error, "REQUESTER_TOKEN_REQUIRED");
      assert.ok(
        typeof noTok.data.message === "string" && noTok.data.message.length > 20,
        "403 deve retornar mensagem amigável em português no campo message"
      );

      const withTok = await reqJson("/api/pms/requester-portal/PKG-965508?t=REQ_TEST_PKG965508", {
        headers: { "x-enforce-auth": "true" }
      });
      assert.equal(withTok.status, 200);
      assert.equal(withTok.data.success, true);
      assert.equal(withTok.data.locatorCode, "PKG-965508");

      // Self-service recovery: NÃO pode vazar token, telefone, e-mail nem existência da reserva
      const recValid = await reqJson("/api/pms/requester-portal/PKG-965508/request-access-link", {
        method: "POST",
        body: { suppressExternalSend: true }
      });
      assert.equal(recValid.status, 200);
      assert.equal(recValid.data.success, true);
      const serializedValid = JSON.stringify(recValid.data);
      assert.ok(!serializedValid.includes("REQ_TEST_PKG965508"), "Nunca vazar requesterPortalToken no response HTTP");
      assert.ok(!serializedValid.includes("22999112233"), "Nunca vazar telefone do solicitante");
      assert.ok(!serializedValid.includes("ana.solicitante@empresa.com.br"), "Nunca vazar e-mail do solicitante");

      // Localizador inexistente retorna exatamente a mesma resposta genérica (zero enumeração)
      const recMissing = await reqJson("/api/pms/requester-portal/PKG-000000/request-access-link", {
        method: "POST",
        body: { suppressExternalSend: true }
      });
      assert.equal(recMissing.status, 200);
      assert.equal(recMissing.data.message, recValid.data.message);

      // Reenvio imediato do mesmo código deve sofrer cooldown 429
      const recThrottle = await reqJson("/api/pms/requester-portal/PKG-965508/request-access-link", {
        method: "POST",
        body: { suppressExternalSend: true }
      });
      assert.equal(recThrottle.status, 429);
      assert.ok(Number(recThrottle.data.retryAfterSeconds) > 0);
    } finally {
      db.reservations = db.reservations.filter((r) => r.id !== 998655);
    }
  });

  it("5. OpenGraph (resolveSpaOpenGraphMetadata) e Z-API Link Preview reconhecem /solicitante/PKG-* corretamente", () => {
    const fakeDb = {
      zapiConfig: {},
      reservations: [
        {
          id: 998656,
          code: "RES-202-9656",
          packageId: "PKG-554433",
          packageCode: "PKG-554433",
          flatNumber: "202",
          requesterName: "Beatriz Gestora",
          status: "confirmada",
          checkinDate: addDays(todayIso, 4),
          checkoutDate: addDays(todayIso, 6)
        }
      ]
    };

    const ogConfirm = resolveSpaOpenGraphMetadata(
      { path: "/solicitante/PKG-554433", originalUrl: "/solicitante/PKG-554433?t=tok_x", query: { t: "tok_x" } },
      fakeDb
    );
    assert.ok(ogConfirm.title.includes("Portal do Solicitante"), `Esperava título Portal do Solicitante, veio: ${ogConfirm.title}`);
    assert.ok(ogConfirm.title.includes("PKG-554433"), `Esperava PKG-554433 no título, veio: ${ogConfirm.title}`);

    const zapiPrev = classifyOutboundPreviewUrl("https://corpflats.com.br/solicitante/PKG-554433?t=tok_x", {}, fakeDb);
    assert.ok(zapiPrev && zapiPrev.title.includes("Portal do Solicitante"), `Preview Z-API deve identificar Portal do Solicitante, veio: ${zapiPrev?.title}`);
    assert.ok(!zapiPrev.linkDescription.toLowerCase().includes("wi-fi"), "Preview do Portal do Solicitante não deve mencionar Wi-Fi");
  });

  it("6. Frontend (requester-portal, hover-card, reservations-list, use-quick-messages) usa /solicitante com ?t= e nunca expõe REQUESTER_TOKEN_REQUIRED cru", () => {
    const reqPortalSrc = fs.readFileSync(path.join(rootDir, "artifacts/limpeza/src/pages/requester-portal.tsx"), "utf8");
    const hoverCardSrc = fs.readFileSync(path.join(rootDir, "artifacts/limpeza/src/components/reservation-hover-card.tsx"), "utf8");
    const resListSrc = fs.readFileSync(path.join(rootDir, "artifacts/limpeza/src/pages/reservations-list.tsx"), "utf8");
    const quickMsgSrc = fs.readFileSync(path.join(rootDir, "artifacts/limpeza/src/hooks/use-quick-messages.ts"), "utf8");

    assert.ok(reqPortalSrc.includes("formatRequesterPortalError"), "requester-portal.tsx deve mapear erros técnicos para mensagens amigáveis");
    assert.ok(reqPortalSrc.includes("request-access-link"), "requester-portal.tsx deve oferecer botão de reenvio seguro do link autenticado");
    assert.ok(reqPortalSrc.includes("parseLocatorAndToken"), "requester-portal.tsx deve aceitar colar link completo com ?t=");
    assert.ok(!hoverCardSrc.includes("?requester=1"), "reservation-hover-card.tsx não pode gerar link PKG-* legado sem token");
    assert.ok(hoverCardSrc.includes("/solicitante/"), "reservation-hover-card.tsx deve usar /solicitante/:pkg?t=");
    assert.ok(!resListSrc.includes("?requester=1"), "reservations-list.tsx não pode gerar link PKG-* legado sem token");
    assert.ok(resListSrc.includes("/solicitante/"), "reservations-list.tsx deve usar /solicitante/:pkg?t=");
    assert.ok(quickMsgSrc.includes("/solicitante/"), "use-quick-messages.ts deve usar /solicitante/:pkg?t= para pacotes");
  });
});
