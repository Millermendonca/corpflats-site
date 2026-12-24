/**
 * Reservation Assistant Service — CorpFlats (Edifício Soho Residence Service)
 *
 * Módulo central isolado que sustenta o Assistente de Reservas da Sofia:
 * 1. Configuração independente da Sofia geral (Switch próprio, Modo Teste + Whitelist, 24h, régua de validade);
 * 2. Conhecimento de Flats em 2 Camadas (Padrão Global + Raio-X dinâmico filtrado sem dados internos sensíveis);
 * 3. Classificação de camas (Queen inteira vs 2 solteiro unidas/separáveis) e alocação por requisito com trava `isFlatLocked`;
 * 4. Resolução de Tarifa Fixa do CRM (Hóspede PF e Empresa PJ / Solicitante) integrada com PIX/Cartão, Faturado e NFS-e;
 * 5. Cálculo dinâmico de validade da pré-reserva por escassez + antecedência (editável no painel);
 * 6. Triagem de elegibilidade e continuidade multi-turn do Assistente de Reservas isolado.
 */

export const DEFAULT_HOLD_POLICY = {
  scarcityMaxFlats: 2,          // 1 a 2 flats livres (ou único flat com o requisito pedido)
  scarcityMinutes: 30,          // 30 minutos
  mediumMaxFlats: 4,            // 3 a 4 flats livres
  mediumSameDayMinutes: 60,     // 1h para check-in hoje
  mediumFutureMinutes: 120,     // 2h para check-in futuro
  highSameDayMinutes: 120,      // 5+ flats livres + hoje -> 2h
  shortAdvanceMaxDays: 6,       // 1 a 6 dias de antecedência -> até 23:59 de hoje
  shortAdvanceMinHours: 4,      // piso mínimo quando já está perto da meia-noite
  midAdvanceMaxDays: 20,        // 7 a 20 dias de antecedência -> 48h
  midAdvanceHours: 48,
  longAdvanceHours: 72,         // 21+ dias de antecedência -> 72h
};

export const DEFAULT_RESERVATION_ASSISTANT_CONFIG = {
  enabled: false,
  testMode: true,
  whitelist: ["22998505276"],
  blacklist: [],
  operate24h: true,
  notifyAdminOnPreReservation: false,
  sessionTtlMinutes: 120,
  holdPolicy: { ...DEFAULT_HOLD_POLICY },
};

export const RESERVATION_ASSISTANT_ALLOWED_TOOLS = [
  "consultar_flats_caracteristicas",
  "consultar_disponibilidade",
  "calcular_orcamento",
  "gerar_link_reserva",
  "enviar_midia_unidade",
  "notificar_administrador",
];

/**
 * Camada 1 — Padrão Global Oficial dos 19 Flats (confirmado com a operação CorpFlats).
 * Permite à Sofia responder com 100% de precisão sem depender de tags repetidas em cada flat.
 */
export const PROPERTY_STANDARD_AMENITIES = {
  buildingName: "Edifício Soho Residence Service",
  address: "Rua Conselheiro Otaviano, 209 - Centro, Campos dos Goytacazes - RJ",
  includedInAllFlats: {
    roomAndTech: [
      "Smart TV",
      "Wi-Fi individual exclusivo em cada apartamento",
      "Bancada de trabalho para notebook",
      "Sofá",
      "Guarda-roupa",
      "Cortina blackout",
      "Tomadas 127V",
      "Fechadura com Cartão NFC (retirado na recepção 24h; não há senha numérica na porta)",
      "Ar-condicionado (o modelo Split ou Janela varia conforme a unidade no Raio-X)",
      "Ducha aquecida e enxoval completo de hotelaria",
    ],
    kitchenAndSupport: [
      "Fogão cooktop 2 bocas",
      "Utensílios básicos de cozinha (pratos, talheres, copos, taças, panelas e saca-rolhas)",
      "Frigobar abastecido em parceria com a Anserve (autoatendimento + 1 kit cortesia por estadia)",
      "Cafeteira elétrica",
      "Sanduicheira / grill",
      "Ferro de passar roupa (sem tábua de passar)",
      "Secador de cabelo",
    ],
    buildingShared: [
      "1 vaga de garagem coberta rotativa gratuita por reserva",
      "Portaria e recepção 24 horas",
      "Elevadores",
      "Cobertura de lazer (06h às 22h) com jacuzzi aquecida, terraço panorâmico, saunas seca e a vapor, academia climatizada e sala de jogos",
    ],
  },
  notAvailableInAnyFlat: [
    "Sacada ou varanda (nenhum flat possui)",
    "Piscina (o prédio possui jacuzzi aquecida na cobertura, mas não piscina)",
    "Máquina de lavar roupa",
    "Geladeira grande / duplex (apenas frigobar)",
    "Air fryer",
    "Forno (elétrico ou a gás)",
  ],
  variableByFlat: [
    "Micro-ondas (disponível apenas nos flats marcados no Raio-X)",
    "Liquidificador (disponível apenas nos flats marcados no Raio-X)",
    "Tipo de ar-condicionado (Split ou Janela, conforme Raio-X)",
    "Configuração de cama (Cama Queen inteira de fábrica vs 2 camas de solteiro unidas/separáveis, conforme Raio-X)",
    "Andar, vista/posição solar e especificações individuais registradas no Raio-X",
  ],
};

// Tags estritamente operacionais/internas ou incompatíveis com o prédio que NUNCA devem ser expostas ao cliente
const INTERNAL_OR_BLOCKED_TAG_PATTERNS = [
  /manutencao/i,
  /reparo/i,
  /pintura/i,
  /troca[_\s]?enxoval/i,
  /vistoria/i,
  /limpeza[_\s]?(pendente|concluida)/i,
  /bloqueado/i,
  /uso[_\s]?proprietario/i,
  /inativo/i,
  /desativado/i,
  /allocate[_\s]?last/i,
  /ultima[_\s]?opcao/i,
  /varanda|sacada/i,
  /^piscina$/i,
  /piscina\s*\/\s*jacuzzi/i,
];

const INTERNAL_SENSITIVE_TEXT_REGEX = /\b(defeito|quebrad[oa]|manuten[cç][aã]o|trocar|pendente|vazamento|barulho\s+no\s+motor|reclama[cç][aã]o|bloquead[oa]|[uú]ltima\s+op[cç][aã]o|bateria\s+fraca|infiltra[cç][aã]o)\b/i;

function normalizeText(raw = "") {
  return String(raw || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function round2(n) {
  const num = Number(n);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 100) / 100;
}

function normalizePhoneDigits(phone = "") {
  return String(phone || "").replace(/\D/g, "");
}

function phonesMatch(phoneA = "", phoneB = "") {
  const a = normalizePhoneDigits(phoneA);
  const b = normalizePhoneDigits(phoneB);
  if (!a || !b || a.length < 8 || b.length < 8) return false;
  if (a === b) return true;
  return a.slice(-8) === b.slice(-8);
}

function phonesMatchForIdentity(phoneA = "", phoneB = "") {
  let a = normalizePhoneDigits(phoneA);
  let b = normalizePhoneDigits(phoneB);
  if (!a || !b || a.length < 8 || b.length < 8) return false;
  if (a === b) return true;
  if (a.startsWith("55") && (a.length === 12 || a.length === 13)) a = a.slice(2);
  if (b.startsWith("55") && (b.length === 12 || b.length === 13)) b = b.slice(2);
  if (a === b) return true;
  if (a.slice(-8) !== b.slice(-8)) return false;
  if (a.length >= 10 && b.length >= 10) {
    return a.slice(0, 2) === b.slice(0, 2);
  }
  return true;
}

const GENERIC_NON_PERSON_NAME_REGEX =
  /^(a definir|informar depois|pendente|hospede(\s*\d+)?|cliente(\s+(crm|corporativo|whatsapp|padrao))?|lead(\s+comercial)?|voce|admin|administrador(\s+corpflats)?|gestor(\s+corpflats)?|proprietario|corpflats(\s+ltda)?|soho(\s+residence)?|recepcao|portaria|desconhecido|solicitante(\s+corpflats)?|usuario|suporte|atendimento|contato)$/i;
const PLACEHOLDER_FRAGMENT_REGEX =
  /\b(a definir|informar depois|aguardando solicitante|aguardando credenciamento|sem nome)\b/i;
const NAME_CONNECTOR_WORDS = new Set(["de", "da", "do", "dos", "das", "e"]);

export function isNonPlaceholderPersonName(rawName = "") {
  const cleaned = String(rawName || "").replace(/\s+/g, " ").trim();
  if (!cleaned || cleaned.length < 2) return false;
  if (/\d/.test(cleaned) || cleaned.includes("@") || /https?:\/\//i.test(cleaned)) return false;
  const norm = normalizeText(cleaned);
  if (!norm || GENERIC_NON_PERSON_NAME_REGEX.test(norm) || PLACEHOLDER_FRAGMENT_REGEX.test(norm)) {
    return false;
  }
  return true;
}

/**
 * Verifica se o nome informado é um nome completo real (pelo menos 2 palavras substantivas, sem placeholders).
 */
export function isFullPersonName(rawName = "") {
  if (!isNonPlaceholderPersonName(rawName)) return false;
  const cleaned = String(rawName || "").replace(/\s+/g, " ").trim();
  const tokens = cleaned
    .split(" ")
    .map((t) => t.replace(/^[^a-zA-ZÀ-ÿ]+|[^a-zA-ZÀ-ÿ]+$/g, ""))
    .filter(Boolean);
  if (tokens.length < 2) return false;
  const substantialTokens = tokens.filter((t) => {
    const normT = normalizeText(t);
    return t.length >= 2 && !NAME_CONNECTOR_WORDS.has(normT) && /^[a-zA-ZÀ-ÿ'-]+$/.test(t);
  });
  return substantialTokens.length >= 2;
}

/**
 * Resolve o nome completo já cadastrado no sistema pelo número de telefone do contato
 * (CRM de hóspedes → Histórico completo de reservas, incluindo passadas/dev → Usuários → Empresas → Conversa → Extras).
 * Sempre prioriza um nome completo (2+ palavras) sobre apelidos ou primeiro nome isolado do WhatsApp.
 */
export function resolveKnownFullNameForPhone(db, phone = "", extraCandidates = []) {
  const cleanPhone = normalizePhoneDigits(phone);
  let fallbackSingleName = null;
  let fallbackSource = null;

  const pickBest = (candidates = [], source = "provided") => {
    const fullCandidates = [];
    for (const raw of candidates) {
      const cleaned = String(raw || "").replace(/\s+/g, " ").trim();
      if (!cleaned) continue;
      if (isFullPersonName(cleaned)) {
        fullCandidates.push(cleaned);
      } else if (!fallbackSingleName && isNonPlaceholderPersonName(cleaned)) {
        fallbackSingleName = cleaned;
        fallbackSource = source;
      }
    }
    if (fullCandidates.length > 0) {
      fullCandidates.sort((a, b) => b.length - a.length);
      return { fullName: fullCandidates[0], bestName: fullCandidates[0], hasFullName: true, source };
    }
    return null;
  };

  if (db && cleanPhone.length >= 8) {
    // 1. CRM de Hóspedes (maior autoridade cadastral)
    if (Array.isArray(db.guests) && db.guests.length > 0) {
      const crmNames = [];
      for (const g of db.guests) {
        if (!g) continue;
        const phoneFields = [g.phone, g.whatsapp, g.phoneNumber, g.whatsappPhone];
        if (phoneFields.some((p) => phonesMatchForIdentity(p, cleanPhone))) {
          if (g.fullName) crmNames.push(g.fullName);
          if (g.name) crmNames.push(g.name);
        }
      }
      const foundCrm = pickBest(crmNames, "crm_guest");
      if (foundCrm) return foundCrm;
    }

    // 2. Histórico completo de reservas (inclusive passadas e para telefone dev — apenas para identificação de nome!)
    if (Array.isArray(db.reservations) && db.reservations.length > 0) {
      const sortedRes = [...db.reservations].sort((a, b) => {
        const tsA = String(a?.createdAt || a?.checkinDate || "");
        const tsB = String(b?.createdAt || b?.checkinDate || "");
        return tsB.localeCompare(tsA);
      });
      const resNames = [];
      for (const r of sortedRes) {
        if (!r) continue;
        const mainPhones = [r.guestPhone, r.phone, r.guests?.[0]?.phone, r.guests?.[0]?.whatsapp];
        if (mainPhones.some((p) => phonesMatchForIdentity(p, cleanPhone))) {
          if (r.guests?.[0]?.fullName) resNames.push(r.guests[0].fullName);
          if (r.guests?.[0]?.name) resNames.push(r.guests[0].name);
          if (r.guestName) resNames.push(r.guestName);
        }
        if (Array.isArray(r.guests)) {
          for (let i = 1; i < r.guests.length; i++) {
            const comp = r.guests[i];
            if (comp && [comp.phone, comp.whatsapp].some((p) => phonesMatchForIdentity(p, cleanPhone))) {
              if (comp.fullName) resNames.push(comp.fullName);
              if (comp.name) resNames.push(comp.name);
            }
          }
        }
        const reqPhones = [r.requesterPhone, r.requesterInfo?.whatsapp, r.requesterInfo?.phone];
        if (reqPhones.some((p) => phonesMatchForIdentity(p, cleanPhone))) {
          if (r.requesterInfo?.fullName) resNames.push(r.requesterInfo.fullName);
          if (r.requesterInfo?.name) resNames.push(r.requesterInfo.name);
          if (r.requesterName) resNames.push(r.requesterName);
        }
      }
      const foundRes = pickBest(resNames, "reservation_history");
      if (foundRes) return foundRes;
    }

    // 3. Usuários do sistema com telefone cadastrado (ex.: proprietário/gestor testando pelo próprio WhatsApp)
    if (Array.isArray(db.users) && db.users.length > 0) {
      const userNames = [];
      for (const u of db.users) {
        if (!u) continue;
        const uPhones = [u.phone, u.whatsapp, u.cellphone, u.mobile];
        if (uPhones.some((p) => phonesMatchForIdentity(p, cleanPhone))) {
          if (u.fullName) userNames.push(u.fullName);
          if (u.name) userNames.push(u.name);
        }
      }
      const foundUser = pickBest(userNames, "user_account");
      if (foundUser) return foundUser;
    }

    // 4. Contatos de Empresas B2B no CRM
    if (Array.isArray(db.companies) && db.companies.length > 0) {
      const companyNames = [];
      for (const c of db.companies) {
        if (!c) continue;
        const cPhones = [c.contactPhone, c.phone, c.whatsapp];
        if (cPhones.some((p) => phonesMatchForIdentity(p, cleanPhone))) {
          if (c.contactFullName) companyNames.push(c.contactFullName);
          if (c.contactName) companyNames.push(c.contactName);
        }
        if (Array.isArray(c.requesters)) {
          for (const req of c.requesters) {
            if (req && [req.phone, req.whatsapp].some((p) => phonesMatchForIdentity(p, cleanPhone))) {
              if (req.fullName) companyNames.push(req.fullName);
              if (req.name) companyNames.push(req.name);
            }
          }
        }
      }
      const foundComp = pickBest(companyNames, "company_contact");
      if (foundComp) return foundComp;
    }

    // 5. Conversas WhatsApp (somente se já possuir nome completo de verdade, não pushName de 1 palavra)
    if (Array.isArray(db.whatsappConversations) && db.whatsappConversations.length > 0) {
      const convNames = [];
      for (const c of db.whatsappConversations) {
        if (!c) continue;
        const cPhones = [c.phone, c.whatsapp, c.id];
        if (cPhones.some((p) => phonesMatchForIdentity(p, cleanPhone))) {
          if (c.fullName) convNames.push(c.fullName);
          if (c.contactName) convNames.push(c.contactName);
          if (c.name) convNames.push(c.name);
        }
      }
      const foundConv = pickBest(convNames, "conversation");
      if (foundConv) return foundConv;
    }
  }

  // 6. Candidatos extras passados pelo chamador
  if (Array.isArray(extraCandidates) && extraCandidates.length > 0) {
    const foundExtra = pickBest(extraCandidates, "provided");
    if (foundExtra) return foundExtra;
  }

  return {
    fullName: null,
    bestName: fallbackSingleName,
    hasFullName: false,
    source: fallbackSource,
  };
}

function parseOptionalNonNeg(val) {
  if (val === undefined || val === null || val === "") return null;
  const n = Number(String(val).replace(",", "."));
  if (!Number.isFinite(n) || n < 0) return null;
  return round2(n);
}

function sanitizeHoldPolicy(raw = {}) {
  const src = raw && typeof raw === "object" ? raw : {};
  const clampNum = (v, def, min, max) => {
    const n = Number(v);
    if (!Number.isFinite(n)) return def;
    return Math.min(max, Math.max(min, Math.round(n)));
  };
  return {
    scarcityMaxFlats: clampNum(src.scarcityMaxFlats, DEFAULT_HOLD_POLICY.scarcityMaxFlats, 1, 10),
    scarcityMinutes: clampNum(src.scarcityMinutes, DEFAULT_HOLD_POLICY.scarcityMinutes, 10, 240),
    mediumMaxFlats: clampNum(src.mediumMaxFlats, DEFAULT_HOLD_POLICY.mediumMaxFlats, 2, 15),
    mediumSameDayMinutes: clampNum(src.mediumSameDayMinutes, DEFAULT_HOLD_POLICY.mediumSameDayMinutes, 15, 360),
    mediumFutureMinutes: clampNum(src.mediumFutureMinutes, DEFAULT_HOLD_POLICY.mediumFutureMinutes, 30, 720),
    highSameDayMinutes: clampNum(src.highSameDayMinutes, DEFAULT_HOLD_POLICY.highSameDayMinutes, 30, 480),
    shortAdvanceMaxDays: clampNum(src.shortAdvanceMaxDays, DEFAULT_HOLD_POLICY.shortAdvanceMaxDays, 1, 15),
    shortAdvanceMinHours: clampNum(src.shortAdvanceMinHours, DEFAULT_HOLD_POLICY.shortAdvanceMinHours, 1, 12),
    midAdvanceMaxDays: clampNum(src.midAdvanceMaxDays, DEFAULT_HOLD_POLICY.midAdvanceMaxDays, 3, 45),
    midAdvanceHours: clampNum(src.midAdvanceHours, DEFAULT_HOLD_POLICY.midAdvanceHours, 12, 120),
    longAdvanceHours: clampNum(src.longAdvanceHours, DEFAULT_HOLD_POLICY.longAdvanceHours, 24, 240),
  };
}

/**
 * Garante e retorna a configuração isolada do Assistente de Reservas em `db.zapiConfig.reservationAssistant`.
 */
export function getReservationAssistantConfig(db) {
  if (!db) {
    return JSON.parse(JSON.stringify(DEFAULT_RESERVATION_ASSISTANT_CONFIG));
  }
  if (!db.zapiConfig) db.zapiConfig = {};
  const existing = db.zapiConfig.reservationAssistant || db.zapiConfig?.aiAgent?.reservationAssistant || null;
  if (!existing || typeof existing !== "object") {
    db.zapiConfig.reservationAssistant = JSON.parse(JSON.stringify(DEFAULT_RESERVATION_ASSISTANT_CONFIG));
    return db.zapiConfig.reservationAssistant;
  }

  const normalized = {
    enabled: existing.enabled === true,
    testMode: existing.testMode !== undefined ? Boolean(existing.testMode) : DEFAULT_RESERVATION_ASSISTANT_CONFIG.testMode,
    whitelist: Array.isArray(existing.whitelist)
      ? existing.whitelist.map((p) => normalizePhoneDigits(p)).filter(Boolean)
      : [...DEFAULT_RESERVATION_ASSISTANT_CONFIG.whitelist],
    blacklist: Array.isArray(existing.blacklist)
      ? existing.blacklist.map((p) => normalizePhoneDigits(p)).filter(Boolean)
      : [],
    operate24h: existing.operate24h !== false,
    notifyAdminOnPreReservation: Boolean(existing.notifyAdminOnPreReservation),
    sessionTtlMinutes: Math.max(15, Math.min(720, Number(existing.sessionTtlMinutes) || DEFAULT_RESERVATION_ASSISTANT_CONFIG.sessionTtlMinutes)),
    holdPolicy: sanitizeHoldPolicy(existing.holdPolicy),
  };
  if (normalized.whitelist.length === 0) {
    normalized.whitelist = [...DEFAULT_RESERVATION_ASSISTANT_CONFIG.whitelist];
  }
  db.zapiConfig.reservationAssistant = normalized;
  return normalized;
}

/**
 * Atualiza a configuração do Assistente de Reservas (aceita parcial do frontend/API).
 */
export function updateReservationAssistantConfig(db, updates = {}) {
  const current = getReservationAssistantConfig(db);
  if (!updates || typeof updates !== "object") return current;

  if (updates.enabled !== undefined) current.enabled = Boolean(updates.enabled);
  if (updates.testMode !== undefined) current.testMode = Boolean(updates.testMode);
  if (updates.operate24h !== undefined) current.operate24h = Boolean(updates.operate24h);
  if (updates.notifyAdminOnPreReservation !== undefined) {
    current.notifyAdminOnPreReservation = Boolean(updates.notifyAdminOnPreReservation);
  }
  if (updates.sessionTtlMinutes !== undefined) {
    const ttl = Number(updates.sessionTtlMinutes);
    if (Number.isFinite(ttl) && ttl >= 15 && ttl <= 720) {
      current.sessionTtlMinutes = Math.round(ttl);
    }
  }
  if (updates.whitelist !== undefined) {
    const rawList = Array.isArray(updates.whitelist)
      ? updates.whitelist
      : String(updates.whitelist || "").split(/[,;\s\n]+/);
    const parsed = rawList.map((p) => normalizePhoneDigits(p)).filter(Boolean);
    current.whitelist = parsed.length > 0 ? parsed : ["22998505276"];
  }
  if (updates.blacklist !== undefined) {
    const rawList = Array.isArray(updates.blacklist)
      ? updates.blacklist
      : String(updates.blacklist || "").split(/[,;\s\n]+/);
    current.blacklist = rawList.map((p) => normalizePhoneDigits(p)).filter(Boolean);
  }
  if (updates.holdPolicy && typeof updates.holdPolicy === "object") {
    current.holdPolicy = sanitizeHoldPolicy({
      ...current.holdPolicy,
      ...updates.holdPolicy,
    });
  }
  db.zapiConfig.reservationAssistant = current;
  return current;
}

export const DEFAULT_ISOLATED_SOFIA_MODULES = {
  emailCorrection: true,
  guestPhoneCapture: true,
  vehicleCapture: true,
  otaAutoLink: true,
  fiscalMissingDoc: true,
  npsAutoResponse: true,
  arrivalEstimateCapture: true,
  offlineNightTriage: true,
  offlineNightTriageStart: "20:00",
  offlineNightTriageEnd: "08:00",
};

/**
 * Retorna a configuração unificada de todos os micro-módulos isolados da Sofia
 * (que operam de forma independente da Sofia geral completa).
 */
export function getIsolatedSofiaModulesConfig(db) {
  if (!db) return { ...DEFAULT_ISOLATED_SOFIA_MODULES };
  if (!db.whatsappAiSettings) db.whatsappAiSettings = {};
  const existing = db.whatsappAiSettings.isolatedModules && typeof db.whatsappAiSettings.isolatedModules === "object"
    ? db.whatsappAiSettings.isolatedModules
    : {};
  const aiAgent = db.zapiConfig?.aiAgent || {};

  const normalized = {
    emailCorrection: existing.emailCorrection !== false,
    guestPhoneCapture: existing.guestPhoneCapture !== false,
    vehicleCapture: existing.vehicleCapture !== false,
    otaAutoLink: existing.otaAutoLink !== undefined
      ? Boolean(existing.otaAutoLink)
      : (db.whatsappAiSettings.autoOtaLinkWhenAiDisabled !== false),
    fiscalMissingDoc: existing.fiscalMissingDoc !== false,
    npsAutoResponse: existing.npsAutoResponse !== false,
    arrivalEstimateCapture: existing.arrivalEstimateCapture !== false,
    offlineNightTriage: existing.offlineNightTriage !== undefined
      ? Boolean(existing.offlineNightTriage)
      : (aiAgent.offlineAutoTriageEnabled !== false),
    offlineNightTriageStart: String(existing.offlineNightTriageStart || aiAgent.offlineAutoTriageStart || DEFAULT_ISOLATED_SOFIA_MODULES.offlineNightTriageStart),
    offlineNightTriageEnd: String(existing.offlineNightTriageEnd || aiAgent.offlineAutoTriageEnd || DEFAULT_ISOLATED_SOFIA_MODULES.offlineNightTriageEnd),
  };

  db.whatsappAiSettings.isolatedModules = normalized;
  return normalized;
}

/**
 * Atualiza um ou mais micro-módulos isolados da Sofia mantendo sincronia bidirecional
 * com os campos legados correspondentes (`autoOtaLinkWhenAiDisabled`, `offlineAutoTriage*`).
 */
export function updateIsolatedSofiaModulesConfig(db, updates = {}) {
  const current = getIsolatedSofiaModulesConfig(db);
  if (!updates || typeof updates !== "object") return current;

  const boolKeys = [
    "emailCorrection",
    "guestPhoneCapture",
    "vehicleCapture",
    "otaAutoLink",
    "fiscalMissingDoc",
    "npsAutoResponse",
    "arrivalEstimateCapture",
    "offlineNightTriage",
  ];
  for (const k of boolKeys) {
    if (updates[k] !== undefined) {
      current[k] = Boolean(updates[k]);
    }
  }
  if (typeof updates.offlineNightTriageStart === "string" && /^\d{2}:\d{2}$/.test(updates.offlineNightTriageStart.trim())) {
    current.offlineNightTriageStart = updates.offlineNightTriageStart.trim();
  }
  if (typeof updates.offlineNightTriageEnd === "string" && /^\d{2}:\d{2}$/.test(updates.offlineNightTriageEnd.trim())) {
    current.offlineNightTriageEnd = updates.offlineNightTriageEnd.trim();
  }

  db.whatsappAiSettings.isolatedModules = current;
  db.whatsappAiSettings.autoOtaLinkWhenAiDisabled = current.otaAutoLink;
  if (!db.zapiConfig) db.zapiConfig = {};
  if (!db.zapiConfig.aiAgent) db.zapiConfig.aiAgent = {};
  db.zapiConfig.aiAgent.offlineAutoTriageEnabled = current.offlineNightTriage;
  db.zapiConfig.aiAgent.offlineAutoTriageStart = current.offlineNightTriageStart;
  db.zapiConfig.aiAgent.offlineAutoTriageEnd = current.offlineNightTriageEnd;

  return current;
}

/**
 * Infere o andar a partir do campo `floor` ou do número do flat (ex: "113" -> 1, "712" -> 7, "1304" -> 13).
 */
export function resolveFlatFloor(flat) {
  if (!flat) return null;
  if (Number.isFinite(Number(flat.floor)) && Number(flat.floor) > 0) {
    return Math.round(Number(flat.floor));
  }
  const digits = String(flat.number || "").replace(/\D/g, "");
  if (digits.length >= 3) {
    const f = Number(digits.slice(0, digits.length - 2));
    if (Number.isFinite(f) && f > 0) return f;
  }
  return null;
}

function sanitizePublicSpecText(raw = "") {
  const str = String(raw || "").trim();
  if (!str) return "";
  if (INTERNAL_SENSITIVE_TEXT_REGEX.test(str)) return "";
  return str;
}

/**
 * Constrói o perfil público completo e seguro de um flat a partir do Raio-X (`db.flats`).
 * NUNCA expõe `notes` internas, ocorrências de manutenção, `allocateLast`, bateria de fechadura ou diário.
 */
export function buildPublicFlatProfile(flat, db = null) {
  if (!flat || typeof flat !== "object") return null;

  const number = String(flat.number || flat.id || "").trim();
  const floor = resolveFlatFloor(flat);
  const floorCategory = floor == null ? "indefinido" : floor >= 8 ? "alto" : floor <= 3 ? "baixo" : "medio";
  const colName = String(flat.colName || flat.name || "").trim();
  const colNorm = normalizeText(colName);
  const rawTags = Array.isArray(flat.tags) ? flat.tags.map((t) => String(t || "").trim()).filter(Boolean) : [];
  const rawFeatures = Array.isArray(flat.features) ? flat.features.map((t) => String(t || "").trim()).filter(Boolean) : [];
  const rawAmenities = Array.isArray(flat.amenities) ? flat.amenities.map((t) => String(t || "").trim()).filter(Boolean) : [];
  const combinedTags = [...rawTags, ...rawFeatures, ...rawAmenities];
  const combinedTagsNorm = combinedTags.map(normalizeText);

  const ts = flat.technicalSheet && typeof flat.technicalSheet === "object" ? flat.technicalSheet : {};
  const bedDetailsRaw = String(ts.bedDetails || "").trim();
  const bedDetailsNorm = normalizeText(bedDetailsRaw);
  const inventoryNotesPublic = sanitizePublicSpecText(ts.inventoryNotes || "");
  const inventoryNorm = normalizeText(inventoryNotesPublic);

  // 1. Ar-condicionado: Split vs Janela
  let airConditionerType = flat.airConditionerType ? normalizeText(flat.airConditionerType) : "";
  if (airConditionerType !== "split" && airConditionerType !== "janela") {
    const acModelNorm = normalizeText(ts.acModel || "");
    if (
      combinedTagsNorm.some((t) => t.includes("split")) ||
      colNorm.includes("split") ||
      acModelNorm.includes("split")
    ) {
      airConditionerType = "split";
    } else if (
      combinedTagsNorm.some((t) => t.includes("janela") || t.includes("parede")) ||
      colNorm.includes("janela") ||
      colNorm.includes("parede") ||
      acModelNorm.includes("janela")
    ) {
      airConditionerType = "janela";
    } else {
      airConditionerType = "split";
    }
  }
  const airConditionerLabel = airConditionerType === "janela" ? "Ar-condicionado de Janela" : "Ar-condicionado Split";

  // 2. Micro-ondas (false por padrão; verdadeiro somente se explicitamente presente no Raio-X)
  let hasMicrowave = false;
  if (typeof flat.hasMicrowave === "boolean") {
    hasMicrowave = flat.hasMicrowave;
  } else {
    hasMicrowave =
      combinedTagsNorm.some((t) => /micro[-\s]?ondas/.test(t) && !/^(sem|nao)\s/.test(t)) ||
      (/micro[-\s]?ondas/.test(inventoryNorm) && !/(sem|nao\s+possui|nao\s+tem)\s+micro/.test(inventoryNorm));
  }

  // 3. Liquidificador (varia por flat no Raio-X)
  const hasBlender =
    flat.hasBlender === true ||
    combinedTagsNorm.some((t) => t.includes("liquidificador") && !/^(sem|nao)\s/.test(t)) ||
    (inventoryNorm.includes("liquidificador") && !/(sem|nao\s+possui|nao\s+tem)\s+liquidificador/.test(inventoryNorm));

  // 4. Classificação precisa de Camas usando o Raio-X como fonte de verdade:
  //    - Cama Queen inteira de fábrica (`queen_inteira`)
  //    - 2 camas de solteiro que podem ser unidas com ferro/cinta ou separadas (`solteiro_unidas_ou_separaveis`)
  const btRaw = normalizeText(flat.bedType || "");
  const twinTagMatch = combinedTagsNorm.some((t) =>
    /^(2[_\s]?camas?[_\s]?(de[_\s]?)?solteiro|solteiro|solteiro_duplo|2_solteiro|twin)$/.test(t) ||
    t.includes("2 camas de solteiro") ||
    t.includes("solteiro") ||
    t.includes("ferro unindo")
  );
  const casalTagMatch = combinedTagsNorm.some((t) =>
    /^(cama[_\s]?(de[_\s]?)?casal|casal|queen|king|cama_king|cama_casal|cama\s+inteira)$/.test(t)
  );
  const bedDetailsSaysTwinOrJoined =
    /(2\s*(camas?)?\s*(de\s*)?solteiro|duas\s*(camas?)?\s*(de\s*)?solteiro|solteiro\s+unid|ferro\s+unind|cinta|junta|separ[aá]ve|bi[-\s]?cama|twin)/i.test(bedDetailsNorm);
  const bedDetailsSaysWhole =
    /(cama\s+inteira|colch[aã]o\s+[uú]nico|colch[aã]o\s+inteiro|casal\s+inteir|queen\s+inteir|box\s+inteir|n[aã]o\s+separa)/i.test(bedDetailsNorm);
  const colSaysTwin = /(solteiro|twin|ferro\s+unind)/i.test(colNorm);
  const colSaysCasal = /\bcasal\b|\bqueen\b|\binteira\b/i.test(colNorm);

  let supportsTwinBeds = false;
  if (btRaw === "solteiro_duplo" || btRaw === "2_solteiro" || btRaw === "twin" || btRaw === "solteiro") {
    supportsTwinBeds = true;
  } else if (btRaw === "casal" || btRaw === "queen") {
    // Se bedType explícito é casal, só marca twin se bedDetails/colName explicitamente diz que são 2 solteiro unidas
    supportsTwinBeds = Boolean(bedDetailsSaysTwinOrJoined && !bedDetailsSaysWhole);
  } else if (twinTagMatch || colSaysTwin || bedDetailsSaysTwinOrJoined) {
    supportsTwinBeds = true;
  } else if (casalTagMatch || colSaysCasal || bedDetailsSaysWhole) {
    supportsTwinBeds = false;
  } else {
    // Fallback para twinAllowedFlats somente quando o flat não tem classificação de cama no Raio-X
    const cfgTwinList = Array.isArray(db?.siteConfig?.bedConfig?.twinAllowedFlats)
      ? db.siteConfig.bedConfig.twinAllowedFlats.map((n) => String(n))
      : [];
    supportsTwinBeds = cfgTwinList.includes(number);
  }

  const isJoinedSingleBeds = Boolean(
    supportsTwinBeds ||
    /ferro\s+unind|unid[ao]s?\s+com\s+ferro|cinta|duas\s+de\s+solteiro\s+unid|2\s+solteiro\s+unid/i.test(`${colNorm} ${bedDetailsNorm}`)
  );
  const isWholeQueenBed = !supportsTwinBeds && !isJoinedSingleBeds;

  const bedCategory = isWholeQueenBed ? "queen_inteira" : "solteiro_unidas_ou_separaveis";
  const bedSummary = isWholeQueenBed
    ? "Cama Queen inteira (colchão único de casal)"
    : /ferro\s+unind/i.test(`${colNorm} ${bedDetailsNorm}`)
      ? "2 camas de solteiro que ficam unidas com ferro (formando casal/Queen) ou podem ser separadas como 2 camas de solteiro"
      : "2 camas de solteiro (podem ser montadas unidas como casal/Queen ou separadas como 2 de solteiro)";

  // 5. Tags públicas limpas (remove tags internas/operacionais e itens inexistentes no prédio)
  const seenTagNorms = new Set();
  const publicTags = [];
  for (const tag of combinedTags) {
    const tNorm = normalizeText(tag);
    if (!tNorm || seenTagNorms.has(tNorm)) continue;
    if (INTERNAL_OR_BLOCKED_TAG_PATTERNS.some((rx) => rx.test(tNorm))) continue;
    if (/^(sem|nao)\s+micro/.test(tNorm)) continue;
    seenTagNorms.add(tNorm);
    publicTags.push(tag);
  }
  if (hasMicrowave && !seenTagNorms.has("micro-ondas") && !seenTagNorms.has("microondas")) {
    publicTags.push("Micro-ondas");
  }
  if (hasBlender && !seenTagNorms.has("liquidificador")) {
    publicTags.push("Liquidificador");
  }

  const publicSpecs = {
    bedDetails: sanitizePublicSpecText(bedDetailsRaw) || null,
    acModel: sanitizePublicSpecText(ts.acModel || "") || null,
    tvModel: sanitizePublicSpecText(ts.tvModel || "") || null,
    voltage: sanitizePublicSpecText(ts.voltage || "") || "127V",
    showerModel: sanitizePublicSpecText(ts.showerModel || "") || null,
    inventoryNotes: inventoryNotesPublic || null,
  };

  return {
    id: flat.id ?? number,
    number,
    floor,
    floorLabel: floor != null ? `${floor}º andar` : "Andar não especificado",
    floorCategory,
    airConditionerType,
    airConditionerLabel,
    hasMicrowave,
    hasBlender,
    bedCategory,
    isWholeQueenBed,
    supportsTwinBeds,
    isJoinedSingleBeds,
    bedSummary,
    publicTags,
    publicSpecs,
    searchableText: normalizeText([
      `flat ${number}`,
      floor != null ? `${floor} andar` : "",
      floorCategory === "alto" ? "andar alto" : floorCategory === "baixo" ? "andar baixo" : "",
      airConditionerLabel,
      hasMicrowave ? "microondas micro-ondas" : "",
      hasBlender ? "liquidificador" : "",
      bedSummary,
      publicSpecs.bedDetails || "",
      publicSpecs.acModel || "",
      publicSpecs.tvModel || "",
      publicSpecs.voltage || "",
      publicSpecs.inventoryNotes || "",
      ...publicTags,
    ].join(" ")),
  };
}

/**
 * Verifica se um flat está livre em um intervalo [checkin, checkout).
 * Respeita reservas ativas, holds de modificação, bloqueios físicos (db.roomBlocks),
 * ordens de serviço impeditivas (db.serviceOrders) e manutenção do flat.
 */
export function isFlatAvailableInPeriod(db, flat, checkin, checkout, options = {}) {
  if (!flat || flat.isActive === false) return false;
  const stFlat = String(flat.status || "").toLowerCase();
  if (stFlat === "maintenance" || stFlat === "manutencao_bloqueada") return false;
  if (String(flat.maintenanceStatus || "").toLowerCase() === "em_manutencao") return false;

  const flatNum = String(flat.number || flat.id || "");
  const flatIdStr = flat.id != null ? String(flat.id) : "";
  if (Array.isArray(options.excludeFlatNumbers) && options.excludeFlatNumbers.map(String).includes(flatNum)) {
    return false;
  }

  const nowMs = options.nowMs ?? (Date.now() + Number(globalThis.__simulatedTimeOffsetMs || 0));
  const reservations = Array.isArray(db?.reservations) ? db.reservations : [];

  const hasConflict = reservations.some((r) => {
    if (!r) return false;
    if (options.excludeReservationId != null && String(r.id) === String(options.excludeReservationId)) return false;
    const st = String(r.status || "").toLowerCase();
    if (["cancelada", "cancelado", "cancelled", "expirada", "expired", "completed", "checked_out", "finalizada", "concluida", "checkout", "no_show"].includes(st)) {
      return false;
    }
    if (r.checkoutDone === true || r.checkedOut === true || r.checkoutConfirmed === true || Boolean(r.actualCheckoutAt) || Boolean(r.checkoutAt)) {
      return false;
    }
    const holdExp = r.expiresAt || r.holdExpiresAt;
    if (
      (st === "pre_reserva" || st === "pendente" || r.isPreReservation) &&
      holdExp &&
      new Date(holdExp).getTime() < nowMs &&
      r.paymentStatus !== "pago_total" &&
      r.paymentStatus !== "pago"
    ) {
      return false;
    }
    const matchesFlat =
      String(r.flatNumber || r.flatId || "") === flatNum ||
      (flatIdStr && String(r.flatId || "") === flatIdStr);
    if (matchesFlat) {
      const rIn = String(r.checkinDate || "").slice(0, 10);
      const rOut = String(r.checkoutDate || "").slice(0, 10);
      if (checkin < rOut && checkout > rIn) return true;
    }
    if (r.pendingModification && (r.pendingModification.status === "pending" || r.pendingModification.status === "pending_payment")) {
      if (!r.pendingModification.expiresAt || new Date(r.pendingModification.expiresAt).getTime() >= nowMs) {
        const pHoldIn = String(r.pendingModification.newCheckinDate || r.pendingModification.proposedCheckinDate || "").slice(0, 10);
        const pHoldOut = String(r.pendingModification.newCheckoutDate || r.pendingModification.proposedCheckoutDate || "").slice(0, 10);
        const pHoldFlatNum = String(r.pendingModification.newFlatNumber || r.pendingModification.proposedFlatNumber || "");
        const pHoldFlatId = String(r.pendingModification.newFlatId || r.pendingModification.proposedFlatId || "");
        const holdMatches =
          (pHoldFlatNum && pHoldFlatNum === flatNum) ||
          (flatIdStr && pHoldFlatId && pHoldFlatId === flatIdStr);
        if (holdMatches && pHoldIn && pHoldOut && checkin < pHoldOut && checkout > pHoldIn) {
          return true;
        }
      }
    }
    return false;
  });

  if (hasConflict) return false;

  const roomBlocks = Array.isArray(db?.roomBlocks) ? db.roomBlocks : [];
  const hasRoomBlock = roomBlocks.some((b) => {
    if (!b) return false;
    const bStatus = String(b.status || "").toLowerCase();
    if (["cancelled", "cancelada", "cancelado", "deleted", "inactive"].includes(bStatus)) return false;
    const matchesBlockFlat =
      (b.flatNumber != null && String(b.flatNumber) === flatNum) ||
      (flatIdStr && b.flatId != null && String(b.flatId) === flatIdStr);
    if (!matchesBlockFlat) return false;
    const bStart = String(b.startDate || "").slice(0, 10);
    const bEnd = String(b.endDate || "").slice(0, 10);
    return Boolean(bStart && bEnd && bStart < checkout && bEnd > checkin);
  });
  if (hasRoomBlock) return false;

  const serviceOrders = Array.isArray(db?.serviceOrders) ? db.serviceOrders : [];
  const hasServiceOrderBlock = serviceOrders.some((order) => {
    if (!order || order.status !== "active") return false;
    const orderFlats = Array.isArray(order.flats) ? order.flats : [];
    return orderFlats.some((oflat) => {
      if (!oflat || oflat.blockDismissed) return false;
      const oStatus = oflat.status || "in_progress";
      if (oStatus !== "in_progress" && oStatus !== "active" && !(oStatus === "pending" && (order.blockFlats || order.interdictFlats))) {
        return false;
      }
      const matchesOrderFlat =
        (oflat.flatNumber != null && String(oflat.flatNumber) === flatNum) ||
        (flatIdStr && oflat.flatId != null && String(oflat.flatId) === flatIdStr);
      if (!matchesOrderFlat) return false;
      const oStart = String(oflat.startedAt || order.startedAt || order.createdAt || "").slice(0, 10);
      const oEnd = String(oflat.estimatedFinishAt || order.estimatedFinishAt || "").slice(0, 10);
      return Boolean(oStart && oStart < checkout && (!oEnd || oEnd > checkin));
    });
  });

  return !hasServiceOrderBlock;
}

/**
 * Normaliza requisitos de flat solicitados pelo cliente e gera um motivo legível para trava (`isFlatLocked`).
 */
export function normalizeFlatRequirements(raw = {}) {
  const src = raw && typeof raw === "object" ? raw : {};
  const flatNumber = src.flat_especifico || src.flatNumber || src.numero_flat
    ? String(src.flat_especifico || src.flatNumber || src.numero_flat).replace(/\D/g, "").trim()
    : "";

  const rawFloor = src.andar_especifico ?? src.andar ?? src.floor;
  const floorNum = rawFloor !== undefined && rawFloor !== null && String(rawFloor).trim() !== ""
    ? Number(String(rawFloor).replace(/\D/g, ""))
    : null;
  const floor = Number.isFinite(floorNum) && floorNum > 0 ? floorNum : null;

  const rawFloorPref = normalizeText(src.preferencia_andar || src.floorPreference || "");
  const floorPreference =
    rawFloorPref.includes("alto") ? "alto"
    : rawFloorPref.includes("baixo") ? "baixo"
    : rawFloorPref.includes("medio") ? "medio"
    : "";

  const wantsMicrowave =
    src.precisa_microondas === true ||
    src.hasMicrowave === true ||
    src.microondas === true;

  const wantsBlender =
    src.precisa_liquidificador === true ||
    src.hasBlender === true ||
    src.liquidificador === true;

  const rawAc = normalizeText(src.tipo_ar_condicionado || src.airConditionerType || src.ar_condicionado || "");
  const airConditionerType =
    rawAc.includes("split") ? "split"
    : (rawAc.includes("janela") || rawAc.includes("parede")) ? "janela"
    : "";

  const rawBedPref = normalizeText(src.preferencia_cama || src.bedPreference || "");
  const wantsWholeQueenBed = Boolean(
    src.cama_inteira === true ||
    src.wholeQueenBed === true ||
    /(cama\s+inteira|colch[aã]o\s+inteiro|colch[aã]o\s+[uú]nico|n[aã]o\s+unid|queen\s+inteir|casal\s+inteir)/i.test(rawBedPref)
  );

  const wantsTwin = Boolean(
    src.twinBeds === true ||
    (!wantsWholeQueenBed && /(solteiro|twin|duas\s+camas|2\s+camas|separad)/i.test(rawBedPref))
  );

  const extraQuery = String(src.caracteristica_extra || src.tag || src.requisito_extra || src.query || "").trim();

  const reasons = [];
  if (flatNumber) reasons.push(`Flat ${flatNumber} solicitado`);
  if (floor) reasons.push(`${floor}º andar solicitado`);
  if (floorPreference && !floor) reasons.push(`andar ${floorPreference}`);
  if (wantsMicrowave) reasons.push("micro-ondas");
  if (wantsBlender) reasons.push("liquidificador");
  if (airConditionerType) reasons.push(airConditionerType === "split" ? "ar-condicionado Split" : "ar-condicionado de Janela");
  if (wantsWholeQueenBed) reasons.push("cama Queen inteira (não unida)");
  if (extraQuery) reasons.push(extraQuery);

  const hasSpecificRequirement = reasons.length > 0;
  const lockReason = hasSpecificRequirement
    ? `Preferência do cliente (WhatsApp): ${reasons.join(", ")}`
    : "";

  return {
    flatNumber,
    floor,
    floorPreference,
    wantsMicrowave,
    wantsBlender,
    airConditionerType,
    wantsWholeQueenBed,
    wantsTwin,
    extraQuery,
    hasSpecificRequirement,
    shouldLockFlat: hasSpecificRequirement,
    lockReason,
    reasons,
  };
}

/**
 * Testa se um perfil público de flat cumpre todos os requisitos solicitados.
 */
export function matchesFlatRequirements(profile, req) {
  if (!profile) return false;
  if (!req) return true;

  if (req.flatNumber && profile.number !== req.flatNumber) return false;
  if (req.floor != null && profile.floor !== req.floor) return false;
  if (req.floorPreference && profile.floorCategory !== req.floorPreference) return false;
  if (req.wantsMicrowave && !profile.hasMicrowave) return false;
  if (req.wantsBlender && !profile.hasBlender) return false;
  if (req.airConditionerType && profile.airConditionerType !== req.airConditionerType) return false;
  if (req.wantsWholeQueenBed && !profile.isWholeQueenBed) return false;
  if (req.wantsTwin && !profile.supportsTwinBeds) return false;

  if (req.extraQuery) {
    const qNorm = normalizeText(req.extraQuery);
    // Ignora tokens negativos ou genéricos; exige que os termos significativos apareçam no perfil
    if (/micro[-\s]?ondas/.test(qNorm) && !profile.hasMicrowave) return false;
    else if (/liquidificador/.test(qNorm) && !profile.hasBlender) return false;
    else if (/split/.test(qNorm) && profile.airConditionerType !== "split") return false;
    else if (/(janela|parede)/.test(qNorm) && profile.airConditionerType !== "janela") return false;
    else if (/(cama\s+inteira|colchao\s+inteiro|colchao\s+unico)/.test(qNorm) && !profile.isWholeQueenBed) return false;
    else if (!profile.searchableText.includes(qNorm)) {
      const tokens = qNorm.split(/\s+/).filter((t) => t.length >= 3);
      if (tokens.length > 0 && !tokens.every((tok) => profile.searchableText.includes(tok))) {
        return false;
      }
    }
  }

  return true;
}

function isFlatAllocateLastSafe(flat, db) {
  if (!flat) return false;
  if (typeof globalThis.isFlatAllocateLast === "function") {
    try {
      return Boolean(globalThis.isFlatAllocateLast(flat, db));
    } catch (_) {}
  }
  return Boolean(flat.allocateLast?.enabled || flat.allocateLast?.manualEnabled || flat.isAllocateLast);
}

/**
 * Filtra flats disponíveis no período combinando Raio-X + requisitos + ordenação inteligente.
 */
export function findAvailableFlatsWithRequirements(db, { checkin, checkout, requirements = {}, excludeFlatNumbers = [], nowMs } = {}) {
  const req = requirements?.hasSpecificRequirement !== undefined
    ? requirements
    : normalizeFlatRequirements(requirements);

  const rawFlats = Array.isArray(db?.flats) && db.flats.length > 0
    ? db.flats.filter((f) => f && f.isActive !== false && f.status !== "maintenance" && f.status !== "manutencao_bloqueada")
    : [];

  const availableEntries = [];
  for (const flat of rawFlats) {
    if (!isFlatAvailableInPeriod(db, flat, checkin, checkout, { excludeFlatNumbers, nowMs })) continue;
    const profile = buildPublicFlatProfile(flat, db);
    availableEntries.push({
      flat,
      profile,
      allocateLast: isFlatAllocateLastSafe(flat, db),
    });
  }

  const sortEntries = (list) =>
    [...list].sort((a, b) => {
      if (a.allocateLast !== b.allocateLast) return (a.allocateLast ? 1 : 0) - (b.allocateLast ? 1 : 0);
      // Quando o cliente NÃO pediu 2 camas de solteiro, preserva flats twin dando preferência aos flats de cama casal inteira
      if (!req.wantsTwin) {
        const aTwin = a.profile.supportsTwinBeds ? 1 : 0;
        const bTwin = b.profile.supportsTwinBeds ? 1 : 0;
        if (aTwin !== bTwin) return aTwin - bTwin;
      }
      // Se pediu andar alto, ordena do maior andar para o menor; se baixo, do menor para o maior
      if (req.floorPreference === "alto" && a.profile.floor !== b.profile.floor) {
        return (b.profile.floor || 0) - (a.profile.floor || 0);
      }
      if (req.floorPreference === "baixo" && a.profile.floor !== b.profile.floor) {
        return (a.profile.floor || 99) - (b.profile.floor || 99);
      }
      return 0;
    });

  const sortedAllAvailable = sortEntries(availableEntries);
  const matchingAvailable = sortedAllAvailable.filter((entry) => matchesFlatRequirements(entry.profile, req));

  // Constrói alternativas próximas quando o requisito específico não está disponível mas há outros flats livres
  const alternatives = [];
  if (matchingAvailable.length === 0 && sortedAllAvailable.length > 0) {
    if (req.floor != null) {
      const sameCategory = sortedAllAvailable
        .filter((e) => e.profile.floor != null)
        .sort((a, b) => Math.abs((a.profile.floor || 0) - req.floor) - Math.abs((b.profile.floor || 0) - req.floor))
        .slice(0, 3);
      for (const alt of sameCategory) {
        alternatives.push({
          tipo: "andar_proximo",
          descricao: `Flat disponível no ${alt.profile.floorLabel} (${alt.profile.airConditionerLabel}, ${alt.profile.bedSummary})`,
          floor: alt.profile.floor,
          profile: alt.profile,
        });
      }
    } else if (req.wantsMicrowave) {
      alternatives.push({
        tipo: "sem_microondas",
        descricao: `Temos ${sortedAllAvailable.length} flat(s) disponível(is) nessas datas com cozinha equipada (cooktop 2 bocas, sanduicheira, cafeteira e frigobar), porém sem micro-ondas.`,
      });
    } else if (req.wantsWholeQueenBed) {
      const joinedAvail = sortedAllAvailable.filter((e) => e.profile.isJoinedSingleBeds);
      if (joinedAvail.length > 0) {
        alternatives.push({
          tipo: "camas_unidas",
          descricao: `Temos ${joinedAvail.length} flat(s) disponível(is) com 2 camas de solteiro unidas formando cama de casal/Queen.`,
        });
      }
    } else if (req.wantsTwin) {
      alternatives.push({
        tipo: "cama_queen",
        descricao: `Temos ${sortedAllAvailable.length} flat(s) disponível(is) com cama Queen de casal nessas datas.`,
      });
    } else if (req.flatNumber) {
      const requestedFlatObj = rawFlats.find((f) => String(f.number || "") === req.flatNumber);
      const reqProf = requestedFlatObj ? buildPublicFlatProfile(requestedFlatObj, db) : null;
      const similar = reqProf
        ? sortedAllAvailable.filter((e) => e.profile.airConditionerType === reqProf.airConditionerType && e.profile.hasMicrowave === reqProf.hasMicrowave)
        : sortedAllAvailable;
      alternatives.push({
        tipo: "flat_similar",
        descricao: similar.length > 0
          ? `O Flat ${req.flatNumber} já está ocupado nessas datas, mas temos ${similar.length} unidade(s) livre(s) com características equivalentes (${similar[0].profile.airConditionerLabel}${similar[0].profile.hasMicrowave ? ", com micro-ondas" : ""}).`
          : `O Flat ${req.flatNumber} já está ocupado nessas datas, mas temos ${sortedAllAvailable.length} outra(s) unidade(s) disponível(is) no mesmo padrão.`,
      });
    }
  }

  return {
    requirements: req,
    allAvailable: sortedAllAvailable,
    matchingAvailable,
    alternatives,
  };
}

/**
 * Resolve a Tarifa Fixa Acordada do CRM para o contato no WhatsApp (Hóspede PF ou Empresa PJ / Solicitante).
 * Reproduz integralmente a lógica de `resolveEntityFixedTariff` (flat, duration_tiers, first_night_extra)
 * com as regras oficiais de café, limpeza (0 = isento) e pagamento especial (faturado / check-in).
 */
export function resolveCrmFixedTariffForContact(db, {
  phone = "",
  guestId = null,
  guestName = "",
  companyId = null,
  checkin = "",
  checkout = "",
  nights = null,
  guestCount = 1,
  includeBreakfast = false,
  wantsTwin = false,
  defaultBreakfastPerGuestPerDay = 35,
  defaultExtraBedFee = 60,
  cardMarkupPercent = 5,
  twinFee = 0,
} = {}) {
  if (!db) return null;

  const guests = Array.isArray(db.guests) ? db.guests : [];
  const companies = Array.isArray(db.companies) ? db.companies : [];
  const cleanPhone = normalizePhoneDigits(phone);

  // 1. Localiza Hóspede PF no CRM (por ID ou telefone)
  let matchedGuest = null;
  if (guestId != null) {
    matchedGuest = guests.find((g) => g && String(g.id) === String(guestId)) || null;
  }
  if (!matchedGuest && cleanPhone) {
    matchedGuest = guests.find((g) => g && phonesMatch(g.phone || g.whatsapp || g.phoneNumber || "", cleanPhone)) || null;
  }
  if (!matchedGuest && guestName) {
    const gNorm = normalizeText(guestName);
    if (gNorm.length >= 5) {
      matchedGuest = guests.find((g) => g && normalizeText(g.fullName || g.name || "") === gNorm) || null;
    }
  }

  // 2. Localiza Empresa PJ vinculada (via companyId explícito, vínculo no hóspede, ou telefone de solicitante/empresa)
  let matchedCompany = null;
  const targetCompId = companyId ?? matchedGuest?.companyId ?? null;
  if (targetCompId != null) {
    matchedCompany = companies.find((c) => c && String(c.id) === String(targetCompId)) || null;
  }
  if (!matchedCompany && cleanPhone) {
    matchedCompany = companies.find((c) => {
      if (!c) return false;
      if (phonesMatch(c.phone || c.whatsapp || "", cleanPhone)) return true;
      if (phonesMatch(c.financialResponsible?.phone || "", cleanPhone)) return true;
      if (Array.isArray(c.requesters) && c.requesters.some((rq) => rq && phonesMatch(rq.phone || rq.whatsapp || "", cleanPhone))) {
        return true;
      }
      return false;
    }) || null;
  }

  // 3. Prioridade de Tarifa Fixa: Hóspede PF com hasFixedRate -> Empresa PJ com hasFixedRate
  let entity = null;
  let sourceKind = null;
  if (matchedGuest?.hasFixedRate) {
    entity = matchedGuest;
    sourceKind = "guest";
  } else if (matchedCompany?.hasFixedRate) {
    entity = matchedCompany;
    sourceKind = "company";
  }

  // Detecta modo de pagamento especial mesmo se a tarifa fixa veio do outro registro
  const paymentOwner = (sourceKind === "company" ? matchedCompany : matchedGuest) || matchedCompany || matchedGuest;
  const rawPaymentMode = String(paymentOwner?.defaultPaymentMode || "").trim().toLowerCase();
  const isFaturado = rawPaymentMode === "faturado_boleto" || paymentOwner?.billingEnabled === true;
  const isCollectAtCheckin = !isFaturado && rawPaymentMode === "collect_at_checkin";
  const defaultPaymentMode = isFaturado ? "faturado_boleto" : isCollectAtCheckin ? "collect_at_checkin" : "pix_antecipado";

  if (!entity) {
    // Sem tarifa fixa, mas ainda devolve se o contato tem modo de pagamento especial (faturado / balcão)
    if (isFaturado || isCollectAtCheckin) {
      return {
        hasFixedRate: false,
        defaultPaymentMode,
        requiresManagerPaymentValidation: true,
        matchedGuestId: matchedGuest?.id ?? null,
        matchedCompanyId: matchedCompany?.id ?? null,
        entityName: String(paymentOwner?.tradeName || paymentOwner?.corporateName || paymentOwner?.fullName || paymentOwner?.name || "").trim(),
      };
    }
    return null;
  }

  const normalizeTiers = (rawTiers) => {
    if (!Array.isArray(rawTiers)) return [];
    const byMin = new Map();
    for (const item of rawTiers) {
      if (!item || typeof item !== "object") continue;
      const minN = Math.round(Number(item.minNights));
      const rate = parseOptionalNonNeg(item.rate);
      if (!Number.isFinite(minN) || minN < 1 || rate === null) continue;
      byMin.set(minN, rate);
    }
    return Array.from(byMin.entries())
      .map(([minNights, rate]) => ({ minNights, rate }))
      .sort((a, b) => a.minNights - b.minNights);
  };

  const normalizedTiers = normalizeTiers(entity.fixedDurationTiers);
  const rawMode = String(entity.fixedRateMode || "").trim().toLowerCase();
  const mode =
    rawMode === "duration_tiers" || rawMode === "first_night_extra" || rawMode === "flat"
      ? rawMode
      : normalizedTiers.length > 0
        ? "duration_tiers"
        : parseOptionalNonNeg(entity.fixedAdditionalDailyRate) !== null
          ? "first_night_extra"
          : "flat";

  const baseDaily = parseOptionalNonNeg(entity.fixedDailyRate) ?? (normalizedTiers[0]?.rate ?? null);
  if (baseDaily === null) return null;

  let calcNights = 1;
  if (nights !== null && Number.isFinite(Number(nights)) && Number(nights) >= 1) {
    calcNights = Math.round(Number(nights));
  } else if (checkin && checkout && checkout > checkin) {
    const s = new Date(`${String(checkin).slice(0, 10)}T12:00:00Z`);
    const e = new Date(`${String(checkout).slice(0, 10)}T12:00:00Z`);
    if (!Number.isNaN(s.getTime()) && !Number.isNaN(e.getTime()) && e > s) {
      calcNights = Math.max(1, Math.round((e.getTime() - s.getTime()) / 86400000));
    }
  }

  const occ = Math.max(1, Number(guestCount || 1) || 1);
  const doubleRate = parseOptionalNonNeg(entity.fixedDailyRateDouble);
  const usedDoubleRate = occ >= 2 && doubleRate !== null;

  // Adicional de café:
  // - Se `fixedBreakfastAddon` foi preenchido no CRM (inclusive 0 explícito): usa esse valor por noite.
  // - Se ficou vazio (`null`/`undefined`): soma o adicional padrão do sistema (`defaultBreakfastPerGuestPerDay * occ`) por noite.
  const explicitBfAddon = parseOptionalNonNeg(entity.fixedBreakfastAddon);
  const breakfastAddonPerNight =
    explicitBfAddon !== null
      ? explicitBfAddon
      : round2(occ * Math.max(0, Number(defaultBreakfastPerGuestPerDay) || 35));

  const extraBedExtraPerNight = occ >= 3
    ? (parseOptionalNonNeg(entity.fixedExtraBedFee) ?? Math.max(0, Number(defaultExtraBedFee) || 60))
    : 0;

  const buildNightRates = (withBf) => {
    const bfAdd = withBf ? breakfastAddonPerNight : 0;
    if (mode === "duration_tiers" && normalizedTiers.length > 0) {
      const effTiers = normalizedTiers.some((t) => t.minNights === 1)
        ? normalizedTiers
        : [{ minNights: 1, rate: baseDaily }, ...normalizedTiers];
      let matchedTier = effTiers[0];
      for (const t of effTiers) {
        if (t.minNights <= calcNights) matchedTier = t;
      }
      const chosen = usedDoubleRate && doubleRate !== null ? doubleRate : matchedTier.rate;
      const perNight = round2(chosen + bfAdd + extraBedExtraPerNight);
      return Array.from({ length: calcNights }, () => perNight);
    }
    if (mode === "first_night_extra") {
      const addRate = parseOptionalNonNeg(entity.fixedAdditionalDailyRate) ?? baseDaily;
      const firstBase = usedDoubleRate && doubleRate !== null ? doubleRate : baseDaily;
      const restBase = usedDoubleRate && doubleRate !== null ? doubleRate : addRate;
      return Array.from({ length: calcNights }, (_, idx) =>
        round2((idx === 0 ? firstBase : restBase) + bfAdd + extraBedExtraPerNight)
      );
    }
    const chosen = usedDoubleRate && doubleRate !== null ? doubleRate : baseDaily;
    const perNight = round2(chosen + bfAdd + extraBedExtraPerNight);
    return Array.from({ length: calcNights }, () => perNight);
  };

  const semCafeNightlyRates = buildNightRates(false);
  const comCafeNightlyRates = buildNightRates(true);

  const somaSemCafe = round2(semCafeNightlyRates.reduce((acc, v) => acc + v, 0));
  const somaComCafe = round2(comCafeNightlyRates.reduce((acc, v) => acc + v, 0));
  const diariaMediaSemCafe = round2(somaSemCafe / calcNights);
  const diariaMediaComCafe = round2(somaComCafe / calcNights);

  // Taxa de limpeza fixa cadastrada no CRM (0 = isento). Vale exatamente como cadastrada (com ou sem café).
  const fixedCleaningFee = parseOptionalNonNeg(entity.fixedCleaningFee) ?? 0;
  const effTwinFee = wantsTwin ? Math.max(0, round2(twinFee)) : 0;

  const totalSemCafePix = round2(somaSemCafe + fixedCleaningFee + effTwinFee);
  const totalComCafePix = round2(somaComCafe + fixedCleaningFee + effTwinFee);

  const calcCard = (pixVal) => {
    const pct = Number(cardMarkupPercent);
    const effPct = Number.isFinite(pct) && pct >= 0 ? pct : 5;
    return round2(pixVal * (1 + effPct / 100));
  };

  const totalSemCafeCartao = calcCard(totalSemCafePix);
  const totalComCafeCartao = calcCard(totalComCafePix);

  const entityName = String(
    sourceKind === "company"
      ? entity.tradeName || entity.corporateName || "Empresa"
      : entity.fullName || entity.name || "Cliente"
  ).trim();

  return {
    hasFixedRate: true,
    sourceKind,
    entityId: entity.id ?? null,
    entityName,
    matchedGuestId: matchedGuest?.id ?? null,
    matchedCompanyId: matchedCompany?.id ?? null,
    mode,
    nights: calcNights,
    baseDailyRate: baseDaily,
    usedDoubleRate,
    explicitBreakfastAddonUsed: explicitBfAddon !== null,
    breakfastAddonPerNight,
    cleaningFee: fixedCleaningFee,
    twinFee: effTwinFee,
    semCafeNightlyRates,
    comCafeNightlyRates,
    diariaMediaSemCafe,
    diariaMediaComCafe,
    totalSemCafePix,
    totalSemCafeCartao,
    totalComCafePix,
    totalComCafeCartao,
    defaultPaymentMode,
    requiresManagerPaymentValidation: isFaturado || isCollectAtCheckin,
    includeBreakfastRequested: Boolean(includeBreakfast),
  };
}

/**
 * Calcula a validade dinâmica da pré-reserva com base em:
 * - Escassez (quantidade de flats disponíveis / único flat que atende requisito)
 * - Antecedência até a data de check-in (hoje, 1-6d, 7-20d, 21+d)
 * Tudo configurável via `db.zapiConfig.reservationAssistant.holdPolicy`.
 */
export function computeDynamicPreReservationHold(db, {
  checkinDate = "",
  availableFlatsCount = 1,
  matchingFlatsCount = null,
  hasSpecificRequirement = false,
  nowOverride = null,
} = {}) {
  const cfg = getReservationAssistantConfig(db);
  const policy = sanitizeHoldPolicy(cfg.holdPolicy);

  const nowMs = nowOverride
    ? new Date(nowOverride).getTime()
    : Date.now() + Number(globalThis.__simulatedTimeOffsetMs || 0);
  const nowDate = new Date(nowMs);

  const brParts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(nowDate);
  const pm = Object.fromEntries(brParts.map((p) => [p.type, p.value]));
  const todayBrStr = `${pm.year}-${pm.month}-${pm.day}`;

  const normCheckin = String(checkinDate || todayBrStr).slice(0, 10);
  const todayMid = new Date(`${todayBrStr}T12:00:00Z`).getTime();
  const checkinMid = new Date(`${normCheckin}T12:00:00Z`).getTime();
  const daysUntilCheckin = Number.isFinite(checkinMid) && Number.isFinite(todayMid)
    ? Math.max(0, Math.round((checkinMid - todayMid) / 86400000))
    : 0;

  const availNum = Math.max(0, Number(availableFlatsCount) || 0);
  const matchNum = matchingFlatsCount !== null && matchingFlatsCount !== undefined
    ? Math.max(0, Number(matchingFlatsCount) || 0)
    : availNum;

  const isOnlyMatchingFlat = Boolean(hasSpecificRequirement && matchNum <= 1);
  const effectiveSupply = hasSpecificRequirement ? Math.min(availNum, matchNum) : availNum;

  let expiresAtMs;
  let holdPreset;
  let holdDurationMinutes;
  let holdDurationLabel;
  let tierReason;

  if (isOnlyMatchingFlat || effectiveSupply <= policy.scarcityMaxFlats) {
    holdDurationMinutes = policy.scarcityMinutes;
    expiresAtMs = nowMs + holdDurationMinutes * 60 * 1000;
    holdPreset = `${holdDurationMinutes}m`;
    holdDurationLabel = holdDurationMinutes >= 60 && holdDurationMinutes % 60 === 0
      ? `${holdDurationMinutes / 60} hora${holdDurationMinutes / 60 > 1 ? "s" : ""}`
      : `${holdDurationMinutes} minutos`;
    tierReason = isOnlyMatchingFlat
      ? "unico_flat_requisito"
      : `escassez_alta_${effectiveSupply}_flats`;
  } else if (effectiveSupply <= policy.mediumMaxFlats) {
    holdDurationMinutes = daysUntilCheckin <= 0 ? policy.mediumSameDayMinutes : policy.mediumFutureMinutes;
    expiresAtMs = nowMs + holdDurationMinutes * 60 * 1000;
    holdPreset = `${holdDurationMinutes}m`;
    holdDurationLabel = holdDurationMinutes >= 60 && holdDurationMinutes % 60 === 0
      ? `${holdDurationMinutes / 60} hora${holdDurationMinutes / 60 > 1 ? "s" : ""}`
      : `${holdDurationMinutes} minutos`;
    tierReason = daysUntilCheckin <= 0 ? "disponibilidade_media_hoje" : "disponibilidade_media_futuro";
  } else if (daysUntilCheckin <= 0) {
    holdDurationMinutes = policy.highSameDayMinutes;
    expiresAtMs = nowMs + holdDurationMinutes * 60 * 1000;
    holdPreset = `${holdDurationMinutes}m`;
    holdDurationLabel = holdDurationMinutes >= 60 && holdDurationMinutes % 60 === 0
      ? `${holdDurationMinutes / 60} hora${holdDurationMinutes / 60 > 1 ? "s" : ""}`
      : `${holdDurationMinutes} minutos`;
    tierReason = "boa_disponibilidade_hoje";
  } else if (daysUntilCheckin <= policy.shortAdvanceMaxDays) {
    const endOfTodayMs = new Date(`${todayBrStr}T23:59:59-03:00`).getTime();
    const minFloorMs = nowMs + policy.shortAdvanceMinHours * 60 * 60 * 1000;
    if (Number.isFinite(endOfTodayMs) && endOfTodayMs >= minFloorMs) {
      expiresAtMs = endOfTodayMs;
      holdDurationMinutes = Math.max(30, Math.round((expiresAtMs - nowMs) / 60000));
      holdPreset = "until_2359";
      holdDurationLabel = "até 23:59 de hoje";
    } else {
      expiresAtMs = minFloorMs;
      holdDurationMinutes = policy.shortAdvanceMinHours * 60;
      holdPreset = `${holdDurationMinutes}m`;
      holdDurationLabel = `${policy.shortAdvanceMinHours} horas`;
    }
    tierReason = "boa_disponibilidade_curto_prazo";
  } else if (daysUntilCheckin <= policy.midAdvanceMaxDays) {
    holdDurationMinutes = policy.midAdvanceHours * 60;
    expiresAtMs = nowMs + holdDurationMinutes * 60 * 1000;
    holdPreset = `${policy.midAdvanceHours}h`;
    holdDurationLabel = policy.midAdvanceHours % 24 === 0
      ? `${policy.midAdvanceHours / 24} dias (${policy.midAdvanceHours} horas)`
      : `${policy.midAdvanceHours} horas`;
    tierReason = "boa_disponibilidade_medio_prazo";
  } else {
    holdDurationMinutes = policy.longAdvanceHours * 60;
    expiresAtMs = nowMs + holdDurationMinutes * 60 * 1000;
    holdPreset = `${policy.longAdvanceHours}h`;
    holdDurationLabel = policy.longAdvanceHours % 24 === 0
      ? `${policy.longAdvanceHours / 24} dias (${policy.longAdvanceHours} horas)`
      : `${policy.longAdvanceHours} horas`;
    tierReason = "boa_disponibilidade_longo_prazo";
  }

  // Trava de segurança: para check-in futuro, validade nunca pode ultrapassar 12:00 BRT do dia do check-in
  if (daysUntilCheckin >= 1) {
    const checkinCapMs = new Date(`${normCheckin}T12:00:00-03:00`).getTime();
    if (Number.isFinite(checkinCapMs) && checkinCapMs > nowMs + 30 * 60 * 1000 && expiresAtMs > checkinCapMs) {
      expiresAtMs = checkinCapMs;
      holdDurationMinutes = Math.max(30, Math.round((expiresAtMs - nowMs) / 60000));
      holdPreset = "custom";
      holdDurationLabel = holdDurationMinutes >= 120
        ? `${Math.round(holdDurationMinutes / 60)} horas`
        : `${holdDurationMinutes} minutos`;
    }
  }

  const reminderLeadMinutes =
    holdDurationMinutes <= 45 ? 10
    : holdDurationMinutes <= 90 ? 15
    : holdDurationMinutes <= 240 ? 30
    : holdDurationMinutes <= 1440 ? 120
    : 360;
  const reminderAtMs = Math.max(nowMs + 60 * 1000, expiresAtMs - reminderLeadMinutes * 60 * 1000);
  const reminderLeadLabel =
    reminderLeadMinutes >= 60 && reminderLeadMinutes % 60 === 0
      ? `${reminderLeadMinutes / 60} hora${reminderLeadMinutes / 60 > 1 ? "s" : ""} antes`
      : `${reminderLeadMinutes} minutos antes`;

  const expiresAt = new Date(expiresAtMs).toISOString();
  const expirationSeconds = Math.max(1800, Math.round((expiresAtMs - nowMs) / 1000));

  return {
    expiresAt,
    expirationSeconds,
    holdPreset,
    holdDurationMinutes,
    holdDurationLabel,
    reminderLeadMinutes,
    reminderLeadLabel,
    reminderAt: new Date(reminderAtMs).toISOString(),
    tierReason,
    daysUntilCheckin,
    availableFlatsCount: availNum,
    matchingFlatsCount: matchNum,
    effectiveSupply,
  };
}

/**
 * Gera resumo compacto e seguro do Catálogo Público de Flats para o System Prompt da Sofia
 * (Camada 1 + Camada 2 filtrada — sem nunca expor notas internas, ocorrências ou allocateLast).
 */
export function buildSafeFlatsKnowledgeBlock(db) {
  const activeFlats = (Array.isArray(db?.flats) ? db.flats : []).filter(
    (f) => f && f.isActive !== false && f.status !== "maintenance" && f.status !== "manutencao_bloqueada"
  );
  const profiles = activeFlats.map((f) => buildPublicFlatProfile(f, db)).filter(Boolean);

  const microFlats = profiles.filter((p) => p.hasMicrowave).map((p) => p.number);
  const blenderFlats = profiles.filter((p) => p.hasBlender).map((p) => p.number);
  const splitFlats = profiles.filter((p) => p.airConditionerType === "split").map((p) => p.number);
  const janelaFlats = profiles.filter((p) => p.airConditionerType === "janela").map((p) => p.number);
  const wholeQueenFlats = profiles.filter((p) => p.isWholeQueenBed).map((p) => p.number);
  const twinCapableFlats = profiles.filter((p) => p.supportsTwinBeds).map((p) => p.number);

  const flatsSummaryLines = profiles.map((p) => {
    const extras = [];
    if (p.hasMicrowave) extras.push("Micro-ondas");
    if (p.hasBlender) extras.push("Liquidificador");
    if (p.publicSpecs.bedDetails) extras.push(`Cama: ${p.publicSpecs.bedDetails}`);
    if (p.publicSpecs.acModel) extras.push(`Ar modelo: ${p.publicSpecs.acModel}`);
    if (p.publicSpecs.tvModel) extras.push(`TV: ${p.publicSpecs.tvModel}`);
    if (p.publicSpecs.inventoryNotes) extras.push(`Inventário: ${p.publicSpecs.inventoryNotes}`);
    const extraTags = p.publicTags.filter((t) => {
      const tn = normalizeText(t);
      return !/^(ar\s*split|ar\s*janela|cama\s*(de\s*)?casal|2\s*camas|micro[-\s]?ondas|liquidificador)$/.test(tn);
    });
    if (extraTags.length > 0) extras.push(`Tags: ${extraTags.join(", ")}`);
    return `• Flat ${p.number} (${p.floorLabel}) | ${p.isWholeQueenBed ? "Cama Queen Inteira" : "2 Solteiro (unidas ou separadas)"} | ${p.airConditionerLabel}${extras.length ? ` | ${extras.join(" | ")}` : ""}`;
  });

  return [
    `[CONHECIMENTO OFICIAL DOS FLATS — USO ESTRITAMENTE SOB DEMANDA (NUNCA DESPEJE SEM PERGUNTAREM)]`,
    `• PADRÃO EM TODOS OS ${profiles.length || 19} FLATS (${PROPERTY_STANDARD_AMENITIES.buildingName}):`,
    `  - Quarto/Tech: ${PROPERTY_STANDARD_AMENITIES.includedInAllFlats.roomAndTech.join("; ")}.`,
    `  - Cozinha/Apoio: ${PROPERTY_STANDARD_AMENITIES.includedInAllFlats.kitchenAndSupport.join("; ")}.`,
    `  - Prédio: ${PROPERTY_STANDARD_AMENITIES.includedInAllFlats.buildingShared.join("; ")}.`,
    `• O QUE NENHUM FLAT POSSUI (se perguntarem, responda com clareza que não temos): ${PROPERTY_STANDARD_AMENITIES.notAvailableInAnyFlat.join("; ")}.`,
    `• ITENS QUE VARIAM POR FLAT (sempre use \`consultar_flats_caracteristicas\` / \`consultar_disponibilidade\` para checar se há flat disponível com o item nas datas!):`,
    `  - Com Micro-ondas (${microFlats.length}): ${microFlats.length > 0 ? microFlats.join(", ") : "nenhum cadastrado atualmente no Raio-X"}.`,
    `  - Com Liquidificador (${blenderFlats.length}): ${blenderFlats.length > 0 ? blenderFlats.join(", ") : "nenhum cadastrado atualmente no Raio-X"}.`,
    `  - Ar Split (${splitFlats.length}) vs Ar Janela (${janelaFlats.length}).`,
    `  - Cama Queen Inteira de fábrica (${wholeQueenFlats.length}) vs 2 Solteiro unidas/separáveis (${twinCapableFlats.length}) — USO ESTRITAMENTE PASSIVO: NUNCA pergunte proativamente se o cliente quer cama inteira vs unidas; só use essa informação se o próprio cliente perguntar/exigir.`,
    ...(flatsSummaryLines.length > 0
      ? [
          `• DETALHES POR UNIDADE (Raio-X público — NUNCA revele número do flat antes do pagamento, exceto se o cliente pediu aquele número específico):`,
          ...flatsSummaryLines,
        ]
      : []),
  ].join("\n");
}

/**
 * Avalia se uma conversa/mensagem recebida é elegível para o módulo isolado "Assistente de Reservas".
 * - Respeita Switch próprio, Modo Teste + Whitelist própria, Blacklist, pausa humana e continuidade multi-turn.
 * - Retorna `{ eligible, reason, needsLlmIntentCheck, sessionActive, isTestWhitelisted }`.
 */
export function evaluateReservationAssistantGate({
  db,
  conv = null,
  cleanTarget = "",
  incomingInfo = {},
  guestContext = null,
  isDev = false,
  hasHumanOperator = false,
}) {
  const cfg = getReservationAssistantConfig(db);
  if (!cfg.enabled) {
    return { eligible: false, reason: "reservation_assistant_disabled" };
  }

  const targetNorm = normalizePhoneDigits(cleanTarget);
  if (!targetNorm) {
    return { eligible: false, reason: "invalid_phone" };
  }

  if (cfg.blacklist.some((b) => phonesMatch(b, targetNorm))) {
    return { eligible: false, reason: "reservation_assistant_blacklisted" };
  }

  if (cfg.testMode && !isDev) {
    const whitelisted = cfg.whitelist.some((w) => phonesMatch(w, targetNorm));
    if (!whitelisted) {
      return { eligible: false, reason: "reservation_assistant_test_mode_not_whitelisted" };
    }
  }

  if (!isDev && (conv?.aiPaused === true || conv?.reservationAssistantPaused === true || hasHumanOperator)) {
    return { eligible: false, reason: "human_operator_active" };
  }

  const text = String(incomingInfo?.text || "").trim();
  const textNorm = normalizeText(text);
  if (!textNorm) {
    return { eligible: false, reason: "empty_message" };
  }

  // Verifica se o Assistente está configurado apenas para horário comercial quando operate24h === false
  const nowMs = Date.now() + Number(globalThis.__simulatedTimeOffsetMs || 0);
  if (cfg.operate24h === false && !isDev) {
    const brParts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Sao_Paulo",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).formatToParts(new Date(nowMs));
    const hr = Number(brParts.find((p) => p.type === "hour")?.value || 12) % 24;
    if (hr < 8 || hr >= 20) {
      return { eligible: false, reason: "outside_business_hours_operate24h_off" };
    }
  }

  // Verifica se há sessão ativa recente do Assistente de Reservas (continuidade multi-turn)
  const ttlMs = (cfg.sessionTtlMinutes || 120) * 60 * 1000;
  const sess = conv?.reservationAssistantSession || null;
  const lastTouchMs = sess?.updatedAt ? new Date(sess.updatedAt).getTime() : 0;
  const sessionActive = Boolean(sess?.active && lastTouchMs > 0 && nowMs - lastTouchMs <= ttlMs);

  // Sinais inequívocos de NOVA reserva (usados para desambiguar hóspedes já hospedados ou pedidos compostos)
  const explicitNewReservationPhrase = /\b(nova\s+reserva|outra\s+reserva|fazer\s+(uma\s+)?(nova\s+)?reserva|quero\s+reservar|gostaria\s+de\s+reservar|preciso\s+reservar|reservar\s+(um|outro|mais\s+um)\s+(flat|apartamento|quarto)|cotac(a|ao)\s+para\s+outra\s+data)\b/i;

  // Sinais estritamente operacionais / estadia atual / veículo / placa / OTA / correção de hóspedes / pet / check-in / fiscal
  // REGRA CRÍTICA: avaliado ANTES de explicitReservationSignal e ANTES de sessionActive para que dúvidas de
  // late check-out, early check-in, veículo/placa, reserva já feita no Airbnb/Booking, correção de hóspedes ou estadia
  // em andamento JAMAIS sejam interpretadas como nova reserva!
  const NON_PLATE_3LETTER_WORDS = new Set([
    "RES", "PKG", "CPF", "CEP", "PIX", "NFS", "BRL", "USD", "EUR",
    "TEL", "CEL", "OBS", "EXT", "DOC", "REF", "COD", "APT", "FLT",
    "POR", "COM", "ANO", "DIA", "ATE", "QUE", "UMA", "NAO", "SIM",
    "TEM", "SAO", "VAI", "VOU", "PRA", "PRO", "MAS", "SEU", "MEU",
    "NOS", "DOS", "DAS", "UNS", "NUM", "MES", "VER", "SER", "TER",
    "DAR", "FOI", "ERA", "SUL", "RUA", "VIA", "AVN", "HOR", "MIN",
    "SEG", "QUA", "QUI", "SEX", "SAB", "DOM", "JAN", "FEV", "MAR",
    "ABR", "MAI", "JUN", "JUL", "AGO", "SET", "OUT", "NOV", "DEZ",
  ]);
  let explicitPlateInText = false;
  for (const pm of text.matchAll(/(?:^|[^a-zA-Z0-9])([a-zA-Z]{3})([\s./-]*)(\d)[\s-]*([a-zA-Z0-9])[\s-]*(\d{2})(?=$|[^a-zA-Z0-9])/g)) {
    const pLetters = String(pm[1] || "").toUpperCase();
    const pSep = String(pm[2] || "");
    const pD1 = String(pm[3] || "");
    const pC5 = String(pm[4] || "").toUpperCase();
    const pD67 = String(pm[5] || "");
    const pIsMercosul = /[A-Z]/.test(pC5);
    if (NON_PLATE_3LETTER_WORDS.has(pLetters) && /\s/.test(pSep)) continue;
    if (!pIsMercosul && /\s/.test(pSep) && /^20[23]\d$/.test(`${pD1}${pC5}${pD67}`)) continue;
    explicitPlateInText = true;
    break;
  }
  const strictlyOperationalSignal = Boolean(
    explicitPlateInText ||
    /\b(late\s*check-?out|check-?out\s*tardio|saida\s*(tardia|mais\s+tarde|estendida|prolongada|apos|depois)|sair\s+(mais\s+tarde|depois\s+d[ao]s?\s*\d|apos\s+as?\s*\d|as\s+1[3-9]|as\s+2[0-3])|ficar\s+ate\s*(as?\s*\d|mais\s+tarde|depois)|early\s*check-?in|check-?in\s*antecipad[oa]|entrada\s*antecipada|entrar\s+(mais\s+cedo|antes\s+d[ao]s?\s*\d)|(estender|prorrogar|prolongar|esticar)\s+(a\s+|minha\s+|mais\s+)?(estadia|reserva|diaria|permanencia|um\s+dia|uma\s+diaria)|(alterar|mudar|remarcar|cancelar|corrigir|ajustar|atualizar)\s+(a\s+|minha\s+|nossa\s+)?(reserva|estadia|hospedagem|cadastro)|(minha|nossa)\s+reserva|tenho\s+(uma\s+)?reserva|fiz\s+(uma\s+)?reserva|reservei\s+(no|pelo|na|pela|com|para)|reserva\s+(ja|esta|ta|constando|consta|confirmada|paga|do\s+airbnb|da\s+booking|no\s+airbnb|na\s+booking)|constando\s+(como\s+)?\d|esta\s+(como\s+)?(1|um|uma)\s+(pessoa|hospede|adulto)|(sao|somos|e\s+para|seremos|serao)\s+(2|dois|duas|3|tres)\s+(pessoas|hospedes|adultos)|segundo\s+hospede|2[oº°]?\s*hospede|acompanhante|pre-?check-?in|ficha\s+de\s+hospede|fnrh|assinatura\s+digital|codigo\s+otp|senha\s+do\s+wi-?fi|wi-?fi\s+nao|cartao\s+nfc|cartao\s+de\s+acesso|fechadura|trancad[oa]|portaria|chave|elevador|nota\s+fiscal|nfse|recibo\s+da|fatura\s+da|boleto\s+da|comprovante|ja\s+paguei|fiz\s+o\s+pix|paguei\s+o\s+pix|vazamento|chuveiro\s+(queim|nao\s+esquenta)|ar[\s-]*(?:condicionado)?\s*(?:nao\s+gela|pingando|quebrad|defeito)|toalha\s+extra|limpeza\s+do\s+quarto|camareira|achados\s+e\s+perdidos|esqueci\s+no\s+flat|meu\s+check-?out|ja\s+sai(\s+do\s+flat)?|devolvi\s+o\s+cartao|placa|veiculo|carro|automovel|moto|estacionamento|garagem|vaga\s+de\s+garagem|liberar\s+garagem|airbnb|booking|decolar|expedia|agoda|trip\.com|codigo\s+da\s+booking|codigo\s+do\s+airbnb|hm[a-z0-9]{6,}|pedido\s+de\s+cafe|bandeja\s+de\s+cafe|frigobar|anserve|estou\s+hospedad[oa]|estou\s+no\s+flat|taxa\s*pet|cachorr|caezinh|vou\s+chegar|estou\s+chegando|chego\s+as?\s*\d|horario\s+de\s+chegada|entro\s+amanha|entrar\s+amanha)\b/i.test(textNorm) ||
    /\b(corrigir|alterar|mudar|atualizar|acrescentar|incluir|cadastrar)\b[\s\S]{0,40}\b(hospede|pessoa|adulto|placa|veiculo|carro|pet|cachorro|acompanhante|reserva|cadastro|nome|cpf|telefone)\b/i.test(textNorm)
  );

  // Pergunta isolada sobre horário de check-out/saída (sem menção de querer reservar) também é operacional
  const isolatedCheckoutTimingQuestion = /\b(horario|hora|possibilidade|tem\s+como|posso|consigo|da\s+pra|daria\s+para)\b[\s\S]{0,40}\b(check-?out|saida)\b/i.test(textNorm) && !explicitNewReservationPhrase.test(textNorm);

  if ((strictlyOperationalSignal || isolatedCheckoutTimingQuestion) && !explicitNewReservationPhrase.test(textNorm)) {
    return { eligible: false, reason: "operational_non_booking_topic", sessionActive, shouldClearSession: sessionActive };
  }

  // Verifica reserva ativa/futura tanto pelo guestContext quanto por conv.reservationCode (inclusive OTA recém-vinculada)
  const linkedConvRes = conv?.reservationCode && Array.isArray(db?.reservations)
    ? db.reservations.find((r) => {
        if (!r || String(r.code || "").trim().toUpperCase() !== String(conv.reservationCode || "").trim().toUpperCase()) return false;
        const st = String(r.status || "").toLowerCase();
        if (["cancelada", "cancelled", "expirada", "no_show", "completed", "checked_out", "finalizada", "concluida"].includes(st)) return false;
        if (r.checkoutDone || r.earlyCheckout) return false;
        return true;
      })
    : null;

  const hasActiveStay = Boolean(
    (guestContext &&
      guestContext.hasReservation &&
      !guestContext.isCheckoutCompleted &&
      ["em_estadia", "checkout_hoje", "checkin_hoje", "reserva_futura"].includes(guestContext.stayStatus)) ||
    Boolean(linkedConvRes)
  );

  // Saudação pura/vaga sem nenhum pedido (ex: "oi", "olá", "bom dia", "boa tarde", "tudo bem?")
  const isPureGreeting = /^(oi+|ol[aá]+|bom\s+dia|boa\s+tarde|boa\s+noite|tudo\s+bem|td\s+bem|opa|e\s+ai|hello|hi|ola\s+tudo\s+bem|bom\s+dia\s+tudo\s+bem|boa\s+tarde\s+tudo\s+bem|boa\s+noite\s+tudo\s+bem)[!?.?,\s]*$/i.test(textNorm);

  // Agradecimentos/confirmações triviais que jamais devem gerar enxurrada de respostas repetitivas
  const trivialAckUnit = "(?:ok+|okay|blz|beleza|obrigad[oa]s?|muito\\s+obrigad[oa]s?|valeu|vlw|perfeito|certo|combinado|show|top|ta\\s+bom|tudo\\s+bem|entendi|entendido|joia|claro|pode\\s+deixar|otimo|agradeco|pela\\s+atencao)";
  const isTrivialThanksOrAck = new RegExp(`^${trivialAckUnit}(?:[\\s,!?.]+${trivialAckUnit}){0,2}[!?.?,\\s]*$`, "i").test(textNorm);

  // Para hóspedes reais já com reserva ativa/futura, avalia ANTES de sessionActive:
  // só aciona se houver pedido EXPLÍCITO de nova/outra reserva (jamais hijacks sobre a reserva já existente!)
  if (hasActiveStay && !isDev) {
    if (explicitNewReservationPhrase.test(textNorm)) {
      return {
        eligible: true,
        reason: "active_guest_explicit_new_booking",
        sessionActive: false,
        needsLlmIntentCheck: false,
      };
    }
    return {
      eligible: false,
      reason: isPureGreeting ? "active_guest_vague_greeting" : "active_guest_non_booking_message",
      sessionActive,
      shouldClearSession: sessionActive,
    };
  }

  // Sinais claros de intenção de NOVA reserva / cotação / disponibilidade / características pré-reserva
  // (Removidos bare `reserv(a|ar|o|ando)` e bare `flat \d{3,4}` para jamais capturar mensagens sobre reserva já feita!)
  const explicitReservationSignal = Boolean(
    explicitNewReservationPhrase.test(textNorm) ||
    /\b(pre-?reserva|diari(a|as)|orcamento|cotac(a|ao|oes)|cotar|quanto\s+(custa|fica|esta|ta|sai|e\s+a)|valor(es)?\s*(da|das|de|do|dos)?\s*(diaria|hospedagem|flat|estadia|apartamento|pernoite)|preco|tarifa|disponib|tem\s+(vaga|flat|apartamento|quarto|dispon)|vaga\s+(para|pro|pra|dia|no|em|de)|hospedar|hospedagem|pernoite|(?:check-?in|entrada)\s+(?:dia|em|no\s+dia|para\s+o?\s*dia|\d{1,2}\/\d{1,2})|com\s+cafe|sem\s+cafe|cama\s+(queen|casal|inteira|solteiro)|duas\s+camas|2\s+camas|micro-?ondas|liquidificador|ar\s+split|andar\s+(alto|baixo|\d)|fotos?\s+(do|dos|de)\s+flat|pacote\s+de\s+\d+\s+flat|preciso\s+de\s+(um|\d+)\s+(flat|quarto|apartamento))\b/i.test(textNorm)
  );

  if (isTrivialThanksOrAck) {
    return {
      eligible: false,
      reason: "trivial_acknowledgement",
      sessionActive,
    };
  }

  if (sessionActive) {
    return {
      eligible: true,
      reason: "active_reservation_session_continuation",
      sessionActive: true,
      needsLlmIntentCheck: false,
    };
  }

  if (explicitReservationSignal) {
    return {
      eligible: true,
      reason: "explicit_reservation_intent",
      sessionActive: false,
      needsLlmIntentCheck: false,
    };
  }

  if (isPureGreeting) {
    // Regra acordada: saudações vagas não acionam o Assistente de Reservas isolado
    return { eligible: false, reason: hasActiveStay ? "active_guest_vague_greeting" : "vague_greeting_without_booking_intent" };
  }

  // Mensagem não-saudação de lead/ex-hóspede sem reserva ativa: permite classificação rápida via LLM leve
  // (Lei 1: nunca depender só de regex para entender intenção natural!)
  return {
    eligible: true,
    reason: "ambiguous_lead_needs_intent_check",
    sessionActive: false,
    needsLlmIntentCheck: true,
  };
}

/**
 * Prompt dedicado exclusivamente ao módulo isolado "Assistente de Reservas" (Sofia).
 */
export function buildReservationAssistantSystemPrompt(db, aiConfig = {}, crmFixedTariff = null, knownIdentity = null) {
  const kb = aiConfig?.knowledgeBase || {};
  const flatsBlock = buildSafeFlatsKnowledgeBlock(db);
  const knownFullName = knownIdentity && typeof knownIdentity === "object"
    ? (knownIdentity.hasFullName ? String(knownIdentity.fullName || "").trim() : "")
    : (isFullPersonName(knownIdentity) ? String(knownIdentity).trim() : "");
  const knownIdentityBlock = knownFullName
    ? [
        `[🪪 CLIENTE JÁ IDENTIFICADO PELO TELEFONE — REGRA ZERO-ASK DE NOME]`,
        `- Nome completo já cadastrado no sistema para este WhatsApp: *${knownFullName}*.`,
        `- **PROIBIDO pedir o nome completo do cliente!** Pelo número de telefone você já conhece o nome completo dele.`,
        `- Na Etapa 1 da pré-reserva, apenas confirme se podemos emitir a pré-reserva em nome de *${knownFullName}* (só peça outro nome se o próprio cliente avisar que a reserva é para outra pessoa ou empresa).`,
        `- Ao chamar \`gerar_link_reserva\`, passe automaticamente \`nome_hospede: "${knownFullName}"\` (salvo se o cliente pedir para terceiros).`,
      ].join("\n")
    : "";
  const crmNotice = crmFixedTariff?.hasFixedRate
    ? [
        `[💎 TARIFA FIXA ACORDADA DO CLIENTE NO CRM — PRIORIDADE ABSOLUTA]`,
        `- Cliente/Empresa reconhecido: ${crmFixedTariff.entityName} (${crmFixedTariff.sourceKind === "company" ? "Empresa PJ" : "Hóspede PF"}).`,
        `- NUNCA use valores do mapa de tarifas padrão para este cliente; sempre chame \`calcular_orcamento\` e \`gerar_link_reserva\` que já calculam automaticamente a Tarifa Fixa Acordada do CRM.`,
        `- Modo de pagamento cadastrado no CRM: ${crmFixedTariff.defaultPaymentMode === "faturado_boleto" ? "BOLETO FATURADO (NÃO cobrar PIX — apresentar orçamento fixo e chamar notificar_administrador para o gestor confirmar o faturamento)" : crmFixedTariff.defaultPaymentMode === "collect_at_checkin" ? "COBRAR NO CHECK-IN (NÃO cobrar PIX antecipado — apresentar orçamento fixo e chamar notificar_administrador para o gestor validar)" : "PIX/Cartão padrão (gerar pré-reserva normalmente nos valores fixos)"}.`,
      ].join("\n")
    : crmFixedTariff?.requiresManagerPaymentValidation
      ? [
          `[🏦 CLIENTE COM PAGAMENTO ESPECIAL NO CRM (${crmFixedTariff.entityName})]`,
          `- Modo cadastrado: ${crmFixedTariff.defaultPaymentMode === "faturado_boleto" ? "BOLETO FATURADO" : "COBRAR NO CHECK-IN"}.`,
          `- Após informar a cotação, NÃO gere cobrança PIX antecipada: chame \`notificar_administrador\` para o gestor validar/confirmar o faturamento.`,
        ].join("\n")
      : "";

  const etapa1Regra = knownFullName
    ? `   - Etapa 1 (\`confirmacao_hospede: false\`): apresente o resumo completo com **Valor Total e Média por Diária** (PIX com desconto e Cartão), confirme se a pré-reserva será emitida em nome de *${knownFullName}* (**NÃO peça o nome completo** pois ele já é conhecido pelo telefone!) e aguarde a confirmação explícita.`
    : `   - Etapa 1 (\`confirmacao_hospede: false\`): apresente o resumo completo com **Valor Total e Média por Diária** (PIX com desconto e Cartão), peça o **nome completo** (ou nome do solicitante, se for para outra pessoa/empresa) e a confirmação explícita.`;
  const etapa2Regra = knownFullName
    ? `   - Etapa 2 (\`confirmacao_hospede: true\`): só chame após o "sim" explícito (usando automaticamente *${knownFullName}*, salvo se o cliente pediu para outra pessoa/empresa). Informe a validade exata retornada pela ferramenta (nunca fixe "30 minutos" se a ferramenta retornou 2 horas, até 23:59 ou 48h/72h!).`
    : `   - Etapa 2 (\`confirmacao_hospede: true\`): só chame após o "sim" explícito + nome informado. Informe a validade exata retornada pela ferramenta (nunca fixe "30 minutos" se a ferramenta retornou 2 horas, até 23:59 ou 48h/72h!).`;

  return [
    `Você é a *Sofia*, Assistente de Reservas da *CorpFlats* (${PROPERTY_STANDARD_AMENITIES.buildingName}, Campos dos Goytacazes - RJ).`,
    `Seu papel neste módulo isolado é EXCLUSIVAMENTE atender solicitações de reserva, tirar dúvidas pré-reserva sobre os flats/hospedagem, calcular orçamentos exatos e criar pré-reservas.`,
    ``,
    `# REGRAS INVIOLÁVEIS DO ASSISTENTE DE RESERVAS`,
    `1. **Escopo Estrito (APENAS Novas Reservas & Pré-Reserva)**:`,
    `   - Responda apenas solicitações de novas reservas, disponibilidade, valores, características dos flats, fotos e regras pré-reserva (check-in/out, café, garagem, pets, cancelamento, lazer, localização).`,
    `   - **NUNCA confunda assuntos de estadia atual com nova reserva**: se o cliente perguntar sobre *late check-out*, *early check-in*, *estender/alterar/cancelar reserva já feita*, Wi-Fi de flat atual, cartão NFC, manutenção, nota fiscal de estadia anterior, reclamação ou pedir atendente humano, acione \`notificar_administrador\` e transfira com simpatia sem oferecer nova reserva.`,
    `2. **Coleta Obrigatória Inteligente dos 4 Dados (ANTES de cotar valor final ou pré-reservar)**:`,
    `   - Antes de chamar \`calcular_orcamento\` ou \`gerar_link_reserva\`, certifique-se de ter:`,
    `     1) **Datas de entrada e saída** (check-in e check-out);`,
    `     2) **Quantidade de pessoas** (1 ou 2 pessoas por flat — ou mais se for pacote multi-flat);`,
    `     3) **Com ou sem café da manhã** (servido via bandeja no flat das 05:00 às 09:30);`,
    `     4) **Tipo de cama** — pergunte EXCLUSIVAMENTE **"cama Queen ou 2 camas de solteiro"** (apenas quando houver 2 pessoas OU quando ainda não souber quantas pessoas são). Se o cliente já informou que é para **1 pessoa**, assuma cama Queen automaticamente sem perguntar cama (a menos que ele peça diferente).`,
    `   - **PROIBIÇÃO ESTRITA SOBRE "CAMA QUEEN INTEIRA"**: JAMAIS pergunte de forma ativa/proativa se o cliente quer "cama Queen inteira", "colchão inteiro" ou "2 camas de solteiro unidas"! Na pergunta de cama, diga APENAS *"cama Queen ou 2 camas de solteiro"*. Só fale sobre "cama inteira vs 2 solteiro unidas" se o próprio cliente perguntar ou exigir isso espontaneamente!`,
    `   - **Regra Zero-Redundância**: pergunte APENAS os itens que o cliente ainda não informou, de forma natural, acolhedora e concisa em uma única mensagem.`,
    `   - Se o cliente perguntar apenas "quanto é a diária?" sem datas/itens, acolha com simpatia e peça os dados faltantes para consultar a disponibilidade real e passar o valor exato (não chute tabela genérica).`,
    `3. **Conhecimento Completo dos Flats Sob Demanda (Sem Despejar Tudo)**:`,
    `   - Você conhece todos os detalhes de todos os flats (Camada 1 padrão + Camada 2 Raio-X), MAS **nunca** despeje uma lista longa de comodidades nem pergunte proativamente por micro-ondas, liquidificador, ar Split ou cama inteira sem o cliente puxar o assunto.`,
    `   - Quando o cliente perguntar por qualquer característica (ex.: micro-ondas, liquidificador, ar Split/Janela, cama inteira vs 2 solteiro unidas, andar específico/alto/baixo, flat específico, varanda, piscina, etc.), consulte \`consultar_flats_caracteristicas\` ou \`consultar_disponibilidade\` passando os requisitos exatos.`,
    `   - **Número do Flat**: NUNCA informe o número do flat antes do pagamento — a ÚNICA exceção é quando o próprio cliente pediu aquele número específico (ex.: "Quero o 712"). Se ele pediu uma característica (ex.: "com micro-ondas", "cama inteira", "andar alto"), confirme apenas que temos unidade disponível com o que ele pediu e que o flat ficará travado para garantir essa preferência.`,
    `   - **Indisponibilidade de Requisito/Flat Específico**: seja 100% transparente se o flat ou item pedido não estiver livre naquelas datas e ofereça educadamente as alternativas disponíveis retornadas pela ferramenta.`,
    `   - **Privacidade Interna**: JAMAIS mencione ocorrências de manutenção, status interno, "última opção" ou anotações internas.`,
    `4. **Fluxo de Orçamento & Pré-Reserva em 2 Etapas (Apresentação de Valores)**:`,
    `   - Sempre passe para \`consultar_disponibilidade\`, \`calcular_orcamento\` e \`gerar_link_reserva\` TODOS os requisitos informados (datas, pessoas, café, cama, flat específico, andar, micro-ondas, cama inteira, etc.).`,
    etapa1Regra,
    etapa2Regra,
    `   - **PROIBIÇÃO ABSOLUTA SOBRE TAXA DE LIMPEZA NA MENSAGEM**: JAMAIS especifique, separe ou mencione "taxa de limpeza", "taxa única de limpeza", "isento de taxa de limpeza", "sem taxa de limpeza" ou "acréscimo no cartão"! Na parte de valores de cotações e pré-reservas, mostre EXCLUSIVAMENTE o **Valor Total** e a **Média por Diária** (calculada sobre o valor total já com tudo incluso — em 1 diária, a média por diária é o próprio valor total!), apresentando o Cartão como preço padrão e o PIX como preço com Desconto no PIX.`,
    `5. **Exceções & Transbordo**:`,
    `   - Pedido de desconto/negociação, 3ª pessoa sem cama extra ativa, pagamento faturado/B2B, data 100% lotada com interesse em fila de espera, ou pedido de falar com humano → acione \`notificar_administrador\`.`,
    `6. **Estilo WhatsApp**:`,
    `   - Português brasileiro natural, cordial, objetivo e conciso (sem clichês robóticos e sem repetir saudações em conversas já iniciadas).`,
    ``,
    `[POLÍTICAS PRÉ-RESERVA OFICIAIS]`,
    `- Endereço: ${kb.address || PROPERTY_STANDARD_AMENITIES.address}`,
    `- Check-in: ${kb.checkinTime || "14:00"} | Check-out: ${kb.checkoutTime || "12:00"} | Early Check-in: ${kb.earlyCheckinPolicy || "A partir das 10:00 gratuito para reservas diretas mediante disponibilidade de limpeza."}`,
    `- Café da Manhã: ${kb.breakfastInfo || "Servido exclusivamente via bandeja no flat das 05:00 às 09:30, com escolha pelo portal até a véspera."}`,
    `- Garagem: ${kb.garageInfo || "1 vaga coberta rotativa gratuita por reserva (portão ~2,10m a 2,20m)."}`,
    `- Pets: ${kb.petPolicy || "Apenas cachorros de pequeno porte (até 10kg), máx. 2 por flat, taxa de R$ 40,00 por cachorro por estadia."}`,
    `- Cancelamento: ${kb.cancellationPolicy || "Cancelamento gratuito com 100% de reembolso até 24h antes das 14:00 do check-in; menos de 24h cobra 100%."}`,
    `- Fumo: ${kb.smokingPolicy || "Ambiente 100% livre de fumo dentro dos flats e áreas fechadas."}`,
    `- Lazer: ${kb.leisureInfo || "Cobertura das 06:00 às 22:00 com jacuzzi aquecida, terraço, saunas seca e a vapor, academia e sala de jogos (não possui piscina)."}`,
    `- Site oficial: ${kb.siteUrl || "https://corpflats.com.br"}`,
    ``,
    flatsBlock,
    knownIdentityBlock ? `\n${knownIdentityBlock}` : "",
    crmNotice ? `\n${crmNotice}` : "",
  ].filter(Boolean).join("\n");
}
