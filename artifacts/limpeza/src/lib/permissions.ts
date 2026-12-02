// ══════════════════════════════════════════════════════════════════════════════
// Guest Flow Manager - Catálogo Central de Permissões Granulares por Módulo
// ══════════════════════════════════════════════════════════════════════════════

export interface PermissionModule {
  href: string;
  label: string;
  description: string;
  devOnly?: boolean;
}

export interface PermissionCategory {
  id: string;
  title: string;
  devOnly?: boolean;
  items: PermissionModule[];
}

export const PERMISSION_CATEGORIES: PermissionCategory[] = [
  // 1. 📅 Reservas & Hospedagem (reservas)
  {
    id: "reservas",
    title: "📅 Reservas & Hospedagem",
    items: [
      { href: "/reservas", label: "Mapa de Reservas (PMS)", description: "Calendário de ocupação e reservas" },
      { href: "/lista-reservas", label: "Lista de Reservas (Central)", description: "Feed ao vivo de todas as reservas por ordem de chegada, filtros, quarentena OTA e ações rápidas" },
      { href: "/painel-aovivo", label: "Painel Ao Vivo (Monitor 32\")", description: "Painel de TV da operação ao vivo com chegadas, saídas e governança" },
      { href: "/relatorios-reservas", label: "Relatórios & Ocupação (PMS)", description: "Taxa de ocupação, diária média, RevPAR e ranking" },
      { href: "/crm", label: "Hóspedes & Empresas (CRM 360)", description: "LTV, fidelidade, preferências e faturamento PJ" },
      { href: "/portaria", label: "Terminal da Portaria (Tablet)", description: "Check-in presencial e liberação" },
      { href: "/pedidos-cafe", label: "Café da Manhã & Produção", description: "Ficha técnica e montagem dos pedidos" },
      { href: "/relatorios-cafe", label: "Relatórios & Histórico do Café", description: "Insights de consumo, custos e histórico geral" },
      { href: "/reservar", label: "Site de Reservas Diretas", description: "Página pública de vendas" }
    ]
  },

  // 2. 💬 Comunicação & Atendimento (comunicacao)
  {
    id: "comunicacao",
    title: "💬 Comunicação & Atendimento",
    items: [
      { href: "/whatsapp-chat", label: "WhatsApp Web (Chat)", description: "Conversas em tempo real, envio e histórico completo" },
      { href: "/disparo-inteligente", label: "Disparo Inteligente (Broadcast)", description: "Campanhas e avisos via WhatsApp com filtros combináveis e controle de exceções" },
      { href: "/whatsapp", label: "Automação WhatsApp", description: "Réguas de gatilhos, editor, fila e histórico" },
      { href: "/emails", label: "Gerenciador de E-mails", description: "E-mails enviados, agendados, redator e controle do motor" },
      { href: "/notificacoes", label: "Central de Notificações", description: "Alertas de pedidos, chamados e auditoria" }
    ]
  },

  // 3. 🧹 Governança & Manutenção (governanca)
  {
    id: "governanca",
    title: "🧹 Governança & Manutenção",
    items: [
      { href: "/dashboard", label: "Painel de Limpeza", description: "Quartos sujos, limpos e em andamento" },
      { href: "/raio-x-flats", label: "Raio-X & Hub dos Flats", description: "Diário do flat, campanhas (AC/dedetização/cortinas), ficha técnica, 76 tags, preventivas e vistorias" },
      { href: "/status-flats", label: "Status dos Flats (Somente Leitura)", description: "Tela somente visualização para enviar a prestadores e consultar quando podem entrar no flat" },
      { href: "/reports", label: "Fechamento & Diárias", description: "Fechamento quinzenal, extrato em tempo real, vales e PIX" },
      { href: "/lista-compras", label: "Lista de Compras", description: "Itens para reposição, compras e governança" },
      { href: "/observations", label: "Ocorrências & Avarias", description: "Defeitos e manutenções relatadas" },
      { href: "/tasks", label: "Tarefas Preventivas", description: "Trocas de filtro, dedetizações e rotinas" },
      { href: "/surveys", label: "Vistorias de Saída", description: "Conferência de itens e fotos pós checkout" },
      { href: "/servicos", label: "Serviços Externos", description: "Ordens de serviço, manutenção e prestadores" },
      { href: "/achados-perdidos", label: "Achados & Perdidos", description: "Objetos esquecidos, custódia e devoluções" },
      { href: "/automacoes-camareiras", label: "Automação WhatsApp Camareiras", description: "Gatilhos automáticos, alertas de quarto e fechamentos" }
    ]
  },

  // 4. 💰 Financeiro, Tarifas & Fiscal (financeiro)
  {
    id: "financeiro",
    title: "💰 Financeiro, Tarifas & Fiscal",
    items: [
      { href: "/financeiro", label: "ERP Financeiro & DRE", description: "DRE Gerencial, Contas a Pagar/Receber, Long-Stay e Fluxo de Caixa" },
      { href: "/tarifas", label: "Tarifas & Precificação SEBRAE", description: "Calendário, Custo por UH, Tarifa Mínima, Sazonalidade, Canais e WBP" },
      { href: "/pagamentos", label: "Pagamentos, PIX & Cauções", description: "Conciliação PIX Inter, Mercado Pago, Taxas e Cauções" },
      { href: "/notas", label: "Hub de Notas Fiscais (NFS-e)", description: "Chat IA, formulário, livro fiscal e templates" },
      { href: "/funil-vendas", label: "Funil de Vendas & Tráfego IA", description: "Funil 5 etapas, recuperação WhatsApp e anúncios Meta/Google IA" }
    ]
  },

  // 5. 🏨 Propriedade & Equipe (propriedade)
  {
    id: "propriedade",
    title: "🏨 Propriedade & Equipe",
    items: [
      { href: "/equipe", label: "Equipe & Níveis de Acesso", description: "Usuários do sistema, permissões, WhatsApp e senhas" },
      { href: "/rh", label: "Gestão de RH & Colaboradores CLT", description: "Funcionários, escalas 6x1, ponto com selfie/GPS, travas CLT, folha e ASO" },
      { href: "/propriedade", label: "Flats, Políticas & Regras", description: "Quartos, horários, regras da casa e contratos" },
      { href: "/tv-admin", label: "CorpFlats TV (19 Flats)", description: "Gestão das 19 Android TV Boxes, música ambiente e canais" },
      { href: "/garagem", label: "Controle de Garagem & Vagas", description: "Vagas rotativas e placas de veículos" },
      { href: "/avaliacoes-ia", label: "Avaliações & Satisfação IA", description: "Análise de sentimentos e reviews do Google" },
      { href: "/editor-site", label: "Editor Visual do Site", description: "Fotos, comodidades, slogans e textos" }
    ]
  },

  // 6. 🧊 Frigobar & Anserve (frigobar)
  {
    id: "frigobar",
    title: "🧊 Frigobar & Anserve",
    items: [
      { href: "/frigobar", label: "Gestão de Frigobar", description: "Vendas, repasse, cobranças, inadimplência, passagens, cardápio, equipe e insights" },
      { href: "/frigobar-notas", label: "Central de Notas Fiscais", description: "Emissão, anexo e envio automático de Notas Fiscais do frigobar por flat" },
      { href: "/frigobar-reposicao", label: "App da Repositora", description: "Conferência rápida, lançamento diário e reposição nos flats" }
    ]
  },

  // 7. 🛠️ Engenharia & Dev (engenharia, devOnly: true)
  {
    id: "engenharia",
    title: "🛠️ Engenharia & Dev",
    devOnly: true,
    items: [
      { href: "/configuracoes", label: "Integrações Técnicas & Nuvem", description: "Cloudflare R2, Microsoft Graph, chaves de API e certificados", devOnly: true },
      { href: "/zapi-conexao", label: "Conexão Z-API (WhatsApp)", description: "Instância, QR Code, credenciais e status de conexão", devOnly: true },
      { href: "/jornada-reservas", label: "Mapa da Jornada (Fluxograma)", description: "Fluxograma completo de mensagens WhatsApp e e-mails por etapa", devOnly: true },
      { href: "/monitor-servidor", label: "Monitor do Servidor & IA", description: "Telemetria de CPU, RAM em tempo real, RCA e Render stream", devOnly: true },
      { href: "/ia-status", label: "Status da IA", description: "Monitoramento dos modelos Gemini, OpenAI e latências", devOnly: true },
      { href: "/logs", label: "Logs & Auditoria Fail-Safe", description: "Auditoria fail-safe de eventos e erros", devOnly: true }
    ]
  }
];

export const DEV_ONLY_MODULES: string[] = [
  "/configuracoes",
  "/zapi-conexao",
  "/jornada-reservas",
  "/monitor-servidor",
  "/ia-status",
  "/logs"
];

export const ALL_CANONICAL_MODULES: string[] = PERMISSION_CATEGORIES.flatMap(cat => cat.items.map(it => it.href));

export const OPERATIONAL_MODULES: string[] = PERMISSION_CATEGORIES
  .filter(cat => !cat.devOnly)
  .flatMap(cat => cat.items.map(it => it.href));

export const RESERVAS_MODULES: string[] = PERMISSION_CATEGORIES
  .find(c => c.id === "reservas")!
  .items.map(it => it.href);

export const CAMAREIRA_MODULES: string[] = [
  "/dashboard",
  "/reports",
  "/lista-compras",
  "/observations",
  "/tasks",
  "/achados-perdidos"
];

export const RECEPCAO_MODULES: string[] = Array.from(
  new Set([...RESERVAS_MODULES, ...CAMAREIRA_MODULES])
);

export const ANSERVE_REPOSITORA_MODULES: string[] = [
  "/frigobar-reposicao"
];

export const ANSERVE_FATURAMENTO_MODULES: string[] = [
  "/frigobar-notas"
];

export const ANSERVE_GESTOR_MODULES: string[] = [
  "/frigobar",
  "/frigobar-notas",
  "/frigobar-reposicao"
];

export const ADMIN_MODULES: string[] = [...OPERATIONAL_MODULES];

export const DEV_MODULES: string[] = [...ALL_CANONICAL_MODULES];

/**
 * Pacote enxuto de 18 módulos operacionais/financeiros configurado para o perfil limpo (ex: Thamiris).
 */
export const THAMIRIS_CLEAN_MODULES: string[] = [
  // Pacote Principal
  "/reservas",
  "/lista-reservas",
  "/crm",
  "/dashboard",
  "/reports",
  "/notas",
  "/financeiro",
  "/pagamentos",
  // Apoio Governança
  "/observations",
  "/tasks",
  "/lista-compras",
  // WhatsApp Chat
  "/whatsapp-chat",
  // Tarifas
  "/tarifas",
  // Operação Diária
  "/pedidos-cafe",
  "/portaria",
  "/garagem",
  // Automações de Camareiras & Achados e Perdidos
  "/automacoes-camareiras",
  "/achados-perdidos",
];

/**
 * Retorna os módulos padrão canônicos liberados para um determinado perfil base.
 */
export function getDefaultModulesForRole(role?: string | null): string[] {
  const normRole = (role || "").toLowerCase().trim();
  switch (normRole) {
    case "dev":
      return [...DEV_MODULES];
    case "admin":
      return [...ADMIN_MODULES];
    case "anserve_gestor":
      return [...ANSERVE_GESTOR_MODULES];
    case "anserve_faturamento":
      return [...ANSERVE_FATURAMENTO_MODULES];
    case "anserve_repositora":
      return [...ANSERVE_REPOSITORA_MODULES];
    case "recepcao":
    case "reception":
      return [...RECEPCAO_MODULES];
    case "camareira":
    default:
      return [...CAMAREIRA_MODULES];
  }
}

/**
 * Mapeamento exaustivo de rotas alternativas/aliases para suas rotas canônicas no menu/permissões.
 */
export const ROUTE_ALIASES: Record<string, string> = {
  // Equipe / Usuários
  "/usuarios": "/equipe",
  "/usuarios-equipe": "/equipe",
  "/team": "/equipe",
  "/users": "/equipe",

  // Tarifas & Precificação
  "/precificacao-sebrae": "/tarifas",
  "/pricing-sebrae": "/tarifas",
  "/gestao-tarifas": "/tarifas",
  "/tabela-tarifas": "/tarifas",
  "/precos": "/tarifas",

  // Extratos & Fechamento
  "/meu-extrato": "/reports",
  "/extrato": "/reports",
  "/extrato-camareiras": "/reports",
  "/fechamento": "/reports",
  "/fechamento-limpeza": "/reports",
  "/relatorios": "/reports",
  "/history": "/reports",
  "/historico": "/reports",

  // Configurações Técnicas
  "/settings": "/configuracoes",
  "/configuracao": "/configuracoes",
  "/ajustes": "/configuracoes",

  // Z-API
  "/conexao-zapi": "/zapi-conexao",
  "/sistema/zapi": "/zapi-conexao",
  "/zapi": "/zapi-conexao",

  // Jornada
  "/jornada-comunicacao": "/jornada-reservas",
  "/fluxo-reservas": "/jornada-reservas",
  "/mapa-jornada": "/jornada-reservas",
  "/jornada": "/jornada-reservas",

  // Monitor do Servidor
  "/servidor": "/monitor-servidor",
  "/server-monitor": "/monitor-servidor",

  // IA Status
  "/ai-status": "/ia-status",
  "/status-ia": "/ia-status",

  // Logs & Auditoria
  "/auditoria": "/logs",
  "/system-logs": "/logs",
  "/audit": "/logs",

  // Portaria & Recepção
  "/tablet": "/portaria",
  "/recepcao": "/portaria",
  "/reception": "/portaria",

  // Painel Ao Vivo
  "/live-ops": "/painel-aovivo",
  "/aovivo": "/painel-aovivo",

  // Avaliações
  "/reviews-ia": "/avaliacoes-ia",

  // Garagem
  "/estacionamento": "/garagem",

  // Compras
  "/compras": "/lista-compras",

  // Tarefas
  "/tarefas": "/tasks",

  // Achados
  "/achados": "/achados-perdidos",
  "/lost-and-found": "/achados-perdidos",

  // Ocorrências
  "/ocorrencias": "/observations",
  "/avarias": "/observations",

  // E-mails
  "/email-hub": "/emails",
  "/gerenciador-emails": "/emails",

  // WhatsApp Chat
  "/chat": "/whatsapp-chat",
  "/whatsapp-web": "/whatsapp-chat",
  "/chat-whatsapp": "/whatsapp-chat",

  // Automações WhatsApp & Disparo Inteligente
  "/camareiras-whatsapp": "/automacoes-camareiras",
  "/governanca-whatsapp": "/automacoes-camareiras",
  "/whatsapp-automation": "/whatsapp",
  "/automacao-whatsapp": "/whatsapp",
  "/whatsapp-broadcast": "/disparo-inteligente",
  "/broadcast": "/disparo-inteligente",
  "/campanhas-whatsapp": "/disparo-inteligente",

  // Notificações
  "/notifications": "/notificacoes",
  "/alertas": "/notificacoes",

  // Café
  "/cafe-dashboard": "/pedidos-cafe",
  "/historico-cafe": "/pedidos-cafe",
  "/insights-cafe": "/relatorios-cafe",

  // Relatórios de Reservas & Mapa PMS
  "/pms-calendar": "/reservas",
  "/relatorio-reservas": "/relatorios-reservas",
  "/pms-reports": "/relatorios-reservas",

  // CRM
  "/guests": "/crm",
  "/hospedes": "/crm",

  // Pagamentos
  "/payments": "/pagamentos",
  "/recebiveis": "/pagamentos",
  "/taxas": "/pagamentos",

  // Financeiro
  "/financial": "/financeiro",
  "/precificacao": "/financeiro",
  "/finance": "/financeiro",
  "/dre": "/financeiro",
  "/contas": "/financeiro",
  "/fluxo-caixa": "/financeiro",

  // Funil / Tráfego
  "/trafego": "/funil-vendas",
  "/marketing": "/funil-vendas",
  "/ads": "/funil-vendas",

  // Notas Fiscais
  "/nfse": "/notas",
  "/invoices": "/notas",

  // Vistorias
  "/vistorias": "/surveys",

  // Serviços & Raio-X dos Flats
  "/service-orders": "/servicos",
  "/diario-flats": "/raio-x-flats",
  "/hub-manutencao": "/raio-x-flats",
  "/raio-x": "/raio-x-flats",
  "/prontuario-flats": "/raio-x-flats",
  "/ocupacao-flats": "/status-flats",
  "/mapa-status": "/status-flats",

  // Propriedade
  "/hotel": "/propriedade",
  "/regras": "/propriedade",
  "/admin/tv": "/tv-admin",

  // Editor Site
  "/configurar-site": "/editor-site",
  "/personalizar-site": "/editor-site",
  "/site-editor": "/editor-site",
  "/cms": "/editor-site",

  // Lista / Central de Reservas & Caixa de Entrada OTA Unificada
  "/central-reservas": "/lista-reservas",
  "/todas-reservas": "/lista-reservas",
  "/caixa-entrada-ota": "/lista-reservas",
  "/ota-inbox": "/lista-reservas",
  "/quarentena": "/lista-reservas",
  "/ajuda-wbp": "/lista-reservas",
  "/ajuda-channex": "/lista-reservas",

  // Reservar
  "/booking": "/reservar",

  // Frigobar & Anserve (Central Unificada em /frigobar)
  "/anserve": "/frigobar",
  "/frigobar-gestao": "/frigobar",
  "/anserve/reposicao": "/frigobar-reposicao",
  "/anserve/notas": "/frigobar-notas",
  "/notas-frigobar": "/frigobar-notas",
  "/admin/frigobar": "/frigobar",
  "/minibar-admin": "/frigobar",
  "/frigobar-admin": "/frigobar",

  // Gestão de RH & Ponto CLT
  "/colaboradores": "/rh",
  "/funcionarios": "/rh",
  "/recursos-humanos": "/rh",
  "/admin/rh": "/rh",
  "/gestao-rh": "/rh",
  "/rh-dashboard": "/rh",
  "/rh/ponto": "/ponto",
  "/bater-ponto": "/ponto",
  "/terminal-ponto": "/ponto",
  "/ponto-mobile": "/ponto",
  "/registro-ponto": "/ponto"
};

/**
 * Normaliza qualquer rota ou alias para sua rota canônica no sistema de permissões.
 */
export function canonicalizeRoute(path: string): string {
  if (!path) return "";
  const clean = (path.split("?")[0].replace(/\/+$/, "") || "/").toLowerCase();
  return ROUTE_ALIASES[clean] || clean;
}

export interface UserMenuPreferences {
  visibleCount?: number;
  visibleCountUpdatedAt?: number;
  pinnedModules?: string[];
  pinnedModulesUpdatedAt?: number;
  usageCounts?: Record<string, number>;
  lastUsedAt?: Record<string, number>;
  usageResetAt?: number;
  desktopMode?: "expanded" | "single_line" | "pill";
  desktopModeUpdatedAt?: number;
  mobileMode?: "single_line" | "grid" | "pill";
  mobileModeUpdatedAt?: number;
  updatedAt?: number;
}

export interface UserWithPermissions {
  id?: number | string;
  role?: string;
  username?: string;
  allowedModules?: string[];
  customPermissions?: boolean;
  defaultRoute?: string | null;
  hideCopilot?: boolean;
  menuPreferences?: UserMenuPreferences | null;
}

/**
 * Verifica se um usuário possui acesso a determinada rota (suportando aliases).
 */
export function hasModuleAccess(
  user: UserWithPermissions | null | undefined,
  path: string
): boolean {
  if (!user) return false;
  const canonical = canonicalizeRoute(path);

  // Módulos estritamente restritos a desenvolvedores
  if (DEV_ONLY_MODULES.includes(canonical) && user.role !== "dev") {
    return false;
  }

  const userName = (user.username || "").toLowerCase().trim();
  const isCrisOrGrazi =
    user.id === 2 ||
    user.id === 3 ||
    user.id === "2" ||
    user.id === "3" ||
    userName === "cris" ||
    userName === "grazi";

  // Blindagem absoluta de Cris e Grazi (Prestadoras Autônomas de Governança): NUNCA têm acesso a /rh
  if (isCrisOrGrazi && canonical === "/rh") {
    return false;
  }

  // Quando o perfil tem permissões personalizadas (ex: Perfil Limpo da Thamiris ou ajuste manual em Equipe),
  // respeitamos estritamente os módulos selecionados em allowedModules sem injetar extras ocultos.
  const isCustomRestricted =
    user.customPermissions === true ||
    (user.customPermissions === undefined && userName === "thamiris");

  if (!isCustomRestricted) {
    // Garante que perfis Admin/Dev padrão enxerguem Frigobar, Anserve e Painel Ao Vivo mesmo se allowedModules foi salvo antes da criação
    const frigobarAndOpsModules = [
      "/frigobar",
      "/frigobar-notas",
      "/frigobar-reposicao",
      "/painel-aovivo",
    ];
    if (
      (user.role === "dev" || user.role === "admin") &&
      frigobarAndOpsModules.includes(canonical)
    ) {
      return true;
    }

    // Garante que perfis Admin/Dev padrão enxerguem RH, Disparo Inteligente e CorpFlats TV
    const rhAndBroadcastModules = ["/rh", "/disparo-inteligente", "/tv-admin"];
    if (
      (user.role === "dev" || user.role === "admin") &&
      rhAndBroadcastModules.includes(canonical)
    ) {
      return true;
    }
  }

  if (
    user.role === "anserve_gestor" &&
    ["/frigobar", "/frigobar-notas", "/frigobar-reposicao"].includes(canonical)
  ) {
    return true;
  }
  if (user.role === "anserve_faturamento" && canonical === "/frigobar-notas") {
    return true;
  }
  if (user.role === "anserve_repositora" && canonical === "/frigobar-reposicao") {
    return true;
  }

  // Lista efetiva de módulos permitidos
  const allowed = Array.isArray(user.allowedModules)
    ? user.allowedModules
    : getDefaultModulesForRole(user.role);

  if (allowed.some((m) => canonicalizeRoute(m) === canonical)) {
    return true;
  }

  if (!isCustomRestricted) {
    if (canonical === "/disparo-inteligente") {
      const waEquivalents = ["/whatsapp", "/whatsapp-chat", "/crm", "/reservas"];
      return allowed.some((m) => waEquivalents.includes(canonicalizeRoute(m)));
    }

    if (canonical === "/lista-reservas") {
      const resEquivalents = ["/reservas", "/caixa-entrada-ota"];
      if (allowed.some((m) => resEquivalents.includes(canonicalizeRoute(m)) || resEquivalents.includes(m))) {
        return true;
      }
    }

    if (canonical === "/raio-x-flats") {
      if (user.role === "admin" || user.role === "dev") return true;
      const hubEquivalents = ["/servicos", "/tasks", "/observations", "/surveys"];
      return allowed.some((m) => hubEquivalents.includes(canonicalizeRoute(m)));
    }
  }

  return false;
}

/**
 * Resolve a rota inicial ideal após o login conforme o perfil e preferência configurada do usuário.
 */
export function resolveInitialRouteForUser(
  user: UserWithPermissions | null | undefined,
  fallbackDateStr?: string
): string {
  const dateQuery = fallbackDateStr ? `?date=${fallbackDateStr}` : "";
  if (!user) return `/dashboard${dateQuery}`;

  if (user.defaultRoute && typeof user.defaultRoute === "string") {
    const cleanDefault = user.defaultRoute.trim();
    if (cleanDefault && hasModuleAccess(user, cleanDefault)) {
      if (canonicalizeRoute(cleanDefault) === "/dashboard" && !cleanDefault.includes("?")) {
        return `/dashboard${dateQuery}`;
      }
      return cleanDefault;
    }
  }

  if (hasModuleAccess(user, "/dashboard")) {
    return `/dashboard${dateQuery}`;
  }

  if (hasModuleAccess(user, "/reservas")) {
    return "/reservas";
  }

  const allowed = Array.isArray(user.allowedModules)
    ? user.allowedModules
    : getDefaultModulesForRole(user.role);
  for (const mod of allowed) {
    if (mod && hasModuleAccess(user, mod)) {
      return canonicalizeRoute(mod);
    }
  }

  return "/minha-conta";
}

/**
 * Verifica se a lista de módulos concedidos corresponde exatamente ao padrão do perfil.
 */
export function isDefaultPermissionsForRole(
  role: string | null | undefined,
  allowedModules?: string[] | null
): boolean {
  if (!Array.isArray(allowedModules)) return true;
  const defaults = getDefaultModulesForRole(role);
  const setGiven = new Set(
    allowedModules
      .map(m => typeof m === "string" ? canonicalizeRoute(m.trim()) : "")
      .filter(Boolean)
  );
  if (defaults.length !== setGiven.size) return false;

  return defaults.every(m => setGiven.has(m));
}
