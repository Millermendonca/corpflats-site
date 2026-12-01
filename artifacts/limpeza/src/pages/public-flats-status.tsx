import { useState, useEffect, useMemo, useRef, useId, useCallback } from "react";
import { useRoute } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { CorpFlatsIcon, CorpFlatsWordmark } from "@/components/brand-logo";
import {
  CheckCircle2,
  AlertTriangle,
  Lock,
  Sparkles,
  RefreshCw,
  Search,
  Copy,
  Check,
  Share2,
  Eye,
  Clock,
  Wrench,
  DoorOpen,
  MessageSquareWarning,
  ArrowUpDown,
  ShieldAlert,
  X,
} from "lucide-react";

export type FlatBoardState =
  | "vacant_dirty"
  | "vacant_clean"
  | "cleaning"
  | "caution_checkin_today"
  | "caution_released"
  | "occupied";

export type FlatCanEnterLevel =
  | "yes"
  | "caution_medium"
  | "caution_high"
  | "cleaning"
  | "no";

export interface PublicFlatStatusItem {
  flatId: number;
  flatNumber: string;
  floor: number;
  state: FlatBoardState;
  occupancyGroup: "vacant" | "may_have_guest" | "cleaning" | "occupied";
  canEnter: FlatCanEnterLevel;
  statusBadge: string;
  entryVerdict: string;
  headline: string;
  detail: string;
  cleaningStatus: "clean" | "dirty" | "in_progress";
  cleaningLabel: string;
  hasCheckoutToday: boolean;
  isCheckedOutToday: boolean;
  checkoutTime: string | null;
  hasCheckinToday: boolean;
  isPhysicallyCheckedIn: boolean;
  roomReadyMsgSent: boolean;
  roomReadySentTimeBr: string | null;
  expectedCheckinWindow: string | null;
  serviceInProgress: boolean;
}

export interface PublicFlatsStatusResponse {
  success: boolean;
  readOnly: boolean;
  propertyName: string;
  date: string;
  updatedAt: string;
  updatedAtTimeBr: string;
  summary: {
    total: number;
    canEnterVacant: number;
    vacantClean: number;
    vacantDirty: number;
    cautionMayHaveGuest: number;
    cautionReleased: number;
    cautionCheckinToday: number;
    cleaningNow: number;
    occupiedDoNotEnter: number;
  };
  flats: PublicFlatStatusItem[];
}

type FilterGroup = "all" | "vacant" | "may_have_guest" | "cleaning" | "occupied";
type SortMode = "number" | "service_priority";

const SERVICE_PRIORITY_RANK: Record<FlatBoardState, number> = {
  vacant_dirty: 1, // Melhor momento para serviços (vazio pós-checkout antes de limpar)
  vacant_clean: 2, // Vazio e limpo sem entrada hoje
  cleaning: 3, // Sem hóspede, camareira limpando agora
  caution_checkin_today: 4, // Limpo com entrada hoje (antes da msg de liberação)
  caution_released: 5, // Msg de flat liberado já enviada / horário aberto (pode já ter gente!)
  occupied: 6, // Ocupado confirmado (não entrar)
};

function legacyCopyFallback(text: string): boolean {
  const previousFocus = document.activeElement as HTMLElement | null;
  const field = Object.assign(document.createElement("textarea"), { value: text });
  field.setAttribute("readonly", "");
  field.style.cssText = "position:fixed;inset-block-start:0;opacity:0";
  document.body.append(field);
  field.select();
  try {
    return document.execCommand("copy");
  } finally {
    field.remove();
    previousFocus?.focus({ preventScroll: true });
  }
}

function formatBrDate(isoDate?: string): string {
  if (!isoDate) return "";
  const m = String(isoDate).slice(0, 10).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return isoDate;
  return `${m[3]}/${m[2]}/${m[1]}`;
}

function getCardVisualTheme(item: PublicFlatStatusItem) {
  switch (item.state) {
    case "vacant_dirty":
      return {
        articleBorder: "border-emerald-500/50 bg-slate-900/90 shadow-[0_0_0_1px_rgba(16,185,129,0.12)]",
        badgeClass: "bg-emerald-500/20 text-emerald-300 border-emerald-500/50",
        verdictBg: "bg-emerald-500/15 border-emerald-500/40 text-emerald-200",
        numColor: "text-emerald-300",
        Icon: DoorOpen,
        iconColor: "text-emerald-400",
      };
    case "vacant_clean":
      return {
        articleBorder: "border-emerald-500/40 bg-slate-900/85",
        badgeClass: "bg-emerald-500/15 text-emerald-300 border-emerald-500/40",
        verdictBg: "bg-emerald-500/12 border-emerald-500/35 text-emerald-200",
        numColor: "text-emerald-300",
        Icon: CheckCircle2,
        iconColor: "text-emerald-400",
      };
    case "caution_released":
      return {
        articleBorder:
          "border-amber-500/80 bg-gradient-to-br from-amber-950/45 via-slate-900/95 to-slate-950 shadow-[0_0_18px_rgba(245,158,11,0.16)]",
        badgeClass: "bg-amber-500 text-slate-950 border-amber-400 font-black",
        verdictBg: "bg-amber-500/20 border-amber-400/60 text-amber-100",
        numColor: "text-amber-300",
        Icon: ShieldAlert,
        iconColor: "text-amber-400",
      };
    case "caution_checkin_today":
      return {
        articleBorder: "border-yellow-500/55 bg-gradient-to-br from-yellow-950/30 via-slate-900/95 to-slate-950",
        badgeClass: "bg-yellow-500/20 text-yellow-200 border-yellow-500/50",
        verdictBg: "bg-yellow-500/15 border-yellow-500/45 text-yellow-100",
        numColor: "text-yellow-200",
        Icon: AlertTriangle,
        iconColor: "text-yellow-400",
      };
    case "cleaning":
      return {
        articleBorder: "border-sky-500/55 bg-gradient-to-br from-sky-950/35 via-slate-900/95 to-slate-950",
        badgeClass: "bg-sky-500/20 text-sky-200 border-sky-500/50",
        verdictBg: "bg-sky-500/15 border-sky-500/45 text-sky-100",
        numColor: "text-sky-300",
        Icon: Sparkles,
        iconColor: "text-sky-400",
      };
    case "occupied":
    default:
      return {
        articleBorder: "border-rose-500/55 bg-gradient-to-br from-rose-950/35 via-slate-900/95 to-slate-950",
        badgeClass: "bg-rose-500/20 text-rose-200 border-rose-500/50",
        verdictBg: "bg-rose-500/15 border-rose-500/45 text-rose-100",
        numColor: "text-rose-300",
        Icon: Lock,
        iconColor: "text-rose-400",
      };
  }
}

export default function PublicFlatsStatus({ params: propsParams }: { params?: { token?: string } }) {
  const [, matchStatusToken] = useRoute("/status-flats/:token");
  const [, matchOcupacaoToken] = useRoute("/ocupacao-flats/:token");
  const [, matchMapaToken] = useRoute("/mapa-status/:token");
  const token =
    propsParams?.token ||
    matchStatusToken?.token ||
    matchOcupacaoToken?.token ||
    matchMapaToken?.token ||
    "";

  const searchInputId = useId();
  const shareUrlId = useId();

  const [activeFilter, setActiveFilter] = useState<FilterGroup>("all");
  const [sortMode, setSortMode] = useState<SortMode>("number");
  const [searchQuery, setSearchQuery] = useState("");
  const [showGuide, setShowGuide] = useState(true);

  // Estado acessível do botão de copiar (seguindo modern-web-guidance copy-button)
  const copyBtnRef = useRef<HTMLButtonElement | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastAnnouncementRef = useRef<string>("");
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">("idle");
  const [copyStatusText, setCopyStatusText] = useState<string>("");

  const shareableUrl = useMemo(() => {
    if (typeof window === "undefined") return "https://corpflats.com.br/status-flats";
    const origin = window.location.origin;
    return token ? `${origin}/status-flats/${token}` : `${origin}/status-flats`;
  }, [token]);

  useEffect(() => {
    const prevTitle = document.title;
    document.title = "Status dos Flats ao Vivo (Somente Leitura) | CorpFlats";
    return () => {
      document.title = prevTitle;
    };
  }, []);

  const reportCopyOutcome = useCallback((ok: boolean) => {
    if (copyTimerRef.current) {
      clearTimeout(copyTimerRef.current);
    }
    let message = ok ? "Link copiado" : "Falha ao copiar";
    if (message === lastAnnouncementRef.current) {
      message += "\u00A0";
    }
    lastAnnouncementRef.current = message;
    setCopyStatusText("");
    setCopyState(ok ? "copied" : "failed");
    requestAnimationFrame(() => {
      setCopyStatusText(message);
    });
    copyTimerRef.current = setTimeout(() => {
      setCopyState("idle");
      setCopyStatusText("");
    }, 2200);
  }, []);

  const performCopy = useCallback(
    async (targetEl?: HTMLElement | null) => {
      const rawText = targetEl ? targetEl.innerText.trim() : shareableUrl;
      const text = rawText || shareableUrl;
      if (!text) return;
      try {
        await navigator.clipboard.writeText(text);
        reportCopyOutcome(true);
      } catch {
        if (legacyCopyFallback(text)) {
          reportCopyOutcome(true);
        } else {
          reportCopyOutcome(false);
        }
      }
    },
    [shareableUrl, reportCopyOutcome]
  );

  // Suporte progressivo a Invoker Commands (`command="--copy"`) + fallback de clique sem duplicar disparo
  useEffect(() => {
    const supportsInvokerCommands = typeof window !== "undefined" && "CommandEvent" in window;
    if (supportsInvokerCommands) {
      const onCommand = (event: any) => {
        if (event.source !== copyBtnRef.current) return;
        if (typeof event.command === "string" && event.command.startsWith("--copy")) {
          performCopy(event.target as HTMLElement);
        }
      };
      document.addEventListener("command", onCommand, true);
      return () => {
        document.removeEventListener("command", onCommand, true);
      };
    }

    const onClickFallback = (event: MouseEvent) => {
      if (event.defaultPrevented) return;
      const targetNode = event.target as Element | null;
      const btn = targetNode?.closest?.('button[command^="--copy"]');
      if (!btn || btn !== copyBtnRef.current) return;
      const targetId = btn.getAttribute("commandfor");
      const targetEl = targetId ? document.getElementById(targetId) : null;
      performCopy(targetEl);
    };
    document.addEventListener("click", onClickFallback);
    return () => {
      document.removeEventListener("click", onClickFallback);
    };
  }, [performCopy]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  const { data, isLoading, isError, error, refetch, isFetching } = useQuery<PublicFlatsStatusResponse>({
    queryKey: ["public-readonly-flats-status", token],
    queryFn: async () => {
      const endpoint = token ? `/api/public/flats-status/${encodeURIComponent(token)}` : "/api/public/flats-status";
      const res = await fetch(endpoint, { cache: "no-store", credentials: "include" });
      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        const errObj = new Error(errJson.error || "Não foi possível carregar o status dos flats.") as Error & { status?: number };
        errObj.status = res.status;
        throw errObj;
      }
      return res.json();
    },
    retry: (failureCount, err: any) => {
      if (err?.status === 403 || err?.status === 401) return false;
      return failureCount < 2;
    },
    refetchInterval: (query) => {
      const err: any = query.state.error;
      if (err?.status === 403 || err?.status === 401) return false;
      return 10000;
    },
    refetchOnWindowFocus: true,
  });

  const summary = data?.summary || {
    total: 19,
    canEnterVacant: 0,
    vacantClean: 0,
    vacantDirty: 0,
    cautionMayHaveGuest: 0,
    cautionReleased: 0,
    cautionCheckinToday: 0,
    cleaningNow: 0,
    occupiedDoNotEnter: 0,
  };

  const filteredAndSortedFlats = useMemo(() => {
    const list = Array.isArray(data?.flats) ? [...data.flats] : [];
    const q = searchQuery.trim().toLowerCase();

    const filtered = list.filter((item) => {
      if (activeFilter !== "all" && item.occupancyGroup !== activeFilter) {
        return false;
      }
      if (!q) return true;
      return (
        item.flatNumber.toLowerCase().includes(q) ||
        `${item.floor}`.includes(q) ||
        `${item.floor}º`.includes(q) ||
        item.headline.toLowerCase().includes(q) ||
        item.statusBadge.toLowerCase().includes(q)
      );
    });

    if (sortMode === "service_priority") {
      filtered.sort((a, b) => {
        const rDiff = SERVICE_PRIORITY_RANK[a.state] - SERVICE_PRIORITY_RANK[b.state];
        if (rDiff !== 0) return rDiff;
        return Number(a.flatNumber) - Number(b.flatNumber);
      });
    } else {
      filtered.sort((a, b) => Number(a.flatNumber) - Number(b.flatNumber));
    }

    return filtered;
  }, [data?.flats, activeFilter, searchQuery, sortMode]);

  const whatsappShareHref = useMemo(() => {
    const msg = `🏢 *Status dos Flats ao Vivo (Somente Visualização) — CorpFlats*\nConsulte antes de entrar em cada flat se está vazio, em limpeza, ocupado ou liberado para hóspede hoje:\n${shareableUrl}`;
    return `https://wa.me/?text=${encodeURIComponent(msg)}`;
  }, [shareableUrl]);

  const filterOptions: Array<{
    id: FilterGroup;
    label: string;
    sublabel: string;
    count: number;
    activeClass: string;
    idleClass: string;
    dotClass: string;
  }> = [
    {
      id: "all",
      label: "Todos os Flats",
      sublabel: "Visão completa",
      count: summary.total,
      activeClass: "border-slate-300 bg-slate-800/95 shadow-[0_0_0_1px_rgba(226,232,240,0.35)]",
      idleClass: "border-slate-800 bg-slate-900/75 hover:border-slate-700",
      dotClass: "bg-slate-300",
    },
    {
      id: "vacant",
      label: "Vazios • Pode Entrar",
      sublabel: `${summary.vacantDirty} pós-checkout • ${summary.vacantClean} limpos`,
      count: summary.canEnterVacant,
      activeClass: "border-emerald-400 bg-emerald-950/60 shadow-[0_0_0_1px_rgba(52,211,153,0.4)]",
      idleClass: "border-emerald-900/60 bg-slate-900/75 hover:border-emerald-700/70",
      dotClass: "bg-emerald-400",
    },
    {
      id: "may_have_guest",
      label: "Cuidado • Pode Ter Gente",
      sublabel: `${summary.cautionReleased} já liberados • ${summary.cautionCheckinToday} entram hoje`,
      count: summary.cautionMayHaveGuest,
      activeClass: "border-amber-400 bg-amber-950/60 shadow-[0_0_0_1px_rgba(251,191,36,0.45)]",
      idleClass: "border-amber-900/60 bg-slate-900/75 hover:border-amber-700/70",
      dotClass: "bg-amber-400",
    },
    {
      id: "cleaning",
      label: "Em Limpeza Agora",
      sublabel: "Camareira no flat",
      count: summary.cleaningNow,
      activeClass: "border-sky-400 bg-sky-950/60 shadow-[0_0_0_1px_rgba(56,189,248,0.4)]",
      idleClass: "border-sky-900/60 bg-slate-900/75 hover:border-sky-700/70",
      dotClass: "bg-sky-400",
    },
    {
      id: "occupied",
      label: "Ocupados • Não Entrar",
      sublabel: "Hóspede no flat",
      count: summary.occupiedDoNotEnter,
      activeClass: "border-rose-400 bg-rose-950/60 shadow-[0_0_0_1px_rgba(251,113,133,0.4)]",
      idleClass: "border-rose-900/60 bg-slate-900/75 hover:border-rose-700/70",
      dotClass: "bg-rose-400",
    },
  ];

  return (
    <div className="min-h-dvh bg-slate-950 text-slate-100 flex flex-col font-sans">
      {/* Skip Link Acessível */}
      <a
        href="#titulo-status-flats"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:px-4 focus:py-2 focus:rounded-xl focus:bg-amber-400 focus:text-slate-950 focus:font-bold"
      >
        Pular para o mapa de status dos flats
      </a>

      {/* Cabeçalho Somente Leitura */}
      <header className="sticky top-0 z-30 border-b border-slate-800/90 bg-slate-950/95 backdrop-blur-md">
        <div className="max-w-7xl mx-auto px-3.5 sm:px-6 py-3 flex flex-col md:flex-row md:items-center md:justify-between gap-3">
          <div className="flex items-start sm:items-center gap-3 min-w-0">
            <CorpFlatsIcon className="w-10 h-10 shrink-0" />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1
                  id="titulo-status-flats"
                  tabIndex={-1}
                  className="text-[clamp(1.05rem,0.95rem+0.6vw,1.35rem)] font-black tracking-tight text-white flex items-center gap-1.5 outline-none"
                >
                  <CorpFlatsWordmark className="text-base sm:text-lg text-white" />
                  <span className="text-[#C5A059]" aria-hidden="true">•</span>
                  <span>Status dos Flats</span>
                </h1>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-700 bg-slate-900 px-2.5 py-0.5 text-[11px] font-semibold text-slate-300">
                  <Eye className="w-3.5 h-3.5 text-amber-400" aria-hidden="true" />
                  Somente Visualização
                </span>
              </div>
              <p className="text-xs text-slate-400 mt-0.5">
                Consulta rápida de ocupação para entrada de serviços • Nenhuma alteração é permitida nesta tela
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between md:justify-end gap-2">
            {/* Indicador de atualização em tempo real */}
            <div className="flex items-center gap-2 rounded-xl border border-slate-800 bg-slate-900/90 px-3 py-1.5 text-xs text-slate-300">
              <span
                className="w-2 h-2 rounded-full bg-emerald-400 motion-safe:animate-pulse shrink-0"
                aria-hidden="true"
              />
              <span>
                {data?.updatedAtTimeBr
                  ? `Ao vivo • ${data.updatedAtTimeBr}`
                  : "Conectando..."}
                {data?.date ? ` (${formatBrDate(data.date)})` : ""}
              </span>
            </div>

            <button
              type="button"
              onClick={() => refetch()}
              className="min-h-[36px] min-w-[36px] px-3 py-1.5 rounded-xl border border-slate-700 bg-slate-900 hover:bg-slate-800 text-xs font-semibold text-slate-200 inline-flex items-center gap-1.5 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${isFetching ? "motion-safe:animate-spin text-amber-400" : "text-slate-300"}`}
                aria-hidden="true"
              />
              <span>Atualizar</span>
            </button>

            {/* Copy Button com Invoker Commands + Live Region irmão (modern-web-guidance: copy-button) */}
            <span id={shareUrlId} className="sr-only">
              {shareableUrl}
            </span>
            <span className="relative inline-flex items-center">
              <button
                ref={copyBtnRef}
                type="button"
                {...({ command: "--copy", commandfor: shareUrlId } as any)}
                data-copied={copyState === "copied" ? "" : undefined}
                data-failed={copyState === "failed" ? "" : undefined}
                className="min-h-[36px] min-w-[36px] px-3 py-1.5 rounded-xl border border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/20 text-xs font-bold text-amber-300 inline-flex items-center gap-1.5 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400"
              >
                {copyState === "copied" ? (
                  <Check className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
                ) : (
                  <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                )}
                <span>Copiar Link</span>
              </button>
              <span
                role="status"
                className={`pointer-events-none absolute -bottom-8 right-0 z-40 whitespace-nowrap rounded-lg border px-2.5 py-1 text-[11px] font-bold shadow-lg transition-opacity duration-150 ${
                  copyState === "copied"
                    ? "opacity-100 border-emerald-500/50 bg-emerald-950 text-emerald-200"
                    : copyState === "failed"
                      ? "opacity-100 border-rose-500/50 bg-rose-950 text-rose-200"
                      : "opacity-0 border-transparent bg-slate-900 text-slate-200"
                }`}
              >
                {copyStatusText}
              </span>
            </span>

            <a
              href={whatsappShareHref}
              target="_blank"
              rel="noreferrer"
              className="min-h-[36px] min-w-[36px] px-3 py-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/15 hover:bg-emerald-500/25 text-xs font-bold text-emerald-300 inline-flex items-center gap-1.5 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400"
            >
              <Share2 className="w-3.5 h-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Enviar no WhatsApp</span>
              <span className="sm:hidden">WhatsApp</span>
            </a>
          </div>
        </div>
      </header>

      {/* Conteúdo Principal */}
      <main id="main-flats-status" className="flex-1 max-w-7xl w-full mx-auto px-3.5 sm:px-6 py-4 sm:py-6 space-y-4 sm:space-y-5">
        {/* Guia Rápido de Segurança antes de entrar no Flat */}
        {showGuide ? (
          <div className="rounded-2xl border border-amber-500/35 bg-slate-900/90 p-3.5 sm:p-4 shadow-sm">
            <div className="flex items-start justify-between gap-3 mb-2.5">
              <div className="flex items-center gap-2">
                <MessageSquareWarning className="w-4 h-4 text-amber-400 shrink-0" aria-hidden="true" />
                <h2 className="text-xs sm:text-sm font-black uppercase tracking-wide text-amber-300">
                  Importante antes de entrar em qualquer flat
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                aria-label="Ocultar orientações de entrada"
                className="min-h-[28px] min-w-[28px] p-1 rounded-lg text-slate-400 hover:text-slate-200 hover:bg-slate-800 inline-flex items-center justify-center focus-visible:outline-2 focus-visible:outline-amber-400"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
              <div className="rounded-xl border border-emerald-500/30 bg-emerald-950/25 p-2.5">
                <p className="font-bold text-emerald-300 flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  Verde • Vazio (Pode Entrar)
                </p>
                <p className="text-slate-300 mt-1 leading-relaxed">
                  Flat sem hóspede (inclui check-out já feito aguardando limpeza ou limpo sem entrada hoje). Se já estiver limpo, cuidado para não sujar.
                </p>
              </div>

              <div className="rounded-xl border border-amber-500/45 bg-amber-950/30 p-2.5">
                <p className="font-bold text-amber-300 flex items-center gap-1.5">
                  <ShieldAlert className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  Laranja/Amarelo • Pode Ter Gente!
                </p>
                <p className="text-slate-200 mt-1 leading-relaxed">
                  Hóspede entra hoje e o flat já está limpo / com msg de liberado enviada. Muitos <strong>não clicam no link</strong> ao entrar — <strong>bata na porta e confirme na portaria!</strong>
                </p>
              </div>

              <div className="rounded-xl border border-sky-500/35 bg-sky-950/25 p-2.5">
                <p className="font-bold text-sky-300 flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  Azul • Em Limpeza Agora
                </p>
                <p className="text-slate-300 mt-1 leading-relaxed">
                  Sem hóspede no quarto, porém a camareira está fazendo a faxina neste momento. Combine antes de entrar.
                </p>
              </div>

              <div className="rounded-xl border border-rose-500/35 bg-rose-950/25 p-2.5">
                <p className="font-bold text-rose-300 flex items-center gap-1.5">
                  <Lock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  Vermelho • Ocupado (Não Entrar)
                </p>
                <p className="text-slate-300 mt-1 leading-relaxed">
                  Hóspede hospedado, aguardando check-out de hoje ou check-in já confirmado. Não entre no flat.
                </p>
              </div>
            </div>
          </div>
        ) : (
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => setShowGuide(true)}
              className="min-h-[32px] px-3 py-1 rounded-xl border border-amber-500/35 bg-amber-950/25 text-xs font-semibold text-amber-300 hover:bg-amber-950/40 inline-flex items-center gap-1.5"
            >
              <MessageSquareWarning className="w-3.5 h-3.5" aria-hidden="true" />
              Mostrar legenda e regras de entrada
            </button>
          </div>
        )}

        {/* Placar de Resumo / Filtros Rápidos (Sem mudança de border-width ou font-weight para evitar layout shift) */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5" role="group" aria-label="Filtrar flats por situação de entrada">
          {filterOptions.map((opt) => {
            const isSelected = activeFilter === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                aria-pressed={isSelected}
                onClick={() => setActiveFilter(opt.id)}
                className={`text-left rounded-2xl border-2 p-3 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400 ${
                  isSelected ? opt.activeClass : opt.idleClass
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-200">
                    <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${opt.dotClass}`} aria-hidden="true" />
                    <span className=" leading-tight">{opt.label}</span>
                  </span>
                  <span className="text-xl sm:text-2xl font-black font-mono text-white shrink-0">
                    {opt.count}
                  </span>
                </div>
                <p className="text-[11px] text-slate-400 mt-1 truncate">{opt.sublabel}</p>
              </button>
            );
          })}
        </div>

        {/* Barra de Busca e Ordenação */}
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5 bg-slate-900/75 border border-slate-800 rounded-2xl p-2.5 sm:p-3">
          <div className="flex-1 flex items-center gap-2 min-w-0">
            <label htmlFor={searchInputId} className="sr-only">
              Buscar flat por número ou andar
            </label>
            <div className="relative flex-1">
              <Search
                className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                id={searchInputId}
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Buscar número do flat (ex: 113, 605, 1304) ou andar..."
                className="w-full min-h-[38px] pl-9 pr-8 py-1.5 rounded-xl bg-slate-950 border border-slate-800 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-amber-400"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery("")}
                  aria-label="Limpar busca"
                  className="min-h-[28px] min-w-[28px] absolute right-1.5 top-1/2 -translate-y-1/2 rounded-lg text-slate-400 hover:text-white inline-flex items-center justify-center"
                >
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              )}
            </div>
          </div>

          <div className="flex items-center justify-between sm:justify-end gap-2">
            <span className="text-xs text-slate-400">
              Exibindo <strong className="text-white">{filteredAndSortedFlats.length}</strong> de {summary.total} flats
            </span>
            <button
              type="button"
              onClick={() => setSortMode((m) => (m === "number" ? "service_priority" : "number"))}
              className="min-h-[38px] px-3 py-1.5 rounded-xl border border-slate-700 bg-slate-950 hover:bg-slate-800 text-xs font-bold text-slate-200 inline-flex items-center gap-1.5 transition-colors focus-visible:outline-2 focus-visible:outline-amber-400"
            >
              <ArrowUpDown className="w-3.5 h-3.5 text-amber-400 shrink-0" aria-hidden="true" />
              <span>
                {sortMode === "number" ? "Ordem: Nº do Flat" : "Ordem: Vazios Primeiro"}
              </span>
            </button>
          </div>
        </div>

        {/* Estado de Carregamento / Erro */}
        {isLoading ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3.5" aria-busy="true">
            {Array.from({ length: 8 }).map((_, idx) => (
              <div
                key={idx}
                className="h-48 rounded-2xl border border-slate-800 bg-slate-900/60 motion-safe:animate-pulse"
              />
            ))}
          </div>
        ) : isError ? (
          <div
            role="alert"
            className="rounded-2xl border border-rose-500/60 bg-rose-950/40 p-6 text-center space-y-3"
          >
            <AlertTriangle className="w-8 h-8 text-rose-400 mx-auto" aria-hidden="true" />
            <h2 className="text-base font-bold text-rose-200">
              Não foi possível carregar o status dos flats agora
            </h2>
            <p className="text-xs text-rose-300/90 max-w-md mx-auto">
              {(error as any)?.message || "Verifique sua conexão com a internet e toque em tentar novamente."}
            </p>
            <button
              type="button"
              onClick={() => refetch()}
              className="min-h-[40px] px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold inline-flex items-center gap-2"
            >
              <RefreshCw className="w-4 h-4" aria-hidden="true" />
              Tentar novamente
            </button>
          </div>
        ) : filteredAndSortedFlats.length === 0 ? (
          <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-8 text-center space-y-2">
            <p className="text-sm font-bold text-slate-200">
              Nenhum flat encontrado para este filtro.
            </p>
            <button
              type="button"
              onClick={() => {
                setActiveFilter("all");
                setSearchQuery("");
              }}
              className="min-h-[36px] px-3.5 py-1.5 rounded-xl border border-slate-700 bg-slate-800 text-xs font-semibold text-amber-300 hover:bg-slate-700"
            >
              Mostrar todos os {summary.total} flats
            </button>
          </div>
        ) : (
          /* Grade Semântica de Cards (<article> conforme modern-web-guidance: card) */
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3.5">
            {filteredAndSortedFlats.map((flat) => {
              const theme = getCardVisualTheme(flat);
              const StatusIcon = theme.Icon;

              return (
                <article
                  key={flat.flatId || flat.flatNumber}
                  style={{ containerType: "inline-size" }}
                  className={`rounded-2xl border-2 p-4 flex flex-col justify-between gap-3 transition-colors ${theme.articleBorder}`}
                >
                  {/* Header do Card: Número do Flat + Andar + Pílula Principal */}
                  <header className="flex items-start justify-between gap-2">
                    <div>
                      <h2 className={`text-2xl font-black tracking-tight leading-none font-mono ${theme.numColor}`}>
                        Flat {flat.flatNumber}
                      </h2>
                      <p className="text-[11px] font-medium text-slate-400 mt-1">
                        {flat.floor}º andar • Soho Residence
                      </p>
                    </div>
                    <span
                      className={`inline-flex items-center gap-1 rounded-xl border px-2.5 py-1 text-[11px] font-extrabold uppercase tracking-wide shrink-0 ${theme.badgeClass}`}
                    >
                      <StatusIcon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      {flat.statusBadge}
                    </span>
                  </header>

                  {/* Corpo Único do Card (1 div agrupando veredito + explicação + indicadores) */}
                  <div className="space-y-2.5">
                    {/* Faixa de Decisão Rápida de Entrada */}
                    <div className={`rounded-xl border px-3 py-2 flex items-center gap-2 ${theme.verdictBg}`}>
                      <StatusIcon className={`w-4 h-4 shrink-0 ${theme.iconColor}`} aria-hidden="true" />
                      <span className="text-xs font-black uppercase tracking-wide leading-snug">
                        {flat.entryVerdict}
                      </span>
                    </div>

                    {/* Resumo e Orientação Operacional */}
                    <div className="space-y-1">
                      <p className="text-xs font-bold text-white leading-snug">
                        {flat.headline}
                      </p>
                      <p className="text-xs text-slate-300 leading-relaxed">
                        {flat.detail}
                      </p>
                    </div>

                    {/* Pílulas de Detalhes Operacionais (Limpeza, Check-out, Check-in / Msg Liberado) */}
                    <div className="pt-2 border-t border-slate-800/80 flex flex-wrap gap-1.5 text-[11px]">
                      {/* Status da Limpeza */}
                      <span
                        className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 font-semibold ${
                          flat.cleaningStatus === "clean"
                            ? "border-emerald-800/70 bg-emerald-950/40 text-emerald-300"
                            : flat.cleaningStatus === "in_progress"
                              ? "border-sky-700/70 bg-sky-950/50 text-sky-200"
                              : "border-amber-800/70 bg-amber-950/35 text-amber-200"
                        }`}
                      >
                        <Sparkles className="w-3 h-3 shrink-0" aria-hidden="true" />
                        {flat.cleaningLabel}
                      </span>

                      {/* Status do Check-out de Hoje */}
                      {flat.hasCheckoutToday && (
                        <span
                          className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 font-semibold ${
                            flat.isCheckedOutToday
                              ? "border-emerald-800/70 bg-emerald-950/40 text-emerald-300"
                              : "border-rose-700/70 bg-rose-950/50 text-rose-200"
                          }`}
                        >
                          <Clock className="w-3 h-3 shrink-0" aria-hidden="true" />
                          {flat.isCheckedOutToday
                            ? "Check-out hoje já feito"
                            : `Saída pendente (${flat.checkoutTime || "12:00"})`}
                        </span>
                      )}

                      {/* Status do Check-in de Hoje e Mensagem de Flat Liberado */}
                      {flat.hasCheckinToday ? (
                        flat.isPhysicallyCheckedIn ? (
                          <span className="inline-flex items-center gap-1 rounded-lg border border-rose-700/80 bg-rose-950/60 px-2 py-0.5 font-bold text-rose-200">
                            <Lock className="w-3 h-3 shrink-0" aria-hidden="true" />
                            Entrada confirmada hoje
                          </span>
                        ) : flat.roomReadyMsgSent ? (
                          <span className="inline-flex items-center gap-1 rounded-lg border border-amber-500/70 bg-amber-500/20 px-2 py-0.5 font-bold text-amber-200">
                            <AlertTriangle className="w-3 h-3 shrink-0 text-amber-300" aria-hidden="true" />
                            Msg &ldquo;Flat Liberado&rdquo; enviada
                            {flat.roomReadySentTimeBr ? ` (${flat.roomReadySentTimeBr})` : ""}
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-lg border border-yellow-600/60 bg-yellow-950/45 px-2 py-0.5 font-semibold text-yellow-200">
                            <Clock className="w-3 h-3 shrink-0" aria-hidden="true" />
                            Entra hoje ({flat.expectedCheckinWindow || "14:00"}) • Sem msg liberado ainda
                          </span>
                        )
                      ) : (
                        flat.occupancyGroup !== "occupied" && (
                          <span className="inline-flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-900/90 px-2 py-0.5 font-medium text-slate-400">
                            Sem entrada hoje
                          </span>
                        )
                      )}

                      {/* Alerta informativo caso já haja serviço em execução no flat */}
                      {flat.serviceInProgress && (
                        <span className="inline-flex items-center gap-1 rounded-lg border border-purple-500/60 bg-purple-950/50 px-2 py-0.5 font-semibold text-purple-200">
                          <Wrench className="w-3 h-3 shrink-0" aria-hidden="true" />
                          Serviço em andamento no flat
                        </span>
                      )}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </main>

      {/* Rodapé Informativo */}
      <footer className="border-t border-slate-900 bg-slate-950 py-4 px-4 text-center text-[11px] text-slate-500">
        CorpFlats • Edifício Soho Residence • Painel de Consulta Somente Leitura (atualizado automaticamente a cada 10 segundos)
      </footer>
    </div>
  );
}
