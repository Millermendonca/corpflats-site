import assert from "node:assert/strict";

process.env.NODE_ENV = "test";
process.env.PORT = "0";
process.env.DATABASE_URL = "";

const { buildReadOnlyFlatStatusBoard, httpServer, resolveSpaOpenGraphMetadata, db } = await import(
  "../artifacts/api-server/demo-server.mjs"
);

const BASE_FLATS = [
  { id: 1, number: "113", floor: 1, isActive: true },
  { id: 2, number: "114", floor: 1, isActive: true },
  { id: 3, number: "116", floor: 1, isActive: true },
  { id: 4, number: "211", floor: 2, isActive: true },
  { id: 5, number: "212", floor: 2, isActive: true },
  { id: 6, number: "215", floor: 2, isActive: true },
  { id: 7, number: "313", floor: 3, isActive: true },
  { id: 8, number: "408", floor: 4, isActive: true },
  { id: 10, number: "509", floor: 5, isActive: true },
  { id: 11, number: "511", floor: 5, isActive: true },
  { id: 12, number: "512", floor: 5, isActive: true },
  { id: 13, number: "605", floor: 6, isActive: true },
  { id: 14, number: "712", floor: 7, isActive: true },
  { id: 15, number: "715", floor: 7, isActive: true },
  { id: 16, number: "904", floor: 9, isActive: true },
  { id: 17, number: "905", floor: 9, isActive: true },
  { id: 18, number: "907", floor: 9, isActive: true },
  { id: 19, number: "1004", floor: 10, isActive: true },
  { id: 20, number: "1304", floor: 13, isActive: true },
];

try {
  // Referência de horário: 2026-11-30 às 11:30 BRT (14:30 UTC) — antes das 14:00 padrão
  const refMorningBr = new Date("2026-11-30T14:30:00.000Z");

  const mockDb = {
    settings: { checkinTime: "14:00", checkoutTime: "12:00" },
    flats: structuredClone(BASE_FLATS),
    reservations: [
      // Flat 114: Check-out hoje PENDENTE (hóspede ainda não saiu) -> OCUPADO (não entrar)
      {
        id: 101,
        code: "RES-114",
        flatId: 2,
        flatNumber: "114",
        guestName: "João Pendente",
        guestPhone: "5522999990001",
        guestDocument: "11122233344",
        checkinDate: "2026-11-28",
        checkoutDate: "2026-11-30",
        status: "confirmada",
      },
      // Flat 116: Check-out hoje JÁ REALIZADO, sem entrada hoje -> VAZIO (pode entrar)
      {
        id: 102,
        code: "RES-116",
        flatId: 3,
        flatNumber: "116",
        guestName: "Maria Saiu",
        guestPhone: "5522999990002",
        checkinDate: "2026-11-29",
        checkoutDate: "2026-11-30",
        status: "checked_out",
        checkoutDone: true,
        actualCheckoutAt: "2026-11-30T13:10:00.000Z",
      },
      // Flat 211 (Giro Estágio 1): Hóspede anterior JÁ FEZ CHECK-OUT + Novo hóspede entra hoje, mas AINDA SUJO -> VAZIO!
      {
        id: 103,
        code: "RES-211-OUT",
        flatId: 4,
        flatNumber: "211",
        guestName: "Carlos Saiu",
        checkinDate: "2026-11-29",
        checkoutDate: "2026-11-30",
        status: "checked_out",
        checkoutDone: true,
      },
      {
        id: 104,
        code: "RES-211-IN",
        flatId: 4,
        flatNumber: "211",
        guestName: "Ana Chega Hoje",
        guestPhone: "5522999990004",
        checkinDate: "2026-11-30",
        checkoutDate: "2026-12-02",
        status: "confirmada",
        fnhrCompleted: true, // Assinou FNRH antecipada, mas não entrou fisicamente!
      },
      // Flat 212 (Giro Estágio 2): Hóspede anterior saiu + Camareira EM LIMPEZA AGORA + Novo hóspede hoje -> EM LIMPEZA
      {
        id: 105,
        code: "RES-212-OUT",
        flatId: 5,
        flatNumber: "212",
        guestName: "Pedro Saiu",
        checkinDate: "2026-11-28",
        checkoutDate: "2026-11-30",
        checkoutDone: true,
        status: "checked_out",
      },
      {
        id: 106,
        code: "RES-212-IN",
        flatId: 5,
        flatNumber: "212",
        guestName: "Beatriz Chega Hoje",
        checkinDate: "2026-11-30",
        checkoutDate: "2026-12-01",
        status: "confirmada",
      },
      // Flat 215 (Giro Estágio 3a): Hóspede anterior saiu + LIMPO + MSG DE FLAT LIBERADO ENVIADA -> CUIDADO (PODE JÁ TER GENTE!)
      {
        id: 107,
        code: "RES-215-OUT",
        flatId: 6,
        flatNumber: "215",
        guestName: "Lucas Saiu",
        checkinDate: "2026-11-29",
        checkoutDate: "2026-11-30",
        checkoutDone: true,
        status: "checked_out",
      },
      {
        id: 108,
        code: "RES-215-IN",
        flatId: 6,
        flatNumber: "215",
        guestName: "Fernanda Liberada",
        guestPhone: "5522999990008",
        checkinDate: "2026-11-30",
        checkoutDate: "2026-12-03",
        status: "confirmada",
        roomReadySentDate: "2026-11-30",
        roomReadySentAt: "2026-11-30T14:15:00.000Z", // 11:15 BRT
      },
      // Flat 313: Limpo desde ontem + Hóspede OTA entra às 14:00, ainda 11:30 BRT e sem msg enviada -> ATENÇÃO (caution_checkin_today)
      {
        id: 109,
        code: "RES-313-OTA",
        flatId: 7,
        flatNumber: "313",
        guestName: "Ricardo Booking",
        channel: "booking",
        checkinDate: "2026-11-30",
        checkoutDate: "2026-12-02",
        checkinTime: "14:00",
        status: "confirmada",
      },
      // Flat 511: Hóspede entra hoje e CLICOU NO LINK "Já entrei" -> OCUPADO
      {
        id: 110,
        code: "RES-511-IN",
        flatId: 11,
        flatNumber: "511",
        guestName: "Juliana Já Entrou",
        checkinDate: "2026-11-30",
        checkoutDate: "2026-12-02",
        status: "confirmada",
        guestSelfCheckin: true,
        guestSelfCheckinAt: "2026-11-30T14:00:00.000Z",
      },
      // Flat 512: Hóspede em estadia contínua (Stayover) -> OCUPADO
      {
        id: 111,
        code: "RES-512-STAY",
        flatId: 12,
        flatNumber: "512",
        guestName: "Marcos Morador",
        checkinDate: "2026-11-27",
        checkoutDate: "2026-12-04",
        status: "confirmada",
      },
      // Flat 605: Pré-reserva não paga (PIX pendente) -> ignorada, deve seguir VAZIO
      {
        id: 112,
        code: "RES-605-PRE",
        flatId: 13,
        flatNumber: "605",
        guestName: "Lead Carrinho",
        channel: "site",
        checkinDate: "2026-11-30",
        checkoutDate: "2026-12-02",
        status: "pre_reserva",
        paymentStatus: "pendente",
      },
    ],
    cleaningRequests: [
      { id: 1, flatId: 4, flatNumber: "211", requestDate: "2026-11-30", status: "dirty" },
      { id: 2, flatId: 5, flatNumber: "212", requestDate: "2026-11-30", status: "in_progress" },
      { id: 3, flatId: 6, flatNumber: "215", requestDate: "2026-11-30", status: "clean", completedAt: "2026-11-30T14:10:00.000Z" },
    ],
    serviceOrders: [],
    observations: [],
    whatsappHistory: [],
    auditLogs: [],
  };

  const beforeJson = JSON.stringify(mockDb);
  const boardMorning = buildReadOnlyFlatStatusBoard(mockDb, refMorningBr);
  const afterJson = JSON.stringify(mockDb);

  // 1. Garantia de Imutabilidade (Zero Alterações no Banco)
  assert.equal(afterJson, beforeJson, "buildReadOnlyFlatStatusBoard não pode mutar nenhum dado em db");
  assert.equal(boardMorning.readOnly, true);
  assert.equal(boardMorning.summary.total, 19);

  const byNum = Object.fromEntries(boardMorning.flats.map((f) => [f.flatNumber, f]));

  // 2. Flat 113: Vazio & Limpo sem entrada hoje
  assert.equal(byNum["113"].state, "vacant_clean");
  assert.equal(byNum["113"].canEnter, "yes");
  assert.equal(byNum["113"].statusBadge, "VAZIO");

  // 3. Flat 114: Check-out hoje pendente -> Ocupado
  assert.equal(byNum["114"].state, "occupied");
  assert.equal(byNum["114"].canEnter, "no");
  assert.equal(byNum["114"].hasCheckoutToday, true);
  assert.equal(byNum["114"].isCheckedOutToday, false);

  // 4. Flat 116: Check-out já feito hoje, sem entrada -> Vazio
  assert.equal(byNum["116"].state, "vacant_dirty");
  assert.equal(byNum["116"].canEnter, "yes");
  assert.equal(byNum["116"].statusBadge, "VAZIO");
  assert.equal(byNum["116"].isCheckedOutToday, true);

  // 5. Flat 211: Check-out já feito + entrada hoje, mas AINDA SUJO -> VAZIO!
  assert.equal(byNum["211"].state, "vacant_dirty");
  assert.equal(byNum["211"].canEnter, "yes");
  assert.equal(byNum["211"].statusBadge, "VAZIO");
  assert.equal(byNum["211"].isCheckedOutToday, true);
  assert.equal(byNum["211"].hasCheckinToday, true);

  // 6. Flat 212: Em limpeza agora
  assert.equal(byNum["212"].state, "cleaning");
  assert.equal(byNum["212"].canEnter, "cleaning");

  // 7. Flat 215: Check-out feito + Limpo + Msg de Flat Liberado enviada às 11:15 -> CUIDADO (PODE TER GENTE!)
  assert.equal(byNum["215"].state, "caution_released");
  assert.equal(byNum["215"].canEnter, "caution_high");
  assert.equal(byNum["215"].statusBadge, "PODE TER GENTE");
  assert.equal(byNum["215"].roomReadyMsgSent, true);
  assert.equal(byNum["215"].roomReadySentTimeBr, "11:15");

  // 8. Flat 313: Às 11:30 BRT (Booking 12h/14h sem msg enviada ainda) -> caution_checkin_today
  assert.equal(byNum["313"].state, "caution_checkin_today");
  assert.equal(byNum["313"].canEnter, "caution_medium");
  assert.equal(byNum["313"].roomReadyMsgSent, false);

  // Mas às 14:30 BRT (17:30 UTC), mesmo sem msg WhatsApp, o horário de check-in abriu -> escala para caution_released!
  const boardAfternoon = buildReadOnlyFlatStatusBoard(mockDb, new Date("2026-11-30T17:30:00.000Z"));
  const flat313Afternoon = boardAfternoon.flats.find((f) => f.flatNumber === "313");
  assert.equal(flat313Afternoon.state, "caution_released");
  assert.equal(flat313Afternoon.canEnter, "caution_high");

  // 9. Flat 511 (Guest clicou "Já entrei") & Flat 512 (Stayover) -> OCUPADO
  assert.equal(byNum["511"].state, "occupied");
  assert.equal(byNum["511"].isPhysicallyCheckedIn, true);
  assert.equal(byNum["512"].state, "occupied");

  // 10. Flat 605 (Pré-reserva não paga) -> VAZIO
  assert.equal(byNum["605"].state, "vacant_clean");
  assert.equal(byNum["605"].canEnter, "yes");

  // 11. Garantia de Privacidade (LGPD): nenhum nome, telefone, CPF ou código de reserva exposto
  const rawSerialized = JSON.stringify(boardMorning);
  assert.equal(rawSerialized.includes("João Pendente"), false);
  assert.equal(rawSerialized.includes("Fernanda Liberada"), false);
  assert.equal(rawSerialized.includes("5522999990008"), false);
  assert.equal(rawSerialized.includes("11122233344"), false);
  assert.equal(rawSerialized.includes("RES-215-IN"), false);

  // 12. Teste HTTP real na porta efêmera: GET funciona e POST é bloqueado (somente leitura)
  if (!httpServer.listening) {
    await new Promise((resolve) => httpServer.once("listening", resolve));
  }
  const addr = httpServer.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  assert.ok(port > 0, "Servidor de teste deve estar ouvindo em porta efêmera");

  const getRes = await fetch(`http://127.0.0.1:${port}/api/public/flats-status`);
  assert.equal(getRes.status, 200);
  assert.equal(getRes.headers.get("x-robots-tag"), "noindex, nofollow");
  const getJson = await getRes.json();
  assert.equal(getJson.success, true);
  assert.equal(getJson.readOnly, true);

  const postRes = await fetch(`http://127.0.0.1:${port}/api/public/flats-status`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ flatNumber: "113", status: "dirty" }),
  });
  assert.notEqual(postRes.status, 200, "POST em rota somente leitura jamais pode retornar 200");

  // 13. Teste de OpenGraph Metadata e HTML da rota pública /status-flats
  const ogMeta = resolveSpaOpenGraphMetadata({ path: "/status-flats", originalUrl: "/status-flats", query: {} }, mockDb);
  assert.match(ogMeta.title, /Status dos Flats/i);

  const htmlRes = await fetch(`http://127.0.0.1:${port}/status-flats`);
  assert.equal(htmlRes.status, 200);
  const htmlText = await htmlRes.text();
  assert.match(htmlText, /Status dos Flats ao Vivo \(Somente Leitura\)/i);
  assert.match(htmlText, /noindex,\s*nofollow/i);

  // 14. Regressão #INS-070: limpeza antiga concluída com effectiveDate hoje (carry-over de requestDate anterior) NÃO marca check-out falso
  const carryOverDb = structuredClone(mockDb);
  carryOverDb.cleaningRequests = [
    ...(carryOverDb.cleaningRequests || []),
    {
      id: 999,
      flatId: 2,
      flatNumber: "114",
      requestDate: "2026-11-28",
      effectiveDate: "2026-11-30",
      status: "clean",
      reservationCode: "RES-OLD-114",
      completedAt: "2026-11-28T13:00:00.000Z",
    },
  ];
  const carryBoard = buildReadOnlyFlatStatusBoard(carryOverDb, refMorningBr);
  const f114Carry = carryBoard.flats.find((x) => x.flatNumber === "114");
  assert.equal(f114Carry?.state, "occupied", "Card carry-over de data anterior não deve dar baixa falsa de check-out");
  assert.equal(f114Carry?.canEnter, "no");
  assert.equal(f114Carry?.isCheckedOutToday, false);

  // 15. Regressão #INS-070: validação real de :token em /api/public/flats-status/:token e bloqueio sem token quando configurado
  const forgedTokenRes = await fetch(`http://127.0.0.1:${port}/api/public/flats-status/token-invalido-forjado-999`);
  assert.equal(forgedTokenRes.status, 403, "Qualquer :token inválido na URL deve ser rejeitado com HTTP 403");

  const prevTokenSetting = db.settings?.publicFlatsStatusToken;
  try {
    if (!db.settings) db.settings = {};
    db.settings.publicFlatsStatusToken = "tok_prestador_seguro_2026";

    const bareBlockedRes = await fetch(`http://127.0.0.1:${port}/api/public/flats-status`);
    assert.equal(bareBlockedRes.status, 403, "Sem token quando publicFlatsStatusToken está ativo deve retornar 403");

    const validTokenRes = await fetch(`http://127.0.0.1:${port}/api/public/flats-status/tok_prestador_seguro_2026`);
    assert.equal(validTokenRes.status, 200, "Com token configurado válido deve retornar 200");
    const validTokenJson = await validTokenRes.json();
    assert.equal(validTokenJson.success, true);
  } finally {
    if (db.settings) {
      if (prevTokenSetting === undefined) delete db.settings.publicFlatsStatusToken;
      else db.settings.publicFlatsStatusToken = prevTokenSetting;
    }
  }

  console.log("✅ [PASS] Todos os 15 cenários do Painel Somente Leitura de Status dos Flats validados com sucesso!");
  httpServer.close();
  process.exit(0);
} catch (err) {
  console.error("❌ [FAIL] Erro no teste:", err);
  try {
    httpServer.close();
  } catch {}
  process.exit(1);
}
