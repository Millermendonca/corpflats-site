/**
 * Teste Pontual: Descarte automático de cards de instrução órfãos (ex.: Flat 116 — "Colocar 1 colchão extra")
 *
 * Valida:
 *  1. Caso real do Flat 116: instrução criada automaticamente para reserva confirmada com colchão extra
 *     é descartada automaticamente quando a reserva expira, é cancelada ou volta para pré-reserva.
 *  2. Mudança de flat ou data de check-in: syncCleaningCardsForConfirmedReservation descarta a instrução
 *     antiga no flat/data anterior e cria a nova no destino correto.
 *  3. Remoção de colchão extra / 2 solteiro na edição: instrução automática é descartada.
 *  4. Preservação absoluta: instrução realmente manual do administrador (isManualInstruction / sem autoReservationId)
 *     NUNCA é descartada; instrução automática de reserva confirmada ainda válida permanece ativa;
 *     instrução já concluída (status === "clean") não é alterada retroativamente.
 *  5. sweepExpiredPreReservations descarta também instruções automáticas da reserva expirada.
 *  6. GET /api/reservations/checkouts descarta automaticamente card órfão em tempo de leitura (auto-cura).
 *
 * Execução: NODE_ENV=test node --test --test-force-exit tests/orphan-auto-instruction-cleanup.test.mjs
 */

process.env.NODE_ENV = "test";
process.env.PORT = "0";
process.env.DATABASE_URL = "";

import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";

import {
  httpServer,
  db,
  isOrphanAutoInstructionCard,
  pruneOrphanAutoInstructionCards,
  syncCleaningCardsForConfirmedReservation,
  sweepExpiredPreReservations,
  invalidateRequestsForDateCache
} from "../artifacts/api-server/demo-server.mjs";

function makeBaseMockDb() {
  return {
    flats: [
      { id: 3, number: "116", isOccupied: true },
      { id: 1, number: "113", isOccupied: true },
      { id: 12, number: "512", isOccupied: false }
    ],
    reservations: [],
    cleaningRequests: [],
    whatsappQueue: []
  };
}

describe("Descarte automático de cards de instrução órfãos (Flat 116)", () => {
  it("1. Reprodução exata do Flat 116: descarta instrução 'Colocar 1 colchão extra' quando a reserva expira", () => {
    const mockDb = makeBaseMockDb();
    const resCornelio = {
      id: 1121,
      code: "RES-116-1121",
      flatId: 3,
      flatNumber: "116",
      guestName: "CORNELIO SILVA DE PAULA",
      checkinDate: "2026-12-09",
      checkoutDate: "2026-12-10",
      status: "confirmada",
      twinBeds: false,
      extraMattress: true,
      adults: 3
    };
    const resFlavio = {
      id: 1133,
      code: "RES-116-1133",
      flatId: 3,
      flatNumber: "116",
      guestName: "Flávio filho",
      checkinDate: "2026-12-08",
      checkoutDate: "2026-12-10",
      status: "confirmada",
      twinBeds: false,
      extraMattress: false,
      adults: 2
    };
    mockDb.reservations.push(resCornelio, resFlavio);

    const syncRes = syncCleaningCardsForConfirmedReservation(mockDb, resCornelio);
    assert.equal(syncRes.synced, true);
    assert.equal(mockDb.cleaningRequests.length, 1);

    const instCard = mockDb.cleaningRequests[0];
    assert.equal(instCard.isInstructionOnly, true);
    assert.equal(instCard.extraMattress, true);
    assert.equal(instCard.autoReservationId, 1121);
    assert.equal(instCard.instructionText, "Colocar 1 colchão extra");
    assert.equal(isOrphanAutoInstructionCard(mockDb, instCard), false);

    // Reserva do Cornélio expira
    resCornelio.status = "expirada";
    assert.equal(isOrphanAutoInstructionCard(mockDb, instCard), true);

    const pruned = pruneOrphanAutoInstructionCards(mockDb, { reason: "auto_orphan_instruction_cleanup" });
    assert.equal(pruned, 1);
    assert.equal(instCard.isDeleted, true);
    assert.equal(instCard.status, "deleted");
    assert.equal(instCard.deletedBy, "auto_orphan_instruction_cleanup");
    assert.equal(instCard.deletedReservationId, 1121);
  });

  it("2. Descarta instrução automática quando a reserva é cancelada ou volta para pre_reserva via sync", () => {
    const mockDb = makeBaseMockDb();
    const r = {
      id: 2001,
      code: "RES-116-2001",
      flatId: 3,
      flatNumber: "116",
      guestName: "Hóspede Teste",
      checkinDate: "2026-12-10",
      checkoutDate: "2026-12-11",
      status: "confirmada",
      twinBeds: true,
      extraMattress: false
    };
    mockDb.reservations.push(r);

    syncCleaningCardsForConfirmedReservation(mockDb, r);
    assert.equal(mockDb.cleaningRequests.length, 1);
    assert.equal(mockDb.cleaningRequests[0].status, "dirty");

    r.status = "pre_reserva";
    const resSync = syncCleaningCardsForConfirmedReservation(mockDb, r);
    assert.equal(resSync.prunedInstructions, 1);
    assert.equal(mockDb.cleaningRequests[0].isDeleted, true);
    assert.equal(mockDb.cleaningRequests[0].status, "deleted");
  });

  it("3. Ao mover reserva de flat ou data de check-in, descarta instrução antiga e cria no novo flat/data", () => {
    const mockDb = makeBaseMockDb();
    const r = {
      id: 2002,
      code: "RES-116-2002",
      flatId: 3,
      flatNumber: "116",
      guestName: "Hóspede Movido",
      checkinDate: "2026-12-09",
      checkoutDate: "2026-12-10",
      status: "confirmada",
      twinBeds: false,
      extraMattress: true
    };
    mockDb.reservations.push(r);
    syncCleaningCardsForConfirmedReservation(mockDb, r);
    assert.equal(mockDb.cleaningRequests.length, 1);
    const oldCard = mockDb.cleaningRequests[0];

    // Move reserva para o Flat 512 em 2026-12-11
    r.flatId = 12;
    r.flatNumber = "512";
    r.checkinDate = "2026-12-11";
    r.checkoutDate = "2026-12-12";
    syncCleaningCardsForConfirmedReservation(mockDb, r);

    assert.equal(oldCard.isDeleted, true);
    assert.equal(oldCard.status, "deleted");

    const activeCards = mockDb.cleaningRequests.filter(c => !c.isDeleted && c.status !== "deleted");
    assert.equal(activeCards.length, 1);
    assert.equal(activeCards[0].flatNumber, "512");
    assert.equal(activeCards[0].requestDate, "2026-12-11");
    assert.equal(activeCards[0].extraMattress, true);
  });

  it("4. Descarta instrução automática quando colchão extra/camas são desmarcados da reserva", () => {
    const mockDb = makeBaseMockDb();
    const r = {
      id: 2003,
      code: "RES-116-2003",
      flatId: 3,
      flatNumber: "116",
      guestName: "Hóspede Editado",
      checkinDate: "2026-12-09",
      checkoutDate: "2026-12-10",
      status: "confirmada",
      twinBeds: false,
      extraMattress: true
    };
    mockDb.reservations.push(r);
    syncCleaningCardsForConfirmedReservation(mockDb, r);
    assert.equal(mockDb.cleaningRequests.filter(c => !c.isDeleted).length, 1);

    r.extraMattress = false;
    syncCleaningCardsForConfirmedReservation(mockDb, r);
    assert.equal(mockDb.cleaningRequests.filter(c => !c.isDeleted).length, 0);
  });

  it("5. Preserva instruções manuais do administrador, instruções de reservas válidas e instruções já concluídas", () => {
    const mockDb = makeBaseMockDb();
    mockDb.reservations.push({
      id: 2004,
      code: "RES-512-2004",
      flatId: 12,
      flatNumber: "512",
      guestName: "Hóspede Confirmado",
      checkinDate: "2026-12-09",
      checkoutDate: "2026-12-10",
      status: "confirmada",
      twinBeds: true,
      extraMattress: false
    });

    const manualAdminCard = {
      id: 5001,
      flatId: 3,
      flatNumber: "116",
      requestDate: "2026-12-09",
      source: "manual_instruction",
      type: "instruction",
      isInstructionOnly: true,
      isManualInstruction: true,
      manualAdminNote: true,
      manualTwinBeds: true,
      manualExtraMattress: true,
      status: "dirty",
      instructionText: "Trocar pilha do controle remoto"
    };
    const manualEditedAutoCard = {
      id: 5002,
      flatId: 3,
      flatNumber: "116",
      requestDate: "2026-12-09",
      source: "manual_instruction",
      type: "instruction",
      isInstructionOnly: true,
      isManualInstruction: true,
      autoReservationId: 999999,
      status: "dirty",
      instructionText: "Recado editado manualmente pelo gestor"
    };
    const validAutoCard = {
      id: 5003,
      flatId: 12,
      flatNumber: "512",
      requestDate: "2026-12-09",
      source: "manual_instruction",
      type: "instruction",
      isInstructionOnly: true,
      autoReservationId: 2004,
      autoReservationCode: "RES-512-2004",
      status: "dirty",
      twinBeds: true,
      instructionText: "Separar as camas, colocar como 2 solteiras"
    };
    const alreadyCleanAutoCard = {
      id: 5004,
      flatId: 3,
      flatNumber: "116",
      requestDate: "2026-12-09",
      source: "manual_instruction",
      type: "instruction",
      isInstructionOnly: true,
      autoReservationId: 888888,
      status: "clean",
      extraMattress: true,
      instructionText: "Colocar 1 colchão extra"
    };

    mockDb.cleaningRequests.push(manualAdminCard, manualEditedAutoCard, validAutoCard, alreadyCleanAutoCard);

    const pruned = pruneOrphanAutoInstructionCards(mockDb);
    assert.equal(pruned, 0);
    assert.ok(!manualAdminCard.isDeleted);
    assert.ok(!manualEditedAutoCard.isDeleted);
    assert.ok(!validAutoCard.isDeleted);
    assert.ok(!alreadyCleanAutoCard.isDeleted);
  });

  it("6. sweepExpiredPreReservations descarta instrução automática quando pré-reserva expira", () => {
    const mockDb = makeBaseMockDb();
    mockDb.reservations.push({
      id: 2005,
      code: "RES-116-2005",
      flatId: 3,
      flatNumber: "116",
      guestName: "Pré-Reserva Expirando",
      checkinDate: "2026-12-09",
      checkoutDate: "2026-12-10",
      status: "pre_reserva",
      channel: "whatsapp",
      extraMattress: true,
      expiresAt: "2026-12-09T09:00:00.000Z"
    });
    mockDb.cleaningRequests.push({
      id: 5005,
      flatId: 3,
      flatNumber: "116",
      requestDate: "2026-12-09",
      source: "manual_instruction",
      type: "instruction",
      isInstructionOnly: true,
      autoReservationId: 2005,
      autoReservationCode: "RES-116-2005",
      status: "dirty",
      extraMattress: true,
      instructionText: "Colocar 1 colchão extra"
    });

    const expired = sweepExpiredPreReservations(mockDb, null, { nowOverride: "2026-12-09T10:00:00.000Z" });
    assert.equal(expired, 1);
    assert.equal(mockDb.reservations[0].status, "expirada");
    assert.equal(mockDb.cleaningRequests[0].isDeleted, true);
    assert.equal(mockDb.cleaningRequests[0].status, "deleted");
    assert.equal(mockDb.cleaningRequests[0].deletedBy, "pre_reservation_expired");
  });

  describe("7. Auto-cura em GET /api/reservations/checkouts", () => {
    let server;
    let baseUrl;
    let snapshot;

    before(async () => {
      snapshot = {
        flats: structuredClone(db.flats || []),
        reservations: structuredClone(db.reservations || []),
        cleaningRequests: structuredClone(db.cleaningRequests || [])
      };
      await new Promise((resolve) => {
        server = httpServer.listen(0, "127.0.0.1", () => {
          const addr = server.address();
          baseUrl = `http://127.0.0.1:${addr.port}`;
          resolve();
        });
      });
    });

    after(async () => {
      db.flats = snapshot.flats;
      db.reservations = snapshot.reservations;
      db.cleaningRequests = snapshot.cleaningRequests;
      invalidateRequestsForDateCache();
      if (server) {
        await new Promise((resolve) => server.close(resolve));
      }
    });

    it("remove card órfão do Flat 116 da resposta do painel e mantém instrução manual do admin", async () => {
      db.flats = [
        { id: 3, number: "116", isOccupied: true, isActive: true },
        { id: 12, number: "512", isOccupied: false, isActive: true }
      ];
      db.reservations = [
        {
          id: 1121,
          code: "RES-116-1121",
          flatId: 3,
          flatNumber: "116",
          guestName: "CORNELIO SILVA DE PAULA",
          checkinDate: "2026-12-09",
          checkoutDate: "2026-12-10",
          status: "expirada",
          extraMattress: true,
          adults: 3
        },
        {
          id: 1133,
          code: "RES-116-1133",
          flatId: 3,
          flatNumber: "116",
          guestName: "Flávio filho",
          checkinDate: "2026-12-08",
          checkoutDate: "2026-12-10",
          status: "confirmada",
          extraMattress: false,
          adults: 2
        }
      ];
      db.cleaningRequests = [
        {
          id: 2140,
          flatId: 3,
          flatNumber: "116",
          requestDate: "2026-12-09",
          source: "manual_instruction",
          type: "instruction",
          isInstructionOnly: true,
          isBedAdjustmentOnly: false,
          isPaidCleaning: false,
          status: "dirty",
          twinBeds: false,
          extraMattress: true,
          instructionText: "Colocar 1 colchão extra",
          adminNote: "Colocar 1 colchão extra",
          arrivingGuest: "CORNELIO SILVA DE PAULA",
          autoReservationId: 1121,
          autoReservationCode: "RES-116-1121",
          createdAt: "2026-12-06T23:59:14.070Z",
          updatedAt: "2026-12-07T00:02:07.306Z"
        },
        {
          id: 2141,
          flatId: 12,
          flatNumber: "512",
          requestDate: "2026-12-09",
          source: "manual_instruction",
          type: "instruction",
          isInstructionOnly: true,
          isManualInstruction: true,
          manualAdminNote: true,
          manualTwinBeds: true,
          manualExtraMattress: true,
          isPaidCleaning: false,
          status: "dirty",
          instructionText: "Instrução manual do gestor no 512",
          adminNote: "Instrução manual do gestor no 512",
          createdAt: "2026-12-09T08:00:00.000Z",
          updatedAt: "2026-12-09T08:00:00.000Z"
        }
      ];
      invalidateRequestsForDateCache();

      const resp = await fetch(`${baseUrl}/api/reservations/checkouts?date=2026-12-09`);
      assert.equal(resp.status, 200);
      const cards = await resp.json();

      const card116 = cards.find(c => String(c.flatNumber) === "116");
      const card512 = cards.find(c => String(c.flatNumber) === "512");

      assert.equal(card116, undefined, "Card órfão do Flat 116 NÃO deve aparecer no painel");
      assert.ok(card512, "Instrução manual real do gestor no 512 DEVE permanecer visível");
      assert.equal(db.cleaningRequests.find(c => c.id === 2140)?.isDeleted, true);
      assert.equal(db.cleaningRequests.find(c => c.id === 2141)?.isDeleted, undefined);
    });
  });
});
