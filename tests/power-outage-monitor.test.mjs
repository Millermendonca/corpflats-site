import test from "node:test";
import assert from "node:assert/strict";
import {
  ensurePowerOutageCollections,
  signTuyaRequest,
  fetchTuyaDeviceStatus,
  clearTuyaTokenCacheForTests,
  evaluateCamposStormCondition,
  resolvePowerOutageRecipients,
  resolvePowerRecoveryRecipients,
  renderPowerOutageTemplate,
  buildSofiaPowerOutageContext,
  createPowerOutageController
} from "../artifacts/api-server/power-outage-service.mjs";
import { clearGoogleMapsPlatformCachesForTests } from "../artifacts/api-server/google-maps-platform-service.mjs";
import { abrirChamadoManutencaoTool } from "../artifacts/api-server/agent-architecture.mjs";

function makeBrasiliaMs(dateStr, timeStr) {
  return new Date(`${dateStr}T${timeStr}:00-03:00`).getTime();
}

function buildSampleDb() {
  const db = {
    flats: [
      { id: 1, number: "113" },
      { id: 2, number: "211" },
      { id: 3, number: "313" },
      { id: 4, number: "408" },
      { id: 5, number: "509" },
      { id: 6, number: "511" },
      { id: 7, number: "605" },
      { id: 8, number: "712" },
      { id: 9, number: "904" }
    ],
    reservations: [
      // 1. Stayover em curso + acompanhante com WhatsApp válido
      {
        id: 101,
        code: "RES-509-0101",
        flatId: 5,
        flatNumber: "509",
        status: "confirmada",
        checkinDate: "2026-12-01",
        checkoutDate: "2026-12-05",
        guestName: "Carlos Eduardo Mendes",
        guestPhone: "22999001111",
        guests: [
          { index: 1, name: "Carlos Eduardo Mendes", phone: "22999001111" },
          { index: 2, name: "Marina Costa", phone: "22999002222" }
        ]
      },
      // 2. Check-in HOJE sem check-in físico (entra só >= 10:00)
      {
        id: 102,
        code: "RES-211-0102",
        flatId: 2,
        flatNumber: "211",
        status: "confirmada",
        checkinDate: "2026-12-02",
        checkoutDate: "2026-12-04",
        guestName: "Ana Paula Lima",
        guestPhone: "22999003333"
      },
      // 3. Check-in HOJE COM check-in físico antecipado (já entrou às 08:30!)
      {
        id: 103,
        code: "RES-313-0103",
        flatId: 3,
        flatNumber: "313",
        status: "hospedado",
        checkinDate: "2026-12-02",
        checkoutDate: "2026-12-04",
        actualCheckinAt: "2026-12-02T11:30:00.000Z",
        guestName: "Bruno Alves",
        guestPhone: "22999004444"
      },
      // 4. Check-out HOJE normal (entra até 12:00, sai às 12:01)
      {
        id: 104,
        code: "RES-408-0104",
        flatId: 4,
        flatNumber: "408",
        status: "confirmada",
        checkinDate: "2026-11-30",
        checkoutDate: "2026-12-02",
        checkoutTime: "12:00",
        guestName: "Diego Ferreira",
        guestPhone: "22999005555"
      },
      // 5. Check-out HOJE COM Late Check-out aprovado até 16:00
      {
        id: 105,
        code: "RES-605-0105",
        flatId: 7,
        flatNumber: "605",
        status: "confirmada",
        checkinDate: "2026-11-30",
        checkoutDate: "2026-12-02",
        checkoutTime: "16:00",
        guestName: "Fernanda Rocha",
        guestPhone: "22999006666"
      },
      // 6. Check-out HOJE JÁ INFORMADO (checkoutDone = true) -> NUNCA entra!
      {
        id: 106,
        code: "RES-712-0106",
        flatId: 8,
        flatNumber: "712",
        status: "confirmada",
        checkinDate: "2026-11-30",
        checkoutDate: "2026-12-02",
        checkoutDone: true,
        guestName: "Gustavo Pinto",
        guestPhone: "22999007777"
      },
      // 7. Reserva B2B/Agência onde o telefone no campo guestPhone é o mesmo do solicitante/agência -> BLOQUEADO!
      {
        id: 107,
        code: "RES-904-0107",
        flatId: 9,
        flatNumber: "904",
        status: "confirmada",
        channel: "b2b",
        agencyName: "Copastur",
        requesterType: "agency",
        requesterIsGuest1: false,
        requesterPhone: "11988880000",
        checkinDate: "2026-12-01",
        checkoutDate: "2026-12-05",
        guestName: "Hóspede Corporativo",
        guestPhone: "11988880000"
      },
      // 8. Mesmo telefone do Carlos (509) em um segundo flat (511) -> deve deduplicar e agrupar unitsLabel "509, 511"
      {
        id: 108,
        code: "RES-511-0108",
        flatId: 6,
        flatNumber: "511",
        status: "confirmada",
        checkinDate: "2026-12-01",
        checkoutDate: "2026-12-05",
        guestName: "Carlos Eduardo Mendes",
        guestPhone: "22999001111"
      },
      // 9. Reserva cancelada -> ignorada
      {
        id: 109,
        code: "RES-113-0109",
        flatId: 1,
        flatNumber: "113",
        status: "cancelada",
        checkinDate: "2026-12-01",
        checkoutDate: "2026-12-05",
        guestName: "Cancelado Teste",
        guestPhone: "22999009999"
      }
    ],
    cleaningRequests: [],
    whatsappHistory: [],
    whatsappQueue: [],
    broadcastCampaigns: [],
    serviceOrders: [],
    observations: [],
    settings: { adminWhatsApp: "5522997124021", checkoutTime: "12:00" }
  };
  ensurePowerOutageCollections(db);
  return db;
}

test("1. Público-alvo respeita 09:59 vs 10:00 (check-in hoje), check-in físico, 12:00 vs late check-out, check-out informado, acompanhantes e bloqueio B2B", () => {
  const db = buildSampleDb();

  // Às 09:55: Ana (check-in hoje sem físico) NÃO entra; Bruno (check-in físico) ENTRA; Diego (checkout 12h) ENTRA; Fernanda (late 16h) ENTRA; Gustavo (checkoutDone) NÃO entra; Copastur B2B NÃO entra; Carlos + Marina (acomp.) ENTRAM; Carlos agrupa 509, 511!
  const res0955 = resolvePowerOutageRecipients(db, { nowMs: makeBrasiliaMs("2026-12-02", "09:55") });
  const phones0955 = res0955.recipients.map((r) => r.phone);

  assert.ok(phones0955.includes("5522999001111"), "Carlos (stayover) deve estar incluído");
  assert.ok(phones0955.includes("5522999002222"), "Marina (acompanhante) deve estar incluída");
  assert.ok(phones0955.includes("5522999004444"), "Bruno (check-in físico antes das 10h) deve estar incluído");
  assert.ok(phones0955.includes("5522999005555"), "Diego (check-out hoje às 12h) deve estar incluído às 09:55");
  assert.ok(phones0955.includes("5522999006666"), "Fernanda (late check-out 16h) deve estar incluída às 09:55");
  assert.ok(!phones0955.includes("5522999003333"), "Ana (check-in hoje sem físico) NÃO entra antes das 10:00");
  assert.ok(!phones0955.includes("5522999007777"), "Gustavo (check-out já informado) NÃO entra");
  assert.ok(!phones0955.includes("5511988880000"), "Telefone de agência B2B NÃO entra");
  assert.ok(!phones0955.includes("5522999009999"), "Reserva cancelada NÃO entra");

  const carlos = res0955.recipients.find((r) => r.phone === "5522999001111");
  assert.equal(carlos.unitsLabel, "509, 511", "Múltiplos flats do mesmo telefone devem ser agrupados e deduplicados");

  // Às 10:00: Ana (check-in hoje) PASSA A ENTRAR!
  const res1000 = resolvePowerOutageRecipients(db, { nowMs: makeBrasiliaMs("2026-12-02", "10:00") });
  assert.ok(res1000.recipients.some((r) => r.phone === "5522999003333"), "Ana (check-in hoje) deve entrar a partir das 10:00");

  // Às 12:01: Diego (check-out 12:00) SAI; Fernanda (late check-out 16:00) CONTINUA!
  const res1201 = resolvePowerOutageRecipients(db, { nowMs: makeBrasiliaMs("2026-12-02", "12:01") });
  assert.ok(!res1201.recipients.some((r) => r.phone === "5522999005555"), "Diego (checkout 12:00) sai após 12:00");
  assert.ok(res1201.recipients.some((r) => r.phone === "5522999006666"), "Fernanda (late checkout 16:00) permanece às 12:01");

  // Às 16:01: Fernanda também sai
  const res1601 = resolvePowerOutageRecipients(db, { nowMs: makeBrasiliaMs("2026-12-02", "16:01") });
  assert.ok(!res1601.recipients.some((r) => r.phone === "5522999006666"), "Fernanda sai após 16:00");
});

test("2. Restabelecimento notifica apenas quem recebeu o aviso de queda e exclui quem fez check-out durante o apagão", () => {
  const db = buildSampleDb();
  const campId = "bcast_pwr_test_1";
  db.broadcastCampaigns.push({
    id: campId,
    status: "completed",
    recipients: [
      { phone: "5522999001111", name: "Carlos", flatNumber: "509", reservationId: 101, reservationCode: "RES-509-0101", status: "sent" },
      { phone: "5522999005555", name: "Diego", flatNumber: "408", reservationId: 104, reservationCode: "RES-408-0104", status: "sent" },
      { phone: "5522999003333", name: "Ana", flatNumber: "211", reservationId: 102, reservationCode: "RES-211-0102", status: "failed" }
    ]
  });

  // Diego informou check-out enquanto estava sem luz
  db.reservations.find((r) => r.id === 104).checkoutDone = true;

  const recovery = resolvePowerRecoveryRecipients(
    db,
    { id: "pwr_1", outageBroadcastCampaignId: campId },
    { nowMs: makeBrasiliaMs("2026-12-02", "11:30") }
  );

  assert.equal(recovery.recipients.length, 1);
  assert.equal(recovery.recipients[0].phone, "5522999001111", "Apenas Carlos (enviado e ainda hospedado) recebe volta");
  assert.equal(recovery.skippedCheckedOut.length, 1, "Diego deve ser filtrado por ter feito check-out no intervalo");
});

test("3. Cruzamento climático rigoroso: diferencia temporal real vs céu limpo/chuvisco + fallback Open-Meteo", async () => {
  const prevKey = process.env.GOOGLE_PLACES_API_KEY;
  process.env.GOOGLE_PLACES_API_KEY = "test_fake_key";
  clearGoogleMapsPlatformCachesForTests();

  try {
    // Caso A: Chuva fraca e vento calmo -> NÃO é temporal
    const mildFetch = async (url) => ({
      ok: true,
      json: async () =>
        String(url).includes("currentConditions")
          ? {
              weatherCondition: { type: "LIGHT_RAIN", description: { text: "Chuva fraca" } },
              temperature: { degrees: 24 },
              wind: { speed: { value: 14 }, gust: { value: 22 } },
              precipitation: { qpf: { quantity: 1.2 }, probability: { percent: 60 } }
            }
          : { forecastDays: [] }
    });
    const mildRes = await evaluateCamposStormCondition({ fetchImpl: mildFetch });
    assert.equal(mildRes.ok, true);
    assert.equal(mildRes.source, "google_weather");
    assert.equal(mildRes.isStormActive, false, "Chuva fraca não pode disparar mensagem de temporal");

    // Caso B: Tempestade / vento >= 40 km/h -> É temporal
    const stormFetch = async (url) => ({
      ok: true,
      json: async () =>
        String(url).includes("currentConditions")
          ? {
              weatherCondition: { type: "THUNDERSTORM", description: { text: "Tempestade" } },
              temperature: { degrees: 21 },
              wind: { speed: { value: 46 }, gust: { value: 64 } },
              precipitation: { qpf: { quantity: 14.5 }, probability: { percent: 95 } }
            }
          : { forecastDays: [] }
    });
    const stormRes = await evaluateCamposStormCondition({ fetchImpl: stormFetch });
    assert.equal(stormRes.ok, true);
    assert.equal(stormRes.isStormActive, true, "Tempestade com ventos fortes deve ativar modo temporal");

    // Caso C: Falha na Google Weather API -> Fallback automático para Open-Meteo (WMO 95 = Tempestade)
    const fallbackFetch = async (url) => {
      if (String(url).includes("weather.googleapis.com")) {
        return { ok: false, status: 503, text: async () => "Service Unavailable" };
      }
      return {
        ok: true,
        json: async () => ({
          current: {
            weather_code: 95,
            temperature_2m: 22.1,
            precipitation: 9.8,
            wind_speed_10m: 38,
            wind_gusts_10m: 62
          }
        })
      };
    };
    const fbRes = await evaluateCamposStormCondition({ fetchImpl: fallbackFetch });
    assert.equal(fbRes.ok, true);
    assert.equal(fbRes.source, "open_meteo");
    assert.equal(fbRes.isStormActive, true, "Fallback Open-Meteo deve detectar WMO 95 + rajada 62 km/h");
  } finally {
    if (prevKey === undefined) delete process.env.GOOGLE_PLACES_API_KEY;
    else process.env.GOOGLE_PLACES_API_KEY = prevKey;
    clearGoogleMapsPlatformCachesForTests();
  }
});

test("4. Assinatura Tuya OpenAPI v2.0 HMAC-SHA256 e consulta de dispositivo", async () => {
  clearTuyaTokenCacheForTests();
  const signed = signTuyaRequest({
    clientId: "test_client",
    secret: "test_secret",
    method: "GET",
    pathWithQuery: "/v1.0/token?grant_type=1",
    timestamp: "1700000000000"
  });
  assert.match(signed.sign, /^[A-F0-9]{64}$/, "Assinatura Tuya deve ser HMAC-SHA256 uppercase de 64 hex chars");

  const mockTuyaFetch = async (url) => {
    if (String(url).includes("/v1.0/token")) {
      return {
        ok: true,
        text: async () => JSON.stringify({ success: true, result: { access_token: "tok_123", expire_time: 7200 } })
      };
    }
    return {
      ok: true,
      text: async () => JSON.stringify({ success: true, result: { id: "dev_1", name: "Tomada Sensor Soho", online: false } })
    };
  };

  const dev = await fetchTuyaDeviceStatus(
    { region: "us", accessId: "test_client", accessSecret: "test_secret" },
    "dev_1",
    { fetchImpl: mockTuyaFetch }
  );
  assert.equal(dev.ok, true);
  assert.equal(dev.name, "Tomada Sensor Soho");
  assert.equal(dev.online, false);
});

test("5. Máquina de estados: ignora piscão, bloqueia queda de internet (2ª tomada offline), dispara após debounce e envia restabelecimento após estabilização", async () => {
  const db = buildSampleDb();
  db.powerOutageConfig.outageDebounceSeconds = 120;
  db.powerOutageConfig.recoveryDebounceSeconds = 120;

  const broadcasts = [];
  const adminAlerts = [];

  const calmWeatherFetch = async () => ({
    ok: true,
    json: async () => ({
      current: { weather_code: 1, temperature_2m: 26, precipitation: 0, wind_speed_10m: 10, wind_gusts_10m: 15 }
    })
  });

  const controller = createPowerOutageController({
    getDb: () => db,
    saveDatabase: () => {},
    startEmergencyBroadcast: (payload) => {
      const camp = {
        id: `camp_${broadcasts.length + 1}`,
        ...payload,
        recipients: payload.recipients.map((r) => ({ ...r, status: "sent" }))
      };
      db.broadcastCampaigns.unshift(camp);
      broadcasts.push(camp);
      return camp;
    },
    notifyAdminWhatsApp: (msg, ev) => adminAlerts.push({ msg, ev }),
    createNotification: () => {},
    logAuditEvent: () => {},
    fetchImpl: calmWeatherFetch
  });

  const t0 = makeBrasiliaMs("2026-12-02", "11:00");

  // A) Piscão de 40s -> volta a normal sem disparar nada
  let r = await controller.processSensorReading({ primaryOnline: false, referenceOnline: true, nowMs: t0 });
  assert.equal(r.action, "outage_debounce_started");
  r = await controller.processSensorReading({ primaryOnline: true, referenceOnline: true, nowMs: t0 + 40_000 });
  assert.equal(r.action, "flicker_ignored");
  assert.equal(db.powerOutageState.status, "normal");
  assert.equal(broadcasts.length, 0);

  // B) Queda de internet (ambas offline) -> bloqueia disparo aos hóspedes!
  r = await controller.processSensorReading({ primaryOnline: false, referenceOnline: false, nowMs: t0 + 100_000 });
  assert.equal(r.action, "internet_suspected_down");
  assert.equal(db.powerOutageState.internetSuspectedDown, true);
  assert.equal(broadcasts.length, 0);

  // C) Falta de energia real (principal offline, referência no gerador online) por >= 120s -> dispara!
  r = await controller.processSensorReading({ primaryOnline: false, referenceOnline: true, nowMs: t0 + 200_000 });
  assert.equal(r.action, "outage_debounce_started");
  r = await controller.processSensorReading({ primaryOnline: false, referenceOnline: true, nowMs: t0 + 325_000 });
  assert.equal(db.powerOutageState.status, "outage_active");
  assert.equal(broadcasts.length, 1);
  assert.equal(broadcasts[0].category, "power_outage");
  assert.ok(broadcasts[0].messageTemplate.includes("gerador de emergência"), "Template deve explicar o gerador");

  // D) Luz pisca de volta por 30s e cai de novo -> continua em outage_active sem disparar restabelecimento!
  r = await controller.processSensorReading({ primaryOnline: true, referenceOnline: true, nowMs: t0 + 400_000 });
  assert.equal(r.action, "recovery_debounce_started");
  r = await controller.processSensorReading({ primaryOnline: false, referenceOnline: true, nowMs: t0 + 430_000 });
  assert.equal(r.action, "recovery_relapsed_to_outage");
  assert.equal(broadcasts.length, 1);

  // E) Luz volta estável por >= 120s -> fecha incidente e dispara restabelecimento!
  await controller.processSensorReading({ primaryOnline: true, referenceOnline: true, nowMs: t0 + 500_000 });
  await controller.processSensorReading({ primaryOnline: true, referenceOnline: true, nowMs: t0 + 625_000 });
  assert.equal(db.powerOutageState.status, "normal");
  assert.equal(broadcasts.length, 2);
  assert.equal(broadcasts[1].category, "power_restored");
  assert.ok(adminAlerts.some((a) => a.ev === "power_outage_restored_admin"));
});

test("6. IA Sofia: contexto injetado e trava determinística em abrir_chamado_manutencao durante queda geral", async () => {
  const db = buildSampleDb();
  db.powerOutageState.status = "outage_active";
  db.powerOutageState.activeIncidentId = "pwr_sofia_1";
  db.powerOutageIncidents.unshift({
    id: "pwr_sofia_1",
    status: "active",
    startedAt: "2026-12-02T22:00:00.000Z",
    isStormMode: true,
    weatherSnapshot: { conditionLabel: "Tempestade" }
  });

  const ctxObj = buildSofiaPowerOutageContext(db, new Date("2026-12-02T22:15:00.000Z").getTime());
  assert.equal(ctxObj.falta_energia_geral_ativa, true);
  assert.equal(ctxObj.causa_temporal_campos, true);

  const mockSessionContext = {
    data_hora_atual: "2026-12-02T19:15:00-03:00",
    estado_atual: "IN_STAY_CONCIERGE",
    hospede: { id: "1", nome: "Carlos Eduardo" },
    reserva_ativa: { id: "101", code: "RES-509-0101", nome_imovel: "Flat 509", data_checkout: "2026-12-05" },
    runtime: { db, saveDatabase: () => {} }
  };

  // Falta de luz comum -> BLOQUEADO_PELA_REGRA sem abrir OS!
  const blockedRes = await abrirChamadoManutencaoTool.execute(
    { categoria_item: "ELETRICA_ILUMINACAO", descricao_problema: "Acabou a luz no meu quarto", urgencia: "ALTA" },
    mockSessionContext
  );
  assert.equal(blockedRes.status, "BLOQUEADO_PELA_REGRA");
  assert.equal(blockedRes.codigo_regra_bloqueio, "FALTA_ENERGIA_GERAL_ATIVA");
  assert.ok(blockedRes.instrucao_para_ia.includes("gerador de emergência"));
  assert.equal(db.serviceOrders.length, 0, "Não deve abrir OS individual durante queda geral");

  // Cheiro de queimado/faísca -> NÃO bloqueia (risco físico real) e abre OS imediatamente!
  const hazardRes = await abrirChamadoManutencaoTool.execute(
    { categoria_item: "ELETRICA_ILUMINACAO", descricao_problema: "Tomada saindo faísca e cheiro de queimado", urgencia: "CRITICA" },
    mockSessionContext
  );
  assert.equal(hazardRes.status, "SUCESSO_EXECUTADO");
  assert.equal(db.serviceOrders.length, 1, "Risco físico real deve abrir OS mesmo durante queda geral");

  // Renderização básica de template com variáveis
  const rendered = renderPowerOutageTemplate(
    "Olá {{primeiro_nome}} no Flat {{unidade}} às {{hora_atual}} ({{condicao_clima}})",
    { firstName: "Carlos", unitsLabel: "509" },
    { nowMs: makeBrasiliaMs("2026-12-02", "20:30"), conditionLabel: "Tempestade" }
  );
  assert.equal(rendered, "Olá Carlos no Flat 509 às 20:30 (Tempestade)");
});
