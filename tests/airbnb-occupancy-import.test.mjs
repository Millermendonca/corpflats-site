import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import http from "node:http";
import express from "express";

import {
  resolveChannexOccupancyAndPets,
  normalizeChannexBookingRevision,
  processIncomingOTA,
  routeToQuarantine,
  handleOtaModification,
} from "../artifacts/api-server/wbp/inbox.mjs";
import {
  createWbpCallbackRouter,
  WbpBackgroundWorker,
} from "../artifacts/api-server/wbp/callbacks.mjs";

function makeBaseDb() {
  return {
    settings: {
      baseUrl: "https://corpflats.com.br",
      wbp_integration_mode: "auto",
      channex_config: {
        environment: "staging",
        propertyId: "0f29f1e1-b970-456c-9950-6f11f7a535b8",
        roomTypeId: "888b5a90-09cd-40e9-81fb-087127663233",
        ratePlanSemCafeId: "4269b8b7-d443-4522-a8ed-0c9f0153ae51",
        ratePlanComCafeId: "2c43ec3b-0cdc-45ed-8dde-210af7d6aa26",
      },
    },
    tariffSettings: {
      baseDailyRate: 170,
      cleaningFeeNet: 50,
      petFeeNet: 40,
    },
    flats: [
      { id: 16, number: "116", colName: "116 casal", bedType: "casal", isActive: true, status: "available" },
      { id: 17, number: "114", colName: "114 casal", bedType: "casal", isActive: true, status: "available" },
      { id: 18, number: "113", colName: "113 casal", bedType: "casal", isActive: true, status: "available" },
    ],
    guests: [],
    reservations: [],
    wbpInbox: [],
    wbpQuarantine: [],
  };
}

function makeAirbnbPayload({
  id = "rev_1",
  bookingId = "bkg_1",
  uniqueId = "HM100001",
  guestName = "Lucas",
  guestSurname = "Paixão",
  checkin = "2027-08-10",
  checkout = "2027-08-13",
  topOccupancy = undefined,
  roomOccupancy = { adults: 1, children: 0, infants: 0 },
  roomGuests = undefined,
  rawMessage = undefined,
  notes = "",
  meta = undefined,
  roomMeta = undefined,
  rooms = null,
} = {}) {
  return {
    id,
    type: "booking_revision",
    attributes: {
      id,
      booking_id: bookingId,
      unique_id: uniqueId,
      ota_reservation_code: uniqueId,
      ota_name: "Airbnb",
      status: "new",
      arrival_date: checkin,
      departure_date: checkout,
      amount: "618.00",
      currency: "BRL",
      payment_collect: "ota",
      notes,
      ...(topOccupancy !== undefined ? { occupancy: topOccupancy } : {}),
      ...(rawMessage !== undefined ? { raw_message: rawMessage } : {}),
      ...(meta !== undefined ? { meta } : {}),
      customer: { name: guestName, surname: guestSurname, mail: "", phone: "" },
      rooms: rooms || [
        {
          room_type_id: "888b5a90-09cd-40e9-81fb-087127663233",
          rate_plan_id: "4269b8b7-d443-4522-a8ed-0c9f0153ae51",
          checkin_date: checkin,
          checkout_date: checkout,
          amount: "618.00",
          occupancy: roomOccupancy,
          ...(roomGuests !== undefined ? { guests: roomGuests } : {}),
          ...(roomMeta !== undefined ? { meta: roomMeta } : {}),
          days: {
            "2027-08-10": "170.00",
            "2027-08-11": "170.00",
            "2027-08-12": "170.00",
          },
        },
      ],
    },
  };
}

function makeInMemoryStorage() {
  const processed = new Set();
  return {
    async recordRawPayload() {
      return `raw_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    },
    async isAlreadyProcessed(k) {
      return processed.has(k);
    },
    async claimForProcessing(k) {
      if (processed.has(k)) return { shouldProcess: false };
      return {
        shouldProcess: true,
        async release(res, err) {
          if (!err) processed.add(k);
        },
      };
    },
    async getUnprocessedPayloads() {
      return [];
    },
  };
}

test("1. Single-room Airbnb com 1 adulto + 1 bebê (infants=1) preserva guestCount=2 e infants=1 no processIncomingOTA", async () => {
  const db = makeBaseDb();
  const payload = makeAirbnbPayload({
    id: "rev_infant_1",
    bookingId: "bkg_infant_1",
    uniqueId: "HMINFANT01",
    roomOccupancy: { adults: 1, children: 0, infants: 1 },
    topOccupancy: { adults: 1, children: 0, infants: 1 },
  });

  const res = await processIncomingOTA(payload, { db, skipOtaChatWelcome: true });
  assert.equal(res.success, true, JSON.stringify(res));
  const saved = db.reservations.find((r) => r.id === res.reservationId);
  assert.equal(saved.adults, 1);
  assert.equal(saved.children, 0);
  assert.equal(saved.infants, 1);
  assert.equal(saved.guestCount, 2);
  assert.equal(saved.guestsCount, 2);
  assert.equal(saved.numGuests, 2);
});

test("2. Channex r.guests no formato nativo { name, surname } com 2 hóspedes importa guestCount=2 ponta a ponta", async () => {
  const db = makeBaseDb();
  const payload = makeAirbnbPayload({
    id: "rev_guests_arr_1",
    bookingId: "bkg_guests_arr_1",
    uniqueId: "HMGUESTS02",
    roomOccupancy: { adults: 1, children: 0, infants: 0 },
    roomGuests: [
      { name: "Lucas", surname: "Paixão" },
      { name: "Marina", surname: "Paixão" },
    ],
  });

  const norm = normalizeChannexBookingRevision(payload, db);
  assert.equal(norm.adults, 2);
  assert.equal(norm.guestCount, 2);
  assert.equal(norm.channexRooms[0].guestCount, 2);

  const res = await processIncomingOTA(payload, { db, skipOtaChatWelcome: true });
  assert.equal(res.success, true);
  const saved = db.reservations.find((r) => r.id === res.reservationId);
  assert.equal(saved.adults, 2);
  assert.equal(saved.guestCount, 2);
});

test("3. Booking-level attrs.occupancy (adults=2 ou children=1) prevalece sobre room.occupancy subdimensionado (adults=1) em single-room", async () => {
  const db = makeBaseDb();
  const payloadAdults = makeAirbnbPayload({
    id: "rev_top_occ_1",
    bookingId: "bkg_top_occ_1",
    uniqueId: "HMTOPOCC01",
    topOccupancy: { adults: 2, children: 0, infants: 0 },
    roomOccupancy: { adults: 1, children: 0, infants: 0 },
  });
  const r1 = await processIncomingOTA(payloadAdults, { db, skipOtaChatWelcome: true });
  assert.equal(r1.success, true);
  const s1 = db.reservations.find((r) => r.id === r1.reservationId);
  assert.equal(s1.adults, 2);
  assert.equal(s1.guestCount, 2);

  const payloadChild = makeAirbnbPayload({
    id: "rev_top_occ_2",
    bookingId: "bkg_top_occ_2",
    uniqueId: "HMTOPOCC02",
    checkin: "2027-08-20",
    checkout: "2027-08-22",
    topOccupancy: { adults: 1, children: 1, infants: 0 },
    roomOccupancy: { adults: 1, children: 0, infants: 0 },
  });
  const r2 = await processIncomingOTA(payloadChild, { db, skipOtaChatWelcome: true });
  assert.equal(r2.success, true);
  const s2 = db.reservations.find((r) => r.id === r2.reservationId);
  assert.equal(s2.adults, 1);
  assert.equal(s2.children, 1);
  assert.equal(s2.guestCount, 2);
});

test("4. raw_message aninhado/double-encoded/truncado e blindagem contra person_capacity/max_guests/guests_included", async () => {
  const db = makeBaseDb();

  // 4A. Double-encoded JSON wrapped in data.reservation
  const doubleEncoded = JSON.stringify(
    JSON.stringify({
      data: {
        reservation: {
          confirmation_code: "HMDOUBLE2",
          number_of_guests: 2,
          guest_details: { number_of_adults: 2, number_of_children: 0, number_of_infants: 0 },
        },
      },
    })
  );
  const resA = await processIncomingOTA(
    makeAirbnbPayload({
      id: "rev_raw_dbl",
      bookingId: "bkg_raw_dbl",
      uniqueId: "HMDOUBLE2",
      roomOccupancy: { adults: 1, children: 0, infants: 0 },
      rawMessage: doubleEncoded,
    }),
    { db, skipOtaChatWelcome: true }
  );
  assert.equal(resA.success, true);
  assert.equal(db.reservations.find((r) => r.id === resA.reservationId).guestCount, 2);

  // 4B. Truncated/malformed JSON string fallback
  const truncatedRaw = '{"reservation":{"confirmation_code":"HMTRUNC2","number_of_guests":2,"guest_details":{"number_of_adults":2';
  const occTrunc = resolveChannexOccupancyAndPets(
    { occupancy: { adults: 1, children: 0, infants: 0 } },
    { raw_message: truncatedRaw },
    [],
    []
  );
  assert.equal(occTrunc.adults, 2);
  assert.equal(occTrunc.guestCount, 2);

  // 4C. Guard: listing.person_capacity=4, max_guests=4, guests_included=2 MUST NOT inflate genuine 1-guest booking!
  const occGuard1 = resolveChannexOccupancyAndPets(
    { occupancy: { adults: 1, children: 0, infants: 0 } },
    {
      raw_message: JSON.stringify({
        reservation: {
          number_of_guests: 1,
          guest_details: { number_of_adults: 1, number_of_children: 0, number_of_infants: 0 },
        },
        listing: {
          person_capacity: 4,
          max_guests: 4,
          guests_included: 2,
          adults: 4,
        },
      }),
      notes: "Listing Base Price: 170.00\nExtra Guest Fee: 0.00\nMax Guests: 3\nCleaning Fee: 108.00",
    },
    [],
    []
  );
  assert.equal(occGuard1.adults, 1);
  assert.equal(occGuard1.guestCount, 1);

  // 4D. Positive Extra Guest Fee (>0) on 1-adult payload bumps to at least 2 guests
  const occExtraFee = resolveChannexOccupancyAndPets(
    { occupancy: { adults: 1, children: 0, infants: 0 } },
    { notes: "Listing Base Price: 190.00\nExtra Guest Fee: 35.00" },
    [],
    []
  );
  assert.equal(occExtraFee.guestCount, 2);
  assert.equal(occExtraFee.adults, 2);
});

test("5. Multi-room NÃO infla ocupação de cada quarto com o total booking-level de attrs.occupancy ou raw_message", async () => {
  const db = makeBaseDb();
  const payloadMulti = makeAirbnbPayload({
    id: "rev_multi_1",
    bookingId: "bkg_multi_1",
    uniqueId: "HMMULTI01",
    topOccupancy: { adults: 3, children: 0, infants: 0 },
    rawMessage: JSON.stringify({ reservation: { number_of_guests: 3, guest_details: { number_of_adults: 3 } } }),
    rooms: [
      {
        room_type_id: "888b5a90-09cd-40e9-81fb-087127663233",
        rate_plan_id: "4269b8b7-d443-4522-a8ed-0c9f0153ae51",
        checkin_date: "2027-09-01",
        checkout_date: "2027-09-03",
        amount: "400.00",
        occupancy: { adults: 2, children: 0, infants: 0 },
        days: { "2027-09-01": "200.00", "2027-09-02": "200.00" },
      },
      {
        room_type_id: "888b5a90-09cd-40e9-81fb-087127663233",
        rate_plan_id: "4269b8b7-d443-4522-a8ed-0c9f0153ae51",
        checkin_date: "2027-09-01",
        checkout_date: "2027-09-03",
        amount: "400.00",
        occupancy: { adults: 1, children: 0, infants: 0 },
        days: { "2027-09-01": "200.00", "2027-09-02": "200.00" },
      },
    ],
  });

  const norm = normalizeChannexBookingRevision(payloadMulti, db);
  assert.equal(norm.channexRooms[0].guestCount, 2);
  assert.equal(norm.channexRooms[1].guestCount, 1);
  assert.equal(norm.guestCount, 3);
  assert.equal(norm.adults, 3);
});

test("6. Webhook POST /channex e pollChannexFeed buscam getBookingRevisionById (raw_message) ANTES de dar ACK", async () => {
  const db = makeBaseDb();
  const storage = makeInMemoryStorage();
  const callOrder = [];

  const fullRevision = makeAirbnbPayload({
    id: "rev_enrich_wh_1",
    bookingId: "bkg_enrich_wh_1",
    uniqueId: "HMENRICH01",
    roomOccupancy: { adults: 1, children: 0, infants: 0 },
    rawMessage: JSON.stringify({
      reservation: {
        number_of_guests: 2,
        guest_details: { number_of_adults: 2, number_of_children: 0, number_of_infants: 0 },
      },
    }),
  });

  const mockChannexClient = {
    apiKey: "test-key",
    propertyId: "0f29f1e1-b970-456c-9950-6f11f7a535b8",
    async getBookingRevisionById(revId) {
      callOrder.push(`get:${revId}`);
      return { data: fullRevision };
    },
    async ackBookingRevision(revId) {
      callOrder.push(`ack:${revId}`);
      return { meta: { message: "Success" } };
    },
  };

  const testHmacSecret = "test-channex-hmac-secret";
  const app = express();
  app.use(
    "/api/callback",
    createWbpCallbackRouter({
      db,
      storage,
      channexClient: mockChannexClient,
      webhookSecret: testHmacSecret,
    })
  );

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();

  try {
    // Webhook sends inline rooms with occupancy.adults=1 and NO raw_message
    const inlineWithoutRaw = makeAirbnbPayload({
      id: "rev_enrich_wh_1",
      bookingId: "bkg_enrich_wh_1",
      uniqueId: "HMENRICH01",
      roomOccupancy: { adults: 1, children: 0, infants: 0 },
    });

    const rawBodyStr = JSON.stringify({
      event: "booking_new",
      property_id: "0f29f1e1-b970-456c-9950-6f11f7a535b8",
      payload: inlineWithoutRaw.attributes,
    });
    const tsSec = Math.floor(Date.now() / 1000);
    const sigHex = crypto
      .createHmac("sha256", testHmacSecret)
      .update(`${tsSec}.${rawBodyStr}`)
      .digest("hex");

    const resp = await fetch(`http://127.0.0.1:${port}/api/callback/channex`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-hmac-timestamp": String(tsSec),
        "x-hmac-signature-256": sigHex,
      },
      body: rawBodyStr,
    });
    const body = await resp.json();
    assert.equal(body.status, "ok", `HTTP ${resp.status} body=${JSON.stringify(body)}`);
    assert.deepEqual(callOrder, ["get:rev_enrich_wh_1", "ack:rev_enrich_wh_1"]);
    const saved = db.reservations.find((r) => r.otaReservationCode === "HMENRICH01");
    assert.ok(saved, "Reserva deve ter sido criada");
    assert.equal(saved.guestCount, 2, "Deve importar 2 hóspedes a partir do raw_message obtido antes do ACK");
    assert.equal(saved.adults, 2);
  } finally {
    server.close();
  }

  // Feed polling enrichment test
  const feedCallOrder = [];
  const feedItemNoRaw = makeAirbnbPayload({
    id: "rev_enrich_feed_2",
    bookingId: "bkg_enrich_feed_2",
    uniqueId: "HMENRICH02",
    checkin: "2027-09-10",
    checkout: "2027-09-12",
    roomOccupancy: { adults: 1, children: 0, infants: 0 },
  });
  const fullFeedRev = makeAirbnbPayload({
    id: "rev_enrich_feed_2",
    bookingId: "bkg_enrich_feed_2",
    uniqueId: "HMENRICH02",
    checkin: "2027-09-10",
    checkout: "2027-09-12",
    roomOccupancy: { adults: 1, children: 0, infants: 0 },
    rawMessage: JSON.stringify({ reservation: { number_of_guests: 2 } }),
  });

  const worker = new WbpBackgroundWorker({
    db,
    storage,
    channexClient: {
      apiKey: "test-key",
      propertyId: "0f29f1e1-b970-456c-9950-6f11f7a535b8",
      async getBookingRevisionsFeed() {
        return { data: [feedItemNoRaw], meta: { total: 1 } };
      },
      async getBookingRevisionById(revId) {
        feedCallOrder.push(`get:${revId}`);
        return { data: fullFeedRev };
      },
      async ackBookingRevision(revId) {
        feedCallOrder.push(`ack:${revId}`);
        return { meta: { message: "Success" } };
      },
    },
  });

  const feedOut = await worker.pollChannexFeed({ enrichMissingRawMessage: true });
  assert.equal(feedOut.success, true);
  assert.deepEqual(feedCallOrder, ["get:rev_enrich_feed_2", "ack:rev_enrich_feed_2"]);
  const savedFeed = db.reservations.find((r) => r.otaReservationCode === "HMENRICH02");
  assert.ok(savedFeed);
  assert.equal(savedFeed.guestCount, 2);
});

test("7. routeToQuarantine e handleOtaModification preservam infants e guestCount", () => {
  const db = makeBaseDb();
  const payload = makeAirbnbPayload({
    id: "rev_q_1",
    bookingId: "bkg_q_1",
    uniqueId: "HMQUAR01",
    roomOccupancy: { adults: 1, children: 0, infants: 1 },
  });
  const norm = normalizeChannexBookingRevision(payload, db);
  const qRec = routeToQuarantine({ db, booking: norm, reason: "OVERBOOKING" });
  assert.equal(qRec.adults, 1);
  assert.equal(qRec.infants, 1);
  assert.equal(qRec.guestCount, 2);

  // Modification updating 1 -> 2 (1 adult + 1 infant)
  db.reservations.push({
    id: 901,
    code: "RES-116-9010",
    flatId: 16,
    flatNumber: "116",
    channel: "airbnb",
    status: "confirmada",
    checkinDate: "2027-08-10",
    checkoutDate: "2027-08-13",
    externalOrderId: "HMQUAR01",
    otaReservationCode: "HMQUAR01",
    channexBookingId: "bkg_q_1",
    adults: 1,
    children: 0,
    infants: 0,
    guestCount: 1,
  });
  const modOut = handleOtaModification({ db, normalized: norm });
  assert.equal(modOut.success, true);
  assert.equal(db.reservations[0].guestCount, 2);
  assert.equal(db.reservations[0].infants, 1);
});
