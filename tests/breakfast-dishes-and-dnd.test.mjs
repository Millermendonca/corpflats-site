/**
 * Dedicated Point Test Suite:
 * Breakfast Dish Collection Cards (Unpaid, Non-B2B) + Unified Do Not Disturb (DND)
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';

const TEST_PORT = 59891;
process.env.NODE_ENV = 'test';
process.env.PORT = String(TEST_PORT);
delete process.env.DATABASE_URL;

const ROOT_DIR = process.cwd();
const REAL_DB_PATH = path.join(ROOT_DIR, 'data', 'database.json');
const initialRealDbHash = crypto.createHash('sha256').update(fs.readFileSync(REAL_DB_PATH)).digest('hex');
const initialRealDbMtime = fs.statSync(REAL_DB_PATH).mtimeMs;

function getBrasiliaDateOffset(offsetDays = 0) {
  const brlMs = Date.now() - 3 * 3600 * 1000 + offsetDays * 86400 * 1000;
  return new Date(brlMs).toISOString().substring(0, 10);
}

const yesterdayStr = getBrasiliaDateOffset(-1);
const todayStr = getBrasiliaDateOffset(0);
const tomorrowStr = getBrasiliaDateOffset(1);
const dayAfterStr = getBrasiliaDateOffset(2);

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'breakfast-dishes-dnd-test-'));
const tmpDbPath = path.join(tmpDir, 'test-db.json');
process.env.DATA_FILE = tmpDbPath;

const mockData = {
  users: [
    { id: 1, username: 'admin', role: 'admin', name: 'Administrador' },
    { id: 2, username: 'cris', role: 'camareira', name: 'Cris Camareira' }
  ],
  flats: [
    { id: 101, number: '101', name: 'Flat 101', isOccupied: true, active: true },
    { id: 102, number: '102', name: 'Flat 102', isOccupied: true, active: true },
    { id: 103, number: '103', name: 'Flat 103', isOccupied: true, active: true },
    { id: 104, number: '104', name: 'Flat 104', isOccupied: true, active: true },
    { id: 105, number: '105', name: 'Flat 105', isOccupied: true, active: true }
  ],
  cleaningRates: {
    defaultRatePerRoom: 22.50,
    userRates: { '2': 22.50 },
    defaultStayoverRatePerRoom: 15.00,
    userStayoverRates: { '2': 15.00 }
  },
  reservations: [
    // 101: Non-B2B (Booking) intermediate day WITH breakfast AND active order today -> MUST generate breakfast_dishes card
    {
      id: 7001,
      code: 'RES-OTA-BF-101',
      guestName: 'Mariana Booking Café',
      flatId: 101,
      flatNumber: '101',
      checkinDate: yesterdayStr,
      checkoutDate: dayAfterStr,
      channel: 'booking',
      isB2b: false,
      includeBreakfast: true,
      hasBreakfast: true,
      paymentStatus: 'pago_total',
      status: 'confirmed'
    },
    // 102: Non-B2B (Airbnb) intermediate day WITH breakfast, NO breakfast order today -> MUST NOT generate card
    {
      id: 7002,
      code: 'RES-OTA-NOORDER-102',
      guestName: 'Lucas Sem Pedido',
      flatId: 102,
      flatNumber: '102',
      checkinDate: yesterdayStr,
      checkoutDate: dayAfterStr,
      channel: 'airbnb',
      isB2b: false,
      includeBreakfast: true,
      hasBreakfast: true,
      paymentStatus: 'pago_total',
      status: 'confirmed'
    },
    // 103: B2B intermediate day WITH breakfast AND active order today -> MUST generate ONLY stayover, NEVER breakfast_dishes
    {
      id: 7003,
      code: 'RES-B2B-BF-103',
      guestName: 'Carlos B2B Café',
      flatId: 103,
      flatNumber: '103',
      checkinDate: yesterdayStr,
      checkoutDate: dayAfterStr,
      channel: 'b2b',
      isB2b: true,
      includeBreakfast: true,
      hasBreakfast: true,
      paymentStatus: 'pago_total',
      status: 'confirmed'
    },
    // 104: Non-B2B CHECKOUT today WITH breakfast AND active order today -> MUST generate ONLY checkout, NEVER breakfast_dishes
    {
      id: 7004,
      code: 'RES-OTA-OUT-104',
      guestName: 'Fernanda Check-out Café',
      flatId: 104,
      flatNumber: '104',
      checkinDate: yesterdayStr,
      checkoutDate: todayStr,
      channel: 'site',
      isB2b: false,
      includeBreakfast: true,
      hasBreakfast: true,
      paymentStatus: 'pago_total',
      status: 'confirmed'
    },
    // 105: Non-B2B intermediate day WITH breakfast AND active order today (used for cancellation + no carry-over test)
    {
      id: 7005,
      code: 'RES-OTA-CANCEL-105',
      guestName: 'Rafael Cancelamento',
      flatId: 105,
      flatNumber: '105',
      checkinDate: yesterdayStr,
      checkoutDate: dayAfterStr,
      channel: 'whatsapp',
      isB2b: false,
      includeBreakfast: true,
      hasBreakfast: true,
      paymentStatus: 'pago_total',
      status: 'confirmed'
    }
  ],
  breakfastOrders: [
    {
      id: 5001,
      roomNumber: '101',
      date: todayStr,
      deliveryTime: '08:00',
      clientName: 'Mariana Booking Café',
      reservationId: 7001,
      reservationCode: 'RES-OTA-BF-101',
      status: 'delivered',
      items: [{ name: 'Café com leite', quantity: 1 }]
    },
    {
      id: 5003,
      roomNumber: '103',
      date: todayStr,
      deliveryTime: '07:30',
      clientName: 'Carlos B2B Café',
      reservationId: 7003,
      reservationCode: 'RES-B2B-BF-103',
      status: 'pending',
      items: [{ name: 'Pão na chapa', quantity: 1 }]
    },
    {
      id: 5004,
      roomNumber: '104',
      date: todayStr,
      deliveryTime: '08:30',
      clientName: 'Fernanda Check-out Café',
      reservationId: 7004,
      reservationCode: 'RES-OTA-OUT-104',
      status: 'delivered',
      items: [{ name: 'Frutas', quantity: 1 }]
    },
    {
      id: 5005,
      roomNumber: '105',
      date: todayStr,
      deliveryTime: '09:00',
      clientName: 'Rafael Cancelamento',
      reservationId: 7005,
      reservationCode: 'RES-OTA-CANCEL-105',
      status: 'pending',
      items: [{ name: 'Suco de laranja', quantity: 1 }]
    }
  ],
  cleaningRequests: [],
  maidPayments: [],
  maidStatementEntries: []
};

fs.writeFileSync(tmpDbPath, JSON.stringify(mockData, null, 2), 'utf-8');

const serverModule = await import('../artifacts/api-server/demo-server.mjs');
const { httpServer, createAuthToken, AUTH_SESSION_VERSION } = serverModule;

const BASE_URL = `http://127.0.0.1:${TEST_PORT}`;

describe('Dedicated Test: Breakfast Dishes Cards + Unified DND', () => {
  let adminToken;
  let maidToken;
  let dishesCard101Id;

  before(() => {
    adminToken = createAuthToken({ id: 1, username: 'admin', role: 'admin', v: AUTH_SESSION_VERSION });
    maidToken = createAuthToken({ id: 2, username: 'cris', role: 'camareira', v: AUTH_SESSION_VERSION });
  });

  after(() => {
    if (httpServer && typeof httpServer.close === 'function') {
      httpServer.close();
    }
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch (_) {}

    const finalRealDbHash = crypto.createHash('sha256').update(fs.readFileSync(REAL_DB_PATH)).digest('hex');
    const finalRealDbMtime = fs.statSync(REAL_DB_PATH).mtimeMs;
    assert.strictEqual(finalRealDbHash, initialRealDbHash, 'CRITICAL: Real data/database.json hash altered!');
    assert.strictEqual(finalRealDbMtime, initialRealDbMtime, 'CRITICAL: Real data/database.json mtime altered!');
    setTimeout(() => process.exit(0), 50);
  });

  it('1. Generates breakfast_dishes ONLY for non-B2B intermediate days with active breakfast order', async () => {
    const res = await fetch(`${BASE_URL}/api/reservations/checkouts?date=${todayStr}`, {
      headers: { Authorization: `Bearer ${maidToken}` }
    });
    assert.strictEqual(res.status, 200);
    const cards = await res.json();

    const card101 = cards.find(c => String(c.flatNumber) === '101');
    const card102 = cards.find(c => String(c.flatNumber) === '102');
    const card103 = cards.find(c => String(c.flatNumber) === '103');
    const card104 = cards.find(c => String(c.flatNumber) === '104');
    const card105 = cards.find(c => String(c.flatNumber) === '105');

    // 101: Non-B2B with active breakfast order -> MUST exist as breakfast_dishes (unpaid)
    assert.ok(card101, 'Flat 101 should have a breakfast_dishes card');
    assert.strictEqual(card101.isBreakfastDishesOnly, true);
    assert.strictEqual(card101.cleaningType, 'breakfast_dishes');
    assert.strictEqual(card101.isPaidCleaning, false);
    assert.strictEqual(card101.breakfastDeliveryTime, '08:00');
    assert.strictEqual(card101.breakfastOrderStatus, 'delivered');
    assert.strictEqual(card101.isOccupied, true);
    assert.strictEqual(card101.isVacant, false);
    dishesCard101Id = card101.cleaningRequest.id;

    // 102: Non-B2B with breakfast included, NO order today -> MUST NOT exist
    assert.strictEqual(card102, undefined, 'Flat 102 has no breakfast order today and must NOT generate card');

    // 103: B2B with breakfast -> ONLY stayover, NOT breakfast_dishes
    assert.ok(card103, 'Flat 103 B2B must have stayover card');
    assert.strictEqual(card103.cleaningType, 'stayover');
    assert.strictEqual(card103.isBreakfastDishesOnly, false);

    // 104: Non-B2B checkout day with breakfast -> ONLY checkout, NOT breakfast_dishes
    assert.ok(card104, 'Flat 104 checkout must have checkout card');
    assert.strictEqual(card104.cleaningType, 'checkout');
    assert.strictEqual(card104.isBreakfastDishesOnly, false);

    // 105: Non-B2B with active order today -> MUST exist as breakfast_dishes
    assert.ok(card105, 'Flat 105 should have a breakfast_dishes card');
    assert.strictEqual(card105.isBreakfastDishesOnly, true);
  });

  it('2. Guest Portal DND payload reflects breakfast_and_minibar scope & hides dish card for maids when active', async () => {
    // Check Guest Portal payload
    const portalRes = await fetch(`${BASE_URL}/api/pms/guest-portal/RES-OTA-BF-101`);
    assert.strictEqual(portalRes.status, 200);
    const portalData = await portalRes.json();
    assert.strictEqual(portalData.anserveDnd.eligible, true);
    assert.strictEqual(portalData.anserveDnd.includesBreakfastDishes, true);
    assert.strictEqual(portalData.anserveDnd.dndScopeDetail, 'breakfast_and_minibar');

    // Activate DND for today
    const dndOnRes = await fetch(`${BASE_URL}/api/pms/guest-portal/RES-OTA-BF-101/anserve-do-not-disturb`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ doNotDisturb: true, mode: 'today' })
    });
    assert.strictEqual(dndOnRes.status, 200);
    const dndOnJson = await dndOnRes.json();
    assert.strictEqual(dndOnJson.doNotDisturb, true);
    assert.ok(dndOnJson.message.toLowerCase().includes('louça'), 'DND message must mention louça do café');

    // Maid GET /api/reservations/checkouts -> 101 MUST BE HIDDEN
    const maidCheckoutsRes = await fetch(`${BASE_URL}/api/reservations/checkouts?date=${todayStr}`, {
      headers: { Authorization: `Bearer ${maidToken}` }
    });
    const maidCards = await maidCheckoutsRes.json();
    assert.strictEqual(maidCards.find(c => String(c.flatNumber) === '101'), undefined, 'Flat 101 must be hidden from maids while DND is active');

    // Admin GET /api/reservations/checkouts -> 101 MUST BE VISIBLE with doNotDisturb: true
    const adminCheckoutsRes = await fetch(`${BASE_URL}/api/reservations/checkouts?date=${todayStr}`, {
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    const adminCards = await adminCheckoutsRes.json();
    const adminCard101 = adminCards.find(c => String(c.flatNumber) === '101');
    assert.ok(adminCard101, 'Admin must still see Flat 101 card with DND flag');
    assert.strictEqual(adminCard101.doNotDisturb, true);

    // Maid PATCH /status on hidden DND card -> 422 safety block
    const blockedRes = await fetch(`${BASE_URL}/api/cleaning/assignments/${dishesCard101Id}/status`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${maidToken}`
      },
      body: JSON.stringify({ status: 'clean', flatNumber: '101', flatId: 101, date: todayStr })
    });
    assert.strictEqual(blockedRes.status, 422, 'Maid must get 422 if trying to complete DND dish card');

    // Maid dashboard summary must NOT count the hidden DND card
    const maidSummaryRes = await fetch(`${BASE_URL}/api/dashboard/summary?date=${todayStr}`, {
      headers: { Authorization: `Bearer ${maidToken}` }
    });
    const maidSummary = await maidSummaryRes.json();
    assert.strictEqual(maidSummary.totalBreakfastDishes, 1, 'Only Flat 105 should count for maid while 101 has DND');

    // Deactivate DND -> Flat 101 REAPPEARS for maid immediately
    const dndOffRes = await fetch(`${BASE_URL}/api/pms/guest-portal/RES-OTA-BF-101/anserve-do-not-disturb`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ doNotDisturb: false, mode: 'today' })
    });
    assert.strictEqual(dndOffRes.status, 200);

    const maidAfterOffRes = await fetch(`${BASE_URL}/api/reservations/checkouts?date=${todayStr}`, {
      headers: { Authorization: `Bearer ${maidToken}` }
    });
    const maidCardsAfterOff = await maidAfterOffRes.json();
    const reappeared101 = maidCardsAfterOff.find(c => String(c.flatNumber) === '101');
    assert.ok(reappeared101, 'Flat 101 must reappear for maids after DND is disabled');
    assert.strictEqual(reappeared101.doNotDisturb, false);
  });

  it('3. Fast 1-click completion generates ZERO payment, preserves occupancy, stays visible today, and does NOT carry over', async () => {
    // Complete in 1 click (no cleaningStartedAt / 10-min wait)
    const cleanRes = await fetch(`${BASE_URL}/api/cleaning/assignments/${dishesCard101Id}/status`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${maidToken}`
      },
      body: JSON.stringify({ status: 'clean', flatNumber: '101', flatId: 101, date: todayStr })
    });
    assert.strictEqual(cleanRes.status, 200);
    const cleanJson = await cleanRes.json();
    assert.strictEqual(cleanJson.status, 'clean');
    assert.strictEqual(cleanJson.isPaidCleaning, false);
    assert.strictEqual(cleanJson.isVacant, false);

    // Still visible today as clean
    const todayRes = await fetch(`${BASE_URL}/api/reservations/checkouts?date=${todayStr}`, {
      headers: { Authorization: `Bearer ${maidToken}` }
    });
    const todayCards = await todayRes.json();
    const done101 = todayCards.find(c => String(c.flatNumber) === '101');
    assert.ok(done101, 'Completed breakfast_dishes card must remain visible today');
    assert.strictEqual(done101.cleaningRequest.status, 'clean');
    assert.strictEqual(done101.isOccupied, true);
    assert.strictEqual(done101.isVacant, false);

    // Analytics report -> R$ 0,00 and 0 paid cleanings for maid 2
    const reportRes = await fetch(`${BASE_URL}/api/analytics/report?startDate=${yesterdayStr}&endDate=${dayAfterStr}`, {
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    assert.strictEqual(reportRes.status, 200);
    const report = await reportRes.json();
    const maidRow = report.cleaningsByUser.find(u => u.userId === 2);
    assert.strictEqual(maidRow.count, 0, 'breakfast_dishes must NEVER count as paid cleaning');
    assert.strictEqual(maidRow.totalToPay, 0, 'breakfast_dishes must generate R$ 0.00');

    // Cleaning history -> must NOT include breakfast_dishes
    const histRes = await fetch(`${BASE_URL}/api/cleaning/history?startDate=${yesterdayStr}&endDate=${dayAfterStr}`, {
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    const hist = await histRes.json();
    assert.strictEqual(hist.some(h => h.id === dishesCard101Id), false, 'breakfast_dishes must not appear in room cleaning history');

    // Dashboard summary -> does NOT inflate totalClean/totalCheckouts/byUser
    const summaryRes = await fetch(`${BASE_URL}/api/dashboard/summary?date=${todayStr}`, {
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    const summary = await summaryRes.json();
    assert.strictEqual(summary.totalClean, 0, 'totalClean must not include breakfast_dishes');
    assert.strictEqual(summary.totalBreakfastDishesDone, 1, 'totalBreakfastDishesDone must reflect completed dish card');
    assert.strictEqual((summary.byUser || []).some(u => u.userId === 2), false, 'byUser must not count unpaid dish collection');

    // Next day (tomorrowStr): Flat 105 was left dirty today and has NO breakfast order tomorrow -> MUST NOT carry over!
    const tomorrowRes = await fetch(`${BASE_URL}/api/reservations/checkouts?date=${tomorrowStr}`, {
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    const tomorrowCards = await tomorrowRes.json();
    assert.strictEqual(
      tomorrowCards.find(c => String(c.flatNumber) === '105'),
      undefined,
      'Uncompleted breakfast_dishes card must expire at end of day (no carry-over)'
    );
  });

  it('4. Cancelling breakfast order immediately removes uncompleted breakfast_dishes card', async () => {
    const cancelRes = await fetch(`${BASE_URL}/api/breakfast/orders/5005/status`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`
      },
      body: JSON.stringify({ status: 'cancelled' })
    });
    assert.strictEqual(cancelRes.status, 200);

    const checkoutsRes = await fetch(`${BASE_URL}/api/reservations/checkouts?date=${todayStr}`, {
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    const cards = await checkoutsRes.json();
    assert.strictEqual(
      cards.find(c => String(c.flatNumber) === '105'),
      undefined,
      'Flat 105 uncompleted dish card must disappear once its breakfast order is cancelled'
    );
  });

  it('5. Breakfast reservation-context exposes per-date isDndActiveForDate for today vs stay DND modes', async () => {
    // 1. No DND active -> isDndActiveForDate is false for today and tomorrow
    const ctxOffRes = await fetch(`${BASE_URL}/api/breakfast/reservation-context?res=RES-OTA-BF-101`);
    assert.strictEqual(ctxOffRes.status, 200);
    const ctxOff = await ctxOffRes.json();
    assert.strictEqual(ctxOff.reservation.doNotDisturb, false);
    const todayInfoOff = ctxOff.breakfastDates.find(d => d.date === todayStr);
    const tomorrowInfoOff = ctxOff.breakfastDates.find(d => d.date === tomorrowStr);
    assert.strictEqual(todayInfoOff?.isDndActiveForDate, false);
    assert.strictEqual(tomorrowInfoOff?.isDndActiveForDate, false);

    // 2. Activate DND for TODAY only -> true for today, false for tomorrow
    await fetch(`${BASE_URL}/api/pms/guest-portal/RES-OTA-BF-101/anserve-do-not-disturb`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ doNotDisturb: true, mode: 'today' })
    });
    const ctxTodayRes = await fetch(`${BASE_URL}/api/breakfast/reservation-context?res=RES-OTA-BF-101`);
    const ctxToday = await ctxTodayRes.json();
    assert.strictEqual(ctxToday.reservation.doNotDisturb, true);
    assert.strictEqual(ctxToday.breakfastDates.find(d => d.date === todayStr)?.isDndActiveForDate, true);
    assert.strictEqual(ctxToday.breakfastDates.find(d => d.date === tomorrowStr)?.isDndActiveForDate, false);

    // 3. Activate DND for STAY -> true for both today and tomorrow
    await fetch(`${BASE_URL}/api/pms/guest-portal/RES-OTA-BF-101/anserve-do-not-disturb`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ doNotDisturb: true, mode: 'stay' })
    });
    const ctxStayRes = await fetch(`${BASE_URL}/api/breakfast/reservation-context?res=RES-OTA-BF-101`);
    const ctxStay = await ctxStayRes.json();
    assert.strictEqual(ctxStay.breakfastDates.find(d => d.date === todayStr)?.isDndActiveForDate, true);
    assert.strictEqual(ctxStay.breakfastDates.find(d => d.date === tomorrowStr)?.isDndActiveForDate, true);
  });
});
