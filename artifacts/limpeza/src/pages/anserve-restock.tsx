import React, { useState, useEffect, useMemo, useRef } from "react";
import { Shell } from "@/components/layout";
import { MinibarEcosystemNav } from "@/components/minibar-ecosystem-nav";
import { useGetMe, getGetMeQueryKey } from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import {
  Package,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  Search,
  Camera,
  Plus,
  Minus,
  Calendar,
  User,
  Users,
  Check,
  X,
  Clock,
  ChevronDown,
  ChevronUp,
  Volume2,
  Radio,
  BellRing,
  BellOff,
  Ban,
  RotateCcw,
  Maximize2,
  Minimize2,
  Lock,
  ShieldCheck,
  Smartphone,
  Download,
  LogOut,
  ArrowUpDown,
  Eye,
  Gift,
  History,
  Wrench,
  Pencil
} from "lucide-react";
import { MinibarRetroactiveLaunchDialog } from "@/components/minibar/minibar-retroactive-launch-dialog";
import {
  testVoiceAnnouncement,
  unlockSpeechAudio,
  syncAndRecoverCheckouts,
  isRadioModeEnabled,
  setRadioModeEnabled,
  startRestockerRadioKeepAlive
} from "@/lib/restocker-voice-notifications";
import {
  getPushPermissionState,
  requestPushPermission,
  syncWebPushSubscription
} from "@/lib/push-notifications";
import { Card, CardHeader, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter
} from "@/components/ui/dialog";

export interface DailyLaunchGroup {
  date?: string;
  dateYmd: string;
  dateBr: string;
  items: Array<{
    itemKey?: string;
    orderId: string;
    launchDateYmd: string;
    launchDateBr: string;
    productId: string;
    productName: string;
    quantity: number;
    paidQuantity?: number;
    remainingQuantity?: number;
    unitPrice: number;
    totalPrice: number;
    nominalValue?: number;
    isCourtesy?: boolean;
    isInternalAdjustment?: boolean;
    supplierOrigin?: string;
    paymentStatus: string;
    launchedByName?: string;
  }>;
  totalDayAmount: number;
  pendingDayAmount: number;
}

export interface CheckoutSummaryData {
  todayStr: string;
  doneCount: number;
  pendingCount: number;
  totalTodayCheckouts: number;
  doneCheckouts: Array<{
    flatNumber: string;
    guestName: string;
    checkoutTime: string;
    reservationCode: string;
  }>;
  pendingCheckouts: Array<{
    flatNumber: string;
    guestName: string;
    scheduledTime?: string;
    reservationCode: string;
  }>;
}

export interface ConsumedCourtesyItem {
  productId: string;
  productName: string;
  quantity: number;
  unitPrice: number;
  totalPrice: number;
  isCourtesy: boolean;
  supplierOrigin?: string;
}

export interface FlatStatusItem {
  flatNumber: string;
  colName?: string;
  status: "checkout_hoje" | "entrada_hoje" | "ocupado" | "livre";
  scheduledCheckinTime?: string | null;
  isCheckedOut?: boolean;
  checkoutTime?: string;
  hasCheckinToday?: boolean;
  incomingChannel?: string | null;
  isDirect10hCheckinToday?: boolean;
  isFlatCleanToday?: boolean;
  cleanCompletedAt?: string | null;
  isCleanAwaitingMinibarForCheckin?: boolean;
  isPriorityCheckinToday?: boolean;
  priorityReason?: string | null;
  isRoomTransferOut?: boolean;
  transferredToFlatNumber?: string | null;
  activeReservationCode?: string | null;
  previousCheckoutInspectedToday?: {
    reservationCode: string;
    guestName: string;
    checkoutTime?: string | null;
    inspectedAt?: string | null;
    inspectorName?: string;
  } | null;
  nextCheckinTodayReservation?: {
    code: string;
    guestName: string;
    scheduledCheckinTime?: string;
    channel?: string | null;
    isDirect10h?: boolean;
    isPriority?: boolean;
    earlyCheckinAuthorized?: boolean;
    priorityReason?: string | null;
  } | null;
  lastDepartedReservation?: {
    id?: number | string;
    code: string;
    guestName: string;
    checkIn?: string;
    checkOut?: string;
    checkOutBr?: string;
    totalLaunchedAmount?: number;
    pendingBalance?: number;
    hadPriorConsumptionWhatsapp?: boolean;
    hasFinalCheckoutInspection?: boolean;
    dailyLaunches?: DailyLaunchGroup[];
    consumedCourtesyItems?: ConsumedCourtesyItem[];
    welcomeKitSummary?: {
      waterCupsConsumed: number;
      peanutsConsumed: number;
      totalCourtesyValue: number;
    };
  } | null;
  linkedCorrectionToday?: boolean;
  guestDoNotDisturb?: boolean;
  guestDoNotDisturbMode?: "today" | "stay" | null;
  guestDoNotDisturbScope?: "all" | "anserve_only" | null;
  guestDoNotDisturbUpdatedAt?: string | null;
  todaySkipStatus?: "nq" | "np" | null;
  todaySkipInspection?: {
    id: string;
    status: "nq" | "np";
    inspectorName?: string;
    inspectedAt?: string;
    notes?: string;
  } | null;
  hasRealInspectionToday?: boolean;
  currentReservation?: {
    code: string;
    guestName: string;
    numGuests?: number;
    checkIn?: string;
    checkOut?: string;
    checkinTime?: string;
    phone?: string;
    isCheckedOut?: boolean;
    checkoutTime?: string;
  } | null;
  declaredAmount: number;
  totalLaunchedAmount?: number;
  totalPaidAmount?: number;
  pendingBalance?: number;
  hadPriorConsumptionWhatsapp?: boolean;
  dailyLaunches?: DailyLaunchGroup[];
  consumedCourtesyItems?: ConsumedCourtesyItem[];
  welcomeKitSummary?: {
    waterCupsConsumed: number;
    peanutsConsumed: number;
    totalCourtesyValue: number;
  };
  internalWelcomeKitToday?: {
    waterCups: number;
    mendoratoPeanuts: number;
  } | null;
  declaredItemsByProduct?: Record<string, number>;
  lastInspection?: {
    id: string;
    inspectedAt: string;
    launchDate?: string;
    launchDateBr?: string;
    inspectorName?: string;
    status: string;
    unoccupiedLaunchMode?: "internal_adjustment" | "link_last_reservation" | null;
    isDailyLaunch?: boolean;
    discrepancyTotalAmount?: number;
    internalAdjustmentTotalAmount?: number;
    notes?: string;
  } | null;
  defaultStock?: Array<{ productId: string; quantity: number }> | Record<string, number>;
}

export type RestockerSortMode = "prioridade" | "menor_maior" | "maior_menor";
export type UnoccupiedLaunchMode = "internal_adjustment" | "link_last_reservation";

export interface MinibarProduct {
  id: string;
  name: string;
  category: string;
  price: number;
  cost?: number;
  isCourtesy?: boolean;
  imageUrl?: string;
  defaultQuantity?: number;
}

const ANSERVE_TOKEN_KEY = "corpflats_anserve_token";
const ANSERVE_SHIFT_DATE_KEY = "corpflats_anserve_shift_date";
const ANSERVE_SHIFT_STARTED_AT_KEY = "corpflats_anserve_shift_started_at";
const ANSERVE_KIOSK_MODE_KEY = "corpflats_anserve_kiosk_mode";
const ANSERVE_SORT_MODE_KEY = "corpflats_anserve_sort_mode";

function getTodayYmdBr(): string {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Sao_Paulo",
      year: "numeric",
      month: "2-digit",
      day: "2-digit"
    }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

function getCurrentTimeBr(): string {
  try {
    return new Intl.DateTimeFormat("pt-BR", {
      timeZone: "America/Sao_Paulo",
      hour: "2-digit",
      minute: "2-digit"
    }).format(new Date());
  } catch {
    return new Date().toTimeString().slice(0, 5);
  }
}

function isStandaloneDisplayMode(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return Boolean(
      window.matchMedia?.("(display-mode: fullscreen)")?.matches ||
      window.matchMedia?.("(display-mode: standalone)")?.matches ||
      (window.navigator as any)?.standalone
    );
  } catch {
    return false;
  }
}

function formatYmdToBr(ymd: string): string {
  const m = String(ymd || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return ymd;
  return `${m[3]}/${m[2]}/${m[1]}`;
}

export default function AnserveRestockPage() {
  const { data: user, isLoading: authLoading } = useGetMe();
  const queryClient = useQueryClient();
  const { toast } = useToast();

  // Data atual reativa (fuso Brasília) para expiração automática na virada do dia / início de turno
  const [todayYmd, setTodayYmd] = useState<string>(() => getTodayYmdBr());

  // Modo Aparelho Dedicado / Quiosque (?kiosk=1, PWA standalone ou ativado no dispositivo)
  const [isKioskMode, setIsKioskMode] = useState<boolean>(() => {
    if (typeof window === "undefined") return false;
    try {
      const sp = new URLSearchParams(window.location.search);
      if (sp.get("kiosk") === "0") {
        localStorage.removeItem(ANSERVE_KIOSK_MODE_KEY);
        return false;
      }
      if (sp.get("kiosk") === "1" || sp.get("dedicated") === "1") {
        localStorage.setItem(ANSERVE_KIOSK_MODE_KEY, "true");
        return true;
      }
      if (localStorage.getItem(ANSERVE_KIOSK_MODE_KEY) === "true") {
        return true;
      }
      return isStandaloneDisplayMode();
    } catch {
      return false;
    }
  });

  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [kioskModalOpen, setKioskModalOpen] = useState<boolean>(false);
  const [kioskGuideOsTab, setKioskGuideOsTab] = useState<"android" | "ios">("android");
  const [deferredInstallPrompt, setDeferredInstallPrompt] = useState<any>(null);

  const [shiftExpiredBanner, setShiftExpiredBanner] = useState<boolean>(() => {
    if (typeof window === "undefined") return false;
    try {
      const sp = new URLSearchParams(window.location.search);
      if (sp.get("token")) return false;
      const existingToken = localStorage.getItem(ANSERVE_TOKEN_KEY);
      const savedShift = localStorage.getItem(ANSERVE_SHIFT_DATE_KEY);
      return Boolean(existingToken && savedShift !== getTodayYmdBr());
    } catch {
      return false;
    }
  });

  const [shiftDate, setShiftDate] = useState<string | null>(() => {
    if (typeof window === "undefined") return null;
    try {
      const savedShift = localStorage.getItem(ANSERVE_SHIFT_DATE_KEY);
      return savedShift === getTodayYmdBr() ? savedShift : null;
    } catch {
      return null;
    }
  });

  const [shiftStartedAt, setShiftStartedAt] = useState<string | null>(() => {
    if (typeof window === "undefined") return null;
    try {
      const savedShift = localStorage.getItem(ANSERVE_SHIFT_DATE_KEY);
      if (savedShift !== getTodayYmdBr()) return null;
      return localStorage.getItem(ANSERVE_SHIFT_STARTED_AT_KEY);
    } catch {
      return null;
    }
  });

  // Token / PIN auth state for quick access — válido estritamente para o turno de hoje
  const [localToken, setLocalToken] = useState<string | null>(() => {
    if (typeof window === "undefined") return null;
    try {
      const sp = new URLSearchParams(window.location.search);
      if (sp.get("token")) return sp.get("token");
      const tok = localStorage.getItem(ANSERVE_TOKEN_KEY);
      const savedShift = localStorage.getItem(ANSERVE_SHIFT_DATE_KEY);
      if (tok && savedShift === getTodayYmdBr()) {
        return tok;
      }
      if (tok) {
        localStorage.removeItem(ANSERVE_TOKEN_KEY);
        localStorage.removeItem(ANSERVE_SHIFT_DATE_KEY);
        localStorage.removeItem(ANSERVE_SHIFT_STARTED_AT_KEY);
        localStorage.removeItem("corpflats_anserve_user_name");
        localStorage.removeItem("corpflats_anserve_user_id");
        localStorage.removeItem("corpflats_anserve_username");
      }
      return null;
    } catch {
      return null;
    }
  });
  const [pinInput, setPinInput] = useState<string>("");
  const [pinSubmitting, setPinSubmitting] = useState(false);
  const [pinError, setPinError] = useState<string | null>(null);

  // Restockers list for selection on PIN screen & header switcher
  const [restockersList, setRestockersList] = useState<
    Array<{ id: number; username: string; name: string; hasIndividualPin?: boolean }>
  >([]);
  const [selectedRestockerId, setSelectedRestockerId] = useState<number | null>(() => {
    try {
      const savedShift = localStorage.getItem(ANSERVE_SHIFT_DATE_KEY);
      if (savedShift !== getTodayYmdBr()) return null;
      const savedId = localStorage.getItem("corpflats_anserve_user_id");
      return savedId ? Number(savedId) : null;
    } catch {
      return null;
    }
  });

  // Data state
  const [flats, setFlats] = useState<FlatStatusItem[]>([]);
  const [checkoutSummary, setCheckoutSummary] = useState<CheckoutSummaryData | null>(null);
  const [products, setProducts] = useState<MinibarProduct[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  // Filters & Sorting (combináveis e com preferência salva no aparelho)
  const [statusFilter, setStatusFilter] = useState<
    "todos" | "checkout_hoje" | "entrada_hoje" | "ocupado" | "livre" | "pendentes_hoje" | "conferidos_hoje"
  >("todos");
  const [sortMode, setSortMode] = useState<RestockerSortMode>(() => {
    if (typeof window === "undefined") return "prioridade";
    try {
      const saved = localStorage.getItem(ANSERVE_SORT_MODE_KEY);
      if (saved === "menor_maior" || saved === "maior_menor" || saved === "prioridade") {
        return saved;
      }
    } catch {}
    return "prioridade";
  });
  const [searchQuery, setSearchQuery] = useState("");
  const [expandedFlatHistory, setExpandedFlatHistory] = useState<Record<string, boolean>>({});

  const handleChangeSortMode = (nextSort: RestockerSortMode) => {
    setSortMode(nextSort);
    try {
      localStorage.setItem(ANSERVE_SORT_MODE_KEY, nextSort);
    } catch {}
  };

  // Modals state
  const [viewConsumptionModalFlat, setViewConsumptionModalFlat] = useState<FlatStatusItem | null>(null);
  const [semConsumoModalFlat, setSemConsumoModalFlat] = useState<FlatStatusItem | null>(null);
  const [launchModalFlat, setLaunchModalFlat] = useState<FlatStatusItem | null>(null);
  const [retroModalOpen, setRetroModalOpen] = useState<boolean>(false);
  const [retroInitialFlat, setRetroInitialFlat] = useState<string>("");
  const [retroInitialCode, setRetroInitialCode] = useState<string>("");
  const [unoccupiedLaunchMode, setUnoccupiedLaunchMode] = useState<UnoccupiedLaunchMode>("internal_adjustment");
  const [confirmSkipTarget, setConfirmSkipTarget] = useState<{
    flat: FlatStatusItem;
    type: "nq" | "np";
  } | null>(null);
  const [undoingSkipFlat, setUndoingSkipFlat] = useState<string | null>(null);
  const [submittingInspection, setSubmittingInspection] = useState(false);

  // Inspector & "Sem Consumo" form state
  const [inspectorName, setInspectorName] = useState("");
  const [semConsumoNotes, setSemConsumoNotes] = useState("");
  const [semConsumoCourtesyRestock, setSemConsumoCourtesyRestock] = useState(true);
  const [semConsumoWaterConsumed, setSemConsumoWaterConsumed] = useState<number>(0);
  const [semConsumoPeanutsConsumed, setSemConsumoPeanutsConsumed] = useState<number>(0);
  const [semConsumoCourtesyCorrectionMode, setSemConsumoCourtesyCorrectionMode] = useState<boolean>(false);
  const [semConsumoPriorChargeConfirmed, setSemConsumoPriorChargeConfirmed] = useState<boolean>(false);

  // "Lançar Consumo do Dia" form state
  const [launchDateYmd, setLaunchDateYmd] = useState<string>(getTodayYmdBr());
  const [launchedQuantities, setLaunchedQuantities] = useState<Record<string, number>>({});
  const [launchCourtesyRestock, setLaunchCourtesyRestock] = useState<boolean>(true);
  const [welcomeKitWaterConsumed, setWelcomeKitWaterConsumed] = useState<number>(0);
  const [welcomeKitPeanutsConsumed, setWelcomeKitPeanutsConsumed] = useState<number>(0);
  const [launchCourtesyCorrectionMode, setLaunchCourtesyCorrectionMode] = useState<boolean>(false);
  const [launchPaidCorrectionMode, setLaunchPaidCorrectionMode] = useState<boolean>(false);
  const [launchSendCorrectionWa, setLaunchSendCorrectionWa] = useState<boolean>(true);
  const [launchNotes, setLaunchNotes] = useState("");

  // Edição rápida de cortesia e de consumo pago dentro da janelinha "Ver Consumo"
  const [viewModalEditingTarget, setViewModalEditingTarget] = useState<
    "current" | "internal" | "last_departed" | null
  >(null);
  const [viewModalEditWater, setViewModalEditWater] = useState<number>(0);
  const [viewModalEditPeanuts, setViewModalEditPeanuts] = useState<number>(0);
  const [savingCourtesyCorrection, setSavingCourtesyCorrection] = useState<boolean>(false);

  const [viewModalPaidEditing, setViewModalPaidEditing] = useState<{
    targetMode: "current" | "internal" | "last_departed";
    dateYmd: string;
    dateBr: string;
    originalProductIds: string[];
    originalQtyMap: Record<string, number>;
    lockedPaidMap: Record<string, number>;
    originalTotal: number;
  } | null>(null);
  const [viewModalPaidQuantities, setViewModalPaidQuantities] = useState<Record<string, number>>({});
  const [viewModalPaidReason, setViewModalPaidReason] = useState<string>("");
  const [viewModalAddProductId, setViewModalAddProductId] = useState<string>("");
  const [viewModalSendWa, setViewModalSendWa] = useState<boolean>(true);
  const [savingPaidCorrection, setSavingPaidCorrection] = useState<boolean>(false);
  const [capturedPhotos, setCapturedPhotos] = useState<string[]>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [radioModeOn, setRadioModeOn] = useState<boolean>(() => isRadioModeEnabled());
  const [pushPermState, setPushPermState] = useState<NotificationPermission>(() => getPushPermissionState());

  useEffect(() => {
    setPushPermState(getPushPermissionState());
    if (getPushPermissionState() === "granted") {
      syncWebPushSubscription({ roleHint: "anserve_repositora" }).catch(() => {});
    }
  }, [localToken, user?.role]);

  const handleToggleRadioAndPush = async () => {
    unlockSpeechAudio();
    if (pushPermState !== "granted") {
      const granted = await requestPushPermission();
      setPushPermState(getPushPermissionState());
      setRadioModeEnabled(true);
      setRadioModeOn(true);
      startRestockerRadioKeepAlive();
      toast({
        title: granted ? "📻 Modo Rádio + Web Push Ativados!" : "📻 Modo Rádio Ativado!",
        description: granted
          ? "Seu celular agora recebe alertas e fala 'Check-out flat ...' mesmo com a tela bloqueada."
          : "Modo Rádio ativo! Libere também a permissão de notificações do navegador para entrega Push."
      });
      return;
    }

    const next = !radioModeOn;
    setRadioModeEnabled(next);
    setRadioModeOn(next);
    await syncWebPushSubscription({ roleHint: "anserve_repositora" });
    toast({
      title: next ? "📻 Modo Rádio (Tela Bloqueada) Ativo" : "Modo Rádio Pausado",
      description: next
        ? "O canal de áudio em 2º plano manterá a voz ativa mesmo com a tela apagada."
        : "Notificações Web Push continuam chegando normalmente; a voz falará ao abrir o painel."
    });
  };

  // Tela Inteira (Fullscreen API) e Instalação PWA Dedicada
  const requestAppFullscreen = async () => {
    if (typeof document === "undefined") return;
    try {
      const docEl = document.documentElement as any;
      if (!document.fullscreenElement && !(document as any).webkitFullscreenElement) {
        if (docEl.requestFullscreen) {
          await docEl.requestFullscreen();
        } else if (docEl.webkitRequestFullscreen) {
          await docEl.webkitRequestFullscreen();
        }
      }
    } catch {}
  };

  const toggleAppFullscreen = async () => {
    if (typeof document === "undefined") return;
    try {
      const doc = document as any;
      if (document.fullscreenElement || doc.webkitFullscreenElement) {
        if (document.exitFullscreen) {
          await document.exitFullscreen();
        } else if (doc.webkitExitFullscreen) {
          await doc.webkitExitFullscreen();
        }
      } else {
        await requestAppFullscreen();
      }
    } catch {}
  };

  const handleToggleKioskPreference = (enable: boolean) => {
    setIsKioskMode(enable);
    try {
      if (enable) {
        localStorage.setItem(ANSERVE_KIOSK_MODE_KEY, "true");
        requestAppFullscreen();
      } else {
        localStorage.removeItem(ANSERVE_KIOSK_MODE_KEY);
      }
    } catch {}
    toast({
      title: enable ? "🔒 Modo Aparelho Dedicado Ativado" : "Modo Aparelho Dedicado Desativado",
      description: enable
        ? "Menus externos foram bloqueados e o login diário da operadora será exigido a cada turno."
        : "Navegação padrão restaurada neste navegador."
    });
  };

  const handleInstallDedicatedPwa = async () => {
    if (!deferredInstallPrompt) {
      toast({
        title: "Instalação pelo menu do navegador",
        description:
          "No Android toque em ⋮ → 'Instalar aplicativo' (ou 'Adicionar à tela inicial'). No iPhone/iPad toque em Compartilhar → 'Adicionar à Tela de Início'."
      });
      return;
    }
    try {
      deferredInstallPrompt.prompt();
      const choice = await deferredInstallPrompt.userChoice;
      if (choice?.outcome === "accepted") {
        setDeferredInstallPrompt(null);
        handleToggleKioskPreference(true);
      }
    } catch {}
  };

  // Configura manifesto PWA dedicado, listener de Tela Cheia e relógio de virada de turno (meia-noite)
  useEffect(() => {
    if (typeof window === "undefined" || typeof document === "undefined") return;

    const manifestLink = document.getElementById("app-manifest") as HTMLLinkElement | null;
    const prevManifestHref = manifestLink?.getAttribute("href") || "/manifest-chat.json";
    if (manifestLink) {
      manifestLink.setAttribute("href", "/manifest-repositora.json");
    }

    const syncFullscreenState = () => {
      setIsFullscreen(Boolean(document.fullscreenElement || (document as any).webkitFullscreenElement));
    };
    syncFullscreenState();

    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredInstallPrompt(e);
    };

    const checkDayRollover = () => {
      const currentBrDay = getTodayYmdBr();
      setTodayYmd((prev) => (prev === currentBrDay ? prev : currentBrDay));
    };

    const handleVisibilityOrFocus = () => {
      if (!document.hidden) {
        checkDayRollover();
      }
    };

    document.addEventListener("fullscreenchange", syncFullscreenState);
    document.addEventListener("webkitfullscreenchange", syncFullscreenState as EventListener);
    window.addEventListener("beforeinstallprompt", handleBeforeInstallPrompt);
    document.addEventListener("visibilitychange", handleVisibilityOrFocus);
    window.addEventListener("focus", handleVisibilityOrFocus);
    window.addEventListener("pageshow", handleVisibilityOrFocus);
    const dayTimer = setInterval(checkDayRollover, 20000);

    return () => {
      if (manifestLink && prevManifestHref) {
        manifestLink.setAttribute("href", prevManifestHref);
      }
      document.removeEventListener("fullscreenchange", syncFullscreenState);
      document.removeEventListener("webkitfullscreenchange", syncFullscreenState as EventListener);
      window.removeEventListener("beforeinstallprompt", handleBeforeInstallPrompt);
      document.removeEventListener("visibilitychange", handleVisibilityOrFocus);
      window.removeEventListener("focus", handleVisibilityOrFocus);
      window.removeEventListener("pageshow", handleVisibilityOrFocus);
      clearInterval(dayTimer);
    };
  }, []);

  // Trava do botão "Voltar" do navegador/Android quando em Modo Aparelho Dedicado
  useEffect(() => {
    if (!isKioskMode || typeof window === "undefined") return;
    const lockHistory = () => {
      try {
        window.history.pushState({ kioskLocked: true }, "", window.location.href);
      } catch {}
    };
    lockHistory();
    const onPopState = () => {
      lockHistory();
    };
    window.addEventListener("popstate", onPopState);
    return () => {
      window.removeEventListener("popstate", onPopState);
    };
  }, [isKioskMode]);

  // Determine authorized user & Daily Shift enforcement
  const isManagerRole = useMemo(() => {
    if (!user) return false;
    const r = user.role;
    return r === "dev" || r === "admin" || r === "anserve_gestor";
  }, [user]);

  const hasValidDailyShift = Boolean(localToken && shiftDate === todayYmd) || Boolean(
    user?.role === "anserve_repositora" && (user as any)?.shiftDate === todayYmd
  );

  // Em Modo Quiosque/Dedicado sempre exige o login diário da operadora no turno de hoje;
  // fora do Modo Quiosque (ex: PC do gestor), gestores/admins acessam direto e repositoras exigem turno do dia.
  const isAuthenticated = isKioskMode ? hasValidDailyShift : (isManagerRole || hasValidDailyShift);
  const isDedicatedScreen = isKioskMode || !isManagerRole;

  // Expiração automática na virada do dia ou quando há sessão antiga sem turno válido de hoje
  useEffect(() => {
    if (typeof window === "undefined") return;
    const savedShift = localStorage.getItem(ANSERVE_SHIFT_DATE_KEY);
    const savedTok = localStorage.getItem(ANSERVE_TOKEN_KEY);
    const userShift = (user as any)?.shiftDate;

    const localExpired = Boolean((localToken || savedTok) && savedShift !== todayYmd);
    const cookieRestockerExpired = Boolean(
      user?.role === "anserve_repositora" && (!userShift || userShift !== todayYmd) && savedShift !== todayYmd
    );

    if (localExpired || cookieRestockerExpired) {
      try {
        localStorage.removeItem(ANSERVE_TOKEN_KEY);
        localStorage.removeItem(ANSERVE_SHIFT_DATE_KEY);
        localStorage.removeItem(ANSERVE_SHIFT_STARTED_AT_KEY);
        localStorage.removeItem("corpflats_anserve_user_name");
        localStorage.removeItem("corpflats_anserve_user_id");
        localStorage.removeItem("corpflats_anserve_username");
        localStorage.removeItem("gfm_auth_user_session_v1");
        sessionStorage.removeItem("gfm_auth_user_session_v1");
      } catch {}
      if (user?.role === "anserve_repositora") {
        fetch("/api/auth/logout", { method: "POST", credentials: "include" }).catch(() => {});
        queryClient.setQueryData(getGetMeQueryKey(), null);
      }
      setLocalToken(null);
      setShiftDate(null);
      setShiftStartedAt(null);
      setShiftExpiredBanner(true);
      setViewConsumptionModalFlat(null);
      setSemConsumoModalFlat(null);
      setLaunchModalFlat(null);
      if (restockersList.length > 1) {
        setSelectedRestockerId(null);
      }
    }
  }, [todayYmd, localToken, user, restockersList.length, queryClient]);

  // Fetch active restockers list so the PIN screen can show the selector
  const fetchRestockersList = async () => {
    try {
      const res = await fetch("/api/minibar/restockers-list");
      if (res.ok) {
        const json = await res.json();
        if (json.success && Array.isArray(json.restockers)) {
          setRestockersList(json.restockers);
          if (json.restockers.length === 1 && !selectedRestockerId) {
            setSelectedRestockerId(Number(json.restockers[0].id));
          }
        }
      }
    } catch {}
  };

  // Handle URL query parameters (?token=... or ?pin=...)
  useEffect(() => {
    fetchRestockersList();
    if (typeof window === "undefined") return;
    const sp = new URLSearchParams(window.location.search);
    const tokenParam = sp.get("token");
    const pinParam = sp.get("pin");

    if (tokenParam) {
      const currentDay = getTodayYmdBr();
      const currentTime = getCurrentTimeBr();
      localStorage.setItem(ANSERVE_TOKEN_KEY, tokenParam);
      localStorage.setItem(ANSERVE_SHIFT_DATE_KEY, currentDay);
      localStorage.setItem(ANSERVE_SHIFT_STARTED_AT_KEY, currentTime);
      setShiftDate(currentDay);
      setShiftStartedAt(currentTime);
      setShiftExpiredBanner(false);
      setLocalToken(tokenParam);
    } else if (pinParam) {
      handlePinSubmit(pinParam);
    }
  }, []);

  // Update default inspector name when user loads
  useEffect(() => {
    const savedName = typeof window !== "undefined" ? localStorage.getItem("corpflats_anserve_user_name") : null;
    if (savedName) {
      setInspectorName(savedName);
    } else if (user?.name) {
      setInspectorName(user.name);
    } else if (!inspectorName) {
      setInspectorName("Repositora Anserve");
    }
  }, [user]);

  // Load flats, checkout summary, and products
  const fetchData = async (opts?: { silent?: boolean }) => {
    try {
      if (!opts?.silent) {
        setRefreshing(true);
      }
      const headers: Record<string, string> = {};
      if (localToken) {
        headers["x-anserve-token"] = localToken;
      }

      const [resFlats, resProducts] = await Promise.all([
        fetch("/api/minibar/inspections/flats-status", { credentials: "include", headers }),
        opts?.silent ? Promise.resolve(null) : fetch("/api/minibar/products", { credentials: "include", headers })
      ]);

      if (resFlats.ok) {
        const jsonFlats = await resFlats.json();
        if (jsonFlats.success && Array.isArray(jsonFlats.flats)) {
          setFlats(jsonFlats.flats);
        }
        if (jsonFlats.checkoutSummary) {
          setCheckoutSummary(jsonFlats.checkoutSummary);
        }
      }

      if (resProducts && resProducts.ok) {
        const jsonProducts = await resProducts.json();
        if (jsonProducts.success && Array.isArray(jsonProducts.products)) {
          setProducts(jsonProducts.products);
        }
      }
    } catch (err) {
      if (!opts?.silent) {
        console.error("[AnserveRestock] Erro ao carregar dados:", err);
        toast({
          title: "Erro de conexão",
          description: "Não foi possível sincronizar o status dos flats.",
          variant: "destructive"
        });
      }
    } finally {
      setLoading(false);
      if (!opts?.silent) {
        setRefreshing(false);
      }
    }
  };

  useEffect(() => {
    if (isAuthenticated) {
      fetchData();
      const pollId = setInterval(() => {
        if (typeof document === "undefined" || document.visibilityState === "visible") {
          fetchData({ silent: true });
        }
      }, 15000);
      const onVis = () => {
        if (document.visibilityState === "visible") {
          fetchData({ silent: true });
        }
      };
      document.addEventListener("visibilitychange", onVis);
      return () => {
        clearInterval(pollId);
        document.removeEventListener("visibilitychange", onVis);
      };
    } else {
      setLoading(false);
      return undefined;
    }
  }, [isAuthenticated, localToken]);

  // Handle PIN authentication submission (Início de Turno Diário)
  const handlePinSubmit = async (pinValue?: string) => {
    const pin = pinValue || pinInput;
    if (!pin || pin.length < 4) return;

    if (restockersList.length > 1 && !selectedRestockerId) {
      setPinError("👆 Selecione primeiro qual operadora está iniciando o turno de hoje na lista acima.");
      setPinInput("");
      return;
    }

    setPinSubmitting(true);
    setPinError(null);

    try {
      const res = await fetch("/api/minibar/auth-pin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          pin,
          userId: selectedRestockerId || (restockersList.length === 1 ? restockersList[0].id : undefined)
        })
      });
      const data = await res.json();

      if (res.ok && data.success) {
        const resolvedShiftDate = String(data.shiftDate || getTodayYmdBr());
        const startedTimeBr = getCurrentTimeBr();
        localStorage.setItem(ANSERVE_SHIFT_DATE_KEY, resolvedShiftDate);
        localStorage.setItem(ANSERVE_SHIFT_STARTED_AT_KEY, startedTimeBr);
        setShiftDate(resolvedShiftDate);
        setShiftStartedAt(startedTimeBr);
        setShiftExpiredBanner(false);

        if (data.token) {
          localStorage.setItem(ANSERVE_TOKEN_KEY, data.token);
          setLocalToken(data.token);
        }
        if (data.user) {
          if (data.user.name) {
            localStorage.setItem("corpflats_anserve_user_name", data.user.name);
            setInspectorName(data.user.name);
          }
          if (data.user.id) {
            localStorage.setItem("corpflats_anserve_user_id", String(data.user.id));
            setSelectedRestockerId(Number(data.user.id));
          }
          if (data.user.username) {
            localStorage.setItem("corpflats_anserve_username", data.user.username);
          }
          if (!data.preservedAdminSession && !isManagerRole) {
            queryClient.setQueryData(getGetMeQueryKey(), data.user);
          }
        }
        toast({
          title: `Turno de hoje iniciado! (${formatYmdToBr(resolvedShiftDate)})`,
          description: `Bom trabalho, ${data.user?.name || "Repositora"}!`
        });
        setPinInput("");
        unlockSpeechAudio();
        syncAndRecoverCheckouts(data.user);
        fetchData();
      } else {
        setPinError(data.error || "PIN de acesso inválido.");
        setPinInput("");
      }
    } catch (err: any) {
      setPinError(err.message || "Erro de rede ao validar PIN.");
      setPinInput("");
    } finally {
      setPinSubmitting(false);
    }
  };

  // Encerrar turno / Trocar de operadora / Preparar aparelho dedicado
  const handleSwitchRestocker = async (opts?: { expired?: boolean; lockForDedicatedDevice?: boolean }) => {
    try {
      localStorage.removeItem(ANSERVE_TOKEN_KEY);
      localStorage.removeItem(ANSERVE_SHIFT_DATE_KEY);
      localStorage.removeItem(ANSERVE_SHIFT_STARTED_AT_KEY);
      localStorage.removeItem("corpflats_anserve_user_name");
      localStorage.removeItem("corpflats_anserve_user_id");
      localStorage.removeItem("corpflats_anserve_username");
      if (user?.role === "anserve_repositora" || opts?.lockForDedicatedDevice) {
        localStorage.removeItem("gfm_auth_user_session_v1");
        sessionStorage.removeItem("gfm_auth_user_session_v1");
        await fetch("/api/auth/logout", { method: "POST", credentials: "include" }).catch(() => {});
        queryClient.setQueryData(getGetMeQueryKey(), null);
      }
    } catch {}
    setLocalToken(null);
    setShiftDate(null);
    setShiftStartedAt(null);
    if (opts?.expired) {
      setShiftExpiredBanner(true);
    }
    if (restockersList.length > 1) {
      setSelectedRestockerId(null);
    }
    setPinInput("");
    setPinError(null);
    fetchRestockersList();
  };

  const handleLockDeviceReadyForOperator = async () => {
    setIsKioskMode(true);
    try {
      localStorage.setItem(ANSERVE_KIOSK_MODE_KEY, "true");
    } catch {}
    await requestAppFullscreen();
    setKioskModalOpen(false);
    await handleSwitchRestocker({ lockForDedicatedDevice: true });
    toast({
      title: "📱 Aparelho Bloqueado para a Repositora!",
      description: "Tela inteira dedicada ativada. A operadora já pode selecionar o nome e digitar o PIN para iniciar o turno."
    });
  };

  // Numeric keypad button press
  const handleKeypadPress = (num: string) => {
    if (pinInput.length >= 4) return;
    if (isKioskMode) {
      requestAppFullscreen();
    }
    const nextPin = pinInput + num;
    setPinInput(nextPin);
    if (nextPin.length === 4) {
      handlePinSubmit(nextPin);
    }
  };

  const handleKeypadBackspace = () => {
    setPinInput((prev) => prev.slice(0, -1));
    setPinError(null);
  };

  const handleKeypadClear = () => {
    setPinInput("");
    setPinError(null);
  };

  // Mantém a janelinha "Ver Consumo" sincronizada em tempo real se os dados dos flats atualizarem
  useEffect(() => {
    if (!viewConsumptionModalFlat) return;
    const updated = flats.find((f) => f.flatNumber === viewConsumptionModalFlat.flatNumber);
    if (updated) {
      setViewConsumptionModalFlat(updated);
    }
  }, [flats]);

  const isRealInspectedToday = (f: FlatStatusItem): boolean => {
    if (typeof f.hasRealInspectionToday === "boolean") return f.hasRealInspectionToday;
    // Se já fez check-out hoje, somente conferência final pós-checkout conta como concluída
    if (f.isCheckedOut) return false;
    const isSkip = f.lastInspection?.status === "nq" || f.lastInspection?.status === "np";
    if (!isSkip && f.lastInspection?.launchDate === todayYmd) return true;
    if (!isSkip && f.lastInspection?.inspectedAt && f.lastInspection.inspectedAt.slice(0, 10) === todayYmd) return true;
    if (Array.isArray(f.dailyLaunches) && f.dailyLaunches.some((g) => g.dateYmd === todayYmd)) return true;
    return false;
  };

  const isSkippedToday = (f: FlatStatusItem): boolean => {
    if (f.isCheckedOut || f.status === "livre" || f.status === "entrada_hoje") return false;
    return f.todaySkipStatus === "nq" || f.todaySkipStatus === "np";
  };

  const isGuestDndLocked = (f: FlatStatusItem): boolean => {
    if (f.isCheckedOut || f.status === "livre" || f.status === "entrada_hoje") return false;
    return Boolean(f.guestDoNotDisturb);
  };

  // Flat atendido/conferido no turno (conferência real OU NQ/NP enquanto o hóspede ainda não saiu)
  const isInspectedToday = (f: FlatStatusItem): boolean => {
    if (f.isCheckedOut) {
      return isRealInspectedToday(f);
    }
    return isRealInspectedToday(f) || isSkippedToday(f);
  };

  // Flat resolvido para não cobrar pendência na fila "Pendentes Hoje"
  // Q3: Todos os flats (inclusive LIVRE e ENTRADA HOJE) entram em "Pendentes Hoje" até serem conferidos no dia
  const isResolvedForTodayQueue = (f: FlatStatusItem): boolean => {
    if (f.isCheckedOut) {
      return isRealInspectedToday(f);
    }
    return isInspectedToday(f) || isGuestDndLocked(f);
  };

  // Metrics calculation
  const stats = useMemo(() => {
    const total = flats.length;
    const checkoutHoje = flats.filter((f) => f.status === "checkout_hoje").length;
    const entradaHoje = flats.filter((f) => f.status === "entrada_hoje").length;
    const ocupados = flats.filter((f) => f.status === "ocupado").length;
    const livres = flats.filter((f) => f.status === "livre").length;
    const conferidosHoje = flats.filter((f) => isInspectedToday(f)).length;
    const pendentesHoje = flats.filter((f) => !isResolvedForTodayQueue(f)).length;
    const naoPerturbeHoje = flats.filter((f) => isGuestDndLocked(f)).length;
    return { total, checkoutHoje, entradaHoje, ocupados, livres, conferidosHoje, pendentesHoje, naoPerturbeHoje };
  }, [flats, todayYmd]);

  // Filtered flats list sorted by user-selected sortMode (combinável com qualquer filtro!)
  const filteredFlats = useMemo(() => {
    const getPriorityRank = (f: FlatStatusItem): number => {
      const doneToday = isInspectedToday(f);
      const dndLocked = isGuestDndLocked(f);
      // -4: Prioridade / Early Check-in + Já Limpo aguardando SÓ frigobar p/ liberar hóspede!
      if (!doneToday && f.isPriorityCheckinToday && f.isCleanAwaitingMinibarForCheckin) return -4;
      // -3: Prioridade / Early Check-in já desocupado (ainda em limpeza)
      if (!doneToday && f.isCheckedOut && f.isPriorityCheckinToday) return -3;
      // -2: Já Limpo aguardando SÓ frigobar + Entrada Hoje Direta 10h (WhatsApp / Site)
      if (!doneToday && f.isCleanAwaitingMinibarForCheckin && f.isDirect10hCheckinToday) return -2;
      // -1: Já Limpo aguardando SÓ frigobar + Entrada Hoje OTA / B2B (12h)
      if (!doneToday && f.isCleanAwaitingMinibarForCheckin) return -1;
      // 0..0.6: Checked out today & awaiting final inspection (Direta 10h > OTA/B2B 12h > sem entrada hoje)
      if (f.isCheckedOut && !doneToday) {
        if (f.isDirect10hCheckinToday) return 0;
        if (f.hasCheckinToday || f.nextCheckinTodayReservation) return 0.3;
        return 0.6;
      }
      // 1..1.6: Scheduled checkout today & not yet resolved today (Prioridade > Direta 10h > OTA/B2B 12h > sem entrada)
      if (f.status === "checkout_hoje" && !doneToday && !dndLocked) {
        if (f.isPriorityCheckinToday) return 1.0;
        if (f.isDirect10hCheckinToday) return 1.2;
        if (f.hasCheckinToday || f.nextCheckinTodayReservation) return 1.4;
        return 1.6;
      }
      // 2: Occupied & awaiting daily pass today
      if (f.status === "ocupado" && !doneToday && !dndLocked) return 2;
      // 3..3.4: Entrada Hoje & awaiting preventive pass today
      if (f.status === "entrada_hoje" && !doneToday) {
        if (f.isPriorityCheckinToday) return 3.0;
        if (f.isDirect10hCheckinToday) return 3.2;
        return 3.4;
      }
      // 4: Livre & awaiting preventive pass today
      if (f.status === "livre" && !doneToday) return 4;
      // 5: Guest DND Active (visível mas dispensado de entrada hoje)
      if (dndLocked) return 5;
      // 6: Checked out today & already inspected today
      if (f.isCheckedOut && doneToday) return 6;
      // 7: Checkout today, Occupied or Entrada Hoje & already inspected/NQ/NP today
      if ((f.status === "checkout_hoje" || f.status === "ocupado" || f.status === "entrada_hoje") && doneToday) return 7;
      // 8: Livre & already inspected today
      return 8;
    };

    return flats
      .filter((f) => {
        if (statusFilter === "pendentes_hoje") {
          if (isResolvedForTodayQueue(f)) return false;
        } else if (statusFilter === "conferidos_hoje") {
          if (!isInspectedToday(f)) return false;
        } else if (statusFilter !== "todos" && f.status !== statusFilter) {
          return false;
        }

        if (searchQuery.trim()) {
          const q = searchQuery.toLowerCase().trim();
          const matchFlat = String(f.flatNumber).toLowerCase().includes(q);
          const matchGuest = f.currentReservation?.guestName?.toLowerCase().includes(q);
          const matchCode = f.currentReservation?.code?.toLowerCase().includes(q);
          const matchPrevGuest = f.previousCheckoutInspectedToday?.guestName?.toLowerCase().includes(q);
          const matchLastDep =
            f.lastDepartedReservation?.guestName?.toLowerCase().includes(q) ||
            f.lastDepartedReservation?.code?.toLowerCase().includes(q);
          return Boolean(matchFlat || matchGuest || matchCode || matchPrevGuest || matchLastDep);
        }

        return true;
      })
      .sort((a, b) => {
        if (sortMode === "menor_maior") {
          return Number(a.flatNumber) - Number(b.flatNumber);
        }
        if (sortMode === "maior_menor") {
          return Number(b.flatNumber) - Number(a.flatNumber);
        }
        const rankA = getPriorityRank(a);
        const rankB = getPriorityRank(b);
        if (rankA !== rankB) return rankA - rankB;
        return Number(a.flatNumber) - Number(b.flatNumber);
      });
  }, [flats, statusFilter, sortMode, searchQuery, todayYmd]);

  // Photo capture
  const handlePhotoCapture = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === "string") {
          setCapturedPhotos((prev) => [...prev, reader.result as string]);
        }
      };
      reader.readAsDataURL(file);
    }
  };

  const removePhoto = (index: number) => {
    setCapturedPhotos((prev) => prev.filter((_, i) => i !== index));
  };

  // Open "Sem Consumo / Repor" modal
  const handleOpenSemConsumo = (flat: FlatStatusItem) => {
    setSemConsumoModalFlat(flat);
    setUnoccupiedLaunchMode("internal_adjustment");
    setSemConsumoNotes("");
    setSemConsumoWaterConsumed(0);
    setSemConsumoPeanutsConsumed(0);
    setSemConsumoCourtesyCorrectionMode(false);
    setSemConsumoPriorChargeConfirmed(false);
  };

  // Open "Lançar Consumo do Dia" modal
  const handleOpenLaunchConsumo = (
    flat: FlatStatusItem,
    initialUnoccupiedMode: UnoccupiedLaunchMode = "internal_adjustment"
  ) => {
    setLaunchModalFlat(flat);
    const useLinkLast =
      initialUnoccupiedMode === "link_last_reservation" &&
      Boolean(flat.lastDepartedReservation);
    setUnoccupiedLaunchMode(useLinkLast ? "link_last_reservation" : "internal_adjustment");
    setLaunchDateYmd(
      useLinkLast && flat.lastDepartedReservation?.checkOut
        ? flat.lastDepartedReservation.checkOut
        : getTodayYmdBr()
    );
    setLaunchedQuantities({});
    setWelcomeKitWaterConsumed(0);
    setWelcomeKitPeanutsConsumed(0);
    setLaunchCourtesyCorrectionMode(false);
    setLaunchPaidCorrectionMode(false);
    setLaunchSendCorrectionWa(true);
    setLaunchNotes("");
    setCapturedPhotos([]);
  };

  useEffect(() => {
    setViewModalEditingTarget(null);
    setViewModalPaidEditing(null);
    setViewModalPaidQuantities({});
    setViewModalPaidReason("");
    setViewModalAddProductId("");
  }, [viewConsumptionModalFlat?.flatNumber]);

  const extractGroupPaidSnapshot = (
    group: DailyLaunchGroup | undefined,
    isInternalMode: boolean
  ) => {
    const qtyMap: Record<string, number> = {};
    const paidMap: Record<string, number> = {};
    const productIds: string[] = [];
    const summaryParts: string[] = [];
    let totalAmount = 0;

    if (group && Array.isArray(group.items)) {
      for (const it of group.items) {
        if (!it || !it.productId || it.isCourtesy) continue;
        const itIsInternal = Boolean(it.isInternalAdjustment || it.paymentStatus === "ajuste_interno");
        if (isInternalMode ? !itIsInternal : itIsInternal) continue;
        const q = Math.max(0, Number(it.quantity) || 0);
        if (q <= 0) continue;
        if (!qtyMap[it.productId]) productIds.push(it.productId);
        qtyMap[it.productId] = (qtyMap[it.productId] || 0) + q;
        if (!isInternalMode) {
          const itemPaid =
            it.paymentStatus === "pago"
              ? q
              : Math.min(q, Math.max(0, Number(it.paidQuantity) || 0));
          if (itemPaid > 0) {
            paidMap[it.productId] = (paidMap[it.productId] || 0) + itemPaid;
          }
          totalAmount += Number(it.totalPrice ?? q * (Number(it.unitPrice) || 0));
        } else {
          totalAmount += Number(it.nominalValue ?? q * (Number(it.unitPrice) || 0));
        }
      }
    }

    for (const pid of productIds) {
      const prod = products.find((p) => p.id === pid);
      const itemSample = group?.items?.find((x) => x.productId === pid && !x.isCourtesy);
      const name = prod?.name || itemSample?.productName || pid;
      summaryParts.push(`${qtyMap[pid]}x ${name}`);
    }

    const totalLockedPaidUnits = Object.values(paidMap).reduce((s, n) => s + n, 0);
    const totalUnits = Object.values(qtyMap).reduce((s, n) => s + n, 0);

    return {
      qtyMap,
      paidMap,
      productIds,
      summaryText: summaryParts.join(", "),
      totalAmount: Number(totalAmount.toFixed(2)),
      totalUnits,
      totalLockedPaidUnits,
      hasAnyItems: productIds.length > 0,
      isFullyPaidLocked: !isInternalMode && totalUnits > 0 && totalLockedPaidUnits >= totalUnits
    };
  };

  const handleStartViewModalPaidEdit = (
    group: DailyLaunchGroup,
    targetMode: "current" | "internal" | "last_departed"
  ) => {
    const snap = extractGroupPaidSnapshot(group, targetMode === "internal");
    setViewModalPaidQuantities({ ...snap.qtyMap });
    setViewModalPaidReason("");
    setViewModalAddProductId("");
    setViewModalSendWa(true);
    setViewModalPaidEditing({
      targetMode,
      dateYmd: group.dateYmd,
      dateBr: group.dateBr,
      originalProductIds: snap.productIds,
      originalQtyMap: snap.qtyMap,
      lockedPaidMap: snap.paidMap,
      originalTotal: snap.totalAmount
    });
  };

  const handleSaveViewModalPaidCorrection = async () => {
    if (!viewConsumptionModalFlat || !viewModalPaidEditing) return;
    const { targetMode, dateYmd, dateBr } = viewModalPaidEditing;
    const lastDep = viewConsumptionModalFlat.lastDepartedReservation;
    if (targetMode === "last_departed" && !lastDep?.code) return;

    setSavingPaidCorrection(true);
    try {
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (localToken) headers["x-anserve-token"] = localToken;

      const itemsPayload = Object.entries(viewModalPaidQuantities)
        .filter(([, q]) => Number(q) > 0)
        .map(([productId, quantity]) => ({ productId, quantity: Number(quantity) }));

      const payload: Record<string, unknown> = {
        flatNumber: viewConsumptionModalFlat.flatNumber,
        inspectedBy: inspectorName || user?.name || "Repositora Anserve",
        inspectorId: selectedRestockerId || user?.id || undefined,
        launchDate: dateYmd,
        items: itemsPayload,
        reason: viewModalPaidReason.trim() || undefined,
        sendCorrectionWhatsApp: isManagerRole ? viewModalSendWa : true
      };

      if (targetMode === "internal") {
        payload.unoccupiedLaunchMode = "internal_adjustment";
        payload.reservationCode = "";
      } else if (targetMode === "last_departed" && lastDep) {
        payload.unoccupiedLaunchMode = "link_last_reservation";
        payload.reservationCode = lastDep.code;
        payload.targetLastReservationCode = lastDep.code;
      } else {
        payload.reservationCode = viewConsumptionModalFlat.currentReservation?.code || "";
      }

      const res = await fetch("/api/minibar/inspections/consumption-correction", {
        method: "POST",
        headers,
        credentials: "include",
        body: JSON.stringify(payload)
      });

      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        setViewConsumptionModalFlat((prev) => {
          if (!prev) return null;
          if (targetMode === "last_departed" && prev.lastDepartedReservation && data.statement) {
            return {
              ...prev,
              lastDepartedReservation: {
                ...prev.lastDepartedReservation,
                totalLaunchedAmount: data.statement.totalLaunchedAmount,
                pendingBalance: data.statement.pendingBalance,
                hadPriorConsumptionWhatsapp: Boolean(data.statement.hadPriorConsumptionWhatsapp),
                dailyLaunches: data.statement.dailyLaunches
              }
            };
          }
          if (targetMode === "current" && data.statement) {
            return {
              ...prev,
              totalLaunchedAmount: data.statement.totalLaunchedAmount,
              totalPaidAmount: data.statement.totalPaidAmount,
              pendingBalance: data.statement.pendingBalance,
              hadPriorConsumptionWhatsapp: Boolean(data.statement.hadPriorConsumptionWhatsapp),
              dailyLaunches: data.statement.dailyLaunches
            };
          }
          return prev;
        });

        setViewModalPaidEditing(null);
        setViewModalPaidQuantities({});
        setViewModalPaidReason("");

        const newDayTot = Number(data.correction?.newDayTotal ?? 0);
        toast({
          title:
            targetMode === "internal"
              ? `Baixa interna corrigida no Flat ${viewConsumptionModalFlat.flatNumber}! ✅`
              : newDayTot <= 0.01
              ? `Consumo do dia ${dateBr} zerado no Flat ${viewConsumptionModalFlat.flatNumber}! ✅`
              : `Consumo do dia ${dateBr} corrigido no Flat ${viewConsumptionModalFlat.flatNumber}! ✅`,
          description: data.whatsappCorrectionSent
            ? `Novo valor do dia: R$ ${newDayTot.toFixed(2)} • Mensagem informando a correção enviada no WhatsApp do hóspede!`
            : `Novo valor do dia: R$ ${newDayTot.toFixed(2)} (atualizado no sistema).`
        });
        fetchData();
      } else if (res.status === 401 || data?.code === "SHIFT_EXPIRED") {
        setViewConsumptionModalFlat(null);
        await handleSwitchRestocker({ expired: true });
      } else {
        toast({
          title: "Não foi possível ajustar o consumo",
          description: data.error || "Verifique os dados e tente novamente.",
          variant: "destructive"
        });
      }
    } catch (err: any) {
      toast({
        title: "Erro de comunicação",
        description: err.message || "Falha na conexão com o servidor.",
        variant: "destructive"
      });
    } finally {
      setSavingPaidCorrection(false);
    }
  };

  const handleSaveViewModalCourtesyCorrection = async (
    targetMode: "current" | "internal" | "last_departed" = "current"
  ) => {
    if (!viewConsumptionModalFlat) return;
    const lastDep = viewConsumptionModalFlat.lastDepartedReservation;
    if (targetMode === "last_departed" && !lastDep?.code) return;

    setSavingCourtesyCorrection(true);
    try {
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (localToken) headers["x-anserve-token"] = localToken;

      const payload: Record<string, unknown> = {
        flatNumber: viewConsumptionModalFlat.flatNumber,
        inspectedBy: inspectorName || user?.name || "Repositora Anserve",
        inspectorId: selectedRestockerId || user?.id || undefined,
        launchDate: getTodayYmdBr(),
        welcomeKitConsumption: {
          waterCups: viewModalEditWater,
          mendoratoPeanuts: viewModalEditPeanuts
        }
      };

      if (targetMode === "internal") {
        payload.unoccupiedLaunchMode = "internal_adjustment";
        payload.reservationCode = "";
      } else if (targetMode === "last_departed" && lastDep) {
        payload.unoccupiedLaunchMode = "link_last_reservation";
        payload.reservationCode = lastDep.code;
        payload.targetLastReservationCode = lastDep.code;
      } else {
        payload.reservationCode = viewConsumptionModalFlat.currentReservation?.code || "";
      }

      const res = await fetch("/api/minibar/inspections/courtesy-correction", {
        method: "POST",
        headers,
        credentials: "include",
        body: JSON.stringify(payload)
      });

      const data = await res.json();
      if (res.ok && data.success) {
        setViewConsumptionModalFlat((prev) => {
          if (!prev) return null;
          if (targetMode === "last_departed" && prev.lastDepartedReservation) {
            return {
              ...prev,
              lastDepartedReservation: {
                ...prev.lastDepartedReservation,
                welcomeKitSummary:
                  data.statement?.welcomeKitSummary ?? prev.lastDepartedReservation.welcomeKitSummary,
                consumedCourtesyItems:
                  data.statement?.consumedCourtesyItems ?? prev.lastDepartedReservation.consumedCourtesyItems,
                dailyLaunches:
                  data.statement?.dailyLaunches ?? prev.lastDepartedReservation.dailyLaunches
              }
            };
          }
          if (targetMode === "internal") {
            return {
              ...prev,
              internalWelcomeKitToday: data.internalWelcomeKitToday ?? {
                waterCups: viewModalEditWater,
                mendoratoPeanuts: viewModalEditPeanuts
              }
            };
          }
          return {
            ...prev,
            welcomeKitSummary: data.statement?.welcomeKitSummary ?? prev.welcomeKitSummary,
            consumedCourtesyItems: data.statement?.consumedCourtesyItems ?? prev.consumedCourtesyItems,
            dailyLaunches: data.statement?.dailyLaunches ?? prev.dailyLaunches
          };
        });
        setViewModalEditingTarget(null);
        toast({
          title:
            targetMode === "last_departed"
              ? `Cortesias ajustadas na reserva ${lastDep?.code}! ✅`
              : targetMode === "internal"
              ? `Baixa interna de cortesia ajustada no Flat ${viewConsumptionModalFlat.flatNumber}! ✅`
              : `Cortesias ajustadas no Flat ${viewConsumptionModalFlat.flatNumber}! ✅`,
          description: `Total atualizado: 💧 ${viewModalEditWater}/2 Água • 🥜 ${viewModalEditPeanuts}/2 Amendoim (R$ 0,00).`
        });
        fetchData();
      } else if (res.status === 401 || data?.code === "SHIFT_EXPIRED") {
        setViewConsumptionModalFlat(null);
        await handleSwitchRestocker({ expired: true });
      } else {
        toast({
          title: "Não foi possível corrigir a cortesia",
          description: data.error || "Tente novamente.",
          variant: "destructive"
        });
      }
    } catch (err: any) {
      toast({
        title: "Erro de comunicação",
        description: err.message || "Falha na conexão com o servidor.",
        variant: "destructive"
      });
    } finally {
      setSavingCourtesyCorrection(false);
    }
  };

  // Cálculo em tempo real do Lançamento Diário de Consumo
  const dailyLaunchCalculation = useMemo(() => {
    const nonCourtesyProducts = products.filter((p) => !p.isCourtesy);
    let totalUnits = 0;
    let totalAmount = 0;

    const rows = nonCourtesyProducts.map((prod) => {
      const price = Number(prod.price) || 0;
      const qty = Number(launchedQuantities[prod.id]) || 0;
      const subtotal = Number((qty * price).toFixed(2));
      totalUnits += qty;
      totalAmount += subtotal;
      return {
        product: prod,
        qty,
        subtotal
      };
    });

    return {
      rows,
      totalUnits,
      totalAmount: Number(totalAmount.toFixed(2))
    };
  }, [products, launchedQuantities]);

  // Submit NQ (Não Quis Reposição) or NP (Plaquinha Não Perturbe)
  const handleConfirmSkipMark = async () => {
    if (!confirmSkipTarget) return;
    const { flat, type } = confirmSkipTarget;
    setSubmittingInspection(true);

    try {
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (localToken) headers["x-anserve-token"] = localToken;

      const res = await fetch("/api/minibar/inspections", {
        method: "POST",
        headers,
        credentials: "include",
        body: JSON.stringify({
          flatNumber: flat.flatNumber,
          reservationCode: flat.currentReservation?.code || "",
          inspectedBy: inspectorName || user?.name || "Repositora Anserve",
          inspectorId: selectedRestockerId || user?.id || undefined,
          status: type,
          isDailyLaunch: false,
          isFinalCheckoutInspection: false,
          launchDate: getTodayYmdBr(),
          notes:
            type === "nq"
              ? "NQ — Hóspede informou que não quer reposição hoje"
              : "NP — Quarto com plaquinha/aviso de Não Perturbe na porta"
        })
      });

      const data = await res.json();
      if (res.ok && data.success) {
        toast({
          title:
            type === "nq"
              ? `🚫 Flat ${flat.flatNumber} marcado como NQ (Não Quis)!`
              : `🔕 Flat ${flat.flatNumber} marcado como NP (Não Perturbe)!`,
          description: "Retirado de Pendentes Hoje (nenhuma mensagem enviada ao hóspede)."
        });
        setConfirmSkipTarget(null);
        fetchData();
      } else if (res.status === 401 || data?.code === "SHIFT_EXPIRED") {
        setConfirmSkipTarget(null);
        await handleSwitchRestocker({ expired: true });
      } else {
        toast({
          title: "Não foi possível registrar",
          description: data.error || "Tente novamente.",
          variant: "destructive"
        });
      }
    } catch (err: any) {
      toast({
        title: "Erro de comunicação",
        description: err.message || "Falha na conexão com o servidor.",
        variant: "destructive"
      });
    } finally {
      setSubmittingInspection(false);
    }
  };

  // Desfazer NQ / NP marcado hoje
  const handleUndoSkipMark = async (flat: FlatStatusItem) => {
    setUndoingSkipFlat(flat.flatNumber);
    try {
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (localToken) headers["x-anserve-token"] = localToken;

      const res = await fetch("/api/minibar/inspections/undo-skip", {
        method: "POST",
        headers,
        credentials: "include",
        body: JSON.stringify({
          flatNumber: flat.flatNumber,
          inspectionId: flat.todaySkipInspection?.id
        })
      });
      const data = await res.json();
      if (res.ok && data.success) {
        toast({
          title: `Marcação desfeita no Flat ${flat.flatNumber}`,
          description: "O apartamento voltou para Pendentes Hoje."
        });
        fetchData();
      } else {
        toast({
          title: "Erro ao desfazer",
          description: data.error || "Não foi possível desfazer.",
          variant: "destructive"
        });
      }
    } catch (err: any) {
      toast({
        title: "Erro de comunicação",
        description: err.message || "Falha ao comunicar com o servidor.",
        variant: "destructive"
      });
    } finally {
      setUndoingSkipFlat(null);
    }
  };

  // Submit "Sem Consumo / Repor Cortesias"
  const handleSubmitSemConsumo = async () => {
    if (!semConsumoModalFlat) return;

    const isUnoccupied =
      semConsumoModalFlat.status === "livre" || semConsumoModalFlat.status === "entrada_hoje";
    const targetSemSummary = isUnoccupied
      ? unoccupiedLaunchMode === "link_last_reservation"
        ? semConsumoModalFlat.lastDepartedReservation?.welcomeKitSummary
        : null
      : semConsumoModalFlat.welcomeKitSummary;
    const savedSemWater = Math.min(2, Math.max(0, Number(targetSemSummary?.waterCupsConsumed) || 0));
    const savedSemPeanuts = Math.min(2, Math.max(0, Number(targetSemSummary?.peanutsConsumed) || 0));
    const hasCourtesyCorrection =
      semConsumoCourtesyCorrectionMode &&
      (semConsumoWaterConsumed !== savedSemWater || semConsumoPeanutsConsumed !== savedSemPeanuts);
    const hasCourtesySelected =
      semConsumoWaterConsumed > 0 || semConsumoPeanutsConsumed > 0 || hasCourtesyCorrection;

    if (
      isUnoccupied &&
      hasCourtesySelected &&
      unoccupiedLaunchMode === "link_last_reservation" &&
      !semConsumoModalFlat.lastDepartedReservation
    ) {
      toast({
        title: "Sem reserva anterior neste flat",
        description: "Escolha 'Ocorrência / Ajuste Interno' para registrar a falta sem vínculo.",
        variant: "destructive"
      });
      return;
    }

    setSubmittingInspection(true);

    try {
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (localToken) headers["x-anserve-token"] = localToken;

      const isPostCheckout = Boolean(semConsumoModalFlat.isCheckedOut);
      const effectiveUnoccupiedMode = isUnoccupied
        ? hasCourtesySelected
          ? unoccupiedLaunchMode
          : "internal_adjustment"
        : undefined;

      const targetResCode = isUnoccupied
        ? effectiveUnoccupiedMode === "link_last_reservation"
          ? semConsumoModalFlat.lastDepartedReservation?.code || ""
          : ""
        : semConsumoModalFlat.currentReservation?.code || "";

      const res = await fetch("/api/minibar/inspections", {
        method: "POST",
        headers,
        credentials: "include",
        body: JSON.stringify({
          flatNumber: semConsumoModalFlat.flatNumber,
          reservationCode: targetResCode,
          targetLastReservationCode:
            isUnoccupied && effectiveUnoccupiedMode === "link_last_reservation"
              ? semConsumoModalFlat.lastDepartedReservation?.code || ""
              : undefined,
          unoccupiedLaunchMode: effectiveUnoccupiedMode,
          noActiveGuestInFlat: isUnoccupied ? true : undefined,
          notifySofia: isUnoccupied ? false : undefined,
          inspectedBy: inspectorName || user?.name || "Repositora Anserve",
          inspectorId: selectedRestockerId || user?.id || undefined,
          status: "conforme",
          isDailyLaunch: false,
          isFinalCheckoutInspection: isUnoccupied ? false : isPostCheckout,
          launchDate: getTodayYmdBr(),
          welcomeKitMode: semConsumoCourtesyCorrectionMode ? "set_total" : undefined,
          welcomeKitConsumption: {
            waterCups: semConsumoWaterConsumed,
            mendoratoPeanuts: semConsumoPeanutsConsumed
          },
          notes: semConsumoNotes,
          restockedItems: []
        })
      });

      const data = await res.json();
      if (res.ok && data.success) {
        toast({
          title: isPostCheckout
            ? "Conferência Final Pós-Checkout Concluída! ✅"
            : isUnoccupied
            ? `Conferência preventiva registrada no Flat ${semConsumoModalFlat.flatNumber}! ✅`
            : hasCourtesyCorrection
            ? "Correção de cortesia e passagem salvas! ✅"
            : hasCourtesySelected
            ? "Consumo de cortesia e passagem salvos! ✅"
            : "Passagem registrada com sucesso! ✅",
          description: data.whatsappSofiaAlertSent
            ? data.postCheckoutNotificationType === "courtesy_only_no_charge"
              ? "Aviso enviado no WhatsApp do hóspede informando que não houve consumo cobrável (apenas itens de cortesia)."
              : `Cobrança do saldo pendente (R$ ${Number(data.statement?.pendingBalance || 0).toFixed(2)}) enviada automaticamente para o WhatsApp do hóspede!`
            : isUnoccupied
            ? "Gravado apenas no sistema/relatório (nenhum WhatsApp disparado)."
            : hasCourtesyCorrection
            ? `Total de cortesias ajustado para 💧 ${semConsumoWaterConsumed}/2 • 🥜 ${semConsumoPeanutsConsumed}/2 no Flat ${semConsumoModalFlat.flatNumber}.`
            : hasCourtesySelected
            ? `Cortesias do Kit de Boas-Vindas registradas no extrato do Flat ${semConsumoModalFlat.flatNumber}.`
            : `Flat ${semConsumoModalFlat.flatNumber} conferido (sem saldo pendente para cobrar no WhatsApp).`
        });
        setSemConsumoModalFlat(null);
        fetchData();
      } else if (res.status === 401 || data?.code === "SHIFT_EXPIRED") {
        setSemConsumoModalFlat(null);
        await handleSwitchRestocker({ expired: true });
        toast({
          title: "Turno anterior encerrado",
          description: "Selecione a operadora de hoje e digite o PIN para iniciar o turno.",
          variant: "destructive"
        });
      } else {
        toast({
          title: "Erro ao registrar passagem",
          description: data.error || "Tente novamente.",
          variant: "destructive"
        });
      }
    } catch (err: any) {
      toast({
        title: "Erro de comunicação",
        description: err.message || "Falha na conexão com o servidor.",
        variant: "destructive"
      });
    } finally {
      setSubmittingInspection(false);
    }
  };

  // Snapshot do que já consta lançado no dia selecionado dentro do modal "Lançar Consumo"
  const launchSavedDaySnapshot = useMemo(() => {
    if (!launchModalFlat) {
      return {
        qtyMap: {} as Record<string, number>,
        paidMap: {} as Record<string, number>,
        productIds: [] as string[],
        summaryText: "",
        totalAmount: 0,
        totalUnits: 0,
        totalLockedPaidUnits: 0,
        hasAnyItems: false,
        isFullyPaidLocked: false,
        hadPriorWa: false
      };
    }
    const isUnocc = launchModalFlat.status === "livre" || launchModalFlat.status === "entrada_hoje";
    const isIntMode = isUnocc && unoccupiedLaunchMode === "internal_adjustment";
    const sourceGroups = isUnocc
      ? unoccupiedLaunchMode === "link_last_reservation"
        ? launchModalFlat.lastDepartedReservation?.dailyLaunches || []
        : launchModalFlat.dailyLaunches || []
      : launchModalFlat.dailyLaunches || [];
    const matchedGroup = sourceGroups.find((g) => g.dateYmd === launchDateYmd);
    const snap = extractGroupPaidSnapshot(matchedGroup, isIntMode);
    const hadPriorWa = isIntMode
      ? false
      : isUnocc && unoccupiedLaunchMode === "link_last_reservation"
      ? Boolean(launchModalFlat.lastDepartedReservation?.hadPriorConsumptionWhatsapp)
      : Boolean(launchModalFlat.hadPriorConsumptionWhatsapp);

    return {
      ...snap,
      hadPriorWa
    };
  }, [launchModalFlat, launchDateYmd, unoccupiedLaunchMode, products]);

  // Se mudar a data ou modo dentro do modal "Lançar Consumo" enquanto estiver em modo correção, sincroniza ou sai do modo correção
  useEffect(() => {
    if (!launchPaidCorrectionMode) return;
    if (launchSavedDaySnapshot.hasAnyItems) {
      setLaunchedQuantities({ ...launchSavedDaySnapshot.qtyMap });
    } else {
      setLaunchPaidCorrectionMode(false);
      setLaunchedQuantities({});
    }
  }, [launchDateYmd, unoccupiedLaunchMode]);

  const hasLaunchPaidCorrectionDiff = useMemo(() => {
    if (!launchPaidCorrectionMode) return false;
    const allIds = new Set([
      ...Object.keys(launchSavedDaySnapshot.qtyMap),
      ...Object.keys(launchedQuantities)
    ]);
    for (const pid of allIds) {
      if ((Number(launchSavedDaySnapshot.qtyMap[pid]) || 0) !== (Number(launchedQuantities[pid]) || 0)) {
        return true;
      }
    }
    return false;
  }, [launchPaidCorrectionMode, launchSavedDaySnapshot.qtyMap, launchedQuantities]);

  // Submit "Lançar Consumo do Dia" (ou Correção do Dia quando launchPaidCorrectionMode estiver ativo)
  const handleSubmitLaunchConsumo = async () => {
    if (!launchModalFlat) return;

    const consumedItemsList = dailyLaunchCalculation.rows
      .filter((r) => r.qty > 0)
      .map((r) => ({
        productId: r.product.id,
        quantity: r.qty
      }));

    const isUnoccupied =
      launchModalFlat.status === "livre" || launchModalFlat.status === "entrada_hoje";
    const targetLaunchSummary = isUnoccupied
      ? unoccupiedLaunchMode === "link_last_reservation"
        ? launchModalFlat.lastDepartedReservation?.welcomeKitSummary
        : null
      : launchModalFlat.welcomeKitSummary;
    const savedLaunchWater = Math.min(2, Math.max(0, Number(targetLaunchSummary?.waterCupsConsumed) || 0));
    const savedLaunchPeanuts = Math.min(2, Math.max(0, Number(targetLaunchSummary?.peanutsConsumed) || 0));
    const hasCourtesyCorrection =
      launchCourtesyCorrectionMode &&
      (welcomeKitWaterConsumed !== savedLaunchWater || welcomeKitPeanutsConsumed !== savedLaunchPeanuts);

    const hasCourtesyConsumed = welcomeKitWaterConsumed > 0 || welcomeKitPeanutsConsumed > 0;

    // Caminho de Correção do Consumo Salvo do Dia (Q6)
    if (launchPaidCorrectionMode) {
      if (!hasLaunchPaidCorrectionDiff && !hasCourtesyCorrection && !hasCourtesyConsumed) {
        toast({
          title: "Nenhuma alteração feita",
          description: "Altere a quantidade de algum item para salvar a correção do dia.",
          variant: "destructive"
        });
        return;
      }

      setSubmittingInspection(true);
      try {
        const headers: Record<string, string> = { "Content-Type": "application/json" };
        if (localToken) headers["x-anserve-token"] = localToken;

        const targetResCode = isUnoccupied
          ? unoccupiedLaunchMode === "link_last_reservation"
            ? launchModalFlat.lastDepartedReservation?.code || ""
            : ""
          : launchModalFlat.currentReservation?.code || "";

        if (hasLaunchPaidCorrectionDiff) {
          const resCorr = await fetch("/api/minibar/inspections/consumption-correction", {
            method: "POST",
            headers,
            credentials: "include",
            body: JSON.stringify({
              flatNumber: launchModalFlat.flatNumber,
              reservationCode: targetResCode,
              targetLastReservationCode:
                isUnoccupied && unoccupiedLaunchMode === "link_last_reservation"
                  ? launchModalFlat.lastDepartedReservation?.code || ""
                  : undefined,
              unoccupiedLaunchMode: isUnoccupied ? unoccupiedLaunchMode : undefined,
              inspectedBy: inspectorName || user?.name || "Repositora Anserve",
              inspectorId: selectedRestockerId || user?.id || undefined,
              launchDate: launchDateYmd || getTodayYmdBr(),
              items: consumedItemsList,
              reason: launchNotes.trim() || undefined,
              sendCorrectionWhatsApp: isManagerRole ? launchSendCorrectionWa : true
            })
          });
          const dataCorr = await resCorr.json().catch(() => ({}));
          if (resCorr.status === 401 || dataCorr?.code === "SHIFT_EXPIRED") {
            setLaunchModalFlat(null);
            await handleSwitchRestocker({ expired: true });
            return;
          }
          if (!resCorr.ok || !dataCorr.success) {
            toast({
              title: "Erro ao corrigir consumo",
              description: dataCorr.error || "Tente novamente.",
              variant: "destructive"
            });
            return;
          }

          if (hasCourtesyCorrection || hasCourtesyConsumed) {
            const nextWaterTotal = launchCourtesyCorrectionMode
              ? welcomeKitWaterConsumed
              : Math.min(2, savedLaunchWater + welcomeKitWaterConsumed);
            const nextPeanutsTotal = launchCourtesyCorrectionMode
              ? welcomeKitPeanutsConsumed
              : Math.min(2, savedLaunchPeanuts + welcomeKitPeanutsConsumed);
            await fetch("/api/minibar/inspections/courtesy-correction", {
              method: "POST",
              headers,
              credentials: "include",
              body: JSON.stringify({
                flatNumber: launchModalFlat.flatNumber,
                reservationCode: targetResCode,
                targetLastReservationCode:
                  isUnoccupied && unoccupiedLaunchMode === "link_last_reservation"
                    ? launchModalFlat.lastDepartedReservation?.code || ""
                    : undefined,
                unoccupiedLaunchMode: isUnoccupied ? unoccupiedLaunchMode : undefined,
                inspectedBy: inspectorName || user?.name || "Repositora Anserve",
                inspectorId: selectedRestockerId || user?.id || undefined,
                launchDate: launchDateYmd || getTodayYmdBr(),
                welcomeKitConsumption: {
                  waterCups: nextWaterTotal,
                  mendoratoPeanuts: nextPeanutsTotal
                }
              })
            }).catch(() => {});
          }

          const newTot = Number(dataCorr.correction?.newDayTotal ?? dailyLaunchCalculation.totalAmount);
          const autoConvCorr = Number(dataCorr.autoConvertedWaterCupsToCourtesy) || 0;
          toast({
            title:
              newTot <= 0.01
                ? `Consumo do dia ${formatYmdToBr(launchDateYmd)} zerado! ✅`
                : `Consumo do dia ${formatYmdToBr(launchDateYmd)} corrigido! ✅`,
            description:
              (autoConvCorr > 0
                ? `🎁 ${autoConvCorr} copo(s) d'água absorvido(s) automaticamente como cortesia (R$ 0,00). `
                : "") +
              (dataCorr.whatsappCorrectionSent
                ? `Novo total do dia: R$ ${newTot.toFixed(2)} • Mensagem explicando a correção enviada ao WhatsApp do hóspede!`
                : `Novo total do dia: R$ ${newTot.toFixed(2)} atualizado no sistema.`)
          });
          setLaunchModalFlat(null);
          fetchData();
          return;
        }
      } catch (err: any) {
        toast({
          title: "Erro de comunicação",
          description: err.message || "Falha na conexão com o servidor.",
          variant: "destructive"
        });
        return;
      } finally {
        setSubmittingInspection(false);
      }
    }

    if (consumedItemsList.length === 0 && !hasCourtesyConsumed && !hasCourtesyCorrection) {
      toast({
        title: "Nenhum consumo informado",
        description: "Selecione ao menos 1 produto pago consumido ou registre/corrija o consumo das cortesias do Kit de Boas-Vindas.",
        variant: "destructive"
      });
      return;
    }

    if (
      isUnoccupied &&
      unoccupiedLaunchMode === "link_last_reservation" &&
      !launchModalFlat.lastDepartedReservation
    ) {
      toast({
        title: "Sem reserva anterior neste flat",
        description: "Escolha 'Ocorrência / Ajuste Interno' para registrar a falta sem vínculo.",
        variant: "destructive"
      });
      return;
    }

    setSubmittingInspection(true);

    try {
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (localToken) headers["x-anserve-token"] = localToken;

      // R4: Reposição da repositora apenas para itens pagos repostos. Cortesias do kit são montadas no turnover pelas camareiras.
      const restockedItems: Array<{ productId: string; quantity: number; isCourtesy?: boolean }> =
        consumedItemsList.map((it) => ({
          productId: it.productId,
          quantity: it.quantity,
          isCourtesy: false
        }));

      const isPostCheckout = Boolean(launchModalFlat.isCheckedOut);
      const targetResCode = isUnoccupied
        ? unoccupiedLaunchMode === "link_last_reservation"
          ? launchModalFlat.lastDepartedReservation?.code || ""
          : ""
        : launchModalFlat.currentReservation?.code || "";

      const isUnoccupiedLinkLast = isUnoccupied && unoccupiedLaunchMode === "link_last_reservation";
      const res = await fetch("/api/minibar/inspections", {
        method: "POST",
        headers,
        credentials: "include",
        body: JSON.stringify({
          flatNumber: launchModalFlat.flatNumber,
          reservationCode: targetResCode,
          targetLastReservationCode: isUnoccupiedLinkLast
            ? launchModalFlat.lastDepartedReservation?.code || ""
            : undefined,
          unoccupiedLaunchMode: isUnoccupied ? unoccupiedLaunchMode : undefined,
          isRetroactivePostCheckout: isUnoccupiedLinkLast ? true : undefined,
          noActiveGuestInFlat: isUnoccupied && !isUnoccupiedLinkLast ? true : undefined,
          notifySofia:
            (isUnoccupied && !isUnoccupiedLinkLast) ||
            (launchCourtesyCorrectionMode && consumedItemsList.length === 0)
              ? false
              : undefined,
          inspectedBy: inspectorName || user?.name || "Repositora Anserve",
          inspectorId: selectedRestockerId || user?.id || undefined,
          status:
            isUnoccupied && unoccupiedLaunchMode === "internal_adjustment"
              ? "ocorrencia_interna"
              : "lancamento_diario",
          isDailyLaunch: true,
          isFinalCheckoutInspection: isUnoccupiedLinkLast ? true : isUnoccupied ? false : isPostCheckout,
          launchDate: launchDateYmd || getTodayYmdBr(),
          welcomeKitMode: launchCourtesyCorrectionMode ? "set_total" : undefined,
          welcomeKitConsumption: {
            waterCups: welcomeKitWaterConsumed,
            mendoratoPeanuts: welcomeKitPeanutsConsumed
          },
          consumedItems: consumedItemsList,
          photos: capturedPhotos,
          notes: launchNotes,
          restockedItems
        })
      });

      const data = await res.json();
      if (res.ok && data.success) {
        const autoConvLaunch = Number(data.autoConvertedWaterCupsToCourtesy) || 0;
        const autoConvPrefix =
          autoConvLaunch > 0
            ? `🎁 ${autoConvLaunch} copo(s) d'água convertido(s) automaticamente para cortesia (R$ 0,00). `
            : "";
        const effectiveChargedAmt = Number(
          data.inspection?.discrepancyTotalAmount ?? dailyLaunchCalculation.totalAmount
        );
        const hasEffectivePaidItems = effectiveChargedAmt > 0.01;
        toast({
          title: isPostCheckout && hasEffectivePaidItems
            ? "Conferência Final Pós-Checkout Concluída! ✅"
            : isUnoccupied
            ? unoccupiedLaunchMode === "internal_adjustment"
              ? `Ocorrência / Ajuste interno registrado no Flat ${launchModalFlat.flatNumber}! 🛠️`
              : `Consumo pós-checkout vinculado à reserva ${targetResCode}! 🔄`
            : !hasEffectivePaidItems && hasCourtesyCorrection
            ? `Cortesia corrigida na estadia! ✅`
            : !hasEffectivePaidItems && (hasCourtesyConsumed || autoConvLaunch > 0)
            ? `Consumo de cortesia salvo (${formatYmdToBr(launchDateYmd)})! 🎁`
            : `Consumo do dia ${formatYmdToBr(launchDateYmd)} lançado! ✅`,
          description:
            autoConvPrefix +
            (isUnoccupied && !isUnoccupiedLinkLast
              ? "Gravado no sistema e nos relatórios, sem disparar WhatsApp automático."
              : isUnoccupiedLinkLast
              ? data.whatsappSofiaAlertSent
                ? `R$ ${effectiveChargedAmt.toFixed(2)} lançado em ${targetResCode} • Cobrança enviada automaticamente no WhatsApp do hóspede!`
                : !hasEffectivePaidItems
                ? `Cortesias atualizadas na reserva ${targetResCode} (R$ 0,00 • sem WhatsApp).`
                : `R$ ${effectiveChargedAmt.toFixed(2)} vinculado à reserva ${targetResCode}.`
              : data.whatsappSofiaAlertSent
              ? data.postCheckoutNotificationType === "daily_summary"
                ? `Resumo diário (R$ ${effectiveChargedAmt.toFixed(2)}) e link de acompanhamento enviados ao WhatsApp do(s) hóspede(s)!`
                : data.postCheckoutNotificationType === "courtesy_only_no_charge"
                ? "Aviso enviado no WhatsApp do hóspede informando que não houve consumo cobrável (apenas itens de cortesia)."
                : data.postCheckoutNotificationType === "remaining_balance"
                ? `Diferença do último dia lançada! Mensagem com o saldo restante (R$ ${Number(data.statement?.pendingBalance || 0).toFixed(2)}) enviada ao WhatsApp do hóspede!`
                : `Total da estadia (R$ ${Number(data.statement?.pendingBalance || effectiveChargedAmt).toFixed(2)}) enviado ao WhatsApp do hóspede com link de pagamento!`
              : !hasEffectivePaidItems && hasCourtesyCorrection
              ? `Total atualizado para 💧 ${welcomeKitWaterConsumed}/2 • 🥜 ${welcomeKitPeanutsConsumed}/2 no Flat ${launchModalFlat.flatNumber} (R$ 0,00).`
              : !hasEffectivePaidItems && (hasCourtesyConsumed || autoConvLaunch > 0)
              ? `Cortesia (R$ 0,00) registrada com sucesso no Flat ${launchModalFlat.flatNumber}.`
              : `R$ ${effectiveChargedAmt.toFixed(2)} adicionado ao extrato do Flat ${launchModalFlat.flatNumber}.`)
        });
        setLaunchModalFlat(null);
        fetchData();
      } else if (res.status === 401 || data?.code === "SHIFT_EXPIRED") {
        setLaunchModalFlat(null);
        await handleSwitchRestocker({ expired: true });
        toast({
          title: "Turno anterior encerrado",
          description: "Selecione a operadora de hoje e digite o PIN para iniciar o turno.",
          variant: "destructive"
        });
      } else {
        toast({
          title: "Erro ao lançar consumo",
          description: data.error || "Tente novamente.",
          variant: "destructive"
        });
      }
    } catch (err: any) {
      toast({
        title: "Erro de comunicação",
        description: err.message || "Falha na conexão com o servidor.",
        variant: "destructive"
      });
    } finally {
      setSubmittingInspection(false);
    }
  };

  const kioskSetupDialogNode = (
    <Dialog open={kioskModalOpen} onOpenChange={setKioskModalOpen}>
      <DialogContent className="sm:max-w-xl max-h-[92vh] overflow-y-auto rounded-3xl p-5 sm:p-6">
        <DialogHeader>
          <DialogTitle className="text-base font-black flex items-center gap-2">
            <Smartphone className="w-5 h-5 text-sky-500" />
            <span>Aparelho Dedicado & Bloqueio em Tela Cheia (Modo Quiosque)</span>
          </DialogTitle>
          <DialogDescription className="text-xs">
            Configure o celular ou tablet da repositora para acessar exclusivamente esta tela em tela inteira e exigir login da operadora todo dia ao iniciar o turno.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-1 text-xs">
          {/* Passo 1: Trava no Sistema + Instalação PWA */}
          <div className="p-3.5 rounded-2xl bg-sky-500/10 border border-sky-500/25 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-sky-500 shrink-0" />
                <span className="font-black text-foreground">
                  1. Modo Quiosque no Sistema (Sem Menus & Turno Diário)
                </span>
              </div>
              <Badge
                className={
                  isKioskMode
                    ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30 text-[10px] font-black"
                    : "bg-slate-500/15 text-muted-foreground border-border text-[10px] font-bold"
                }
              >
                {isKioskMode ? "ATIVO NESTE APARELHO" : "DESATIVADO"}
              </Badge>
            </div>

            <p className="text-[11px] text-muted-foreground leading-relaxed">
              Remove todos os menus externos do sistema, trava o botão Voltar, ativa tela inteira automática e exige que a operadora selecione o nome e digite o PIN <strong>todo dia ao iniciar o turno</strong>.
            </p>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                size="sm"
                onClick={handleLockDeviceReadyForOperator}
                className="rounded-xl text-xs font-bold bg-sky-600 hover:bg-sky-700 text-white h-9"
              >
                <Lock className="w-3.5 h-3.5 mr-1.5" />
                Ativar Quiosque & Ir para Tela de Turno
              </Button>

              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleInstallDedicatedPwa}
                className="rounded-xl text-xs font-bold h-9 border-emerald-500/40 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/10"
              >
                <Download className="w-3.5 h-3.5 mr-1.5" />
                {deferredInstallPrompt ? "Instalar App Dedicado Agora" : "Como Instalar sem Barra do Navegador"}
              </Button>

              {isKioskMode && isManagerRole && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => handleToggleKioskPreference(false)}
                  className="rounded-xl text-xs font-bold h-9 text-muted-foreground"
                >
                  Desativar neste PC
                </Button>
              )}
            </div>
          </div>

          {/* Passo 2: Trava Física dos Botões do Sistema Operacional (Android / iOS) */}
          <div className="p-3.5 rounded-2xl bg-card border border-border space-y-3">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="font-black text-foreground flex items-center gap-1.5">
                <Lock className="w-4 h-4 text-amber-500" />
                2. Travar os Botões do Aparelho (Impedir sair do App)
              </span>

              <div className="flex items-center gap-1 bg-muted p-1 rounded-xl">
                <button
                  type="button"
                  onClick={() => setKioskGuideOsTab("android")}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all ${
                    kioskGuideOsTab === "android"
                      ? "bg-sky-600 text-white shadow-xs"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  🤖 Android / Tablet
                </button>
                <button
                  type="button"
                  onClick={() => setKioskGuideOsTab("ios")}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all ${
                    kioskGuideOsTab === "ios"
                      ? "bg-sky-600 text-white shadow-xs"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  🍎 iPhone / iPad
                </button>
              </div>
            </div>

            {kioskGuideOsTab === "android" ? (
              <div className="space-y-2.5 text-[11px] leading-relaxed text-muted-foreground">
                <div className="p-2.5 rounded-xl bg-muted/50 border border-border space-y-1">
                  <span className="font-black text-foreground block">
                    Opção A — Nativa e Gratuita do Android ("Fixar Aplicativo / Janela"):
                  </span>
                  <ol className="list-decimal pl-4 space-y-1">
                    <li>
                      No Chrome do aparelho, abra <code className="text-sky-600 dark:text-sky-400 font-bold">corpflats.com.br/frigobar-reposicao?kiosk=1</code> e toque em <strong>⋮ → Instalar aplicativo</strong> (cria o app <em>Repositora</em> em tela cheia sem barra de endereço).
                    </li>
                    <li>
                      Vá em <strong>Configurações do Android → Segurança e privacidade → Mais configurações de segurança → Fixar aplicativo</strong> (ou <em>Fixar janela</em>).
                    </li>
                    <li>
                      Ative a função e marque <strong>"Solicitar PIN/Senha do aparelho antes de desfixar"</strong> (senha que somente a gerência sabe).
                    </li>
                    <li>
                      Abra o app <strong>Repositora</strong>, toque no botão de <strong>Apps Recentes ( III )</strong>, toque no <strong>ícone do app no topo</strong> e escolha <strong>"Fixar este aplicativo"</strong>.
                    </li>
                  </ol>
                  <p className="text-[10px] text-emerald-600 dark:text-emerald-400 font-bold pt-1">
                    ✓ Pronto! Os botões Início, Voltar, Trocar de App e Configurações ficam 100% bloqueados pela sua senha.
                  </p>
                </div>

                <div className="p-2.5 rounded-xl bg-amber-500/5 border border-amber-500/20 space-y-1">
                  <span className="font-black text-foreground block">
                    Opção B — Quiosque Hoteleiro Profissional (Fully Kiosk Browser):
                  </span>
                  <p>
                    Para bloqueio corporativo permanente (liga direto na tela mesmo se reiniciar a bateria): instale o app <strong>Fully Kiosk Browser</strong> na Play Store, defina a Start URL <code className="font-bold">https://corpflats.com.br/frigobar-reposicao?kiosk=1</code> e ative o <strong>Kiosk Mode</strong> com PIN do gestor.
                  </p>
                </div>
              </div>
            ) : (
              <div className="p-2.5 rounded-xl bg-muted/50 border border-border space-y-1.5 text-[11px] leading-relaxed text-muted-foreground">
                <span className="font-black text-foreground block">
                  Acesso Guiado Nativo da Apple (iPhone & iPad):
                </span>
                <ol className="list-decimal pl-4 space-y-1">
                  <li>
                    No Safari, abra <code className="text-sky-600 dark:text-sky-400 font-bold">corpflats.com.br/frigobar-reposicao?kiosk=1</code>, toque em <strong>Compartilhar → Adicionar à Tela de Início</strong>.
                  </li>
                  <li>
                    Abra <strong>Ajustes → Acessibilidade → Acesso Guiado</strong>, ative a chave e defina um <strong>Código de Acesso Guiado</strong> exclusivo da gerência.
                  </li>
                  <li>
                    Abra o app <strong>Repositora</strong> na tela inicial e <strong>aperte 3 vezes o botão lateral</strong> para iniciar o Acesso Guiado.
                  </li>
                </ol>
                <p className="text-[10px] text-emerald-600 dark:text-emerald-400 font-bold pt-1">
                  ✓ O iPhone/iPad fica 100% travado apenas nesta tela em tela inteira até você digitar a senha!
                </p>
              </div>
            )}
          </div>
        </div>

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => setKioskModalOpen(false)}
            className="rounded-xl text-xs font-bold"
          >
            Fechar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );

  // PIN Keypad Screen — Login Diário Obrigatório no Início do Turno
  if (!isAuthenticated && !authLoading) {
    return (
      <div className="min-h-[100dvh] bg-slate-950 text-white flex flex-col items-center justify-center p-4 select-none">
        {/* Barra Superior Discreta do Modo Aparelho Dedicado */}
        <div className="w-full max-w-sm flex items-center justify-between gap-2 mb-3 px-1">
          <div className="flex items-center gap-1.5">
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-sky-500/15 border border-sky-500/30 text-[10px] font-black text-sky-300">
              🌅 Turno {formatYmdToBr(todayYmd)}
            </span>
            {isKioskMode && (
              <span className="inline-flex items-center gap-1 px-2 py-1 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-[10px] font-bold text-emerald-300">
                <Lock className="w-2.5 h-2.5" /> Dedicado
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={toggleAppFullscreen}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-[10px] font-bold text-slate-300 transition-all"
              title="Alternar Tela Inteira"
            >
              {isFullscreen ? <Minimize2 className="w-3 h-3 text-sky-400" /> : <Maximize2 className="w-3 h-3 text-sky-400" />}
              <span>{isFullscreen ? "Sair Tela Cheia" : "Tela Inteira"}</span>
            </button>
            <button
              type="button"
              onClick={() => setKioskModalOpen(true)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-[10px] font-bold text-slate-300 transition-all"
              title="Configurar Aparelho Dedicado / Modo Quiosque"
            >
              <Smartphone className="w-3 h-3 text-amber-400" />
              <span>Quiosque</span>
            </button>
          </div>
        </div>

        <div className="w-full max-w-sm bg-slate-900 border border-slate-800 rounded-3xl p-6 shadow-2xl flex flex-col items-center">
          <div className="w-14 h-14 rounded-2xl bg-sky-500/10 border border-sky-500/20 text-sky-400 flex items-center justify-center mb-3">
            <Package className="w-7 h-7" />
          </div>

          <h1 className="text-xl font-black text-center text-white">Início de Turno • Repositora</h1>
          <p className="text-xs text-slate-400 text-center mt-1 mb-4">
            CorpFlats Soho Residence & Anserve • Selecione a operadora do dia e digite seu PIN de 4 dígitos.
          </p>

          {shiftExpiredBanner && (
            <div className="w-full mb-4 p-2.5 rounded-2xl bg-amber-500/10 border border-amber-500/25 text-amber-300 text-[11px] font-bold text-center leading-snug">
              🌅 Novo dia de trabalho ({formatYmdToBr(todayYmd)})! O turno anterior foi encerrado automaticamente. Identifique-se abaixo para iniciar seu turno.
            </div>
          )}

          {/* Seletor de Funcionária */}
          {restockersList.length > 0 && (
            <div className="w-full mb-5 bg-slate-950/70 border border-slate-800 rounded-2xl p-3">
              <div className="flex items-center justify-between mb-2">
                <span className="text-[11px] font-bold text-slate-300 flex items-center gap-1.5">
                  <User className="w-3.5 h-3.5 text-sky-400" />
                  Qual repositora está iniciando o turno hoje?
                </span>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-sky-500/15 text-sky-300 border border-sky-500/25">
                  {restockersList.length} {restockersList.length === 1 ? "cadastrada" : "cadastradas"}
                </span>
              </div>

              <div className="grid grid-cols-1 gap-1.5 max-h-36 overflow-y-auto pr-0.5">
                {restockersList.map((staff) => {
                  const isSelected = Number(selectedRestockerId) === Number(staff.id);
                  return (
                    <button
                      key={staff.id}
                      type="button"
                      onClick={() => {
                        setSelectedRestockerId(Number(staff.id));
                        setPinError(null);
                      }}
                      className={`w-full flex items-center justify-between px-3 py-2 rounded-xl text-left text-xs font-bold transition-all border ${
                        isSelected
                          ? "bg-sky-500/20 border-sky-400 text-white shadow-sm"
                          : "bg-slate-900/80 border-slate-800 text-slate-300 hover:bg-slate-800"
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <div
                          className={`w-6 h-6 rounded-full flex items-center justify-center text-[11px] font-black shrink-0 ${
                            isSelected ? "bg-sky-500 text-white" : "bg-slate-800 text-slate-400"
                          }`}
                        >
                          {(staff.name || staff.username || "R").charAt(0).toUpperCase()}
                        </div>
                        <span className="truncate">{staff.name || staff.username}</span>
                      </div>
                      {isSelected ? (
                        <span className="text-[10px] font-black text-sky-300 flex items-center gap-1 shrink-0">
                          <Check className="w-3.5 h-3.5" /> Selecionada
                        </span>
                      ) : (
                        <span className="text-[10px] text-slate-500 shrink-0">Toque para selecionar</span>
                      )}
                    </button>
                  );
                })}
              </div>

              <p className="text-[10px] text-slate-400 mt-2 leading-snug">
                📲 Ao fazer o 1º login do dia, o resumo de check-outs de hoje é enviado automaticamente para o WhatsApp de Trabalho das Repositoras!
              </p>
            </div>
          )}

          <div className="flex items-center gap-3 mb-5">
            {[0, 1, 2, 3].map((index) => {
              const isFilled = pinInput.length > index;
              return (
                <div
                  key={index}
                  className={`w-4 h-4 rounded-full border-2 transition-all ${
                    isFilled
                      ? "bg-sky-400 border-sky-400 scale-110 shadow-lg shadow-sky-500/40"
                      : "border-slate-700 bg-slate-800/60"
                  }`}
                />
              );
            })}
          </div>

          {pinError && (
            <div className="w-full mb-4 p-3 rounded-xl bg-red-500/10 border border-red-500/20 text-red-400 text-xs font-bold text-center">
              {pinError}
            </div>
          )}

          <div className="grid grid-cols-3 gap-3 w-full max-w-[260px] mb-2">
            {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((num) => (
              <button
                key={num}
                type="button"
                disabled={pinSubmitting}
                onClick={() => handleKeypadPress(num)}
                className="h-16 rounded-2xl bg-slate-800/80 hover:bg-slate-700/80 active:bg-sky-600 text-xl font-black transition-all border border-slate-700/50 shadow-sm"
              >
                {num}
              </button>
            ))}
            <button
              type="button"
              disabled={pinSubmitting}
              onClick={handleKeypadClear}
              className="h-16 rounded-2xl bg-slate-800/40 hover:bg-slate-700 text-xs font-bold text-slate-400 border border-slate-800 transition-all"
            >
              LIMPAR
            </button>
            <button
              type="button"
              disabled={pinSubmitting}
              onClick={() => handleKeypadPress("0")}
              className="h-16 rounded-2xl bg-slate-800/80 hover:bg-slate-700/80 active:bg-sky-600 text-xl font-black transition-all border border-slate-700/50 shadow-sm"
            >
              0
            </button>
            <button
              type="button"
              disabled={pinSubmitting}
              onClick={handleKeypadBackspace}
              className="h-16 rounded-2xl bg-slate-800/40 hover:bg-slate-700 text-xs font-bold text-slate-400 border border-slate-800 transition-all flex items-center justify-center"
            >
              ⌫
            </button>
          </div>
        </div>
        {kioskSetupDialogNode}
      </div>
    );
  }

  const pageMainContent = (
    <div className={`w-full min-w-0 max-w-6xl mx-auto px-3 sm:px-4 py-4 md:py-6 space-y-5 ${isDedicatedScreen ? "pb-10" : "pb-24"}`}>
      {!isDedicatedScreen && <MinibarEcosystemNav currentScreen="reposicao" />}

      {/* Top Header */}
      <div className="bg-card border border-border p-4 md:p-6 rounded-3xl shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-12 h-12 rounded-2xl bg-sky-500/10 border border-sky-500/20 text-sky-600 dark:text-sky-400 flex items-center justify-center shrink-0">
            <Package className="w-6 h-6" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-lg md:text-xl font-black text-foreground">
                Lançamento Diário & Reposição — Anserve
              </h1>
              <Badge className="bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/30 text-[10px] font-bold">
                19 Flats Soho
              </Badge>
              <Badge className="bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30 text-[10px] font-bold">
                👩‍💼 {inspectorName || user?.name || "Repositora Anserve"}
              </Badge>
              <Badge className="bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border-indigo-500/30 text-[10px] font-bold">
                🌅 Turno {formatYmdToBr(shiftDate || todayYmd)}
                {shiftStartedAt ? ` • ${shiftStartedAt}` : ""}
              </Badge>
              {isKioskMode && (
                <Badge className="bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30 text-[10px] font-bold">
                  🔒 Aparelho Dedicado
                </Badge>
              )}
            </div>
            <p className="text-xs text-muted-foreground mt-0.5">
              Flats que já saíram hoje aparecem no topo para conferência final imediata. O turno encerra automaticamente na virada do dia.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Button
            type="button"
            size="sm"
            onClick={() => {
              setRetroInitialFlat("");
              setRetroInitialCode("");
              setRetroModalOpen(true);
            }}
            className="rounded-xl text-xs font-bold h-9 bg-[#0F3D4C] hover:bg-[#091E26] text-white border border-[#C5A059]/40 shadow-xs"
            title="Lançar consumo esquecido para uma reserva que já fez check-out buscando por data, hóspede ou flat"
          >
            <History className="w-3.5 h-3.5 mr-1.5 text-[#E5C98B]" />
            Lançar Pós-Checkout
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={toggleAppFullscreen}
            className="rounded-xl text-xs font-bold h-9 border-sky-500/30 text-sky-700 dark:text-sky-300 hover:bg-sky-500/10"
            title="Ativar ou sair do modo Tela Inteira"
          >
            {isFullscreen ? (
              <>
                <Minimize2 className="w-3.5 h-3.5 mr-1.5" />
                Sair Tela Cheia
              </>
            ) : (
              <>
                <Maximize2 className="w-3.5 h-3.5 mr-1.5" />
                Tela Inteira
              </>
            )}
          </Button>
          {(!isKioskMode || isManagerRole) && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => setKioskModalOpen(true)}
              className="rounded-xl text-xs font-bold h-9 border-indigo-500/30 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-500/10"
              title="Configurar bloqueio de aparelho dedicado em modo quiosque"
            >
              <Smartphone className="w-3.5 h-3.5 mr-1.5" />
              Aparelho Dedicado
            </Button>
          )}
          <Button
            variant="outline"
            size="sm"
            onClick={() => handleSwitchRestocker()}
            className="rounded-xl text-xs font-bold h-9 border-amber-500/30 text-amber-700 dark:text-amber-300 hover:bg-amber-500/10"
          >
            <LogOut className="w-3.5 h-3.5 mr-1.5" />
            Encerrar Turno / Trocar
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={handleToggleRadioAndPush}
            className={`rounded-xl text-xs font-bold h-9 ${
              radioModeOn && pushPermState === "granted"
                ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20"
                : "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300 hover:bg-amber-500/20"
            }`}
            title="Ativa Web Push Real + Modo Rádio para falar em voz alta mesmo com a tela bloqueada"
          >
            {radioModeOn && pushPermState === "granted" ? (
              <>
                <Radio className="w-3.5 h-3.5 mr-1.5 animate-pulse" />
                Rádio + Push Ativo
              </>
            ) : (
              <>
                <BellRing className="w-3.5 h-3.5 mr-1.5" />
                {pushPermState !== "granted" ? "Ativar Push + Tela Bloqueada" : "Modo Rádio Pausado"}
              </>
            )}
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              testVoiceAnnouncement("1004");
              toast({
                title: "Voz de Check-out Ativa",
                description: 'Sintetizando: "Check-out flat 1004"'
              });
            }}
            className="rounded-xl text-xs font-bold h-9 border-emerald-500/30 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/10"
            title="Testar síntese de voz nativa Web Speech"
          >
            <Volume2 className="w-3.5 h-3.5 mr-1.5" />
            Testar Voz
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => fetchData()}
            disabled={refreshing}
            className="rounded-xl text-xs font-bold h-9"
          >
            <RefreshCw className={`w-3.5 h-3.5 mr-1.5 ${refreshing ? "animate-spin" : ""}`} />
            Atualizar
          </Button>
        </div>
      </div>

        {/* Painel Ao Vivo: Resumo de Check-outs de Hoje (Mesmo Resumo Enviado ao WhatsApp de Trabalho) */}
        {checkoutSummary && (() => {
          const doneCheckoutsList = Array.isArray(checkoutSummary.doneCheckouts)
            ? checkoutSummary.doneCheckouts
            : Array.isArray((checkoutSummary as any).checkedOutTodayList)
            ? (checkoutSummary as any).checkedOutTodayList
            : [];
          const pendingCheckoutsList = Array.isArray(checkoutSummary.pendingCheckouts)
            ? checkoutSummary.pendingCheckouts
            : Array.isArray((checkoutSummary as any).pendingCheckoutsTodayList)
            ? (checkoutSummary as any).pendingCheckoutsTodayList
            : [];
          const doneCount = checkoutSummary.doneCount ?? (checkoutSummary as any).checkedOutCount ?? doneCheckoutsList.length;
          const pendingCount = checkoutSummary.pendingCount ?? pendingCheckoutsList.length;

          return (
            <Card className="rounded-3xl border-border bg-card p-3.5 sm:p-4 space-y-2.5 shadow-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Clock className="w-4 h-4 text-sky-500" />
                  <h2 className="text-xs sm:text-sm font-black text-foreground">
                    Resumo de Check-outs de Hoje ({formatYmdToBr(checkoutSummary.todayStr)})
                  </h2>
                </div>
                <div className="flex items-center gap-1.5 flex-wrap">
                  <Badge className="bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30 text-[10px] font-bold">
                    ✅ Já saíram: {doneCount}
                  </Badge>
                  <Badge className="bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30 text-[10px] font-bold">
                    ⏳ Faltam sair hoje: {pendingCount}
                  </Badge>
                </div>
              </div>

              {(doneCheckoutsList.length > 0 || pendingCheckoutsList.length > 0) && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-xs">
                  <div className="p-2.5 rounded-2xl bg-emerald-500/5 border border-emerald-500/20 space-y-1">
                    <span className="text-[11px] font-black text-emerald-700 dark:text-emerald-300 block">
                      ✅ Já saíram hoje ({doneCount}):
                    </span>
                    {doneCheckoutsList.length === 0 ? (
                      <p className="text-[11px] text-muted-foreground">Nenhum check-out concluído ainda.</p>
                    ) : (
                      <div className="flex flex-wrap gap-1.5">
                        {doneCheckoutsList.map((c: any) => (
                          <span
                            key={`${c.flatNumber}-${c.reservationCode}`}
                            className="px-2 py-0.5 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-[11px] font-bold text-emerald-800 dark:text-emerald-200"
                          >
                            Flat {c.flatNumber} • às {c.checkoutTime} ({(c.guestName || "Hóspede").split(" ")[0]})
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="p-2.5 rounded-2xl bg-amber-500/5 border border-amber-500/20 space-y-1">
                    <span className="text-[11px] font-black text-amber-700 dark:text-amber-300 block">
                      ⏳ Faltam sair hoje ({pendingCount}):
                    </span>
                    {pendingCheckoutsList.length === 0 ? (
                      <p className="text-[11px] text-muted-foreground">
                        Todos os check-outs previstos para hoje já saíram!
                      </p>
                    ) : (
                      <div className="flex flex-wrap gap-1.5">
                        {pendingCheckoutsList.map((c: any) => (
                          <span
                            key={`${c.flatNumber}-${c.reservationCode}`}
                            className="px-2 py-0.5 rounded-lg bg-amber-500/15 border border-amber-500/30 text-[11px] font-bold text-amber-800 dark:text-amber-200"
                          >
                            Flat {c.flatNumber} ({(c.guestName || "Hóspede").split(" ")[0]})
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </Card>
          );
        })()}

        {/* Filter Pills, Sort Selector & Search */}
        <search aria-label="Filtrar, ordenar e buscar flats" className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              size="sm"
              variant={statusFilter === "todos" ? "default" : "outline"}
              onClick={() => setStatusFilter("todos")}
              className="h-8 rounded-xl text-xs font-bold"
            >
              Todos ({stats.total})
            </Button>
            <Button
              size="sm"
              variant={statusFilter === "pendentes_hoje" ? "default" : "outline"}
              onClick={() => setStatusFilter("pendentes_hoje")}
              className="h-8 rounded-xl text-xs font-bold border-amber-500/40 text-amber-700 dark:text-amber-300 hover:bg-amber-500/10"
            >
              ⏳ Pendentes Hoje ({stats.pendentesHoje})
            </Button>
            <Button
              size="sm"
              variant={statusFilter === "conferidos_hoje" ? "default" : "outline"}
              onClick={() => setStatusFilter("conferidos_hoje")}
              className="h-8 rounded-xl text-xs font-bold border-emerald-500/40 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/10"
            >
              ✓ Conferidos Hoje ({stats.conferidosHoje})
            </Button>
            <Button
              size="sm"
              variant={statusFilter === "checkout_hoje" ? "default" : "outline"}
              onClick={() => setStatusFilter("checkout_hoje")}
              className="h-8 rounded-xl text-xs font-bold border-red-500/30 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30"
            >
              🔴 Saída Hoje ({stats.checkoutHoje})
            </Button>
            <Button
              size="sm"
              variant={statusFilter === "entrada_hoje" ? "default" : "outline"}
              onClick={() => setStatusFilter("entrada_hoje")}
              className="h-8 rounded-xl text-xs font-bold border-violet-500/40 text-violet-700 dark:text-violet-300 hover:bg-violet-500/10"
            >
              🟣 Entrada Hoje ({stats.entradaHoje})
            </Button>
            <Button
              size="sm"
              variant={statusFilter === "ocupado" ? "default" : "outline"}
              onClick={() => setStatusFilter("ocupado")}
              className="h-8 rounded-xl text-xs font-bold"
            >
              🔵 Ocupados ({stats.ocupados})
            </Button>
            <Button
              size="sm"
              variant={statusFilter === "livre" ? "default" : "outline"}
              onClick={() => setStatusFilter("livre")}
              className="h-8 rounded-xl text-xs font-bold"
            >
              🟢 Livres ({stats.livres})
            </Button>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 min-w-0">
            {/* Seletor de Ordenamento combinável com qualquer filtro (salvo no aparelho) */}
            <div className="flex items-center gap-2 bg-card border border-border rounded-xl px-3 py-1.5 w-full sm:w-auto min-w-0 max-w-full">
              <ArrowUpDown className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400 shrink-0" aria-hidden="true" />
              <label htmlFor="anserve-sort-select" className="text-[11px] font-black text-muted-foreground shrink-0">
                Ordenar:
              </label>
              <select
                id="anserve-sort-select"
                value={sortMode}
                onChange={(e) => handleChangeSortMode(e.target.value as RestockerSortMode)}
                className="bg-transparent text-xs font-bold text-foreground outline-none flex-1 min-w-0 w-full max-w-full sm:w-auto sm:flex-initial cursor-pointer truncate"
              >
                <option value="prioridade">⚡ Prioridade Operacional (Saídas no topo)</option>
                <option value="menor_maior">⬆️ Menor → Maior (101 → 1304 • Subindo)</option>
                <option value="maior_menor">⬇️ Maior → Menor (1304 → 101 • Descendo)</option>
              </select>
            </div>

            <div className="relative w-full sm:w-64">
              <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              <Input
                type="search"
                aria-label="Buscar flat ou hóspede"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                placeholder="Buscar flat ou hóspede..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="h-9 pl-9 text-xs rounded-xl"
              />
            </div>
          </div>
        </search>

        {/* Flats Grid */}
        {loading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {[1, 2, 3, 4, 5, 6].map((i) => (
              <div key={i} className="h-44 bg-muted/30 rounded-3xl animate-pulse border border-border" />
            ))}
          </div>
        ) : filteredFlats.length === 0 ? (
          <div className="bg-card border border-border rounded-3xl p-10 text-center space-y-3">
            <Package className="w-10 h-10 text-muted-foreground mx-auto" />
            <h3 className="text-sm font-bold text-foreground">Nenhum flat localizado</h3>
            <p className="text-xs text-muted-foreground">Tente alterar os filtros ou o termo de busca.</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
            {filteredFlats.map((flat) => {
              const isCheckout = flat.status === "checkout_hoje";
              const isEntradaHoje = flat.status === "entrada_hoje";
              const isOcupado = flat.status === "ocupado";
              const isLivre = flat.status === "livre";
              const dailyGroups = Array.isArray(flat.dailyLaunches) ? flat.dailyLaunches : [];
              const courtesyWaterCount = Number(flat.welcomeKitSummary?.waterCupsConsumed) || 0;
              const courtesyPeanutsCount = Number(flat.welcomeKitSummary?.peanutsConsumed) || 0;
              const hasCourtesyOnCard =
                courtesyWaterCount > 0 ||
                courtesyPeanutsCount > 0 ||
                (Array.isArray(flat.consumedCourtesyItems) && flat.consumedCourtesyItems.length > 0);
              const hasAnyConsumptionOnCard =
                dailyGroups.length > 0 ||
                hasCourtesyOnCard ||
                Boolean(flat.linkedCorrectionToday && flat.lastDepartedReservation);
              const pendingVal = Number(flat.pendingBalance) || 0;
              const paidVal = Number(flat.totalPaidAmount || flat.declaredAmount) || 0;
              const doneToday = isInspectedToday(flat);
              const realDoneToday = isRealInspectedToday(flat);
              const skippedToday = isSkippedToday(flat);
              const guestDndLocked = isGuestDndLocked(flat);
              const skipStatus = skippedToday ? flat.todaySkipStatus : null;

              return (
                <Card
                  key={flat.flatNumber}
                  className={`rounded-3xl border transition-all duration-200 overflow-hidden ${
                    guestDndLocked
                      ? "border-2 border-rose-600 bg-rose-500/10 shadow-md shadow-rose-500/15"
                      : !doneToday && (flat.isPriorityCheckinToday || flat.isCleanAwaitingMinibarForCheckin)
                      ? "border-2 border-red-600 bg-red-500/10 shadow-lg shadow-red-500/20"
                      : flat.isCheckedOut && !doneToday
                      ? "border-rose-500/60 bg-rose-500/5 shadow-md shadow-rose-500/10"
                      : flat.isCheckedOut && doneToday
                      ? "border-emerald-500/40 bg-emerald-500/5"
                      : skippedToday
                      ? "border-amber-500/50 bg-amber-500/5"
                      : isCheckout
                      ? "border-red-500/40 bg-red-500/5 shadow-xs"
                      : isEntradaHoje
                      ? "border-violet-500/35 bg-violet-500/5 hover:border-violet-500/55"
                      : isOcupado
                      ? "border-blue-500/20 bg-card hover:border-blue-500/40"
                      : "border-border bg-card"
                  }`}
                >
                  <CardHeader className="p-3.5 pb-2">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-base font-black text-foreground">
                          Flat {flat.flatNumber}
                        </span>
                        {flat.isCheckedOut ? (
                          <Badge className="bg-rose-600 text-white border-none text-[10px] font-black">
                            🚨 Saiu {flat.checkoutTime ? `às ${flat.checkoutTime}` : "Hoje"}
                          </Badge>
                        ) : isCheckout ? (
                          <Badge className="bg-red-600 text-white border-none text-[10px] font-black uppercase tracking-wider">
                            SAÍDA HOJE
                          </Badge>
                        ) : isEntradaHoje ? (
                          <Badge className="bg-violet-600 text-white border-none text-[10px] font-black uppercase tracking-wider">
                            ENTRADA HOJE
                          </Badge>
                        ) : isOcupado ? (
                          <Badge className="bg-blue-600/15 text-blue-700 dark:text-blue-300 border-blue-500/30 text-[10px] font-black uppercase tracking-wider">
                            OCUPADO
                          </Badge>
                        ) : (
                          <Badge className="bg-emerald-600/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30 text-[10px] font-black uppercase tracking-wider">
                            LIVRE
                          </Badge>
                        )}

                        {/* Indicador claro se está com Não Perturbe do hóspede, NQ, NP, conferido hoje ou pendente hoje (em TODOS os flats) */}
                        {guestDndLocked ? (
                          <Badge className="bg-rose-600 text-white border-none text-[10px] font-black animate-pulse">
                            🔕 NÃO PERTURBE
                          </Badge>
                        ) : skipStatus === "nq" ? (
                          <Badge className="bg-amber-600 text-white border-none text-[10px] font-black">
                            🚫 NQ Hoje
                          </Badge>
                        ) : skipStatus === "np" ? (
                          <Badge className="bg-rose-600 text-white border-none text-[10px] font-black">
                            🔕 NP Hoje
                          </Badge>
                        ) : realDoneToday ? (
                          <Badge className="bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30 text-[10px] font-black">
                            ✓ Conferido Hoje
                          </Badge>
                        ) : (
                          <Badge className="bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/30 text-[10px] font-bold">
                            ⏳ Pendente Hoje
                          </Badge>
                        )}
                        {!doneToday && flat.isPriorityCheckinToday && (
                          <Badge
                            className="bg-red-600 text-white border-none text-[10px] font-black animate-pulse"
                            title={flat.priorityReason || "Prioridade máxima para liberar entrada antecipada"}
                          >
                            🔥 PRIORIDADE
                          </Badge>
                        )}
                        {!doneToday && flat.isCleanAwaitingMinibarForCheckin && (
                          <Badge
                            className="bg-emerald-600 text-white border-none text-[10px] font-black"
                            title="A limpeza já foi concluída! Falta apenas a conferência do frigobar para liberar o WhatsApp de Flat Pronto ao hóspede."
                          >
                            🧹✅ JÁ LIMPO • LIBERAR CHECK-IN
                          </Badge>
                        )}
                        {!doneToday && flat.isDirect10hCheckinToday && (
                          <Badge
                            className="bg-sky-600 text-white border-none text-[10px] font-black"
                            title="Reserva WhatsApp / Site Oficial com direito a Early Check-in a partir das 10:00"
                          >
                            ⚡ Entrada 10h
                          </Badge>
                        )}
                        {flat.isRoomTransferOut && (
                          <Badge
                            variant="outline"
                            className="bg-gradient-to-r from-amber-500/20 to-indigo-500/20 text-indigo-900 dark:text-amber-200 border-amber-500/60 dark:border-indigo-400/60 text-[10px] font-black"
                            title={
                              flat.activeReservationCode
                                ? `Saída por troca de quarto • Reserva ativa ${flat.activeReservationCode} segue no Flat ${flat.transferredToFlatNumber || ""}`
                                : `Saída por troca de quarto para o Flat ${flat.transferredToFlatNumber || ""}`
                            }
                          >
                            🔄 Troca de Quarto (mudou p/ Flat {flat.transferredToFlatNumber || "?"})
                          </Badge>
                        )}
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        {paidVal > 0 && (
                          <Badge className="bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30 text-[10px] font-black">
                            R$ {paidVal.toFixed(2)} Pago
                          </Badge>
                        )}
                        {pendingVal > 0 && (
                          <Badge className="bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30 text-[10px] font-black">
                            R$ {pendingVal.toFixed(2)} A pagar
                          </Badge>
                        )}
                      </div>
                    </div>

                    {flat.currentReservation ? (
                      <div className="mt-1 flex items-center justify-between text-xs text-muted-foreground">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="font-bold text-foreground truncate max-w-[175px]">
                            {flat.currentReservation.guestName}
                          </span>
                          {(flat.currentReservation.numGuests || 1) > 1 && (
                            <Badge variant="outline" className="text-[9px] px-1.5 py-0 h-4 shrink-0">
                              <Users className="w-2.5 h-2.5 mr-0.5" />
                              {flat.currentReservation.numGuests} hósp.
                            </Badge>
                          )}
                          {isEntradaHoje && flat.scheduledCheckinTime && (
                            <span className="text-[10px] font-bold text-violet-600 dark:text-violet-300 shrink-0">
                              • prev. {flat.scheduledCheckinTime}
                            </span>
                          )}
                        </div>
                        <span className="font-mono text-[11px] shrink-0">{flat.currentReservation.code}</span>
                      </div>
                    ) : (
                      <div className="mt-1 flex items-center justify-between text-xs text-muted-foreground gap-2">
                        <span>Sem hóspede no flat no momento</span>
                        {flat.lastDepartedReservation && (
                          <span className="text-[10px] font-semibold truncate max-w-[160px]" title={`Última saída: ${flat.lastDepartedReservation.guestName} (${flat.lastDepartedReservation.code})`}>
                            Últ.: {flat.lastDepartedReservation.guestName.split(" ")[0]} ({flat.lastDepartedReservation.checkOutBr || ""})
                          </span>
                        )}
                      </div>
                    )}

                    {/* Indicadores de Dobradinha (Q2) */}
                    {flat.previousCheckoutInspectedToday && (
                      <div className="mt-1.5 px-2.5 py-1 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-[10px] font-bold text-emerald-700 dark:text-emerald-300 flex items-center justify-between gap-2">
                        <span>
                          ✓ Saída anterior ({flat.previousCheckoutInspectedToday.guestName.split(" ")[0]}
                          {flat.previousCheckoutInspectedToday.checkoutTime
                            ? ` às ${flat.previousCheckoutInspectedToday.checkoutTime}`
                            : ""}) conferida
                        </span>
                        <span className="font-mono opacity-80">{flat.previousCheckoutInspectedToday.reservationCode}</span>
                      </div>
                    )}

                    {flat.nextCheckinTodayReservation && isCheckout && (
                      <div className="mt-1.5 px-2.5 py-1 rounded-xl bg-violet-500/10 border border-violet-500/30 text-[10px] font-bold text-violet-700 dark:text-violet-300 flex items-center justify-between gap-2">
                        <span>
                          🔄 Dobradinha hoje: entra {flat.nextCheckinTodayReservation.guestName.split(" ")[0]}
                        </span>
                        {flat.nextCheckinTodayReservation.scheduledCheckinTime && (
                          <span>prev. {flat.nextCheckinTodayReservation.scheduledCheckinTime}</span>
                        )}
                      </div>
                    )}
                  </CardHeader>

                  <CardContent className="p-3.5 pt-1.5 space-y-2.5">
                    {/* AVISO GIGANTE DE NÃO PERTURBE ATIVADO PELO HÓSPEDE NO PORTAL */}
                    {guestDndLocked && (
                      <div className="p-4 rounded-2xl bg-rose-600 text-white border-2 border-rose-800 shadow-lg space-y-1.5 text-center">
                        <div className="flex items-center justify-center gap-2 text-sm sm:text-base font-black uppercase tracking-wide">
                          <BellOff className="w-6 h-6 shrink-0 animate-bounce" />
                          <span>🔕 NÃO PERTURBE ATIVO</span>
                        </div>
                        <p className="text-xs sm:text-sm font-black leading-snug bg-rose-950/40 rounded-xl py-1.5 px-2">
                          NÃO BATER E NÃO ENTRAR NO QUARTO!
                        </p>
                        <p className="text-[11px] font-semibold text-rose-100 leading-tight">
                          Hóspede ativou pelo portal ({flat.guestDoNotDisturbMode === "today" ? "Apenas Hoje" : "Toda a Estadia"}).
                          {isCheckout ? " Será liberado automaticamente assim que fizer check-out." : " Dispensado da fila de hoje."}
                        </p>
                      </div>
                    )}

                    {/* SELO VISÍVEL QUANDO A REPOSITORA MARCOU NQ OU NP HOJE */}
                    {!guestDndLocked && skippedToday && flat.todaySkipInspection && (
                      <div
                        className={`p-3 rounded-2xl border flex items-center justify-between gap-2 ${
                          skipStatus === "nq"
                            ? "bg-amber-500/15 border-amber-500/40 text-amber-950 dark:text-amber-200"
                            : "bg-rose-500/15 border-rose-500/40 text-rose-950 dark:text-rose-200"
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-black flex items-center gap-1.5">
                            {skipStatus === "nq" ? (
                              <>
                                <Ban className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                                <span>🚫 NQ — Hóspede Não Quis Reposição</span>
                              </>
                            ) : (
                              <>
                                <BellOff className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
                                <span>🔕 NP — Plaquinha Não Perturbe</span>
                              </>
                            )}
                          </div>
                          <span className="text-[10px] opacity-85 block mt-0.5">
                            Marcado hoje
                            {flat.todaySkipInspection.inspectedAt
                              ? ` às ${new Date(flat.todaySkipInspection.inspectedAt).toLocaleTimeString("pt-BR", {
                                  hour: "2-digit",
                                  minute: "2-digit"
                                })}`
                              : ""}
                            {flat.todaySkipInspection.inspectorName
                              ? ` por ${flat.todaySkipInspection.inspectorName.split(" ")[0]}`
                              : ""}
                          </span>
                        </div>

                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={undoingSkipFlat === flat.flatNumber}
                          onClick={() => handleUndoSkipMark(flat)}
                          className="h-7 px-2.5 rounded-xl text-[11px] font-bold shrink-0 gap-1 bg-background/80"
                        >
                          {undoingSkipFlat === flat.flatNumber ? (
                            <RefreshCw className="w-3 h-3 animate-spin" />
                          ) : (
                            <RotateCcw className="w-3 h-3" />
                          )}
                          <span>Desfazer</span>
                        </Button>
                      </div>
                    )}

                    {/* Consumo Lançado Separado por Dia + Cortesias + Botão "Ver Consumo" (abre janelinha sem sair da tela) */}
                    <div className="p-2.5 rounded-2xl bg-muted/40 border border-border text-xs space-y-2">
                      <div className="flex items-center justify-between gap-2 text-[11px]">
                        <span className="text-muted-foreground font-bold flex items-center gap-1 min-w-0">
                          <Calendar className="w-3.5 h-3.5 text-sky-500 shrink-0" />
                          <span className="truncate">
                            {isLivre || isEntradaHoje ? "Consumo / Conferência:" : "Consumo por dia:"}
                          </span>
                        </span>

                        <div className="flex items-center gap-1.5 shrink-0">
                          {Number(flat.totalLaunchedAmount || 0) > 0 && (
                            <span className="font-black font-mono text-sky-600 dark:text-sky-400">
                              R$ {Number(flat.totalLaunchedAmount || 0).toFixed(2)}
                            </span>
                          )}
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => setViewConsumptionModalFlat(flat)}
                            className="h-6 px-2 rounded-lg text-[10px] font-black border-sky-500/40 text-sky-700 dark:text-sky-300 hover:bg-sky-500/10 gap-1"
                          >
                            <Eye className="w-3 h-3" />
                            <span>
                              Ver Consumo
                              {dailyGroups.length > 0 ? ` (${dailyGroups.length}d)` : ""}
                            </span>
                          </Button>
                        </div>
                      </div>

                      {/* Resumo das Cortesias Consumidas (Kit de Boas-Vindas) diretamente no Card */}
                      {hasCourtesyOnCard && (
                        <div className="px-2 py-1.5 rounded-xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-between gap-2 text-[10px]">
                          <span className="font-black text-amber-800 dark:text-amber-300 flex items-center gap-1">
                            <Gift className="w-3 h-3 shrink-0" />
                            <span>Cortesias:</span>
                          </span>
                          <span className="font-bold text-foreground">
                            💧 {courtesyWaterCount}/2 Água • 🥜 {courtesyPeanutsCount}/2 Amendoim
                          </span>
                        </div>
                      )}

                      {/* Resumo por dia visível no card (até 2 dias inline; se houver mais, clique em Ver Consumo abre rolagem completa) */}
                      {dailyGroups.length > 0 ? (
                        <div className="space-y-1.5 pt-0.5">
                          {dailyGroups.slice(-2).map((g) => {
                            const dayAmt = Number(g.totalDayAmount || 0);
                            const dayItems = Array.isArray(g.items) ? g.items : [];
                            const allInternalDay =
                              dayAmt === 0 &&
                              dayItems.length > 0 &&
                              dayItems.every((x) => x.isInternalAdjustment || x.paymentStatus === "ajuste_interno");
                            return (
                              <div
                                key={g.dateYmd}
                                className="p-2 rounded-xl bg-background/85 border border-border/80 space-y-1"
                              >
                                <div className="flex items-center justify-between text-[10px] font-black text-sky-600 dark:text-sky-400">
                                  <span>📅 Dia {g.dateBr}</span>
                                  <span>
                                    {dayAmt > 0
                                      ? `R$ ${dayAmt.toFixed(2)}`
                                      : allInternalDay
                                      ? "Ajuste / R$ 0,00"
                                      : "Cortesia / R$ 0,00"}
                                  </span>
                                </div>
                                <div className="flex flex-wrap gap-1">
                                  {dayItems.map((it, idx) => (
                                    <span
                                      key={`${it.orderId}-${it.productId}-${idx}`}
                                      className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                                        it.isInternalAdjustment || it.paymentStatus === "ajuste_interno"
                                          ? "bg-purple-500/15 text-purple-700 dark:text-purple-300 border border-purple-500/25"
                                          : it.isCourtesy
                                          ? "bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/25"
                                          : it.paymentStatus === "pago"
                                          ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                                          : "bg-sky-500/15 text-sky-800 dark:text-sky-300"
                                      }`}
                                    >
                                      {it.isInternalAdjustment || it.paymentStatus === "ajuste_interno"
                                        ? "🛠️ "
                                        : it.isCourtesy
                                        ? "🎁 "
                                        : ""}
                                      {it.quantity}x {it.productName}
                                    </span>
                                  ))}
                                </div>
                              </div>
                            );
                          })}
                          {dailyGroups.length > 2 && (
                            <button
                              type="button"
                              onClick={() => setViewConsumptionModalFlat(flat)}
                              className="w-full text-center text-[10px] font-black text-sky-600 dark:text-sky-400 hover:underline pt-0.5"
                            >
                              + {dailyGroups.length - 2} {dailyGroups.length - 2 === 1 ? "dia anterior" : "dias anteriores"} • Toque em Ver Consumo
                            </button>
                          )}
                        </div>
                      ) : !hasAnyConsumptionOnCard ? (
                        <div className="text-[11px] text-muted-foreground">
                          Sem consumo lançado
                        </div>
                      ) : null}

                      {flat.linkedCorrectionToday && flat.lastDepartedReservation && (
                        <div className="px-2 py-1 rounded-xl bg-indigo-500/10 border border-indigo-500/30 text-[10px] font-bold text-indigo-700 dark:text-indigo-300 flex items-center justify-between gap-2">
                          <span>🔄 Correção vinculada à última reserva ({flat.lastDepartedReservation.code})</span>
                          <button
                            type="button"
                            onClick={() => setViewConsumptionModalFlat(flat)}
                            className="underline font-black shrink-0"
                          >
                            Ver
                          </button>
                        </div>
                      )}

                      {flat.lastInspection && (
                        <div className="flex items-center justify-between text-[10px] pt-1 border-t border-border/50">
                          <span className="text-muted-foreground">Última passagem:</span>
                          <span className="font-bold text-emerald-600 dark:text-emerald-400">
                            ✓ {flat.lastInspection.launchDateBr ||
                              new Date(flat.lastInspection.inspectedAt).toLocaleDateString("pt-BR", {
                                day: "2-digit",
                                month: "2-digit"
                              })}
                            {flat.lastInspection.inspectorName ? ` (${flat.lastInspection.inspectorName.split(" ")[0]})` : ""}
                          </span>
                        </div>
                      )}
                    </div>

                    {/* Botões de Ação da Repositora (Habilitados em TODOS os flats, inclusive LIVRE e ENTRADA HOJE!) */}
                    {guestDndLocked ? (
                      <div className="p-2.5 rounded-2xl bg-rose-500/10 border border-rose-500/30 text-center text-[11px] font-bold text-rose-700 dark:text-rose-300 flex items-center justify-center gap-1.5">
                        <Lock className="w-3.5 h-3.5 shrink-0" />
                        <span>Ações bloqueadas enquanto Não Perturbe estiver ativo</span>
                      </div>
                    ) : (
                      <div className="space-y-2">
                        <div className="grid grid-cols-2 gap-2">
                          <Button
                            size="sm"
                            onClick={() => handleOpenLaunchConsumo(flat)}
                            className="rounded-2xl text-xs font-bold bg-[#0F3D4C] hover:bg-[#091E26] text-white h-9 shadow-xs"
                          >
                            <Plus className="w-3.5 h-3.5 mr-1" aria-hidden="true" />
                            {isLivre || isEntradaHoje ? "Lançar Falta" : "Lançar Consumo"}
                          </Button>

                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => handleOpenSemConsumo(flat)}
                            className="rounded-2xl text-xs font-bold border-emerald-500/40 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 h-9"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5 mr-1" aria-hidden="true" />
                            {isLivre || isEntradaHoje ? "Conforme" : "Sem Consumo"}
                          </Button>
                        </div>

                        {/* Atalho direto para lançar consumo pós-check-out na última reserva que saiu do flat */}
                        {(isLivre || isEntradaHoje) && flat.lastDepartedReservation && (
                          <Button
                            type="button"
                            size="sm"
                            variant={flat.lastDepartedReservation.hasFinalCheckoutInspection ? "outline" : "default"}
                            onClick={() => handleOpenLaunchConsumo(flat, "link_last_reservation")}
                            className={`w-full rounded-2xl text-[11px] font-bold h-9 gap-1.5 ${
                              flat.lastDepartedReservation.hasFinalCheckoutInspection
                                ? "border-[#0F3D4C]/35 text-[#0F3D4C] dark:border-[#C5A059]/45 dark:text-[#E5C98B] hover:bg-[#0F3D4C]/10"
                                : "bg-[#091E26] hover:bg-[#0F3D4C] text-[#E5C98B] border border-[#C5A059]/50 shadow-xs"
                            }`}
                          >
                            <History className="w-3.5 h-3.5 text-[#C5A059] shrink-0" aria-hidden="true" />
                            <span className="truncate">
                              Lançar Consumo p/ {flat.lastDepartedReservation.guestName.split(" ")[0]}
                              {flat.lastDepartedReservation.checkOutBr ? ` (saída ${flat.lastDepartedReservation.checkOutBr})` : ""}
                            </span>
                            <span className="sr-only"> no Flat {flat.flatNumber}</span>
                          </Button>
                        )}

                        {/* Botões NQ e NP: exibidos apenas quando há hóspede hospedado no quarto (Ocupado ou Saída Hoje antes do check-out) */}
                        {(isOcupado || isCheckout) && !flat.isCheckedOut && (
                          <div className="grid grid-cols-2 gap-2">
                            <Button
                              type="button"
                              size="sm"
                              variant={skipStatus === "nq" ? "default" : "outline"}
                              onClick={() => setConfirmSkipTarget({ flat, type: "nq" })}
                              className={`rounded-2xl text-xs font-black h-9 gap-1.5 ${
                                skipStatus === "nq"
                                  ? "bg-amber-600 hover:bg-amber-700 text-white"
                                  : "border-amber-500/45 text-amber-800 dark:text-amber-300 hover:bg-amber-500/15"
                              }`}
                              title="Marcar que o hóspede não quis reposição/conferência hoje"
                            >
                              <Ban className="w-3.5 h-3.5 shrink-0" />
                              <span>NQ (Não Quis)</span>
                            </Button>

                            <Button
                              type="button"
                              size="sm"
                              variant={skipStatus === "np" ? "default" : "outline"}
                              onClick={() => setConfirmSkipTarget({ flat, type: "np" })}
                              className={`rounded-2xl text-xs font-black h-9 gap-1.5 ${
                                skipStatus === "np"
                                  ? "bg-rose-600 hover:bg-rose-700 text-white"
                                  : "border-rose-500/45 text-rose-700 dark:text-rose-300 hover:bg-rose-500/15"
                              }`}
                              title="Marcar que o quarto está com plaquinha de Não Perturbe"
                            >
                              <BellOff className="w-3.5 h-3.5 shrink-0" />
                              <span>NP (Não Perturbe)</span>
                            </Button>
                          </div>
                        )}
                      </div>
                    )}
                  </CardContent>
                </Card>
              );
            })}
          </div>
        )}

        {/* Modal 0: Janelinha "Ver Consumo" Separado por Dia + Cortesias (Sem sair da tela, com barra de rolagem) */}
        <Dialog
          open={Boolean(viewConsumptionModalFlat)}
          onOpenChange={(open) => {
            if (!open) setViewConsumptionModalFlat(null);
          }}
        >
          <DialogContent className="sm:max-w-lg max-h-[90dvh] overflow-y-auto overscroll-contain rounded-3xl p-4 sm:p-6">
            <DialogHeader>
              <DialogTitle className="text-base font-black flex items-center gap-2">
                <Eye className="w-5 h-5 text-sky-600 shrink-0" />
                <span>Consumo por Dia — Flat {viewConsumptionModalFlat?.flatNumber}</span>
              </DialogTitle>
              <DialogDescription className="text-xs">
                {viewConsumptionModalFlat?.currentReservation
                  ? `Hóspede: ${viewConsumptionModalFlat.currentReservation.guestName} (${viewConsumptionModalFlat.currentReservation.code})`
                  : "Flat sem hóspede ativo no momento • Histórico de conferência / ajustes de hoje"}
              </DialogDescription>
            </DialogHeader>

            {viewConsumptionModalFlat && (() => {
              const modalGroups = Array.isArray(viewConsumptionModalFlat.dailyLaunches)
                ? viewConsumptionModalFlat.dailyLaunches
                : [];
              const isUnoccupiedModal =
                viewConsumptionModalFlat.status === "livre" ||
                viewConsumptionModalFlat.status === "entrada_hoje";
              const intWater = Number(viewConsumptionModalFlat.internalWelcomeKitToday?.waterCups) || 0;
              const intPeanuts = Number(viewConsumptionModalFlat.internalWelcomeKitToday?.mendoratoPeanuts) || 0;
              const cWater = isUnoccupiedModal
                ? intWater
                : Number(viewConsumptionModalFlat.welcomeKitSummary?.waterCupsConsumed) || 0;
              const cPeanuts = isUnoccupiedModal
                ? intPeanuts
                : Number(viewConsumptionModalFlat.welcomeKitSummary?.peanutsConsumed) || 0;
              const primaryEditTarget: "current" | "internal" | null =
                !isUnoccupiedModal &&
                Boolean(viewConsumptionModalFlat.currentReservation) &&
                !isGuestDndLocked(viewConsumptionModalFlat)
                  ? "current"
                  : isUnoccupiedModal && (intWater > 0 || intPeanuts > 0 || viewModalEditingTarget === "internal")
                  ? "internal"
                  : null;
              const isEditingPrimaryCourtesy =
                primaryEditTarget !== null && viewModalEditingTarget === primaryEditTarget;

              const totLaunched = Number(viewConsumptionModalFlat.totalLaunchedAmount || 0);
              const totPaid = Number(viewConsumptionModalFlat.totalPaidAmount || viewConsumptionModalFlat.declaredAmount || 0);
              const totPending = Number(viewConsumptionModalFlat.pendingBalance || 0);
              const lastDep = viewConsumptionModalFlat.lastDepartedReservation;
              const lastDepWater = Number(lastDep?.welcomeKitSummary?.waterCupsConsumed) || 0;
              const lastDepPeanuts = Number(lastDep?.welcomeKitSummary?.peanutsConsumed) || 0;
              const isEditingLastDepCourtesy = viewModalEditingTarget === "last_departed";
              const lastDepHasData = Boolean(
                lastDep &&
                  ((Array.isArray(lastDep.dailyLaunches) && lastDep.dailyLaunches.length > 0) ||
                    (Array.isArray(lastDep.consumedCourtesyItems) && lastDep.consumedCourtesyItems.length > 0) ||
                    lastDepWater > 0 ||
                    lastDepPeanuts > 0 ||
                    isEditingLastDepCourtesy)
              );
              const showLastDepSection = Boolean(
                lastDepHasData &&
                  (viewConsumptionModalFlat.linkedCorrectionToday ||
                    Boolean(viewConsumptionModalFlat.previousCheckoutInspectedToday) ||
                    viewConsumptionModalFlat.status === "livre" ||
                    viewConsumptionModalFlat.status === "entrada_hoje" ||
                    isEditingLastDepCourtesy)
              );

              return (
                <div className="space-y-3.5 py-1 text-xs min-w-0">
                  {/* Resumo Financeiro da Estadia */}
                  <div className="grid grid-cols-3 gap-2">
                    <div className="p-2.5 rounded-2xl bg-muted/50 border border-border text-center">
                      <span className="text-[10px] text-muted-foreground block font-semibold">Total Lançado</span>
                      <strong className="text-sm font-black font-mono text-foreground">
                        R$ {totLaunched.toFixed(2)}
                      </strong>
                    </div>
                    <div className="p-2.5 rounded-2xl bg-emerald-500/10 border border-emerald-500/25 text-center">
                      <span className="text-[10px] text-emerald-700 dark:text-emerald-300 block font-semibold">Já Pago</span>
                      <strong className="text-sm font-black font-mono text-emerald-700 dark:text-emerald-300">
                        R$ {totPaid.toFixed(2)}
                      </strong>
                    </div>
                    <div className="p-2.5 rounded-2xl bg-amber-500/10 border border-amber-500/25 text-center">
                      <span className="text-[10px] text-amber-800 dark:text-amber-300 block font-semibold">A Pagar</span>
                      <strong className="text-sm font-black font-mono text-amber-700 dark:text-amber-300">
                        R$ {totPending.toFixed(2)}
                      </strong>
                    </div>
                  </div>

                  {/* Consumo das Cortesias (Kit de Boas-Vindas) */}
                  <div className="p-3 rounded-2xl bg-gradient-to-r from-amber-500/10 via-sky-500/10 to-transparent border border-amber-500/30 space-y-2.5">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <span className="font-black text-foreground flex items-center gap-1.5">
                        <Gift className="w-4 h-4 text-amber-600 shrink-0" aria-hidden="true" />
                        <span>
                          {isUnoccupiedModal && (intWater > 0 || intPeanuts > 0)
                            ? "Baixa Interna de Cortesias Hoje (Sem Hóspede)"
                            : "Consumo das Cortesias (Kit Boas-Vindas)"}
                        </span>
                      </span>
                      <div className="flex items-center gap-1.5">
                        {primaryEditTarget !== null && (
                          <button
                            type="button"
                            aria-pressed={isEditingPrimaryCourtesy}
                            onClick={() => {
                              if (isEditingPrimaryCourtesy) {
                                setViewModalEditingTarget(null);
                              } else {
                                setViewModalEditWater(cWater);
                                setViewModalEditPeanuts(cPeanuts);
                                setViewModalEditingTarget(primaryEditTarget);
                              }
                            }}
                            className={`px-2 py-1 rounded-lg text-[10px] font-black flex items-center gap-1 border transition-all ${
                              isEditingPrimaryCourtesy
                                ? "bg-muted text-foreground border-border hover:bg-muted/80"
                                : "bg-card text-amber-800 dark:text-amber-300 border-amber-500/40 hover:bg-amber-500/15"
                            }`}
                          >
                            {isEditingPrimaryCourtesy ? (
                              <>
                                <RotateCcw className="w-3 h-3 shrink-0" aria-hidden="true" />
                                <span>Cancelar</span>
                              </>
                            ) : (
                              <>
                                <Pencil className="w-3 h-3 shrink-0" aria-hidden="true" />
                                <span>{cWater > 0 || cPeanuts > 0 ? "Corrigir" : "Ajustar"}</span>
                              </>
                            )}
                          </button>
                        )}
                        <Badge className="bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/30 text-[10px] font-black">
                          R$ 0,00
                        </Badge>
                      </div>
                    </div>

                    {isEditingPrimaryCourtesy && primaryEditTarget ? (
                      <div className="p-2.5 rounded-xl bg-card border border-amber-500/40 space-y-2.5">
                        <span className="text-[10px] font-bold text-foreground block">
                          {primaryEditTarget === "internal"
                            ? "Ajuste a baixa interna de cortesias registrada hoje neste flat (0, 1 ou 2):"
                            : "Ajuste o total correto de cortesias consumidas nesta estadia (0, 1 ou 2):"}
                        </span>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <div className="p-2 rounded-xl bg-muted/40 border border-border flex items-center justify-between gap-2">
                            <span className="font-bold text-[11px] truncate">💧 Copo d'Água</span>
                            <div className="flex items-center gap-1 shrink-0">
                              {[0, 1, 2].map((num) => (
                                <button
                                  key={num}
                                  type="button"
                                  aria-label={`${num} Copo d'Água`}
                                  aria-pressed={viewModalEditWater === num}
                                  onClick={() => setViewModalEditWater(num)}
                                  className={`w-7 h-7 rounded-lg text-xs font-black transition-all ${
                                    viewModalEditWater === num
                                      ? "bg-sky-600 text-white shadow-xs"
                                      : "bg-card text-foreground border border-border hover:bg-muted"
                                  }`}
                                >
                                  {num}
                                </button>
                              ))}
                            </div>
                          </div>

                          <div className="p-2 rounded-xl bg-muted/40 border border-border flex items-center justify-between gap-2">
                            <span className="font-bold text-[11px] truncate">🥜 Amendoim</span>
                            <div className="flex items-center gap-1 shrink-0">
                              {[0, 1, 2].map((num) => (
                                <button
                                  key={num}
                                  type="button"
                                  aria-label={`${num} Amendoim Mendorato`}
                                  aria-pressed={viewModalEditPeanuts === num}
                                  onClick={() => setViewModalEditPeanuts(num)}
                                  className={`w-7 h-7 rounded-lg text-xs font-black transition-all ${
                                    viewModalEditPeanuts === num
                                      ? "bg-amber-600 text-white shadow-xs"
                                      : "bg-card text-foreground border border-border hover:bg-muted"
                                  }`}
                                >
                                  {num}
                                </button>
                              ))}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center justify-between gap-2 pt-0.5">
                          <span className="text-[10px] text-muted-foreground font-semibold">
                            Salvo: {cWater}/2 Água • {cPeanuts}/2 Amendoim → Novo: {viewModalEditWater}/2 • {viewModalEditPeanuts}/2
                          </span>
                          <Button
                            type="button"
                            size="sm"
                            disabled={
                              savingCourtesyCorrection ||
                              (viewModalEditWater === cWater && viewModalEditPeanuts === cPeanuts)
                            }
                            onClick={() => handleSaveViewModalCourtesyCorrection(primaryEditTarget)}
                            className="h-7 px-3 rounded-xl text-[11px] font-black bg-emerald-600 hover:bg-emerald-700 text-white shrink-0"
                          >
                            {savingCourtesyCorrection ? "Salvando..." : "Salvar Correção"}
                          </Button>
                        </div>
                      </div>
                    ) : (
                      <div className="grid grid-cols-2 gap-2">
                        <div className="p-2 rounded-xl bg-card border border-border flex items-center justify-between">
                          <span className="font-bold text-[11px] truncate">💧 Copo d'Água</span>
                          <Badge
                            className={
                              cWater > 0
                                ? "bg-sky-600 text-white text-[10px] font-black"
                                : "bg-muted text-muted-foreground text-[10px] font-bold"
                            }
                          >
                            {cWater}/2
                          </Badge>
                        </div>
                        <div className="p-2 rounded-xl bg-card border border-border flex items-center justify-between">
                          <span className="font-bold text-[11px] truncate">🥜 Amendoim</span>
                          <Badge
                            className={
                              cPeanuts > 0
                                ? "bg-amber-600 text-white text-[10px] font-black"
                                : "bg-muted text-muted-foreground text-[10px] font-bold"
                            }
                          >
                            {cPeanuts}/2
                          </Badge>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Lista Rolável Separada por Dia */}
                  {(() => {
                    const renderInlinePaidDayEditor = (
                      hadPriorWaForTarget: boolean,
                      targetModeLabel: "current" | "internal" | "last_departed"
                    ) => {
                      if (!viewModalPaidEditing) return null;
                      const nonCourtesyCatalog = products.filter((p) => !p.isCourtesy);
                      const visibleProdIds = Array.from(
                        new Set([
                          ...viewModalPaidEditing.originalProductIds,
                          ...Object.keys(viewModalPaidQuantities).filter(
                            (pid) => Number(viewModalPaidQuantities[pid]) > 0
                          )
                        ])
                      );
                      const availableToAdd = nonCourtesyCatalog.filter(
                        (p) => !visibleProdIds.includes(p.id)
                      );

                      let nextTotal = 0;
                      let hasDiff = false;
                      const allCheckIds = new Set([
                        ...Object.keys(viewModalPaidEditing.originalQtyMap),
                        ...Object.keys(viewModalPaidQuantities)
                      ]);
                      for (const pid of allCheckIds) {
                        const prevQ = Number(viewModalPaidEditing.originalQtyMap[pid] || 0);
                        const curQ = Math.max(0, Number(viewModalPaidQuantities[pid] || 0));
                        if (prevQ !== curQ) hasDiff = true;
                        if (curQ > 0) {
                          const prod = products.find((x) => x.id === pid);
                          nextTotal += curQ * (Number(prod?.price) || 0);
                        }
                      }
                      nextTotal = Number(nextTotal.toFixed(2));
                      const totalLockedUnits = Object.values(viewModalPaidEditing.lockedPaidMap).reduce(
                        (s, n) => s + n,
                        0
                      );

                      return (
                        <div className="p-3 bg-sky-500/5 border-t border-sky-500/30 space-y-2.5 text-xs">
                          <div className="flex items-center justify-between gap-2 flex-wrap">
                            <span className="text-[10px] font-black text-foreground">
                              {targetModeLabel === "internal"
                                ? `Ajuste os itens da baixa interna de ${viewModalPaidEditing.dateBr}:`
                                : `Ajuste o consumo real do dia ${viewModalPaidEditing.dateBr}:`}
                            </span>
                            {totalLockedUnits === 0 && Object.values(viewModalPaidQuantities).some((v) => v > 0) && (
                              <button
                                type="button"
                                onClick={() => {
                                  const zeroed: Record<string, number> = {};
                                  for (const pid of visibleProdIds) zeroed[pid] = 0;
                                  setViewModalPaidQuantities(zeroed);
                                }}
                                className="px-2 py-0.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/30 text-rose-700 dark:text-rose-300 text-[10px] font-black"
                              >
                                Zerar tudo do dia
                              </button>
                            )}
                          </div>

                          <div className="space-y-1.5">
                            {visibleProdIds.map((pid) => {
                              const prod = products.find((x) => x.id === pid);
                              const curQty = Math.max(0, Number(viewModalPaidQuantities[pid] || 0));
                              const minLocked = Math.max(0, Number(viewModalPaidEditing.lockedPaidMap[pid] || 0));
                              const origQty = Math.max(0, Number(viewModalPaidEditing.originalQtyMap[pid] || 0));
                              const uPrice = Number(prod?.price) || 0;

                              return (
                                <div
                                  key={pid}
                                  className={`p-2 rounded-xl border flex items-center justify-between gap-2 ${
                                    curQty === 0
                                      ? "bg-rose-500/5 border-rose-500/30 opacity-85"
                                      : curQty !== origQty
                                      ? "bg-amber-500/10 border-amber-500/40"
                                      : "bg-card border-border"
                                  }`}
                                >
                                  <div className="min-w-0">
                                    <div className="font-bold text-[11px] text-foreground flex items-center gap-1.5 flex-wrap">
                                      <span className={curQty === 0 ? "line-through text-muted-foreground" : ""}>
                                        {prod?.name || pid}
                                      </span>
                                      {minLocked > 0 && (
                                        <Badge className="bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30 text-[9px] px-1.5 py-0 h-4">
                                          ✓ {minLocked} pago
                                        </Badge>
                                      )}
                                    </div>
                                    <span className="text-[10px] text-muted-foreground block">
                                      R$ {uPrice.toFixed(2)} un.
                                      {origQty !== curQty ? ` • Antes: ${origQty}x` : ""}
                                    </span>
                                  </div>

                                  <div className="flex items-center gap-1.5 shrink-0">
                                    <span className="font-mono font-black text-[11px] text-sky-600 dark:text-sky-400 mr-1">
                                      R$ {(curQty * uPrice).toFixed(2)}
                                    </span>
                                    <button
                                      type="button"
                                      aria-label={`Diminuir ${prod?.name || pid}`}
                                      disabled={curQty <= minLocked}
                                      title={
                                        curQty <= minLocked && minLocked > 0
                                          ? `${minLocked} unidade(s) já paga(s)`
                                          : "Diminuir quantidade"
                                      }
                                      onClick={() =>
                                        setViewModalPaidQuantities((prev) => ({
                                          ...prev,
                                          [pid]: Math.max(minLocked, curQty - 1)
                                        }))
                                      }
                                      className="w-7 h-7 rounded-lg bg-muted/70 hover:bg-muted disabled:opacity-30 flex items-center justify-center border border-border"
                                    >
                                      <Minus className="w-3 h-3" />
                                    </button>
                                    <span className="font-black text-xs min-w-[20px] text-center">{curQty}</span>
                                    <button
                                      type="button"
                                      aria-label={`Aumentar ${prod?.name || pid}`}
                                      onClick={() =>
                                        setViewModalPaidQuantities((prev) => ({
                                          ...prev,
                                          [pid]: curQty + 1
                                        }))
                                      }
                                      className="w-7 h-7 rounded-lg bg-sky-600 hover:bg-sky-500 text-white flex items-center justify-center font-bold"
                                    >
                                      <Plus className="w-3 h-3" />
                                    </button>
                                  </div>
                                </div>
                              );
                            })}
                          </div>

                          {/* + Trocar / Incluir outro produto do catálogo na mesma correção */}
                          {availableToAdd.length > 0 && (
                            <div className="flex items-center gap-1.5 pt-0.5">
                              <select
                                aria-label="Incluir outro produto na correção deste dia"
                                value={viewModalAddProductId}
                                onChange={(e) => {
                                  const selectedId = e.target.value;
                                  if (!selectedId) return;
                                  setViewModalPaidQuantities((prev) => ({
                                    ...prev,
                                    [selectedId]: (Number(prev[selectedId]) || 0) + 1
                                  }));
                                  setViewModalAddProductId("");
                                }}
                                className="flex-1 h-8 rounded-xl border border-border bg-card px-2.5 text-[11px] font-bold text-foreground outline-none"
                              >
                                <option value="">+ Incluir / trocar por outro produto...</option>
                                {availableToAdd.map((p) => (
                                  <option key={p.id} value={p.id}>
                                    {p.name} — R$ {Number(p.price).toFixed(2)}
                                  </option>
                                ))}
                              </select>
                            </div>
                          )}

                          <Input
                            value={viewModalPaidReason}
                            onChange={(e) => setViewModalPaidReason(e.target.value)}
                            placeholder="Motivo do ajuste (opcional, ex: item trocado / lançado por engano)"
                            className="h-8 text-[11px] rounded-xl bg-card"
                          />

                          {/* Regra WhatsApp (Q4): só envia se já houve mensagem anterior */}
                          {targetModeLabel !== "internal" &&
                            (hadPriorWaForTarget ? (
                              isManagerRole ? (
                                <label className="p-2 rounded-xl bg-sky-500/10 border border-sky-500/30 flex items-start gap-2 cursor-pointer">
                                  <input
                                    type="checkbox"
                                    checked={viewModalSendWa}
                                    onChange={(e) => setViewModalSendWa(e.target.checked)}
                                    className="mt-0.5 rounded accent-sky-600"
                                  />
                                  <span className="text-[10px] font-semibold text-foreground leading-snug">
                                    📲 Enviar WhatsApp informando a correção ao hóspede (já recebeu mensagem anterior de consumo)
                                  </span>
                                </label>
                              ) : (
                                <div className="p-2 rounded-xl bg-sky-500/10 border border-sky-500/30 text-[10px] font-semibold text-sky-900 dark:text-sky-200 leading-snug">
                                  📲 O hóspede já recebeu aviso de consumo antes: ao salvar, enviaremos uma mensagem explicando a correção automaticamente.
                                </div>
                              )
                            ) : (
                              <div className="p-2 rounded-xl bg-muted/50 border border-border text-[10px] text-muted-foreground leading-snug">
                                🔕 O hóspede ainda não recebeu mensagem anterior de consumo — o ajuste atualizará apenas o sistema.
                              </div>
                            ))}

                          <div className="flex items-center justify-between gap-2 pt-1 border-t border-border/60 flex-wrap">
                            <span className="text-[10px] font-bold text-muted-foreground">
                              {targetModeLabel === "internal"
                                ? `Ref. antes: R$ ${viewModalPaidEditing.originalTotal.toFixed(2)} → Novo: R$ ${nextTotal.toFixed(2)}`
                                : `Antes: R$ ${viewModalPaidEditing.originalTotal.toFixed(2)} → Novo: R$ ${nextTotal.toFixed(2)}`}
                            </span>
                            <div className="flex items-center gap-1.5">
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={() => setViewModalPaidEditing(null)}
                                className="h-7 px-2.5 rounded-xl text-[10px] font-bold"
                              >
                                Cancelar
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                disabled={savingPaidCorrection || !hasDiff}
                                onClick={handleSaveViewModalPaidCorrection}
                                className="h-7 px-3 rounded-xl text-[11px] font-black bg-emerald-600 hover:bg-emerald-700 text-white"
                              >
                                {savingPaidCorrection
                                  ? "Salvando..."
                                  : nextTotal <= 0.01 && targetModeLabel !== "internal"
                                  ? "Zerar Consumo do Dia"
                                  : "Salvar Correção"}
                              </Button>
                            </div>
                          </div>
                        </div>
                      );
                    };

                    return (
                      <div className="max-h-[46dvh] overflow-y-auto overscroll-contain pr-1 space-y-2.5">
                        {modalGroups.length === 0 ? (
                          <div className="p-5 rounded-2xl bg-muted/40 border border-border text-center text-muted-foreground">
                            Nenhum consumo lançado por dia até o momento neste flat.
                          </div>
                        ) : (
                          modalGroups.map((group) => {
                            const dayTotal = Number(group.totalDayAmount || 0);
                            const groupItems = Array.isArray(group.items) ? group.items : [];
                            const isAllInternalGroup =
                              dayTotal === 0 &&
                              groupItems.length > 0 &&
                              groupItems.every((x) => x.isInternalAdjustment || x.paymentStatus === "ajuste_interno");
                            const groupTargetMode: "current" | "internal" = isUnoccupiedModal ? "internal" : "current";
                            const groupSnap = extractGroupPaidSnapshot(group, groupTargetMode === "internal");
                            const isEditingThisDay =
                              viewModalPaidEditing?.targetMode === groupTargetMode &&
                              viewModalPaidEditing?.dateYmd === group.dateYmd;

                            return (
                              <div
                                key={group.dateYmd}
                                className="rounded-2xl border border-border bg-card overflow-hidden"
                              >
                                <div className="px-3 py-2 bg-muted/50 border-b border-border flex items-center justify-between gap-2 flex-wrap">
                                  <span className="font-black text-xs text-foreground flex items-center gap-1.5">
                                    <Calendar className="w-3.5 h-3.5 text-sky-500" />
                                    <span>Dia {group.dateBr}</span>
                                  </span>
                                  <div className="flex items-center gap-2">
                                    {groupSnap.hasAnyItems && !isGuestDndLocked(viewConsumptionModalFlat) && (
                                      <button
                                        type="button"
                                        aria-pressed={isEditingThisDay}
                                        disabled={groupSnap.isFullyPaidLocked && !isEditingThisDay}
                                        title={
                                          groupSnap.isFullyPaidLocked
                                            ? "Todos os itens deste dia já foram pagos (reabra pelo Admin se necessário)"
                                            : "Ajustar ou corrigir itens lançados neste dia"
                                        }
                                        onClick={() => {
                                          if (isEditingThisDay) {
                                            setViewModalPaidEditing(null);
                                          } else {
                                            handleStartViewModalPaidEdit(group, groupTargetMode);
                                          }
                                        }}
                                        className={`px-2 py-0.5 rounded-lg text-[10px] font-black flex items-center gap-1 border transition-all disabled:opacity-45 ${
                                          isEditingThisDay
                                            ? "bg-muted text-foreground border-border"
                                            : "bg-card text-sky-700 dark:text-sky-300 border-sky-500/40 hover:bg-sky-500/15"
                                        }`}
                                      >
                                        {isEditingThisDay ? (
                                          <>
                                            <RotateCcw className="w-3 h-3 shrink-0" aria-hidden="true" />
                                            <span>Cancelar</span>
                                          </>
                                        ) : (
                                          <>
                                            <Pencil className="w-3 h-3 shrink-0" aria-hidden="true" />
                                            <span>{groupSnap.isFullyPaidLocked ? "Pago" : "Corrigir"}</span>
                                          </>
                                        )}
                                      </button>
                                    )}
                                    <span className="font-black font-mono text-xs text-sky-600 dark:text-sky-400">
                                      {dayTotal > 0
                                        ? `Subtotal: R$ ${dayTotal.toFixed(2)}`
                                        : isAllInternalGroup
                                        ? "Ajuste Interno / R$ 0,00"
                                        : "Cortesia / R$ 0,00"}
                                    </span>
                                  </div>
                                </div>

                                <div className="divide-y divide-border px-3">
                                  {groupItems.map((it, idx) => (
                                    <div
                                      key={`${it.orderId}-${it.productId}-${idx}`}
                                      className="py-2 flex items-center justify-between gap-2"
                                    >
                                      <div className="min-w-0">
                                        <div className="font-bold text-foreground flex items-center gap-1.5 flex-wrap">
                                          <span>
                                            {it.isInternalAdjustment || it.paymentStatus === "ajuste_interno"
                                              ? "🛠️ "
                                              : it.isCourtesy
                                              ? "🎁 "
                                              : ""}
                                            {it.quantity}x {it.productName}
                                          </span>
                                          <Badge
                                            className={`text-[9px] px-1.5 py-0 h-4 ${
                                              it.isInternalAdjustment || it.paymentStatus === "ajuste_interno"
                                                ? "bg-purple-500/15 text-purple-700 dark:text-purple-300 border-purple-500/30"
                                                : it.isCourtesy
                                                ? "bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/30"
                                                : it.paymentStatus === "pago"
                                                ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30"
                                                : "bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/30"
                                            }`}
                                          >
                                            {it.isInternalAdjustment || it.paymentStatus === "ajuste_interno"
                                              ? "Ajuste Interno"
                                              : it.isCourtesy
                                              ? "Cortesia"
                                              : it.paymentStatus === "pago"
                                              ? "Pago"
                                              : "A pagar"}
                                          </Badge>
                                        </div>
                                        <span className="text-[10px] text-muted-foreground block">
                                          {it.isInternalAdjustment || it.paymentStatus === "ajuste_interno"
                                            ? it.isCourtesy
                                              ? "Baixa interna sem cobrança (Cortesia)"
                                              : `Baixa interna sem cobrança (valor ref. R$ ${Number(it.nominalValue || 0).toFixed(2)})`
                                            : it.isCourtesy
                                            ? "Kit de Boas-Vindas (Gratuito)"
                                            : `R$ ${Number(it.unitPrice || 0).toFixed(2)} un.`}
                                          {it.launchedByName ? ` • por ${it.launchedByName.split(" ")[0]}` : ""}
                                        </span>
                                      </div>

                                      <strong className="font-mono font-black text-xs shrink-0 text-foreground">
                                        {it.isCourtesy || it.isInternalAdjustment
                                          ? "R$ 0,00"
                                          : `R$ ${Number(it.totalPrice || 0).toFixed(2)}`}
                                      </strong>
                                    </div>
                                  ))}
                                </div>

                                {isEditingThisDay &&
                                  renderInlinePaidDayEditor(
                                    Boolean(viewConsumptionModalFlat.hadPriorConsumptionWhatsapp),
                                    groupTargetMode
                                  )}
                              </div>
                            );
                          })
                        )}

                        {/* Se houve correção vinculada à última reserva hoje (ou saída anterior em dobradinha), mostra o extrato e permite corrigir cortesia e consumo pago dela */}
                        {showLastDepSection && lastDep && (
                          <div className="p-3 rounded-2xl bg-indigo-500/5 border border-indigo-500/30 space-y-2">
                            <div className="flex items-center justify-between gap-2 flex-wrap text-[11px] font-black text-indigo-700 dark:text-indigo-300">
                              <span>🔄 Extrato da Última Reserva ({lastDep.guestName} • {lastDep.code})</span>
                              <span>R$ {Number(lastDep.totalLaunchedAmount || 0).toFixed(2)}</span>
                            </div>

                            <div className="p-2 rounded-xl bg-card border border-border space-y-2">
                              <div className="flex items-center justify-between gap-2 flex-wrap text-[10px]">
                                <span className="font-bold text-foreground">
                                  🎁 Cortesias ({lastDep.code}): 💧 {lastDepWater}/2 Água • 🥜 {lastDepPeanuts}/2 Amendoim
                                </span>
                                <button
                                  type="button"
                                  aria-pressed={isEditingLastDepCourtesy}
                                  onClick={() => {
                                    if (isEditingLastDepCourtesy) {
                                      setViewModalEditingTarget(null);
                                    } else {
                                      setViewModalEditWater(lastDepWater);
                                      setViewModalEditPeanuts(lastDepPeanuts);
                                      setViewModalEditingTarget("last_departed");
                                    }
                                  }}
                                  className="px-2 py-0.5 rounded-lg border border-indigo-500/40 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-500/10 font-black flex items-center gap-1"
                                >
                                  {isEditingLastDepCourtesy ? (
                                    <>
                                      <RotateCcw className="w-3 h-3 shrink-0" aria-hidden="true" />
                                      <span>Cancelar</span>
                                    </>
                                  ) : (
                                    <>
                                      <Pencil className="w-3 h-3 shrink-0" aria-hidden="true" />
                                      <span>{lastDepWater > 0 || lastDepPeanuts > 0 ? "Corrigir cortesia" : "Ajustar cortesia"}</span>
                                    </>
                                  )}
                                </button>
                              </div>

                              {isEditingLastDepCourtesy && (
                                <div className="pt-1.5 border-t border-border space-y-2">
                                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                    <div className="p-1.5 rounded-lg bg-muted/40 border border-border flex items-center justify-between gap-1.5">
                                      <span className="font-bold text-[10px] truncate">💧 Copo d'Água</span>
                                      <div className="flex items-center gap-1 shrink-0">
                                        {[0, 1, 2].map((num) => (
                                          <button
                                            key={num}
                                            type="button"
                                            aria-label={`${num} Copo d'Água (${lastDep.code})`}
                                            aria-pressed={viewModalEditWater === num}
                                            onClick={() => setViewModalEditWater(num)}
                                            className={`w-6 h-6 rounded-md text-[11px] font-black transition-all ${
                                              viewModalEditWater === num
                                                ? "bg-sky-600 text-white"
                                                : "bg-card text-foreground border border-border hover:bg-muted"
                                            }`}
                                          >
                                            {num}
                                          </button>
                                        ))}
                                      </div>
                                    </div>
                                    <div className="p-1.5 rounded-lg bg-muted/40 border border-border flex items-center justify-between gap-1.5">
                                      <span className="font-bold text-[10px] truncate">🥜 Amendoim</span>
                                      <div className="flex items-center gap-1 shrink-0">
                                        {[0, 1, 2].map((num) => (
                                          <button
                                            key={num}
                                            type="button"
                                            aria-label={`${num} Amendoim Mendorato (${lastDep.code})`}
                                            aria-pressed={viewModalEditPeanuts === num}
                                            onClick={() => setViewModalEditPeanuts(num)}
                                            className={`w-6 h-6 rounded-md text-[11px] font-black transition-all ${
                                              viewModalEditPeanuts === num
                                                ? "bg-amber-600 text-white"
                                                : "bg-card text-foreground border border-border hover:bg-muted"
                                            }`}
                                          >
                                            {num}
                                          </button>
                                        ))}
                                      </div>
                                    </div>
                                  </div>
                                  <div className="flex items-center justify-end">
                                    <Button
                                      type="button"
                                      size="sm"
                                      disabled={
                                        savingCourtesyCorrection ||
                                        (viewModalEditWater === lastDepWater && viewModalEditPeanuts === lastDepPeanuts)
                                      }
                                      onClick={() => handleSaveViewModalCourtesyCorrection("last_departed")}
                                      className="h-7 px-3 rounded-xl text-[10px] font-black bg-indigo-600 hover:bg-indigo-700 text-white"
                                    >
                                      {savingCourtesyCorrection ? "Salvando..." : "Salvar Correção"}
                                    </Button>
                                  </div>
                                </div>
                              )}
                            </div>

                            {(lastDep.dailyLaunches || []).map((dg) => {
                              const depSnap = extractGroupPaidSnapshot(dg, false);
                              const isEditingLastDepDay =
                                viewModalPaidEditing?.targetMode === "last_departed" &&
                                viewModalPaidEditing?.dateYmd === dg.dateYmd;

                              return (
                                <div key={`lastdep-${dg.dateYmd}`} className="rounded-xl bg-card border border-border overflow-hidden">
                                  <div className="p-2 space-y-1">
                                    <div className="flex items-center justify-between gap-2 text-[10px] font-bold">
                                      <span>📅 Dia {dg.dateBr}</span>
                                      <div className="flex items-center gap-1.5">
                                        {depSnap.hasAnyItems && (
                                          <button
                                            type="button"
                                            aria-pressed={isEditingLastDepDay}
                                            disabled={depSnap.isFullyPaidLocked && !isEditingLastDepDay}
                                            onClick={() => {
                                              if (isEditingLastDepDay) {
                                                setViewModalPaidEditing(null);
                                              } else {
                                                handleStartViewModalPaidEdit(dg, "last_departed");
                                              }
                                            }}
                                            className="px-2 py-0.5 rounded-lg border border-indigo-500/40 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-500/10 font-black flex items-center gap-1 disabled:opacity-45"
                                          >
                                            {isEditingLastDepDay ? (
                                              <>
                                                <RotateCcw className="w-3 h-3 shrink-0" aria-hidden="true" />
                                                <span>Cancelar</span>
                                              </>
                                            ) : (
                                              <>
                                                <Pencil className="w-3 h-3 shrink-0" aria-hidden="true" />
                                                <span>{depSnap.isFullyPaidLocked ? "Pago" : "Corrigir"}</span>
                                              </>
                                            )}
                                          </button>
                                        )}
                                        <span>R$ {Number(dg.totalDayAmount || 0).toFixed(2)}</span>
                                      </div>
                                    </div>
                                    <div className="flex flex-wrap gap-1">
                                      {(dg.items || []).map((dit, didx) => (
                                        <span
                                          key={`${dit.orderId}-${dit.productId}-${didx}`}
                                          className="px-1.5 py-0.5 rounded bg-muted text-[10px] font-bold"
                                        >
                                          {dit.isCourtesy ? "🎁 " : ""}
                                          {dit.quantity}x {dit.productName}
                                        </span>
                                      ))}
                                    </div>
                                  </div>
                                  {isEditingLastDepDay &&
                                    renderInlinePaidDayEditor(
                                      Boolean(lastDep.hadPriorConsumptionWhatsapp),
                                      "last_departed"
                                    )}
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })()}
                </div>
              );
            })()}

            <DialogFooter className="pt-2 flex flex-col sm:flex-row gap-2">
              {viewConsumptionModalFlat && !isGuestDndLocked(viewConsumptionModalFlat) && (
                <Button
                  type="button"
                  onClick={() => {
                    const target = viewConsumptionModalFlat;
                    setViewConsumptionModalFlat(null);
                    handleOpenLaunchConsumo(target);
                  }}
                  className="rounded-xl text-xs font-bold bg-sky-600 hover:bg-sky-700 text-white"
                >
                  <Plus className="w-3.5 h-3.5 mr-1" />
                  Lançar Novo Consumo
                </Button>
              )}
              <Button
                type="button"
                variant="outline"
                onClick={() => setViewConsumptionModalFlat(null)}
                className="rounded-xl text-xs font-bold"
              >
                Fechar
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Modal 1: Registrar Passagem Sem Consumo Pago / Repor Cortesias */}
        <Dialog
          open={Boolean(semConsumoModalFlat)}
          onOpenChange={(open) => {
            if (!open) setSemConsumoModalFlat(null);
          }}
        >
          <DialogContent className="sm:max-w-md max-h-[92dvh] overflow-y-auto overscroll-contain rounded-3xl p-5 sm:p-6">
            <DialogHeader>
              <DialogTitle className="text-base font-black flex items-center gap-2">
                <CheckCircle2 className="w-5 h-5 text-emerald-600" />
                <span>
                  {semConsumoModalFlat?.status === "livre" || semConsumoModalFlat?.status === "entrada_hoje"
                    ? `Conferência Conforme — Flat ${semConsumoModalFlat?.flatNumber}`
                    : `Passagem Sem Consumo — Flat ${semConsumoModalFlat?.flatNumber}`}
                </span>
              </DialogTitle>
              <DialogDescription className="text-xs">
                {semConsumoModalFlat?.status === "livre" || semConsumoModalFlat?.status === "entrada_hoje"
                  ? "Registra conferência preventiva em flat onde ninguém entrou ainda (sem disparar WhatsApp)."
                  : "Registra que você conferiu o frigobar hoje e não houve novo consumo de itens pagos."}
              </DialogDescription>
            </DialogHeader>

            {(() => {
              const isSemUnoccupied =
                semConsumoModalFlat?.status === "livre" || semConsumoModalFlat?.status === "entrada_hoje";
              const targetSemSummary = isSemUnoccupied
                ? unoccupiedLaunchMode === "link_last_reservation"
                  ? semConsumoModalFlat?.lastDepartedReservation?.welcomeKitSummary
                  : null
                : semConsumoModalFlat?.welcomeKitSummary;
              const savedSemWater = Math.min(2, Math.max(0, Number(targetSemSummary?.waterCupsConsumed) || 0));
              const savedSemPeanuts = Math.min(2, Math.max(0, Number(targetSemSummary?.peanutsConsumed) || 0));
              const hasPriorSemCourtesy = savedSemWater > 0 || savedSemPeanuts > 0;
              const maxSemWater = semConsumoCourtesyCorrectionMode
                ? 2
                : isSemUnoccupied && unoccupiedLaunchMode === "internal_adjustment"
                ? 2
                : Math.max(0, 2 - savedSemWater);
              const maxSemPeanuts = semConsumoCourtesyCorrectionMode
                ? 2
                : isSemUnoccupied && unoccupiedLaunchMode === "internal_adjustment"
                ? 2
                : Math.max(0, 2 - savedSemPeanuts);
              const priorPendingAmount = !isSemUnoccupied ? Number(semConsumoModalFlat?.pendingBalance || 0) : 0;
              const hasPriorPendingPaidBalance = priorPendingAmount > 0.01;
              const isPostCheckoutWithPriorPending = Boolean(semConsumoModalFlat?.isCheckedOut && hasPriorPendingPaidBalance);
              const priorPaidDays = (semConsumoModalFlat?.dailyLaunches || [])
                .map((day) => ({
                  dateBr: day.dateBr,
                  items: (day.items || []).filter(
                    (it) => !it.isCourtesy && Number(it.remainingQuantity ?? it.quantity ?? 0) > 0
                  )
                }))
                .filter((d) => d.items.length > 0);

              return (
                <div className="space-y-4 py-2 text-xs">
                  {hasPriorPendingPaidBalance && (
                    <div
                      className={`p-3.5 rounded-2xl border space-y-2.5 ${
                        isPostCheckoutWithPriorPending
                          ? "bg-amber-50/90 dark:bg-amber-950/35 border-[#C5A059] text-[#091E26] dark:text-amber-100"
                          : "bg-slate-50 dark:bg-slate-900/50 border-[#C5A059]/60 text-foreground"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="space-y-0.5">
                          <h4 className="text-xs font-black text-[#0F3D4C] dark:text-[#E5C98B] flex items-center gap-1.5">
                            <span>⚠️</span>
                            <span>
                              {isPostCheckoutWithPriorPending
                                ? `Atenção: cobrança de R$ ${priorPendingAmount.toFixed(2)} será enviada no WhatsApp!`
                                : `Este flat já possui R$ ${priorPendingAmount.toFixed(2)} lançados anteriormente`}
                            </span>
                          </h4>
                          <p className="text-[11px] leading-snug text-slate-700 dark:text-slate-300">
                            {isPostCheckoutWithPriorPending
                              ? `Ao confirmar esta conferência final pós-check-out, o sistema enviará automaticamente a cobrança abaixo para ${semConsumoModalFlat?.currentReservation?.guestName || "o hóspede"}:`
                              : "Confira os itens pagos já registrados nesta estadia:"}
                          </p>
                        </div>
                      </div>

                      {priorPaidDays.length > 0 && (
                        <div className="rounded-xl bg-white/85 dark:bg-[#091E26]/80 border border-[#C5A059]/40 px-3 py-2 space-y-1.5 text-[11px]">
                          {priorPaidDays.map((day) => (
                            <div key={day.dateBr}>
                              <span className="font-bold text-[#0F3D4C] dark:text-[#E5C98B]">📅 {day.dateBr}:</span>
                              <ul className="pl-3 mt-0.5 space-y-0.5 text-slate-800 dark:text-slate-200">
                                {day.items.map((it, idx) => (
                                  <li key={`${day.dateBr}-${it.productId || idx}`}>
                                    • {Number(it.remainingQuantity ?? it.quantity)}x {it.productName} — R${" "}
                                    {Number(it.remainingTotalPrice ?? it.totalPrice ?? 0).toFixed(2)}
                                  </li>
                                ))}
                              </ul>
                            </div>
                          ))}
                        </div>
                      )}

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            const targetFlat = semConsumoModalFlat;
                            setSemConsumoModalFlat(null);
                            if (targetFlat) setViewConsumptionModalFlat(targetFlat);
                          }}
                          className="h-8 rounded-xl text-[11px] font-bold border-[#0F3D4C]/40 text-[#0F3D4C] hover:bg-[#0F3D4C]/10 dark:border-[#E5C98B]/40 dark:text-[#E5C98B]"
                        >
                          🔎 Ver / Corrigir Consumo Antes
                        </Button>
                      </div>

                      {isPostCheckoutWithPriorPending && (
                        <label className="flex items-start gap-2 pt-1.5 border-t border-[#C5A059]/30 cursor-pointer select-none">
                          <input
                            type="checkbox"
                            checked={semConsumoPriorChargeConfirmed}
                            onChange={(e) => setSemConsumoPriorChargeConfirmed(e.target.checked)}
                            className="mt-0.5 h-4 w-4 rounded border-[#0F3D4C] accent-[#0F3D4C] shrink-0"
                          />
                          <span className="text-[11px] font-bold text-[#091E26] dark:text-amber-100 leading-tight">
                            Confirmo que os itens anteriores realmente pertencem ao Flat {semConsumoModalFlat?.flatNumber} e autorizo o envio da cobrança de R$ {priorPendingAmount.toFixed(2)} no WhatsApp.
                          </span>
                        </label>
                      )}
                    </div>
                  )}

                  <div className="space-y-1.5">
                    <Label htmlFor="sem-consumo-inspector" className="text-xs font-bold">
                      Responsável pela Conferência
                    </Label>
                    <Input
                      id="sem-consumo-inspector"
                      value={inspectorName}
                      onChange={(e) => setInspectorName(e.target.value)}
                      className="h-9 text-xs rounded-xl"
                      placeholder="Nome da repositora"
                    />
                  </div>

                  {/* Bloco R4: Kit de Boas-Vindas (Cortesia da Casa) */}
                  <div className="p-3.5 rounded-2xl bg-gradient-to-r from-amber-500/10 via-sky-500/10 to-transparent border border-amber-500/30 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="text-base">🎁</span>
                        <div>
                          <h4 className="text-xs font-black text-foreground">Kit de Boas-Vindas (Cortesia da Casa)</h4>
                          <p className="text-[10px] text-muted-foreground">
                            {semConsumoCourtesyCorrectionMode
                              ? "Modo correção: selecione o total correto da estadia (0, 1 ou 2)"
                              : hasPriorSemCourtesy
                              ? "Selecione quantas NOVAS unidades foram consumidas hoje (+0 mantém o já salvo)"
                              : "Informe quantas unidades de cortesia foram consumidas hoje (limite 2 por estadia)"}
                          </p>
                        </div>
                      </div>
                      <Badge className="bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30 text-[9px] font-black shrink-0">
                        Cortesia R$ 0,00
                      </Badge>
                    </div>

                    {(hasPriorSemCourtesy || semConsumoCourtesyCorrectionMode) && (
                      <div
                        className={`px-2.5 py-2 rounded-xl border text-[10px] font-bold flex items-center justify-between gap-2 flex-wrap ${
                          semConsumoCourtesyCorrectionMode
                            ? "bg-amber-500/15 border-amber-500/40 text-amber-900 dark:text-amber-200"
                            : "bg-emerald-500/10 border-emerald-500/30 text-emerald-800 dark:text-emerald-300"
                        }`}
                      >
                        <span>
                          {semConsumoCourtesyCorrectionMode
                            ? `✏️ Corrigindo estadia: antes 💧 ${savedSemWater}/2 • 🥜 ${savedSemPeanuts}/2 → novo total 💧 ${semConsumoWaterConsumed}/2 • 🥜 ${semConsumoPeanutsConsumed}/2`
                            : `✓ Já salvo nesta estadia: 💧 ${savedSemWater}/2 Água • 🥜 ${savedSemPeanuts}/2 Amendoim${
                                maxSemWater === 0 && maxSemPeanuts === 0 ? " (Limite 2/2 atingido)" : ""
                              }`}
                        </span>
                        <button
                          type="button"
                          aria-pressed={semConsumoCourtesyCorrectionMode}
                          onClick={() => {
                            if (semConsumoCourtesyCorrectionMode) {
                              setSemConsumoCourtesyCorrectionMode(false);
                              setSemConsumoWaterConsumed(0);
                              setSemConsumoPeanutsConsumed(0);
                            } else {
                              setSemConsumoCourtesyCorrectionMode(true);
                              setSemConsumoWaterConsumed(savedSemWater);
                              setSemConsumoPeanutsConsumed(savedSemPeanuts);
                            }
                          }}
                          className="px-2 py-1 rounded-lg bg-card border border-border text-foreground hover:bg-muted font-black text-[10px] flex items-center gap-1 shrink-0"
                        >
                          {semConsumoCourtesyCorrectionMode ? (
                            <>
                              <RotateCcw className="w-3 h-3 shrink-0" />
                              <span>Cancelar correção</span>
                            </>
                          ) : (
                            <>
                              <Pencil className="w-3 h-3 shrink-0" />
                              <span>Corrigir cortesia salva</span>
                            </>
                          )}
                        </button>
                      </div>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      {/* Copo d'Água Mineral 200ml */}
                      <div className="p-2.5 rounded-xl bg-card border border-border flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <span className="font-bold text-xs text-foreground block truncate">💧 Copo d'Água (200ml)</span>
                          <span className="text-[10px] text-sky-600 dark:text-sky-400 font-semibold block">
                            {semConsumoCourtesyCorrectionMode
                              ? `Total na estadia (salvo: ${savedSemWater}/2)`
                              : savedSemWater >= 2
                              ? "✓ Já salvo: 2/2 (limite atingido)"
                              : savedSemWater > 0
                              ? `✓ Já salvo: ${savedSemWater}/2 • Adicional hoje:`
                              : "Estoque Anserve • R$ 0,00"}
                          </span>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          {[0, 1, 2].map((num) => {
                            const btnText = !semConsumoCourtesyCorrectionMode && savedSemWater > 0 ? `+${num}` : `${num}`;
                            return (
                              <button
                                key={num}
                                type="button"
                                aria-label={`${btnText} Copo d'Água`}
                                aria-pressed={semConsumoWaterConsumed === num}
                                disabled={num > maxSemWater}
                                onClick={() => setSemConsumoWaterConsumed(num)}
                                className={`px-2 h-7 min-w-[28px] rounded-lg text-xs font-black transition-all disabled:opacity-30 disabled:cursor-not-allowed ${
                                  semConsumoWaterConsumed === num
                                    ? "bg-sky-600 text-white shadow-xs"
                                    : "bg-muted/70 text-foreground hover:bg-muted"
                                }`}
                              >
                                {btnText}
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      {/* Amendoim Mendorato 27g */}
                      <div className="p-2.5 rounded-xl bg-card border border-border flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <span className="font-bold text-xs text-foreground block truncate">🥜 Amendoim Mendorato</span>
                          <span className="text-[10px] text-amber-600 dark:text-amber-400 font-semibold block">
                            {semConsumoCourtesyCorrectionMode
                              ? `Total na estadia (salvo: ${savedSemPeanuts}/2)`
                              : savedSemPeanuts >= 2
                              ? "✓ Já salvo: 2/2 (limite atingido)"
                              : savedSemPeanuts > 0
                              ? `✓ Já salvo: ${savedSemPeanuts}/2 • Adicional hoje:`
                              : "Hotel Próprio • R$ 0,00"}
                          </span>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          {[0, 1, 2].map((num) => {
                            const btnText = !semConsumoCourtesyCorrectionMode && savedSemPeanuts > 0 ? `+${num}` : `${num}`;
                            return (
                              <button
                                key={num}
                                type="button"
                                aria-label={`${btnText} Amendoim Mendorato`}
                                aria-pressed={semConsumoPeanutsConsumed === num}
                                disabled={num > maxSemPeanuts}
                                onClick={() => setSemConsumoPeanutsConsumed(num)}
                                className={`px-2 h-7 min-w-[28px] rounded-lg text-xs font-black transition-all disabled:opacity-30 disabled:cursor-not-allowed ${
                                  semConsumoPeanutsConsumed === num
                                    ? "bg-amber-600 text-white shadow-xs"
                                    : "bg-muted/70 text-foreground hover:bg-muted"
                                }`}
                              >
                                {btnText}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </div>

                    <p className="text-[10px] text-muted-foreground italic">
                      * A reposição do kit é realizada exclusivamente pela camareira na virada de hóspede.
                    </p>
                  </div>

                  {/* Q4/Q5: Se marcou falta de cortesia em flat sem hóspede (ou última reserva já possui cortesia salva), permite escolher Ajuste Interno vs Última Reserva */}
                  {isSemUnoccupied &&
                    (semConsumoWaterConsumed > 0 ||
                      semConsumoPeanutsConsumed > 0 ||
                      semConsumoCourtesyCorrectionMode ||
                      Number(semConsumoModalFlat?.lastDepartedReservation?.welcomeKitSummary?.waterCupsConsumed || 0) > 0 ||
                      Number(semConsumoModalFlat?.lastDepartedReservation?.welcomeKitSummary?.peanutsConsumed || 0) > 0) && (
                      <div className="p-3 rounded-2xl bg-purple-500/10 border border-purple-500/30 space-y-2">
                        <span className="font-black text-foreground block">
                          Flat sem hóspede no quarto — como registrar esta baixa?
                        </span>
                        <div className="space-y-1.5">
                          <button
                            type="button"
                            aria-pressed={unoccupiedLaunchMode === "internal_adjustment"}
                            onClick={() => {
                              const wasCorr = semConsumoCourtesyCorrectionMode;
                              setUnoccupiedLaunchMode("internal_adjustment");
                              setSemConsumoCourtesyCorrectionMode(false);
                              if (wasCorr) {
                                setSemConsumoWaterConsumed(0);
                                setSemConsumoPeanutsConsumed(0);
                              }
                            }}
                            className={`w-full p-2.5 rounded-xl border text-left transition-all ${
                              unoccupiedLaunchMode === "internal_adjustment"
                                ? "bg-purple-600 text-white border-purple-500 font-bold"
                                : "bg-card border-border text-foreground hover:bg-muted/60"
                            }`}
                          >
                            <span className="block text-xs font-black">1. 🛠️ Ocorrência / Ajuste Interno</span>
                            <span className="block text-[10px] opacity-85">
                              Registra baixa e observação no relatório sem cobrar hóspede (sem WhatsApp).
                            </span>
                          </button>
                          <button
                            type="button"
                            aria-pressed={unoccupiedLaunchMode === "link_last_reservation"}
                            disabled={!semConsumoModalFlat?.lastDepartedReservation}
                            onClick={() => {
                              const wasCorr = semConsumoCourtesyCorrectionMode;
                              setUnoccupiedLaunchMode("link_last_reservation");
                              setSemConsumoCourtesyCorrectionMode(false);
                              const depW = Math.min(2, Number(semConsumoModalFlat?.lastDepartedReservation?.welcomeKitSummary?.waterCupsConsumed) || 0);
                              const depP = Math.min(2, Number(semConsumoModalFlat?.lastDepartedReservation?.welcomeKitSummary?.peanutsConsumed) || 0);
                              setSemConsumoWaterConsumed((prev) => (wasCorr ? 0 : Math.min(prev, Math.max(0, 2 - depW))));
                              setSemConsumoPeanutsConsumed((prev) => (wasCorr ? 0 : Math.min(prev, Math.max(0, 2 - depP))));
                            }}
                            className={`w-full p-2.5 rounded-xl border text-left transition-all disabled:opacity-45 ${
                              unoccupiedLaunchMode === "link_last_reservation"
                                ? "bg-indigo-600 text-white border-indigo-500 font-bold"
                                : "bg-card border-border text-foreground hover:bg-muted/60"
                            }`}
                          >
                            <span className="block text-xs font-black">2. 🔄 Vincular à última reserva que saiu do flat</span>
                            <span className="block text-[10px] opacity-85">
                              {semConsumoModalFlat?.lastDepartedReservation
                                ? `${semConsumoModalFlat.lastDepartedReservation.guestName} (${semConsumoModalFlat.lastDepartedReservation.code} • saída ${semConsumoModalFlat.lastDepartedReservation.checkOutBr || ""}) — sem disparar WhatsApp.`
                                : "Nenhuma reserva anterior encontrada neste flat."}
                            </span>
                          </button>
                        </div>
                      </div>
                    )}

                  <div className="space-y-1.5">
                    <Label htmlFor="sem-consumo-notes" className="text-xs font-bold">
                      Observações (Opcional)
                    </Label>
                    <Textarea
                      id="sem-consumo-notes"
                      placeholder="Ex: Frigobar conferido e abastecido."
                      value={semConsumoNotes}
                      onChange={(e) => setSemConsumoNotes(e.target.value)}
                      className="text-xs rounded-2xl resize-y min-h-[60px]"
                    />
                  </div>
                </div>
              );
            })()}

            <DialogFooter className="pt-2">
              <Button
                variant="outline"
                onClick={() => setSemConsumoModalFlat(null)}
                className="rounded-xl text-xs font-bold"
              >
                Cancelar
              </Button>
              <Button
                disabled={
                  submittingInspection ||
                  Boolean(
                    semConsumoModalFlat &&
                      semConsumoModalFlat.status !== "livre" &&
                      semConsumoModalFlat.status !== "entrada_hoje" &&
                      semConsumoModalFlat.isCheckedOut &&
                      Number(semConsumoModalFlat.pendingBalance || 0) > 0.01 &&
                      !semConsumoPriorChargeConfirmed
                  )
                }
                onClick={handleSubmitSemConsumo}
                className="rounded-xl text-xs font-bold bg-[#0F3D4C] hover:bg-[#091E26] text-white"
              >
                {submittingInspection ? "Registrando..." : "Confirmar Passagem"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Modal 2: Lançar Consumo do Dia & Reposição (Hóspede Ativo ou Flat Sem Hóspede Q4/Q5) */}
        <Dialog
          open={Boolean(launchModalFlat)}
          onOpenChange={(open) => {
            if (!open) setLaunchModalFlat(null);
          }}
        >
          <DialogContent className="sm:max-w-xl max-h-[92dvh] overflow-y-auto overscroll-contain rounded-3xl p-4 sm:p-6">
            <DialogHeader>
              <DialogTitle className="text-base font-black flex items-center gap-2">
                <Plus className="w-5 h-5 text-sky-600" />
                <span>
                  {launchModalFlat?.status === "livre" || launchModalFlat?.status === "entrada_hoje"
                    ? `Conferência / Falta em Flat Sem Hóspede — Flat ${launchModalFlat?.flatNumber}`
                    : `Lançar Consumo do Dia — Flat ${launchModalFlat?.flatNumber}`}
                </span>
              </DialogTitle>
              <DialogDescription className="text-xs">
                {launchModalFlat?.status === "livre" || launchModalFlat?.status === "entrada_hoje" ? (
                  <span>
                    Escolha abaixo se deseja registrar como <strong>Ocorrência / Ajuste Interno</strong> (sem cobrar hóspede) ou{" "}
                    <strong>Vincular a uma reserva que já saiu</strong> (envia cobrança automática no WhatsApp quando houver itens pagos).
                  </span>
                ) : (
                  <span>
                    Selecione abaixo a quantidade consumida hoje (itens pagos e/ou cortesias). O lançamento fica salvo separado por <strong>data do dia</strong>.
                  </span>
                )}
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-4 py-1">
              {/* Q4 & Q5: Seletor obrigatório quando ninguém entrou no flat (LIVRE ou ENTRADA HOJE antes do check-in) */}
              {launchModalFlat?.status === "livre" || launchModalFlat?.status === "entrada_hoje" ? (
                <div className="p-3.5 rounded-2xl bg-purple-500/10 border border-purple-500/30 space-y-2.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-black text-foreground flex items-center gap-1.5">
                      <Wrench className="w-4 h-4 text-purple-600 shrink-0" />
                      <span>Como registrar a falta encontrada neste flat?</span>
                    </span>
                    <Badge className="bg-slate-500/15 text-foreground border-border text-[9px] font-bold">
                      {unoccupiedLaunchMode === "link_last_reservation"
                        ? "WhatsApp automático (itens pagos)"
                        : "Sem disparo de WhatsApp"}
                    </Badge>
                  </div>

                  <div className="grid grid-cols-1 gap-2">
                    <button
                      type="button"
                      aria-pressed={unoccupiedLaunchMode === "internal_adjustment"}
                      onClick={() => {
                        const wasCorr = launchCourtesyCorrectionMode;
                        setUnoccupiedLaunchMode("internal_adjustment");
                        setLaunchDateYmd(getTodayYmdBr());
                        setLaunchCourtesyCorrectionMode(false);
                        if (wasCorr) {
                          setWelcomeKitWaterConsumed(0);
                          setWelcomeKitPeanutsConsumed(0);
                        }
                      }}
                      className={`p-3 rounded-2xl border text-left transition-all ${
                        unoccupiedLaunchMode === "internal_adjustment"
                          ? "bg-purple-600 text-white border-purple-500 shadow-sm"
                          : "bg-card border-border text-foreground hover:bg-muted/60"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-black text-xs">1. 🛠️ Ocorrência / Ajuste Interno</span>
                        {unoccupiedLaunchMode === "internal_adjustment" && (
                          <Badge className="bg-white/20 text-white border-none text-[9px] font-black">Selecionado</Badge>
                        )}
                      </div>
                      <span
                        className={`text-[11px] block mt-0.5 ${
                          unoccupiedLaunchMode === "internal_adjustment" ? "text-purple-100" : "text-muted-foreground"
                        }`}
                      >
                        Registra baixa, reposição e observação no sistema/relatório <strong>sem cobrar hóspede</strong> (sem WhatsApp).
                      </span>
                    </button>

                    <button
                      type="button"
                      aria-pressed={unoccupiedLaunchMode === "link_last_reservation"}
                      disabled={!launchModalFlat?.lastDepartedReservation}
                      onClick={() => {
                        const wasCorr = launchCourtesyCorrectionMode;
                        setUnoccupiedLaunchMode("link_last_reservation");
                        if (launchModalFlat?.lastDepartedReservation?.checkOut) {
                          setLaunchDateYmd(launchModalFlat.lastDepartedReservation.checkOut);
                        }
                        setLaunchCourtesyCorrectionMode(false);
                        const depW = Math.min(2, Number(launchModalFlat?.lastDepartedReservation?.welcomeKitSummary?.waterCupsConsumed) || 0);
                        const depP = Math.min(2, Number(launchModalFlat?.lastDepartedReservation?.welcomeKitSummary?.peanutsConsumed) || 0);
                        setWelcomeKitWaterConsumed((prev) => (wasCorr ? 0 : Math.min(prev, Math.max(0, 2 - depW))));
                        setWelcomeKitPeanutsConsumed((prev) => (wasCorr ? 0 : Math.min(prev, Math.max(0, 2 - depP))));
                      }}
                      className={`p-3 rounded-2xl border text-left transition-all disabled:opacity-45 ${
                        unoccupiedLaunchMode === "link_last_reservation"
                          ? "bg-[#0F3D4C] text-white border-[#C5A059] shadow-sm"
                          : "bg-card border-border text-foreground hover:bg-muted/60"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-black text-xs">2. 🔄 Vincular à última reserva que saiu do flat</span>
                        {unoccupiedLaunchMode === "link_last_reservation" && (
                          <Badge className="bg-[#C5A059]/25 text-[#E5C98B] border-none text-[9px] font-black">Selecionado</Badge>
                        )}
                      </div>
                      <span
                        className={`text-[11px] block mt-0.5 ${
                          unoccupiedLaunchMode === "link_last_reservation" ? "text-slate-200" : "text-muted-foreground"
                        }`}
                      >
                        {launchModalFlat?.lastDepartedReservation ? (
                          <>
                            Lançamento pós-checkout em{" "}
                            <strong>{launchModalFlat.lastDepartedReservation.guestName}</strong> (
                            {launchModalFlat.lastDepartedReservation.code} • saída{" "}
                            {launchModalFlat.lastDepartedReservation.checkOutBr || ""}). Envia cobrança automática no WhatsApp quando houver itens pagos.
                          </>
                        ) : (
                          "Nenhuma reserva anterior que saiu deste flat foi encontrada."
                        )}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        const flatNum = launchModalFlat?.flatNumber || "";
                        setLaunchModalFlat(null);
                        setRetroInitialFlat(flatNum);
                        setRetroInitialCode("");
                        setRetroModalOpen(true);
                      }}
                      className="p-2.5 rounded-xl border border-dashed border-[#0F3D4C]/40 dark:border-[#C5A059]/45 bg-card/80 hover:bg-[#0F3D4C]/[0.05] dark:hover:bg-[#091E26]/70 text-left flex items-center justify-between gap-2 transition-all"
                    >
                      <span className="text-[11px] font-bold text-[#0F3D4C] dark:text-[#E5C98B] flex items-center gap-1.5">
                        <History className="w-3.5 h-3.5 text-[#C5A059] shrink-0" />
                        <span>Escolher outra reserva que já saiu deste flat (por data ou hóspede)</span>
                      </span>
                      <span className="text-[11px] font-black text-[#0F3D4C] dark:text-[#E5C98B] shrink-0">Buscar →</span>
                    </button>
                  </div>
                </div>
              ) : (
                launchModalFlat?.currentReservation && (
                  <div className="p-3 rounded-2xl bg-sky-500/10 border border-sky-500/20 text-xs space-y-2">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <span className="font-bold text-foreground block">
                          Hóspede atual: {launchModalFlat.currentReservation.guestName} ({launchModalFlat.currentReservation.code})
                        </span>
                        <span className="text-[11px] text-muted-foreground">
                          {launchModalFlat.isCheckedOut
                            ? "✅ Hóspede já fez check-out: ao salvar itens pagos, o fechamento final será enviado no WhatsApp liberando o pagamento!"
                            : "📲 Hóspede no flat: ao salvar itens pagos, o resumo atualizado do quarto e o link do extrato serão enviados no WhatsApp."}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          const flatNum = launchModalFlat.flatNumber;
                          setLaunchModalFlat(null);
                          setRetroInitialFlat(flatNum);
                          setRetroInitialCode("");
                          setRetroModalOpen(true);
                        }}
                        className="px-2.5 py-1.5 rounded-xl bg-[#0F3D4C] hover:bg-[#091E26] text-white border border-[#C5A059]/40 text-[10px] font-bold flex items-center gap-1.5 shrink-0 transition-colors"
                        title="Lançar consumo esquecido para uma reserva anterior que já fez check-out neste flat"
                      >
                        <History className="w-3 h-3 text-[#E5C98B] shrink-0" />
                        <span>Lançar p/ reserva que já saiu</span>
                      </button>
                    </div>
                  </div>
                )
              )}

              {/* Bloco R4: Kit de Boas-Vindas (Cortesia da Casa) */}
              {(() => {
                const isLaunchUnoccupied =
                  launchModalFlat?.status === "livre" || launchModalFlat?.status === "entrada_hoje";
                const targetLaunchSummary = isLaunchUnoccupied
                  ? unoccupiedLaunchMode === "link_last_reservation"
                    ? launchModalFlat?.lastDepartedReservation?.welcomeKitSummary
                    : null
                  : launchModalFlat?.welcomeKitSummary;
                const savedLaunchWater = Math.min(2, Math.max(0, Number(targetLaunchSummary?.waterCupsConsumed) || 0));
                const savedLaunchPeanuts = Math.min(2, Math.max(0, Number(targetLaunchSummary?.peanutsConsumed) || 0));
                const hasPriorLaunchCourtesy = savedLaunchWater > 0 || savedLaunchPeanuts > 0;
                const maxLaunchWater = launchCourtesyCorrectionMode
                  ? 2
                  : isLaunchUnoccupied && unoccupiedLaunchMode === "internal_adjustment"
                  ? 2
                  : Math.max(0, 2 - savedLaunchWater);
                const maxLaunchPeanuts = launchCourtesyCorrectionMode
                  ? 2
                  : isLaunchUnoccupied && unoccupiedLaunchMode === "internal_adjustment"
                  ? 2
                  : Math.max(0, 2 - savedLaunchPeanuts);

                return (
                  <div className="p-3.5 rounded-2xl bg-gradient-to-r from-amber-500/10 via-sky-500/10 to-transparent border border-amber-500/30 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="text-base">🎁</span>
                        <div>
                          <h4 className="text-xs font-black text-foreground">Kit de Boas-Vindas (Cortesia da Casa)</h4>
                          <p className="text-[10px] text-muted-foreground">
                            {launchCourtesyCorrectionMode
                              ? "Modo correção: selecione o total correto da estadia (0, 1 ou 2)"
                              : hasPriorLaunchCourtesy
                              ? "Selecione quantas NOVAS unidades foram consumidas hoje (+0 mantém o já salvo)"
                              : "Conferência de consumo • Limite de até 2 unidades de cada por estadia"}
                          </p>
                        </div>
                      </div>
                      <Badge className="bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30 text-[9px] font-black shrink-0">
                        Cortesia R$ 0,00
                      </Badge>
                    </div>

                    {(hasPriorLaunchCourtesy || launchCourtesyCorrectionMode) && (
                      <div
                        className={`px-2.5 py-2 rounded-xl border text-[10px] font-bold flex items-center justify-between gap-2 flex-wrap ${
                          launchCourtesyCorrectionMode
                            ? "bg-amber-500/15 border-amber-500/40 text-amber-900 dark:text-amber-200"
                            : "bg-emerald-500/10 border-emerald-500/30 text-emerald-800 dark:text-emerald-300"
                        }`}
                      >
                        <span>
                          {launchCourtesyCorrectionMode
                            ? `✏️ Corrigindo estadia: antes 💧 ${savedLaunchWater}/2 • 🥜 ${savedLaunchPeanuts}/2 → novo total 💧 ${welcomeKitWaterConsumed}/2 • 🥜 ${welcomeKitPeanutsConsumed}/2`
                            : `✓ Já salvo nesta estadia: 💧 ${savedLaunchWater}/2 Água • 🥜 ${savedLaunchPeanuts}/2 Amendoim${
                                maxLaunchWater === 0 && maxLaunchPeanuts === 0 ? " (Limite 2/2 atingido)" : ""
                              }`}
                        </span>
                        <button
                          type="button"
                          aria-pressed={launchCourtesyCorrectionMode}
                          onClick={() => {
                            if (launchCourtesyCorrectionMode) {
                              setLaunchCourtesyCorrectionMode(false);
                              setWelcomeKitWaterConsumed(0);
                              setWelcomeKitPeanutsConsumed(0);
                            } else {
                              setLaunchCourtesyCorrectionMode(true);
                              setWelcomeKitWaterConsumed(savedLaunchWater);
                              setWelcomeKitPeanutsConsumed(savedLaunchPeanuts);
                            }
                          }}
                          className="px-2 py-1 rounded-lg bg-card border border-border text-foreground hover:bg-muted font-black text-[10px] flex items-center gap-1 shrink-0"
                        >
                          {launchCourtesyCorrectionMode ? (
                            <>
                              <RotateCcw className="w-3 h-3 shrink-0" />
                              <span>Cancelar correção</span>
                            </>
                          ) : (
                            <>
                              <Pencil className="w-3 h-3 shrink-0" />
                              <span>Corrigir cortesia salva</span>
                            </>
                          )}
                        </button>
                      </div>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      {/* Copo d'Água Mineral 200ml */}
                      <div className="p-2.5 rounded-xl bg-card border border-border flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <span className="font-bold text-xs text-foreground block truncate">💧 Copo d'Água (200ml)</span>
                          <span className="text-[10px] text-sky-600 dark:text-sky-400 font-semibold block">
                            {launchCourtesyCorrectionMode
                              ? `Total na estadia (salvo: ${savedLaunchWater}/2)`
                              : savedLaunchWater >= 2
                              ? "✓ Já salvo: 2/2 (limite atingido)"
                              : savedLaunchWater > 0
                              ? `✓ Já salvo: ${savedLaunchWater}/2 • Adicional hoje:`
                              : "Estoque Anserve • R$ 0,00"}
                          </span>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          {[0, 1, 2].map((num) => {
                            const btnText = !launchCourtesyCorrectionMode && savedLaunchWater > 0 ? `+${num}` : `${num}`;
                            return (
                              <button
                                key={num}
                                type="button"
                                aria-label={`${btnText} Copo d'Água`}
                                aria-pressed={welcomeKitWaterConsumed === num}
                                disabled={num > maxLaunchWater}
                                onClick={() => {
                                  setWelcomeKitWaterConsumed(num);
                                  const nextTotalCourtesyW = launchCourtesyCorrectionMode
                                    ? num
                                    : Math.min(2, savedLaunchWater + num);
                                  const isInternalOnly = isLaunchUnoccupied && unoccupiedLaunchMode === "internal_adjustment";
                                  if (!isInternalOnly && nextTotalCourtesyW < 2) {
                                    const lockedPaidWater = launchPaidCorrectionMode
                                      ? Math.max(0, Number(launchSavedDaySnapshot.paidMap["prod_agua_mineral_copo"] || 0))
                                      : 0;
                                    setLaunchedQuantities((prev) => {
                                      const curPaidW = Number(prev["prod_agua_mineral_copo"] || 0);
                                      if (curPaidW <= lockedPaidWater) return prev;
                                      return { ...prev, prod_agua_mineral_copo: lockedPaidWater };
                                    });
                                  }
                                }}
                                className={`px-2 h-7 min-w-[28px] rounded-lg text-xs font-black transition-all disabled:opacity-30 disabled:cursor-not-allowed ${
                                  welcomeKitWaterConsumed === num
                                    ? "bg-sky-600 text-white shadow-xs"
                                    : "bg-muted/70 text-foreground hover:bg-muted"
                                }`}
                              >
                                {btnText}
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      {/* Amendoim Mendorato 27g */}
                      <div className="p-2.5 rounded-xl bg-card border border-border flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <span className="font-bold text-xs text-foreground block truncate">🥜 Amendoim Mendorato</span>
                          <span className="text-[10px] text-amber-600 dark:text-amber-400 font-semibold block">
                            {launchCourtesyCorrectionMode
                              ? `Total na estadia (salvo: ${savedLaunchPeanuts}/2)`
                              : savedLaunchPeanuts >= 2
                              ? "✓ Já salvo: 2/2 (limite atingido)"
                              : savedLaunchPeanuts > 0
                              ? `✓ Já salvo: ${savedLaunchPeanuts}/2 • Adicional hoje:`
                              : "Hotel Próprio • R$ 0,00"}
                          </span>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          {[0, 1, 2].map((num) => {
                            const btnText = !launchCourtesyCorrectionMode && savedLaunchPeanuts > 0 ? `+${num}` : `${num}`;
                            return (
                              <button
                                key={num}
                                type="button"
                                aria-label={`${btnText} Amendoim Mendorato`}
                                aria-pressed={welcomeKitPeanutsConsumed === num}
                                disabled={num > maxLaunchPeanuts}
                                onClick={() => setWelcomeKitPeanutsConsumed(num)}
                                className={`px-2 h-7 min-w-[28px] rounded-lg text-xs font-black transition-all disabled:opacity-30 disabled:cursor-not-allowed ${
                                  welcomeKitPeanutsConsumed === num
                                    ? "bg-amber-600 text-white shadow-xs"
                                    : "bg-muted/70 text-foreground hover:bg-muted"
                                }`}
                              >
                                {btnText}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </div>

                    <p className="text-[10px] text-muted-foreground italic">
                      * A reposição do kit é realizada exclusivamente pela camareira na virada de hóspede.
                    </p>
                  </div>
                );
              })()}

              {/* Seletor de Data do Lançamento (Dia) */}
              <div className="flex items-center justify-between gap-3 p-3 rounded-2xl bg-muted/50 border border-border">
                <div className="flex items-center gap-2">
                  <Calendar className="w-4 h-4 text-sky-500" aria-hidden="true" />
                  <div>
                    <Label htmlFor="launch-date-input" className="text-xs font-bold block">
                      Data do Lançamento (Dia)
                    </Label>
                    <span className="text-[10px] text-muted-foreground">
                      Registrado separado por dia como Dia {formatYmdToBr(launchDateYmd)}
                    </span>
                  </div>
                </div>
                <Input
                  id="launch-date-input"
                  type="date"
                  value={launchDateYmd}
                  onChange={(e) => setLaunchDateYmd(e.target.value)}
                  className="w-40 h-9 text-xs font-bold rounded-xl"
                />
              </div>

              {/* Aviso Anti-Duplicidade + Botão "Corrigir Consumo Salvo" (Q6 — igual à cortesia) */}
              {(launchSavedDaySnapshot.hasAnyItems || launchPaidCorrectionMode) && (
                <div
                  className={`p-3 rounded-2xl border text-xs space-y-2 ${
                    launchPaidCorrectionMode
                      ? "bg-amber-500/15 border-amber-500/45 text-amber-950 dark:text-amber-100"
                      : "bg-emerald-500/10 border-emerald-500/35 text-emerald-950 dark:text-emerald-100"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="min-w-0 space-y-0.5">
                      <span className="font-black text-[11px] block">
                        {launchPaidCorrectionMode
                          ? `✏️ Corrigindo consumo do dia ${formatYmdToBr(launchDateYmd)} (Antes: R$ ${launchSavedDaySnapshot.totalAmount.toFixed(2)} → Novo: R$ ${dailyLaunchCalculation.totalAmount.toFixed(2)})`
                          : `✓ Já lançado em ${formatYmdToBr(launchDateYmd)}: ${launchSavedDaySnapshot.summaryText} (R$ ${launchSavedDaySnapshot.totalAmount.toFixed(2)})`}
                      </span>
                      <span className="text-[10px] opacity-85 block">
                        {launchPaidCorrectionMode
                          ? "Ajuste abaixo a quantidade exata consumida no dia (ou deixe em 0 para zerar lançamento feito por engano)."
                          : "Marcar produtos abaixo irá ADICIONAR novos itens ao dia. Para corrigir um erro anterior, clique no botão ao lado:"}
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {launchPaidCorrectionMode &&
                        launchSavedDaySnapshot.totalLockedPaidUnits === 0 &&
                        dailyLaunchCalculation.totalUnits > 0 && (
                          <button
                            type="button"
                            onClick={() => setLaunchedQuantities({})}
                            className="px-2 py-1 rounded-lg bg-rose-600 text-white hover:bg-rose-700 font-black text-[10px]"
                          >
                            Zerar dia
                          </button>
                        )}
                      <button
                        type="button"
                        aria-pressed={launchPaidCorrectionMode}
                        disabled={launchSavedDaySnapshot.isFullyPaidLocked && !launchPaidCorrectionMode}
                        onClick={() => {
                          if (launchPaidCorrectionMode) {
                            setLaunchPaidCorrectionMode(false);
                            setLaunchedQuantities({});
                          } else {
                            setLaunchPaidCorrectionMode(true);
                            setLaunchSendCorrectionWa(true);
                            setLaunchedQuantities({ ...launchSavedDaySnapshot.qtyMap });
                          }
                        }}
                        className="px-2.5 py-1 rounded-lg bg-card border border-border text-foreground hover:bg-muted font-black text-[10px] flex items-center gap-1 disabled:opacity-45"
                      >
                        {launchPaidCorrectionMode ? (
                          <>
                            <RotateCcw className="w-3 h-3 shrink-0" />
                            <span>Cancelar correção</span>
                          </>
                        ) : (
                          <>
                            <Pencil className="w-3 h-3 shrink-0" />
                            <span>
                              {launchSavedDaySnapshot.isFullyPaidLocked
                                ? "Dia já pago"
                                : "Corrigir consumo salvo"}
                            </span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>

                  {launchPaidCorrectionMode &&
                    !(
                      (launchModalFlat?.status === "livre" || launchModalFlat?.status === "entrada_hoje") &&
                      unoccupiedLaunchMode === "internal_adjustment"
                    ) &&
                    (launchSavedDaySnapshot.hadPriorWa ? (
                      isManagerRole ? (
                        <label className="p-2 rounded-xl bg-card/80 border border-border flex items-start gap-2 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={launchSendCorrectionWa}
                            onChange={(e) => setLaunchSendCorrectionWa(e.target.checked)}
                            className="mt-0.5 rounded accent-sky-600"
                          />
                          <span className="text-[10px] font-semibold text-foreground leading-snug">
                            📲 Enviar mensagem de WhatsApp informando a correção ao hóspede (já recebeu aviso anterior)
                          </span>
                        </label>
                      ) : (
                        <div className="p-2 rounded-xl bg-card/80 border border-border text-[10px] font-semibold text-foreground leading-snug">
                          📲 Como o hóspede já recebeu mensagem anterior de consumo, enviaremos uma mensagem automática explicando a correção!
                        </div>
                      )
                    ) : (
                      <div className="p-2 rounded-xl bg-card/60 border border-border text-[10px] text-muted-foreground leading-snug">
                        🔕 Nenhuma mensagem anterior foi enviada ao hóspede — o ajuste atualizará apenas o sistema.
                      </div>
                    ))}
                </div>
              )}

              {/* Lista de Produtos para Lançar Quantidade Consumida no Dia */}
              {(() => {
                const isListUnoccupied =
                  launchModalFlat?.status === "livre" || launchModalFlat?.status === "entrada_hoje";
                const isInternalModeList = isListUnoccupied && unoccupiedLaunchMode === "internal_adjustment";
                const targetListSummary = isListUnoccupied
                  ? unoccupiedLaunchMode === "link_last_reservation"
                    ? launchModalFlat?.lastDepartedReservation?.welcomeKitSummary
                    : null
                  : launchModalFlat?.welcomeKitSummary;
                const savedListWater = Math.min(2, Math.max(0, Number(targetListSummary?.waterCupsConsumed) || 0));
                const maxListWaterToAdd = launchCourtesyCorrectionMode ? 2 : Math.max(0, 2 - savedListWater);
                const effectiveCourtesyWaterSelected = launchCourtesyCorrectionMode
                  ? welcomeKitWaterConsumed
                  : Math.min(2, savedListWater + welcomeKitWaterConsumed);
                const remainingCourtesyWaterCups = isInternalModeList
                  ? 0
                  : Math.max(0, 2 - effectiveCourtesyWaterSelected);

                return (
              <div className="border border-border rounded-2xl overflow-hidden bg-card">
                <div className="divide-y divide-border max-h-[42vh] overflow-y-auto overscroll-contain">
                  {dailyLaunchCalculation.rows.map(({ product: prod, qty, subtotal }) => {
                    const minLockedQty = launchPaidCorrectionMode
                      ? Math.max(0, Number(launchSavedDaySnapshot.paidMap[prod.id] || 0))
                      : 0;
                    const savedPrevQty = launchPaidCorrectionMode
                      ? Math.max(0, Number(launchSavedDaySnapshot.qtyMap[prod.id] || 0))
                      : 0;
                    const isWaterCupProd = prod.id === "prod_agua_mineral_copo";
                    const waterCupCourtesyActive = isWaterCupProd && !isInternalModeList && remainingCourtesyWaterCups > 0;

                    return (
                      <div
                        key={prod.id}
                        className={`p-3 flex items-center justify-between gap-3 transition-colors ${
                          launchPaidCorrectionMode && qty !== savedPrevQty
                            ? "bg-amber-500/10"
                            : qty > 0
                            ? "bg-[#0F3D4C]/[0.06] dark:bg-[#C5A059]/10"
                            : waterCupCourtesyActive
                            ? "bg-amber-500/[0.04]"
                            : "bg-card"
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-bold text-xs sm:text-sm text-foreground block truncate">
                              {prod.name}
                            </span>
                            {minLockedQty > 0 && (
                              <Badge className="bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30 text-[9px] px-1.5 py-0 h-4">
                                ✓ {minLockedQty} pago
                              </Badge>
                            )}
                            {isWaterCupProd && !isInternalModeList && (
                              waterCupCourtesyActive ? (
                                <Badge className="bg-[#091E26] text-[#E5C98B] border border-[#C5A059]/45 text-[9px] px-1.5 py-0 h-4 font-bold">
                                  🎁 Cortesia {effectiveCourtesyWaterSelected}/2 (R$ 0,00)
                                </Badge>
                              ) : (
                                <Badge className="bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30 text-[9px] px-1.5 py-0 h-4 font-bold">
                                  ✓ Cortesia 2/2 usada • extra R$ {Number(prod.price).toFixed(2)}
                                </Badge>
                              )
                            )}
                          </div>
                          <span className="text-[11px] text-muted-foreground block">
                            {waterCupCourtesyActive ? (
                              <span className="text-[#0F3D4C] dark:text-[#E5C98B] font-semibold">
                                Primeiros 2 copos da estadia são cortesia (faltam {remainingCourtesyWaterCups}/2) — tocar em + lança como cortesia R$ 0,00.
                              </span>
                            ) : (
                              <>
                                R$ {Number(prod.price).toFixed(2)} un. • Padrão no flat:{" "}
                                <strong>{prod.defaultQuantity ?? 2} un.</strong>
                                {launchPaidCorrectionMode && savedPrevQty > 0
                                  ? ` • Salvo: ${savedPrevQty}x`
                                  : ""}
                              </>
                            )}
                          </span>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          {qty > 0 && (
                            <span className="text-xs font-black font-mono text-[#0F3D4C] dark:text-[#E5C98B] mr-1">
                              R$ {subtotal.toFixed(2)}
                            </span>
                          )}

                          <button
                            type="button"
                            aria-label={`Diminuir ${prod.name}`}
                            disabled={qty <= minLockedQty}
                            onClick={() =>
                              setLaunchedQuantities((prev) => ({
                                ...prev,
                                [prod.id]: Math.max(minLockedQty, qty - 1)
                              }))
                            }
                            className="w-8 h-8 rounded-xl bg-muted/70 hover:bg-muted active:scale-95 disabled:opacity-30 flex items-center justify-center text-foreground border border-border"
                          >
                            <Minus className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>

                          <span className="font-black text-sm text-foreground text-center min-w-[24px]">
                            {qty}
                          </span>

                          <button
                            type="button"
                            aria-label={
                              waterCupCourtesyActive
                                ? `Lançar 1 Copo d'Água como cortesia (${effectiveCourtesyWaterSelected + 1}/2)`
                                : `Aumentar ${prod.name}`
                            }
                            onClick={() => {
                              if (waterCupCourtesyActive) {
                                setWelcomeKitWaterConsumed((prev) => Math.min(maxListWaterToAdd, prev + 1));
                                return;
                              }
                              setLaunchedQuantities((prev) => ({
                                ...prev,
                                [prod.id]: qty + 1
                              }));
                            }}
                            className={`w-8 h-8 rounded-xl active:scale-95 flex items-center justify-center font-bold shadow-xs ${
                              waterCupCourtesyActive
                                ? "bg-[#091E26] hover:bg-[#0F3D4C] text-[#E5C98B] border border-[#C5A059]/60"
                                : "bg-[#0F3D4C] hover:bg-[#091E26] text-white"
                            }`}
                          >
                            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Rodapé Total do Dia */}
                <div className="bg-muted/90 border-t border-border p-3 flex items-center justify-between">
                  <div>
                    <span className="text-[11px] text-muted-foreground font-bold block">
                      Total do Lançamento ({formatYmdToBr(launchDateYmd)}):
                    </span>
                    <span className="text-xs font-bold text-foreground">
                      {dailyLaunchCalculation.totalUnits} {dailyLaunchCalculation.totalUnits === 1 ? "item pago" : "itens pagos"}
                      {launchCourtesyCorrectionMode
                        ? ` • cortesia ajustada (💧 ${welcomeKitWaterConsumed}/2, 🥜 ${welcomeKitPeanutsConsumed}/2)`
                        : (welcomeKitWaterConsumed > 0 || welcomeKitPeanutsConsumed > 0)
                        ? ` + ${welcomeKitWaterConsumed + welcomeKitPeanutsConsumed} cortesia(s)`
                        : ""}
                    </span>
                  </div>
                  <div className="text-right">
                    <span className="text-base font-black font-mono text-[#0F3D4C] dark:text-[#E5C98B]">
                      {launchModalFlat &&
                      (launchModalFlat.status === "livre" || launchModalFlat.status === "entrada_hoje") &&
                      unoccupiedLaunchMode === "internal_adjustment"
                        ? "R$ 0,00 (Ajuste)"
                        : `R$ ${dailyLaunchCalculation.totalAmount.toFixed(2)}`}
                    </span>
                  </div>
                </div>
              </div>
                );
              })()}

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <Label className="text-xs font-bold">Foto do Frigobar (Opcional)</Label>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => fileInputRef.current?.click()}
                    className="h-7 text-[11px] rounded-xl font-bold"
                  >
                    <Camera className="w-3.5 h-3.5 mr-1" />
                    Tirar Foto
                  </Button>
                </div>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  capture="environment"
                  multiple
                  onChange={handlePhotoCapture}
                  className="hidden"
                />

                {capturedPhotos.length > 0 && (
                  <div className="flex items-center gap-2 overflow-x-auto py-1">
                    {capturedPhotos.map((photo, i) => (
                      <div key={i} className="relative w-16 h-16 rounded-xl overflow-hidden border border-border shrink-0">
                        <img src={photo} alt={`Foto ${i + 1}`} className="w-full h-full object-cover" />
                        <button
                          type="button"
                          onClick={() => removePhoto(i)}
                          className="absolute top-1 right-1 bg-black/70 text-white rounded-full p-0.5 hover:bg-red-600"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="launch-notes-textarea" className="text-xs font-bold">
                  Observações{" "}
                  {(launchModalFlat?.status === "livre" || launchModalFlat?.status === "entrada_hoje") &&
                  unoccupiedLaunchMode === "internal_adjustment"
                    ? "(Motivo do Ajuste / Ocorrência)"
                    : "(Opcional)"}
                </Label>
                <Textarea
                  id="launch-notes-textarea"
                  placeholder={
                    launchModalFlat?.status === "livre" || launchModalFlat?.status === "entrada_hoje"
                      ? "Ex: Falta constatada em conferência preventiva com flat sem hóspede."
                      : "Ex: Reposição diária realizada."
                  }
                  value={launchNotes}
                  onChange={(e) => setLaunchNotes(e.target.value)}
                  className="text-xs rounded-2xl resize-y min-h-[52px]"
                />
              </div>
            </div>

            <DialogFooter className="pt-2 flex flex-col sm:flex-row gap-2">
              <Button
                variant="outline"
                onClick={() => setLaunchModalFlat(null)}
                className="rounded-xl text-xs font-bold"
              >
                Cancelar
              </Button>
              {(() => {
                const isFooterUnoccupied =
                  launchModalFlat?.status === "livre" || launchModalFlat?.status === "entrada_hoje";
                const footerTargetSummary = isFooterUnoccupied
                  ? unoccupiedLaunchMode === "link_last_reservation"
                    ? launchModalFlat?.lastDepartedReservation?.welcomeKitSummary
                    : null
                  : launchModalFlat?.welcomeKitSummary;
                const footerSavedW = Math.min(2, Math.max(0, Number(footerTargetSummary?.waterCupsConsumed) || 0));
                const footerSavedP = Math.min(2, Math.max(0, Number(footerTargetSummary?.peanutsConsumed) || 0));
                const footerHasCourtesyCorrection =
                  launchCourtesyCorrectionMode &&
                  (welcomeKitWaterConsumed !== footerSavedW || welcomeKitPeanutsConsumed !== footerSavedP);

                return (
                  <Button
                    disabled={
                      submittingInspection ||
                      (launchPaidCorrectionMode
                        ? !hasLaunchPaidCorrectionDiff &&
                          !footerHasCourtesyCorrection &&
                          welcomeKitWaterConsumed === 0 &&
                          welcomeKitPeanutsConsumed === 0
                        : launchCourtesyCorrectionMode
                        ? dailyLaunchCalculation.totalUnits === 0 && !footerHasCourtesyCorrection
                        : dailyLaunchCalculation.totalUnits === 0 &&
                          welcomeKitWaterConsumed === 0 &&
                          welcomeKitPeanutsConsumed === 0) ||
                      ((launchModalFlat?.status === "livre" || launchModalFlat?.status === "entrada_hoje") &&
                        unoccupiedLaunchMode === "link_last_reservation" &&
                        !launchModalFlat?.lastDepartedReservation)
                    }
                    onClick={handleSubmitLaunchConsumo}
                    className={`rounded-xl text-xs font-bold text-white ${
                      launchPaidCorrectionMode
                        ? "bg-amber-600 hover:bg-amber-700"
                        : "bg-sky-600 hover:bg-sky-700"
                    }`}
                  >
                    {submittingInspection
                      ? launchPaidCorrectionMode
                        ? "Salvando Correção..."
                        : "Salvando Lançamento..."
                      : launchPaidCorrectionMode
                      ? dailyLaunchCalculation.totalUnits === 0
                        ? "Zerar Consumo do Dia (R$ 0,00)"
                        : `Salvar Correção do Dia (R$ ${dailyLaunchCalculation.totalAmount.toFixed(2)})`
                      : launchModalFlat &&
                        (launchModalFlat.status === "livre" || launchModalFlat.status === "entrada_hoje") &&
                        unoccupiedLaunchMode === "internal_adjustment"
                      ? "Registrar Ocorrência / Ajuste Interno"
                      : dailyLaunchCalculation.totalUnits === 0 && footerHasCourtesyCorrection
                      ? "Salvar Correção de Cortesia (R$ 0,00)"
                      : dailyLaunchCalculation.totalUnits === 0 &&
                        (welcomeKitWaterConsumed > 0 || welcomeKitPeanutsConsumed > 0)
                      ? "Salvar Consumo de Cortesia (R$ 0,00)"
                      : `Salvar Lançamento do Dia (R$ ${dailyLaunchCalculation.totalAmount.toFixed(2)})`}
                  </Button>
                );
              })()}
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Modal 3: Confirmação Rápida Anti-Toque Acidental para NQ / NP */}
        <Dialog
          open={Boolean(confirmSkipTarget)}
          onOpenChange={(open) => {
            if (!open) setConfirmSkipTarget(null);
          }}
        >
          <DialogContent className="sm:max-w-sm rounded-3xl p-5">
            <DialogHeader>
              <DialogTitle className="text-base font-black flex items-center gap-2">
                {confirmSkipTarget?.type === "nq" ? (
                  <>
                    <Ban className="w-5 h-5 text-amber-600" />
                    <span>Confirmar NQ — Flat {confirmSkipTarget?.flat.flatNumber}?</span>
                  </>
                ) : (
                  <>
                    <BellOff className="w-5 h-5 text-rose-600" />
                    <span>Confirmar NP — Flat {confirmSkipTarget?.flat.flatNumber}?</span>
                  </>
                )}
              </DialogTitle>
              <DialogDescription className="text-xs leading-relaxed pt-1">
                {confirmSkipTarget?.type === "nq"
                  ? "Registra que o hóspede informou que não quer reposição/conferência hoje."
                  : "Registra que o apartamento está com plaquinha/aviso de Não Perturbe na porta."}
              </DialogDescription>
            </DialogHeader>

            <div className="p-3 rounded-2xl bg-muted/50 border border-border text-[11px] text-muted-foreground space-y-1">
              <p>• Retira o Flat {confirmSkipTarget?.flat.flatNumber} da fila <strong>Pendentes Hoje</strong>.</p>
              <p>• <strong>Não envia</strong> nenhuma mensagem no WhatsApp do hóspede.</p>
              <p>• Você pode <strong>Desfazer</strong> ou <strong>Lançar Consumo</strong> depois caso o hóspede libere o quarto.</p>
            </div>

            <DialogFooter className="grid grid-cols-2 gap-2 pt-1">
              <Button
                type="button"
                variant="outline"
                onClick={() => setConfirmSkipTarget(null)}
                className="rounded-xl text-xs font-bold h-10"
              >
                Cancelar
              </Button>
              <Button
                type="button"
                disabled={submittingInspection}
                onClick={handleConfirmSkipMark}
                className={`rounded-xl text-xs font-black h-10 text-white ${
                  confirmSkipTarget?.type === "nq"
                    ? "bg-amber-600 hover:bg-amber-700"
                    : "bg-rose-600 hover:bg-rose-700"
                }`}
              >
                {submittingInspection
                  ? "Salvando..."
                  : confirmSkipTarget?.type === "nq"
                  ? "Confirmar NQ"
                  : "Confirmar NP"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      {kioskSetupDialogNode}
      <MinibarRetroactiveLaunchDialog
        open={retroModalOpen}
        onClose={() => setRetroModalOpen(false)}
        onSuccess={() => fetchData()}
        products={products}
        initialFlatNumber={retroInitialFlat}
        initialReservationCode={retroInitialCode}
        inspectorName={inspectorName || user?.name || "Repositora Anserve"}
        inspectorId={selectedRestockerId || user?.id || undefined}
        anserveToken={localToken}
        onShiftExpired={() => handleSwitchRestocker({ expired: true })}
      />
    </div>
  );

  if (isDedicatedScreen) {
    return <div className="min-h-[100dvh] bg-background text-foreground">{pageMainContent}</div>;
  }

  return <Shell>{pageMainContent}</Shell>;
}
