/**
 * Targeted Test Suite: Calendar Flat-Only Drag Move (No Billing / No PIX Regen / Differentiated WhatsApp Notice)
 *
 * Run ONLY via:
 *   node --test tests/flat-only-drag-move.test.mjs
 */

import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

import {
  DEFAULT_WHATSAPP_TEMPLATES,
  resolveWhatsAppTags,
  renderTemplateButtons
} from "../artifacts/api-server/zapi-service.mjs";
import { renderReservationUpdateEmail } from "../artifacts/api-server/mail-service.mjs";

const tplUpdated = DEFAULT_WHATSAPP_TEMPLATES.find((t) => t.id === "tpl_reservation_updated");

describe("1. WhatsApp template tone & links for flat-only move (zapi-service)", () => {
  const baseDb = {
    siteConfig: { branding: { brandName: "CorpFlats" } },
    settings: { hotelName: "CorpFlats", checkinTime: "14:00", checkoutTime: "12:00" },
    zapiConfig: { enabled: true },
    reservations: []
  };

  it("1.1 Confirmed package flat move: guest gets strong alert + OK confirmation; requester gets light informative notice without billing/PIX", () => {
    const res = {
      id: 9001,
      code: "RES-PKG-664202-1",
      packageId: "PKG-664202",
      packageCode: "PKG-664202",
      isPackageReservation: true,
      requesterPortalToken: "tok_pkg_664202",
      requesterIsGuest1: false,
      requesterType: "company",
      requesterName: "Carla Compras",
      requesterPhone: "5522999110001",
      requesterInfo: { name: "Carla Compras", phone: "5522999110001", type: "company" },
      guestName: "João Hóspede",
      guestPhone: "5522999220001",
      flatId: 2,
      flatNumber: "211",
      checkinDate: "2026-12-10",
      checkoutDate: "2026-12-12",
      status: "confirmada",
      paymentStatus: "pendente",
      totalAmount: 720,
      paidAmount: 0,
      pixCopiaECola: "000201FAKEPIXPACKAGE",
      packagePixCopiaECola: "000201FAKEPIXPACKAGE",
      // Even if a stale pendingStayExtension existed on this flat, flat-only notice still links to package portal
      pendingStayExtension: { status: "pending_payment", amount: 720 },
      _isFlatOnlyNotice: true,
      _changesContext: [{ field: "flatNumber", label: "Apartamento", oldValue: "Flat 113", newValue: "Flat 211" }]
    };

    const guestMsg = resolveWhatsAppTags(tplUpdated.message, res, baseDb, "https://corpflats.com.br", "guest", tplUpdated);
    assert.match(guestMsg, /ATENÇÃO:\s*MUDANÇA PARA O FLAT 211/i);
    assert.match(guestMsg, /confirme com \*OK\* que viu a mudança/i);
    assert.match(guestMsg, /~Flat 113~\s*(?:➔|→)\s*\*Flat 211\*/);
    assert.doesNotMatch(guestMsg, /R\$|PIX|Saldo|Posição Financeira/i);

    const reqMsg = resolveWhatsAppTags(tplUpdated.message, res, baseDb, "https://corpflats.com.br", "requester", tplUpdated);
    assert.doesNotMatch(reqMsg, /ATENÇÃO:\s*MUDANÇA PARA O FLAT/i);
    assert.doesNotMatch(reqMsg, /confirme com \*?OK\*?/i);
    assert.doesNotMatch(reqMsg, /Posição Financeira|Saldo Pendente|PIX Copia e Cola|R\$/i);
    assert.match(reqMsg, /PKG-664202/);
    assert.match(reqMsg, /~Flat 113~\s*(?:➔|→)\s*\*Flat 211\*/);

    const reqBtns = renderTemplateButtons(tplUpdated.buttons, res, baseDb, "https://corpflats.com.br", "requester", tplUpdated);
    assert.equal(reqBtns.length, 1);
    assert.equal(reqBtns[0].label, "🏨 Portal do Solicitante");
    assert.ok(reqBtns[0].url.includes("/solicitante/PKG-664202?t=tok_pkg_664202"), `Expected package portal URL, got: ${reqBtns[0].url}`);
  });

  it("1.2 Pre-reservation flat move: light informative notice says 'Sua pré-reserva', no ATENÇÃO/OK, no Check-in button, no PIX", () => {
    const preRes = {
      id: 9002,
      code: "RES-PKG-664202-2",
      packageId: "PKG-664202",
      packageCode: "PKG-664202",
      isPackageReservation: true,
      requesterPortalToken: "tok_pkg_664202",
      requesterIsGuest1: false,
      requesterType: "other_person",
      requesterName: "Carla Compras",
      requesterPhone: "5522999110001",
      requesterInfo: { name: "Carla Compras", phone: "5522999110001", type: "other_person" },
      guestName: "Maria Hóspede",
      guestPhone: "5522999220002",
      flatId: 3,
      flatNumber: "302",
      checkinDate: "2026-12-10",
      checkoutDate: "2026-12-12",
      status: "pre_reserva",
      paymentStatus: "pendente",
      totalAmount: 720,
      paidAmount: 0,
      pixCopiaECola: "000201FAKEPIXPACKAGE",
      packagePixCopiaECola: "000201FAKEPIXPACKAGE",
      _isFlatOnlyNotice: true,
      _allowPreReservationFlatChangeNotice: true,
      _changesContext: [{ field: "flatNumber", label: "Apartamento", oldValue: "Flat 301", newValue: "Flat 302" }]
    };

    const reqMsg = resolveWhatsAppTags(tplUpdated.message, preRes, baseDb, "https://corpflats.com.br", "requester", tplUpdated);
    assert.match(reqMsg, /Sua pré-reserva no \*CorpFlats\*/i);
    assert.doesNotMatch(reqMsg, /ATENÇÃO:\s*MUDANÇA PARA O FLAT/i);
    assert.doesNotMatch(reqMsg, /confirme com \*?OK\*?/i);
    assert.doesNotMatch(reqMsg, /PIX|R\$|cobran|Aguardando Pagamento/i);

    const guestMsg = resolveWhatsAppTags(tplUpdated.message, preRes, baseDb, "https://corpflats.com.br", "guest", tplUpdated);
    assert.match(guestMsg, /Sua pré-reserva no \*CorpFlats\*/i);
    assert.doesNotMatch(guestMsg, /ATENÇÃO:\s*MUDANÇA PARA O FLAT/i);
    assert.doesNotMatch(guestMsg, /confirme com \*?OK\*?/i);

    const reqBtns = renderTemplateButtons(tplUpdated.buttons, preRes, baseDb, "https://corpflats.com.br", "requester", tplUpdated);
    assert.equal(reqBtns.some((b) => /check-?in|assinar/i.test(b.label || "")), false);
    assert.equal(reqBtns.some((b) => /pix|pagar/i.test(b.label || "")), false);
    assert.ok(reqBtns.some((b) => b.url && b.url.includes("/solicitante/PKG-664202")));
  });

  it("1.3 Honorific stripping (Mr Mark Christopher Pitt -> Mark) and vehicle transfer note in reception update email", () => {
    const res = {
      id: 9003,
      code: "CORP-509-1238",
      guestName: "Mr Mark Christopher Pitt",
      guestPhone: "+447811123066",
      flatId: 19,
      flatNumber: "1004",
      checkinDate: "2026-12-20",
      checkoutDate: "2026-12-22",
      status: "confirmada",
      paymentStatus: "pendente",
      totalAmount: 370,
      paidAmount: 0,
      vehicle: { plate: "BUT1304", brand: "Jeep", model: "Renegade", color: "Preto" },
      _isFlatOnlyNotice: true,
      _changesContext: [{ field: "flatNumber", label: "Apartamento", oldValue: "Flat 1304", newValue: "Flat 1004" }]
    };

    const guestMsg = resolveWhatsAppTags(tplUpdated.message, res, baseDb, "https://corpflats.com.br", "guest", tplUpdated);
    assert.match(guestMsg, /Olá, \*Mark\*!/, `Expected greeting 'Olá, *Mark*!' instead of 'Mr', got: ${guestMsg}`);
    assert.match(guestMsg, /ATENÇÃO:\s*MUDANÇA PARA O FLAT 1004/i);
    assert.match(guestMsg, /~Flat 1304~\s*(?:➔|→)\s*\*Flat 1004\*/);

    const recEmail = renderReservationUpdateEmail({
      reservation: res,
      flat: { id: 19, number: "1004" },
      changes: res._changesContext,
      settings: baseDb.settings
    });
    assert.match(recEmail.subject, /Flat 1304 alterado para Flat 1004/i);
    assert.match(recEmail.bodyHtml, /BUT1304/);
    assert.match(recEmail.bodyHtml, /remanejar autorização para o Flat 1004/i);
  });
});

describe("2. End-to-End PUT /api/pms/reservations/:id for calendar flat-only drag move", () => {
  const PORT = 3491;
  const BASE_URL = `http://127.0.0.1:${PORT}`;
  const isolatedDbPath = path.resolve(`tmp/test-flat-only-drag-${Date.now()}.json`);
  let serverProcess = null;
  let adminCookie = "";
  let flatNumById = {};
  let serverLogs = "";

  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  function readIsolatedDb() {
    return JSON.parse(fs.readFileSync(isolatedDbPath, "utf8"));
  }

  async function waitForHistoryCondition(predicate, timeoutMs = 5000) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      try {
        const dbNow = readIsolatedDb();
        if (predicate(dbNow)) return dbNow;
      } catch {}
      await wait(150);
    }
    return readIsolatedDb();
  }

  before(async () => {
    fs.mkdirSync(path.dirname(isolatedDbPath), { recursive: true });
    const baseDbFile = path.resolve("data/database.json");
    const rawDb = JSON.parse(fs.readFileSync(baseDbFile, "utf8"));

    // Keep Z-API enabled in pure simulation mode (no live instance/token) and disable real email
    rawDb.zapiConfig = {
      ...(rawDb.zapiConfig || {}),
      enabled: true,
      instanceId: "",
      token: "",
      clientToken: "",
      testMode: false,
      sandboxMode: false,
      whitelist: ["5522999110001", "5522999220001", "5522999220002", "5522999220003"],
      testWhitelist: ["5522999110001", "5522999220001", "5522999220002", "5522999220003"],
      channelModes: {
        ...(rawDb.zapiConfig?.channelModes || {}),
        guest_schedule: "live"
      },
      channels: {
        ...(rawDb.zapiConfig?.channels || {}),
        guest_schedule: { ...(rawDb.zapiConfig?.channels?.guest_schedule || {}), mode: "live", enabled: true, testMode: false }
      }
    };
    rawDb.settings = {
      ...(rawDb.settings || {}),
      emailSettings: { ...(rawDb.settings?.emailSettings || {}), enabled: false }
    };
    rawDb.whatsappHistory = [];
    rawDb.whatsappQueue = [];

    // Ensure clean test flats exist without conflicting bookings on 2027-02-10..2027-02-12
    const targetFlats = [
      { id: 1, number: "113" },
      { id: 2, number: "211" },
      { id: 3, number: "301" },
      { id: 4, number: "302" },
      { id: 5, number: "401" },
      { id: 6, number: "402" },
      { id: 7, number: "509" }
    ];
    rawDb.flats = Array.isArray(rawDb.flats) ? rawDb.flats : [];
    for (const tf of targetFlats) {
      const existingFlat = rawDb.flats.find((f) => Number(f.id) === tf.id);
      if (!existingFlat) {
        rawDb.flats.push({ id: tf.id, number: tf.number, name: `Flat ${tf.number}`, status: "clean", active: true });
        flatNumById[tf.id] = tf.number;
      } else {
        flatNumById[tf.id] = String(existingFlat.number);
      }
    }
    rawDb.reservations = (rawDb.reservations || []).filter(
      (r) => !(r && r.checkinDate >= "2027-02-01" && r.checkinDate <= "2027-02-28")
    );

    const commonPkgFields = {
      packageId: "PKG-664202",
      packageCode: "PKG-664202",
      isPackageReservation: true,
      packageTotalFlats: 3,
      requesterPortalToken: "tok_664202",
      requesterIsGuest1: false,
      requesterType: "company",
      requesterName: "Carla Compras",
      requesterPhone: "5522999110001",
      requesterEmail: "carla@empresa.test",
      requesterInfo: {
        type: "company",
        name: "Carla Compras",
        phone: "5522999110001",
        whatsapp: "5522999110001",
        email: "carla@empresa.test"
      },
      channel: "whatsapp",
      checkinDate: "2027-02-10",
      checkoutDate: "2027-02-12",
      checkinTime: "14:00",
      checkoutTime: "12:00",
      dailyRate: 360,
      dailyRates: [
        { date: "2027-02-10", rate: 360, channel: "whatsapp" },
        { date: "2027-02-11", rate: 360, channel: "whatsapp" }
      ],
      totalAmount: 720,
      totalPrice: 720,
      paidAmount: 0,
      amountPaid: 0,
      paymentStatus: "pendente",
      paymentMethod: "pix",
      pixTxId: "TXID_ORIGINAL_PKG664202",
      pixCopiaECola: "000201ORIGINAL_PIX_PKG664202",
      pixChargedAmount: 2160,
      packagePixTxId: "TXID_ORIGINAL_PKG664202",
      packagePixCopiaECola: "000201ORIGINAL_PIX_PKG664202",
      packagePixChargedAmount: 2160,
      mpInitPoint: "https://mercadopago.test/pref/original-pkg664202",
      mpPreferenceId: "pref_original_pkg664202"
    };

    // 1/3: Confirmed package flat with paymentStatus = "pendente" (exact trigger of the old hadPendingIncrease bug!)
    rawDb.reservations.push({
      ...commonPkgFields,
      id: 964201,
      code: "RES-664202-1",
      packageIndex: 1,
      isPackagePrimary: true,
      flatId: 1,
      flatNumber: flatNumById[1],
      status: "confirmada",
      guestName: "João Confirmado",
      guestPhone: "5522999220001",
      guests: [{ index: 1, name: "João Confirmado", phone: "5522999220001", whatsapp: "5522999220001" }]
    });

    // 2/3: Pre-reserva package flat where guest is registered but NEVER notified before
    rawDb.reservations.push({
      ...commonPkgFields,
      id: 964202,
      code: "RES-664202-2",
      packageIndex: 2,
      isPackagePrimary: false,
      flatId: 3,
      flatNumber: flatNumById[3],
      status: "pre_reserva",
      expiresAt: "2027-02-09T23:59:00.000Z",
      guestName: "Maria Não Notificada",
      guestPhone: "5522999220002",
      guests: [{ index: 1, name: "Maria Não Notificada", phone: "5522999220002", whatsapp: "5522999220002" }]
    });

    // 3/3: Pre-reserva package flat where guest ALREADY received a prior message for this reservation
    rawDb.reservations.push({
      ...commonPkgFields,
      id: 964203,
      code: "RES-664202-3",
      packageIndex: 3,
      isPackagePrimary: false,
      flatId: 5,
      flatNumber: flatNumById[5],
      status: "pre_reserva",
      expiresAt: "2027-02-09T23:59:00.000Z",
      guestName: "Pedro Já Avisado",
      guestPhone: "5522999220003",
      guests: [{ index: 1, name: "Pedro Já Avisado", phone: "5522999220003", whatsapp: "5522999220003" }]
    });

    // Prior dispatched message to Pedro (guest of 3/3)
    rawDb.whatsappHistory.push({
      id: "wah_prior_pedro",
      reservationId: 964203,
      reservationCode: "RES-664202-3",
      recipientType: "guest",
      recipientRole: "hospede",
      guestPhone: "5522999220003",
      triggerEvent: "reservation_created",
      status: "sent",
      message: "Mensagem anterior de teste",
      sentAt: "2026-12-01T10:00:00.000Z"
    });

    fs.writeFileSync(isolatedDbPath, JSON.stringify(rawDb, null, 2), "utf8");

    serverProcess = spawn("node", ["artifacts/api-server/demo-server.mjs"], {
      env: {
        ...process.env,
        PORT: String(PORT),
        NODE_ENV: "test",
        DATA_FILE: isolatedDbPath,
        DATABASE_FILE: isolatedDbPath,
        DATABASE_URL: ""
      },
      stdio: "pipe"
    });
    serverProcess.stdout?.on("data", (d) => { serverLogs += d.toString(); });
    serverProcess.stderr?.on("data", (d) => { serverLogs += d.toString(); });

    let ready = false;
    for (let i = 0; i < 60; i++) {
      try {
        const res = await fetch(`${BASE_URL}/api/system/version`);
        if (res.ok) {
          ready = true;
          break;
        }
      } catch {}
      await wait(250);
    }
    assert.equal(ready, true, "Isolated test server failed to start");

    const loginRes = await fetch(`${BASE_URL}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "admin", password: "admin123" })
    });
    assert.equal(loginRes.status, 200, "Admin login must succeed");
    adminCookie = (loginRes.headers.get("set-cookie") || "").split(";")[0];
    assert.ok(adminCookie, "Admin session cookie must be returned");
  });

  after(() => {
    if (serverProcess && !serverProcess.killed) {
      serverProcess.kill("SIGTERM");
    }
    try {
      if (fs.existsSync(isolatedDbPath)) fs.unlinkSync(isolatedDbPath);
    } catch {}
  });

  it("2.1 Confirmed package flat (1/3) with pending payment: drag flat-only NEVER triggers additional_daily_pending or PIX regen; sends light notice to requester and strong alert to guest", async () => {
    const resp = await fetch(`${BASE_URL}/api/pms/reservations/964201`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({
        flatId: 2,
        checkinDate: "2027-02-10",
        checkoutDate: "2027-02-12",
        checkinTime: "14:00",
        checkoutTime: "12:00",
        source: "PMS Calendário (Arrastar & Soltar)",
        isFlatOnlyDragMove: true,
        notifyFlatChangeWhatsApp: true
      })
    });
    assert.equal(resp.status, 200);
    const dbNow = await waitForHistoryCondition(
      (d) => (d.whatsappHistory || []).filter((h) => h.reservationId === 964201 && h.triggerEvent === "reservation_updated").length >= 2,
      5000
    );
    const r1 = dbNow.reservations.find((x) => x.id === 964201);
    assert.equal(String(r1.flatNumber), flatNumById[2]);
    assert.equal(Number(r1.totalAmount), 720);
    assert.equal(r1.pixTxId, "TXID_ORIGINAL_PKG664202");
    assert.equal(r1.pixCopiaECola, "000201ORIGINAL_PIX_PKG664202");
    assert.equal(r1.packagePixCopiaECola, "000201ORIGINAL_PIX_PKG664202");
    assert.equal(r1.mpInitPoint, "https://mercadopago.test/pref/original-pkg664202");
    assert.equal(r1.pendingStayExtension, undefined, "Must NOT fabricate pendingStayExtension on flat-only drag");

    const hist1 = (dbNow.whatsappHistory || []).filter((h) => h.reservationId === 964201);
    assert.equal(hist1.some((h) => h.triggerEvent === "additional_daily_pending"), false, "Must NEVER send additional_daily_pending");
    assert.equal(hist1.some((h) => h.triggerEvent === "pre_reservation_created"), false, "Must NEVER send pre_reservation_created");

    const reqMsg = hist1.find((h) => h.triggerEvent === "reservation_updated" && h.recipientType === "requester");
    const guestMsg = hist1.find((h) => h.triggerEvent === "reservation_updated" && h.recipientType === "guest");
    assert.ok(reqMsg, `Requester must receive short flat-change notice. hist1=${JSON.stringify(hist1)} logs=${serverLogs.slice(-1200)}`);
    assert.ok(guestMsg, `Registered guest must receive flat-change notice. hist1=${JSON.stringify(hist1)}`);

    assert.doesNotMatch(reqMsg.message, /ATENÇÃO:\s*MUDANÇA PARA O FLAT/i);
    assert.doesNotMatch(reqMsg.message, /confirme com \*?OK\*?/i);
    assert.doesNotMatch(reqMsg.message, /Saldo Pendente|PIX Copia e Cola|Diária Adicional/i);
    assert.match(reqMsg.message, new RegExp(`~Flat ${flatNumById[1]}~\\s*(?:➔|→)\\s*\\*Flat ${flatNumById[2]}\\*`));

    assert.match(guestMsg.message, new RegExp(`ATENÇÃO:\\s*MUDANÇA PARA O FLAT ${flatNumById[2]}`, "i"));
    assert.match(guestMsg.message, /confirme com \*OK\* que viu a mudança/i);
    assert.doesNotMatch(guestMsg.message, /Saldo Pendente|PIX Copia e Cola|R\$/i);
  });

  it("2.2 Pre-reserva package flat (2/3) where guest was never notified: drag flat-only keeps PIX untouched, sends light notice ONLY to requester (NOT to guest)", async () => {
    const resp = await fetch(`${BASE_URL}/api/pms/reservations/964202`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({
        flatId: 4,
        checkinDate: "2027-02-10",
        checkoutDate: "2027-02-12",
        checkinTime: "14:00",
        checkoutTime: "12:00",
        source: "PMS Calendário (Arrastar & Soltar)",
        isFlatOnlyDragMove: true,
        notifyFlatChangeWhatsApp: true
      })
    });
    assert.equal(resp.status, 200);
    const dbNow = await waitForHistoryCondition(
      (d) => (d.whatsappHistory || []).some((h) => h.reservationId === 964202 && h.triggerEvent === "reservation_updated"),
      5000
    );
    await wait(500);
    const dbSettled = readIsolatedDb();
    const r2 = dbSettled.reservations.find((x) => x.id === 964202);
    assert.equal(String(r2.flatNumber), flatNumById[4]);
    assert.equal(r2.pixTxId, "TXID_ORIGINAL_PKG664202");
    assert.equal(r2.pixCopiaECola, "000201ORIGINAL_PIX_PKG664202");
    assert.equal(r2.packagePixCopiaECola, "000201ORIGINAL_PIX_PKG664202");

    const hist2 = (dbSettled.whatsappHistory || []).filter((h) => h.reservationId === 964202);
    assert.equal(hist2.some((h) => h.triggerEvent === "pre_reservation_created"), false, "Must NEVER resend pre-reservation billing");
    assert.equal(hist2.some((h) => h.triggerEvent === "additional_daily_pending"), false);

    const reqMsg = hist2.find((h) => h.triggerEvent === "reservation_updated" && h.recipientType === "requester");
    const guestMsg = hist2.find((h) => h.triggerEvent === "reservation_updated" && h.recipientType === "guest");
    assert.ok(reqMsg, `Requester must receive short flat-change notice on pre-reserva. hist2=${JSON.stringify(hist2)} logs=${serverLogs.slice(-1200)}`);
    assert.equal(guestMsg, undefined, "Guest who never received any message on pre-reserva must NOT be notified");
    assert.match(reqMsg.message, /Sua pré-reserva no \*CorpFlats\*/i);
    assert.doesNotMatch(reqMsg.message, /ATENÇÃO:\s*MUDANÇA PARA O FLAT/i);
    assert.doesNotMatch(reqMsg.message, /confirme com \*?OK\*?/i);
    assert.doesNotMatch(reqMsg.message, /PIX|R\$|Aguardando Pagamento/i);
  });

  it("2.3 Pre-reserva package flat (3/3) where guest ALREADY received a prior message: notifies BOTH requester and guest with light tone and no billing", async () => {
    const resp = await fetch(`${BASE_URL}/api/pms/reservations/964203`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({
        flatId: 6,
        checkinDate: "2027-02-10",
        checkoutDate: "2027-02-12",
        checkinTime: "14:00",
        checkoutTime: "12:00",
        source: "PMS Calendário (Arrastar & Soltar)",
        isFlatOnlyDragMove: true,
        notifyFlatChangeWhatsApp: true
      })
    });
    assert.equal(resp.status, 200);
    const dbNow = await waitForHistoryCondition(
      (d) => (d.whatsappHistory || []).filter((h) => h.reservationId === 964203 && h.id !== "wah_prior_pedro" && h.triggerEvent === "reservation_updated").length >= 2,
      5000
    );
    const r3 = dbNow.reservations.find((x) => x.id === 964203);
    assert.equal(String(r3.flatNumber), flatNumById[6]);
    assert.equal(r3.pixCopiaECola, "000201ORIGINAL_PIX_PKG664202");

    const hist3 = (dbNow.whatsappHistory || []).filter((h) => h.reservationId === 964203 && h.id !== "wah_prior_pedro");
    const reqMsg = hist3.find((h) => h.triggerEvent === "reservation_updated" && h.recipientType === "requester");
    const guestMsg = hist3.find((h) => h.triggerEvent === "reservation_updated" && h.recipientType === "guest");
    assert.ok(reqMsg, `Requester must receive light pre-reserva flat-change notice. hist3=${JSON.stringify(hist3)} logs=${serverLogs.slice(-1200)}`);
    assert.ok(guestMsg, "Previously notified guest must also receive light pre-reserva flat-change notice");
    assert.doesNotMatch(guestMsg.message, /ATENÇÃO:\s*MUDANÇA PARA O FLAT/i);
    assert.doesNotMatch(guestMsg.message, /confirme com \*?OK\*?/i);
    assert.match(guestMsg.message, /Sua pré-reserva no \*CorpFlats\*/i);
  });

  it("2.4 Unchecked checkbox (notifyFlatChangeWhatsApp: false): updates flat silently with ZERO WhatsApp messages and ZERO PIX regeneration", async () => {
    const beforeCount = (readIsolatedDb().whatsappHistory || []).length;

    const resp = await fetch(`${BASE_URL}/api/pms/reservations/964201`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({
        flatId: 7,
        checkinDate: "2027-02-10",
        checkoutDate: "2027-02-12",
        checkinTime: "14:00",
        checkoutTime: "12:00",
        source: "PMS Calendário (Arrastar & Soltar)",
        isFlatOnlyDragMove: true,
        notifyFlatChangeWhatsApp: false
      })
    });
    assert.equal(resp.status, 200);
    await wait(600);

    const dbNow = readIsolatedDb();
    const r1 = dbNow.reservations.find((x) => x.id === 964201);
    assert.equal(String(r1.flatNumber), flatNumById[7]);
    assert.equal(r1.pixTxId, "TXID_ORIGINAL_PKG664202");
    assert.equal(r1.pixCopiaECola, "000201ORIGINAL_PIX_PKG664202");
    assert.equal((dbNow.whatsappHistory || []).length, beforeCount, "Must send ZERO WhatsApp messages when checkbox is unchecked");
  });

  it("2.5 Confirmed unpaid reservation edited via PMS modal (same value, flat change OR non-financial edit): NEVER triggers additional_daily_pending, never throws 500, sends flat-change notice & cleans spurious pendingStayExtension", async () => {
    // Seed a confirmed reservation with paymentStatus='pendente' & paidAmount=0 (exact CORP-509-1238 profile)
    const createResp = await fetch(`${BASE_URL}/api/pms/reservations`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({
        flatId: 5,
        checkinDate: "2027-02-15",
        checkoutDate: "2027-02-17",
        checkinTime: "14:00",
        checkoutTime: "12:00",
        guestName: "Mr Mark Christopher Pitt",
        guestPhone: "5522999220001",
        guestEmail: "mark@example.test",
        guestCount: 2,
        guests: [
          { index: 1, name: "Mr Mark Christopher Pitt", phone: "5522999220001", email: "mark@example.test" },
          { index: 2, name: "Lisiane Barreto Coitinho", phone: "5522999220002", email: "lisiane@example.test" }
        ],
        status: "confirmada",
        channel: "site",
        paymentStatus: "pendente",
        paymentMethod: "cartao_credito",
        totalAmount: 370,
        paidAmount: 0,
        dailyRates: [
          { date: "2027-02-15", rate: 140, channel: "site" },
          { date: "2027-02-16", rate: 180, channel: "site" }
        ],
        charges: [{ id: "chg_clean_test", type: "cleaning", title: "Taxa de Limpeza", amount: 50 }],
        cleaningFee: 50,
        source: "PMS Calendário (Nova Reserva)"
      })
    });
    assert.ok(createResp.status === 200 || createResp.status === 201, `POST /api/pms/reservations must NOT throw 500 (userAuth bug), got ${createResp.status}`);
    const created = await createResp.json();
    assert.ok(created.id, "Created reservation must have id");

    // Aguarda disparos assíncronos da criação (corpflats_intro + reservation_created para ambos os hóspedes) concluírem
    await waitForHistoryCondition(
      (d) => (d.whatsappHistory || []).filter((h) => h.reservationId === created.id && h.triggerEvent === "reservation_created").length >= 2,
      10000
    );
    await wait(300);

    // 2.5a) Modal save changing ONLY non-financial field (requesterName) on confirmed unpaid reservation -> ZERO additional_daily_pending, ZERO pendingStayExtension, ZERO reservation_updated
    const histBeforeModalNoopIds = new Set(
      (readIsolatedDb().whatsappHistory || []).filter((h) => h.reservationId === created.id).map((h) => h.id)
    );
    const modalNoopResp = await fetch(`${BASE_URL}/api/pms/reservations/${created.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({
        flatId: 5,
        checkinDate: "2027-02-15",
        checkoutDate: "2027-02-17",
        status: "confirmada",
        channel: "site",
        paymentStatus: "pendente",
        paymentMethod: "cartao_credito",
        totalAmount: 370,
        paidAmount: 0,
        payments: [],
        dailyRates: [
          { date: "2027-02-15", rate: 140, channel: "site" },
          { date: "2027-02-16", rate: 180, channel: "site" }
        ],
        charges: [{ id: "chg_clean_test", type: "cleaning", title: "Taxa de Limpeza", amount: 50 }],
        cleaningFee: 50,
        requesterName: "Mr Mark Christopher Pitt",
        source: "PMS Calendário (Edição Manual)"
      })
    });
    assert.equal(modalNoopResp.status, 200);
    await wait(500);
    const dbAfterNoop = readIsolatedDb();
    const resAfterNoop = dbAfterNoop.reservations.find((x) => x.id === created.id);
    assert.equal(resAfterNoop.pendingStayExtension, undefined, "Non-financial modal edit on confirmed unpaid reservation must NOT create pendingStayExtension");
    const newHistAfterNoop = (dbAfterNoop.whatsappHistory || []).filter(
      (h) => h.reservationId === created.id && !histBeforeModalNoopIds.has(h.id)
    );
    assert.equal(newHistAfterNoop.some((h) => h.triggerEvent === "additional_daily_pending"), false, "Must NEVER send additional_daily_pending when pending amount did not increase");
    assert.equal(newHistAfterNoop.some((h) => h.triggerEvent === "reservation_updated"), false, "Non-guest-facing edit must NEVER send reservation_updated");
    assert.equal(newHistAfterNoop.length, 0, `Non-guest-facing edit must not dispatch extra WhatsApp messages. got=${JSON.stringify(newHistAfterNoop)}`);

    // 2.5b) Modal save changing ONLY flat (flat 5 -> flat 6) on confirmed unpaid reservation -> sends flat-change notice (reservation_updated), NEVER additional_daily_pending
    const modalFlatResp = await fetch(`${BASE_URL}/api/pms/reservations/${created.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({
        flatId: 6,
        checkinDate: "2027-02-15",
        checkoutDate: "2027-02-17",
        status: "confirmada",
        channel: "site",
        paymentStatus: "pendente",
        paymentMethod: "cartao_credito",
        totalAmount: 370,
        paidAmount: 0,
        payments: [],
        dailyRates: [
          { date: "2027-02-15", rate: 140, channel: "site" },
          { date: "2027-02-16", rate: 180, channel: "site" }
        ],
        charges: [{ id: "chg_clean_test", type: "cleaning", title: "Taxa de Limpeza", amount: 50 }],
        cleaningFee: 50,
        source: "PMS Calendário (Edição Manual)"
      })
    });
    assert.equal(modalFlatResp.status, 200);
    const dbAfterFlatModal = await waitForHistoryCondition(
      (d) => (d.whatsappHistory || []).some((h) => h.reservationId === created.id && h.triggerEvent === "reservation_updated"),
      5000
    );
    const resAfterFlatModal = dbAfterFlatModal.reservations.find((x) => x.id === created.id);
    assert.equal(String(resAfterFlatModal.flatNumber), flatNumById[6]);
    assert.equal(resAfterFlatModal.pendingStayExtension, undefined, "Flat-only modal edit must NOT fabricate pendingStayExtension");
    const histAfterFlatModal = (dbAfterFlatModal.whatsappHistory || []).filter((h) => h.reservationId === created.id);
    assert.equal(histAfterFlatModal.some((h) => h.triggerEvent === "additional_daily_pending"), false, "Flat-only modal edit must NEVER trigger additional_daily_pending");
    const updatedWaGuest = histAfterFlatModal.find((h) => h.triggerEvent === "reservation_updated" && h.recipientType === "guest");
    assert.ok(updatedWaGuest, `Guest must receive flat-change reservation_updated notice. hist=${JSON.stringify(histAfterFlatModal)}`);
    assert.match(updatedWaGuest.message, /Olá, \*Mark\*!/);
    assert.match(updatedWaGuest.message, new RegExp(`ATENÇÃO:\\s*MUDANÇA PARA O FLAT ${flatNumById[6]}`, "i"));

    // 2.5c) Admin recovery endpoint POST /api/pms/reservations/:id/notify-flat-change dispatches official notice and logs audit
    const notifyResp = await fetch(`${BASE_URL}/api/pms/reservations/${created.id}/notify-flat-change`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({
        oldFlatNumber: flatNumById[5],
        notifyGuest: true,
        notifyReception: true,
        forceReception: true,
        clearSpuriousPendingExtension: true,
        syncHousekeeping: true
      })
    });
    assert.equal(notifyResp.status, 200);
    const notifyJson = await notifyResp.json();
    assert.equal(notifyJson.success, true);
    assert.equal(notifyJson.oldFlatNumber, flatNumById[5]);
    assert.equal(notifyJson.newFlatNumber, flatNumById[6]);
    assert.equal(notifyJson.receptionEmail.dispatched, true);
    assert.match(notifyJson.receptionEmail.subject, new RegExp(`Flat ${flatNumById[5]} alterado para Flat ${flatNumById[6]}`, "i"));
  });
});
