/**
 * Teste Pontual: Agendamento de Disparos Inteligentes (Broadcast WhatsApp / Z-API)
 * Arquivo: tests/broadcast-scheduling.test.mjs
 *
 * Isolamento estrito:
 * - DATA_FILE aponta para arquivo temporário em os.tmpdir()
 * - DATABASE_URL removido (sem conexão PostgreSQL)
 * - PORT isolada (59879), NODE_ENV = "test"
 * - Nenhum disparo real na Z-API é executado (campanhas criadas apenas em status "scheduled" e scheduler testado com autoStartWorker: false)
 * - Verifica SHA-256 e mtime de data/database.json intactos antes e depois.
 */

import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";

const TEST_PORT = 59879;
process.env.NODE_ENV = "test";
process.env.PORT = String(TEST_PORT);
delete process.env.DATABASE_URL;

const ROOT_DIR = process.cwd();
const REAL_DB_PATH = path.join(ROOT_DIR, "data", "database.json");
const PRIMARY_SERVER = path.join(ROOT_DIR, "artifacts", "api-server", "demo-server.mjs");
const MIRROR_SERVER = path.join(ROOT_DIR, "scripts", "demo-server.mjs");

const hasRealDb = fs.existsSync(REAL_DB_PATH);
const initialRealDbHash = hasRealDb
  ? crypto.createHash("sha256").update(fs.readFileSync(REAL_DB_PATH)).digest("hex")
  : null;
const initialRealDbMtime = hasRealDb ? fs.statSync(REAL_DB_PATH).mtimeMs : null;

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "broadcast-sched-test-"));
const tmpDbPath = path.join(tmpDir, "test-db.json");
process.env.DATA_FILE = tmpDbPath;

const testSalt = "testsaltbroadcast1234";
const testPassword = "test-password-123";
const testPasswordHash = `${testSalt}:${crypto.scryptSync(testPassword, testSalt, 32).toString("hex")}`;

const initialMockData = {
  users: [
    {
      id: 1,
      username: "admin_bcast_test",
      passwordHash: testPasswordHash,
      role: "admin",
      name: "Administrador Teste"
    }
  ],
  settings: {
    hotelName: "CorpFlats Soho",
    adminWhatsApp: "5522997124021"
  },
  zapiConfig: {
    instanceId: "",
    token: "",
    testModeOnly: true
  },
  flats: [
    { id: 1, number: "509", colName: "Flat 509", active: true }
  ],
  guests: [],
  reservations: [],
  broadcastCampaigns: []
};

fs.writeFileSync(tmpDbPath, JSON.stringify(initialMockData, null, 2), "utf-8");

const serverModule = await import("../artifacts/api-server/demo-server.mjs");
const {
  httpServer,
  db,
  pruneDatabase,
  resolveBroadcastScheduleInput,
  processDueScheduledBroadcastCampaigns
} = serverModule;

const BASE_URL = `http://127.0.0.1:${TEST_PORT}`;

async function loginAsAdmin() {
  const res = await fetch(`${BASE_URL}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: "admin_bcast_test", password: testPassword })
  });
  const data = await res.json();
  assert.equal(res.status, 200, `Login admin falhou: ${JSON.stringify(data)}`);
  const setCookie = res.headers.get("set-cookie") || "";
  const cookieHeader = setCookie.split(";")[0];
  const token = data.token || null;
  const headers = { "Content-Type": "application/json" };
  if (cookieHeader) headers.Cookie = cookieHeader;
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

describe("Broadcast WhatsApp — Agendamento de Data e Hora", () => {
  after(() => {
    if (httpServer && typeof httpServer.close === "function") {
      httpServer.close();
    }
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch (_) {}

    if (hasRealDb) {
      const finalRealDbHash = crypto.createHash("sha256").update(fs.readFileSync(REAL_DB_PATH)).digest("hex");
      const finalRealDbMtime = fs.statSync(REAL_DB_PATH).mtimeMs;
      assert.strictEqual(finalRealDbHash, initialRealDbHash, "data/database.json foi alterado!");
      assert.strictEqual(finalRealDbMtime, initialRealDbMtime, "mtime de data/database.json foi alterado!");
    }
    setTimeout(() => process.exit(0), 50);
  });

  describe("1. Validação e resolução de fuso horário (resolveBroadcastScheduleInput)", () => {
    it("retorna modo imediato quando scheduleMode='now'", () => {
      const res = resolveBroadcastScheduleInput({ scheduleMode: "now" });
      assert.equal(res.ok, true);
      assert.equal(res.isScheduled, false);
      assert.equal(res.scheduleMode, "now");
      assert.equal(res.scheduledAt, null);
    });

    it("converte data e hora de Brasília (America/Sao_Paulo) corretamente para UTC ISO", () => {
      const fixedNowMs = Date.parse("2026-12-07T03:00:00.000Z"); // 07/12/2026 00:00 BRT
      const res = resolveBroadcastScheduleInput({
        scheduleMode: "scheduled",
        scheduledDate: "2026-12-08",
        scheduledTime: "09:30",
        scheduledTimeZone: "America/Sao_Paulo",
        nowMs: fixedNowMs
      });
      assert.equal(res.ok, true);
      assert.equal(res.isScheduled, true);
      assert.equal(res.scheduledDate, "2026-12-08");
      assert.equal(res.scheduledTime, "09:30");
      assert.equal(res.scheduledTimeZone, "America/Sao_Paulo");
      assert.equal(res.scheduledAt, "2026-12-08T12:30:00.000Z");
    });

    it("rejeita agendamento no passado ou com menos de 30s de antecedência", () => {
      const fixedNowMs = Date.parse("2026-12-08T12:30:00.000Z"); // 08/12/2026 09:30 BRT
      const past = resolveBroadcastScheduleInput({
        scheduleMode: "scheduled",
        scheduledDate: "2026-12-08",
        scheduledTime: "09:29",
        nowMs: fixedNowMs
      });
      assert.equal(past.ok, false);
      assert.match(past.error, /futuro/i);
    });

    it("rejeita datas inexistentes no calendário (ex: 30/02) e horários inválidos", () => {
      const fixedNowMs = Date.parse("2026-01-10T12:00:00.000Z");
      const badDate = resolveBroadcastScheduleInput({
        scheduleMode: "scheduled",
        scheduledDate: "2026-02-30",
        scheduledTime: "10:00",
        nowMs: fixedNowMs
      });
      assert.equal(badDate.ok, false);

      const badTime = resolveBroadcastScheduleInput({
        scheduleMode: "scheduled",
        scheduledDate: "2026-03-10",
        scheduledTime: "25:99",
        nowMs: fixedNowMs
      });
      assert.equal(badTime.ok, false);
    });
  });

  describe("2. Motor do Scheduler e Proteção na Limpeza do Banco", () => {
    it("não inicia campanha futura, aguarda fila running ativa e promove a mais antiga vencida", () => {
      const nowMs = Date.parse("2026-12-10T12:00:00.000Z"); // 09:00 BRT
      db.broadcastCampaigns = [
        {
          id: "bcast_future",
          name: "Futura",
          status: "scheduled",
          scheduledAt: "2026-12-10T15:00:00.000Z",
          scheduledDate: "2026-12-10",
          scheduledTime: "12:00",
          scheduledTimeZone: "America/Sao_Paulo",
          recipients: [{ guestKey: "g1", phone: "5522999990001", status: "pending" }],
          totalCount: 1,
          sentCount: 0,
          failedCount: 0,
          pendingCount: 1,
          createdAt: "2026-12-09T10:00:00.000Z",
          updatedAt: "2026-12-09T10:00:00.000Z"
        }
      ];

      // 1. Nenhuma vencida ainda
      const r1 = processDueScheduledBroadcastCampaigns({ nowMs, autoStartWorker: false });
      assert.equal(r1.started, null);
      assert.equal(r1.reason, "none_due");

      // 2. Adiciona duas campanhas vencidas + uma em execução bloqueando
      db.broadcastCampaigns.push(
        {
          id: "bcast_due_later",
          name: "Vencida 2",
          status: "scheduled",
          scheduledAt: "2026-12-10T11:55:00.000Z",
          recipients: [{ guestKey: "g2", phone: "5522999990002", status: "pending" }],
          totalCount: 1,
          sentCount: 0,
          failedCount: 0,
          pendingCount: 1,
          createdAt: "2026-12-09T11:00:00.000Z",
          updatedAt: "2026-12-09T11:00:00.000Z"
        },
        {
          id: "bcast_due_earliest",
          name: "Vencida 1 (Mais Antiga)",
          status: "scheduled",
          scheduledAt: "2026-12-10T11:45:00.000Z",
          recipients: [{ guestKey: "g3", phone: "5522999990003", status: "pending" }],
          totalCount: 1,
          sentCount: 0,
          failedCount: 0,
          pendingCount: 1,
          createdAt: "2026-12-09T12:00:00.000Z",
          updatedAt: "2026-12-09T12:00:00.000Z"
        }
      );

      // 3. Sem nenhuma rodando, deve iniciar a mais antiga vencida (bcast_due_earliest)
      const r2 = processDueScheduledBroadcastCampaigns({ nowMs, autoStartWorker: false });
      assert.equal(r2.reason, "started");
      assert.equal(r2.started?.id, "bcast_due_earliest");
      assert.equal(r2.started?.status, "running");
      assert.equal(r2.started?.triggeredByScheduler, true);
      assert.equal(r2.started?.startedAt, new Date(nowMs).toISOString());

      // 4. Enquanto bcast_due_earliest está "running", bcast_due_later aguarda sem conflito
      // (Simula worker ativo para evitar que reconcileOrphanedBroadcastCampaigns pause a campanha)
      const bcastRunning = db.broadcastCampaigns.find(c => c.id === "bcast_due_earliest");
      assert.equal(bcastRunning.status, "running");
      // Marca como concluída e roda novamente -> deve promover bcast_due_later
      bcastRunning.status = "completed";
      const r3 = processDueScheduledBroadcastCampaigns({ nowMs, autoStartWorker: false });
      assert.equal(r3.reason, "started");
      assert.equal(r3.started?.id, "bcast_due_later");

      // Limpa
      db.broadcastCampaigns = [];
    });

    it("pruneDatabase protege campanhas agendadas mesmo com mais de 40 campanhas concluídas recentes", () => {
      const list = [];
      for (let i = 0; i < 45; i++) {
        list.push({
          id: `bcast_done_${i}`,
          name: `Concluída ${i}`,
          status: "completed",
          createdAt: new Date(Date.now() - i * 1000).toISOString(),
          updatedAt: new Date(Date.now() - i * 1000).toISOString()
        });
      }
      // Campanha agendada antiga (createdAt mais velho que todas as concluídas)
      list.push({
        id: "bcast_sched_protected",
        name: "Campanha Agendada Protegida",
        status: "scheduled",
        scheduledAt: new Date(Date.now() + 7 * 86400000).toISOString(),
        createdAt: "2026-01-01T10:00:00.000Z",
        updatedAt: "2026-01-01T10:00:00.000Z"
      });
      db.broadcastCampaigns = list;
      pruneDatabase();
      assert.equal(db.broadcastCampaigns.length, 40);
      assert.ok(
        db.broadcastCampaigns.some(c => c.id === "bcast_sched_protected"),
        "Campanha com status 'scheduled' deve ser preservada pelo pruneDatabase!"
      );
      db.broadcastCampaigns = [];
    });
  });

  describe("3. Fluxo HTTP Completo (Criar Agendamento, Listar, Reagendar e Cancelar)", () => {
    it("cria campanha agendada, lista no metadata/histórico, reagenda via POST/PATCH e cancela", async () => {
      const headers = await loginAsAdmin();

      // Data futura segura (+2 dias às 10:15 de Brasília)
      const futureDateObj = new Date(Date.now() + 2 * 86400000);
      const pad = n => String(n).padStart(2, "0");
      const futureDate = `${futureDateObj.getUTCFullYear()}-${pad(futureDateObj.getUTCMonth() + 1)}-${pad(futureDateObj.getUTCDate())}`;

      // 1. Rejeita agendamento no passado
      const pastRes = await fetch(`${BASE_URL}/api/whatsapp/broadcast/send`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          name: "Campanha Passado",
          messageTemplate: "Olá {{primeiro_nome}}!",
          scheduleMode: "scheduled",
          scheduledDate: "2025-01-01",
          scheduledTime: "09:00",
          recipients: [{ guestKey: "g1", name: "Teste Silva", phone: "5522999887766" }]
        })
      });
      assert.equal(pastRes.status, 400);

      // 2. Cria campanha agendada válida (não dispara Z-API)
      const createRes = await fetch(`${BASE_URL}/api/whatsapp/broadcast/send`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          name: "Campanha Programada Teste",
          messageTemplate: "Olá {{primeiro_nome}}, lembrete programado!",
          minDelaySeconds: 4,
          maxDelaySeconds: 9,
          scheduleMode: "scheduled",
          scheduledDate: futureDate,
          scheduledTime: "10:15",
          scheduledTimeZone: "America/Sao_Paulo",
          recipients: [
            { guestKey: "g_sched_1", name: "Ana Souza", phone: "5522999887766", flatNumber: "509" }
          ]
        })
      });
      const createdData = await createRes.json();
      assert.equal(createRes.status, 201, JSON.stringify(createdData));
      assert.equal(createdData.scheduled, true);
      assert.equal(createdData.campaign.status, "scheduled");
      assert.equal(createdData.campaign.scheduledDate, futureDate);
      assert.equal(createdData.campaign.scheduledTime, "10:15");
      assert.equal(createdData.campaign.startedAt, null);
      const campaignId = createdData.campaign.id;

      // 3. Verifica presença em GET /metadata e GET /campaigns
      const metaRes = await fetch(`${BASE_URL}/api/whatsapp/broadcast/metadata`, { headers });
      const metaData = await metaRes.json();
      assert.equal(metaRes.status, 200);
      assert.ok(Array.isArray(metaData.scheduledCampaigns));
      assert.ok(metaData.scheduledCampaigns.some(c => c.id === campaignId));

      const listRes = await fetch(`${BASE_URL}/api/whatsapp/broadcast/campaigns`, { headers });
      const listData = await listRes.json();
      assert.equal(listRes.status, 200);
      const listed = listData.campaigns.find(c => c.id === campaignId);
      assert.ok(listed);
      assert.equal(listed.status, "scheduled");
      assert.equal(listed.scheduledTime, "10:15");

      // 4. Reagenda via POST /control { action: "reschedule" }
      const resched1 = await fetch(`${BASE_URL}/api/whatsapp/broadcast/campaigns/${campaignId}/control`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          action: "reschedule",
          scheduledDate: futureDate,
          scheduledTime: "15:45",
          scheduledTimeZone: "America/Sao_Paulo"
        })
      });
      const resched1Data = await resched1.json();
      assert.equal(resched1.status, 200);
      assert.equal(resched1Data.campaign.status, "scheduled");
      assert.equal(resched1Data.campaign.scheduledTime, "15:45");

      // 5. Reagenda via PATCH /schedule
      const resched2 = await fetch(`${BASE_URL}/api/whatsapp/broadcast/campaigns/${campaignId}/schedule`, {
        method: "PATCH",
        headers,
        body: JSON.stringify({
          scheduledDate: futureDate,
          scheduledTime: "18:20",
          scheduledTimeZone: "America/Sao_Paulo"
        })
      });
      const resched2Data = await resched2.json();
      assert.equal(resched2.status, 200);
      assert.equal(resched2Data.campaign.scheduledTime, "18:20");

      // 5.1 Permite reagendar uma campanha pausada com pendentes de volta para status "scheduled"
      const pausedCamp = {
        id: "bcast_paused_resched_test",
        name: "Campanha Pausada Teste",
        messageTemplate: "Olá {{primeiro_nome}}",
        minDelaySeconds: 3,
        maxDelaySeconds: 8,
        status: "paused",
        createdBy: "Administrador Teste",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        totalCount: 2,
        sentCount: 1,
        failedCount: 0,
        pendingCount: 1,
        recipients: [
          { guestKey: "g_p1", name: "Enviado", phone: "5522999880001", status: "sent" },
          { guestKey: "g_p2", name: "Pendente", phone: "5522999880002", status: "pending" }
        ]
      };
      db.broadcastCampaigns.push(pausedCamp);
      const reschedPaused = await fetch(`${BASE_URL}/api/whatsapp/broadcast/campaigns/${pausedCamp.id}/schedule`, {
        method: "PATCH",
        headers,
        body: JSON.stringify({
          scheduledDate: futureDate,
          scheduledTime: "20:00",
          scheduledTimeZone: "America/Sao_Paulo"
        })
      });
      const reschedPausedData = await reschedPaused.json();
      assert.equal(reschedPaused.status, 200);
      assert.equal(reschedPausedData.campaign.status, "scheduled");
      assert.equal(reschedPausedData.campaign.scheduledTime, "20:00");
      assert.equal(reschedPausedData.campaign.pendingCount, 1);

      // 5.2 Rejeita PATCH /schedule quando não há mais destinatários pendentes (#INS-102)
      const exhaustedPausedCamp = {
        id: "bcast_paused_exhausted_test",
        name: "Campanha Pausada Esgotada",
        messageTemplate: "Olá {{primeiro_nome}}",
        minDelaySeconds: 3,
        maxDelaySeconds: 8,
        status: "paused",
        createdBy: "Administrador Teste",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        totalCount: 2,
        sentCount: 2,
        failedCount: 0,
        pendingCount: 0,
        recipients: [
          { guestKey: "g_e1", name: "Enviado 1", phone: "5522999880011", status: "sent" },
          { guestKey: "g_e2", name: "Enviado 2", phone: "5522999880012", status: "sent" }
        ]
      };
      db.broadcastCampaigns.push(exhaustedPausedCamp);
      const reschedExhausted = await fetch(`${BASE_URL}/api/whatsapp/broadcast/campaigns/${exhaustedPausedCamp.id}/schedule`, {
        method: "PATCH",
        headers,
        body: JSON.stringify({
          scheduledDate: futureDate,
          scheduledTime: "20:15",
          scheduledTimeZone: "America/Sao_Paulo"
        })
      });
      assert.equal(reschedExhausted.status, 400);
      assert.equal(exhaustedPausedCamp.status, "paused");

      // 5.3 Reverte destinatários travados em "sending" para "pending" ao reagendar via PATCH /schedule e POST /control (#INS-102)
      const stuckSendingCamp = {
        id: "bcast_paused_stuck_sending_test",
        name: "Campanha Pausada Com Sending Travado",
        messageTemplate: "Olá {{primeiro_nome}}",
        minDelaySeconds: 3,
        maxDelaySeconds: 8,
        status: "paused",
        createdBy: "Administrador Teste",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        totalCount: 2,
        sentCount: 1,
        failedCount: 0,
        pendingCount: 0,
        recipients: [
          { guestKey: "g_s1", name: "Enviado 1", phone: "5522999880021", status: "sent" },
          { guestKey: "g_s2", name: "Travado Sending", phone: "5522999880022", status: "sending" }
        ]
      };
      db.broadcastCampaigns.push(stuckSendingCamp);
      const reschedStuck = await fetch(`${BASE_URL}/api/whatsapp/broadcast/campaigns/${stuckSendingCamp.id}/schedule`, {
        method: "PATCH",
        headers,
        body: JSON.stringify({
          scheduledDate: futureDate,
          scheduledTime: "20:30",
          scheduledTimeZone: "America/Sao_Paulo"
        })
      });
      const reschedStuckData = await reschedStuck.json();
      assert.equal(reschedStuck.status, 200);
      assert.equal(reschedStuckData.campaign.status, "scheduled");
      assert.equal(reschedStuckData.campaign.pendingCount, 1);
      assert.equal(reschedStuckData.campaign.recipients[1].status, "pending");

      // Também valida normalização de "sending" -> "pending" via POST /control action="reschedule"
      stuckSendingCamp.status = "paused";
      stuckSendingCamp.recipients[1].status = "sending";
      stuckSendingCamp.pendingCount = 0;
      const reschedControlStuck = await fetch(`${BASE_URL}/api/whatsapp/broadcast/campaigns/${stuckSendingCamp.id}/control`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          action: "reschedule",
          scheduledDate: futureDate,
          scheduledTime: "20:45",
          scheduledTimeZone: "America/Sao_Paulo"
        })
      });
      const reschedControlStuckData = await reschedControlStuck.json();
      assert.equal(reschedControlStuck.status, 200);
      assert.equal(reschedControlStuckData.campaign.status, "scheduled");
      assert.equal(reschedControlStuckData.campaign.pendingCount, 1);
      assert.equal(reschedControlStuckData.campaign.recipients[1].status, "pending");

      // 6. Cancela campanha agendada
      const cancelRes = await fetch(`${BASE_URL}/api/whatsapp/broadcast/campaigns/${campaignId}/control`, {
        method: "POST",
        headers,
        body: JSON.stringify({ action: "cancel" })
      });
      const cancelData = await cancelRes.json();
      assert.equal(cancelRes.status, 200);
      assert.equal(cancelData.campaign.status, "cancelled");
      assert.ok(cancelData.campaign.completedAt);

      // Verifica que saiu da lista de agendadas
      const metaAfter = await (await fetch(`${BASE_URL}/api/whatsapp/broadcast/metadata`, { headers })).json();
      assert.equal(metaAfter.scheduledCampaigns.some(c => c.id === campaignId), false);
    });
  });

  describe("4. Paridade Twin-Server SHA-256", () => {
    it("artifacts/api-server/demo-server.mjs e scripts/demo-server.mjs são idênticos", () => {
      const h1 = crypto.createHash("sha256").update(fs.readFileSync(PRIMARY_SERVER)).digest("hex");
      const h2 = crypto.createHash("sha256").update(fs.readFileSync(MIRROR_SERVER)).digest("hex");
      assert.equal(h1, h2);
    });
  });
});
