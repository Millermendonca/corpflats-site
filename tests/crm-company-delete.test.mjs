/**
 * Teste Pontual: Exclusão de Cadastro de Empresa (PJ) no CRM
 * Escopo estrito: Valida exclusivamente GET/POST/DELETE /api/companies/:id,
 * desvinculação segura (preservando reservas, boletos e NFS-e), revogação de
 * token da Central Financeira, proteção anti-ressurreição (tombstone contra seed)
 * e recriação manual posterior.
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";

test("CRM Empresas: exclusão, preservação de histórico, tombstone anti-ressurreição e recriação", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "corpflats-comp-del-"));
  const tmpDbFile = path.join(tmpDir, "db.json");
  const testPort = 43900 + Math.floor(Math.random() * 400);

  const seedDb = {
    users: [{ id: 1, username: "admin", role: "admin", name: "Admin Teste" }],
    flats: [{ id: 1, number: "113", status: "disponivel", category: "standard" }],
    guests: [
      {
        id: 101,
        fullName: "Colaborador Empresa Teste",
        name: "Colaborador Empresa Teste",
        documentNumber: "11122233344",
        phone: "22999110001",
        companyId: 900,
      },
    ],
    companies: [
      {
        id: 900,
        corporateName: "ALPHA ENGENHARIA TESTE LTDA",
        razaoSocial: "ALPHA ENGENHARIA TESTE LTDA",
        tradeName: "Alpha Engenharia",
        nomeFantasia: "Alpha Engenharia",
        cnpj: "33.444.555/0001-66",
        financialEmail: "fin@alpha-teste.com.br",
        phone: "(22) 99888-7766",
        billingEnabled: true,
        allowsDirectReservations: true,
        requesters: [
          {
            id: "creq_900_ana",
            name: "Ana Solicitante",
            phone: "(22) 99888-7766",
            email: "ana@alpha-teste.com.br",
            role: "RH",
            isDefault: true,
          },
        ],
      },
    ],
    agencies: [
      {
        id: 1,
        corporateName: "Agência Teste B2B Ltda",
        tradeName: "Agência Teste",
        cnpj: "12.345.678/0001-99",
        clientCompanyIds: [900],
      },
    ],
    reservations: [
      {
        id: 501,
        code: "RES-113-0501",
        flatId: 1,
        flatNumber: "113",
        checkinDate: "2026-11-10",
        checkoutDate: "2026-11-12",
        status: "checkout",
        channel: "whatsapp",
        guestId: 101,
        guestName: "Colaborador Empresa Teste",
        requesterType: "company",
        companyId: 900,
        companyName: "Alpha Engenharia",
        companyCnpj: "33.444.555/0001-66",
        totalAmount: 420,
      },
    ],
    boletos: [
      {
        id: "bol_alpha_501",
        reservationId: 501,
        reservationCode: "RES-113-0501",
        companyId: 900,
        payerType: "company",
        payerName: "ALPHA ENGENHARIA TESTE LTDA",
        payerDocument: "33444555000166",
        amount: 420,
        status: "aberto",
        dueDate: "2026-12-25",
        createdAt: "2026-11-12T12:00:00.000Z",
      },
    ],
    invoices: [
      {
        id: "inv_alpha_501",
        reservationId: 501,
        reservationCode: "RES-113-0501",
        companyId: 900,
        tomadorNome: "ALPHA ENGENHARIA TESTE LTDA",
        tomadorCpfCnpj: "33444555000166",
        numeroNfse: "202600900",
        status: "autorizada",
        valorServico: 420,
        dataEmissao: "2026-11-12T13:00:00.000Z",
      },
    ],
    financialHubTokens: [
      {
        id: "fht_900",
        token: "fhub_test_alpha_900",
        kind: "company",
        companyId: 900,
        label: "Alpha Engenharia",
        revokedAt: null,
        createdAt: "2026-11-12T10:00:00.000Z",
        updatedAt: "2026-11-12T10:00:00.000Z",
      },
    ],
    blocks: [],
    cleaningRequests: [],
    settings: { checkinTime: "14:00", checkoutTime: "12:00" },
  };
  fs.writeFileSync(tmpDbFile, JSON.stringify(seedDb, null, 2), "utf-8");

  const serverProc = spawn(process.execPath, ["artifacts/api-server/demo-server.mjs"], {
    env: {
      ...process.env,
      NODE_ENV: "test",
      PORT: String(testPort),
      DATA_FILE: tmpDbFile,
      DATABASE_URL: "",
      WHATSAPP_SIMULATION_MODE: "true",
      DISABLE_BACKGROUND_CRONS: "true",
    },
    stdio: "ignore",
  });

  const baseUrl = `http://127.0.0.1:${testPort}`;
  let ready = false;
  for (let i = 0; i < 45; i++) {
    await new Promise((r) => setTimeout(r, 300));
    try {
      const r = await fetch(`${baseUrl}/api/companies`, { signal: AbortSignal.timeout(1000) });
      if (r.ok) {
        ready = true;
        break;
      }
    } catch {}
  }

  try {
    assert.equal(ready, true, "Servidor de teste deve iniciar dentro do tempo limite");

    // 1. GET /api/companies retorna contagens enriquecidas para o modal de confirmação
    const listBeforeRes = await fetch(`${baseUrl}/api/companies`);
    assert.equal(listBeforeRes.status, 200);
    const listBefore = await listBeforeRes.json();
    const alphaBefore = listBefore.find((c) => Number(c.id) === 900);
    assert.ok(alphaBefore, "Empresa Alpha Engenharia deve constar no CRM");
    assert.equal(alphaBefore.guestsCount, 1);
    assert.equal(alphaBefore.reservationsCount, 1);
    assert.equal(alphaBefore.boletosCount, 1);
    assert.equal(alphaBefore.openBoletosCount, 1);
    assert.equal(alphaBefore.invoicesCount, 1);

    // 2. DELETE /api/companies/900 remove empresa e preserva reservas/boletos/NFS-e
    const delRes = await fetch(`${baseUrl}/api/companies/900`, { method: "DELETE" });
    assert.equal(delRes.status, 200);
    const delBody = await delRes.json();
    assert.equal(delBody.success, true);
    assert.equal(delBody.deletedCompanyId, 900);
    assert.equal(delBody.unlinkedGuests, 1);
    assert.equal(delBody.unlinkedReservations, 1);
    assert.equal(delBody.revokedHubTokens, 1);
    assert.equal(delBody.preservedBoletos, 1);
    assert.equal(delBody.preservedInvoices, 1);

    // 3. Empresa não aparece mais em GET /api/companies e segunda exclusão retorna 404
    const listAfterRes = await fetch(`${baseUrl}/api/companies`);
    const listAfter = await listAfterRes.json();
    assert.equal(listAfter.some((c) => Number(c.id) === 900), false, "Empresa excluída não pode mais constar");

    const delAgainRes = await fetch(`${baseUrl}/api/companies/900`, { method: "DELETE" });
    assert.equal(delAgainRes.status, 404, "Segunda exclusão deve retornar 404");

    // 4. Valida persistência em disco: desvinculação + preservação de histórico + revogação de token
    const savedState = JSON.parse(fs.readFileSync(tmpDbFile, "utf-8"));
    const guest101 = savedState.guests.find((g) => Number(g.id) === 101);
    assert.equal(guest101.companyId, null, "Hóspede deve ter companyId desvinculado");
    const res501 = savedState.reservations.find((r) => Number(r.id) === 501);
    assert.ok(res501, "Reserva histórica deve ser preservada");
    assert.equal(res501.companyId, null, "Reserva deve ter companyId desvinculado");
    assert.equal(res501.companyName, "Alpha Engenharia", "Texto histórico da empresa na reserva deve ser mantido");
    assert.equal(savedState.boletos.length, 1, "Boleto emitido deve ser preservado");
    assert.equal(savedState.invoices.length, 1, "NFS-e emitida deve ser preservada");
    const tok900 = savedState.financialHubTokens.find((t) => t.id === "fht_900");
    assert.ok(tok900.revokedAt, "Token da Central Financeira deve ser revogado");
    assert.equal(savedState.agencies[0].clientCompanyIds.includes(900), false, "Agência não deve manter companyId órfão");
    assert.ok(savedState.deletedCompanyIds.includes(900), "Tombstone por ID deve ser gravado");
    assert.ok(savedState.deletedCompanyCnpjs.includes("33444555000166"), "Tombstone por CNPJ deve ser gravado");

    // 5. Exclusão de empresa seeded (ex: Goal Prime / Lactalis) NÃO pode ressuscitar em novo GET /api/companies
    const seededComp = listAfter.find((c) => /lactalis|goal\s*prime/i.test(String(c.tradeName || c.corporateName || "")));
    assert.ok(seededComp, "Deve haver empresa seeded presente para validar proteção anti-ressurreição");
    const delSeedRes = await fetch(`${baseUrl}/api/companies/${seededComp.id}`, { method: "DELETE" });
    assert.equal(delSeedRes.status, 200);
    const listAfterSeedDel = await (await fetch(`${baseUrl}/api/companies`)).json();
    assert.equal(
      listAfterSeedDel.some((c) => Number(c.id) === Number(seededComp.id) || String(c.corporateName || "").toLowerCase() === String(seededComp.corporateName || "").toLowerCase()),
      false,
      "Empresa seeded excluída não pode ressuscitar após GET /api/companies (ensureB2bSeedData)"
    );

    // 6. Recriação manual posterior via POST /api/companies limpa tombstone e gera novo ID
    const recreateRes = await fetch(`${baseUrl}/api/companies`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        corporateName: "ALPHA ENGENHARIA TESTE LTDA",
        tradeName: "Alpha Engenharia",
        cnpj: "33.444.555/0001-66",
        financialEmail: "novo@alpha-teste.com.br",
      }),
    });
    assert.equal(recreateRes.status, 201);
    const recreated = await recreateRes.json();
    assert.notEqual(Number(recreated.id), 900, "Recriação deve usar novo ID sem colidir com ID excluído");
    const listAfterRecreate = await (await fetch(`${baseUrl}/api/companies`)).json();
    assert.equal(
      listAfterRecreate.some((c) => Number(c.id) === Number(recreated.id)),
      true,
      "Empresa recriada manualmente deve permanecer listada"
    );
  } finally {
    try { serverProc.kill("SIGTERM"); } catch {}
    await new Promise((r) => setTimeout(r, 300));
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
});
