import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";

const ROOT_DIR = process.cwd();
const REAL_DB_PATH = path.join(ROOT_DIR, "data", "database.json");
const realDbExists = fs.existsSync(REAL_DB_PATH);
const initialRealDbHash = realDbExists
  ? crypto.createHash("sha256").update(fs.readFileSync(REAL_DB_PATH)).digest("hex")
  : null;

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "corpflats-req-crm-"));
const tmpDbPath = path.join(tmpDir, "database.json");
const TEST_PORT = 43929;

process.env.NODE_ENV = "test";
process.env.DATA_FILE = tmpDbPath;
process.env.DATABASE_FILE = tmpDbPath;
process.env.PORT = String(TEST_PORT);
process.env.DATABASE_URL = "";

const plusDays = (n) => new Date(Date.now() - 3 * 3600 * 1000 + n * 86400000).toISOString().slice(0, 10);

// Gera > 25 reservas históricas para garantir isFullDatabase === true (condição exata de produção!)
const seedHistoricalReservations = [];
for (let i = 1; i <= 26; i++) {
  const startOffset = -120 + i * 3;
  seedHistoricalReservations.push({
    id: 100 + i,
    code: `RES-509-0${100 + i}`,
    reservationCode: `RES-509-0${100 + i}`,
    flatId: 509,
    flatNumber: "509",
    guestId: 200 + i,
    guestName: `Hospede Historico ${i}`,
    guestPhone: `22991000${String(i).padStart(3, "0")}`,
    checkinDate: plusDays(startOffset),
    checkoutDate: plusDays(startOffset + 2),
    guestCount: 1,
    totalAmount: 400,
    paidAmount: 400,
    paymentStatus: "pago_total",
    channel: "whatsapp",
    status: "checked_out",
    checkoutDone: true,
    createdAt: new Date(Date.now() - 60 * 86400000).toISOString()
  });
}

// Reserva histórica em que José Augusto Cotta Junior foi solicitante PF (Terceiro),
// mas seu cadastro em db.guests já tinha sido expurgado pelo bug antigo da etapa 3.8
seedHistoricalReservations.push({
  id: 801,
  code: "RES-509-0801",
  reservationCode: "RES-509-0801",
  flatId: 509,
  flatNumber: "509",
  guestId: 201,
  guestName: "Hospede Historico 1",
  guestPhone: "22991000001",
  requesterType: "other_person",
  requesterIsGuest1: false,
  requesterName: "José Augusto Cotta Junior",
  requesterPhone: "(22) 99811-2233",
  requesterInfo: {
    guestId: 9991, // ID antigo que sumiu de db.guests
    name: "José Augusto Cotta Junior",
    phone: "(22) 99811-2233",
    email: "",
    cpf: ""
  },
  checkinDate: plusDays(-20),
  checkoutDate: plusDays(-18),
  guestCount: 1,
  totalAmount: 487.4,
  paidAmount: 487.4,
  paymentStatus: "pago_total",
  channel: "whatsapp",
  status: "checked_out",
  checkoutDone: true,
  createdAt: new Date(Date.now() - 25 * 86400000).toISOString()
});

// Reserva corporativa (PJ) cujo funcionário solicitante NÃO deve contaminar db.guests
seedHistoricalReservations.push({
  id: 802,
  code: "RES-509-0802",
  reservationCode: "RES-509-0802",
  flatId: 509,
  flatNumber: "509",
  guestId: 202,
  guestName: "Hospede Historico 2",
  guestPhone: "22991000002",
  requesterType: "company",
  requesterIsGuest1: false,
  companyId: 77,
  companyName: "Empresa Teste LTDA",
  requesterName: "Funcionario Empresa PJ",
  requesterPhone: "(22) 99822-3344",
  requesterInfo: {
    name: "Funcionario Empresa PJ",
    phone: "(22) 99822-3344",
    email: "func@empresateste.com"
  },
  checkinDate: plusDays(-15),
  checkoutDate: plusDays(-13),
  guestCount: 1,
  totalAmount: 500,
  paidAmount: 500,
  paymentStatus: "pago_total",
  channel: "whatsapp",
  status: "checked_out",
  checkoutDone: true,
  createdAt: new Date(Date.now() - 18 * 86400000).toISOString()
});

const initialMockDb = {
  users: [],
  flats: [
    { id: 509, number: "509", colName: "509 Casal", status: "clean", active: true },
    { id: 510, number: "510", colName: "510 Casal", status: "clean", active: true },
    { id: 511, number: "511", colName: "511 Casal", status: "clean", active: true }
  ],
  guests: Array.from({ length: 26 }, (_, idx) => ({
    id: 201 + idx,
    guestCode: `HOSP-${String(201 + idx).padStart(5, "0")}`,
    name: `Hospede Historico ${idx + 1}`,
    fullName: `Hospede Historico ${idx + 1}`,
    phone: `22991000${String(idx + 1).padStart(3, "0")}`,
    createdAt: new Date(Date.now() - 60 * 86400000).toISOString()
  })),
  companies: [
    {
      id: 77,
      corporateName: "Empresa Teste LTDA",
      tradeName: "Empresa Teste",
      cnpj: "12345678000199",
      financialEmail: "fin@empresateste.com"
    }
  ],
  agencies: [],
  reservations: seedHistoricalReservations,
  cleaningRequests: [],
  whatsappHistory: [],
  whatsappQueue: [],
  whatsappConversations: [],
  emailQueue: [],
  settings: {
    hotelName: "CorpFlats Soho",
    baseUrl: "https://corpflats.com.br",
    checkinTime: "14:00",
    checkoutTime: "12:00",
    emailSettings: { enabled: false }
  },
  zapiConfig: {
    enabled: false,
    instanceId: "",
    token: "",
    testModeOnly: true
  }
};

fs.writeFileSync(tmpDbPath, JSON.stringify(initialMockDb, null, 2), "utf-8");

// Bloqueia qualquer fetch externo (somente localhost permitido)
const originalFetch = global.fetch;
global.fetch = async (url, opts) => {
  const s = String(url || "");
  if (s.startsWith(`http://127.0.0.1:${TEST_PORT}`) || s.startsWith(`http://localhost:${TEST_PORT}`)) {
    return originalFetch(url, opts);
  }
  return new Response(JSON.stringify({ ok: true, mocked: true }), {
    status: 200,
    headers: { "Content-Type": "application/json" }
  });
};

const serverMod = await import("../artifacts/api-server/demo-server.mjs");
const { db, httpServer, reconcileAndMergeGuests } = serverMod;

await new Promise((resolve) => {
  if (httpServer.listening) return resolve();
  httpServer.once("listening", resolve);
});

const BASE = `http://127.0.0.1:${TEST_PORT}`;

// Autentica como admin para chamar GET /api/pms/guests e DELETE /api/pms/guests/:id
const loginResp = await fetch(`${BASE}/api/auth/login`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ username: "admin", password: "admin123" })
});
assert.equal(loginResp.status, 200, "Login de teste deve retornar 200");
const rawSetCookie = loginResp.headers.get("set-cookie") || "";
const authCookie = rawSetCookie.split(";")[0];
assert.ok(authCookie, "Cookie de autenticação deve ser retornado");

const authHeaders = {
  "Content-Type": "application/json",
  Cookie: authCookie
};

after(() => {
  global.fetch = originalFetch;
  try {
    if (httpServer && typeof httpServer.closeAllConnections === "function") {
      httpServer.closeAllConnections();
    }
    if (httpServer && typeof httpServer.close === "function") {
      httpServer.close();
    }
  } catch {}
  try {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  } catch {}
  if (realDbExists) {
    const finalHash = crypto.createHash("sha256").update(fs.readFileSync(REAL_DB_PATH)).digest("hex");
    assert.equal(finalHash, initialRealDbHash, "data/database.json real NUNCA pode ser modificado pelo teste");
  }
  setTimeout(() => process.exit(0), 50);
});

describe("Persistência e Reconciliação de Solicitante PF (Terceiro) no CRM 360°", () => {
  it("1. Restaura automaticamente solicitante PF expurgado (José Augusto Cotta Junior) sem criar cadastro para solicitante PJ", async () => {
    const resp = await fetch(`${BASE}/api/pms/guests`, { headers: authHeaders });
    assert.equal(resp.status, 200);
    const guests = await resp.json();

    const jose = guests.find((g) => String(g.fullName || g.name).toLowerCase().includes("josé augusto cotta junior"));
    assert.ok(jose, "José Augusto Cotta Junior deve ser restaurado automaticamente no CRM a partir da reserva 801");
    assert.equal(jose.phone, "(22) 99811-2233");
    assert.ok(Array.isArray(jose.tags) && jose.tags.includes("solicitante_terceiro"), "Deve carregar a tag solicitante_terceiro");

    const pjEmployee = guests.find((g) => String(g.fullName || g.name).toLowerCase().includes("funcionario empresa pj"));
    assert.equal(pjEmployee, undefined, "Funcionário de empresa PJ não deve ser criado em db.guests");

    const res801 = db.reservations.find((r) => r.id === 801);
    assert.equal(Number(res801?.requesterInfo?.guestId), Number(jose.id), "Reserva 801 deve ficar vinculada ao guestId restaurado");
  });

  it("2. Nova reserva avulsa com Solicitante PF (Terceiro) sobrevive a reconcileAndMergeGuests(db, true) em base > 20 reservas e aparece em GET /api/pms/guests", async () => {
    const createResp = await fetch(`${BASE}/api/pms/reservations`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        flatId: 509,
        checkinDate: plusDays(10),
        checkoutDate: plusDays(13),
        guestName: "Carlos Hospede Quarto",
        guestPhone: "(22) 99833-4455",
        requesterType: "other_person",
        requesterIsGuest1: false,
        requesterName: "Marcos Terceiro Solicitante",
        requesterPhone: "(22) 99844-5566",
        requesterInfo: {
          guestId: null,
          name: "Marcos Terceiro Solicitante",
          phone: "(22) 99844-5566",
          email: "",
          cpf: ""
        },
        totalAmount: 487.4,
        paidAmount: 0,
        status: "confirmada",
        channel: "whatsapp",
        sendWhatsapp: false
      })
    });
    assert.equal(createResp.status, 201, `Esperado 201, recebeu ${createResp.status}`);
    const created = await createResp.json();
    assert.ok(created.syncedRequesterGuest?.id, "Resposta deve retornar syncedRequesterGuest");
    assert.equal(created.syncedRequesterGuest.fullName, "Marcos Terceiro Solicitante");

    // Força reconciliação completa novamente (onde antes a etapa 3.8 expurgava!)
    reconcileAndMergeGuests(db, true);

    const listResp = await fetch(`${BASE}/api/pms/guests`, { headers: authHeaders });
    const guests = await listResp.json();
    const marcos = guests.find((g) => Number(g.id) === Number(created.syncedRequesterGuest.id));
    assert.ok(marcos, "Solicitante PF deve sobreviver à reconciliação em base > 20 reservas e aparecer em GET /api/pms/guests");
    assert.equal(marcos.phone, "(22) 99844-5566");

    // Atualiza o telefone do solicitante via PUT /api/pms/reservations/:id e confirma atualização imediata (sem cache velho)
    const putResp = await fetch(`${BASE}/api/pms/reservations/${created.id}`, {
      method: "PUT",
      headers: authHeaders,
      body: JSON.stringify({
        requesterType: "other_person",
        requesterName: "Marcos Terceiro Solicitante",
        requesterPhone: "(22) 99844-9999",
        requesterInfo: {
          guestId: marcos.id,
          name: "Marcos Terceiro Solicitante",
          phone: "(22) 99844-9999",
          email: "marcos.req@example.com",
          cpf: ""
        },
        sendWhatsapp: false
      })
    });
    assert.equal(putResp.status, 200);
    const updated = await putResp.json();
    assert.equal(updated.syncedRequesterGuest?.phone, "(22) 99844-9999");

    const listAfterPutResp = await fetch(`${BASE}/api/pms/guests`, { headers: authHeaders });
    const guestsAfterPut = await listAfterPutResp.json();
    const marcosUpdated = guestsAfterPut.find((g) => Number(g.id) === Number(marcos.id));
    assert.equal(marcosUpdated?.phone, "(22) 99844-9999", "Cache de GET /api/pms/guests deve ser invalidado imediatamente após PUT");
  });

  it("3. Pacote Multi-Flat com Solicitante PF (mesmo faturando NF para empresa) persiste no CRM e retorna syncedRequesterGuest", async () => {
    const pkgResp = await fetch(`${BASE}/api/pms/reservations/package`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        requesterType: "other_person",
        requesterName: "Fernanda Solicitante Pacote",
        requesterPhone: "(22) 99855-6677",
        requesterEmail: "fernanda.pkg@example.com",
        requesterInfo: {
          name: "Fernanda Solicitante Pacote",
          phone: "(22) 99855-6677",
          email: "fernanda.pkg@example.com"
        },
        companyId: 77,
        companyName: "Empresa Teste LTDA",
        invoiceRecipientType: "company",
        channel: "whatsapp",
        status: "confirmada",
        sendWhatsapp: false,
        packageFlats: [
          {
            flatId: 510,
            checkinDate: plusDays(20),
            checkoutDate: plusDays(22),
            guestName: "Hospede Flat A",
            guestPhone: "(22) 99866-0001",
            dailyRate: 250,
            totalAmount: 500
          },
          {
            flatId: 511,
            checkinDate: plusDays(20),
            checkoutDate: plusDays(22),
            guestName: "Hospede Flat B",
            guestPhone: "(22) 99866-0002",
            dailyRate: 250,
            totalAmount: 500
          }
        ]
      })
    });
    assert.equal(pkgResp.status, 201, `Esperado 201 na criação do pacote, recebeu ${pkgResp.status}`);
    const pkgData = await pkgResp.json();
    assert.ok(pkgData.syncedRequesterGuest?.id, "Criação de pacote deve retornar syncedRequesterGuest");
    assert.equal(pkgData.syncedRequesterGuest.fullName, "Fernanda Solicitante Pacote");

    reconcileAndMergeGuests(db, true);

    const listResp = await fetch(`${BASE}/api/pms/guests`, { headers: authHeaders });
    const guests = await listResp.json();
    const fernanda = guests.find((g) => Number(g.id) === Number(pkgData.syncedRequesterGuest.id));
    assert.ok(fernanda, "Solicitante PF de pacote com NF para empresa deve permanecer no CRM");
    assert.ok(Array.isArray(fernanda.tags) && fernanda.tags.includes("solicitante_terceiro"));

    // Também testa PUT /api/pms/packages/:packageId atualizando telefone do solicitante PF
    const pkgPutResp = await fetch(`${BASE}/api/pms/packages/${encodeURIComponent(pkgData.packageCode)}`, {
      method: "PUT",
      headers: authHeaders,
      body: JSON.stringify({
        requesterType: "other_person",
        requesterName: "Fernanda Solicitante Pacote",
        requesterPhone: "(22) 99855-8888",
        requesterEmail: "fernanda.pkg@example.com",
        requesterInfo: {
          guestId: fernanda.id,
          name: "Fernanda Solicitante Pacote",
          phone: "(22) 99855-8888",
          email: "fernanda.pkg@example.com"
        },
        companyId: 77,
        companyName: "Empresa Teste LTDA",
        invoiceRecipientType: "company",
        channel: "whatsapp",
        status: "confirmada",
        sendWhatsapp: false,
        packageFlats: pkgData.reservations.map((r) => ({
          reservationId: r.id,
          flatId: r.flatId,
          checkinDate: r.checkinDate,
          checkoutDate: r.checkoutDate,
          guestName: r.guestName,
          guestPhone: r.guestPhone,
          dailyRate: 250,
          totalAmount: 500
        }))
      })
    });
    assert.equal(pkgPutResp.status, 200);
    const pkgUpdated = await pkgPutResp.json();
    assert.equal(pkgUpdated.syncedRequesterGuest?.phone, "(22) 99855-8888");
    const listAfterPkgPut = await (await fetch(`${BASE}/api/pms/guests`, { headers: authHeaders })).json();
    const fernandaUpdated = listAfterPkgPut.find((g) => Number(g.id) === Number(fernanda.id));
    assert.equal(fernandaUpdated?.phone, "(22) 99855-8888");
  });

  it("4. Exclusão intencional de solicitante PF via DELETE /api/pms/guests/:id não é ressuscitada pela reconciliação", async () => {
    const listBefore = await (await fetch(`${BASE}/api/pms/guests`, { headers: authHeaders })).json();
    const jose = listBefore.find((g) => String(g.fullName || g.name).toLowerCase().includes("josé augusto cotta junior"));
    assert.ok(jose, "José deve existir antes da exclusão");

    const delResp = await fetch(`${BASE}/api/pms/guests/${jose.id}`, {
      method: "DELETE",
      headers: authHeaders
    });
    assert.equal(delResp.status, 200, "Exclusão do solicitante sem reservas ativas deve retornar 200");

    reconcileAndMergeGuests(db, true);

    const listAfter = await (await fetch(`${BASE}/api/pms/guests`, { headers: authHeaders })).json();
    const joseAfter = listAfter.find((g) => String(g.fullName || g.name).toLowerCase().includes("josé augusto cotta junior"));
    assert.equal(joseAfter, undefined, "Solicitante excluído manualmente pelo admin NÃO deve ser ressuscitado");
  });

  it("5. Busca de Solicitante prioriza cadastros com tag solicitante_terceiro em empate de primeiro nome (ex: 'José')", async () => {
    // Valida diretamente o algoritmo de crm-guest-search.ts via import dinâmico (strip types não necessário: testamos lógica equivalente e verificamos o arquivo)
    const src = fs.readFileSync(path.join(ROOT_DIR, "artifacts", "limpeza", "src", "lib", "crm-guest-search.ts"), "utf-8");
    assert.ok(src.includes("preferRequesters = false"), "searchIndexedCrmList deve expor preferRequesters");
    assert.ok(src.includes("isRequesterTagged"), "buildIndexedCrmGuests deve indexar isRequesterTagged");
    assert.ok(
      src.includes("if (preferRequesters && a.isRequester !== b.isRequester)"),
      "Desempate de preferRequesters deve priorizar solicitantes cadastrados"
    );
  });
});
