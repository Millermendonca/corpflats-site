/**
 * Teste Pontual: Troca de Solicitante em Pré-Reserva (Avulsa e Pacote Multi-Flat)
 * Escopo estrito: Valida reenvio automático das mensagens de pré-reserva (link de pagamento + PIX),
 * limpeza de validatedRequesterWhatsapp legado, atualização/cancelamento de lembretes na fila
 * e ausência de spam quando apenas notas internas são editadas.
 */
import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "gfm-req-change-preres-"));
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

import {
  DEFAULT_WHATSAPP_TEMPLATES,
  scheduleUpcomingReservationTriggers,
} from "../artifacts/api-server/zapi-service.mjs";

const serverMod = await import("../artifacts/api-server/demo-server.mjs");
const { httpServer, db, updateMultiFlatPackageFromPayload } = serverMod;

await new Promise((resolve) => {
  if (httpServer.listening) return resolve();
  httpServer.once("listening", resolve);
});
const port = httpServer.address().port;
const baseUrl = `http://127.0.0.1:${port}`;

// Garante 100% modo simulado offline (zero envios externos reais de WhatsApp/E-mail/Inter)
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
      whitelist: [],
      blacklist: [],
    },
  },
};
db.settings = {
  ...(db.settings || {}),
  hotelName: "CorpFlats",
  checkinTime: "14:00",
  checkoutTime: "12:00",
  emailSettings: { enabled: false },
  interConfig: {
    pixKey: "47964813000165",
    clientId: "",
    clientSecret: "",
    certPath: "",
    keyPath: "",
  },
};
db.whatsappTemplates = structuredClone(DEFAULT_WHATSAPP_TEMPLATES);
if (!Array.isArray(db.flats) || db.flats.length < 4) {
  db.flats = [
    { id: 1, number: "113", name: "Flat 113", status: "clean", isActive: true },
    { id: 2, number: "114", name: "Flat 114", status: "clean", isActive: true },
    { id: 3, number: "205", name: "Flat 205", status: "clean", isActive: true },
    { id: 4, number: "206", name: "Flat 206", status: "clean", isActive: true },
  ];
}
db.companies = [
  {
    id: 700,
    corporateName: "Horizonte Energia Ltda",
    tradeName: "Horizonte Energia",
    cnpj: "12.345.678/0001-99",
    phone: "(22) 99911-1111",
    email: "contato@horizonte.com.br",
    requesters: [
      { id: "creq_700_maria", name: "Maria Oliveira", phone: "(22) 99911-1111", email: "maria@horizonte.com.br", role: "RH", isDefault: true },
      { id: "creq_700_joao", name: "João Martins", phone: "(22) 99922-2222", email: "joao@horizonte.com.br", role: "Compras", isDefault: false },
      { id: "creq_700_pedro", name: "Pedro Alves", phone: "(22) 99911-1111", email: "pedro@horizonte.com.br", role: "Operações", isDefault: false },
    ],
  },
];

const waitAsyncTriggers = (ms = 180) => new Promise((r) => setTimeout(r, ms));
const cleanDigits = (p) => String(p || "").replace(/\D/g, "");
const endsWithDigits = (p, tail) => cleanDigits(p).endsWith(cleanDigits(tail));

after(() => {
  try { httpServer?.close(); } catch {}
  try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  setTimeout(() => process.exit(0), 50).unref();
});

test("1. Pré-reserva avulsa (until_2359 sem mudar expiresAt): trocar solicitante limpa validatedRequesterWhatsapp e reenvia link + PIX ao novo solicitante", async () => {
  db.whatsappHistory = [];
  db.whatsappQueue = [];
  const futureExp = new Date(Date.now() + 6 * 3600 * 1000).toISOString();
  const futureRem = new Date(Date.now() + 4 * 3600 * 1000).toISOString();

  const resSeed = {
    id: 88001,
    code: "RES-113-88001",
    flatId: 1,
    flatNumber: "113",
    checkinDate: "2026-12-20",
    checkoutDate: "2026-12-22",
    checkinTime: "14:00",
    checkoutTime: "12:00",
    status: "pre_reserva",
    paymentStatus: "pendente",
    paymentMethod: "pix",
    channel: "whatsapp",
    totalAmount: 500,
    paidAmount: 0,
    dailyRate: 250,
    dailyRates: [
      { date: "2026-12-20", rate: 250, channel: "whatsapp" },
      { date: "2026-12-21", rate: 250, channel: "whatsapp" },
    ],
    charges: [],
    payments: [],
    guestCount: 1,
    adults: 1,
    guestName: "Carlos Hóspede",
    guestPhone: "(22) 98100-0001",
    guestPending: false,
    guests: [{ index: 1, isMain: true, name: "Carlos Hóspede", phone: "(22) 98100-0001" }],
    requesterType: "company",
    requesterIsGuest1: false,
    hideFinancialForGuest: true,
    nfHideFromGuest: true,
    companyId: 700,
    companyName: "Horizonte Energia",
    companyRequesterId: "creq_700_maria",
    requesterName: "Maria Oliveira",
    requesterPhone: "(22) 99911-1111",
    requesterEmail: "maria@horizonte.com.br",
    requesterInfo: {
      companyRequesterId: "creq_700_maria",
      name: "Maria Oliveira",
      phone: "(22) 99911-1111",
      whatsapp: "(22) 99911-1111",
      email: "maria@horizonte.com.br",
    },
    validatedRequesterWhatsapp: "5522999111111", // Cache legado da solicitante antiga!
    requesterPortalToken: "REQ_TEST_SINGLE_001",
    expiresAt: futureExp,
    holdPreset: "until_2359",
    holdDurationMinutes: 360,
    holdDurationLabel: "até 23:59 de hoje",
    sendExpirationReminder: true,
    reminderAt: futureRem,
    pixTxId: "RES11388001PIX",
    pixCopiaECola: "00020126580014br.gov.bcb.pix0136test-pix-res-88001-500005406500.005802BR",
    pixChargedAmount: 500,
    createdAt: new Date(Date.now() - 72 * 3600 * 1000).toISOString(), // > 48h atrás para garantir bypass do limite de 48h!
  };
  db.reservations.push(resSeed);
  db.whatsappHistory.push({
    id: "wah_seed_maria",
    reservationId: 88001,
    reservationCode: "RES-113-88001",
    recipientType: "requester",
    guestPhone: "5522999111111",
    triggerEvent: "pre_reservation_created",
    status: "sent",
    sentAt: new Date(Date.now() - 600000).toISOString(),
  });

  // Edita trocando APENAS o solicitante (Maria -> João), mantendo EXATAMENTE o mesmo expiresAt/flat/datas/valor
  const putResp = await fetch(`${baseUrl}/api/pms/reservations/88001`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      status: "pre_reserva",
      holdPreset: "until_2359",
      expiresAt: futureExp,
      holdDurationMinutes: 360,
      holdDurationLabel: "até 23:59 de hoje",
      requesterType: "company",
      companyId: 700,
      companyName: "Horizonte Energia",
      companyRequesterId: "creq_700_joao",
      requesterName: "João Martins",
      requesterPhone: "(22) 99922-2222",
      requesterEmail: "joao@horizonte.com.br",
      requesterInfo: {
        companyRequesterId: "creq_700_joao",
        name: "João Martins",
        phone: "(22) 99922-2222",
        email: "joao@horizonte.com.br",
        role: "Compras",
      },
    }),
  });
  assert.equal(putResp.status, 200);
  await waitAsyncTriggers();

  const updated = db.reservations.find((r) => r.id === 88001);
  assert.equal(updated.validatedRequesterWhatsapp, undefined, "validatedRequesterWhatsapp antigo deve ser limpo");

  const joaoMsgs = db.whatsappHistory.filter(
    (h) => h.reservationCode === "RES-113-88001" && h.triggerEvent === "pre_reservation_created" && endsWithDigits(h.guestPhone, "22999222222")
  );
  assert.equal(joaoMsgs.length, 1, "Novo solicitante João deve receber a mensagem de pré-reserva");
  assert.match(joaoMsgs[0].message, /Olá,\s*\*João\*/i);
  assert.ok(
    (joaoMsgs[0].buttons || []).some((b) => String(b.url || "").includes("/solicitante/RES-113-88001?t=")),
    "Mensagem deve conter botão com link do portal do solicitante para pagamento"
  );
  assert.ok(
    (joaoMsgs[0].buttons || []).some((b) => b.type === "COPY" && /br\.gov\.bcb\.pix/i.test(String(b.copyCode || ""))),
    "Mensagem deve conter botão de copiar PIX"
  );

  // Maria não recebeu segunda mensagem
  const mariaMsgs = db.whatsappHistory.filter(
    (h) => h.reservationCode === "RES-113-88001" && h.triggerEvent === "pre_reservation_created" && endsWithDigits(h.guestPhone, "22999111111")
  );
  assert.equal(mariaMsgs.length, 1, "Solicitante antiga Maria não deve receber reenvio");
});

test("2. Pré-reserva avulsa: trocar solicitante para outro funcionário com mesmo WhatsApp da empresa reenvia com novo nome; editar só notas internas NÃO faz spam", async () => {
  const beforeCount = db.whatsappHistory.filter((h) => h.reservationCode === "RES-113-88001" && h.triggerEvent === "pre_reservation_created").length;
  const rCur = db.reservations.find((r) => r.id === 88001);

  // Editar apenas observações internas (sem mudar solicitante nem datas/valores/validade)
  const notesResp = await fetch(`${baseUrl}/api/pms/reservations/88001`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      notes: "Nota interna administrativa",
      receptionNotes: "Aviso interno portaria",
      expiresAt: rCur.expiresAt,
      holdPreset: rCur.holdPreset,
    }),
  });
  assert.equal(notesResp.status, 200);
  await waitAsyncTriggers();
  const afterNotesCount = db.whatsappHistory.filter((h) => h.reservationCode === "RES-113-88001" && h.triggerEvent === "pre_reservation_created").length;
  assert.equal(afterNotesCount, beforeCount, "Editar apenas notas internas não deve reenviar pré-reserva");

  // Agora troca de João (22999222222) para Pedro (22999111111, mesmo telefone que Maria já havia usado antes!)
  const pedroResp = await fetch(`${baseUrl}/api/pms/reservations/88001`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      status: "pre_reserva",
      expiresAt: rCur.expiresAt,
      holdPreset: rCur.holdPreset,
      requesterType: "company",
      companyId: 700,
      companyName: "Horizonte Energia",
      companyRequesterId: "creq_700_pedro",
      requesterName: "Pedro Alves",
      requesterPhone: "(22) 99911-1111",
      requesterEmail: "pedro@horizonte.com.br",
      requesterInfo: {
        companyRequesterId: "creq_700_pedro",
        name: "Pedro Alves",
        phone: "(22) 99911-1111",
        email: "pedro@horizonte.com.br",
        role: "Operações",
      },
    }),
  });
  assert.equal(pedroResp.status, 200);
  await waitAsyncTriggers();

  const pedroMsgs = db.whatsappHistory.filter(
    (h) => h.reservationCode === "RES-113-88001" && h.triggerEvent === "pre_reservation_created" && /Pedro/i.test(String(h.message || ""))
  );
  assert.equal(pedroMsgs.length, 1, "Pedro deve receber a pré-reserva mesmo compartilhando telefone antigo da empresa");
});

test("3. Pré-reserva avulsa: alternar guest -> other_person -> guest reenvia pré-reserva e cancela lembrete antigo na fila", async () => {
  const futureExp = new Date(Date.now() + 5 * 3600 * 1000).toISOString();
  const futureRem = new Date(Date.now() + 3 * 3600 * 1000).toISOString();
  const resSeed = {
    id: 88002,
    code: "RES-114-88002",
    flatId: 2,
    flatNumber: "114",
    checkinDate: "2026-12-23",
    checkoutDate: "2026-12-25",
    checkinTime: "14:00",
    checkoutTime: "12:00",
    status: "pre_reserva",
    paymentStatus: "pendente",
    paymentMethod: "pix",
    channel: "whatsapp",
    totalAmount: 480,
    paidAmount: 0,
    dailyRate: 240,
    dailyRates: [
      { date: "2026-12-23", rate: 240, channel: "whatsapp" },
      { date: "2026-12-24", rate: 240, channel: "whatsapp" },
    ],
    charges: [],
    payments: [],
    guestCount: 1,
    adults: 1,
    guestName: "Marcos Titular",
    guestPhone: "(22) 99933-3333",
    guests: [{ index: 1, isMain: true, name: "Marcos Titular", phone: "(22) 99933-3333" }],
    requesterType: "guest",
    requesterIsGuest1: true,
    hideFinancialForGuest: false,
    nfHideFromGuest: false,
    expiresAt: futureExp,
    holdPreset: "until_2359",
    holdDurationMinutes: 300,
    holdDurationLabel: "até 23:59 de hoje",
    sendExpirationReminder: true,
    reminderAt: futureRem,
    pixTxId: "RES11488002PIX",
    pixCopiaECola: "00020126580014br.gov.bcb.pix0136test-pix-res-88002-480005406480.005802BR",
    pixChargedAmount: 480,
    createdAt: new Date().toISOString(),
  };
  db.reservations.push(resSeed);
  scheduleUpcomingReservationTriggers(db, null);

  const initialGuestReminder = db.whatsappQueue.find(
    (q) => q.reservationCode === "RES-114-88002" && q.triggerEvent === "pre_reservation_expiring_soon" && q.status === "scheduled" && endsWithDigits(q.guestPhone, "22999333333")
  );
  assert.ok(initialGuestReminder, "Lembrete inicial deve estar agendado para o telefone de Marcos");

  // Também semeia um lembrete legado com recipientType='guest' para validar o cancelamento de tipo obsoleto
  const legacyGuestTypedReminder = {
    id: "q_legacy_guest_88002",
    reservationId: 88002,
    reservationCode: "RES-114-88002",
    triggerEvent: "pre_reservation_expiring_soon",
    recipientType: "guest",
    guestPhone: "5522999333333",
    status: "scheduled",
    scheduledFor: futureRem,
  };
  db.whatsappQueue.push(legacyGuestTypedReminder);

  // 3a) Muda de Próprio Hóspede (Marcos) para Terceiro (Ana)
  const toThirdResp = await fetch(`${baseUrl}/api/pms/reservations/88002`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      status: "pre_reserva",
      expiresAt: futureExp,
      holdPreset: "until_2359",
      requesterType: "other_person",
      requesterIsGuest1: false,
      hideFinancialForGuest: true,
      nfHideFromGuest: true,
      requesterName: "Ana Terceira",
      requesterPhone: "(22) 99944-4444",
      requesterEmail: "ana@terceira.com",
      requesterInfo: {
        name: "Ana Terceira",
        phone: "(22) 99944-4444",
        email: "ana@terceira.com",
      },
    }),
  });
  assert.equal(toThirdResp.status, 200);
  await waitAsyncTriggers();
  scheduleUpcomingReservationTriggers(db, null);

  const anaMsgs = db.whatsappHistory.filter(
    (h) => h.reservationCode === "RES-114-88002" && h.triggerEvent === "pre_reservation_created" && endsWithDigits(h.guestPhone, "22999444444")
  );
  assert.equal(anaMsgs.length, 1, "Nova solicitante Ana deve receber pré-reserva");
  assert.ok(resSeed.requesterPortalToken, "Token do portal do solicitante deve ser garantido na reserva");
  assert.equal(legacyGuestTypedReminder.status, "cancelled", "Lembrete legado com recipientType diferente deve ser cancelado");
  const activeRemindersAfterAna = db.whatsappQueue.filter(
    (q) => q.reservationCode === "RES-114-88002" && q.triggerEvent === "pre_reservation_expiring_soon" && q.status === "scheduled"
  );
  assert.equal(activeRemindersAfterAna.length, 1, "Deve haver exatamente 1 lembrete ativo na fila");
  assert.ok(endsWithDigits(activeRemindersAfterAna[0].guestPhone, "22999444444"), "Lembrete agendado deve apontar para Ana");

  // 3b) Volta de Terceiro (Ana) para Próprio Hóspede (Marcos)
  const backGuestResp = await fetch(`${baseUrl}/api/pms/reservations/88002`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      status: "pre_reserva",
      expiresAt: futureExp,
      holdPreset: "until_2359",
      requesterType: "guest",
      requesterIsGuest1: true,
      requesterInfo: null,
      requesterName: "Marcos Titular",
      requesterPhone: "(22) 99933-3333",
      requesterEmail: "",
      companyId: null,
      companyName: "",
    }),
  });
  assert.equal(backGuestResp.status, 200);
  await waitAsyncTriggers();
  scheduleUpcomingReservationTriggers(db, null);

  const marcosMsgs = db.whatsappHistory.filter(
    (h) => h.reservationCode === "RES-114-88002" && h.triggerEvent === "pre_reservation_created" && endsWithDigits(h.guestPhone, "22999333333")
  );
  assert.equal(marcosMsgs.length, 1, "Marcos deve receber a pré-reserva ao voltar a ser o solicitante");
  const activeRemindersAfterMarcos = db.whatsappQueue.filter(
    (q) => q.reservationCode === "RES-114-88002" && q.triggerEvent === "pre_reservation_expiring_soon" && q.status === "scheduled"
  );
  assert.equal(activeRemindersAfterMarcos.length, 1, "Deve haver exatamente 1 lembrete ativo na fila após voltar para Marcos");
  assert.ok(endsWithDigits(activeRemindersAfterMarcos[0].guestPhone, "22999333333"), "Lembrete agendado deve voltar a apontar para Marcos (não mais para Ana)");
});

test("4. Pacote Multi-Flat (updateMultiFlatPackageFromPayload): trocar solicitante limpa validatedRequesterWhatsapp e dispara pré-reserva consolidada ao novo solicitante", async () => {
  const pkgCode = "PKG-REQSW1";
  const futureExp = new Date(Date.now() + 6 * 3600 * 1000).toISOString();
  const basePkgRes = {
    packageId: pkgCode,
    packageCode: pkgCode,
    isPackageReservation: true,
    packageTotalFlats: 2,
    checkinDate: "2026-12-26",
    checkoutDate: "2026-12-28",
    status: "pre_reserva",
    paymentStatus: "pendente",
    paymentMethod: "pix",
    channel: "whatsapp",
    totalAmount: 500,
    paidAmount: 0,
    dailyRate: 250,
    dailyRates: [
      { date: "2026-12-26", rate: 250, channel: "whatsapp" },
      { date: "2026-12-27", rate: 250, channel: "whatsapp" },
    ],
    charges: [],
    payments: [],
    guestCount: 1,
    adults: 1,
    requesterType: "other_person",
    requesterIsGuest1: false,
    hideFinancialForGuest: true,
    nfHideFromGuest: true,
    requesterName: "Antiga Solicitante",
    requesterPhone: "(22) 99955-5555",
    requesterEmail: "antiga@pkg.com",
    requesterInfo: { name: "Antiga Solicitante", phone: "(22) 99955-5555", whatsapp: "(22) 99955-5555", email: "antiga@pkg.com" },
    validatedRequesterWhatsapp: "5522999555555",
    requesterPortalToken: "REQ_PKG_SWAP_001",
    expiresAt: futureExp,
    holdPreset: "until_2359",
    holdDurationMinutes: 360,
    holdDurationLabel: "até 23:59 de hoje",
    sendExpirationReminder: true,
    pixTxId: "PKGREQSW1PIX",
    pixCopiaECola: "00020126580014br.gov.bcb.pix0136test-pix-pkg-10000054071000.005802BR",
    pixChargedAmount: 1000,
    packagePixTxId: "PKGREQSW1PIX",
    packagePixCopiaECola: "00020126580014br.gov.bcb.pix0136test-pix-pkg-10000054071000.005802BR",
    packagePixChargedAmount: 1000,
    createdAt: new Date().toISOString(),
  };
  db.reservations.push(
    { ...structuredClone(basePkgRes), id: 88101, code: "RES-205-88101", packageIndex: 1, isPackagePrimary: true, flatId: 3, flatNumber: "205", guestName: "Hóspede Flat 1" },
    { ...structuredClone(basePkgRes), id: 88102, code: "RES-206-88102", packageIndex: 2, isPackagePrimary: false, flatId: 4, flatNumber: "206", guestName: "Hóspede Flat 2" }
  );

  await updateMultiFlatPackageFromPayload(
    pkgCode,
    {
      channel: "whatsapp",
      status: "pre_reserva",
      holdPreset: "until_2359",
      expiresAt: futureExp,
      requesterType: "other_person",
      requesterName: "Roberto Novo",
      requesterPhone: "(22) 99966-6666",
      requesterEmail: "roberto@pkg.com",
      requesterInfo: { name: "Roberto Novo", phone: "(22) 99966-6666", email: "roberto@pkg.com" },
      paymentStatus: "pendente",
      paidAmount: 0,
      payments: [],
      packageFlats: [
        {
          id: 88101,
          flatId: 3,
          checkinDate: "2026-12-26",
          checkoutDate: "2026-12-28",
          guestCount: 1,
          guestName: "Hóspede Flat 1",
          dailyRates: [
            { date: "2026-12-26", rate: 250, channel: "whatsapp" },
            { date: "2026-12-27", rate: 250, channel: "whatsapp" },
          ],
          charges: [],
        },
        {
          id: 88102,
          flatId: 4,
          checkinDate: "2026-12-26",
          checkoutDate: "2026-12-28",
          guestCount: 1,
          guestName: "Hóspede Flat 2",
          dailyRates: [
            { date: "2026-12-26", rate: 250, channel: "whatsapp" },
            { date: "2026-12-27", rate: 250, channel: "whatsapp" },
          ],
          charges: [],
        },
      ],
    },
    { baseUrl: "https://corpflats.com.br", sourceLabel: "Teste" }
  );

  const pkgFlatsAfter = db.reservations.filter((r) => r.packageCode === pkgCode);
  for (const fl of pkgFlatsAfter) {
    assert.equal(fl.validatedRequesterWhatsapp, undefined, "validatedRequesterWhatsapp antigo deve ser limpo em todos os flats do pacote");
  }

  const robertoMsgs = db.whatsappHistory.filter(
    (h) => h.packageCode === pkgCode && h.triggerEvent === "pre_reservation_created" && endsWithDigits(h.guestPhone, "22999666666")
  );
  assert.ok(robertoMsgs.length >= 1, "Novo solicitante Roberto deve receber mensagem consolidada do pacote");
  assert.match(robertoMsgs[0].message, /Olá,\s*\*Roberto\*/i);
  assert.ok(
    (robertoMsgs[0].buttons || []).some((b) => String(b.url || "").includes(`/solicitante/${pkgCode}?t=`)),
    "Mensagem do pacote deve conter link do portal do pacote para pagamento"
  );
  assert.ok(
    (robertoMsgs[0].buttons || []).some((b) => b.type === "COPY" && /br\.gov\.bcb\.pix/i.test(String(b.copyCode || ""))),
    "Mensagem do pacote deve conter botão de copiar PIX consolidado"
  );

  // 4b) Editar solicitante via PUT individual no Flat 2 do pacote propaga para o Flat 1 (primário) e envia para Patrícia
  const singlePkgPutResp = await fetch(`${baseUrl}/api/pms/reservations/88102`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      status: "pre_reserva",
      expiresAt: futureExp,
      holdPreset: "until_2359",
      requesterType: "other_person",
      requesterName: "Patrícia Atualizada",
      requesterPhone: "(22) 99977-7777",
      requesterEmail: "patricia@pkg.com",
      requesterInfo: { name: "Patrícia Atualizada", phone: "(22) 99977-7777", email: "patricia@pkg.com" },
    }),
  });
  assert.equal(singlePkgPutResp.status, 200);
  await waitAsyncTriggers(250);

  const flat1Synced = db.reservations.find((r) => r.id === 88101);
  assert.equal(flat1Synced.requesterName, "Patrícia Atualizada", "Flat primário do pacote deve sincronizar o novo solicitante");
  const patriciaMsgs = db.whatsappHistory.filter(
    (h) => h.packageCode === pkgCode && h.triggerEvent === "pre_reservation_created" && endsWithDigits(h.guestPhone, "22999777777")
  );
  assert.ok(patriciaMsgs.length >= 1, "Patrícia deve receber a mensagem consolidada do pacote ao editar via PUT individual");
});
