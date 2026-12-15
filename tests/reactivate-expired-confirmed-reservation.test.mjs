/**
 * Teste Pontual: Proteção de reservas expiradas reativadas/confirmadas manualmente (ex.: RES-408-1207)
 *
 * Valida:
 *  1. Caso real RES-408-1207: pré-reserva expirada anteriormente (auditLogs contém action="expired")
 *     e depois confirmada manualmente com paidAmount=0 e reactivatedAt definido NÃO é re-expirada
 *     por sweepExpiredPreReservations.
 *  2. Caso legado sem reactivatedAt: reserva com auditLog manual de status="confirmada" posterior
 *     ao auditLog action="expired" (sem expiredAt) NÃO é re-expirada mesmo com paidAmount=0.
 *  3. Check-out futuro de reserva reativada: após reativação/confirmação manual, mesmo quando
 *     atingir status="completed" / checkoutDone=true sem pagamento lançado no PMS, NÃO reverte
 *     retroativamente para "expirada".
 *  4. Preservação da auto-cura original (RES-509-0716 / contaminação de check-out): pré-reserva
 *     expirada SEM reativação posterior contaminada para "completed" / checkoutDone=true continua
 *     sendo saneada de volta para "expirada" com checkoutDone=false.
 *  5. Pré-reserva reativada como "pre_reserva" cujo NOVO prazo vence continua expirando normalmente.
 *  6. PUT /api/pms/reservations/:id ao confirmar uma reserva "expirada" grava reactivatedAt,
 *     limpa expiredAt/expiresAt, normaliza paymentStatus "expirado" -> "pendente" e sobrevive
 *     a chamadas subsequentes de GET /api/pms/calendar (que dispara sweepExpiredPreReservations).
 *
 * Execução: NODE_ENV=test node --test --test-force-exit tests/reactivate-expired-confirmed-reservation.test.mjs
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "gfm-reactivate-1207-"));
const tmpDbPath = path.join(tmpDir, "test-db.json");

process.env.NODE_ENV = "test";
process.env.PORT = "0";
process.env.DATA_FILE = tmpDbPath;
process.env.DATABASE_URL = "";
process.env.INTER_CLIENT_ID = "";
process.env.INTER_CLIENT_SECRET = "";
process.env.INTER_CERT_BASE64 = "";
process.env.INTER_KEY_BASE64 = "";

const serverMod = await import("../artifacts/api-server/demo-server.mjs");
const { httpServer, db, sweepExpiredPreReservations } = serverMod;

// Isolamento offline para testes
db.zapiConfig = { ...(db.zapiConfig || {}), enabled: true, instanceId: "", token: "", clientToken: "" };

function makeMockDb(reservations = []) {
  return {
    flats: [
      { id: 8, number: "408", isActive: true },
      { id: 10, number: "509", isActive: true }
    ],
    reservations,
    cleaningRequests: [],
    whatsappQueue: [],
    whatsappHistory: []
  };
}

describe("Proteção contra re-expiração silenciosa após confirmação manual (RES-408-1207)", () => {
  after(() => {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch (_) {}
  });

  it("1. Caso real RES-408-1207: confirmada manualmente após expirar (paidAmount=0, com reactivatedAt) não re-expira", () => {
    const res = {
      id: 1207,
      code: "RES-408-1207",
      flatId: 8,
      flatNumber: "408",
      guestName: "Ana Lima",
      checkinDate: "2026-12-15",
      checkoutDate: "2026-12-16",
      channel: "whatsapp",
      status: "confirmada",
      paymentStatus: "pendente",
      paidAmount: 0,
      totalAmount: 240,
      expiresAt: null,
      reactivatedAt: "2026-12-15T01:13:44.372Z",
      _wasReactivatedBefore: true,
      auditLogs: [
        {
          id: "audit_2",
          action: "updated",
          actor: { id: 1, name: "admin", role: "dev", type: "user" },
          source: "PMS Calendário (Edição Manual)",
          timestamp: "2026-12-15T01:13:44.372Z",
          changes: [{ field: "status", oldValue: "expirada", newValue: "confirmada" }]
        },
        {
          id: "audit_1",
          action: "expired",
          actor: { id: null, name: "Sistema Automático", role: "system", type: "system" },
          source: "Motor de Validade de Pré-Reserva",
          timestamp: "2026-12-15T00:44:32.283Z",
          changes: [{ field: "status", oldValue: "Pré-Reserva", newValue: "Expirada" }]
        }
      ]
    };
    const mockDb = makeMockDb([res]);

    const expiredCount = sweepExpiredPreReservations(mockDb, null, {
      nowOverride: "2026-12-15T01:13:54.241Z"
    });

    assert.equal(expiredCount, 0);
    assert.equal(res.status, "confirmada");
    assert.equal(res.paymentStatus, "pendente");
    assert.equal(res.expiredAt, undefined);
  });

  it("2. Caso sem reactivatedAt: confirmada manualmente via auditLogs posterior à expiração não re-expira", () => {
    const res = {
      id: 9902,
      code: "RES-408-9902",
      flatId: 8,
      flatNumber: "408",
      guestName: "Hóspede Legado",
      checkinDate: "2026-12-15",
      checkoutDate: "2026-12-16",
      channel: "whatsapp",
      status: "confirmada",
      paymentStatus: "pendente",
      paidAmount: 0,
      totalAmount: 240,
      expiresAt: null,
      auditLogs: [
        {
          id: "audit_manual_confirm",
          action: "updated",
          actor: { id: 1, name: "admin", role: "dev", type: "user" },
          source: "PMS Calendário (Edição Manual)",
          timestamp: "2026-12-15T01:13:44.372Z",
          changes: [{ field: "status", oldValue: "expirada", newValue: "confirmada" }]
        },
        {
          id: "audit_old_expired",
          action: "expired",
          actor: { id: null, name: "Sistema Automático", role: "system", type: "system" },
          source: "Motor de Validade de Pré-Reserva",
          timestamp: "2026-12-15T00:44:32.283Z",
          changes: [{ field: "status", oldValue: "Pré-Reserva", newValue: "Expirada" }]
        }
      ]
    };
    const mockDb = makeMockDb([res]);

    const expiredCount = sweepExpiredPreReservations(mockDb, null, {
      nowOverride: "2026-12-15T02:00:00.000Z"
    });

    assert.equal(expiredCount, 0);
    assert.equal(res.status, "confirmada");
    assert.equal(res.expiredAt, undefined);
  });

  it("3. Após reativação/confirmação manual, concluir check-out (completed) não reverte para expirada", () => {
    const res = {
      id: 9903,
      code: "RES-408-9903",
      flatId: 8,
      flatNumber: "408",
      guestName: "Ana Lima",
      checkinDate: "2026-12-15",
      checkoutDate: "2026-12-16",
      channel: "whatsapp",
      status: "completed",
      checkoutDone: true,
      paymentStatus: "pendente",
      paidAmount: 0,
      totalAmount: 240,
      expiresAt: null,
      reactivatedAt: "2026-12-15T01:13:44.372Z",
      auditLogs: [
        {
          id: "audit_old_expired",
          action: "expired",
          timestamp: "2026-12-15T00:44:32.283Z"
        }
      ]
    };
    const mockDb = makeMockDb([res]);

    const expiredCount = sweepExpiredPreReservations(mockDb, null, {
      nowOverride: "2026-12-16T15:30:00.000Z"
    });

    assert.equal(expiredCount, 0);
    assert.equal(res.status, "completed");
    assert.equal(res.checkoutDone, true);
  });

  it("4. Preserva auto-cura original (RES-509-0716 / contaminação de check-out sem reativação)", () => {
    const contaminated = {
      id: 716,
      code: "RES-509-0716",
      flatId: 10,
      flatNumber: "509",
      guestName: "Bruno Mainetti",
      checkinDate: "2026-11-07",
      checkoutDate: "2026-11-08",
      channel: "whatsapp",
      status: "completed",
      checkoutDone: true,
      paymentStatus: "pendente",
      paidAmount: 0,
      totalAmount: 300,
      expiredAt: "2026-11-06T18:00:00.000Z",
      auditLogs: [
        {
          id: "audit_exp_716",
          action: "expired",
          timestamp: "2026-11-06T18:00:00.000Z"
        }
      ]
    };
    const mockDb = makeMockDb([contaminated]);

    const expiredCount = sweepExpiredPreReservations(mockDb, null, {
      nowOverride: "2026-11-08T16:00:00.000Z"
    });

    assert.equal(expiredCount, 1);
    assert.equal(contaminated.status, "expirada");
    assert.equal(contaminated.checkoutDone, false);
  });

  it("5. Pré-reserva reativada como pre_reserva ainda expira quando o novo prazo vence", () => {
    const res = {
      id: 9905,
      code: "RES-408-9905",
      flatId: 8,
      flatNumber: "408",
      guestName: "Lead Reativado",
      checkinDate: "2026-12-20",
      checkoutDate: "2026-12-21",
      channel: "whatsapp",
      status: "pre_reserva",
      paymentStatus: "pendente",
      paidAmount: 0,
      totalAmount: 240,
      reactivatedAt: "2026-12-15T10:00:00.000Z",
      expiresAt: "2026-12-15T12:00:00.000Z",
      auditLogs: [
        {
          id: "audit_exp_prev",
          action: "expired",
          timestamp: "2026-12-15T08:00:00.000Z"
        }
      ]
    };
    const mockDb = makeMockDb([res]);

    const countBefore = sweepExpiredPreReservations(mockDb, null, {
      nowOverride: "2026-12-15T11:30:00.000Z"
    });
    assert.equal(countBefore, 0);
    assert.equal(res.status, "pre_reserva");

    const countAfter = sweepExpiredPreReservations(mockDb, null, {
      nowOverride: "2026-12-15T12:05:00.000Z"
    });
    assert.equal(countAfter, 1);
    assert.equal(res.status, "expirada");
    assert.equal(res.paymentStatus, "expirado");
  });

  describe("6. Integração HTTP PUT /api/pms/reservations/:id + GET /api/pms/calendar", () => {
    let baseUrl = "";
    let cookieHeader = "";

    before(async () => {
      if (!httpServer.listening) {
        await new Promise((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
      }
      const addr = httpServer.address();
      baseUrl = `http://127.0.0.1:${addr.port}`;

      const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: "admin", password: "admin123" })
      });
      assert.equal(loginRes.status, 200, "Admin login must succeed");
      const rawCookies = typeof loginRes.headers.getSetCookie === "function"
        ? loginRes.headers.getSetCookie()
        : [loginRes.headers.get("set-cookie")].filter(Boolean);
      cookieHeader = rawCookies.map(c => c.split(";")[0]).join("; ");
    });

    it("PUT expirada -> confirmada (sem pagamento) grava reactivatedAt, limpa paymentStatus expirado e permanece visível no calendário", async () => {
      const testRes = {
        id: 991207,
        code: "RES-408-991207",
        flatId: (db.flats || []).find(f => String(f.number) === "408")?.id || 8,
        flatNumber: "408",
        guestName: "Ana Teste Confirmacao",
        guestPhone: "",
        guestEmail: "",
        guests: [{ name: "Ana Teste Confirmacao", index: 1, phone: "", email: "" }],
        checkinDate: "2026-12-28",
        checkoutDate: "2026-12-29",
        checkinTime: "14:00",
        checkoutTime: "12:00",
        channel: "whatsapp",
        status: "expirada",
        paymentMethod: "cartao_credito",
        paymentStatus: "expirado",
        paidAmount: 0,
        amountPaid: 0,
        totalAmount: 240,
        totalPrice: 240,
        dailyRate: 240,
        dailyRates: [{ date: "2026-12-28", rate: 240, channel: "whatsapp" }],
        expiredAt: "2026-12-15T01:13:54.241Z",
        expiresAt: null,
        auditLogs: [
          {
            id: "audit_exp_test",
            action: "expired",
            actor: { id: null, name: "Sistema Automático", role: "system", type: "system" },
            source: "Motor de Validade de Pré-Reserva",
            timestamp: "2026-12-15T00:44:32.283Z"
          }
        ]
      };
      db.reservations = [testRes];

      const putRes = await fetch(`${baseUrl}/api/pms/reservations/991207`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Cookie: cookieHeader
        },
        body: JSON.stringify({
          status: "confirmada",
          skipAutoResendWhatsapp: true
        })
      });
      assert.equal(putRes.status, 200);
      const putData = await putRes.json();
      const updated = putData.reservation || putData;
      assert.equal(updated.status, "confirmada");
      assert.equal(updated.paymentStatus, "pendente");
      assert.equal(updated.expiredAt, undefined);
      assert.ok(updated.reactivatedAt, "reactivatedAt must be stamped on manual confirmation after expire");

      // Agora dispara GET /api/pms/calendar (que chama sweepExpiredPreReservations!)
      const calRes = await fetch(`${baseUrl}/api/pms/calendar?startDate=2026-12-27&endDate=2026-12-30`, {
        headers: { Cookie: cookieHeader }
      });
      assert.equal(calRes.status, 200);
      const calData = await calRes.json();
      const foundOnCal = (calData.reservations || []).find(r => r.id === 991207);
      assert.ok(foundOnCal, "Reservation 991207 MUST stay visible on PMS calendar after sweep");
      assert.equal(foundOnCal.status, "confirmada");
      assert.equal(foundOnCal.paymentStatus, "pendente");
    });
  });
});
