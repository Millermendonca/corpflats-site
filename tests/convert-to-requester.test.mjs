/**
 * Teste Pontual: Fluxo "Não sou eu o hóspede" (Hóspede → Solicitante)
 * Escopo estrito:
 * 1. Elegibilidade no Portal do Hóspede (/api/pms/guest-portal/:code) e Pré-Check-in (/api/pms/pre-checkin/:code)
 * 2. Travas de validação (telefone igual ao solicitante, nome incompleto, acompanhante duplicado)
 * 3. Conversão completa de reserva Airbnb para Solicitante (other_person):
 *    - Promove titular original para solicitante com token REQ_*
 *    - Ativa sigilo financeiro no Portal do Hóspede e limpa rascunhos/docs antigos
 *    - Preserva o registro CRM original da solicitante e cria/vincula registro separado para o hóspede
 *    - Cancela lembretes antigos de estadia agendados para a solicitante
 *    - Dispara boas-vindas sem valores para o novo hóspede e confirmação com Portal do Solicitante para a solicitante
 *    - Oculta opção e bloqueia nova conversão após concluída (409)
 * 4. Portal do Solicitante (/api/pms/requester-portal/:code) retorna metadados OTA + financeiro completo
 * 5. Bloqueio quando pré-check-in já foi concluído
 */
import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "gfm-convert-requester-"));
const tmpDbPath = path.join(tmpDir, "test-db.json");
process.env.NODE_ENV = "test";
process.env.PORT = "0";
process.env.DATA_FILE = tmpDbPath;
process.env.DATABASE_URL = "";
process.env.INTER_CLIENT_ID = "";
process.env.INTER_CLIENT_SECRET = "";
process.env.INTER_CERT_BASE64 = "";
process.env.INTER_KEY_BASE64 = "";
delete process.env.ZAPI_DISABLE_ALL;

import { DEFAULT_WHATSAPP_TEMPLATES } from "../artifacts/api-server/zapi-service.mjs";

const serverMod = await import("../artifacts/api-server/demo-server.mjs");
const { httpServer, db } = serverMod;

await new Promise((resolve) => {
  if (httpServer.listening) return resolve();
  httpServer.once("listening", resolve);
});
const port = httpServer.address().port;
const baseUrl = `http://127.0.0.1:${port}`;

// Modo 100% simulado offline (zero disparos externos reais)
db.zapiConfig = {
  ...(db.zapiConfig || {}),
  enabled: true,
  instanceId: "",
  token: "",
  clientToken: "",
  testModeOnly: false,
  channels: {
    ...(db.zapiConfig?.channels || {}),
    guest_schedule: {
      ...(db.zapiConfig?.channels?.guest_schedule || {}),
      id: "guest_schedule",
      enabled: true,
      testMode: false,
      paused: false,
    },
  },
};
db.whatsappTemplates = JSON.parse(JSON.stringify(DEFAULT_WHATSAPP_TEMPLATES));
db.whatsappQueue = [];
db.whatsappHistory = [];
db.emailQueue = [];
db.guests = [];
db.reservations = [];

const futureCheckin = "2027-03-10";
const futureCheckout = "2027-03-13";

// Seed: reserva Airbnb individual (2 hóspedes) criada originalmente no nome da compradora
db.guests.push({
  id: 501,
  guestCode: "HOSP-00501",
  name: "Mariana Costa",
  fullName: "Mariana Costa",
  phone: "22999110001",
  whatsapp: "22999110001",
  email: "mariana.costa@example.com",
  cpf: "11122233344",
  document: "11122233344",
});

db.reservations.push({
  id: 9501,
  code: "RES-301-9501",
  flatId: 1,
  flatNumber: "301",
  channel: "airbnb",
  status: "confirmada",
  paymentStatus: "pago_total",
  paymentMethod: "airbnb",
  totalAmount: 960,
  paidAmount: 960,
  checkinDate: futureCheckin,
  checkoutDate: futureCheckout,
  checkinTime: "14:00",
  checkoutTime: "12:00",
  guestCount: 2,
  adults: 2,
  guestId: 501,
  guestCode: "HOSP-00501",
  guestName: "Mariana",
  guestPhone: "22999110001",
  guestEmail: "mariana.costa@example.com",
  guestDocument: "11122233344",
  docPhotoUrl: "https://example.com/mariana-doc.jpg",
  requesterType: "guest",
  preCheckinCompleted: false,
  fnhrCompleted: false,
  guests: [
    {
      index: 1,
      isMain: true,
      guestId: 501,
      guestCode: "HOSP-00501",
      name: "Mariana",
      phone: "22999110001",
      email: "mariana.costa@example.com",
      cpf: "11122233344",
      document: "11122233344",
      hasCompletedCheckin: false,
    },
  ],
});

// Agenda um lembrete antigo de estadia para o telefone da Mariana (deve ser cancelado após conversão)
db.whatsappQueue.push({
  id: "q_old_mariana_precheckin",
  reservationId: 9501,
  reservationCode: "RES-301-9501",
  triggerEvent: "pre_checkin_reminder",
  templateId: "tpl_pre_checkin_reminder",
  recipientType: "guest",
  guestName: "Mariana",
  guestPhone: "5522999110001",
  status: "scheduled",
  scheduledFor: "2027-03-09T12:00:00.000Z",
});

// Seed 2: reserva com pré-check-in já concluído (NÃO pode converter)
db.reservations.push({
  id: 9502,
  code: "RES-302-9502",
  flatId: 2,
  flatNumber: "302",
  channel: "site",
  status: "confirmada",
  paymentStatus: "pago_total",
  paymentMethod: "pix",
  totalAmount: 500,
  paidAmount: 500,
  checkinDate: futureCheckin,
  checkoutDate: futureCheckout,
  guestCount: 1,
  adults: 1,
  guestName: "Lucas Ferreira",
  guestPhone: "22999220002",
  requesterType: "guest",
  preCheckinCompleted: true,
  fnhrCompleted: true,
});

after(() => {
  try {
    httpServer.close();
  } catch {}
  try {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  } catch {}
});

test("1. Portal do Hóspede e Pré-Check-in exibem canConvertToRequester=true antes da conversão e false quando pré-check-in concluído", async () => {
  const gpRes = await fetch(`${baseUrl}/api/pms/guest-portal/RES-301-9501`);
  assert.equal(gpRes.status, 200);
  const gpJson = await gpRes.json();
  assert.equal(gpJson.canConvertToRequester, true);
  assert.equal(gpJson.isSeparateRequester, false);

  const pcRes = await fetch(`${baseUrl}/api/pms/pre-checkin/RES-301-9501?guest=1`);
  assert.equal(pcRes.status, 200);
  const pcJson = await pcRes.json();
  assert.equal(pcJson.canConvertToRequester, true);
  assert.equal(pcJson.reservation.requesterPortalToken, undefined, "Pré-check-in nunca deve vazar requesterPortalToken");

  // Reserva com pré-check-in já concluído
  const gpDoneRes = await fetch(`${baseUrl}/api/pms/guest-portal/RES-302-9502`);
  const gpDoneJson = await gpDoneRes.json();
  assert.equal(gpDoneJson.canConvertToRequester, false);

  const convDoneRes = await fetch(`${baseUrl}/api/pms/guest-portal/RES-302-9502/convert-to-requester`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      guestName: "Carlos Eduardo",
      guestPhone: "22999887766",
    }),
  });
  assert.equal(convDoneRes.status, 409);
  const convDoneJson = await convDoneRes.json();
  assert.equal(convDoneJson.code, "PRE_CHECKIN_COMPLETED");
});

test("2. Validações bloqueiam telefone repetido da solicitante e nome incompleto", async () => {
  const badNameRes = await fetch(`${baseUrl}/api/pms/guest-portal/RES-301-9501/convert-to-requester`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      requesterName: "Mariana Costa",
      guestName: "Carlos",
      guestPhone: "22998887766",
    }),
  });
  assert.equal(badNameRes.status, 400);

  const samePhoneRes = await fetch(`${baseUrl}/api/pms/guest-portal/RES-301-9501/convert-to-requester`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      requesterName: "Mariana Costa",
      requesterPhone: "22999110001",
      guestName: "Carlos Eduardo Souza",
      guestPhone: "(22) 99911-0001",
    }),
  });
  assert.equal(samePhoneRes.status, 400);
  const samePhoneJson = await samePhoneRes.json();
  assert.equal(samePhoneJson.requesterPhoneConflict, true);
});

test("3. Conversão Airbnb -> Solicitante funciona de ponta a ponta (portais, privacidade, CRM, fila e disparos)", async () => {
  const convRes = await fetch(`${baseUrl}/api/pms/guest-portal/RES-301-9501/convert-to-requester`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      requesterName: "Mariana Costa",
      requesterPhone: "22999110001",
      requesterEmail: "mariana.costa@example.com",
      guestName: "Carlos Eduardo Souza",
      guestPhone: "22998887766",
      guest2InformLater: true,
    }),
  });
  assert.equal(convRes.status, 200);
  const convJson = await convRes.json();
  assert.equal(convJson.success, true);
  assert.ok(typeof convJson.requesterPortalToken === "string" && convJson.requesterPortalToken.length >= 16);
  assert.ok(convJson.requesterPortalUrl.includes(`/solicitante/RES-301-9501?t=${convJson.requesterPortalToken}`));

  // Verifica estado da reserva
  const resObj = db.reservations.find((x) => x.code === "RES-301-9501");
  assert.equal(resObj.requesterType, "other_person");
  assert.equal(resObj.requesterIsGuest1, false);
  assert.equal(resObj.requesterName, "Mariana Costa");
  assert.equal(resObj.requesterPhone, "22999110001");
  assert.equal(resObj.hideFinancialForGuest, true);
  assert.equal(resObj.nfHideFromGuest, true);
  assert.equal(resObj.guestName, "Carlos Eduardo Souza");
  assert.equal(resObj.guestPhone, "22998887766");
  assert.equal(resObj.guestDocument, "", "CPF da solicitante deve ser limpo da ficha do novo hóspede");
  assert.equal(resObj.guestEmail, "", "E-mail da solicitante deve ser limpo da ficha do novo hóspede");
  assert.equal(resObj.docPhotoUrl, null, "Documento da solicitante deve ser limpo da ficha do novo hóspede");
  assert.equal(resObj.guest2InformLater, true);

  // CRM da solicitante preservado intacto e novo CRM criado para o hóspede
  const marianaCrm = db.guests.find((g) => g.id === 501);
  assert.equal(marianaCrm.name, "Mariana Costa");
  assert.equal(marianaCrm.phone, "22999110001");
  assert.notEqual(resObj.guestId, 501);
  const carlosCrm = db.guests.find((g) => g.id === resObj.guestId);
  assert.equal(carlosCrm.name, "Carlos Eduardo Souza");
  assert.equal(carlosCrm.phone, "22998887766");

  // Lembrete antigo da solicitante cancelado na fila
  const oldQueueItem = db.whatsappQueue.find((q) => q.id === "q_old_mariana_precheckin");
  assert.equal(oldQueueItem.status, "cancelled");

  // Disparos: novo hóspede recebeu boas-vindas e solicitante recebeu confirmação com Portal do Solicitante
  assert.ok(
    Array.isArray(convJson.dispatchedGuestStages) && convJson.dispatchedGuestStages.length >= 1,
    "Deve ter disparado boas-vindas ao novo hóspede"
  );
  assert.equal(convJson.requesterNotified, true, "Solicitante deve ter recebido confirmação do Portal do Solicitante");

  // Portal do Hóspede agora oculta financeiro e oculta botão "Não sou eu o hóspede"
  const gpAfterRes = await fetch(`${baseUrl}/api/pms/guest-portal/RES-301-9501`);
  const gpAfterJson = await gpAfterRes.json();
  assert.equal(gpAfterJson.isSeparateRequester, true);
  assert.equal(gpAfterJson.hideFinancialForGuest, true);
  assert.equal(gpAfterJson.canConvertToRequester, false);
  assert.equal(gpAfterJson.reservation.guestName, "Carlos Eduardo Souza");

  // Pré-Check-in agora também oculta o botão
  const pcAfterRes = await fetch(`${baseUrl}/api/pms/pre-checkin/RES-301-9501?guest=1`);
  const pcAfterJson = await pcAfterRes.json();
  assert.equal(pcAfterJson.canConvertToRequester, false);
  assert.equal(pcAfterJson.isSeparateRequester, true);
  assert.equal(pcAfterJson.hideFinancialForGuest, true);

  // Nova tentativa de conversão é bloqueada pelo backend (409)
  const retryRes = await fetch(`${baseUrl}/api/pms/guest-portal/RES-301-9501/convert-to-requester`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      guestName: "Outro Hospede",
      guestPhone: "22997776655",
    }),
  });
  assert.equal(retryRes.status, 409);

  // Portal do Solicitante sem token retorna apenas escopo guests_only (zero financeiro / zero token)
  const reqPortalNoTok = await fetch(`${baseUrl}/api/pms/requester-portal/RES-301-9501`);
  assert.equal(reqPortalNoTok.status, 200);
  const reqPortalNoTokJson = await reqPortalNoTok.json();
  assert.equal(reqPortalNoTokJson.accessScope, "guests_only");
  assert.equal(reqPortalNoTokJson.requesterPortalToken, null);
  assert.equal(reqPortalNoTokJson.reservation?.totalAmount, undefined);

  // Portal do Solicitante com token retorna escopo full + metadados OTA + financeiro completo
  const reqPortalOk = await fetch(
    `${baseUrl}/api/pms/requester-portal/RES-301-9501?t=${encodeURIComponent(convJson.requesterPortalToken)}`
  );
  assert.equal(reqPortalOk.status, 200);
  const reqPortalJson = await reqPortalOk.json();
  assert.equal(reqPortalJson.accessScope, "full");
  assert.equal(reqPortalJson.requester.name, "Mariana Costa");
  assert.equal(reqPortalJson.reservation.channel, "airbnb");
  assert.equal(reqPortalJson.reservation.isOtaPackage, true);
  assert.equal(reqPortalJson.reservation.isPaid, true);
  assert.equal(reqPortalJson.reservation.totalAmount, 960);
  assert.equal(reqPortalJson.reservation.guestName, "Carlos Eduardo Souza");
});
