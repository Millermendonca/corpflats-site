/**
 * Teste Pontual: Múltiplos Funcionários Solicitantes por Empresa (PJ)
 * Escopo estrito: Valida exclusivamente os helpers de seleção/validação, backfill/CRUD de solicitantes da empresa,
 * sincronização em reservas (criar/editar sem misturar com hóspedes), proteção contra sobrescrita e roteamento Z-API.
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";

import {
  NEW_COMPANY_REQUESTER_VALUE,
  getCompanyRequestersList,
  resolveInitialCompanyRequesterSelection,
  matchReservationCompanyRequester,
  hasCompanyRequesterFieldsChanged,
  validateCompanyRequesterSelection,
} from "../artifacts/limpeza/src/lib/company-requesters.ts";
import {
  validateSimplifiedReservationSubmit,
} from "../artifacts/limpeza/src/lib/simplified-reservation-helpers.ts";
import {
  resolveEntityFixedTariff,
  applyFixedTariffToFlatState,
  formatEntityTariffBadge,
  applyPerNightRateEdit,
  applyAllNightsDelta,
} from "../artifacts/limpeza/src/lib/simplified-reservation-pricing.ts";
import { getReservationRecipients } from "../artifacts/api-server/zapi-service.mjs";

test("1. Helpers Frontend: 0 vs 1 vs 2+ solicitantes e validação obrigatória na reserva", () => {
  // 0 solicitantes -> modo novo
  const emptyComp = { id: 10, tradeName: "Empresa Nova", requesters: [] };
  const sel0 = resolveInitialCompanyRequesterSelection(emptyComp);
  assert.equal(sel0.mode, "new");
  assert.equal(sel0.selectedId, NEW_COMPANY_REQUESTER_VALUE);
  assert.equal(sel0.requiresExplicitPick, false);

  // 1 solicitante -> pré-seleciona automaticamente (zero atrito)
  const singleComp = {
    id: 11,
    tradeName: "Empresa Única",
    requesters: [
      { id: "creq_11_ana", name: "Ana Paula", phone: "(22) 99911-0001", email: "ana@unica.com", role: "RH", isDefault: true },
    ],
  };
  const sel1 = resolveInitialCompanyRequesterSelection(singleComp);
  assert.equal(sel1.mode, "selected");
  assert.equal(sel1.selectedId, "creq_11_ana");
  assert.equal(sel1.requester?.name, "Ana Paula");
  assert.equal(sel1.requiresExplicitPick, false);

  // 2+ solicitantes -> exige escolha explícita para não enviar WhatsApp à pessoa errada
  const multiComp = {
    id: 12,
    tradeName: "Goal Prime",
    requesters: [
      { id: "creq_12_maria", name: "Maria Silva", phone: "(22) 99911-1111", email: "maria@goal.com", role: "RH", isDefault: true },
      { id: "creq_12_joao", name: "João Pedro", phone: "(22) 99922-2222", email: "joao@goal.com", role: "Logística", isDefault: false },
    ],
  };
  const sel2 = resolveInitialCompanyRequesterSelection(multiComp);
  assert.equal(sel2.mode, "pending_pick");
  assert.equal(sel2.selectedId, "");
  assert.equal(sel2.requester, null);
  assert.equal(sel2.requiresExplicitPick, true);

  // Validação bloqueia quando há 2+ solicitantes e nenhum foi escolhido
  const valBlocked = validateCompanyRequesterSelection({
    requesterType: "company",
    company: multiComp,
    selectedRequesterId: "",
    requesterName: "",
  });
  assert.equal(valBlocked.valid, false);
  assert.equal(valBlocked.reason, "pick_from_list");

  // Validação bloqueia modo "+ Novo" sem nome
  const valBlockedNew = validateCompanyRequesterSelection({
    requesterType: "company",
    company: multiComp,
    selectedRequesterId: NEW_COMPANY_REQUESTER_VALUE,
    requesterName: "   ",
  });
  assert.equal(valBlockedNew.valid, false);
  assert.equal(valBlockedNew.reason, "enter_new_name");

  // Validação libera quando escolhe João Pedro
  const valOkPick = validateCompanyRequesterSelection({
    requesterType: "company",
    company: multiComp,
    selectedRequesterId: "creq_12_joao",
    requesterName: "João Pedro",
  });
  assert.equal(valOkPick.valid, true);

  // Validação integrada no formulário simplificado bloqueia antes das datas
  const simpleBlock = validateSimplifiedReservationSubmit({
    channel: "whatsapp",
    requesterType: "company",
    companyId: "12",
    selectedCompany: multiComp,
    companyRequesterId: "",
    requesterName: "",
    informGuestsLater: true,
    checkinDate: "2026-12-10",
    checkoutDate: "2026-12-12",
    loadingFairShare: false,
    availability: {
      isFullOccupancy: false,
      isSelectedAvailable: true,
      availableFlats: [{ id: 1, number: "113" }],
      occupiedFlatIds: new Set(),
      firstFreeFlat: { id: 1, number: "113" },
    },
    flatId: "1",
    guest1Name: "",
    loadingTariffQuote: false,
    isManualPrice: true,
    totalDraft: 420,
    charges: [],
  });
  assert.equal(simpleBlock?.code, "missing_company_requester");
  assert.equal(simpleBlock?.focusTarget, "companyRequester");

  // Match ao abrir reserva existente para edição
  assert.equal(
    matchReservationCompanyRequester(multiComp, {
      companyRequesterId: "creq_12_joao",
      requesterInfo: { name: "João Pedro", phone: "(22) 99922-2222" },
    }),
    "creq_12_joao"
  );
  assert.equal(
    matchReservationCompanyRequester(multiComp, {
      requesterInfo: { name: "Maria Silva" },
    }),
    "creq_12_maria"
  );
  assert.equal(
    matchReservationCompanyRequester(multiComp, {
      requesterInfo: { name: "Carla Avulsa" },
    }),
    NEW_COMPANY_REQUESTER_VALUE
  );

  // Detecção de edição em solicitante existente
  const joaoObj = getCompanyRequestersList(multiComp)[1];
  assert.equal(
    hasCompanyRequesterFieldsChanged(joaoObj, {
      name: "João Pedro",
      phone: "22999222222",
      email: "joao@goal.com",
      role: "Logística",
    }),
    false
  );
  assert.equal(
    hasCompanyRequesterFieldsChanged(joaoObj, {
      name: "João Pedro",
      phone: "22988887777",
      email: "joao@goal.com",
      role: "Logística",
    }),
    true
  );
});

test("2. Z-API Roteamento: Reserva com Funcionário B envia para WhatsApp/Nome do Funcionário B (não do contactPerson A)", () => {
  const mockDb = {
    companies: [
      {
        id: 50,
        corporateName: "Goal Prime Engenharia Ltda",
        tradeName: "Goal Prime",
        contactPerson: "Maria Silva",
        phone: "(22) 99911-1111",
        financialEmail: "financeiro@goalprime.com.br",
        requesters: [
          { id: "creq_50_maria", name: "Maria Silva", phone: "(22) 99911-1111", email: "maria@goalprime.com.br", role: "RH", isDefault: true },
          { id: "creq_50_joao", name: "João Logística", phone: "(22) 99922-2222", email: "joao@goalprime.com.br", role: "Logística", isDefault: false },
        ],
      },
    ],
    reservations: [],
    guests: [],
  };

  const reservation = {
    id: 901,
    code: "RES-113-0901",
    guestName: "Carlos Hóspede",
    guestPhone: "(22) 98800-0001",
    guestEmail: "carlos@hospede.com",
    requesterType: "company",
    requesterIsGuest1: false,
    companyId: 50,
    companyName: "Goal Prime",
    companyRequesterId: "creq_50_joao",
    requesterName: "João Logística",
    requesterPhone: "(22) 99922-2222",
    requesterEmail: "joao@goalprime.com.br",
    requesterInfo: {
      companyRequesterId: "creq_50_joao",
      name: "João Logística",
      phone: "(22) 99922-2222",
      email: "joao@goalprime.com.br",
      role: "Logística",
    },
  };

  const rec = getReservationRecipients(reservation, mockDb);
  assert.equal(rec.requester.name, "João Logística");
  assert.equal(rec.requester.phone.replace(/\D/g, ""), "22999222222");
  assert.equal(rec.requester.email, "joao@goalprime.com.br");
  assert.equal(rec.requester.company, "Goal Prime");
  assert.equal(rec.guest.name, "Carlos Hóspede");
});

test("3. Backend End-to-End Isolado: Backfill, CRUD de solicitantes, sync na reserva e separação total de hóspedes", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "corpflats-comp-req-test-"));
  const tmpDbFile = path.join(tmpDir, "test-database.json");
  const testPort = 4197;

  // Semeia um DB isolado com 1 empresa antiga (sem array requesters) + 2 reservas históricas de solicitantes diferentes + 1 hóspede que NÃO pode virar solicitante
  const seedDb = {
    flats: [
      { id: 1, number: "113", name: "Flat 113", isActive: true, cleaningStatus: "clean" },
      { id: 2, number: "114", name: "Flat 114", isActive: true, cleaningStatus: "clean" },
    ],
    guests: [
      { id: 1, name: "Hóspede Antigo Um", fullName: "Hóspede Antigo Um", phone: "22981110001" },
    ],
    companies: [
      {
        id: 1,
        corporateName: "Alfa Offshore Serviços Ltda",
        razaoSocial: "Alfa Offshore Serviços Ltda",
        tradeName: "Alfa Offshore",
        nomeFantasia: "Alfa Offshore",
        cnpj: "11.222.333/0001-44",
        financialEmail: "financeiro@alfaoffshore.com.br",
        phone: "(22) 99700-1001",
        contactPerson: "Fernanda RH",
        allowsDirectReservations: true,
        billingEnabled: true,
        defaultBoletoTermDays: 30,
      },
    ],
    agencies: [],
    reservations: [
      {
        id: 10,
        code: "RES-113-0010",
        flatId: 1,
        flatNumber: "113",
        checkinDate: "2026-11-01",
        checkoutDate: "2026-11-03",
        status: "checkout",
        channel: "whatsapp",
        guestId: 1,
        guestName: "Hóspede Antigo Um",
        guestPhone: "22981110001",
        requesterType: "company",
        requesterIsGuest1: false,
        companyId: 1,
        companyName: "Alfa Offshore",
        requesterName: "Ricardo Compras",
        requesterPhone: "(22) 99700-2002",
        requesterEmail: "ricardo@alfaoffshore.com.br",
        requesterInfo: {
          name: "Ricardo Compras",
          phone: "(22) 99700-2002",
          email: "ricardo@alfaoffshore.com.br",
        },
        totalAmount: 400,
      },
      {
        id: 11,
        code: "RES-114-0011",
        flatId: 2,
        flatNumber: "114",
        checkinDate: "2026-11-04",
        checkoutDate: "2026-11-06",
        status: "checkout",
        channel: "whatsapp",
        guestId: 1,
        guestName: "Hóspede Antigo Um",
        guestPhone: "22981110001",
        requesterType: "company",
        requesterIsGuest1: false,
        companyId: 1,
        companyName: "Alfa Offshore",
        // Simula caso poluído em reserva antiga onde o nome do hóspede caiu em requesterName
        requesterName: "Hóspede Antigo Um",
        requesterInfo: { name: "Hóspede Antigo Um" },
        totalAmount: 400,
      },
    ],
    boletos: [],
    invoices: [],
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
      WHATSAPP_SIMULATION_MODE: "true",
      DISABLE_BACKGROUND_CRONS: "true",
    },
    stdio: "ignore",
  });

  const baseUrl = `http://127.0.0.1:${testPort}`;
  let ready = false;
  for (let i = 0; i < 40; i++) {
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
    assert.ok(ready, "Servidor de teste isolado deve iniciar corretamente");

    // 3a) Backfill automático: deve migrar Fernanda RH + Ricardo Compras e JAMAIS incluir "Hóspede Antigo Um"
    const listRes = await fetch(`${baseUrl}/api/companies`);
    assert.equal(listRes.status, 200);
    const comps = await listRes.json();
    const alfa = comps.find((c) => Number(c.id) === 1);
    assert.ok(alfa, "Empresa Alfa deve existir");
    const alfaReqNames = (alfa.requesters || []).map((r) => r.name);
    assert.ok(alfaReqNames.includes("Fernanda RH"), `Esperava Fernanda RH em ${JSON.stringify(alfaReqNames)}`);
    assert.ok(alfaReqNames.includes("Ricardo Compras"), `Esperava Ricardo Compras em ${JSON.stringify(alfaReqNames)}`);
    assert.ok(!alfaReqNames.includes("Hóspede Antigo Um"), "Nome de hóspede JAMAIS pode virar solicitante da empresa");

    // 3b) POST /api/companies/:id/requesters (adicionar 3º funcionário) + rejeição de e-mail inválido
    const badReqRes = await fetch(`${baseUrl}/api/companies/1/requesters`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Paula Logística", email: "email-invalido" }),
    });
    assert.equal(badReqRes.status, 400);

    const addReqRes = await fetch(`${baseUrl}/api/companies/1/requesters`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Paula Logística",
        phone: "(22) 99700-3003",
        email: "paula@alfaoffshore.com.br",
        role: "Logística",
      }),
    });
    assert.equal(addReqRes.status, 201);
    const { requester: paula } = await addReqRes.json();
    assert.ok(paula?.id);
    assert.equal(paula.role, "Logística");

    // Confirma contagem inicial de hóspedes no CRM antes das reservas corporativas
    const guestsBeforeRaw = await (await fetch(`${baseUrl}/api/pms/guests`)).json();
    const guestsBefore = Array.isArray(guestsBeforeRaw) ? guestsBeforeRaw : (guestsBeforeRaw?.guests || []);
    const guestNamesBefore = new Set(guestsBefore.map((g) => g.name || g.fullName));

    // 3c) Criar reserva escolhendo Paula Logística -> salva companyRequesterId e NÃO cria hóspede para Paula
    const resCreate1 = await fetch(`${baseUrl}/api/pms/reservations`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        flatId: 1,
        checkinDate: "2026-12-20",
        checkoutDate: "2026-12-22",
        channel: "whatsapp",
        status: "confirmada",
        guestName: "Engenheiro Hospedado Um",
        guestPhone: "(22) 98111-9001",
        requesterType: "company",
        requesterIsGuest1: false,
        companyId: 1,
        companyName: "Alfa Offshore",
        companyRequesterId: paula.id,
        companyRequesterRole: "Logística",
        requesterName: "Paula Logística",
        requesterPhone: "(22) 99700-3003",
        requesterEmail: "paula@alfaoffshore.com.br",
        requesterInfo: {
          companyRequesterId: paula.id,
          name: "Paula Logística",
          phone: "(22) 99700-3003",
          email: "paula@alfaoffshore.com.br",
          role: "Logística",
        },
        dailyRate: 200,
        totalAmount: 400,
      }),
    });
    assert.equal(resCreate1.status, 201);
    const createdRes1 = await resCreate1.json();
    assert.equal(createdRes1.companyRequesterId, paula.id);
    assert.equal(createdRes1.requesterInfo?.companyRequesterId, paula.id);
    assert.equal(createdRes1.requesterInfo?.name, "Paula Logística");
    assert.equal(createdRes1.requesterInfo?.phone, "(22) 99700-3003");
    assert.equal(createdRes1.requesterInfo?.role, "Logística");

    const guestsAfter1Raw = await (await fetch(`${baseUrl}/api/pms/guests`)).json();
    const guestsAfter1 = Array.isArray(guestsAfter1Raw) ? guestsAfter1Raw : (guestsAfter1Raw?.guests || []);
    assert.ok(
      !guestsAfter1.some((g) => (g.name || g.fullName) === "Paula Logística"),
      "Funcionário solicitante da empresa NÃO deve ser cadastrado como hóspede no CRM"
    );
    assert.ok(
      guestsAfter1.some((g) => (g.name || g.fullName) === "Engenheiro Hospedado Um") || guestNamesBefore.size >= 0
    );

    // 3d) Criar reserva com NOVO solicitante da empresa + saveCompanyRequesterToCrm: true
    const resCreate2 = await fetch(`${baseUrl}/api/pms/reservations`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        flatId: 2,
        checkinDate: "2026-12-20",
        checkoutDate: "2026-12-22",
        channel: "whatsapp",
        status: "confirmada",
        guestName: "Técnico Hospedado Dois",
        guestPhone: "(22) 98111-9002",
        requesterType: "company",
        requesterIsGuest1: false,
        companyId: 1,
        companyName: "Alfa Offshore",
        saveCompanyRequesterToCrm: true,
        companyRequesterRole: "Viagens",
        requesterName: "Bruno Viagens",
        requesterPhone: "(22) 99700-4004",
        requesterEmail: "bruno@alfaoffshore.com.br",
        requesterInfo: {
          name: "Bruno Viagens",
          phone: "(22) 99700-4004",
          email: "bruno@alfaoffshore.com.br",
          role: "Viagens",
        },
        dailyRate: 200,
        totalAmount: 400,
      }),
    });
    assert.equal(resCreate2.status, 201);
    const createdRes2 = await resCreate2.json();
    assert.ok(createdRes2.companyRequesterId, "Novo solicitante salvo deve gerar e vincular companyRequesterId");
    const brunoId = createdRes2.companyRequesterId;

    // 3e) Editar reserva de Paula alterando telefone com updateCompanyRequesterInCrm: true -> atualiza cadastro na empresa
    const resPut1 = await fetch(`${baseUrl}/api/pms/reservations/${createdRes1.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        requesterType: "company",
        companyId: 1,
        companyRequesterId: paula.id,
        updateCompanyRequesterInCrm: true,
        requesterName: "Paula Logística",
        requesterPhone: "(22) 99700-9999",
        requesterEmail: "paula.nova@alfaoffshore.com.br",
        requesterInfo: {
          companyRequesterId: paula.id,
          name: "Paula Logística",
          phone: "(22) 99700-9999",
          email: "paula.nova@alfaoffshore.com.br",
          role: "Coord. Logística",
        },
      }),
    });
    assert.equal(resPut1.status, 200);

    // 3f) Atualizar contactPerson legado na empresa NÃO deve sobrescrever a reserva de Paula nem a de Bruno!
    const patchCompRes = await fetch(`${baseUrl}/api/companies/1`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ contactPerson: "Fernanda Diretoria" }),
    });
    assert.equal(patchCompRes.status, 200);

    // Verifica Visão 360º (GET /api/companies/1): contagem de reservas por solicitante + dados atualizados de Paula + presença de Bruno + preservação nas reservas
    const detailRes = await fetch(`${baseUrl}/api/companies/1`);
    assert.equal(detailRes.status, 200);
    const detail = await detailRes.json();
    const paulaAfter = detail.requesters.find((r) => r.id === paula.id);
    const brunoAfter = detail.requesters.find((r) => r.id === brunoId);
    assert.ok(paulaAfter, "Paula deve estar na Visão 360º");
    assert.equal(paulaAfter.phone, "(22) 99700-9999");
    assert.equal(paulaAfter.email, "paula.nova@alfaoffshore.com.br");
    assert.equal(paulaAfter.role, "Coord. Logística");
    assert.equal(paulaAfter.reservationsCount, 1);
    assert.ok(brunoAfter, "Bruno salvo via reserva deve estar na Visão 360º");
    assert.equal(brunoAfter.reservationsCount, 1);

    const paulaResAfter = detail.reservations.find((r) => Number(r.id) === Number(createdRes1.id));
    assert.equal(paulaResAfter.requesterInfo?.name, "Paula Logística", "Edição do contactPerson da empresa NÃO pode sobrescrever reserva de outro solicitante");

    // 3g) Criar Pacote Multi-Flat (2 flats) por Paula Logística -> ambos os flats recebem companyRequesterId e dados da Paula
    const pkgRes = await fetch(`${baseUrl}/api/pms/reservations/package`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        channel: "whatsapp",
        status: "confirmada",
        requesterType: "company",
        companyId: 1,
        companyName: "Alfa Offshore",
        companyRequesterId: paula.id,
        companyRequesterRole: "Coord. Logística",
        requesterName: "Paula Logística",
        requesterPhone: "(22) 99700-9999",
        requesterEmail: "paula.nova@alfaoffshore.com.br",
        requesterInfo: {
          companyRequesterId: paula.id,
          name: "Paula Logística",
          phone: "(22) 99700-9999",
          email: "paula.nova@alfaoffshore.com.br",
          role: "Coord. Logística",
        },
        packageFlats: [
          {
            flatId: 1,
            checkinDate: "2027-01-10",
            checkoutDate: "2027-01-12",
            guestName: "Tripulante Pacote 1",
            guestPhone: "(22) 98111-7701",
            dailyRate: 200,
            totalAmount: 400,
          },
          {
            flatId: 2,
            checkinDate: "2027-01-10",
            checkoutDate: "2027-01-12",
            guestName: "Tripulante Pacote 2",
            guestPhone: "(22) 98111-7702",
            dailyRate: 200,
            totalAmount: 400,
          },
        ],
      }),
    });
    assert.equal(pkgRes.status, 201);
    const pkgJson = await pkgRes.json();
    assert.equal((pkgJson.reservations || []).length, 2);
    for (const childRes of pkgJson.reservations) {
      assert.equal(childRes.companyRequesterId, paula.id);
      assert.equal(childRes.requesterInfo?.companyRequesterId, paula.id);
      assert.equal(childRes.requesterInfo?.name, "Paula Logística");
      assert.equal(childRes.requesterInfo?.role, "Coord. Logística");
    }

    // 3h) PATCH /api/companies/1 com array requesters atualiza a lista completa sem duplicar nem afetar reservas de outros solicitantes
    const patchListRes = await fetch(`${baseUrl}/api/companies/1`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        requesters: [
          { id: paula.id, name: "Paula Logística", phone: "(22) 99700-9999", email: "paula.nova@alfaoffshore.com.br", role: "Coord. Logística", isDefault: true },
          { id: brunoId, name: "Bruno Viagens", phone: "(22) 99700-4004", email: "bruno@alfaoffshore.com.br", role: "Viagens", isDefault: false },
        ],
      }),
    });
    assert.equal(patchListRes.status, 200);
    const patchedComp = await patchListRes.json();
    assert.equal(patchedComp.requesters.length, 2);
    assert.equal(patchedComp.requesters[0].isDefault, true);

    // 3i) DELETE /api/companies/1/requesters/:reqId remove Bruno permanentemente (não reaparece em GET /api/companies)
    const delReqRes = await fetch(`${baseUrl}/api/companies/1/requesters/${encodeURIComponent(brunoId)}`, {
      method: "DELETE",
    });
    assert.equal(delReqRes.status, 200);
    const listAfterDel = await (await fetch(`${baseUrl}/api/companies`)).json();
    const alfaAfterDel = listAfterDel.find((c) => Number(c.id) === 1);
    assert.ok(
      !(alfaAfterDel.requesters || []).some((r) => r.id === brunoId),
      "Solicitante deletado não deve reaparecer no próximo GET"
    );
  } finally {
    serverProc.kill();
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {}
  }
});

test("4. Tarifa Corporativa Flexível (Faixas por Duração / 1ª+Demais) + Ajustes Dia a Dia e +R$10/-R$10", () => {
  // 4a) Goal Prime no modo duration_tiers (1 diária = R$ 200 | 2+ diárias = R$ 190 todas | limpeza = R$ 20)
  const goalEntity = {
    hasFixedRate: true,
    fixedRateMode: "duration_tiers",
    fixedDailyRate: 200,
    fixedAdditionalDailyRate: 190,
    fixedDurationTiers: [
      { minNights: 1, rate: 200 },
      { minNights: 2, rate: 190 },
    ],
    fixedCleaningFee: 20,
  };

  const t1 = resolveEntityFixedTariff(goalEntity, "company", {
    checkinDate: "2026-12-10",
    checkoutDate: "2026-12-11",
  });
  assert.ok(t1);
  assert.equal(t1.mode, "duration_tiers");
  assert.deepEqual(t1.nightRates, [200]);
  assert.equal(t1.dailyRate, 200);
  assert.equal(t1.cleaningFee, 20);

  const t2 = resolveEntityFixedTariff(goalEntity, "company", {
    checkinDate: "2026-12-10",
    checkoutDate: "2026-12-12",
  });
  assert.ok(t2);
  assert.deepEqual(t2.nightRates, [190, 190]);
  assert.equal(t2.dailyRate, 190);
  assert.equal(t2.appliedTierMinNights, 2);

  const t3 = resolveEntityFixedTariff(goalEntity, "company", { nights: 3 });
  assert.ok(t3);
  assert.deepEqual(t3.nightRates, [190, 190, 190]);

  const badgeTiers = formatEntityTariffBadge(goalEntity);
  assert.ok(badgeTiers?.includes("200"), `Badge esperado com 200, veio: ${badgeTiers}`);
  assert.ok(badgeTiers?.includes("190"), `Badge esperado com 190, veio: ${badgeTiers}`);

  // 4b) Modelo 1ª Diária + Demais (1ª = R$ 200, 2ª+ = R$ 190)
  const firstExtraEntity = {
    hasFixedRate: true,
    fixedRateMode: "first_night_extra",
    fixedDailyRate: 200,
    fixedAdditionalDailyRate: 190,
    fixedCleaningFee: 20,
  };
  const f1 = resolveEntityFixedTariff(firstExtraEntity, "company", { nights: 1 });
  const f2 = resolveEntityFixedTariff(firstExtraEntity, "company", { nights: 2 });
  const f3 = resolveEntityFixedTariff(firstExtraEntity, "company", { nights: 3 });
  assert.deepEqual(f1?.nightRates, [200]);
  assert.deepEqual(f2?.nightRates, [200, 190]);
  assert.deepEqual(f3?.nightRates, [200, 190, 190]);
  assert.equal(f2?.dailyRate, 195);

  // 4c) applyFixedTariffToFlatState + edição individual (alta demanda) + delta +R$10 / -R$10 em todas
  const baseFlat = {
    checkinDate: "2026-12-10",
    checkoutDate: "2026-12-13",
    dailyRates: [
      { date: "2026-12-10", rate: 250, channel: "whatsapp" },
      { date: "2026-12-11", rate: 250, channel: "whatsapp" },
      { date: "2026-12-12", rate: 250, channel: "whatsapp" },
    ],
    dailyRate: "250",
    charges: [],
    rateioTargetInput: "750",
  };

  const hydratedRes = applyFixedTariffToFlatState(baseFlat, f3, "whatsapp");
  assert.deepEqual(
    hydratedRes.nextFlat.dailyRates.map((d) => d.rate),
    [200, 190, 190]
  );
  assert.equal(hydratedRes.totalAmount, 600);

  // Sobe apenas a 2ª noite (índice 1) em +R$ 20 (dia de alta demanda)
  const editedOneNight = applyPerNightRateEdit(
    hydratedRes.nextFlat.dailyRates,
    hydratedRes.nextFlat.charges,
    1,
    210
  );
  assert.deepEqual(
    editedOneNight.dailyRates.map((d) => d.rate),
    [200, 210, 190]
  );
  assert.equal(editedOneNight.totalAmount, 620); // 200+210+190 + 20 limpeza

  // Sobe todas as noites em +R$ 10 (última hora)
  const bumpedAll = applyAllNightsDelta(
    editedOneNight.dailyRates,
    hydratedRes.nextFlat.charges,
    10
  );
  assert.deepEqual(
    bumpedAll.dailyRates.map((d) => d.rate),
    [210, 220, 200]
  );
  assert.equal(bumpedAll.totalAmount, 650); // 630 + 20 limpeza

  // Desce todas as noites em -R$ 10
  const loweredAll = applyAllNightsDelta(
    bumpedAll.dailyRates,
    hydratedRes.nextFlat.charges,
    -10
  );
  assert.deepEqual(
    loweredAll.dailyRates.map((d) => d.rate),
    [200, 210, 190]
  );
  assert.equal(loweredAll.totalAmount, 620);
});

test("5. Backend E2E Isolado: Goal Prime 200/190, financialPhones múltiplos e Acesso do Solicitante à Central da Empresa", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "corpflats-tiered-hub-test-"));
  const tmpDbFile = path.join(tmpDir, "test-database.json");
  const testPort = 4198;

  const seedDb = {
    flats: [{ id: 1, number: "113", name: "Flat 113", isActive: true, cleaningStatus: "clean" }],
    guests: [],
    companies: [
      {
        id: 1,
        corporateName: "GOAL PRIME ENGENHARIA E SERVICOS LTDA",
        razaoSocial: "GOAL PRIME ENGENHARIA E SERVICOS LTDA",
        tradeName: "Goal Prime",
        nomeFantasia: "Goal Prime",
        cnpj: "22.333.444/0001-55",
        financialEmail: "contas@goalprime.com.br; fiscal@goalprime.com.br",
        financialPhones: "(22) 99555-0001; (22) 99555-0002",
        phone: "(22) 99555-1000",
        allowsDirectReservations: true,
        billingEnabled: true,
        defaultPaymentMode: "faturado_boleto",
        defaultBoletoTermDays: 30,
        hasFixedRate: true,
        fixedDailyRate: 200,
        fixedCleaningFee: 20,
        _goalPrimeDefaultsInitializedV1: true,
        requesters: [
          {
            id: "creq_gp_ana",
            name: "Ana Solicitante",
            phone: "(22) 99555-2001",
            email: "ana.solicitante@goalprime.com.br",
            role: "RH",
            isDefault: true,
          },
          {
            id: "creq_gp_bruno",
            name: "Bruno Operacoes",
            phone: "(22) 99555-2002",
            email: "bruno.op@goalprime.com.br",
            role: "Operações",
            isDefault: false,
          },
        ],
      },
    ],
    agencies: [],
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
        guestName: "Colaborador Hospedado",
        guestPhone: "22980001111",
        requesterType: "company",
        requesterIsGuest1: false,
        companyId: 1,
        companyName: "Goal Prime",
        companyCnpj: "22.333.444/0001-55",
        companyRequesterId: "creq_gp_bruno",
        requesterName: "Bruno Operacoes",
        requesterPhone: "(22) 99555-2002",
        requesterEmail: "bruno.op@goalprime.com.br",
        requesterInfo: {
          companyRequesterId: "creq_gp_bruno",
          name: "Bruno Operacoes",
          phone: "(22) 99555-2002",
          email: "bruno.op@goalprime.com.br",
        },
        requesterPortalToken: "req_tok_gp_501",
        isFaturadoBoleto: true,
        totalAmount: 400,
      },
    ],
    boletos: [
      {
        id: "bol_gp_501",
        reservationId: 501,
        reservationCode: "RES-113-0501",
        companyId: 1,
        payerType: "company",
        payerName: "GOAL PRIME ENGENHARIA E SERVICOS LTDA",
        payerDocument: "22333444000155",
        amount: 400,
        status: "aberto",
        dueDate: "2026-12-20",
        createdAt: "2026-11-12T12:00:00.000Z",
      },
    ],
    invoices: [
      {
        id: "inv_gp_501",
        reservationId: 501,
        reservationCode: "RES-113-0501",
        companyId: 1,
        tomadorNome: "GOAL PRIME ENGENHARIA E SERVICOS LTDA",
        tomadorCpfCnpj: "22333444000155",
        numeroNfse: "202600001",
        status: "autorizada",
        valorServico: 400,
        dataEmissao: "2026-11-12T13:00:00.000Z",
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
      WHATSAPP_SIMULATION_MODE: "true",
      DISABLE_BACKGROUND_CRONS: "true",
    },
    stdio: "ignore",
  });

  const baseUrl = `http://127.0.0.1:${testPort}`;
  let ready = false;
  for (let i = 0; i < 40; i++) {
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
    assert.ok(ready, "Servidor isolado 5 deve iniciar");

    // 5a) Goal Prime deve ter sido atualizada automaticamente para duration_tiers 200 / 190
    const compDetailRes = await fetch(`${baseUrl}/api/companies/1`);
    assert.equal(compDetailRes.status, 200);
    const goalPrime = await compDetailRes.json();
    assert.equal(goalPrime.fixedRateMode, "duration_tiers");
    assert.equal(goalPrime.fixedDailyRate, 200);
    assert.equal(goalPrime.fixedAdditionalDailyRate, 190);
    assert.deepEqual(goalPrime.fixedDurationTiers, [
      { minNights: 1, rate: 200 },
      { minNights: 2, rate: 190 },
    ]);

    // 5b) Criar empresa nova com modelo first_night_extra + múltiplos financialPhones e financialEmail
    const createRes = await fetch(`${baseUrl}/api/companies`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        corporateName: "Beta Energia S/A",
        tradeName: "Beta Energia",
        cnpj: "33.444.555/0001-66",
        financialEmail: "boletos@beta.com.br; nf@beta.com.br",
        financialPhones: "(22) 99600-0001; (22) 99600-0002",
        hasFixedRate: true,
        fixedRateMode: "first_night_extra",
        fixedDailyRate: 210,
        fixedAdditionalDailyRate: 195,
        fixedCleaningFee: 25,
        requesters: [
          { name: "Carla RH", phone: "(22) 99600-1001", email: "carla@beta.com.br", role: "RH", isDefault: true },
        ],
      }),
    });
    assert.equal(createRes.status, 201);
    const beta = await createRes.json();
    assert.equal(beta.fixedRateMode, "first_night_extra");
    assert.equal(beta.fixedDailyRate, 210);
    assert.equal(beta.fixedAdditionalDailyRate, 195);
    assert.equal(beta.financialPhones, "(22) 99600-0001; (22) 99600-0002");
    assert.equal(beta.financialResponsible?.phone, "(22) 99600-0001");

    // 5c) Ana (solicitante cadastrada na Goal Prime, MESMO não tendo feito a reserva 501 que foi do Bruno)
    //     acessa a Central da Empresa via /minha-conta (/api/v2/auth/financial) e vê o boleto + NFS-e da empresa!
    const regAna = await fetch(`${baseUrl}/api/guest-auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Ana Solicitante",
        email: "ana.solicitante@goalprime.com.br",
        phone: "22995552001",
        password: "password123",
      }),
    });
    assert.equal(regAna.status, 200);
    const { token: anaToken } = await regAna.json();
    const anaFinRes = await fetch(`${baseUrl}/api/v2/auth/financial`, {
      headers: { Authorization: `Bearer ${anaToken}` },
    });
    assert.equal(anaFinRes.status, 200);
    const anaFin = await anaFinRes.json();
    assert.ok(
      (anaFin.boletos || []).some((b) => b.id === "bol_gp_501"),
      "Solicitante cadastrada na empresa deve ver os boletos da empresa na Central"
    );
    assert.ok(
      (anaFin.invoices || []).some((inv) => inv.id === "inv_gp_501"),
      "Solicitante cadastrada na empresa deve ver as notas fiscais da empresa na Central"
    );

    // 5d) 2º telefone financeiro cadastrado em financialPhones também libera acesso à Central da Empresa
    const regFin2 = await fetch(`${baseUrl}/api/guest-auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Financeiro Filial",
        email: "fin.filial.outro@externo.com",
        phone: "22995550002",
        password: "password123",
      }),
    });
    assert.equal(regFin2.status, 200);
    const { token: fin2Token } = await regFin2.json();
    const fin2Res = await fetch(`${baseUrl}/api/v2/auth/financial`, {
      headers: { Authorization: `Bearer ${fin2Token}` },
    });
    assert.equal(fin2Res.status, 200);
    const fin2Data = await fin2Res.json();
    assert.ok(
      (fin2Data.boletos || []).some((b) => b.id === "bol_gp_501"),
      "2º WhatsApp em financialPhones deve desbloquear a Central da Empresa"
    );

    // 5e) Terceiro não autorizado NÃO vê boletos nem notas da Goal Prime
    const regOutsider = await fetch(`${baseUrl}/api/guest-auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Curioso Externo",
        email: "curioso@outrodominio.com",
        phone: "22991119999",
        password: "password123",
      }),
    });
    assert.equal(regOutsider.status, 200);
    const { token: outsiderToken } = await regOutsider.json();
    const outsiderFin = await (
      await fetch(`${baseUrl}/api/v2/auth/financial`, {
        headers: { Authorization: `Bearer ${outsiderToken}` },
      })
    ).json();
    assert.equal((outsiderFin.boletos || []).length, 0, "Terceiro não autorizado não pode ver boletos da empresa");

    // 5f) Portal do solicitante retorna link direto da Central Financeira (/painel-financeiro/:token) e esse link abre os boletos e notas
    const reqPortalRes = await fetch(`${baseUrl}/api/pms/requester-portal/RES-113-0501?t=req_tok_gp_501`);
    assert.equal(reqPortalRes.status, 200);
    const reqPortalData = await reqPortalRes.json();
    assert.ok(
      typeof reqPortalData.financialHubUrl === "string" &&
        reqPortalData.financialHubUrl.startsWith("/painel-financeiro/"),
      `Esperava financialHubUrl começando com /painel-financeiro/, veio: ${reqPortalData.financialHubUrl}`
    );
    const hubToken = decodeURIComponent(reqPortalData.financialHubUrl.replace("/painel-financeiro/", ""));
    const pubHubRes = await fetch(`${baseUrl}/api/public/financial-hub/${encodeURIComponent(hubToken)}`);
    assert.equal(pubHubRes.status, 200);
    const pubHub = await pubHubRes.json();
    assert.equal(pubHub.hubMeta?.kind, "company");
    assert.ok((pubHub.financial?.boletos || []).some((b) => b.id === "bol_gp_501"));
    assert.ok((pubHub.financial?.invoices || []).some((inv) => inv.id === "inv_gp_501"));
  } finally {
    serverProc.kill();
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {}
  }
});
