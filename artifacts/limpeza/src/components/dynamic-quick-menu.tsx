import React, { useState, useEffect, useMemo, useRef, useCallback } from "react";
import { Link, useLocation } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import { getGetMeQueryKey } from "@workspace/api-client-react";
import {
  Menu,
  Pin,
  Plus,
  Minus,
  ChevronDown,
  ChevronUp,
  ChevronLeft,
  ChevronRight,
  LayoutGrid,
  Minimize2,
  Maximize2,
  Rows2,
  Sparkles,
  RotateCcw,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { canonicalizeRoute, UserMenuPreferences } from "@/lib/permissions";
import { useBackLayer, navigateFromOverlay } from "@/lib/back-navigation";

export interface QuickMenuItem {
  href: string;
  label: string;
  shortLabel?: string;
  icon: any;
  badge?: number | string | null;
  description?: string;
}

export interface QuickMenuState {
  visibleCount: number;
  visibleCountUpdatedAt: number;
  pinnedModules: string[];
  pinnedModulesUpdatedAt: number;
  usageCounts: Record<string, number>;
  lastUsedAt: Record<string, number>;
  usageResetAt: number;
  desktopMode: "single_line" | "expanded" | "pill";
  desktopModeUpdatedAt: number;
  mobileMode: "single_line" | "pill";
  mobileModeUpdatedAt: number;
  updatedAt: number;
}

interface PendingMenuPatch {
  visibleCount?: number;
  visibleCountUpdatedAt?: number;
  pinnedModules?: string[];
  pinnedModulesUpdatedAt?: number;
  desktopMode?: "single_line" | "expanded" | "pill";
  desktopModeUpdatedAt?: number;
  mobileMode?: "single_line" | "pill";
  mobileModeUpdatedAt?: number;
  resetUsage?: boolean;
  usageResetAt?: number;
  usageIncrements: Record<string, { delta: number; at: number }>;
  updatedAt: number;
}

interface UserSyncQueueEntry {
  userId: string;
  storageKey: string;
  pending: PendingMenuPatch | null;
  inFlight: PendingMenuPatch | null;
  timer: ReturnType<typeof setTimeout> | null;
  retryTimer: ReturnType<typeof setTimeout> | null;
  retryCount: number;
  isFlushing: boolean;
  queryClient: any;
}

const SESSION_USER_KEY = "gfm_auth_user_session_v1";
const QUICK_MENU_SYNC_EVENT = "gfm-quick-menu-synced";

// Estado em nível de módulo: sobrevive às remontagens do <Shell> ao trocar de rota
const globalSyncQueues = new Map<string, UserSyncQueueEntry>();
const globalLastTrackedByUser = new Map<string, { route: string; at: number }>();
let globalLifecycleListenersBound = false;

const SHORT_LABELS: Record<string, string> = {
  "/reservas": "Mapa PMS",
  "/pms-calendar": "Mapa PMS",
  "/lista-reservas": "Lista Res.",
  "/painel-aovivo": "Ao Vivo",
  "/caixa-entrada-ota": "Lista Res.",
  "/relatorios-reservas": "Ocupação",
  "/crm": "Hóspedes",
  "/portaria": "Portaria",
  "/pedidos-cafe": "Café",
  "/relatorios-cafe": "Rel. Café",
  "/reservar": "Site Direto",
  "/whatsapp-chat": "WhatsApp",
  "/disparo-inteligente": "Disparos",
  "/whatsapp": "Auto. WA",
  "/emails": "E-mails",
  "/notificacoes": "Alertas",
  "/dashboard": "Limpeza",
  "/raio-x-flats": "Raio-X",
  "/status-flats": "Status Flats",
  "/reports": "Extrato PIX",
  "/lista-compras": "Compras",
  "/observations": "Avarias",
  "/tasks": "Tarefas",
  "/surveys": "Vistorias",
  "/servicos": "OS / Manut.",
  "/achados-perdidos": "Achados",
  "/automacoes-camareiras": "Auto. Cam.",
  "/financeiro": "Financeiro",
  "/tarifas": "Tarifas",
  "/pagamentos": "Pagamentos",
  "/notas": "Notas NFS-e",
  "/funil-vendas": "Funil IA",
  "/equipe": "Equipe",
  "/rh": "RH & Ponto",
  "/propriedade": "Propriedade",
  "/garagem": "Garagem",
  "/avaliacoes-ia": "Avaliações",
  "/editor-site": "Editor Site",
  "/frigobar": "Frigobar",
  "/frigobar-notas": "NF Frigobar",
  "/frigobar-reposicao": "Reposição",
  "/configuracoes": "Integrações",
  "/zapi-conexao": "Z-API",
  "/jornada-reservas": "Jornada",
  "/monitor-servidor": "Servidor",
  "/ia-status": "Status IA",
  "/logs": "Auditoria",
};

// Ordem inicial inteligente para quando o usuário ainda não acumulou cliques
const INITIAL_PRIORITY_ORDER: string[] = [
  "/reservas",
  "/lista-reservas",
  "/crm",
  "/dashboard",
  "/reports",
  "/notas",
  "/financeiro",
  "/pagamentos",
  "/whatsapp-chat",
  "/pedidos-cafe",
  "/portaria",
  "/garagem",
  "/caixa-entrada-ota",
  "/tarifas",
  "/observations",
  "/tasks",
  "/lista-compras",
  "/automacoes-camareiras",
  "/achados-perdidos",
];

function toPositiveTs(val: unknown): number {
  const n = Number(val);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

function normalizeCountMap(raw: unknown): Record<string, number> {
  if (!raw || typeof raw !== "object") return {};
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const canon = canonicalizeRoute(k);
    const val = Math.max(0, Math.floor(Number(v) || 0));
    if (canon && val > 0) {
      out[canon] = Math.max(out[canon] || 0, val);
    }
  }
  return out;
}

function normalizeTsMap(raw: unknown): Record<string, number> {
  if (!raw || typeof raw !== "object") return {};
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const canon = canonicalizeRoute(k);
    const val = toPositiveTs(v);
    if (canon && val > 0) {
      out[canon] = Math.max(out[canon] || 0, val);
    }
  }
  return out;
}

function normalizePinnedList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const canon = canonicalizeRoute(item.trim());
    if (canon && !seen.has(canon)) {
      seen.add(canon);
      out.push(canon);
    }
  }
  return out;
}

export function getShortModuleLabel(href: string, fallbackLabel: string): string {
  const canonical = canonicalizeRoute(href);
  if (SHORT_LABELS[canonical]) return SHORT_LABELS[canonical];
  return fallbackLabel.split("(")[0].trim();
}

/**
 * Resolve qual módulo da barra corresponde à rota atual (cobrindo aliases e sub-módulos agrupados como Raio-X).
 */
export function resolveTrackedQuickMenuRoute(
  location: string,
  accessibleItems: Array<{ href: string }>
): string {
  const canon = canonicalizeRoute(location);
  if (!canon || canon === "/login") return "";
  const availableSet = new Set(accessibleItems.map((it) => canonicalizeRoute(it.href)));
  if (availableSet.has(canon)) return canon;
  // Sub-módulos exibidos no hub unificado Raio-X no menu
  if ((canon === "/servicos" || canon === "/surveys") && availableSet.has("/raio-x-flats")) {
    return "/raio-x-flats";
  }
  return "";
}

/**
 * Ordena os módulos acessíveis colocando primeiro os fixados (📌 na ordem escolhida)
 * e em seguida os mais usados pelo usuário (com desempate por uso mais recente e prioridade operacional).
 */
export function sortQuickMenuModules<T extends { href: string }>(
  items: T[],
  pinnedModules: string[],
  usageCounts: Record<string, number>,
  lastUsedAt: Record<string, number>
): T[] {
  const byHref = new Map<string, T>();
  const originalIndex = new Map<string, number>();

  items.forEach((item, idx) => {
    const canon = canonicalizeRoute(item.href);
    if (!byHref.has(canon)) {
      byHref.set(canon, item);
      originalIndex.set(canon, idx);
    }
  });

  const pinnedCanonical: string[] = [];
  const pinnedSet = new Set<string>();
  for (const raw of pinnedModules || []) {
    const canon = canonicalizeRoute(raw);
    if (byHref.has(canon) && !pinnedSet.has(canon)) {
      pinnedSet.add(canon);
      pinnedCanonical.push(canon);
    }
  }

  const unpinned: T[] = [];
  for (const [canon, item] of byHref.entries()) {
    if (!pinnedSet.has(canon)) {
      unpinned.push(item);
    }
  }

  unpinned.sort((a, b) => {
    const ca = canonicalizeRoute(a.href);
    const cb = canonicalizeRoute(b.href);

    const countA = Number(usageCounts?.[ca] || 0);
    const countB = Number(usageCounts?.[cb] || 0);
    if (countB !== countA) return countB - countA;

    const lastA = Number(lastUsedAt?.[ca] || 0);
    const lastB = Number(lastUsedAt?.[cb] || 0);
    if (lastB !== lastA) return lastB - lastA;

    const prioA = INITIAL_PRIORITY_ORDER.indexOf(ca);
    const prioB = INITIAL_PRIORITY_ORDER.indexOf(cb);
    if (prioA !== -1 && prioB !== -1) return prioA - prioB;
    if (prioA !== -1) return -1;
    if (prioB !== -1) return 1;

    return (originalIndex.get(ca) ?? 999) - (originalIndex.get(cb) ?? 999);
  });

  const pinnedItems = pinnedCanonical.map((c) => byHref.get(c)!).filter(Boolean);
  return [...pinnedItems, ...unpinned];
}

function buildStorageKey(user: any): string | null {
  const keyPart = user?.id ?? user?.username;
  if (keyPart === undefined || keyPart === null || String(keyPart).trim() === "") {
    return null;
  }
  return `gfm_quick_menu_v1_${String(keyPart).trim().toLowerCase()}`;
}

function getDefaultVisibleCount(user: any, totalAccessible: number): number {
  const role = String(user?.role || "").toLowerCase();
  const baseDefault =
    role === "camareira" || role === "anserve_repositora" || role === "anserve_gestor"
      ? 5
      : 8;
  if (totalAccessible <= 0) return baseDefault;
  return Math.min(baseDefault, totalAccessible);
}

function readLocalQuickMenuState(storageKey: string | null): Partial<QuickMenuState> | null {
  if (!storageKey || typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

function writeLocalQuickMenuState(storageKey: string | null, state: QuickMenuState): void {
  if (!storageKey || typeof window === "undefined") return;
  try {
    localStorage.setItem(storageKey, JSON.stringify(state));
  } catch {}
}

function syncCachedAuthSessionPrefs(user: any, prefs: QuickMenuState): void {
  if (!user?.id || typeof window === "undefined") return;
  const updateStore = (storage: Storage) => {
    try {
      const raw = storage.getItem(SESSION_USER_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && String(parsed.id) === String(user.id)) {
        storage.setItem(SESSION_USER_KEY, JSON.stringify({ ...parsed, menuPreferences: prefs }));
      }
    } catch {}
  };
  updateStore(sessionStorage);
  updateStore(localStorage);
}

function pickFieldWithTimestamp<T>(
  localVal: T | undefined,
  localFieldTs: number,
  localGlobalTs: number,
  serverVal: T | undefined,
  serverFieldTs: number,
  serverGlobalTs: number,
  fallback: T,
  isValid: (v: unknown) => v is T
): { value: T; ts: number } {
  const validLocal = isValid(localVal) ? localVal : undefined;
  const validServer = isValid(serverVal) ? serverVal : undefined;

  if (validLocal === undefined && validServer === undefined) return { value: fallback, ts: 0 };
  if (validLocal !== undefined && validServer === undefined) return { value: validLocal, ts: localFieldTs };
  if (validLocal === undefined && validServer !== undefined) return { value: validServer, ts: serverFieldTs };

  const localSafe = validLocal as T;
  const serverSafe = validServer as T;

  // Ambos existem: timestamp explícito do campo sempre tem prioridade sobre legado (ts = 0)
  if (localFieldTs > 0 || serverFieldTs > 0) {
    if (localFieldTs > serverFieldTs) return { value: localSafe, ts: localFieldTs };
    if (serverFieldTs > localFieldTs) return { value: serverSafe, ts: serverFieldTs };
    // Empate exato de timestamp explícito: prefere servidor (fonte consolidada)
    return { value: serverSafe, ts: serverFieldTs };
  }

  // Ambos são legados (sem timestamp por campo): servidor tem preferência quando igual ou mais novo
  if (serverGlobalTs >= localGlobalTs) {
    return { value: serverSafe, ts: 0 };
  }
  return { value: localSafe, ts: 0 };
}

/**
 * Mescla deterministicamente estado local e estado do servidor:
 * - Cada configuração (quantidade, fixados, modo desktop, modo mobile) tem timestamp próprio;
 *   navegar entre páginas NUNCA sobrescreve a quantidade de botões configurada.
 * - Contadores de uso (usageCounts / lastUsedAt) fazem merge monotônico (Math.max),
 *   exceto após reset explícito (usageResetAt).
 */
export function mergeQuickMenuStates(
  local: Partial<QuickMenuState> | null | undefined,
  server: Partial<UserMenuPreferences> | null | undefined,
  fallbackCount: number
): QuickMenuState {
  const loc = local && typeof local === "object" ? local : {};
  const srv = server && typeof server === "object" ? server : {};

  const localGlobalTs = toPositiveTs(loc.updatedAt);
  const serverGlobalTs = toPositiveTs(srv.updatedAt);

  const visibleCountPick = pickFieldWithTimestamp<number>(
    typeof loc.visibleCount === "number" && Number.isFinite(loc.visibleCount) && loc.visibleCount >= 1
      ? Math.round(loc.visibleCount)
      : undefined,
    toPositiveTs(loc.visibleCountUpdatedAt),
    localGlobalTs,
    typeof srv.visibleCount === "number" && Number.isFinite(srv.visibleCount) && srv.visibleCount >= 1
      ? Math.round(srv.visibleCount)
      : undefined,
    toPositiveTs(srv.visibleCountUpdatedAt),
    serverGlobalTs,
    fallbackCount,
    (v): v is number => typeof v === "number" && Number.isFinite(v) && v >= 1
  );

  const pinnedPick = pickFieldWithTimestamp<string[]>(
    Array.isArray(loc.pinnedModules) ? normalizePinnedList(loc.pinnedModules) : undefined,
    toPositiveTs(loc.pinnedModulesUpdatedAt),
    localGlobalTs,
    Array.isArray(srv.pinnedModules) ? normalizePinnedList(srv.pinnedModules) : undefined,
    toPositiveTs(srv.pinnedModulesUpdatedAt),
    serverGlobalTs,
    [],
    (v): v is string[] => Array.isArray(v)
  );

  const isDesktopMode = (v: unknown): v is "single_line" | "expanded" | "pill" =>
    v === "single_line" || v === "expanded" || v === "pill";
  const desktopModePick = pickFieldWithTimestamp<"single_line" | "expanded" | "pill">(
    isDesktopMode(loc.desktopMode) ? loc.desktopMode : undefined,
    toPositiveTs(loc.desktopModeUpdatedAt),
    localGlobalTs,
    isDesktopMode(srv.desktopMode) ? srv.desktopMode : undefined,
    toPositiveTs(srv.desktopModeUpdatedAt),
    serverGlobalTs,
    "single_line",
    isDesktopMode
  );

  const isMobileMode = (v: unknown): v is "single_line" | "pill" =>
    v === "single_line" || v === "pill";
  const mobileModePick = pickFieldWithTimestamp<"single_line" | "pill">(
    isMobileMode(loc.mobileMode) ? loc.mobileMode : undefined,
    toPositiveTs(loc.mobileModeUpdatedAt),
    localGlobalTs,
    isMobileMode(srv.mobileMode) ? srv.mobileMode : undefined,
    toPositiveTs(srv.mobileModeUpdatedAt),
    serverGlobalTs,
    "single_line",
    isMobileMode
  );

  const localResetAt = toPositiveTs(loc.usageResetAt);
  const serverResetAt = toPositiveTs(srv.usageResetAt);
  const effectiveResetAt = Math.max(localResetAt, serverResetAt);

  const locCounts = normalizeCountMap(loc.usageCounts);
  const srvCounts = normalizeCountMap(srv.usageCounts);
  const locLast = normalizeTsMap(loc.lastUsedAt);
  const srvLast = normalizeTsMap(srv.lastUsedAt);

  const usageCounts: Record<string, number> = {};
  const lastUsedAt: Record<string, number> = {};

  const includeLocalUsage = localResetAt >= serverResetAt;
  const includeServerUsage = serverResetAt >= localResetAt;

  if (includeServerUsage) {
    for (const [k, v] of Object.entries(srvCounts)) {
      const ts = srvLast[k] || 0;
      if (effectiveResetAt > 0 && ts > 0 && ts < effectiveResetAt) continue;
      usageCounts[k] = Math.max(usageCounts[k] || 0, v);
    }
    for (const [k, ts] of Object.entries(srvLast)) {
      if (effectiveResetAt > 0 && ts < effectiveResetAt) continue;
      lastUsedAt[k] = Math.max(lastUsedAt[k] || 0, ts);
    }
  }

  if (includeLocalUsage) {
    for (const [k, v] of Object.entries(locCounts)) {
      const ts = locLast[k] || 0;
      if (effectiveResetAt > 0 && ts > 0 && ts < effectiveResetAt) continue;
      usageCounts[k] = Math.max(usageCounts[k] || 0, v);
    }
    for (const [k, ts] of Object.entries(locLast)) {
      if (effectiveResetAt > 0 && ts < effectiveResetAt) continue;
      lastUsedAt[k] = Math.max(lastUsedAt[k] || 0, ts);
    }
  }

  return {
    visibleCount: visibleCountPick.value,
    visibleCountUpdatedAt: visibleCountPick.ts,
    pinnedModules: pinnedPick.value,
    pinnedModulesUpdatedAt: pinnedPick.ts,
    usageCounts,
    lastUsedAt,
    usageResetAt: effectiveResetAt,
    desktopMode: desktopModePick.value,
    desktopModeUpdatedAt: desktopModePick.ts,
    mobileMode: mobileModePick.value,
    mobileModeUpdatedAt: mobileModePick.ts,
    updatedAt: Math.max(
      localGlobalTs,
      serverGlobalTs,
      visibleCountPick.ts,
      pinnedPick.ts,
      desktopModePick.ts,
      mobileModePick.ts,
      effectiveResetAt
    ),
  };
}

function applyPendingConfigOntoState(base: QuickMenuState, patch: PendingMenuPatch | null): QuickMenuState {
  if (!patch) return base;
  const next: QuickMenuState = {
    ...base,
    pinnedModules: [...base.pinnedModules],
    usageCounts: { ...base.usageCounts },
    lastUsedAt: { ...base.lastUsedAt },
  };

  if (patch.visibleCount !== undefined) {
    next.visibleCount = patch.visibleCount;
    next.visibleCountUpdatedAt = Math.max(
      next.visibleCountUpdatedAt,
      patch.visibleCountUpdatedAt || patch.updatedAt
    );
  }
  if (Array.isArray(patch.pinnedModules)) {
    next.pinnedModules = [...patch.pinnedModules];
    next.pinnedModulesUpdatedAt = Math.max(
      next.pinnedModulesUpdatedAt,
      patch.pinnedModulesUpdatedAt || patch.updatedAt
    );
  }
  if (patch.desktopMode !== undefined) {
    next.desktopMode = patch.desktopMode;
    next.desktopModeUpdatedAt = Math.max(
      next.desktopModeUpdatedAt,
      patch.desktopModeUpdatedAt || patch.updatedAt
    );
  }
  if (patch.mobileMode !== undefined) {
    next.mobileMode = patch.mobileMode;
    next.mobileModeUpdatedAt = Math.max(
      next.mobileModeUpdatedAt,
      patch.mobileModeUpdatedAt || patch.updatedAt
    );
  }
  if (patch.resetUsage && (patch.usageResetAt || 0) >= next.usageResetAt) {
    next.usageCounts = {};
    next.lastUsedAt = {};
    next.usageResetAt = patch.usageResetAt || patch.updatedAt;
  }
  next.updatedAt = Math.max(next.updatedAt, patch.updatedAt);
  return next;
}

function applyUsageIncrementsOntoServer(
  server: Partial<UserMenuPreferences> | null | undefined,
  patch: PendingMenuPatch | null
): Partial<UserMenuPreferences> | null | undefined {
  if (!patch) return server;
  const hasIncrements = Object.keys(patch.usageIncrements || {}).length > 0;
  if (!hasIncrements && !patch.resetUsage) return server;

  const baseCounts = patch.resetUsage ? {} : normalizeCountMap(server?.usageCounts);
  const baseLast = patch.resetUsage ? {} : normalizeTsMap(server?.lastUsedAt);
  const resetAt = Math.max(toPositiveTs(server?.usageResetAt), toPositiveTs(patch.usageResetAt));

  for (const [route, inc] of Object.entries(patch.usageIncrements || {})) {
    if (resetAt > 0 && inc.at < resetAt) continue;
    baseCounts[route] = Math.max(1, (baseCounts[route] || 0) + inc.delta);
    baseLast[route] = Math.max(baseLast[route] || 0, inc.at);
  }

  return {
    ...(server || {}),
    usageCounts: baseCounts,
    lastUsedAt: baseLast,
    ...(resetAt > 0 ? { usageResetAt: resetAt } : {}),
  };
}

function areQuickMenuStatesEqual(a: QuickMenuState, b: QuickMenuState): boolean {
  if (
    a.visibleCount !== b.visibleCount ||
    a.visibleCountUpdatedAt !== b.visibleCountUpdatedAt ||
    a.pinnedModulesUpdatedAt !== b.pinnedModulesUpdatedAt ||
    a.desktopMode !== b.desktopMode ||
    a.desktopModeUpdatedAt !== b.desktopModeUpdatedAt ||
    a.mobileMode !== b.mobileMode ||
    a.mobileModeUpdatedAt !== b.mobileModeUpdatedAt ||
    a.usageResetAt !== b.usageResetAt
  ) {
    return false;
  }
  if (a.pinnedModules.length !== b.pinnedModules.length) return false;
  for (let i = 0; i < a.pinnedModules.length; i++) {
    if (a.pinnedModules[i] !== b.pinnedModules[i]) return false;
  }
  const aKeys = Object.keys(a.usageCounts);
  const bKeys = Object.keys(b.usageCounts);
  if (aKeys.length !== bKeys.length) return false;
  for (const k of aKeys) {
    if (a.usageCounts[k] !== b.usageCounts[k]) return false;
    if ((a.lastUsedAt[k] || 0) !== (b.lastUsedAt[k] || 0)) return false;
  }
  return true;
}

function mergePendingPatches(
  target: PendingMenuPatch | null,
  incoming: Partial<PendingMenuPatch>
): PendingMenuPatch {
  const base: PendingMenuPatch = target
    ? {
        ...target,
        usageIncrements: { ...target.usageIncrements },
      }
    : {
        usageIncrements: {},
        updatedAt: Date.now(),
      };

  if (incoming.visibleCount !== undefined) {
    base.visibleCount = incoming.visibleCount;
    base.visibleCountUpdatedAt = incoming.visibleCountUpdatedAt || Date.now();
  }
  if (Array.isArray(incoming.pinnedModules)) {
    base.pinnedModules = [...incoming.pinnedModules];
    base.pinnedModulesUpdatedAt = incoming.pinnedModulesUpdatedAt || Date.now();
  }
  if (incoming.desktopMode !== undefined) {
    base.desktopMode = incoming.desktopMode;
    base.desktopModeUpdatedAt = incoming.desktopModeUpdatedAt || Date.now();
  }
  if (incoming.mobileMode !== undefined) {
    base.mobileMode = incoming.mobileMode;
    base.mobileModeUpdatedAt = incoming.mobileModeUpdatedAt || Date.now();
  }
  if (incoming.resetUsage) {
    base.resetUsage = true;
    base.usageResetAt = incoming.usageResetAt || Date.now();
    base.usageIncrements = {};
  }
  if (incoming.usageIncrements) {
    for (const [route, inc] of Object.entries(incoming.usageIncrements)) {
      const prev = base.usageIncrements[route];
      base.usageIncrements[route] = {
        delta: (prev?.delta || 0) + inc.delta,
        at: Math.max(prev?.at || 0, inc.at),
      };
    }
  }
  base.updatedAt = Math.max(base.updatedAt, incoming.updatedAt || Date.now());
  return base;
}

function serializePatchForServer(patch: PendingMenuPatch): Record<string, unknown> {
  const body: Record<string, unknown> = {
    updatedAt: patch.updatedAt,
  };
  if (patch.visibleCount !== undefined) {
    body.visibleCount = patch.visibleCount;
    body.visibleCountUpdatedAt = patch.visibleCountUpdatedAt || patch.updatedAt;
  }
  if (Array.isArray(patch.pinnedModules)) {
    body.pinnedModules = patch.pinnedModules;
    body.pinnedModulesUpdatedAt = patch.pinnedModulesUpdatedAt || patch.updatedAt;
  }
  if (patch.desktopMode !== undefined) {
    body.desktopMode = patch.desktopMode;
    body.desktopModeUpdatedAt = patch.desktopModeUpdatedAt || patch.updatedAt;
  }
  if (patch.mobileMode !== undefined) {
    body.mobileMode = patch.mobileMode;
    body.mobileModeUpdatedAt = patch.mobileModeUpdatedAt || patch.updatedAt;
  }
  if (patch.resetUsage) {
    body.resetUsage = true;
    body.usageResetAt = patch.usageResetAt || patch.updatedAt;
  }
  const incEntries = Object.entries(patch.usageIncrements || {});
  if (incEntries.length > 0) {
    body.usageIncrements = incEntries.map(([route, info]) => ({
      route,
      delta: info.delta,
      at: info.at,
    }));
  }
  return body;
}

async function flushQueueEntry(entry: UserSyncQueueEntry, useKeepalive = false): Promise<void> {
  if (entry.timer) {
    clearTimeout(entry.timer);
    entry.timer = null;
  }
  if (entry.retryTimer) {
    clearTimeout(entry.retryTimer);
    entry.retryTimer = null;
  }
  if (!entry.pending) return;
  if (entry.isFlushing && !useKeepalive) return;

  const patchToSend = entry.pending;
  entry.pending = null;
  entry.inFlight = patchToSend;
  entry.isFlushing = true;

  const payload = serializePatchForServer(patchToSend);

  try {
    const res = await fetch("/api/auth/preferences", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      keepalive: useKeepalive,
      body: JSON.stringify({ menuPreferences: payload }),
    });

    if (!res.ok) {
      // Não tenta novamente em 401/403 (sessão encerrada)
      if (res.status === 401 || res.status === 403) {
        entry.inFlight = null;
        entry.isFlushing = false;
        entry.retryCount = 0;
        return;
      }
      throw new Error(`HTTP ${res.status}`);
    }

    entry.retryCount = 0;
    let serverPrefs: UserMenuPreferences | null = null;
    try {
      const json = await res.json();
      if (json?.menuPreferences && typeof json.menuPreferences === "object") {
        serverPrefs = json.menuPreferences;
      }
    } catch {}

    entry.inFlight = null;
    entry.isFlushing = false;

    if (serverPrefs) {
      const currentLocal = readLocalQuickMenuState(entry.storageKey);
      const fallbackCount = currentLocal?.visibleCount || 8;
      const serverWithPendingUsage = applyUsageIncrementsOntoServer(serverPrefs, entry.pending);
      let consolidated = mergeQuickMenuStates(currentLocal, serverWithPendingUsage, fallbackCount);
      if (entry.pending) {
        consolidated = applyPendingConfigOntoState(consolidated, entry.pending);
      }
      writeLocalQuickMenuState(entry.storageKey, consolidated);
      syncCachedAuthSessionPrefs({ id: entry.userId }, consolidated);
      if (entry.queryClient) {
        entry.queryClient.setQueryData(getGetMeQueryKey(), (old: any) =>
          old && typeof old === "object" && String(old.id) === String(entry.userId)
            ? { ...old, menuPreferences: consolidated }
            : old
        );
      }
      if (typeof window !== "undefined") {
        window.dispatchEvent(
          new CustomEvent(QUICK_MENU_SYNC_EVENT, {
            detail: { storageKey: entry.storageKey, state: consolidated },
          })
        );
      }
    }

    // Se chegaram novas alterações enquanto este PATCH estava em voo, envia em seguida ordenadamente
    if (entry.pending) {
      scheduleQueueFlush(entry, 150);
    }
  } catch {
    // Re-enfileira sem perder nenhuma alteração local caso a rede oscile
    const failed = entry.inFlight;
    entry.inFlight = null;
    entry.isFlushing = false;
    if (failed) {
      // Mescla com qualquer novo patch que tenha chegado (novos valores sobrescrevem antigos, incrementos somam)
      entry.pending = entry.pending
        ? mergePendingPatches(failed, entry.pending)
        : failed;
    }
    if (!useKeepalive && entry.retryCount < 3 && entry.pending) {
      entry.retryCount += 1;
      const backoffMs = entry.retryCount * 2500;
      entry.retryTimer = setTimeout(() => {
        entry.retryTimer = null;
        flushQueueEntry(entry, false);
      }, backoffMs);
    }
  }
}

function scheduleQueueFlush(entry: UserSyncQueueEntry, delayMs: number): void {
  if (entry.timer) {
    clearTimeout(entry.timer);
  }
  entry.timer = setTimeout(() => {
    entry.timer = null;
    flushQueueEntry(entry, false);
  }, delayMs);
}

function ensureGlobalLifecycleListeners(): void {
  if (globalLifecycleListenersBound || typeof window === "undefined") return;
  globalLifecycleListenersBound = true;
  const flushAll = () => {
    for (const entry of globalSyncQueues.values()) {
      if (entry.pending) {
        flushQueueEntry(entry, true);
      }
    }
  };
  window.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flushAll();
  });
  window.addEventListener("pagehide", flushAll);
}

function enqueueServerPatch(
  user: any,
  storageKey: string,
  queryClient: any,
  patch: Partial<PendingMenuPatch>,
  immediate: boolean
): void {
  if (!user?.id || typeof window === "undefined") return;
  ensureGlobalLifecycleListeners();
  const userId = String(user.id);
  let entry = globalSyncQueues.get(userId);
  if (!entry) {
    entry = {
      userId,
      storageKey,
      pending: null,
      inFlight: null,
      timer: null,
      retryTimer: null,
      retryCount: 0,
      isFlushing: false,
      queryClient,
    };
    globalSyncQueues.set(userId, entry);
  } else {
    entry.storageKey = storageKey;
    entry.queryClient = queryClient;
  }

  entry.pending = mergePendingPatches(entry.pending, patch);
  const delayMs = immediate ? 180 : 600;
  if (!entry.isFlushing) {
    scheduleQueueFlush(entry, delayMs);
  }
}

export function clearQuickMenuSessionTrackers(): void {
  globalLastTrackedByUser.clear();
  for (const entry of globalSyncQueues.values()) {
    if (entry.timer) clearTimeout(entry.timer);
    if (entry.retryTimer) clearTimeout(entry.retryTimer);
  }
  globalSyncQueues.clear();
}

function loadMergedQuickMenuState(user: any, totalAccessible: number): QuickMenuState {
  const fallbackCount = getDefaultVisibleCount(user, totalAccessible);
  const storageKey = buildStorageKey(user);
  const localParsed = readLocalQuickMenuState(storageKey);
  let serverPrefs = (user?.menuPreferences || null) as Partial<UserMenuPreferences> | null;
  const queue = user?.id ? globalSyncQueues.get(String(user.id)) : undefined;

  if (queue) {
    if (queue.inFlight) serverPrefs = applyUsageIncrementsOntoServer(serverPrefs, queue.inFlight) || null;
    if (queue.pending) serverPrefs = applyUsageIncrementsOntoServer(serverPrefs, queue.pending) || null;
  }

  let merged = mergeQuickMenuStates(localParsed, serverPrefs, fallbackCount);

  // Protege alterações explícitas que ainda estão na fila ou em voo contra um GET /api/auth/me atrasado
  if (queue) {
    if (queue.inFlight) merged = applyPendingConfigOntoState(merged, queue.inFlight);
    if (queue.pending) merged = applyPendingConfigOntoState(merged, queue.pending);
  }
  return merged;
}

export function useDynamicQuickMenu(
  effectiveUser: any,
  accessibleItems: QuickMenuItem[],
  location: string
) {
  const queryClient = useQueryClient();
  const userIdentity = `${effectiveUser?.id || ""}_${effectiveUser?.username || ""}`;
  const storageKey = buildStorageKey(effectiveUser);
  const totalAccessible = accessibleItems.length;

  const [state, setState] = useState<QuickMenuState>(() =>
    loadMergedQuickMenuState(effectiveUser, totalAccessible)
  );
  const stateRef = useRef<QuickMenuState>(state);
  stateRef.current = state;

  const [pinEditMode, setPinEditMode] = useState(false);
  const [mobileGridOpen, setMobileGridOpen] = useState(false);

  // Fingerprint leve para detectar quando GET /api/auth/me traz preferências atualizadas do servidor
  const serverPrefsFingerprint = useMemo(() => {
    const p = effectiveUser?.menuPreferences;
    if (!p || typeof p !== "object") return "none";
    const usageTotal = p.usageCounts
      ? Object.values(p.usageCounts).reduce((acc: number, v: any) => acc + (Number(v) || 0), 0)
      : 0;
    return [
      p.visibleCount ?? "",
      p.visibleCountUpdatedAt ?? 0,
      Array.isArray(p.pinnedModules) ? p.pinnedModules.join(",") : "",
      p.pinnedModulesUpdatedAt ?? 0,
      p.desktopMode ?? "",
      p.desktopModeUpdatedAt ?? 0,
      p.mobileMode ?? "",
      p.mobileModeUpdatedAt ?? 0,
      p.usageResetAt ?? 0,
      usageTotal,
      p.updatedAt ?? 0,
    ].join("|");
  }, [effectiveUser?.menuPreferences]);

  // Re-hidrata ao trocar de usuário OU quando o servidor devolve preferências mais novas (/api/auth/me)
  useEffect(() => {
    if (!effectiveUser || !storageKey) return;
    const merged = loadMergedQuickMenuState(effectiveUser, totalAccessible);
    if (!areQuickMenuStatesEqual(stateRef.current, merged)) {
      stateRef.current = merged;
      setState(merged);
      writeLocalQuickMenuState(storageKey, merged);
    }
  }, [userIdentity, serverPrefsFingerprint, storageKey, totalAccessible]);

  // Sincronização em tempo real entre múltiplas abas do mesmo navegador + resposta consolidada do servidor
  useEffect(() => {
    if (!storageKey || typeof window === "undefined") return;

    const handleStorage = (e: StorageEvent) => {
      if (e.key !== storageKey || !e.newValue) return;
      try {
        const parsed = JSON.parse(e.newValue);
        const fallback = getDefaultVisibleCount(effectiveUser, totalAccessible);
        const merged = mergeQuickMenuStates(parsed, stateRef.current, fallback);
        if (!areQuickMenuStatesEqual(stateRef.current, merged)) {
          stateRef.current = merged;
          setState(merged);
        }
      } catch {}
    };

    const handleInternalSync = (e: Event) => {
      const detail = (e as CustomEvent)?.detail;
      if (!detail || detail.storageKey !== storageKey || !detail.state) return;
      if (!areQuickMenuStatesEqual(stateRef.current, detail.state)) {
        stateRef.current = detail.state;
        setState(detail.state);
      }
    };

    window.addEventListener("storage", handleStorage);
    window.addEventListener(QUICK_MENU_SYNC_EVENT, handleInternalSync);
    return () => {
      window.removeEventListener("storage", handleStorage);
      window.removeEventListener(QUICK_MENU_SYNC_EVENT, handleInternalSync);
    };
  }, [storageKey, effectiveUser, totalAccessible]);

  const commitStateAndPatch = useCallback(
    (
      buildNext: (freshBase: QuickMenuState) => {
        next: QuickMenuState;
        patch: Partial<PendingMenuPatch>;
      } | null,
      immediateServerSync: boolean
    ) => {
      if (!effectiveUser || !storageKey) return;
      // Sempre parte do estado mais fresco (mesclando localStorage atual p/ nunca sobrescrever outra aba)
      const freshBase = loadMergedQuickMenuState(effectiveUser, totalAccessible);
      const result = buildNext(freshBase);
      if (!result) return;

      const { next, patch } = result;
      stateRef.current = next;
      setState(next);
      writeLocalQuickMenuState(storageKey, next);
      syncCachedAuthSessionPrefs(effectiveUser, next);

      if (effectiveUser?.id) {
        queryClient.setQueryData(getGetMeQueryKey(), (old: any) =>
          old && typeof old === "object" && String(old.id) === String(effectiveUser.id)
            ? { ...old, menuPreferences: next }
            : old
        );
        enqueueServerPatch(effectiveUser, storageKey, queryClient, patch, immediateServerSync);
      }
    },
    [effectiveUser, storageKey, totalAccessible, queryClient]
  );

  // Rastreia automaticamente o uso real sempre que o usuário navega para um módulo diferente
  useEffect(() => {
    if (!effectiveUser || !storageKey || accessibleItems.length === 0) return;
    const trackedRoute = resolveTrackedQuickMenuRoute(location, accessibleItems);
    if (!trackedRoute) return;

    const prevTracked = globalLastTrackedByUser.get(userIdentity);
    if (prevTracked && prevTracked.route === trackedRoute) {
      return;
    }
    const now = Date.now();
    globalLastTrackedByUser.set(userIdentity, { route: trackedRoute, at: now });

    commitStateAndPatch((base) => {
      const next: QuickMenuState = {
        ...base,
        usageCounts: {
          ...base.usageCounts,
          [trackedRoute]: Math.floor(Number(base.usageCounts[trackedRoute] || 0)) + 1,
        },
        lastUsedAt: {
          ...base.lastUsedAt,
          [trackedRoute]: now,
        },
        updatedAt: Math.max(base.updatedAt, now),
      };
      // IMPORTANTE: Envia APENAS o incremento de uso — nunca toca em visibleCount/pinned/modes!
      return {
        next,
        patch: {
          usageIncrements: {
            [trackedRoute]: { delta: 1, at: now },
          },
          updatedAt: now,
        },
      };
    }, false);
  }, [location, userIdentity, storageKey, effectiveUser, accessibleItems, commitStateAndPatch]);

  const maxCount = Math.max(1, accessibleItems.length);
  const effectiveVisibleCount = Math.min(Math.max(1, state.visibleCount), maxCount);

  const orderedItems = useMemo(
    () =>
      sortQuickMenuModules(
        accessibleItems,
        state.pinnedModules,
        state.usageCounts,
        state.lastUsedAt
      ),
    [accessibleItems, state.pinnedModules, state.usageCounts, state.lastUsedAt]
  );

  const visibleItems = useMemo(
    () => orderedItems.slice(0, effectiveVisibleCount),
    [orderedItems, effectiveVisibleCount]
  );

  const adjustVisibleCount = useCallback(
    (delta: number) => {
      commitStateAndPatch((base) => {
        const clampedBase = Math.min(Math.max(1, base.visibleCount), maxCount);
        const nextVal = Math.min(Math.max(1, clampedBase + delta), maxCount);
        if (nextVal === base.visibleCount && base.visibleCountUpdatedAt > 0) return null;
        const now = Math.max(Date.now(), base.visibleCountUpdatedAt + 1);
        const next: QuickMenuState = {
          ...base,
          visibleCount: nextVal,
          visibleCountUpdatedAt: now,
          updatedAt: Math.max(base.updatedAt, now),
        };
        return {
          next,
          patch: {
            visibleCount: nextVal,
            visibleCountUpdatedAt: now,
            updatedAt: now,
          },
        };
      }, true);
    },
    [maxCount, commitStateAndPatch]
  );

  const togglePinModule = useCallback(
    (href: string) => {
      const canon = canonicalizeRoute(href);
      commitStateAndPatch((base) => {
        const currentPins = normalizePinnedList(base.pinnedModules);
        const isAlreadyPinned = currentPins.includes(canon);
        const nextPins = isAlreadyPinned
          ? currentPins.filter((p) => p !== canon)
          : [...currentPins, canon];
        const now = Math.max(Date.now(), base.pinnedModulesUpdatedAt + 1);

        const shouldExpandVisible = !isAlreadyPinned && nextPins.length > base.visibleCount;
        const nextVisible = shouldExpandVisible
          ? Math.min(nextPins.length, maxCount)
          : base.visibleCount;
        const nextVisibleTs = shouldExpandVisible
          ? Math.max(now, base.visibleCountUpdatedAt + 1)
          : base.visibleCountUpdatedAt;

        const next: QuickMenuState = {
          ...base,
          pinnedModules: nextPins,
          pinnedModulesUpdatedAt: now,
          visibleCount: nextVisible,
          visibleCountUpdatedAt: nextVisibleTs,
          updatedAt: Math.max(base.updatedAt, now, nextVisibleTs),
        };
        const patch: Partial<PendingMenuPatch> = {
          pinnedModules: nextPins,
          pinnedModulesUpdatedAt: now,
          updatedAt: next.updatedAt,
        };
        if (shouldExpandVisible) {
          patch.visibleCount = nextVisible;
          patch.visibleCountUpdatedAt = nextVisibleTs;
        }
        return { next, patch };
      }, true);
    },
    [maxCount, commitStateAndPatch]
  );

  const setDesktopMode = useCallback(
    (mode: "single_line" | "expanded" | "pill") => {
      commitStateAndPatch((base) => {
        const now = Math.max(Date.now(), base.desktopModeUpdatedAt + 1);
        const next: QuickMenuState = {
          ...base,
          desktopMode: mode,
          desktopModeUpdatedAt: now,
          updatedAt: Math.max(base.updatedAt, now),
        };
        return {
          next,
          patch: {
            desktopMode: mode,
            desktopModeUpdatedAt: now,
            updatedAt: now,
          },
        };
      }, true);
    },
    [commitStateAndPatch]
  );

  const setMobileMode = useCallback(
    (mode: "single_line" | "pill") => {
      commitStateAndPatch((base) => {
        const now = Math.max(Date.now(), base.mobileModeUpdatedAt + 1);
        const next: QuickMenuState = {
          ...base,
          mobileMode: mode,
          mobileModeUpdatedAt: now,
          updatedAt: Math.max(base.updatedAt, now),
        };
        return {
          next,
          patch: {
            mobileMode: mode,
            mobileModeUpdatedAt: now,
            updatedAt: now,
          },
        };
      }, true);
    },
    [commitStateAndPatch]
  );

  const resetUsageOrder = useCallback(() => {
    commitStateAndPatch((base) => {
      const now = Math.max(Date.now(), base.usageResetAt + 1);
      const next: QuickMenuState = {
        ...base,
        usageCounts: {},
        lastUsedAt: {},
        usageResetAt: now,
        updatedAt: Math.max(base.updatedAt, now),
      };
      return {
        next,
        patch: {
          resetUsage: true,
          usageResetAt: now,
          updatedAt: now,
        },
      };
    }, true);
  }, [commitStateAndPatch]);

  const pinnedSet = useMemo(
    () => new Set(state.pinnedModules.map(canonicalizeRoute)),
    [state.pinnedModules]
  );

  return {
    state,
    orderedItems,
    visibleItems,
    effectiveVisibleCount,
    maxCount,
    pinnedSet,
    pinEditMode,
    setPinEditMode,
    mobileGridOpen,
    setMobileGridOpen,
    adjustVisibleCount,
    togglePinModule,
    setDesktopMode,
    setMobileMode,
    resetUsageOrder,
  };
}

interface DesktopQuickMenuBarProps {
  menu: ReturnType<typeof useDynamicQuickMenu>;
  isItemActive: (href: string) => boolean;
  isSidebarPinned: boolean;
  onOpenFullMenu: () => void;
  alertBannerVisible: boolean;
}

export function DesktopQuickMenuBar({
  menu,
  isItemActive,
  isSidebarPinned,
  onOpenFullMenu,
  alertBannerVisible,
}: DesktopQuickMenuBarProps) {
  const {
    state,
    orderedItems,
    visibleItems,
    effectiveVisibleCount,
    maxCount,
    pinnedSet,
    pinEditMode,
    setPinEditMode,
    adjustVisibleCount,
    togglePinModule,
    setDesktopMode,
    resetUsageOrder,
  } = menu;

  const stripRef = useRef<HTMLDivElement | null>(null);
  const [scrollState, setScrollState] = useState({
    hasOverflow: false,
    canLeft: false,
    canRight: false,
  });

  const isExpandedWrap = state.desktopMode === "expanded" || pinEditMode;
  const itemsToRender = pinEditMode ? orderedItems : visibleItems;

  const updateScrollIndicators = useCallback(() => {
    const el = stripRef.current;
    if (!el || isExpandedWrap || state.desktopMode === "pill") {
      setScrollState((prev) =>
        prev.hasOverflow || prev.canLeft || prev.canRight
          ? { hasOverflow: false, canLeft: false, canRight: false }
          : prev
      );
      return;
    }
    const overflow = el.scrollWidth - el.clientWidth > 6;
    const canLeft = overflow && el.scrollLeft > 4;
    const canRight = overflow && el.scrollLeft + el.clientWidth < el.scrollWidth - 4;
    setScrollState((prev) =>
      prev.hasOverflow === overflow && prev.canLeft === canLeft && prev.canRight === canRight
        ? prev
        : { hasOverflow: overflow, canLeft, canRight }
    );
  }, [isExpandedWrap, state.desktopMode]);

  useEffect(() => {
    updateScrollIndicators();
    const el = stripRef.current;
    if (!el) return;
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(updateScrollIndicators);
      ro.observe(el);
    }
    window.addEventListener("resize", updateScrollIndicators);
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", updateScrollIndicators);
    };
  }, [updateScrollIndicators, itemsToRender.length, isSidebarPinned]);

  if (orderedItems.length === 0) return null;

  // Compact Pill Mode: frees 100% of vertical screen height
  if (state.desktopMode === "pill") {
    return (
      <div
        className={`hidden md:flex print:hidden fixed z-30 items-center gap-1.5 px-2 py-1 rounded-full bg-card/95 backdrop-blur-md border border-border/90 shadow-lg ${
          alertBannerVisible ? "top-11" : "top-2.5"
        } ${isSidebarPinned ? "left-[16.75rem] lg:left-[18.75rem]" : "left-3"}`}
        role="toolbar"
        aria-label="Atalhos rápidos minimizados"
      >
        {!isSidebarPinned && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onOpenFullMenu}
            aria-label="Abrir menu completo por categorias"
            title="Abrir menu completo por categorias"
            className="h-7 px-2 gap-1 text-xs font-bold rounded-full hover:bg-primary/10 text-foreground"
          >
            <Menu className="w-3.5 h-3.5 text-primary" />
            <span>Menu</span>
          </Button>
        )}
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => setDesktopMode("single_line")}
          aria-label="Expandir barra de menus dinâmicos"
          title="Expandir barra de atalhos mais usados"
          className="h-7 px-2.5 gap-1.5 text-[11px] font-bold rounded-full bg-primary/10 hover:bg-primary/20 text-primary"
        >
          <Sparkles className="w-3 h-3" />
          <span>Atalhos ({effectiveVisibleCount})</span>
          <Maximize2 className="w-3 h-3" />
        </Button>
      </div>
    );
  }

  const scrollStripBy = (deltaX: number) => {
    const el = stripRef.current;
    if (!el) return;
    el.scrollBy({ left: deltaX, behavior: "smooth" });
  };

  const hasAnyUsage = Object.keys(state.usageCounts || {}).length > 0;

  return (
    <div className="hidden md:flex print:hidden shrink-0 items-start justify-between gap-2 px-3 py-1.5 bg-card/95 backdrop-blur-sm border-b border-border/80 z-20">
      {/* Esquerda: Botão Menu Completo (quando sidebar retrátil) + Botões Dinâmicos */}
      <div className="flex items-center gap-1 min-w-0 flex-1">
        {!isSidebarPinned && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onOpenFullMenu}
            aria-label="Abrir menu completo por categorias"
            title="Abrir menu completo na ordem padrão por categorias"
            className="h-7 px-2.5 gap-1.5 text-[11px] font-bold rounded-xl border-border/90 bg-muted/40 hover:bg-muted shrink-0"
          >
            <Menu className="w-3.5 h-3.5 text-primary" />
            <span>Menu</span>
          </Button>
        )}

        {!isExpandedWrap && scrollState.canLeft && (
          <button
            type="button"
            onClick={() => scrollStripBy(-240)}
            aria-label="Rolar atalhos para a esquerda"
            title="Ver atalhos anteriores"
            className="h-7 w-6 rounded-lg bg-muted/60 hover:bg-muted border border-border/70 flex items-center justify-center text-muted-foreground hover:text-foreground shrink-0 cursor-pointer"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
          </button>
        )}

        <div
          ref={stripRef}
          onScroll={updateScrollIndicators}
          onWheel={(e) => {
            if (!isExpandedWrap && stripRef.current && Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
              const el = stripRef.current;
              if (el.scrollWidth > el.clientWidth + 4) {
                el.scrollLeft += e.deltaY;
              }
            }
          }}
          className={`flex items-center gap-1 min-w-0 flex-1 ${
            isExpandedWrap
              ? "flex-wrap"
              : "flex-nowrap overflow-x-auto no-scrollbar"
          }`}
        >
          {itemsToRender.map((item, idx) => {
            const canon = canonicalizeRoute(item.href);
            const active = isItemActive(item.href);
            const isPinnedFav = pinnedSet.has(canon);
            const isOutsideVisibleRange = pinEditMode && idx >= effectiveVisibleCount;
            const label = item.shortLabel || getShortModuleLabel(item.href, item.label);
            const accessCount = Number(state.usageCounts?.[canon] || 0);

            if (pinEditMode) {
              return (
                <button
                  key={item.href}
                  type="button"
                  onClick={() => togglePinModule(item.href)}
                  aria-pressed={isPinnedFav}
                  title={
                    isPinnedFav
                      ? `Desafixar "${item.label}" dos favoritos${accessCount > 0 ? ` (${accessCount} acessos)` : ""}`
                      : `Fixar "${item.label}" sempre na frente (📌)${accessCount > 0 ? ` • ${accessCount} acessos` : ""}`
                  }
                  className={`group inline-flex items-center gap-1.5 h-7 px-2.5 rounded-xl text-[11px] font-bold border transition-all shrink-0 cursor-pointer ${
                    isPinnedFav
                      ? "bg-amber-500/15 border-amber-500/50 text-amber-800 dark:text-amber-300 shadow-2xs"
                      : isOutsideVisibleRange
                        ? "bg-muted/20 border-dashed border-border/60 text-muted-foreground opacity-65 hover:opacity-100"
                        : "bg-muted/50 border-border text-foreground hover:border-amber-500/50"
                  }`}
                >
                  <Pin
                    className={`w-3 h-3 shrink-0 ${
                      isPinnedFav ? "fill-amber-500 text-amber-600" : "text-muted-foreground"
                    }`}
                  />
                  <item.icon className="w-3.5 h-3.5 shrink-0" />
                  <span className="whitespace-nowrap">{label}</span>
                  {accessCount > 0 && (
                    <span className="text-[9px] font-mono opacity-70">{accessCount}x</span>
                  )}
                </button>
              );
            }

            const tooltipSuffix = isPinnedFav
              ? `Fixado nos favoritos${accessCount > 0 ? ` • ${accessCount} ${accessCount === 1 ? "acesso" : "acessos"}` : ""}`
              : accessCount > 0
                ? `${accessCount} ${accessCount === 1 ? "acesso" : "acessos"} • Ordenado pelos mais usados`
                : "Ordem inicial • Sobe conforme o seu uso";

            return (
              <Link key={item.href} href={item.href} className="shrink-0">
                <div
                  title={`${item.label} • ${tooltipSuffix}`}
                  className={`group relative inline-flex items-center gap-1.5 h-7 px-2.5 rounded-xl text-[11px] transition-all cursor-pointer select-none ${
                    active
                      ? "bg-primary text-primary-foreground font-extrabold shadow-xs"
                      : "bg-muted/40 hover:bg-muted text-muted-foreground hover:text-foreground font-semibold border border-transparent hover:border-border/70"
                  }`}
                >
                  <item.icon className="w-3.5 h-3.5 shrink-0" />
                  <span className="whitespace-nowrap">{label}</span>
                  {isPinnedFav && (
                    <Pin
                      className={`w-2.5 h-2.5 shrink-0 ${
                        active ? "text-amber-300 fill-amber-300" : "text-amber-500 fill-amber-500/80"
                      }`}
                    />
                  )}
                  {item.badge ? (
                    <span
                      className={`px-1.5 py-0 rounded-full text-[9px] font-black leading-4 ${
                        active ? "bg-white text-primary" : "bg-rose-600 text-white"
                      }`}
                    >
                      {item.badge}
                    </span>
                  ) : null}
                </div>
              </Link>
            );
          })}
        </div>

        {!isExpandedWrap && scrollState.canRight && (
          <button
            type="button"
            onClick={() => scrollStripBy(240)}
            aria-label="Rolar atalhos para a direita"
            title="Ver mais atalhos (ou clique no ícone de 2 linhas para exibir todos)"
            className="h-7 w-6 rounded-lg bg-primary/10 hover:bg-primary/20 border border-primary/30 flex items-center justify-center text-primary shrink-0 cursor-pointer"
          >
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {/* Direita: Controles rápidos (- / + quantidade, 📌 fixar, recolher 1 linha / grade, pílula) */}
      <div
        role="toolbar"
        aria-label="Configurar quantidade e exibição dos menus rápidos"
        className="flex items-center gap-1 shrink-0 bg-muted/40 border border-border/70 rounded-xl px-1.5 py-0.5"
      >
        <button
          type="button"
          onClick={() => adjustVisibleCount(-1)}
          disabled={effectiveVisibleCount <= 1}
          aria-label="Diminuir quantidade de botões no menu rápido"
          title="Mostrar menos botões na barra rápida"
          className="h-6 w-6 rounded-lg flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-card disabled:opacity-35 transition-colors cursor-pointer"
        >
          <Minus className="w-3 h-3" />
        </button>
        <span
          className="text-[10.5px] font-extrabold font-mono px-1 text-foreground select-none"
          title={`Exibindo ${effectiveVisibleCount} de ${maxCount} módulos disponíveis (salvo no seu usuário)`}
        >
          {effectiveVisibleCount}
        </span>
        <button
          type="button"
          onClick={() => adjustVisibleCount(1)}
          disabled={effectiveVisibleCount >= maxCount}
          aria-label="Aumentar quantidade de botões no menu rápido"
          title="Mostrar mais botões na barra rápida"
          className="h-6 w-6 rounded-lg flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-card disabled:opacity-35 transition-colors cursor-pointer"
        >
          <Plus className="w-3 h-3" />
        </button>

        <div className="w-px h-3.5 bg-border mx-0.5" />

        <button
          type="button"
          onClick={() => setPinEditMode(!pinEditMode)}
          aria-pressed={pinEditMode}
          aria-label="Modo fixar módulos favoritos"
          title={
            pinEditMode
              ? "Concluir fixação de favoritos"
              : "Fixar favoritos (📌) e ver contagem de acessos"
          }
          className={`h-6 px-1.5 rounded-lg flex items-center gap-1 text-[10px] font-bold transition-colors cursor-pointer ${
            pinEditMode
              ? "bg-amber-500 text-white shadow-2xs"
              : "text-muted-foreground hover:text-foreground hover:bg-card"
          }`}
        >
          <Pin className="w-3 h-3" />
          {pinEditMode && <span>OK</span>}
        </button>

        {pinEditMode && hasAnyUsage && (
          <button
            type="button"
            onClick={resetUsageOrder}
            aria-label="Reiniciar ordem dos mais acessados"
            title="Zerar contagem de acessos (mantém favoritos fixados e quantidade)"
            className="h-6 px-1.5 rounded-lg flex items-center gap-1 text-[10px] font-bold text-muted-foreground hover:text-destructive hover:bg-card transition-colors cursor-pointer"
          >
            <RotateCcw className="w-3 h-3" />
          </button>
        )}

        {(effectiveVisibleCount > 5 || scrollState.hasOverflow || state.desktopMode === "expanded") && !pinEditMode && (
          <button
            type="button"
            onClick={() =>
              setDesktopMode(state.desktopMode === "expanded" ? "single_line" : "expanded")
            }
            aria-pressed={state.desktopMode === "expanded"}
            aria-label={
              state.desktopMode === "expanded"
                ? "Recolher atalhos em 1 linha"
                : "Expandir atalhos em múltiplas linhas"
            }
            title={
              state.desktopMode === "expanded"
                ? "Recolher em 1 linha compacta"
                : `Ver todos os ${effectiveVisibleCount} botões em múltiplas linhas`
            }
            className={`h-6 w-6 rounded-lg flex items-center justify-center transition-colors cursor-pointer ${
              state.desktopMode === "expanded"
                ? "bg-primary/15 text-primary"
                : scrollState.hasOverflow
                  ? "bg-primary/10 text-primary hover:bg-primary/20"
                  : "text-muted-foreground hover:text-foreground hover:bg-card"
            }`}
          >
            {state.desktopMode === "expanded" ? (
              <ChevronUp className="w-3.5 h-3.5" />
            ) : (
              <Rows2 className="w-3.5 h-3.5" />
            )}
          </button>
        )}

        <button
          type="button"
          onClick={() => {
            setPinEditMode(false);
            setDesktopMode("pill");
          }}
          aria-label="Minimizar barra de menus em pílula compacta"
          title="Minimizar barra em pílula compacta para liberar a tela"
          className="h-6 w-6 rounded-lg flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-card transition-colors cursor-pointer"
        >
          <Minimize2 className="w-3 h-3" />
        </button>
      </div>
    </div>
  );
}

interface MobileQuickMenuBarProps {
  menu: ReturnType<typeof useDynamicQuickMenu>;
  isItemActive: (href: string) => boolean;
  mobileMenuOpen: boolean;
  onOpenFullMenu: () => void;
}

export function MobileQuickMenuBar({
  menu,
  isItemActive,
  mobileMenuOpen,
  onOpenFullMenu,
}: MobileQuickMenuBarProps) {
  const [, setLocation] = useLocation();
  const {
    state,
    orderedItems,
    visibleItems,
    effectiveVisibleCount,
    maxCount,
    pinnedSet,
    pinEditMode,
    setPinEditMode,
    mobileGridOpen,
    setMobileGridOpen,
    adjustVisibleCount,
    togglePinModule,
    setMobileMode,
    resetUsageOrder,
  } = menu;

  useBackLayer(
    mobileGridOpen,
    () => {
      setPinEditMode(false);
      setMobileGridOpen(false);
    },
    "mobile-quick-menu-grid"
  );

  if (orderedItems.length === 0) return null;

  // Compact Pill Mode on Mobile: frees the entire bottom edge
  if (state.mobileMode === "pill" && !mobileGridOpen) {
    return (
      <div
        role="toolbar"
        aria-label="Atalhos rápidos minimizados"
        className="md:hidden print:hidden fixed bottom-[max(0.75rem,env(safe-area-inset-bottom,0px))] left-3 z-40 flex items-center gap-1 px-2 py-1.5 rounded-full bg-card/95 backdrop-blur-md border border-border shadow-2xl"
      >
        <button
          type="button"
          onClick={() => setMobileMode("single_line")}
          aria-label="Expandir barra inferior de atalhos"
          className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-primary text-primary-foreground text-[11px] font-extrabold shadow-xs"
        >
          <Sparkles aria-hidden="true" className="w-3.5 h-3.5" />
          <span>Atalhos ({effectiveVisibleCount})</span>
        </button>
        <button
          type="button"
          onClick={onOpenFullMenu}
          aria-label="Abrir menu completo por categorias"
          className="p-1.5 rounded-full text-foreground hover:bg-muted"
        >
          <Menu aria-hidden="true" className="w-4 h-4" />
        </button>
      </div>
    );
  }

  const gridItems = pinEditMode ? orderedItems : visibleItems;
  const hasAnyUsage = Object.keys(state.usageCounts || {}).length > 0;

  return (
    <>
      {/* Painel Inferior Expansível em Grade (Celular) */}
      {mobileGridOpen && (
        <div className="md:hidden print:hidden fixed inset-0 z-50 flex flex-col justify-end">
          <div
            aria-hidden="true"
            onClick={() => {
              setPinEditMode(false);
              setMobileGridOpen(false);
            }}
            className="fixed inset-0 bg-black/55 backdrop-blur-[1px] animate-in fade-in"
          />

          <div className="relative z-10 bg-card border-t border-border rounded-t-3xl shadow-2xl p-3.5 pb-[max(1.25rem,env(safe-area-inset-bottom,0px))] max-h-[82dvh] flex flex-col gap-3 animate-in slide-in-from-bottom duration-200">
            <div className="w-10 h-1 rounded-full bg-muted-foreground/30 mx-auto -mt-1" />

            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-black text-foreground flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-primary" />
                  <span>Menus Dinâmicos (Mais Usados)</span>
                </h3>
                <p className="text-[10px] text-muted-foreground">
                  {pinEditMode
                    ? "Toque nos módulos abaixo para fixar (📌) ou desafixar favoritos"
                    : "Ordenado automaticamente pelo seu uso + favoritos fixados"}
                </p>
              </div>

              <button
                type="button"
                onClick={() => {
                  setPinEditMode(false);
                  setMobileGridOpen(false);
                }}
                aria-label="Recolher grade em 1 linha"
                className="h-7 px-2.5 rounded-xl bg-muted text-foreground text-[11px] font-bold flex items-center gap-1 shrink-0"
              >
                <ChevronDown className="w-3.5 h-3.5" />
                <span>1 linha</span>
              </button>
            </div>

            {/* Controles Rápidos: Quantidade (- / +), Fixar (📌), Pílula e Reset */}
            <div
              role="toolbar"
              aria-label="Configurar barra rápida"
              className="flex flex-wrap items-center justify-between gap-2 p-2 rounded-2xl bg-muted/40 border border-border/70"
            >
              <div className="flex items-center gap-1.5">
                <span className="text-[10.5px] font-bold text-muted-foreground pl-1">
                  Qtd:
                </span>
                <button
                  type="button"
                  onClick={() => adjustVisibleCount(-1)}
                  disabled={effectiveVisibleCount <= 1}
                  aria-label="Diminuir quantidade de ícones"
                  className="h-7 w-7 rounded-xl bg-card border border-border flex items-center justify-center text-foreground disabled:opacity-35"
                >
                  <Minus className="w-3.5 h-3.5" />
                </button>
                <span className="text-xs font-black font-mono min-w-[2.2rem] text-center">
                  {effectiveVisibleCount}/{maxCount}
                </span>
                <button
                  type="button"
                  onClick={() => adjustVisibleCount(1)}
                  disabled={effectiveVisibleCount >= maxCount}
                  aria-label="Aumentar quantidade de ícones"
                  className="h-7 w-7 rounded-xl bg-card border border-border flex items-center justify-center text-foreground disabled:opacity-35"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setPinEditMode(!pinEditMode)}
                  aria-pressed={pinEditMode}
                  aria-label="Fixar favoritos"
                  className={`h-7 px-2.5 rounded-xl text-[11px] font-bold flex items-center gap-1 border transition-colors ${
                    pinEditMode
                      ? "bg-amber-500 text-white border-amber-500"
                      : "bg-card text-foreground border-border"
                  }`}
                >
                  <Pin className="w-3 h-3" />
                  <span>{pinEditMode ? "Concluir" : "Fixar"}</span>
                </button>

                {pinEditMode && hasAnyUsage && (
                  <button
                    type="button"
                    onClick={resetUsageOrder}
                    aria-label="Reiniciar ordem dos mais acessados"
                    title="Zerar contagem de acessos"
                    className="h-7 px-2 rounded-xl bg-card border border-border text-muted-foreground hover:text-destructive text-[11px] font-bold flex items-center gap-1"
                  >
                    <RotateCcw className="w-3 h-3" />
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setPinEditMode(false);
                    setMobileGridOpen(false);
                    setMobileMode("pill");
                  }}
                  aria-label="Minimizar em pílula compacta"
                  className="h-7 px-2.5 rounded-xl bg-card border border-border text-muted-foreground hover:text-foreground text-[11px] font-bold flex items-center gap-1"
                >
                  <Minimize2 className="w-3 h-3" />
                  <span>Pílula</span>
                </button>
              </div>
            </div>

            {/* Grade de Ícones */}
            <div className="grid grid-cols-3 min-[380px]:grid-cols-4 gap-2 overflow-y-auto py-0.5 max-h-[52dvh]">
              {gridItems.map((item, idx) => {
                const canon = canonicalizeRoute(item.href);
                const active = isItemActive(item.href);
                const isPinnedFav = pinnedSet.has(canon);
                const isOutsideRange = pinEditMode && idx >= effectiveVisibleCount;
                const accessCount = Number(state.usageCounts?.[canon] || 0);
                const label =
                  item.shortLabel || getShortModuleLabel(item.href, item.label);

                return (
                  <button
                    key={item.href}
                    type="button"
                    onClick={() => {
                      if (pinEditMode) {
                        togglePinModule(item.href);
                      } else {
                        navigateFromOverlay(setLocation, item.href, () =>
                          setMobileGridOpen(false)
                        );
                      }
                    }}
                    aria-pressed={pinEditMode ? isPinnedFav : undefined}
                    className={`relative flex flex-col items-center justify-center p-2 rounded-2xl border text-center transition-all min-h-[64px] ${
                      pinEditMode
                        ? isPinnedFav
                          ? "bg-amber-500/15 border-amber-500/60 text-amber-800 dark:text-amber-300"
                          : isOutsideRange
                            ? "bg-muted/20 border-dashed border-border/60 text-muted-foreground opacity-60"
                            : "bg-muted/40 border-border text-foreground"
                        : active
                          ? "bg-primary text-primary-foreground border-primary font-black shadow-sm"
                          : "bg-muted/35 hover:bg-muted border-border/60 text-foreground"
                    }`}
                  >
                    {isPinnedFav && (
                      <Pin
                        className={`w-3 h-3 absolute top-1.5 left-1.5 ${
                          active && !pinEditMode
                            ? "text-amber-300 fill-amber-300"
                            : "text-amber-500 fill-amber-500"
                        }`}
                      />
                    )}
                    {pinEditMode && accessCount > 0 && (
                      <span className="absolute top-1 right-1.5 text-[8.5px] font-mono font-bold opacity-70">
                        {accessCount}x
                      </span>
                    )}
                    {!pinEditMode && item.badge ? (
                      <span
                        className={`absolute top-1 right-1 px-1.5 min-w-[16px] h-4 rounded-full text-[9px] font-black flex items-center justify-center ${
                          active
                            ? "bg-white text-primary"
                            : "bg-rose-600 text-white"
                        }`}
                      >
                        {item.badge}
                      </span>
                    ) : null}
                    <item.icon className="w-5 h-5 mb-1 shrink-0" />
                    <span className="text-[10px] font-bold leading-tight line-clamp-1 w-full">
                      {label}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="pt-1 border-t border-border/60 flex items-center justify-between">
              <span className="text-[10px] text-muted-foreground">
                Precisa ver todas as categorias padrão?
              </span>
              <button
                type="button"
                onClick={() => {
                  setPinEditMode(false);
                  setMobileGridOpen(false);
                  onOpenFullMenu();
                }}
                className="text-[11px] font-bold text-primary flex items-center gap-1"
              >
                <Menu className="w-3.5 h-3.5" />
                <span>Abrir Menu Completo (☰)</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Barra Inferior em 1 Linha (Celular) */}
      <nav
        aria-label="Atalhos rápidos"
        className="md:hidden print:hidden fixed bottom-0 left-0 right-0 z-40 bg-card/95 backdrop-blur-md border-t border-border pl-[max(0.375rem,env(safe-area-inset-left,0px))] pr-[max(0.375rem,env(safe-area-inset-right,0px))] pt-1 pb-[max(0.35rem,env(safe-area-inset-bottom,0px))] flex items-center gap-1 shadow-2xl"
      >
        <div className="flex-1 min-w-0 flex items-center gap-0.5 overflow-x-auto no-scrollbar scroll-fade-x snap-x snap-proximity">
          {visibleItems.map((item) => {
            const canon = canonicalizeRoute(item.href);
            const active = isItemActive(item.href);
            const isPinnedFav = pinnedSet.has(canon);
            const label =
              item.shortLabel || getShortModuleLabel(item.href, item.label);

            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? "page" : undefined}
                className="shrink-0 snap-start min-w-[64px] flex-1 max-w-[92px]"
              >
                <div
                  className={`relative flex flex-col items-center justify-center min-h-[44px] py-1 px-1 rounded-xl transition-all ${
                    active
                      ? "text-primary bg-primary/10 font-black after:content-[''] after:absolute after:top-0 after:inset-x-3 after:border-t-2 after:border-[#C5A059] after:rounded-full"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  <div className="relative">
                    <item.icon className="w-[18px] h-[18px]" aria-hidden="true" />
                    {isPinnedFav && (
                      <span className="w-1.5 h-1.5 rounded-full bg-amber-500 absolute -top-0.5 -left-1.5" />
                    )}
                    {item.badge ? (
                      <span className="absolute -top-1.5 -right-2.5 bg-rose-600 text-white font-black text-[9px] min-w-[15px] h-3.5 px-1 rounded-full flex items-center justify-center shadow-2xs">
                        {typeof item.badge === "number" && item.badge > 9
                          ? "9+"
                          : item.badge}
                      </span>
                    ) : null}
                  </div>
                  <span className="text-[9.5px] mt-0.5 font-bold text-center leading-tight truncate w-full">
                    {label}
                  </span>
                </div>
              </Link>
            );
          })}
        </div>

        {/* Botões fixos à direita: Grade/Config (▲) e Menu Completo (☰) */}
        <div className="flex items-center gap-0.5 shrink-0 pl-1 border-l border-border/70">
          <button
            type="button"
            onClick={() => setMobileGridOpen(true)}
            aria-label="Expandir grade de atalhos e configurar quantidade"
            title="Expandir grade e ajustar botões"
            className={`flex flex-col items-center justify-center min-h-[44px] min-w-[44px] py-1 px-1.5 rounded-xl transition-all ${
              mobileGridOpen
                ? "text-primary bg-primary/10 font-black"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <LayoutGrid className="w-[18px] h-[18px]" aria-hidden="true" />
            <span className="text-[9px] mt-0.5 font-bold leading-tight">
              Grade
            </span>
          </button>

          <button
            type="button"
            onClick={onOpenFullMenu}
            aria-label="Abrir menu completo por categorias"
            title="Menu completo por categorias"
            className={`flex flex-col items-center justify-center min-h-[44px] min-w-[44px] py-1 px-1.5 rounded-xl transition-all ${
              mobileMenuOpen
                ? "text-primary bg-primary/10 font-black"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <Menu className="w-[18px] h-[18px]" aria-hidden="true" />
            <span className="text-[9px] mt-0.5 font-bold leading-tight">
              Menu
            </span>
          </button>
        </div>
      </nav>
    </>
  );
}
