/**
 * Teste Pontual: Portal do Solicitante Unificado (/solicitante), Junção/Desvínculo de Pacotes
 * e Agrupamento Automático de Reservas OTA (Airbnb / Booking.com).
 *
 * Execução estritamente pontual:
 *   node --test tests/requester-portal-package-merge-ota.test.mjs
 */

process.env.NODE_ENV = "test";
process.env.PORT = "0";
process.env.DATABASE_URL = "";
process.env.ZAPI_INSTANCE_ID = "";
process.env.ZAPI_TOKEN = "";
process.env.ZAPI_CLIENT_TOKEN = "";

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";

const isolatedTempDbFile = path.join(os.tmpdir(), `corpflats-test-req-portal-merge-${process.pid}-${Date.now()}.json`);
process.env.DATA_FILE = isolatedTempDbFile;

import {
  isPackageCode,
  getPackageReservations,
  computePackageSummary,
  mergeReservationsIntoPackage,
  detachReservationFromPackage,
  registerAndNotifyInvalidGuestPhone,
} from "../artifacts/api-server/package-reservations-service.mjs";

import {
  findOverlappingSamePersonOtaBookings,
  buildOtaWelcomeChatMessage,
  processIncomingOTA,
} from "../artifacts/api-server/wbp/inbox.mjs";

import {
  resolveWhatsAppTags,
  dispatchRequesterGuestCredentialRequest,
  dispatchBatchRequesterGuestCredentialRequest,
} from "../artifacts/api-server/zapi-service.mjs";

import {
  renderB2bAgencyCredentialRequestEmail,
  renderB2bAgencyBatchCredentialRequestEmail,
} from "../artifacts/api-server/mail-service.mjs";

const todayIso = new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
function addDays(baseIso, deltaDays) {
  const d = new Date(`${baseIso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + deltaDays);
  return d.toISOString().slice(0, 10);
}

function createIsolatedUnitDb() {
  return {
    settings: {
      hotelName: "CorpFlats Soho",
      baseUrl: "https://corpflats.com.br",
      checkinTime: "14:00",
      checkoutTime: "12:00",
      channexAutoWelcomeChatEnabled: true,
      wbp_integration_mode: "auto",
      interConfig: { pixKey: "47964813000165" },
      wbpConfig: {
        mode: "auto",
        autoAllocateFlats: true,
        channexPropertyId: "prop-test-1",
      },
    },
    zapiConfig: {
      instanceId: "",
      token: "",
      clientToken: "",
      testModeOnly: true,
    },
    flats: [
      { id: 1, number: "101", category: "Executivo", isActive: true, status: "clean" },
      { id: 2, number: "102", category: "Executivo", isActive: true, status: "clean" },
      { id: 3, number: "103", category: "Luxo", isActive: true, status: "clean" },
      { id: 4, number: "104", category: "Luxo", isActive: true, status: "clean" },
    ],
    reservations: [],
    blocks: [],
    guests: [],
    companies: [],
    agencies: [],
    notifications: [],
    whatsappHistory: [],
    conversations: [],
    cleaningRequests: [],
    wbpInbox: [],
    wbpQuarantine: [],
    wbpCardVault: [],
    wbpAlerts: [],
    emailQueue: [],
  };
}

// Intercepta qualquer fetch externo (não-localhost) durante os testes garantindo 0 chamadas reais (WhatsApp/Channex/Email)
const originalFetch = globalThis.fetch;
const interceptedExternalUrls = [];

function installExternalNetworkGuard() {
  globalThis.fetch = async (input, init) => {
    const urlStr = typeof input === "string" ? input : String(input?.url || "");
    if (/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//i.test(urlStr)) {
      return originalFetch(input, init);
    }
    interceptedExternalUrls.push(urlStr);
    const bodyText = JSON.stringify({
      ok: true,
      success: true,
      value: true,
      exists: true,
      zaapId: "mock_zaap",
      messageId: `mock_msg_${interceptedExternalUrls.length}`,
    });
    return new Response(bodyText, {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };
}

function restoreExternalNetworkGuard() {
  globalThis.fetch = originalFetch;
}

describe("1. Motor de Pacotes — mergeReservationsIntoPackage & detachReservationFromPackage", () => {
  it("une 2 reservas soltas em novo PKG-, depois anexa uma 3ª ao PKG- existente preservando 100% valores, pagamentos e hóspedes", () => {
    const db = createIsolatedUnitDb();
    const ci1 = addDays(todayIso, 10);
    const co1 = addDays(todayIso, 13);
    const ci2 = addDays(todayIso, 11);
    const co2 = addDays(todayIso, 14);
    const ci3 = addDays(todayIso, 12);
    const co3 = addDays(todayIso, 15);

    const res1 = {
      id: 5001,
      code: "RES-101-5001",
      flatId: 1,
      flatNumber: "101",
      checkinDate: ci1,
      checkoutDate: co1,
      status: "confirmada",
      paymentStatus: "pago_total",
      channel: "airbnb",
      totalAmount: 950.5,
      paidAmount: 950.5,
      dailyRates: [{ date: ci1, rate: 316.83 }],
      charges: [{ id: "chg_1", label: "Taxa Limpeza", amount: 90 }],
      guestCount: 2,
      guestName: "Lucas Andrade",
      guestPhone: "22999110001",
      preCheckinCompleted: true,
      guests: [
        { index: 1, name: "Lucas Andrade", phone: "22999110001", hasCompletedCheckin: true },
        { index: 2, name: "Carla Andrade", phone: "22999110002", hasCompletedCheckin: false },
      ],
    };
    const res2 = {
      id: 5002,
      code: "RES-102-5002",
      flatId: 2,
      flatNumber: "102",
      checkinDate: ci2,
      checkoutDate: co2,
      status: "pre_reserva",
      paymentStatus: "pendente_pix",
      channel: "direto",
      totalAmount: 620,
      paidAmount: 100,
      dailyRates: [{ date: ci2, rate: 206.67 }],
      charges: [],
      guestCount: 1,
      guestName: "Mariana Lopes",
      guestPhone: "22999220002",
      guests: [{ index: 1, name: "Mariana Lopes", phone: "22999220002" }],
    };
    const res3 = {
      id: 5003,
      code: "RES-103-5003",
      flatId: 3,
      flatNumber: "103",
      checkinDate: ci3,
      checkoutDate: co3,
      status: "confirmada",
      paymentStatus: "pago_total",
      channel: "booking",
      totalAmount: 840,
      paidAmount: 840,
      dailyRates: [{ date: ci3, rate: 280 }],
      charges: [{ id: "chg_3", label: "Estacionamento", amount: 0 }],
      guestCount: 1,
      guestName: "Pedro Henrique",
      guestPhone: "22999330003",
      guests: [{ index: 1, name: "Pedro Henrique", phone: "22999330003" }],
    };
    db.reservations.push(res1, res2, res3);

    // 1A: Mesclar 2 reservas soltas -> cria novo PKG-
    const merged1 = mergeReservationsIntoPackage(
      db,
      {
        reservationIds: [5002, 5001],
        requesterInfo: {
          name: "Fernanda Gestora",
          phone: "22998001122",
          email: "fernanda@corp.com.br",
          type: "company",
          companyName: "Energia Norte Ltda",
        },
        actor: { name: "Admin Teste", role: "admin" },
      },
      { baseUrl: "https://corpflats.com.br" }
    );

    assert.equal(merged1.ok, true);
    assert.equal(merged1.createdNewPackage, true);
    assert.ok(isPackageCode(merged1.packageCode));
    assert.ok(merged1.requesterPortalToken.startsWith("REQ_"));
    assert.ok(merged1.requesterPortalPath.startsWith(`/solicitante/${merged1.packageCode}?t=`));
    assert.ok(!merged1.requesterPortalUrl.includes("/credenciamento/"));
    assert.deepEqual(merged1.mergedReservationIds, [5001, 5002], "Deve ordenar por checkinDate/flatNumber");
    assert.equal(res1.packageCode, merged1.packageCode);
    assert.equal(res2.packageCode, merged1.packageCode);
    assert.equal(res1.packageIndex, 1);
    assert.equal(res2.packageIndex, 2);
    assert.equal(res1.isPackagePrimary, true);
    assert.equal(res2.isPackagePrimary, false);
    assert.equal(res1.requesterPortalToken, res2.requesterPortalToken);
    assert.equal(res1.auditLogs[0].action, "PACKAGE_MERGED");
    assert.equal(res2.auditLogs[0].action, "PACKAGE_MERGED");

    // Preservação integral de finanças, canal e hóspedes
    assert.equal(res1.totalAmount, 950.5);
    assert.equal(res1.paidAmount, 950.5);
    assert.equal(res1.paymentStatus, "pago_total");
    assert.equal(res1.channel, "airbnb");
    assert.equal(res1.guestName, "Lucas Andrade");
    assert.equal(res1.preCheckinCompleted, true);
    assert.equal(res1.guests.length, 2);
    assert.equal(res1.charges.length, 1);
    assert.equal(res2.totalAmount, 620);
    assert.equal(res2.paidAmount, 100);
    assert.equal(res2.paymentStatus, "pendente_pix");
    assert.equal(res2.guestName, "Mariana Lopes");

    // 1B: Anexar 3ª reserva solta ao PKG- existente -> reaproveita PKG- e requesterPortalToken!
    const merged2 = mergeReservationsIntoPackage(
      db,
      {
        reservationIds: [5003],
        targetPackageCode: merged1.packageCode,
        actor: { name: "Admin Teste", role: "admin" },
      },
      { baseUrl: "https://corpflats.com.br" }
    );

    assert.equal(merged2.ok, true);
    assert.equal(merged2.createdNewPackage, false);
    assert.equal(merged2.packageCode, merged1.packageCode);
    assert.equal(merged2.requesterPortalToken, merged1.requesterPortalToken, "Token do pacote existente deve ser preservado");
    assert.deepEqual(merged2.mergedReservationIds, [5001, 5002, 5003]);
    assert.equal(res3.packageCode, merged1.packageCode);
    assert.equal(res3.packageIndex, 3);
    assert.equal(res3.packageActiveFlats, 3);
    assert.equal(res3.totalAmount, 840);
    assert.equal(res3.paidAmount, 840);
    assert.equal(res3.guestName, "Pedro Henrique");
  });

  it("rejeita merge com reservas canceladas/expiradas, menos de 2 ativas ou spanning 2 pacotes PKG- distintos", () => {
    const db = createIsolatedUnitDb();
    const ci = addDays(todayIso, 15);
    const co = addDays(todayIso, 17);
    db.reservations.push(
      { id: 6001, code: "RES-101-6001", flatNumber: "101", checkinDate: ci, checkoutDate: co, status: "confirmada" },
      { id: 6002, code: "RES-102-6002", flatNumber: "102", checkinDate: ci, checkoutDate: co, status: "cancelada" },
      { id: 6003, code: "RES-103-6003", flatNumber: "103", checkinDate: ci, checkoutDate: co, status: "confirmada", packageId: "PKG-111111", packageCode: "PKG-111111" },
      { id: 6004, code: "RES-104-6004", flatNumber: "104", checkinDate: ci, checkoutDate: co, status: "confirmada", packageId: "PKG-222222", packageCode: "PKG-222222" }
    );

    const errCancel = mergeReservationsIntoPackage(db, { reservationIds: [6001, 6002] });
    assert.equal(errCancel.ok, false);
    assert.equal(errCancel.status, 400);

    const errOne = mergeReservationsIntoPackage(db, { reservationIds: [6001] });
    assert.equal(errOne.ok, false);
    assert.equal(errOne.status, 400);

    const errTwoPkgs = mergeReservationsIntoPackage(db, { reservationIds: [6003, 6004] });
    assert.equal(errTwoPkgs.ok, false);
    assert.equal(errTwoPkgs.status, 400);
    assert.match(errTwoPkgs.error, /PKG-111111/);
    assert.match(errTwoPkgs.error, /PKG-222222/);
  });

  it("detachReservationFromPackage desvincula flat sem cancelar e dissolve automaticamente quando resta 1 flat", () => {
    const db = createIsolatedUnitDb();
    const ci = addDays(todayIso, 18);
    const co = addDays(todayIso, 20);
    db.reservations.push(
      { id: 7001, code: "RES-101-7001", flatId: 1, flatNumber: "101", checkinDate: ci, checkoutDate: co, status: "confirmada", paymentStatus: "pago_total", totalAmount: 500, paidAmount: 500, guestName: "Hóspede Um", guestPhone: "22999110011" },
      { id: 7002, code: "RES-102-7002", flatId: 2, flatNumber: "102", checkinDate: ci, checkoutDate: co, status: "confirmada", paymentStatus: "pago_total", totalAmount: 600, paidAmount: 600, guestName: "Hóspede Dois", guestPhone: "22999220022" },
      { id: 7003, code: "RES-103-7003", flatId: 3, flatNumber: "103", checkinDate: ci, checkoutDate: co, status: "confirmada", paymentStatus: "pago_total", totalAmount: 700, paidAmount: 700, guestName: "Hóspede Três", guestPhone: "22999330033" }
    );

    const merged = mergeReservationsIntoPackage(db, { reservationIds: [7001, 7002, 7003], requesterInfo: { name: "Gestor Teste", phone: "22998887766" } });
    assert.equal(merged.ok, true);
    const pkgCode = merged.packageCode;
    const origTok = merged.requesterPortalToken;

    // 1º desvínculo: 3 -> 2 flats (pacote continua existindo e reindexado)
    const det1 = detachReservationFromPackage(db, pkgCode, 7002);
    assert.equal(det1.ok, true);
    assert.equal(det1.dissolvedPackage, false);
    assert.equal(det1.remainingCount, 2);
    assert.equal(det1.detachedReservationId, 7002);
    assert.ok(det1.packageSummary);

    const r2 = db.reservations.find((r) => r.id === 7002);
    assert.equal(r2.status, "confirmada", "Desvincular nunca cancela a reserva");
    assert.equal(r2.totalAmount, 600);
    assert.equal(r2.paidAmount, 600);
    assert.equal(r2.guestName, "Hóspede Dois");
    assert.equal(r2.packageCode, undefined);
    assert.equal(r2.isPackageReservation, false);
    assert.equal(r2.requesterPortalToken, origTok, "Token preservado na reserva desvinculada");
    assert.equal(r2.auditLogs[0].action, "PACKAGE_ITEM_DETACHED");

    const siblingsAfter1 = getPackageReservations(db, pkgCode);
    assert.equal(siblingsAfter1.length, 2);
    assert.deepEqual(siblingsAfter1.map((r) => r.packageIndex), [1, 2]);

    // 2º desvínculo: 2 -> 1 flat (auto-dissolve o pacote da remanescente)
    const det2 = detachReservationFromPackage(db, pkgCode, 7003);
    assert.equal(det2.ok, true);
    assert.equal(det2.dissolvedPackage, true);
    assert.equal(det2.remainingCount, 1);
    assert.equal(det2.packageSummary, null);

    const r1 = db.reservations.find((r) => r.id === 7001);
    assert.equal(r1.status, "confirmada");
    assert.equal(r1.totalAmount, 500);
    assert.equal(r1.packageCode, undefined, "Pacote fantasma de 1 flat deve ser dissolvido");
    assert.equal(r1.isPackageReservation, false);
    assert.equal(r1.requesterPortalToken, origTok);

    const detMissing = detachReservationFromPackage(db, pkgCode, 9999);
    assert.equal(detMissing.ok, false);
    assert.equal(detMissing.status, 404);
  });
});

describe("2. Agrupamento Automático OTA (wbp/inbox.mjs)", () => {
  it("findOverlappingSamePersonOtaBookings casa mesma pessoa + mesmo canal + datas sobrepostas e rejeita semanas distintas/relay/canais diferentes", () => {
    const db = createIsolatedUnitDb();
    const d1 = addDays(todayIso, 20);
    const d4 = addDays(todayIso, 23);
    const d2 = addDays(todayIso, 21);
    const d5 = addDays(todayIso, 24);
    const nextWeekStart = addDays(todayIso, 30);
    const nextWeekEnd = addDays(todayIso, 33);

    db.reservations.push(
      {
        id: 8001,
        code: "RES-101-8001",
        channel: "airbnb",
        status: "confirmada",
        checkinDate: d1,
        checkoutDate: d4,
        guestName: "João Paulo Mendes",
        guestPhone: "+55 (22) 99944-5566",
        guestEmail: "joao.mendes@gmail.com",
      },
      {
        id: 8002,
        code: "RES-102-8002",
        channel: "booking",
        status: "confirmada",
        checkinDate: d1,
        checkoutDate: d4,
        guestName: "João Paulo Mendes",
        guestPhone: "22999445566",
        guestEmail: "joao.mendes@gmail.com",
      },
      {
        id: 8003,
        code: "RES-103-8003",
        channel: "airbnb",
        status: "cancelada",
        checkinDate: d1,
        checkoutDate: d4,
        guestName: "João Paulo Mendes",
        guestPhone: "22999445566",
      },
      {
        id: 8004,
        code: "RES-104-8004",
        channel: "airbnb",
        status: "confirmada",
        checkinDate: d1,
        checkoutDate: d4,
        guestName: "Hóspede OTA",
        guestEmail: "abc123@guest.airbnb.com",
      }
    );

    // Match por telefone no mesmo canal (airbnb) + datas sobrepostas (d2..d5 sobrepõe d1..d4)
    const byPhone = findOverlappingSamePersonOtaBookings(db, {
      channel: "airbnb",
      checkinDate: d2,
      checkoutDate: d5,
      guestName: "Outro Nome",
      guestPhone: "22999445566",
    });
    assert.deepEqual(byPhone.map((r) => r.id), [8001]);

    // Match por nome normalizado sem acento (>= 2 palavras)
    const byName = findOverlappingSamePersonOtaBookings(db, {
      channel: "airbnb",
      checkinDate: d2,
      checkoutDate: d5,
      guestName: "joao paulo mendes",
      guestPhone: "",
    });
    assert.deepEqual(byName.map((r) => r.id), [8001]);

    // Match por e-mail real
    const byEmail = findOverlappingSamePersonOtaBookings(db, {
      channel: "airbnb",
      checkinDate: d2,
      checkoutDate: d5,
      guestName: "Outro Nome",
      guestEmail: "JOAO.MENDES@GMAIL.COM",
    });
    assert.deepEqual(byEmail.map((r) => r.id), [8001]);

    // NÃO casa e-mail relay OTA nem nome placeholder
    const relayOnly = findOverlappingSamePersonOtaBookings(db, {
      channel: "airbnb",
      checkinDate: d2,
      checkoutDate: d5,
      guestName: "Hóspede OTA",
      guestEmail: "abc123@guest.airbnb.com",
    });
    assert.equal(relayOnly.length, 0);

    // NÃO casa semana futura não-sobreposta
    const futureWeek = findOverlappingSamePersonOtaBookings(db, {
      channel: "airbnb",
      checkinDate: nextWeekStart,
      checkoutDate: nextWeekEnd,
      guestName: "João Paulo Mendes",
      guestPhone: "22999445566",
      guestEmail: "joao.mendes@gmail.com",
    });
    assert.equal(futureWeek.length, 0);

    // NÃO casa back-to-back (checkoutA === checkinB -> 0 noites em comum)
    const backToBack = findOverlappingSamePersonOtaBookings(db, {
      channel: "airbnb",
      checkinDate: d4,
      checkoutDate: addDays(todayIso, 26),
      guestName: "João Paulo Mendes",
      guestPhone: "22999445566",
    });
    assert.equal(backToBack.length, 0);
  });

  it("processIncomingOTA auto-agrupa 2 reservas Airbnb separadas da mesma pessoa em datas sobrepostas -> PKG- + /solicitante/ e NÃO agrupa semana futura", async () => {
    const db = createIsolatedUnitDb();
    const ci1 = addDays(todayIso, 25);
    const co1 = addDays(todayIso, 28);
    const ci2 = addDays(todayIso, 26);
    const co2 = addDays(todayIso, 29);
    const ciFuture = addDays(todayIso, 40);
    const coFuture = addDays(todayIso, 43);

    const channexSentMessages = [];
    const packageDispatches = [];
    const standaloneDispatches = [];

    const mockChannexClient = {
      sendBookingMessage: async (bookingId, text) => {
        channexSentMessages.push({ bookingId, text });
        return { ok: true, id: `chx_msg_${channexSentMessages.length}` };
      },
    };
    const mockAlertsManager = {
      sendEmail: () => {},
      triggerAlert: () => {},
      createAlert: () => {},
    };
    const commonOpts = {
      db,
      baseUrl: "https://corpflats.com.br",
      forceAcceptUnmapped: true,
      channexClient: mockChannexClient,
      alertsManager: mockAlertsManager,
      saveDatabase: () => {},
      dispatchPackagePreReservationCreated: async (_db, pkgCode, baseUrl) => {
        packageDispatches.push({ pkgCode, baseUrl });
        return { sentWhatsapp: true };
      },
      triggerImmediateWhatsApp: async (_db, _save, evt, res) => {
        standaloneDispatches.push({ evt, resCode: res?.code, resId: res?.id });
        return { sent: true };
      },
    };

    const makeAirbnbPayload = ({ bookingId, otaCode, arrival, departure, guestName = "Maria Clara Silva", phone = "+5522999771122", email = "maria.clara@empresa.com.br", amount = "600.00" }) => ({
      provider: "channex",
      event: "booking_new",
      payload: {
        id: bookingId,
        booking_id: bookingId,
        revision_id: `rev_${bookingId}`,
        ota_name: "Airbnb",
        ota_reservation_code: otaCode,
        status: "new",
        arrival_date: arrival,
        departure_date: departure,
        currency: "BRL",
        amount,
        customer: {
          name: guestName.split(" ")[0],
          surname: guestName.split(" ").slice(1).join(" "),
          phone,
          mail: email,
        },
        rooms: [
          {
            room_type_id: "rt_exec",
            rate_plan_id: "rp_std",
            checkin_date: arrival,
            checkout_date: departure,
            amount,
            occupancy: { adults: 2, children: 0, infants: 0 },
          },
        ],
      },
    });

    // Reserva #1 (solta)
    const out1 = await processIncomingOTA(
      makeAirbnbPayload({ bookingId: "11111111-1111-4111-8111-111111111111", otaCode: "HM-AIR-001", arrival: ci1, departure: co1 }),
      commonOpts
    );
    assert.equal(out1.success, true);
    assert.equal(out1.autoGroupedIntoPackage, undefined);
    assert.equal(db.reservations.length, 1);

    // Simula pré-check-in já preenchido na Reserva #1 com outro hóspede -> deve ser preservado 100% ao agrupar!
    const firstRes = db.reservations[0];
    firstRes.preCheckinCompleted = true;
    firstRes.guestName = "Rafael Hóspede Confirmado";
    firstRes.guestPhone = "22999118877";

    // Reserva #2 (mesma pessoa Maria Clara Silva, datas sobrepostas!)
    const out2 = await processIncomingOTA(
      makeAirbnbPayload({ bookingId: "22222222-2222-4222-8222-222222222222", otaCode: "HM-AIR-002", arrival: ci2, departure: co2 }),
      commonOpts
    );
    // Aguarda microtasks/promises de disparo assíncrono em processIncomingOTA
    await new Promise((r) => setTimeout(r, 30));

    assert.equal(out2.success, true);
    assert.equal(out2.autoGroupedIntoPackage, true, "Deve auto-agrupar em pacote PKG-");
    assert.ok(isPackageCode(out2.packageCode));
    assert.ok(out2.requesterPortalToken && out2.requesterPortalToken.length >= 16);
    assert.ok(out2.packagePortalUrl.includes(`/solicitante/${out2.packageCode}?t=${out2.requesterPortalToken}#hospedes`));
    assert.ok(!out2.packagePortalUrl.includes("/credenciamento/"));

    const pkgItems = getPackageReservations(db, out2.packageCode);
    assert.equal(pkgItems.length, 2);
    assert.equal(firstRes.packageCode, out2.packageCode);
    assert.equal(firstRes.guestName, "Rafael Hóspede Confirmado", "Hóspede com pré-check-in concluído deve ser preservado 100%");
    assert.equal(firstRes.preCheckinCompleted, true);
    assert.equal(firstRes.requesterName, "Maria Clara Silva");

    const secondRes = db.reservations.find((r) => r.id !== firstRes.id);
    assert.equal(secondRes.packageCode, out2.packageCode);
    assert.equal(secondRes.guestPending, true);
    assert.equal(secondRes.informGuestsLater, true);
    assert.equal(secondRes.guestName, "A Definir (Aguardando Solicitante)");
    assert.equal(secondRes.guests.length, 2, "Slots de hóspedes inicializados conforme guestCount=2");

    // Disparo consolidado chamado e disparo avulso SUPRIMIDO para Reserva #2
    assert.equal(packageDispatches.length, 1);
    assert.equal(packageDispatches[0].pkgCode, out2.packageCode);
    assert.equal(
      standaloneDispatches.filter((d) => d.resId === secondRes.id).length,
      0,
      "Reserva #2 recém-agrupada não deve disparar reservation_created individual"
    );

    // Mensagem no chat OTA da Reserva #2 deve trazer o link /solicitante/PKG-...
    const chatMsg2 = channexSentMessages.find((m) => m.bookingId === "22222222-2222-4222-8222-222222222222");
    assert.ok(chatMsg2, "Deve enviar boas-vindas no chat da OTA");
    assert.ok(chatMsg2.text.includes(`/solicitante/${out2.packageCode}?t=${out2.requesterPortalToken}#hospedes`));
    assert.ok(!chatMsg2.text.includes("/credenciamento/"));
    assert.ok(!/ve[ií]culo|nfs-?e/i.test(chatMsg2.text), "Mensagem multi-flat OTA simplificada não menciona veículos/NFS-e");

    // Reserva #3 (mesma pessoa Maria Clara Silva, mas SEMANA FUTURA não-sobreposta -> NÃO deve agrupar!)
    const out3 = await processIncomingOTA(
      makeAirbnbPayload({ bookingId: "33333333-3333-4333-8333-333333333333", otaCode: "HM-AIR-003", arrival: ciFuture, departure: coFuture }),
      commonOpts
    );
    await new Promise((r) => setTimeout(r, 30));

    assert.equal(out3.success, true);
    assert.ok(!out3.autoGroupedIntoPackage, "Reserva em semana futura NÃO pode ser agrupada no pacote anterior");
    assert.equal(out3.packageCode, undefined);
    assert.equal(getPackageReservations(db, out2.packageCode).length, 2, "Pacote anterior permanece com exatamente 2 flats");
  });
});

describe("3. Unificação de URLs /solicitante/ (zero /credenciamento/ gerado)", () => {
  before(() => installExternalNetworkGuard());
  after(() => restoreExternalNetworkGuard());

  it("computePackageSummary, registerAndNotifyInvalidGuestPhone, buildOtaWelcomeChatMessage, zapi-service e mail-service emitem somente /solicitante/", async () => {
    const db = createIsolatedUnitDb();
    const ci = addDays(todayIso, 8);
    const co = addDays(todayIso, 10);

    const r1 = {
      id: 9101,
      code: "RES-101-9101",
      b2bReservationNumber: "B2B-9101",
      packageId: "PKG-889900",
      packageCode: "PKG-889900",
      packageIndex: 1,
      packageTotalFlats: 2,
      packageActiveFlats: 2,
      isPackagePrimary: true,
      requesterPortalToken: "REQ_UNIFIED_TOKEN_889900",
      flatId: 1,
      flatNumber: "101",
      checkinDate: ci,
      checkoutDate: co,
      status: "confirmada",
      paymentStatus: "pago_total",
      totalAmount: 500,
      paidAmount: 500,
      requesterName: "Patrícia Agência",
      requesterPhone: "22998112233",
      requesterEmail: "patricia@agencia.com.br",
      requesterType: "agency",
      agencyName: "Agência Viagens RJ",
      guestName: "A Definir",
      guestPhone: "",
      informGuestsLater: true,
      guestPending: true,
      channel: "booking",
    };
    const r2 = {
      ...r1,
      id: 9102,
      code: "RES-102-9102",
      b2bReservationNumber: "B2B-9102",
      packageIndex: 2,
      isPackagePrimary: false,
      flatId: 2,
      flatNumber: "102",
    };
    const rStandaloneA = {
      id: 9103,
      code: "RES-103-9103",
      b2bReservationNumber: "B2B-9103",
      requesterPortalToken: "REQ_STANDALONE_9103",
      flatId: 3,
      flatNumber: "103",
      checkinDate: ci,
      checkoutDate: co,
      status: "confirmada",
      paymentStatus: "faturado",
      totalAmount: 420,
      paidAmount: 0,
      requesterName: "Ricardo Comprador",
      requesterPhone: "22998223344",
      requesterEmail: "ricardo@empresa.com.br",
      requesterType: "company",
      companyName: "Empresa Beta",
      guestName: "A Definir",
      guestPhone: "",
      guestPending: true,
    };
    const rStandaloneB = {
      ...rStandaloneA,
      id: 9104,
      code: "RES-104-9104",
      b2bReservationNumber: "B2B-9104",
      requesterPortalToken: "REQ_STANDALONE_9104",
      flatId: 4,
      flatNumber: "104",
    };
    db.reservations.push(r1, r2, rStandaloneA, rStandaloneB);

    // 3A. computePackageSummary
    const summary = computePackageSummary(db, "PKG-889900", { baseUrl: "https://corpflats.com.br" });
    assert.equal(summary.batchCredentialPath, "/solicitante/PKG-889900?t=REQ_UNIFIED_TOKEN_889900#hospedes");
    assert.equal(summary.batchCredentialUrl, "https://corpflats.com.br/solicitante/PKG-889900?t=REQ_UNIFIED_TOKEN_889900#hospedes");
    assert.ok(!summary.batchCredentialUrl.includes("/credenciamento/"));

    // 3B. registerAndNotifyInvalidGuestPhone (pacote + avulsa)
    const invalidButtons = [];
    await registerAndNotifyInvalidGuestPhone(
      db,
      r1,
      { index: 1, name: "Carlos Teste", phone: "22900000000" },
      {
        baseUrl: "https://corpflats.com.br",
        sendZapiMessage: async (_cfg, p) => {
          invalidButtons.push(...(p.buttons || []));
          return { success: true };
        },
      }
    );
    await registerAndNotifyInvalidGuestPhone(
      db,
      rStandaloneA,
      { index: 1, name: "Carlos Teste", phone: "22900000000" },
      {
        baseUrl: "https://corpflats.com.br",
        sendZapiMessage: async (_cfg, p) => {
          invalidButtons.push(...(p.buttons || []));
          return { success: true };
        },
      }
    );
    assert.equal(invalidButtons.length, 2);
    assert.equal(invalidButtons[0].url, "https://corpflats.com.br/solicitante/PKG-889900?t=REQ_UNIFIED_TOKEN_889900#hospedes");
    assert.equal(invalidButtons[1].url, "https://corpflats.com.br/solicitante/RES-103-9103?t=REQ_STANDALONE_9103#hospedes");

    // 3C. buildOtaWelcomeChatMessage
    const otaChat = buildOtaWelcomeChatMessage([r1, r2], { baseUrl: "https://corpflats.com.br" });
    assert.ok(otaChat.includes("https://corpflats.com.br/solicitante/PKG-889900?t=REQ_UNIFIED_TOKEN_889900#hospedes"));
    assert.ok(!otaChat.includes("/credenciamento/"));
    assert.ok(!/ve[ií]culo|nfs-?e/i.test(otaChat));

    // 3D. zapi-service: {{link_credenciamento_agencia}}, dispatchRequesterGuestCredentialRequest, dispatchBatchRequesterGuestCredentialRequest
    const tagPkg = resolveWhatsAppTags("{{link_credenciamento_agencia}}", r1, db, "https://corpflats.com.br");
    assert.equal(tagPkg, "https://corpflats.com.br/solicitante/PKG-889900?t=REQ_UNIFIED_TOKEN_889900#hospedes");
    const tagStandalone = resolveWhatsAppTags("{{link_credenciamento_agencia}}", rStandaloneA, db, "https://corpflats.com.br");
    assert.equal(tagStandalone, "https://corpflats.com.br/solicitante/RES-103-9103?t=REQ_STANDALONE_9103#hospedes");

    await dispatchRequesterGuestCredentialRequest(db, () => {}, r1, {
      baseUrl: "https://corpflats.com.br",
      isReminder: true,
      reminderKind: "d_minus_1",
      stageKey: "test_pkg_rem",
    });
    const histPkg = db.whatsappHistory.find((h) => h.triggerEvent === "b2b_agency_credential_test_pkg_rem");
    assert.ok(histPkg?.buttons?.[0]?.url, "Lembrete pacote deve registrar botão com URL");
    assert.equal(histPkg.buttons[0].url, "https://corpflats.com.br/solicitante/PKG-889900?t=REQ_UNIFIED_TOKEN_889900#hospedes");

    await dispatchBatchRequesterGuestCredentialRequest(
      db,
      () => {},
      [{ reservation: r1 }, { reservation: r2 }],
      { baseUrl: "https://corpflats.com.br" }
    );
    const histBatchPkg = db.whatsappHistory.find((h) => h.reservationCode === "RES-101-9101" && h.buttons?.[0]?.id === "btn_b2b_cred_batch");
    assert.equal(histBatchPkg?.buttons?.[0]?.url, "https://corpflats.com.br/solicitante/PKG-889900?t=REQ_UNIFIED_TOKEN_889900#hospedes");

    await dispatchBatchRequesterGuestCredentialRequest(
      db,
      () => {},
      [{ reservation: rStandaloneA }, { reservation: rStandaloneB }],
      { baseUrl: "https://corpflats.com.br" }
    );
    const histBatchStandalone = db.whatsappHistory.find((h) => h.reservationCode === "RES-103-9103" && h.buttons?.[0]?.id === "btn_b2b_cred_batch");
    assert.equal(
      histBatchStandalone?.buttons?.[0]?.url,
      "https://corpflats.com.br/solicitante/RES-103-9103?codes=RES-103-9103%2CRES-104-9104"
    );

    // 3E. mail-service: renderB2bAgencyCredentialRequestEmail & renderB2bAgencyBatchCredentialRequestEmail
    const mailSinglePkg = renderB2bAgencyCredentialRequestEmail({
      reservation: r1,
      baseUrl: "https://corpflats.com.br",
      db,
    });
    assert.ok(mailSinglePkg.html.includes("/solicitante/PKG-889900?t=REQ_UNIFIED_TOKEN_889900#hospedes"));
    assert.ok(mailSinglePkg.bodyText.includes("/solicitante/PKG-889900?t=REQ_UNIFIED_TOKEN_889900#hospedes"));
    assert.ok(!mailSinglePkg.html.includes("/credenciamento/"));
    assert.ok(!mailSinglePkg.bodyText.includes("/credenciamento/"));

    const mailBatchPkg = renderB2bAgencyBatchCredentialRequestEmail({
      items: [{ reservation: r1 }, { reservation: r2 }],
      baseUrl: "https://corpflats.com.br",
      db,
    });
    assert.ok(mailBatchPkg.html.includes("/solicitante/PKG-889900?t=REQ_UNIFIED_TOKEN_889900#hospedes"));
    assert.ok(mailBatchPkg.bodyText.includes("/solicitante/PKG-889900?t=REQ_UNIFIED_TOKEN_889900#hospedes"));
    assert.ok(!mailBatchPkg.html.includes("/credenciamento/"));
    assert.ok(!mailBatchPkg.bodyText.includes("/credenciamento/"));

    const mailBatchStandalone = renderB2bAgencyBatchCredentialRequestEmail({
      items: [{ reservation: rStandaloneA }, { reservation: rStandaloneB }],
      baseUrl: "https://corpflats.com.br",
      db,
    });
    assert.ok(mailBatchStandalone.html.includes("/solicitante/RES-103-9103?codes="));
    assert.ok(mailBatchStandalone.bodyText.includes("/solicitante/RES-103-9103?codes="));
    assert.ok(!mailBatchStandalone.html.includes("/credenciamento/"));
    assert.ok(!mailBatchStandalone.bodyText.includes("/credenciamento/"));
  });
});

describe("4. Live HTTP (demo-server.mjs) — 2-Tier Requester Portal, Edição Inline/CRM-Safe & Merge/Detach API", () => {
  let server;
  let baseUrl;
  let db;
  let resolveSpaOpenGraphMetadata;
  let savedZapiConfig;
  const createdResIds = [];
  const createdGuestPhones = new Set();

  async function reqJson(urlPath, { method = "GET", headers = {}, body = undefined } = {}) {
    const res = await fetch(`${baseUrl}${urlPath}`, {
      method,
      headers: {
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
        ...headers,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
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

  before(async () => {
    installExternalNetworkGuard();
    const mod = await import("../artifacts/api-server/demo-server.mjs");
    db = mod.db;
    resolveSpaOpenGraphMetadata = mod.resolveSpaOpenGraphMetadata;
    savedZapiConfig = db.zapiConfig ? { ...db.zapiConfig } : null;
    db.zapiConfig = { instanceId: "", token: "", clientToken: "", testModeOnly: true };
    server = mod.httpServer.listen(0);
    await new Promise((resolve) => server.once("listening", resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    if (db) {
      if (createdResIds.length > 0 && Array.isArray(db.reservations)) {
        const idSet = new Set(createdResIds);
        db.reservations = db.reservations.filter((r) => !idSet.has(r.id));
      }
      if (createdGuestPhones.size > 0 && Array.isArray(db.guests)) {
        db.guests = db.guests.filter((g) => !createdGuestPhones.has(String(g?.phone || "").replace(/\D/g, "")));
      }
      if (savedZapiConfig) db.zapiConfig = savedZapiConfig;
    }
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
    try {
      if (fs.existsSync(isolatedTempDbFile)) fs.unlinkSync(isolatedTempDbFile);
    } catch (_) {}
    restoreExternalNetworkGuard();
  });

  it("4A. GET /api/pms/requester-portal/:code (2-tier security: full com ?t= vs guests_only sem ?t= com ZERO dados financeiros) + batch ?codes=", async () => {
    const ci = addDays(todayIso, 12);
    const co = addDays(todayIso, 15);
    const pkgCode = "PKG-T24001";
    const tok = "REQ_TIER2_SECRET_TOKEN_9988";

    const f1 = {
      id: 984001,
      code: "RES-101-984001",
      b2bReservationNumber: "B2B-984001",
      packageId: pkgCode,
      packageCode: pkgCode,
      packageIndex: 1,
      packageTotalFlats: 2,
      packageActiveFlats: 2,
      isPackagePrimary: true,
      requesterPortalToken: tok,
      flatId: 1,
      flatNumber: "101",
      checkinDate: ci,
      checkoutDate: co,
      status: "confirmada",
      paymentStatus: "pago_total",
      totalAmount: 1450.75,
      paidAmount: 1450.75,
      pixCopiaECola: "00020126360014BR.GOV.BCB.PIX_SECRET_PAYLOAD_145075",
      mpInitPoint: "https://mp.secret/pay/984001",
      requesterName: "Beatriz Diretora",
      requesterPhone: "22997776655",
      requesterEmail: "beatriz.secret@corp.com.br",
      requesterDocument: "12345678909",
      requesterInfo: {
        name: "Beatriz Diretora",
        whatsapp: "22997776655",
        email: "beatriz.secret@corp.com.br",
        cpf: "12345678909",
      },
      requesterType: "company",
      companyName: "Petroleo Delta SA",
      guestCount: 2,
      guestName: "A Definir",
      guestPhone: "",
      informGuestsLater: true,
      guestPending: true,
      guest2InformLater: true,
      guests: [],
    };
    const f2 = {
      ...f1,
      id: 984002,
      code: "RES-102-984002",
      b2bReservationNumber: "B2B-984002",
      packageIndex: 2,
      isPackagePrimary: false,
      flatId: 2,
      flatNumber: "102",
      totalAmount: 890,
      paidAmount: 890,
      guestCount: 1,
    };
    createdResIds.push(f1.id, f2.id);
    db.reservations.push(f1, f2);

    // Tier 1: com token válido -> accessScope: "full"
    const fullRes = await reqJson(`/api/pms/requester-portal/${pkgCode}?t=${tok}`, {
      headers: { "x-enforce-auth": "true" },
    });
    assert.equal(fullRes.status, 200);
    assert.equal(fullRes.data.success, true);
    assert.equal(fullRes.data.accessScope, "full");
    assert.equal(fullRes.data.requesterPortalToken, tok);
    assert.equal(fullRes.data.requester.phone, "22997776655");
    assert.ok(fullRes.data.packageSummary.totalAmount > 2000);
    assert.equal(fullRes.data.items.length, 2);
    assert.equal(fullRes.data.items[0].b2bReservationNumber, "B2B-984001");
    assert.equal(fullRes.data.items[0].guest2InformLater, true);

    // Tier 2: SEM token -> 200 OK com accessScope: "guests_only" e ZERO campos financeiros ou PII do solicitante!
    const guestOnlyRes = await reqJson(`/api/pms/requester-portal/${pkgCode}`, {
      headers: { "x-enforce-auth": "true" },
    });
    assert.equal(guestOnlyRes.status, 200, "Sem token deve retornar 200 guests_only (não 403)");
    assert.equal(guestOnlyRes.data.success, true);
    assert.equal(guestOnlyRes.data.accessScope, "guests_only");
    assert.equal(guestOnlyRes.data.requesterPortalToken, null);
    assert.equal(guestOnlyRes.data.requester.phone, "");
    assert.equal(guestOnlyRes.data.requester.email, "");
    assert.equal(guestOnlyRes.data.requester.document, "");
    assert.deepEqual(guestOnlyRes.data.nfseInvoices, []);
    assert.deepEqual(guestOnlyRes.data.boletos, []);
    assert.deepEqual(guestOnlyRes.data.preBoletos, []);
    assert.equal(guestOnlyRes.data.financialHubUrl, null);
    assert.equal(guestOnlyRes.data.items.length, 2);

    const serializedTier2 = JSON.stringify(guestOnlyRes.data);
    assert.ok(!serializedTier2.includes("totalAmount"), "guests_only NUNCA pode expor totalAmount");
    assert.ok(!serializedTier2.includes("paidAmount"), "guests_only NUNCA pode expor paidAmount");
    assert.ok(!serializedTier2.includes("pendingAmount"), "guests_only NUNCA pode expor pendingAmount");
    assert.ok(!serializedTier2.includes("pixCopiaECola"), "guests_only NUNCA pode expor pixCopiaECola");
    assert.ok(!serializedTier2.includes("cardTotalAmount"), "guests_only NUNCA pode expor cardTotalAmount");
    assert.ok(!serializedTier2.includes("mpInitPoint"), "guests_only NUNCA pode expor mpInitPoint");
    assert.ok(!serializedTier2.includes(tok), "guests_only NUNCA pode vazar requesterPortalToken");
    assert.ok(!serializedTier2.includes("22997776655"), "guests_only NUNCA pode vazar telefone do solicitante");
    assert.ok(!serializedTier2.includes("beatriz.secret@corp.com.br"), "guests_only NUNCA pode vazar email do solicitante");
    assert.ok(!serializedTier2.includes("1450.75"), "guests_only NUNCA pode vazar valores monetários");

    // Batch sem token via /api/pms/requester-portal-batch?codes=...
    const batchRes = await reqJson(`/api/pms/requester-portal-batch?codes=${f1.code},${f2.code}`, {
      headers: { "x-enforce-auth": "true" },
    });
    assert.equal(batchRes.status, 200);
    assert.equal(batchRes.data.accessScope, "guests_only");
    assert.equal(batchRes.data.isBatch, true);
    assert.equal(batchRes.data.items.length, 2);
    assert.ok(!JSON.stringify(batchRes.data).includes("totalAmount"));

    // OpenGraph unificado para /credenciamento e /solicitante
    const ogCred = resolveSpaOpenGraphMetadata(
      { path: `/credenciamento/${f1.code}`, originalUrl: `/credenciamento/${f1.code}`, query: {} },
      db
    );
    const ogSol = resolveSpaOpenGraphMetadata(
      { path: `/solicitante/${pkgCode}`, originalUrl: `/solicitante/${pkgCode}?t=${tok}`, query: { t: tok } },
      db
    );
    assert.ok(ogCred.title.includes("Portal do Solicitante"));
    assert.ok(ogSol.title.includes("Portal do Solicitante"));
  });

  it("4B. POST /api/pms/agency-guest-credential/:code — salvamento parcial Hóspede 1 (Hóspede 2 vazio), requesterIsGuest1 no Flat 2, e troca de telefone preservando CRM anterior", async () => {
    const ci = addDays(todayIso, 14);
    const co = addDays(todayIso, 17);
    const pkgCode = "PKG-T24002";

    const flat1 = {
      id: 984011,
      code: "RES-201-984011",
      packageId: pkgCode,
      packageCode: pkgCode,
      packageIndex: 1,
      packageTotalFlats: 2,
      packageActiveFlats: 2,
      isPackagePrimary: true,
      requesterPortalToken: "REQ_EDIT_TEST_984011",
      flatId: 1,
      flatNumber: "101",
      checkinDate: ci,
      checkoutDate: co,
      status: "confirmada",
      paymentStatus: "pago_total",
      totalAmount: 700,
      paidAmount: 700,
      requesterName: "Eduardo Solicitante",
      requesterPhone: "22997001122",
      requesterEmail: "eduardo@empresa.com.br",
      requesterInfo: { name: "Eduardo Solicitante", whatsapp: "22997001122", email: "eduardo@empresa.com.br" },
      guestCount: 2,
      guestName: "A Definir",
      guestPhone: "",
      informGuestsLater: true,
      guestPending: true,
      guests: [],
    };
    const flat2 = {
      ...flat1,
      id: 984012,
      code: "RES-202-984012",
      packageIndex: 2,
      isPackagePrimary: false,
      flatId: 2,
      flatNumber: "102",
      guestCount: 1,
    };
    createdResIds.push(flat1.id, flat2.id);
    createdGuestPhones.add("22997001122");
    createdGuestPhones.add("22999441101");
    createdGuestPhones.add("22999442202");
    // Pré-cadastra Ana Beatriz Costa como perfil CRM real para garantir que trocar o hóspede do Flat 1 nunca sobrescreva seu cadastro
    const seededAnaId = (db.guests || []).reduce((m, g) => Math.max(m, Number(g?.id) || 0), 900000) + 1;
    db.guests.push({
      id: seededAnaId,
      guestCode: `HOSP-${String(seededAnaId).padStart(5, "0")}`,
      name: "Ana Beatriz Costa",
      fullName: "Ana Beatriz Costa",
      phone: "22999441101",
      whatsapp: "22999441101",
      createdManually: true,
    });
    db.reservations.push(flat1, flat2);

    // 1) Salvamento parcial no Flat 1 (2 hóspedes): preenche apenas Hóspede 1 e deixa Hóspede 2 vazio sem precisar passar guest2InformLater!
    const partialSave = await reqJson(`/api/pms/agency-guest-credential/${flat1.code}`, {
      method: "POST",
      body: {
        guestName: "Ana Beatriz Costa",
        guestPhone: "22999441101",
        guest2Name: "",
        guest2Phone: "",
      },
    });
    assert.equal(partialSave.status, 200, `Esperado 200 no salvamento parcial, recebido ${partialSave.status}: ${JSON.stringify(partialSave.data)}`);
    assert.equal(partialSave.data.ok, true);
    assert.equal(partialSave.data.guest2Pending, true);
    assert.equal(partialSave.data.reservation.guestName, "Ana Beatriz Costa");
    assert.equal(partialSave.data.reservation.guest2InformLater, true);
    assert.ok(partialSave.data.changedPhoneGuestIndices.includes(1));

    const crmAnaId = flat1.guestId;
    assert.ok(crmAnaId, "CRM deve registrar Ana Beatriz Costa");
    const crmAnaBefore = db.guests.find((g) => Number(g.id) === Number(crmAnaId));
    assert.ok(crmAnaBefore);
    assert.equal(crmAnaBefore.name, "Ana Beatriz Costa");

    // 1b) Se preencher só Nome do Hóspede 2 sem telefone -> deve rejeitar com 400
    const halfGuest2 = await reqJson(`/api/pms/agency-guest-credential/${flat1.code}`, {
      method: "POST",
      body: {
        guestName: "Ana Beatriz Costa",
        guestPhone: "22999441101",
        guest2Name: "Paulo Sem Telefone",
        guest2Phone: "",
      },
    });
    assert.equal(halfGuest2.status, 400);
    assert.equal(halfGuest2.data.missingGuest2Phone, true);

    // 2) requesterIsGuest1: true permitido no Flat 2 (packageIndex === 2)!
    const reqSelfFlat2 = await reqJson(`/api/pms/requester-portal/${flat2.code}/guests`, {
      method: "POST",
      body: {
        requesterIsGuest1: true,
      },
    });
    assert.equal(reqSelfFlat2.status, 200, `Esperado 200 para requesterIsGuest1 no Flat 2: ${JSON.stringify(reqSelfFlat2.data)}`);
    assert.equal(reqSelfFlat2.data.ok, true);
    assert.equal(reqSelfFlat2.data.reservation.requesterIsGuest1, true);
    assert.equal(reqSelfFlat2.data.reservation.guestName, "Eduardo Solicitante");
    assert.match(reqSelfFlat2.data.reservation.guestPhone, /22997001122/);

    // 2b) Tentar marcar requesterIsGuest1 no Flat 1 também (mesmas datas sobrepostas) deve ser bloqueado!
    const dupReqFlat1 = await reqJson(`/api/pms/agency-guest-credential/${flat1.code}`, {
      method: "POST",
      body: {
        requesterIsGuest1: true,
      },
    });
    assert.equal(dupReqFlat1.status, 400, "Não deve permitir mesmo solicitante em 2 flats sobrepostos");

    // 3) Troca de hóspede/telefone no Flat 1 para outra pessoa -> cria novo CRM SEM corromper cadastro de Ana Beatriz Costa!
    const swapSave = await reqJson(`/api/pms/agency-guest-credential/${flat1.code}`, {
      method: "POST",
      body: {
        guestName: "Marcos Paulo Ferreira",
        guestPhone: "22999442202",
        guest2Name: "",
        guest2Phone: "",
      },
    });
    assert.equal(swapSave.status, 200, `Esperado 200 na troca de hóspede: ${JSON.stringify(swapSave.data)}`);
    assert.equal(swapSave.data.reservation.guestName, "Marcos Paulo Ferreira");
    assert.ok(swapSave.data.changedPhoneGuestIndices.includes(1));

    const crmAnaAfter = db.guests.find((g) => Number(g.id) === Number(crmAnaId));
    assert.ok(crmAnaAfter, "Registro CRM antigo deve continuar existindo");
    assert.equal(crmAnaAfter.name, "Ana Beatriz Costa", "Nome do hóspede anterior no CRM NUNCA pode ser sobrescrito");
    assert.match(String(crmAnaAfter.phone || ""), /22999441101/, "Telefone do hóspede anterior no CRM deve ficar intacto");
    assert.notEqual(Number(flat1.guestId), Number(crmAnaId), "Flat 1 deve vincular ao novo registro CRM do novo hóspede");
  });

  it("4C. POST /api/pms/packages/merge e POST /api/pms/packages/:pkg/detach/:id (auth + HTTP roundtrip)", async () => {
    const ci = addDays(todayIso, 30);
    const co = addDays(todayIso, 32);
    const s1 = {
      id: 984021,
      code: "RES-301-984021",
      flatId: 1,
      flatNumber: "101",
      checkinDate: ci,
      checkoutDate: co,
      status: "confirmada",
      paymentStatus: "pago_total",
      totalAmount: 480,
      paidAmount: 480,
      guestName: "Juliana Lima",
      guestPhone: "22999660001",
    };
    const s2 = {
      id: 984022,
      code: "RES-302-984022",
      flatId: 2,
      flatNumber: "102",
      checkinDate: ci,
      checkoutDate: co,
      status: "confirmada",
      paymentStatus: "pago_total",
      totalAmount: 520,
      paidAmount: 520,
      guestName: "Renato Souza",
      guestPhone: "22999660002",
    };
    createdResIds.push(s1.id, s2.id);
    db.reservations.push(s1, s2);

    // Sem sessão staff (auth enforced) -> 403
    const unauth = await reqJson("/api/pms/packages/merge", {
      method: "POST",
      headers: { "x-enforce-auth": "true" },
      body: { reservationIds: [s1.id, s2.id] },
    });
    assert.equal(unauth.status, 403);

    // Com permissão staff (test runner) -> merge 200
    const merged = await reqJson("/api/pms/packages/merge", {
      method: "POST",
      body: {
        reservationIds: [s1.id, s2.id],
        requesterInfo: { name: "Juliana Lima", phone: "22999660001" },
        sendWhatsApp: false,
      },
    });
    assert.equal(merged.status, 200);
    assert.equal(merged.data.ok, true);
    assert.ok(isPackageCode(merged.data.packageCode));
    assert.equal(merged.data.whatsappSent, false);
    assert.ok(merged.data.requesterPortalPath.startsWith(`/solicitante/${merged.data.packageCode}?t=`));

    // Detach 1 flat -> dissolve pacote restante (2 -> 1)
    const detached = await reqJson(`/api/pms/packages/${encodeURIComponent(merged.data.packageCode)}/detach/${s2.id}`, {
      method: "POST",
    });
    assert.equal(detached.status, 200);
    assert.equal(detached.data.ok, true);
    assert.equal(detached.data.dissolvedPackage, true);
    assert.equal(s1.isPackageReservation, false);
    assert.equal(s2.isPackageReservation, false);
    assert.equal(s2.status, "confirmada");
  });
});
