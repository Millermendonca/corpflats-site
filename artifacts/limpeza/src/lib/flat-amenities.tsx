import React from "react";
import {
  Bed, BedDouble, Sofa, Crown, Layers, Baby, PlusCircle, DoorClosed, Bath, LayoutGrid, User, Users,
  Wind, AirVent, Fan, Flame, Sun, Sunset, Building, Home, VolumeX, Eye, Mountain, Trees, Moon,
  Microwave, Box, Refrigerator, CookingPot, Coffee, Utensils, Zap, Droplet, UtensilsCrossed, WashingMachine, Shirt,
  Wifi, Briefcase, Armchair, Tv, Cast, KeyRound, Key, ShieldCheck,
  Car, ParkingCircle, Slash, Accessibility, ArrowUpDown, Footprints, Shield, Lock, Waves, Dumbbell, Laptop,
  PawPrint, Ban, CigaretteOff, Cigarette, Smile, Building2, Compass, CalendarCheck,
  Sparkles, Gem, Tag, Wrench, Plug2, PaintRoller, BedSingle, ClipboardCheck, SprayCan, CheckCircle2, Hammer, UserCheck, PowerOff
} from "lucide-react";

export type AmenityCategoryId =
  | "camas"
  | "climatizacao"
  | "cozinha"
  | "tecnologia"
  | "predio"
  | "regras"
  | "status";

export interface FlatAmenityDefinition {
  id: string;
  label: string;
  iconName: string;
  category: AmenityCategoryId;
  categoryLabel: string;
  colorClass?: string;
  isStandardDefault?: boolean;
}

export const AMENITY_CATEGORIES = [
  { id: "all", label: "Todas as Tags" },
  { id: "camas", label: "1. Camas & Espaço" },
  { id: "climatizacao", label: "2. Climatização & Ambiente" },
  { id: "cozinha", label: "3. Cozinha & Eletros" },
  { id: "tecnologia", label: "4. TV, Wi-Fi & Trabalho" },
  { id: "predio", label: "5. Garagem & Prédio" },
  { id: "regras", label: "6. Políticas & Regras" },
  { id: "status", label: "7. Status & Detalhes" },
] as const;

export const FLAT_AMENITIES_CATALOG: FlatAmenityDefinition[] = [
  // ── 1. Configuração de Camas, Espaço & Capacidade ───────────────────────────
  { id: "cama_casal", label: "Cama de Casal", iconName: "Bed", category: "camas", categoryLabel: "Camas & Espaço", colorClass: "text-indigo-500", isStandardDefault: true },
  { id: "2_camas_solteiro", label: "2 Camas de Solteiro", iconName: "BedDouble", category: "camas", categoryLabel: "Camas & Espaço", colorClass: "text-sky-600", isStandardDefault: true },
  { id: "sofa_cama", label: "Sofá-Cama", iconName: "Sofa", category: "camas", categoryLabel: "Camas & Espaço" },
  { id: "cama_king", label: "Cama King / Queen", iconName: "Crown", category: "camas", categoryLabel: "Camas & Espaço" },
  { id: "beliche", label: "Beliche", iconName: "Layers", category: "camas", categoryLabel: "Camas & Espaço" },
  { id: "berco_infantil", label: "Berço / Infantil", iconName: "Baby", category: "camas", categoryLabel: "Camas & Espaço" },
  { id: "cama_auxiliar", label: "Cama Auxiliar / Extra", iconName: "PlusCircle", category: "camas", categoryLabel: "Camas & Espaço" },
  { id: "quarto_separado", label: "Quarto Separado", iconName: "DoorClosed", category: "camas", categoryLabel: "Camas & Espaço" },
  { id: "suite", label: "Suíte", iconName: "Bath", category: "camas", categoryLabel: "Camas & Espaço" },
  { id: "estudio_loft", label: "Estúdio / Loft Aberto", iconName: "LayoutGrid", category: "camas", categoryLabel: "Camas & Espaço" },
  { id: "cap_1", label: "Capacidade 1 Pessoa", iconName: "User", category: "camas", categoryLabel: "Camas & Espaço" },
  { id: "cap_2", label: "Capacidade 2 Pessoas", iconName: "Users", category: "camas", categoryLabel: "Camas & Espaço" },
  { id: "cap_3", label: "Capacidade 3 Pessoas", iconName: "Users", category: "camas", categoryLabel: "Camas & Espaço" },
  { id: "cap_4_plus", label: "Capacidade 4+ Pessoas", iconName: "Users", category: "camas", categoryLabel: "Camas & Espaço" },

  // ── 2. Climatização, Posição & Ambiente ──────────────────────────────────────
  { id: "ar_split", label: "Ar Split", iconName: "Wind", category: "climatizacao", categoryLabel: "Climatização & Ambiente", colorClass: "text-sky-500", isStandardDefault: true },
  { id: "ar_janela", label: "Ar Janela", iconName: "AirVent", category: "climatizacao", categoryLabel: "Climatização & Ambiente", colorClass: "text-teal-500", isStandardDefault: true },
  { id: "ventilador_teto", label: "Ventilador de Teto", iconName: "Fan", category: "climatizacao", categoryLabel: "Climatização & Ambiente" },
  { id: "aquecedor", label: "Aquecedor", iconName: "Flame", category: "climatizacao", categoryLabel: "Climatização & Ambiente", colorClass: "text-amber-500" },
  { id: "cortina_blackout", label: "Cortina Blackout", iconName: "Moon", category: "climatizacao", categoryLabel: "Climatização & Ambiente", colorClass: "text-indigo-400", isStandardDefault: true },
  { id: "chuveiro_eletrico", label: "Chuveiro Aquecido", iconName: "Bath", category: "climatizacao", categoryLabel: "Climatização & Ambiente", colorClass: "text-sky-500" },
  { id: "sol_manha", label: "Sol da Manhã", iconName: "Sun", category: "climatizacao", categoryLabel: "Climatização & Ambiente", colorClass: "text-amber-400" },
  { id: "sol_tarde", label: "Sol da Tarde", iconName: "Sunset", category: "climatizacao", categoryLabel: "Climatização & Ambiente", colorClass: "text-orange-500" },
  { id: "andar_alto", label: "Andar Alto", iconName: "Building", category: "climatizacao", categoryLabel: "Climatização & Ambiente", isStandardDefault: true },
  { id: "andar_baixo", label: "Andar Baixo / Térreo", iconName: "Home", category: "climatizacao", categoryLabel: "Climatização & Ambiente", isStandardDefault: true },
  { id: "silencioso_fundos", label: "Silencioso / Fundos", iconName: "VolumeX", category: "climatizacao", categoryLabel: "Climatização & Ambiente" },
  { id: "frente_rua", label: "Frente / Vista Rua", iconName: "Eye", category: "climatizacao", categoryLabel: "Climatização & Ambiente" },
  { id: "vista_livre", label: "Vista Livre / Panorâmica", iconName: "Mountain", category: "climatizacao", categoryLabel: "Climatização & Ambiente", colorClass: "text-emerald-500", isStandardDefault: true },
  { id: "varanda_sacada", label: "Varanda / Sacada", iconName: "Trees", category: "climatizacao", categoryLabel: "Climatização & Ambiente", colorClass: "text-emerald-600", isStandardDefault: true },

  // ── 3. Cozinha, Eletrodomésticos & Utensílios ───────────────────────────────
  { id: "microondas", label: "Micro-ondas", iconName: "Microwave", category: "cozinha", categoryLabel: "Cozinha & Eletros", colorClass: "text-amber-500", isStandardDefault: true },
  { id: "frigobar", label: "Frigobar", iconName: "Box", category: "cozinha", categoryLabel: "Cozinha & Eletros", colorClass: "text-blue-400", isStandardDefault: true },
  { id: "geladeira_duplex", label: "Geladeira Duplex / Frost Free", iconName: "Refrigerator", category: "cozinha", categoryLabel: "Cozinha & Eletros", colorClass: "text-blue-500" },
  { id: "fogao_cooktop", label: "Fogão / Cooktop", iconName: "CookingPot", category: "cozinha", categoryLabel: "Cozinha & Eletros", colorClass: "text-orange-500", isStandardDefault: true },
  { id: "forno", label: "Forno Elétrico / a Gás", iconName: "Flame", category: "cozinha", categoryLabel: "Cozinha & Eletros" },
  { id: "cafeteira", label: "Cafeteira", iconName: "Coffee", category: "cozinha", categoryLabel: "Cozinha & Eletros", colorClass: "text-amber-700", isStandardDefault: true },
  { id: "sanduicheira", label: "Sanduicheira / Grill", iconName: "Utensils", category: "cozinha", categoryLabel: "Cozinha & Eletros", isStandardDefault: true },
  { id: "air_fryer", label: "Air Fryer", iconName: "Zap", category: "cozinha", categoryLabel: "Cozinha & Eletros" },
  { id: "liquidificador", label: "Liquidificador", iconName: "UtensilsCrossed", category: "cozinha", categoryLabel: "Cozinha & Eletros" },
  { id: "purificador_agua", label: "Purificador / Filtro de Água", iconName: "Droplet", category: "cozinha", categoryLabel: "Cozinha & Eletros", colorClass: "text-sky-400" },
  { id: "cozinha_completa", label: "Cozinha Completa (Panelas e Louças)", iconName: "UtensilsCrossed", category: "cozinha", categoryLabel: "Cozinha & Eletros", colorClass: "text-emerald-600", isStandardDefault: true },
  { id: "mesa_refeicoes", label: "Mesa para Refeições", iconName: "Utensils", category: "cozinha", categoryLabel: "Cozinha & Eletros" },
  { id: "maquina_lavar", label: "Máquina de Lavar Roupa", iconName: "WashingMachine", category: "cozinha", categoryLabel: "Cozinha & Eletros" },
  { id: "secadora", label: "Secadora de Roupa", iconName: "Wind", category: "cozinha", categoryLabel: "Cozinha & Eletros" },
  { id: "ferro_passar", label: "Ferro de Passar", iconName: "Shirt", category: "cozinha", categoryLabel: "Cozinha & Eletros", isStandardDefault: true },
  { id: "secador_cabelo", label: "Secador de Cabelo", iconName: "Wind", category: "cozinha", categoryLabel: "Cozinha & Eletros", isStandardDefault: true },

  // ── 4. Conectividade, TV, Trabalho & Tecnologia ─────────────────────────────
  { id: "smart_tv", label: "Smart TV", iconName: "Tv", category: "tecnologia", categoryLabel: "TV, Wi-Fi & Trabalho", colorClass: "text-indigo-500", isStandardDefault: true },
  { id: "tv_a_cabo", label: "TV a Cabo", iconName: "Cast", category: "tecnologia", categoryLabel: "TV, Wi-Fi & Trabalho", colorClass: "text-sky-500", isStandardDefault: true },
  { id: "canais_streaming", label: "Canais a Cabo / Streaming", iconName: "Cast", category: "tecnologia", categoryLabel: "TV, Wi-Fi & Trabalho", colorClass: "text-violet-500", isStandardDefault: true },
  { id: "wifi_alta_velocidade", label: "Wi-Fi Alta Velocidade", iconName: "Wifi", category: "tecnologia", categoryLabel: "TV, Wi-Fi & Trabalho", colorClass: "text-emerald-500", isStandardDefault: true },
  { id: "home_office", label: "Home Office / Bancada de Trabalho", iconName: "Briefcase", category: "tecnologia", categoryLabel: "TV, Wi-Fi & Trabalho", isStandardDefault: true },
  { id: "cadeira_ergonomica", label: "Cadeira Ergonômica", iconName: "Armchair", category: "tecnologia", categoryLabel: "TV, Wi-Fi & Trabalho" },
  { id: "fechadura_digital", label: "Fechadura Digital / NFC", iconName: "KeyRound", category: "tecnologia", categoryLabel: "TV, Wi-Fi & Trabalho", colorClass: "text-amber-500", isStandardDefault: true },
  { id: "cofre", label: "Cofre", iconName: "ShieldCheck", category: "tecnologia", categoryLabel: "TV, Wi-Fi & Trabalho" },
  { id: "voltagem_110v", label: "Tomadas 110V / 127V", iconName: "Zap", category: "tecnologia", categoryLabel: "TV, Wi-Fi & Trabalho" },
  { id: "voltagem_220v", label: "Voltagem 220V", iconName: "Zap", category: "tecnologia", categoryLabel: "TV, Wi-Fi & Trabalho" },
  { id: "chave_tradicional", label: "Chave Tradicional", iconName: "Key", category: "tecnologia", categoryLabel: "TV, Wi-Fi & Trabalho" },

  // ── 5. Garagem, Acesso & Infraestrutura do Prédio ───────────────────────────
  { id: "garagem_coberta", label: "Vaga de Garagem Coberta", iconName: "Car", category: "predio", categoryLabel: "Garagem & Prédio", colorClass: "text-blue-500", isStandardDefault: true },
  { id: "garagem_descoberta", label: "Vaga de Garagem Descoberta", iconName: "ParkingCircle", category: "predio", categoryLabel: "Garagem & Prédio" },
  { id: "sem_garagem", label: "Sem Garagem", iconName: "Slash", category: "predio", categoryLabel: "Garagem & Prédio" },
  { id: "acessibilidade_pne", label: "Acessibilidade / PNE", iconName: "Accessibility", category: "predio", categoryLabel: "Garagem & Prédio", colorClass: "text-sky-600" },
  { id: "elevador", label: "Elevador", iconName: "ArrowUpDown", category: "predio", categoryLabel: "Garagem & Prédio", isStandardDefault: true },
  { id: "acesso_escada", label: "Acesso por Escada", iconName: "Footprints", category: "predio", categoryLabel: "Garagem & Prédio" },
  { id: "portaria_24h", label: "Portaria 24h", iconName: "Shield", category: "predio", categoryLabel: "Garagem & Prédio", colorClass: "text-emerald-500", isStandardDefault: true },
  { id: "self_checkin", label: "Self Check-in / Cofre de Chaves", iconName: "Lock", category: "predio", categoryLabel: "Garagem & Prédio" },
  { id: "piscina", label: "Piscina / Jacuzzi", iconName: "Waves", category: "predio", categoryLabel: "Garagem & Prédio", colorClass: "text-cyan-500", isStandardDefault: true },
  { id: "academia", label: "Academia", iconName: "Dumbbell", category: "predio", categoryLabel: "Garagem & Prédio", colorClass: "text-rose-500", isStandardDefault: true },
  { id: "coworking", label: "Coworking", iconName: "Laptop", category: "predio", categoryLabel: "Garagem & Prédio" },
  { id: "lavanderia_coletiva", label: "Lavanderia Coletiva", iconName: "WashingMachine", category: "predio", categoryLabel: "Garagem & Prédio" },

  // ── 6. Políticas, Regras & Perfil de Hospedagem ─────────────────────────────
  { id: "aceita_pet", label: "Aceita Pet", iconName: "PawPrint", category: "regras", categoryLabel: "Políticas & Regras", colorClass: "text-amber-600", isStandardDefault: true },
  { id: "nao_aceita_pet", label: "Não Aceita Pet", iconName: "Ban", category: "regras", categoryLabel: "Políticas & Regras" },
  { id: "proibido_fumar", label: "Proibido Fumar", iconName: "CigaretteOff", category: "regras", categoryLabel: "Políticas & Regras", colorClass: "text-rose-500", isStandardDefault: true },
  { id: "permite_fumar_varanda", label: "Permite Fumar na Varanda", iconName: "Cigarette", category: "regras", categoryLabel: "Políticas & Regras" },
  { id: "adequado_criancas", label: "Adequado para Crianças", iconName: "Smile", category: "regras", categoryLabel: "Políticas & Regras", colorClass: "text-emerald-500" },
  { id: "foco_corporativo", label: "Foco Corporativo / Trabalho", iconName: "Building2", category: "regras", categoryLabel: "Políticas & Regras", colorClass: "text-indigo-500", isStandardDefault: true },
  { id: "foco_lazer", label: "Foco Lazer / Férias", iconName: "Compass", category: "regras", categoryLabel: "Políticas & Regras", colorClass: "text-sky-500" },
  { id: "longa_estadia", label: "Estadia Longa Permitida", iconName: "CalendarCheck", category: "regras", categoryLabel: "Políticas & Regras", colorClass: "text-purple-500", isStandardDefault: true },

  // ── 7. Status Operacional, Manutenção & Governança ──────────────────────────
  { id: "reformado", label: "Reformado / Modernizado", iconName: "Sparkles", category: "status", categoryLabel: "Status & Detalhes", colorClass: "text-amber-500", isStandardDefault: true },
  { id: "padrao_luxo", label: "Padrão Luxo / Premium", iconName: "Gem", category: "status", categoryLabel: "Status & Detalhes", colorClass: "text-purple-500" },
  { id: "padrao_basico", label: "Padrão Básico / Econômico", iconName: "Tag", category: "status", categoryLabel: "Status & Detalhes" },
  { id: "manutencao_pendente", label: "Manutenção Pendente", iconName: "Wrench", category: "status", categoryLabel: "Status & Detalhes", colorClass: "text-rose-500" },
  { id: "reparo_eletrico", label: "Reparo Elétrico Necessário", iconName: "Plug2", category: "status", categoryLabel: "Status & Detalhes", colorClass: "text-amber-600" },
  { id: "reparo_hidraulico", label: "Reparo Hidráulico Necessário", iconName: "Wrench", category: "status", categoryLabel: "Status & Detalhes", colorClass: "text-blue-500" },
  { id: "pintura_pendente", label: "Pintura Pendente", iconName: "PaintRoller", category: "status", categoryLabel: "Status & Detalhes", colorClass: "text-orange-500" },
  { id: "troca_enxoval", label: "Troca de Enxoval Pendente", iconName: "BedSingle", category: "status", categoryLabel: "Status & Detalhes" },
  { id: "vistoria_pendente", label: "Vistoria Pendente", iconName: "ClipboardCheck", category: "status", categoryLabel: "Status & Detalhes" },
  { id: "limpeza_pendente", label: "Limpeza Pendente", iconName: "SprayCan", category: "status", categoryLabel: "Status & Detalhes", colorClass: "text-amber-500" },
  { id: "limpeza_concluida", label: "Limpeza Concluída", iconName: "CheckCircle2", category: "status", categoryLabel: "Status & Detalhes", colorClass: "text-emerald-500" },
  { id: "bloqueado_reforma", label: "Bloqueado para Reforma", iconName: "Hammer", category: "status", categoryLabel: "Status & Detalhes", colorClass: "text-rose-600" },
  { id: "uso_proprietario", label: "Uso do Proprietário", iconName: "UserCheck", category: "status", categoryLabel: "Status & Detalhes", colorClass: "text-slate-700" },
  { id: "inativo_desativado", label: "Inativo / Desativado", iconName: "PowerOff", category: "status", categoryLabel: "Status & Detalhes", colorClass: "text-slate-400" },
];

export const LUCIDE_ICON_MAP: Record<string, React.ComponentType<{ className?: string }>> = {
  Bed, BedDouble, Sofa, Crown, Layers, Baby, PlusCircle, DoorClosed, Bath, LayoutGrid, User, Users,
  Wind, AirVent, Fan, Flame, Sun, Sunset, Building, Home, VolumeX, Eye, Mountain, Trees, Moon,
  Microwave, Box, Refrigerator, CookingPot, Coffee, Utensils, Zap, Droplet, UtensilsCrossed, WashingMachine, Shirt,
  Wifi, Briefcase, Armchair, Tv, Cast, KeyRound, Key, ShieldCheck,
  Car, ParkingCircle, Slash, Accessibility, ArrowUpDown, Footprints, Shield, Lock, Waves, Dumbbell, Laptop,
  PawPrint, Ban, CigaretteOff, Cigarette, Smile, Building2, Compass, CalendarCheck,
  Sparkles, Gem, Tag, Wrench, Plug2, PaintRoller, BedSingle, ClipboardCheck, SprayCan, CheckCircle2, Hammer, UserCheck, PowerOff
};

export function renderAmenityIcon(iconName: string, className: string = "w-3.5 h-3.5") {
  const IconComponent = LUCIDE_ICON_MAP[iconName] || Tag;
  return <IconComponent className={className} />;
}

function normalizeTagText(raw: string): string {
  return String(raw || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[\p{Extended_Pictographic}\p{Emoji_Presentation}\uFE0E\uFE0F\u200D✓✔✕✖•·]/gu, " ")
    .replace(/[–—]/g, "-")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

export function matchesAmenitySearch(item: FlatAmenityDefinition, rawQuery: string): boolean {
  const q = normalizeTagText(rawQuery).replace(/[-_/]/g, "");
  if (!q) return true;
  const labelNorm = normalizeTagText(item.label).replace(/[-_/]/g, "");
  const idNorm = normalizeTagText(item.id).replace(/[-_/]/g, "");
  const catNorm = normalizeTagText(item.categoryLabel).replace(/[-_/]/g, "");
  return labelNorm.includes(q) || idNorm.includes(q) || catNorm.includes(q);
}

function findCatalogById(id: string): FlatAmenityDefinition {
  return FLAT_AMENITIES_CATALOG.find((a) => a.id === id)!;
}

export function resolveAmenityTag(tagStr: string): FlatAmenityDefinition | null {
  const trimmed = String(tagStr || "").trim();
  if (!trimmed) return null;
  const clean = normalizeTagText(trimmed);

  // Ignora tags explicitamente negativas de micro-ondas na lista de "o que tem"
  if (/^(sem|nao\s+possui|nao\s+tem)\s+micro/.test(clean)) {
    return null;
  }

  const directMatch = FLAT_AMENITIES_CATALOG.find(
    (a) => normalizeTagText(a.id) === clean || normalizeTagText(a.label) === clean
  );
  if (directMatch) return directMatch;

  // Aliases exatos / curtos salvos pelo modal legado (já sem emojis via normalizeTagText)
  if (
    clean === "split" ||
    clean === "ar split" ||
    clean === "ar-condicionado split" ||
    clean === "ar condicionado split" ||
    clean === "split inverter" ||
    clean === "ar split inverter"
  ) {
    return findCatalogById("ar_split");
  }
  if (
    clean === "janela" ||
    clean === "ar janela" ||
    clean === "ar de janela" ||
    clean === "ar parede" ||
    clean === "ar de parede" ||
    clean === "ar-condicionado janela" ||
    clean === "ar-condicionado de janela" ||
    clean === "ar condicionado janela" ||
    clean === "ar condicionado de janela"
  ) {
    return findCatalogById("ar_janela");
  }
  if (
    clean === "2 solteiro" ||
    clean === "2 camas solteiro" ||
    clean === "solteiro" ||
    clean === "solteiro_duplo" ||
    clean === "2_solteiro" ||
    clean === "twin" ||
    clean === "cama solteiro" ||
    clean === "cama de solteiro" ||
    clean === "camas solteiro" ||
    clean === "camas de solteiro" ||
    clean === "duas camas de solteiro" ||
    clean === "duas camas solteiro"
  ) {
    return findCatalogById("2_camas_solteiro");
  }
  if (
    clean === "casal" ||
    clean === "1 casal" ||
    clean === "cama casal" ||
    clean === "cama de casal" ||
    clean === "cama inteira" ||
    clean === "1 cama de casal" ||
    clean === "1 cama casal"
  ) {
    return findCatalogById("cama_casal");
  }
  if (clean === "micro-ondas" || clean === "microondas" || clean === "micro ondas") return findCatalogById("microondas");
  if (clean === "tv a cabo" || clean === "tv cabo" || clean === "canais a cabo" || clean === "cabo") return findCatalogById("tv_a_cabo");
  if (clean.includes("streaming") || clean.includes("netflix") || clean === "canais a cabo / streaming") return findCatalogById("canais_streaming");
  if (clean === "smart tv" || clean === "tv smart" || clean === "televisao" || clean === "tv") return findCatalogById("smart_tv");
  if (clean === "piscina") return findCatalogById("piscina");
  if (clean === "voltagem 110v" || clean === "110v" || clean === "127v" || clean === "tomadas 127v") return findCatalogById("voltagem_110v");
  if (clean === "voltagem 220v" || clean === "220v") return findCatalogById("voltagem_220v");
  if (clean === "fechadura digital") return findCatalogById("fechadura_digital");

  // Regras com polaridade oposta tratadas antes de match genérico
  if (clean.includes("nao aceita pet") || clean.includes("sem pet") || clean.includes("proibido pet")) return findCatalogById("nao_aceita_pet");
  if (clean.includes("aceita pet") || clean === "pet" || clean === "pet friendly") return findCatalogById("aceita_pet");

  if (clean.includes("sem garagem")) return findCatalogById("sem_garagem");
  if (clean.includes("garagem descoberta") || clean.includes("vaga descoberta")) return findCatalogById("garagem_descoberta");
  if (clean === "garagem" || clean.includes("garagem coberta") || clean.includes("vaga coberta")) return findCatalogById("garagem_coberta");

  if (clean.includes("permite fumar") || clean.includes("fumar na varanda")) return findCatalogById("permite_fumar_varanda");
  if (clean.includes("proibido fumar") || clean.includes("nao fumante")) return findCatalogById("proibido_fumar");

  if (clean.includes("bloqueado") && clean.includes("reforma")) return findCatalogById("bloqueado_reforma");
  if (clean === "reformado" || clean === "modernizado") return findCatalogById("reformado");

  if (clean === "andar alto") return findCatalogById("andar_alto");
  if (clean === "andar baixo" || clean === "terreo") return findCatalogById("andar_baixo");
  if (clean.includes("frente") && clean.includes("rua")) return findCatalogById("frente_rua");
  if (clean.includes("vista livre") || clean.includes("panoramica")) return findCatalogById("vista_livre");
  if (clean === "varanda" || clean === "sacada") return findCatalogById("varanda_sacada");
  if (clean === "blackout" || clean === "blecaute" || clean.includes("cortina blackout")) return findCatalogById("cortina_blackout");
  if (clean === "frigobar") return findCatalogById("frigobar");
  if (clean === "cooktop" || clean === "fogao" || clean.includes("cooktop")) return findCatalogById("fogao_cooktop");
  if (clean === "cafeteira") return findCatalogById("cafeteira");
  if (clean === "sanduicheira" || clean === "grill") return findCatalogById("sanduicheira");
  if (clean === "ferro" || clean === "ferro de passar") return findCatalogById("ferro_passar");
  if (clean.includes("secador")) return findCatalogById("secador_cabelo");
  if (clean === "cozinha" || clean === "cozinha completa") return findCatalogById("cozinha_completa");
  if (clean === "wifi" || clean === "wi-fi") return findCatalogById("wifi_alta_velocidade");

  // Para tags personalizadas (ex: "Smart TV 43 polegadas", "Cafeteira Nespresso", "Chuveiro a Gás"),
  // preserva o texto exato do usuário categorizando de forma inteligente!
  let customCategory: AmenityCategoryId = "status";
  let customCategoryLabel = "Itens Personalizados";
  let customIcon = "Tag";
  let customColor = "text-primary";

  if (clean.includes("cama") || clean.includes("colchao") || clean.includes("sofa") || clean.includes("travesseiro") || clean.includes("quarto")) {
    customCategory = "camas";
    customCategoryLabel = "Camas & Espaço";
    customIcon = "Bed";
  } else if (clean.includes("tv") || clean.includes("cabo") || clean.includes("wifi") || clean.includes("internet") || clean.includes("mesa") && clean.includes("trabalho") || clean.includes("bancada") || clean.includes("tomada")) {
    customCategory = "tecnologia";
    customCategoryLabel = "TV, Wi-Fi & Trabalho";
    customIcon = clean.includes("tv") || clean.includes("cabo") ? "Tv" : "Wifi";
  } else if (
    clean.includes("micro") || clean.includes("frigobar") || clean.includes("geladeira") ||
    clean.includes("cafeteira") || clean.includes("fogao") || clean.includes("panela") ||
    clean.includes("prato") || clean.includes("talher") || clean.includes("copo") ||
    clean.includes("cozinha") || clean.includes("sanduicheira") || clean.includes("ferro")
  ) {
    customCategory = "cozinha";
    customCategoryLabel = "Cozinha & Eletros";
    customIcon = "Utensils";
  } else if (clean.includes("ar ") || clean.includes("split") || clean.includes("ventilador") || clean.includes("cortina") || clean.includes("chuveiro") || clean.includes("sol") || clean.includes("vista") || clean.includes("varanda")) {
    customCategory = "climatizacao";
    customCategoryLabel = "Climatização & Ambiente";
    customIcon = "Wind";
  } else if (clean.includes("garagem") || clean.includes("vaga") || clean.includes("elevador") || clean.includes("portaria")) {
    customCategory = "predio";
    customCategoryLabel = "Garagem & Prédio";
    customIcon = "Car";
  }

  return {
    id: `custom_${clean.replace(/[^a-z0-9]+/g, "_")}`,
    label: trimmed,
    iconName: customIcon,
    category: customCategory,
    categoryLabel: customCategoryLabel,
    colorClass: customColor,
  };
}

export const EXCLUSIVE_AMENITY_GROUPS: readonly (readonly string[])[] = [
  ["cama_casal", "2_camas_solteiro"],
  ["ar_split", "ar_janela"],
  ["andar_alto", "andar_baixo"],
  ["silencioso_fundos", "frente_rua"],
  ["quarto_separado", "estudio_loft"],
  ["voltagem_110v", "voltagem_220v"],
  ["aceita_pet", "nao_aceita_pet"],
  ["proibido_fumar", "permite_fumar_varanda"],
  ["limpeza_pendente", "limpeza_concluida"],
  ["padrao_luxo", "padrao_basico"],
  ["cap_1", "cap_2", "cap_3", "cap_4_plus"],
  ["fechadura_digital", "chave_tradicional"],
];

export function getConflictingAmenityIds(amenityId: string): string[] {
  const conflicts = new Set<string>([amenityId]);
  for (const group of EXCLUSIVE_AMENITY_GROUPS) {
    if (group.includes(amenityId)) {
      for (const member of group) conflicts.add(member);
    }
  }
  if (amenityId === "sem_garagem") {
    conflicts.add("garagem_coberta");
    conflicts.add("garagem_descoberta");
  } else if (amenityId === "garagem_coberta" || amenityId === "garagem_descoberta") {
    conflicts.add("sem_garagem");
  }
  return Array.from(conflicts);
}

export function canonicalizeAmenityTagId(tagStr: string): string | null {
  const resolved = resolveAmenityTag(tagStr);
  if (!resolved || resolved.id.startsWith("custom_")) return null;
  return resolved.id;
}

export function isAmenityTagActive(tags: string[], amenityId: string): boolean {
  if (!Array.isArray(tags) || tags.length === 0) return false;
  return tags.some((t) => canonicalizeAmenityTagId(t) === amenityId);
}

export function deriveStructuredFromTags(tags: string[]): {
  bedType: "casal" | "solteiro_duplo" | "";
  airConditionerType: "split" | "janela" | "";
  hasMicrowave: boolean;
} {
  const bedType = isAmenityTagActive(tags, "2_camas_solteiro")
    ? "solteiro_duplo"
    : isAmenityTagActive(tags, "cama_casal")
      ? "casal"
      : "";
  const airConditionerType = isAmenityTagActive(tags, "ar_janela")
    ? "janela"
    : isAmenityTagActive(tags, "ar_split")
      ? "split"
      : "";
  const hasMicrowave = isAmenityTagActive(tags, "microondas");
  return { bedType, airConditionerType, hasMicrowave };
}

export function toggleAmenityTagList(tags: string[], amenityId: string): string[] {
  const catalogItem = FLAT_AMENITIES_CATALOG.find((a) => a.id === amenityId);
  if (!catalogItem) return tags;

  if (isAmenityTagActive(tags, amenityId)) {
    return tags.filter((t) => canonicalizeAmenityTagId(t) !== amenityId);
  }

  const blockedIds = new Set(getConflictingAmenityIds(amenityId));
  const filtered = tags.filter((t) => {
    const cid = canonicalizeAmenityTagId(t);
    return !cid || !blockedIds.has(cid);
  });

  return [...filtered, catalogItem.label];
}

export function removeTagFromList(tags: string[], tagToRemove: string): string[] {
  const targetCanonId = canonicalizeAmenityTagId(tagToRemove);
  const targetNorm = normalizeTagText(tagToRemove);
  return tags.filter((t) => {
    if (targetCanonId) {
      return canonicalizeAmenityTagId(t) !== targetCanonId;
    }
    return normalizeTagText(t) !== targetNorm;
  });
}

export function setStructuredFieldInTagList(
  tags: string[],
  field: "bedType" | "airConditionerType" | "hasMicrowave",
  value: string | boolean
): string[] {
  if (field === "bedType") {
    const withoutBeds = tags.filter((t) => {
      const cid = canonicalizeAmenityTagId(t);
      return cid !== "cama_casal" && cid !== "2_camas_solteiro";
    });
    if (value === "casal") return [...withoutBeds, "Cama de Casal"];
    if (value === "solteiro_duplo") return [...withoutBeds, "2 Camas de Solteiro"];
    return withoutBeds;
  }

  if (field === "airConditionerType") {
    const withoutAc = tags.filter((t) => {
      const cid = canonicalizeAmenityTagId(t);
      return cid !== "ar_split" && cid !== "ar_janela";
    });
    if (value === "split") return [...withoutAc, "Ar Split"];
    if (value === "janela") return [...withoutAc, "Ar Janela"];
    return withoutAc;
  }

  const withoutMicro = tags.filter((t) => canonicalizeAmenityTagId(t) !== "microondas");
  if (Boolean(value)) return [...withoutMicro, "Micro-ondas"];
  return withoutMicro;
}

export function inferFlatResolvedCoreSpecs(flat: any): {
  airType: "split" | "janela" | "";
  bedType: "casal" | "solteiro_duplo" | "";
  bedExtraNote: string | null;
  hasMicrowave: boolean;
  floorNumber: number | null;
} {
  const hasExplicitTagsArray = Array.isArray(flat?.tags);
  const tags: string[] = [
    ...(Array.isArray(flat?.tags) ? flat.tags : []),
    ...(Array.isArray(flat?.features) ? flat.features : []),
    ...(Array.isArray(flat?.amenities) ? flat.amenities : []),
  ].map((t) => String(t || "").trim()).filter(Boolean);
  const tagsNorm = tags.map(normalizeTagText);
  const colNorm = normalizeTagText(flat?.colName || flat?.name || "");

  // 1. Ar-condicionado (reconcilia conflitos legados onde tags tem apenas uma opção e airConditionerType ficou defasado)
  const hasJanelaInTags = tags.some((t) => canonicalizeAmenityTagId(t) === "ar_janela");
  const hasSplitInTags = tags.some((t) => canonicalizeAmenityTagId(t) === "ar_split");

  let airType: "split" | "janela" | "" = "";
  const rawAir = normalizeTagText(flat?.airConditionerType ?? "");
  if (flat?.airConditionerType === "" || rawAir === "none") {
    airType = "";
  } else if (hasJanelaInTags && !hasSplitInTags) {
    airType = "janela";
  } else if (hasSplitInTags && !hasJanelaInTags) {
    airType = "split";
  } else if (rawAir === "janela") {
    airType = "janela";
  } else if (rawAir === "split") {
    airType = "split";
  } else if (!hasExplicitTagsArray) {
    airType = colNorm.includes("janela") || colNorm.includes("parede") ? "janela" : "split";
  }

  // 2. Cama principal (Casal vs 2 Solteiro; reconcilia conflitos legados entre tags e bedType)
  const hasSolteiroInTags = tags.some((t) => canonicalizeAmenityTagId(t) === "2_camas_solteiro");
  const hasCasalInTags = tags.some((t) => canonicalizeAmenityTagId(t) === "cama_casal");

  let bedType: "casal" | "solteiro_duplo" | "" = "";
  const rawBed = normalizeTagText(flat?.bedType ?? "");
  if (flat?.bedType === "" || rawBed === "none") {
    bedType = "";
  } else if (hasSolteiroInTags && !hasCasalInTags) {
    bedType = "solteiro_duplo";
  } else if (hasCasalInTags && !hasSolteiroInTags) {
    bedType = "casal";
  } else if (rawBed === "solteiro_duplo" || rawBed === "2_solteiro" || rawBed === "solteiro" || rawBed === "twin") {
    bedType = "solteiro_duplo";
  } else if (rawBed === "casal" || rawBed === "queen" || rawBed === "king") {
    bedType = "casal";
  } else if (!hasExplicitTagsArray) {
    bedType = colNorm.includes("solteiro") || colNorm.includes("twin") ? "solteiro_duplo" : "casal";
  }

  let bedExtraNote: string | null = null;
  if (flat?.technicalSheet?.bedDetails && String(flat.technicalSheet.bedDetails).trim()) {
    bedExtraNote = String(flat.technicalSheet.bedDetails).trim();
  } else if (colNorm.includes("ferro unindo")) {
    bedExtraNote = "Com suporte unindo";
  }

  // 3. Micro-ondas (SEMPRE false por padrão quando não configurado explicitamente)
  const hasExplicitNegativeMicro = tagsNorm.some((t) => /^(sem|nao\s+possui|nao\s+tem)\s+micro/.test(t));
  const hasPositiveMicroTag = tags.some((t) => canonicalizeAmenityTagId(t) === "microondas");
  const hasMicrowave = hasExplicitNegativeMicro
    ? false
    : flat?.hasMicrowave !== undefined
      ? Boolean(flat.hasMicrowave)
      : hasPositiveMicroTag;

  // 4. Andar inferido (ex: 113 -> 1º, 905 -> 9º, 1004 -> 10º, 1304 -> 13º)
  let floorNumber: number | null = typeof flat?.floor === "number" && flat.floor > 0 ? flat.floor : null;
  if (!floorNumber && flat?.number) {
    const digits = String(flat.number).replace(/\D/g, "");
    if (digits.length === 3) floorNumber = Number(digits.slice(0, 1)) || null;
    else if (digits.length === 4) floorNumber = Number(digits.slice(0, 2)) || null;
  }

  return { airType, bedType, bedExtraNote, hasMicrowave, floorNumber };
}

export function normalizeFlatDraftState(flat: any): {
  tags: string[];
  bedType: "casal" | "solteiro_duplo" | "";
  airConditionerType: "split" | "janela" | "";
  hasMicrowave: boolean;
} {
  const core = inferFlatResolvedCoreSpecs(flat);
  // Inclui tags, features e amenities para que nenhum item legado fique oculto fora do modal
  const rawTags: string[] = [
    ...(Array.isArray(flat?.tags) ? flat.tags : []),
    ...(Array.isArray(flat?.features) ? flat.features : []),
    ...(Array.isArray(flat?.amenities) ? flat.amenities : []),
  ]
    .map((t: any) => String(t || "").trim())
    .filter(Boolean);

  const otherTags: string[] = [];
  for (const raw of rawTags) {
    const canonId = canonicalizeAmenityTagId(raw);
    if (
      canonId === "cama_casal" ||
      canonId === "2_camas_solteiro" ||
      canonId === "ar_split" ||
      canonId === "ar_janela" ||
      canonId === "microondas"
    ) {
      continue;
    }

    if (canonId) {
      const catDef = FLAT_AMENITIES_CATALOG.find((a) => a.id === canonId);
      if (!catDef) continue;
      const blocked = new Set(getConflictingAmenityIds(canonId));
      for (let i = otherTags.length - 1; i >= 0; i--) {
        const existingId = canonicalizeAmenityTagId(otherTags[i]);
        if (existingId && blocked.has(existingId)) {
          otherTags.splice(i, 1);
        }
      }
      otherTags.push(catDef.label);
    } else {
      const normCustom = normalizeTagText(raw);
      if (!/^(sem|nao\s+possui|nao\s+tem)\s+micro/.test(normCustom) && !otherTags.some((t) => normalizeTagText(t) === normCustom)) {
        otherTags.push(raw);
      }
    }
  }

  const finalTags: string[] = [];
  if (core.bedType === "casal") finalTags.push("Cama de Casal");
  else if (core.bedType === "solteiro_duplo") finalTags.push("2 Camas de Solteiro");

  if (core.airType === "split") finalTags.push("Ar Split");
  else if (core.airType === "janela") finalTags.push("Ar Janela");

  if (core.hasMicrowave) finalTags.push("Micro-ondas");

  finalTags.push(...otherTags);

  return {
    tags: finalTags,
    bedType: core.bedType,
    airConditionerType: core.airType,
    hasMicrowave: core.hasMicrowave,
  };
}

export function getFlatActiveAmenities(flat: any): FlatAmenityDefinition[] {
  if (!flat) return [];
  const result: FlatAmenityDefinition[] = [];
  const rawTags: string[] = [
    ...(Array.isArray(flat.tags) ? flat.tags : []),
    ...(Array.isArray(flat.features) ? flat.features : []),
    ...(Array.isArray(flat.amenities) ? flat.amenities : []),
  ];

  const core = inferFlatResolvedCoreSpecs(flat);

  // Cama primeiro, depois Ar, depois Micro-ondas (se ativos) para destaque nos ícones compactos
  if (core.bedType === "solteiro_duplo") {
    result.push(findCatalogById("2_camas_solteiro"));
  } else if (core.bedType === "casal") {
    result.push(findCatalogById("cama_casal"));
  }

  if (core.airType === "janela") {
    result.push(findCatalogById("ar_janela"));
  } else if (core.airType === "split") {
    result.push(findCatalogById("ar_split"));
  }

  if (core.hasMicrowave) {
    const micro = findCatalogById("microondas");
    if (micro && !result.some((r) => r.id === micro.id)) {
      result.push(micro);
    }
  }

  for (const t of rawTags) {
    const resolved = resolveAmenityTag(t);
    if (!resolved) continue;
    // Impede qualquer conflito ou ressurreição de tags desmarcadas
    if (resolved.id === "cama_casal" || resolved.id === "2_camas_solteiro") continue;
    if (resolved.id === "ar_split" || resolved.id === "ar_janela") continue;
    if (resolved.id === "microondas") continue;

    // Respeita grupos mutuamente exclusivos na visualização
    const conflicts = getConflictingAmenityIds(resolved.id);
    if (result.some((r) => conflicts.includes(r.id))) continue;

    if (
      !result.some(
        (r) => r.id === resolved.id || normalizeTagText(r.label) === normalizeTagText(resolved.label)
      )
    ) {
      result.push(resolved);
    }
  }

  return result.filter(Boolean);
}

export interface OrganizedFlatCategoryGroup {
  categoryId: AmenityCategoryId;
  title: string;
  iconName: string;
  items: FlatAmenityDefinition[];
}

export interface FlatTechnicalDetailItem {
  key: string;
  label: string;
  value: string;
  iconName: string;
}

export interface OrganizedFlatInventory {
  floorNumber: number | null;
  totalItemsCount: number;
  highlights: {
    bedLabel: string;
    bedSubLabel: string | null;
    isTwin: boolean;
    hasBed: boolean;
    airLabel: string;
    airSubLabel: string | null;
    isSplit: boolean;
    isWindowAc: boolean;
    hasAir: boolean;
    hasMicrowave: boolean;
    microwaveLabel: string;
    tvLabel: string;
    tvSubLabel: string | null;
    hasTvInfo: boolean;
  };
  groups: OrganizedFlatCategoryGroup[];
  technicalDetails: FlatTechnicalDetailItem[];
  notes: string;
}

const DISPLAY_CATEGORY_ORDER: Array<{
  id: AmenityCategoryId;
  title: string;
  iconName: string;
}> = [
  { id: "camas", title: "Camas & Espaço", iconName: "BedDouble" },
  { id: "cozinha", title: "Cozinha & Eletrodomésticos", iconName: "CookingPot" },
  { id: "tecnologia", title: "TV, Wi-Fi & Trabalho", iconName: "Tv" },
  { id: "climatizacao", title: "Climatização & Ambiente", iconName: "Wind" },
  { id: "predio", title: "Garagem & Estrutura", iconName: "Car" },
  { id: "regras", title: "Regras & Perfil", iconName: "PawPrint" },
  { id: "status", title: "Outros Detalhes", iconName: "Sparkles" },
];

export function getFlatOrganizedInventory(flat: any): OrganizedFlatInventory {
  const core = inferFlatResolvedCoreSpecs(flat);
  const activeAmenities = getFlatActiveAmenities(flat);
  const tech = flat?.technicalSheet && typeof flat.technicalSheet === "object" ? flat.technicalSheet : {};

  // Se a ficha técnica tiver modelo de TV e nenhuma tag de TV foi marcada ainda, reflete na seção de Tecnologia
  const enrichedAmenities = [...activeAmenities];
  const tvTechModel = String(tech.tvModel || "").trim();
  if (tvTechModel && !enrichedAmenities.some((a) => a.id === "smart_tv" || a.id === "tv_a_cabo" || a.id === "canais_streaming")) {
    enrichedAmenities.push({
      id: "tech_tv_model",
      label: tvTechModel,
      iconName: "Tv",
      category: "tecnologia",
      categoryLabel: "TV, Wi-Fi & Trabalho",
      colorClass: "text-indigo-500",
    });
  }
  const voltageTech = String(tech.voltage || "").trim();
  if (voltageTech && !enrichedAmenities.some((a) => a.id === "voltagem_110v" || a.id === "voltagem_220v")) {
    enrichedAmenities.push({
      id: "tech_voltage",
      label: `Tomadas ${voltageTech}`,
      iconName: "Zap",
      category: "tecnologia",
      categoryLabel: "TV, Wi-Fi & Trabalho",
      colorClass: "text-amber-500",
    });
  }

  // Destaques rápidos de TV / Canais
  const hasSmartTv = enrichedAmenities.some((a) => a.id === "smart_tv");
  const hasCable = enrichedAmenities.some((a) => a.id === "tv_a_cabo");
  const hasStreaming = enrichedAmenities.some((a) => a.id === "canais_streaming");
  const customTvItem = enrichedAmenities.find(
    (a) => a.category === "tecnologia" && !["smart_tv", "tv_a_cabo", "canais_streaming"].includes(a.id) && normalizeTagText(a.label).includes("tv")
  );

  let tvLabel = "Não informado";
  let hasTvInfo = false;
  if (hasSmartTv && (hasCable || hasStreaming)) {
    tvLabel = hasCable ? "Smart TV + TV a Cabo" : "Smart TV + Canais/Stream";
    hasTvInfo = true;
  } else if (hasCable && hasStreaming) {
    tvLabel = "TV a Cabo + Streaming";
    hasTvInfo = true;
  } else if (hasCable) {
    tvLabel = "TV a Cabo";
    hasTvInfo = true;
  } else if (hasStreaming) {
    tvLabel = "Canais a Cabo / Streaming";
    hasTvInfo = true;
  } else if (hasSmartTv) {
    tvLabel = "Smart TV";
    hasTvInfo = true;
  } else if (tvTechModel) {
    tvLabel = tvTechModel;
    hasTvInfo = true;
  } else if (customTvItem) {
    tvLabel = customTvItem.label;
    hasTvInfo = true;
  }

  const groups: OrganizedFlatCategoryGroup[] = DISPLAY_CATEGORY_ORDER.map((cat) => ({
    categoryId: cat.id,
    title: cat.title,
    iconName: cat.iconName,
    items: enrichedAmenities.filter((a) => a.category === cat.id),
  })).filter((g) => g.items.length > 0);

  const technicalDetails: FlatTechnicalDetailItem[] = [];
  if (tech.acModel && String(tech.acModel).trim()) {
    technicalDetails.push({ key: "acModel", label: "Ar-Condicionado", value: String(tech.acModel).trim(), iconName: "Wind" });
  }
  if (tech.bedDetails && String(tech.bedDetails).trim()) {
    technicalDetails.push({ key: "bedDetails", label: "Colchão / Cama", value: String(tech.bedDetails).trim(), iconName: "Bed" });
  }
  if (tvTechModel) {
    technicalDetails.push({ key: "tvModel", label: "TV", value: tvTechModel, iconName: "Tv" });
  }
  if (tech.showerModel && String(tech.showerModel).trim()) {
    technicalDetails.push({ key: "showerModel", label: "Chuveiro", value: String(tech.showerModel).trim(), iconName: "Bath" });
  }
  if (tech.curtainMeasure && String(tech.curtainMeasure).trim()) {
    technicalDetails.push({ key: "curtainMeasure", label: "Cortina / Blackout", value: String(tech.curtainMeasure).trim(), iconName: "Moon" });
  }
  if (tech.lockModel && String(tech.lockModel).trim()) {
    technicalDetails.push({ key: "lockModel", label: "Fechadura", value: String(tech.lockModel).trim(), iconName: "KeyRound" });
  }
  if (tech.inventoryNotes && String(tech.inventoryNotes).trim()) {
    technicalDetails.push({ key: "inventoryNotes", label: "Enxoval / Inventário", value: String(tech.inventoryNotes).trim(), iconName: "ClipboardCheck" });
  }

  return {
    floorNumber: core.floorNumber,
    totalItemsCount: enrichedAmenities.length,
    highlights: {
      bedLabel:
        core.bedType === "solteiro_duplo"
          ? "2 Camas de Solteiro"
          : core.bedType === "casal"
            ? "Cama de Casal"
            : "Não informado",
      bedSubLabel: core.bedExtraNote,
      isTwin: core.bedType === "solteiro_duplo",
      hasBed: core.bedType !== "",
      airLabel:
        core.airType === "janela"
          ? "Ar de Janela"
          : core.airType === "split"
            ? "Ar Split"
            : "Não informado",
      airSubLabel: tech.acModel && String(tech.acModel).trim() ? String(tech.acModel).trim() : null,
      isSplit: core.airType === "split",
      isWindowAc: core.airType === "janela",
      hasAir: core.airType !== "",
      hasMicrowave: core.hasMicrowave,
      microwaveLabel: core.hasMicrowave ? "Possui Micro-ondas" : "Sem Micro-ondas",
      tvLabel,
      tvSubLabel: hasTvInfo && tvTechModel && tvTechModel !== tvLabel ? tvTechModel : null,
      hasTvInfo,
    },
    groups,
    technicalDetails,
    notes: String(flat?.notes || "").trim(),
  };
}
