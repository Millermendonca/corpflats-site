import React, { useState, useEffect, useRef, useCallback, useMemo } from "react";
import { useRoute, useLocation } from "wouter";
import { CorpFlatsIcon, CorpFlatsWordmark, CorpFlatsLogo } from "@/components/brand-logo";
import { BreakfastItemPicture, BreakfastStandardPicture } from "@/components/breakfast-picture";
import {
  BREAKFAST_COFFEE_ITEMS,
  BREAKFAST_OTHER_BEVERAGE_ITEMS,
  BREAKFAST_BREAD_ITEMS,
  BREAKFAST_ACCOMPANIMENT_ITEMS,
  BREAKFAST_COMPLEMENT_ITEMS,
  BREAKFAST_SWEET_ITEMS,
  BREAKFAST_FRUIT_ITEMS,
  type BreakfastVisualItem
} from "@/components/breakfast-catalog";
import { FrigobarPicture } from "@/components/frigobar-picture";
import { useToast } from "@/hooks/use-toast";
import {
  Wifi,
  Coffee,
  BellOff,
  Bell,
  FileText,
  Refrigerator,
  CalendarPlus,
  LogOut,
  Compass,
  Tv,
  Play,
  Pause,
  SkipForward,
  Volume2,
  VolumeX,
  Check,
  Clock,
  Sparkles,
  ShieldCheck,
  AlertCircle,
  RefreshCw,
  Settings,
  Music,
  ExternalLink,
  ChevronRight,
  LayoutGrid,
  ChevronLeft,
  MapPin,
  QrCode,
  Navigation,
  Star,
  Sun,
  Cloud,
  CloudRain,
  Car,
  Smartphone,
  KeyRound,
  CheckCircle2,
  Footprints
} from "lucide-react";

const TV_DEVICE_TOKEN_KEY = "corpflats_tv_device_token_v1";
const TV_TEMP_DEVICE_ID_KEY = "corpflats_tv_temp_id_v1";
const TV_AUDIO_CACHE_NAME = "corpflats-tv-audio-cache-v1";

type TvNavTab = "home" | "apps" | "breakfast" | "minibar" | "stay" | "guide";
type StaySubPanel = "portal" | "dnd" | "nfse" | "extend" | "wifi" | "garage" | "checkout";
type MapFilterTab = "soho" | "restaurants" | "health" | "essentials" | "routes";

declare global {
  interface Window {
    AndroidTVBridge?: {
      launchApp?: (packageName: string, fallbackUrl?: string) => boolean;
      wakeTvCec?: () => void;
      standbyTvCec?: () => void;
      clearStreamingSessions?: () => void;
    };
  }
}

function formatBRL(val: number): string {
  return new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: "BRL"
  }).format(Number(val) || 0);
}

function buildQrImageUrl(data: string, size = 240): string {
  return `https://api.qrserver.com/v1/create-qr-code/?size=${size}x${size}&margin=8&data=${encodeURIComponent(data)}`;
}

function resolveDayGreeting(timeStr?: string): string {
  const hour = Number(String(timeStr || "14:00").split(":")[0]);
  if (hour >= 5 && hour < 12) return "Bom dia";
  if (hour >= 12 && hour < 18) return "Boa tarde";
  return "Boa noite";
}

const SYNTH_CHORD_PROGRESSIONS: Record<string, number[][]> = {
  bossa: [
    [261.63, 329.63, 392.0, 493.88],
    [293.66, 349.23, 440.0, 523.25],
    [196.0, 246.94, 329.63, 392.0],
    [261.63, 329.63, 440.0, 493.88]
  ],
  jazz: [
    [349.23, 440.0, 523.25, 659.25],
    [329.63, 392.0, 493.88, 587.33],
    [293.66, 349.23, 440.0, 523.25],
    [261.63, 329.63, 392.0, 493.88]
  ],
  acoustic: [
    [220.0, 277.18, 329.63, 415.3],
    [293.66, 369.99, 440.0, 554.37],
    [246.94, 293.66, 369.99, 440.0],
    [329.63, 415.3, 493.88, 587.33]
  ],
  lounge: [
    [233.08, 293.66, 349.23, 440.0],
    [196.0, 233.08, 293.66, 349.23],
    [261.63, 311.13, 392.0, 466.16],
    [349.23, 440.0, 523.25, 622.25]
  ]
};

const BREAKFAST_TV_CATEGORIES: Array<{
  id: string;
  label: string;
  rule: string;
  maxPick: number;
  items: BreakfastVisualItem[];
}> = [
  { id: "cafe", label: "Cafés", rule: "1 opção", maxPick: 1, items: BREAKFAST_COFFEE_ITEMS },
  { id: "bebidas", label: "Bebidas", rule: "1 opção", maxPick: 1, items: BREAKFAST_OTHER_BEVERAGE_ITEMS },
  { id: "paes", label: "Pães", rule: "Até 2", maxPick: 2, items: BREAKFAST_BREAD_ITEMS },
  { id: "acomp", label: "Frios & Ovos", rule: "Até 4", maxPick: 4, items: BREAKFAST_ACCOMPANIMENT_ITEMS },
  { id: "comp", label: "Complementos", rule: "Até 2", maxPick: 2, items: BREAKFAST_COMPLEMENT_ITEMS },
  { id: "doces", label: "Doces & Bolo", rule: "Até 2", maxPick: 2, items: BREAKFAST_SWEET_ITEMS },
  { id: "frutas", label: "Frutas", rule: "1 opção", maxPick: 1, items: BREAKFAST_FRUIT_ITEMS }
];

const SOHO_GUIDE_PHOTOS: Record<string, string> = {
  "soho-rooftop": "/photos/soho/06-cobertura-jacuzzi-640w.webp",
  "gastronomia-centro": "/photos/soho/03-mesa-jantar-640w.webp",
  "farmacia-conveniencia": "/photos/soho/11-lobby-elevadores-640w.webp",
  "reserva-direta-vip": "/photos/soho/01-quarto-bancada-640w.webp"
};

const STREAMING_CARD_THEMES: Record<
  string,
  { bg: string; badge: string; wordmark: string }
> = {
  netflix: {
    bg: "linear-gradient(135deg, #1A0507 0%, #520910 55%, #B80710 100%)",
    badge: "#E50914",
    wordmark: "NETFLIX"
  },
  youtube: {
    bg: "linear-gradient(135deg, #1C090C 0%, #4A0D14 55%, #B8001F 100%)",
    badge: "#FF0033",
    wordmark: "YouTube"
  },
  globoplay: {
    bg: "linear-gradient(135deg, #1E0D08 0%, #6B1D0F 55%, #E0431F 100%)",
    badge: "#FB542B",
    wordmark: "globoplay"
  },
  primevideo: {
    bg: "linear-gradient(135deg, #061826 0%, #0A3A5C 55%, #0079AF 100%)",
    badge: "#00A8E1",
    wordmark: "prime video"
  },
  disneyplus: {
    bg: "linear-gradient(135deg, #050D26 0%, #0B2159 55%, #113CCF 100%)",
    badge: "#113CCF",
    wordmark: "Disney+"
  },
  spotify: {
    bg: "linear-gradient(135deg, #071F11 0%, #0E4D29 55%, #168F44 100%)",
    badge: "#1DB954",
    wordmark: "Spotify"
  }
};

function renderGoogleTvAppGlyph(appId: string, fallbackName?: string) {
  switch (appId) {
    case "netflix":
      return (
        <div className="w-full h-full rounded-full bg-[#0A0A0A] flex items-center justify-center shadow-inner">
          <svg viewBox="0 0 36 36" className="w-7 h-7" aria-hidden="true">
            <path d="M11 6h4.6l5.4 15.2V6h4.5v24h-4.5L15.5 14.8V30H11V6z" fill="#E50914" />
          </svg>
        </div>
      );
    case "youtube":
      return (
        <div className="w-full h-full rounded-full bg-[#FAF7F2] flex items-center justify-center shadow-inner">
          <svg viewBox="0 0 36 36" className="w-8 h-8" aria-hidden="true">
            <rect x="4" y="9" width="28" height="18" rx="5.5" fill="#FF0033" />
            <path d="M15.5 14.2L22.6 18l-7.1 3.8v-7.6z" fill="#FFFFFF" />
          </svg>
        </div>
      );
    case "globoplay":
      return (
        <div
          className="w-full h-full rounded-full flex items-center justify-center shadow-inner"
          style={{ background: "linear-gradient(145deg, #FF6A3D 0%, #E63419 100%)" }}
        >
          <svg viewBox="0 0 36 36" className="w-7 h-7" aria-hidden="true">
            <rect x="9" y="9" width="18" height="18" rx="6" fill="none" stroke="#FFFFFF" strokeWidth="2.8" />
            <path d="M16 14.2l6.2 3.8-6.2 3.8v-7.6z" fill="#FFFFFF" />
          </svg>
        </div>
      );
    case "primevideo":
      return (
        <div
          className="w-full h-full rounded-full flex flex-col items-center justify-center shadow-inner"
          style={{ background: "linear-gradient(145deg, #00A8E1 0%, #005885 100%)" }}
        >
          <span className="text-[11px] font-extrabold tracking-tight text-white leading-none">prime</span>
          <svg viewBox="0 0 36 10" className="w-8 h-2.5 mt-0.5" aria-hidden="true">
            <path d="M5 2.5C12 8.2 24 8.2 31 2.5" fill="none" stroke="#FFFFFF" strokeWidth="2.2" strokeLinecap="round" />
            <path d="M28 1.8l3.5.5-.8 3.3" fill="none" stroke="#FFFFFF" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </div>
      );
    case "disneyplus":
      return (
        <div
          className="w-full h-full rounded-full flex items-center justify-center shadow-inner"
          style={{ background: "linear-gradient(145deg, #1648D6 0%, #07164A 100%)" }}
        >
          <span className="text-[13px] font-extrabold tracking-tight text-white">Disney+</span>
        </div>
      );
    case "spotify":
      return (
        <div className="w-full h-full rounded-full bg-[#121212] flex items-center justify-center shadow-inner">
          <svg viewBox="0 0 36 36" className="w-8 h-8" aria-hidden="true">
            <circle cx="18" cy="18" r="13" fill="#1DB954" />
            <path d="M12.2 14.8c3.6-1 8.5-.8 11.8 1" fill="none" stroke="#121212" strokeWidth="2.1" strokeLinecap="round" />
            <path d="M13 18.6c3-.8 7-.6 9.8.9" fill="none" stroke="#121212" strokeWidth="1.9" strokeLinecap="round" />
            <path d="M13.8 22.2c2.4-.6 5.5-.4 7.7.7" fill="none" stroke="#121212" strokeWidth="1.7" strokeLinecap="round" />
          </svg>
        </div>
      );
    default:
      return (
        <div
          className="w-full h-full rounded-full flex items-center justify-center shadow-inner"
          style={{ background: "linear-gradient(145deg, #0F3D4C 0%, #091E26 100%)" }}
        >
          <span className="text-xs font-extrabold text-[#FAF7F2]">
            {String(fallbackName || "TV").slice(0, 3).toUpperCase()}
          </span>
        </div>
      );
  }
}

function findSpatialCandidate(
  container: HTMLElement,
  currentEl: HTMLElement,
  direction: "up" | "down" | "left" | "right"
): HTMLElement | null {
  const rawNodes = Array.from(
    container.querySelectorAll<HTMLElement>('[data-tv-focusable="true"]:not([disabled])')
  );
  const candidates = rawNodes.filter((el) => {
    if (el === currentEl) return false;
    if (typeof el.checkVisibility === "function") {
      return el.checkVisibility();
    }
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  });

  if (candidates.length === 0) return null;

  const cur = currentEl.getBoundingClientRect();
  const curCx = cur.left + cur.width / 2;
  const curCy = cur.top + cur.height / 2;
  const tolerance = 4;

  type ScoredItem = {
    el: HTMLElement;
    overlapsPerp: boolean;
    gap: number;
    perpOffset: number;
  };

  const directional: ScoredItem[] = [];

  for (const el of candidates) {
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) continue;
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;

    if (direction === "right") {
      if (rect.left < cur.right - tolerance) continue;
      const overlaps = Math.min(cur.bottom, rect.bottom) > Math.max(cur.top, rect.top);
      directional.push({
        el,
        overlapsPerp: overlaps,
        gap: Math.max(0, rect.left - cur.right),
        perpOffset: Math.abs(cy - curCy)
      });
    } else if (direction === "left") {
      if (rect.right > cur.left + tolerance) continue;
      const overlaps = Math.min(cur.bottom, rect.bottom) > Math.max(cur.top, rect.top);
      directional.push({
        el,
        overlapsPerp: overlaps,
        gap: Math.max(0, cur.left - rect.right),
        perpOffset: Math.abs(cy - curCy)
      });
    } else if (direction === "down") {
      if (rect.top < cur.bottom - tolerance) continue;
      const overlaps = Math.min(cur.right, rect.right) > Math.max(cur.left, rect.left);
      directional.push({
        el,
        overlapsPerp: overlaps,
        gap: Math.max(0, rect.top - cur.bottom),
        perpOffset: Math.abs(cx - curCx)
      });
    } else if (direction === "up") {
      if (rect.bottom > cur.top + tolerance) continue;
      const overlaps = Math.min(cur.right, rect.right) > Math.max(cur.left, rect.left);
      directional.push({
        el,
        overlapsPerp: overlaps,
        gap: Math.max(0, cur.top - rect.bottom),
        perpOffset: Math.abs(cx - curCx)
      });
    }
  }

  if (directional.length === 0) return null;

  const aligned = directional.filter((item) => item.overlapsPerp);
  if (aligned.length > 0) {
    aligned.sort((a, b) => (a.gap !== b.gap ? a.gap - b.gap : a.perpOffset - b.perpOffset));
    return aligned[0].el;
  }

  const weight = 2.5;
  directional.sort((a, b) => a.gap + weight * a.perpOffset - (b.gap + weight * b.perpOffset));
  return directional[0].el;
}

export default function GuestTvPage() {
  const [, routeParams] = useRoute("/tv/:flatNumber");
  const [, setLocation] = useLocation();
  const { toast } = useToast();

  const tvContainerRef = useRef<HTMLDivElement | null>(null);
  const activeFocusRef = useRef<HTMLElement | null>(null);

  const [deviceToken, setDeviceToken] = useState<string>(() => {
    try {
      return localStorage.getItem(TV_DEVICE_TOKEN_KEY) || "";
    } catch {
      return "";
    }
  });

  const [previewFlat, setPreviewFlat] = useState<string>(() => {
    if (routeParams?.flatNumber) return routeParams.flatNumber;
    if (typeof window !== "undefined") {
      const sp = new URLSearchParams(window.location.search);
      return sp.get("flat") || "";
    }
    return "";
  });

  useEffect(() => {
    if (routeParams?.flatNumber && routeParams.flatNumber !== previewFlat) {
      setPreviewFlat(routeParams.flatNumber);
    }
  }, [routeParams?.flatNumber, previewFlat]);

  const [loading, setLoading] = useState(true);
  const [requiresPairing, setRequiresPairing] = useState(false);
  const [pairInfo, setPairInfo] = useState<{ pairCode: string; tempDeviceId: string; expiresAt: string } | null>(null);
  const [tvData, setTvData] = useState<any | null>(null);

  // Navegação estilo Google TV (Android 14 / Material You)
  const [activeTab, setActiveTab] = useState<TvNavTab>("home");
  const [staySub, setStaySub] = useState<StaySubPanel>("dnd");
  const [heroSlideIdx, setHeroSlideIdx] = useState<number>(0);
  const [spotlightBackdrop, setSpotlightBackdrop] = useState<string>("/photos/soho/02-flat-integrado-1600w.webp");
  const [spotlightTitle, setSpotlightTitle] = useState<string>("");
  const [spotlightNote, setSpotlightNote] = useState<string>("");
  const [spotlightEyebrow, setSpotlightEyebrow] = useState<string>("");
  const [clockStr, setClockStr] = useState<string>("");

  // Player de Música Ambiente
  const [isPlaying, setIsPlaying] = useState(false);
  const [volume, setVolume] = useState(25);
  const [trackIndex, setTrackIndex] = useState(0);
  const [cachedAudioUrls, setCachedAudioUrls] = useState<Record<string, string>>({});
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const synthTimerRef = useRef<number | null>(null);
  const autoTriggeredForResRef = useRef<string | null>(null);

  const [busyAction, setBusyAction] = useState(false);
  const [dndModeChoice, setDndModeChoice] = useState<"today" | "stay">("today");

  // Café da Manhã (Split-Stage Smart TV)
  const [bfTimeSlot, setBfTimeSlot] = useState("08:00");
  const [bfActiveHour, setBfActiveHour] = useState("08");
  const [bfMode, setBfMode] = useState<"standard" | "custom">("standard");
  const [bfActiveCatId, setBfActiveCatId] = useState<string>("cafe");
  const [bfSelectedByCat, setBfSelectedByCat] = useState<Record<string, string[]>>({
    cafe: ["Café com leite"],
    bebidas: ["Suco de laranja"],
    paes: ["Pão francês", "Pão de queijo"],
    acomp: ["Queijo mussarela", "Presunto", "Ovos mexidos"],
    comp: ["Manteiga"],
    doces: ["Bolo do dia"],
    frutas: ["Salada de frutas"]
  });

  // Frigobar (Split-Stage Smart TV)
  const [minibarTab, setMinibarTab] = useState<"menu" | "statement" | "invoice">("menu");
  const [mbWantsInvoice, setMbWantsInvoice] = useState<boolean>(true);
  const [mbInvoicePref, setMbInvoicePref] = useState<"detailed" | "water" | "minibar_consumption">("detailed");
  const [mbSplitMode, setMbSplitMode] = useState<"titular" | "half_and_half">("titular");

  // Nota Fiscal da Hospedagem (NFS-e)
  const [nfseDocInput, setNfseDocInput] = useState("");
  const [nfseEmailInput, setNfseEmailInput] = useState("");
  const [editingNfseDoc, setEditingNfseDoc] = useState(false);

  // Diária Extra
  const [extraNightsCount, setExtraNightsCount] = useState(1);
  const [extendPreview, setExtendPreview] = useState<any | null>(null);
  const [extendCheckoutHold, setExtendCheckoutHold] = useState<any | null>(null);
  const [holdRemainingSec, setHoldRemainingSec] = useState<number | null>(null);

  const [launchedAppModal, setLaunchedAppModal] = useState<any | null>(null);
  const [checkoutConfirmOpen, setCheckoutConfirmOpen] = useState(false);
  const [portalQrModalOpen, setPortalQrModalOpen] = useState(false);
  const [focusedBfItem, setFocusedBfItem] = useState<BreakfastVisualItem | null>(null);

  // Integração Google Maps Platform (Clima Ao Vivo, Locais Próximos e Rotas c/ Trânsito)
  const [weatherData, setWeatherData] = useState<any | null>(null);
  const [mapsCfg, setMapsCfg] = useState<any | null>(null);
  const [mapFilter, setMapFilter] = useState<MapFilterTab>("soho");
  const [nearbyPlaces, setNearbyPlaces] = useState<any[]>([]);
  const [loadingNearby, setLoadingNearby] = useState(false);
  const [routePreset, setRoutePreset] = useState<string>("rodoviaria");
  const [routeMode, setRouteMode] = useState<"DRIVE" | "WALK">("DRIVE");
  const [routeData, setRouteData] = useState<any | null>(null);
  const [focusedMapSpot, setFocusedMapSpot] = useState<{
    eyebrow: string;
    title: string;
    subtitle: string;
    photo: string;
    qrUrl?: string | null;
    qrLabel?: string;
    rating?: number | null;
    openNow?: boolean | null;
  } | null>(null);

  // Clima Ao Vivo + Config Google Maps Platform (atualiza clima a cada 30 min)
  useEffect(() => {
    let alive = true;
    const loadWeather = () => {
      fetch("/api/public/google-maps/weather")
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (alive && d?.ok && d?.temperatureC !== null && d?.temperatureC !== undefined) {
            setWeatherData(d);
          }
        })
        .catch(() => {});
    };
    loadWeather();
    fetch("/api/public/google-maps/config")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (alive && d) setMapsCfg(d);
      })
      .catch(() => {});
    const id = window.setInterval(loadWeather, 30 * 60 * 1000);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, []);

  // Carrega Google Places Nearby quando o hóspede entra na aba Mapa & Soho
  useEffect(() => {
    if (activeTab !== "guide") return;
    if (!["restaurants", "health", "essentials"].includes(mapFilter)) return;
    let alive = true;
    setLoadingNearby(true);
    fetch(`/api/public/google-maps/nearby?category=${encodeURIComponent(mapFilter)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!alive) return;
        const list = Array.isArray(d?.places) ? d.places : [];
        setNearbyPlaces(list);
        if (list[0]) {
          const p = list[0];
          setFocusedMapSpot({
            eyebrow: `${p.typeLabel || "Google Places"} · ${p.walkMinutes ? `${p.walkMinutes} min a pé` : p.distanceText || "Próximo ao Soho"}`,
            title: p.name,
            subtitle: p.address || "Escaneie o QR Code ao lado para abrir direto no Google Maps do seu celular.",
            photo: mapFilter === "restaurants" ? "/photos/soho/03-mesa-jantar-1600w.webp" : "/photos/soho/11-lobby-elevadores-1600w.webp",
            qrUrl: p.googleMapsUri || mapsCfg?.googleMapsUrl || "https://share.google/LHu3541d5lhkdvbL2",
            qrLabel: "Abrir no Google Maps",
            rating: p.rating,
            openNow: p.openNow
          });
        }
      })
      .catch(() => {})
      .finally(() => {
        if (alive) setLoadingNearby(false);
      });
    return () => {
      alive = false;
    };
  }, [activeTab, mapFilter, mapsCfg?.googleMapsUrl]);

  // Carrega Google Routes (com trânsito em tempo real) quando o filtro é "routes"
  useEffect(() => {
    if (activeTab !== "guide" || mapFilter !== "routes") return;
    let alive = true;
    fetch(`/api/public/google-maps/route?preset=${encodeURIComponent(routePreset)}&mode=${encodeURIComponent(routeMode)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (alive && d) setRouteData(d);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [activeTab, mapFilter, routePreset, routeMode]);

  useEffect(() => {
    const updateClock = () => {
      const str = new Intl.DateTimeFormat("pt-BR", {
        timeZone: "America/Sao_Paulo",
        hour: "2-digit",
        minute: "2-digit"
      }).format(new Date());
      setClockStr(str);
    };
    updateClock();
    const id = window.setInterval(updateClock, 15000);
    return () => window.clearInterval(id);
  }, []);

  const buildAuthHeaders = useCallback(() => {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (deviceToken) {
      headers["X-TV-Device-Token"] = deviceToken;
    }
    return headers;
  }, [deviceToken]);

  const recordGuestInteraction = useCallback(
    (dismissAmbience = false) => {
      const q = previewFlat ? `?flat=${encodeURIComponent(previewFlat)}` : "";
      fetch(`/api/tv/interaction${q}`, {
        method: "POST",
        headers: buildAuthHeaders(),
        body: JSON.stringify({ dismissAmbience })
      }).catch(() => {});
    },
    [previewFlat, buildAuthHeaders]
  );

  const fetchBootstrap = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        const params = new URLSearchParams();
        if (previewFlat) params.set("flat", previewFlat);
        params.set("playing", isPlaying ? "1" : "0");
        params.set("section", activeTab === "stay" ? staySub : activeTab);

        const res = await fetch(`/api/tv/bootstrap?${params.toString()}`, {
          headers: buildAuthHeaders()
        });

        if (res.status === 401) {
          setRequiresPairing(true);
          setTvData(null);
          setLoading(false);
          return;
        }

        const json = await res.json();
        if (res.ok && json.success) {
          setRequiresPairing(false);
          setTvData(json);

          if (json.pendingCommand?.id) {
            const cmd = json.pendingCommand;
            if (cmd.type === "WAKE_AND_PLAY_AMBIENCE") {
              window.AndroidTVBridge?.wakeTvCec?.();
              setVolume(Number(json.ambience?.defaultVolume ?? 25));
              setIsPlaying(true);
              toast({
                title: "Boas-Vindas Ativadas",
                description: "Trilha sonora ambiente iniciada automaticamente."
              });
            } else if (cmd.type === "STOP_AMBIENCE") {
              setIsPlaying(false);
            } else if (cmd.type === "STANDBY_TV") {
              setIsPlaying(false);
              window.AndroidTVBridge?.standbyTvCec?.();
            } else if (cmd.type === "WIPE_STREAMING_SESSIONS") {
              window.AndroidTVBridge?.clearStreamingSessions?.();
              try {
                sessionStorage.clear();
              } catch {}
              setActiveTab("home");
              toast({
                title: "Privacidade Concluída",
                description: "Sessões de streaming limpas para o próximo hóspede."
              });
            } else if (cmd.type === "RELOAD_UI") {
              window.location.reload();
            }

            const q = previewFlat ? `?flat=${encodeURIComponent(previewFlat)}` : "";
            fetch(`/api/tv/ack-command${q}`, {
              method: "POST",
              headers: buildAuthHeaders(),
              body: JSON.stringify({ commandId: cmd.id })
            }).catch(() => {});
          }
        }
      } catch {
        // Mantém cache em memória se houver oscilação de rede
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [previewFlat, isPlaying, activeTab, staySub, buildAuthHeaders, toast]
  );

  useEffect(() => {
    fetchBootstrap(false);
    const id = window.setInterval(() => fetchBootstrap(true), 12000);
    return () => window.clearInterval(id);
  }, [fetchBootstrap]);

  // Pareamento de 6 dígitos
  useEffect(() => {
    if (!requiresPairing) return;
    let cancelled = false;
    let pollTimer: number | null = null;

    const ensurePairCode = async () => {
      try {
        let tempId = "";
        try {
          tempId = localStorage.getItem(TV_TEMP_DEVICE_ID_KEY) || "";
        } catch {}
        const res = await fetch("/api/tv/pair/request", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ tempDeviceId: tempId })
        });
        const json = await res.json();
        if (!cancelled && res.ok && json.pairCode) {
          try {
            localStorage.setItem(TV_TEMP_DEVICE_ID_KEY, json.tempDeviceId);
          } catch {}
          setPairInfo({
            pairCode: json.pairCode,
            tempDeviceId: json.tempDeviceId,
            expiresAt: json.expiresAt
          });

          pollTimer = window.setInterval(async () => {
            try {
              const pRes = await fetch(
                `/api/tv/pair/poll?pairCode=${encodeURIComponent(json.pairCode)}&tempDeviceId=${encodeURIComponent(
                  json.tempDeviceId
                )}`
              );
              const pJson = await pRes.json();
              if (pJson.paired && pJson.deviceToken) {
                try {
                  localStorage.setItem(TV_DEVICE_TOKEN_KEY, pJson.deviceToken);
                } catch {}
                setDeviceToken(pJson.deviceToken);
                setRequiresPairing(false);
              } else if (pJson.expired) {
                if (pollTimer) window.clearInterval(pollTimer);
                ensurePairCode();
              }
            } catch {}
          }, 3000);
        }
      } catch {}
    };

    ensurePairCode();
    return () => {
      cancelled = true;
      if (pollTimer) window.clearInterval(pollTimer);
    };
  }, [requiresPairing]);

  useEffect(() => {
    if (!tvData?.reservation) return;
    const resCode = tvData.reservation.code;

    if (tvData.dnd?.mode === "stay" || tvData.dnd?.mode === "today") {
      setDndModeChoice(tvData.dnd.mode);
    }
    if (tvData.minibar?.fiscalPreferences) {
      setMbWantsInvoice(tvData.minibar.fiscalPreferences.wantsInvoice !== false);
      if (tvData.minibar.fiscalPreferences.invoicePreference) {
        setMbInvoicePref(tvData.minibar.fiscalPreferences.invoicePreference);
      }
    }
    if (tvData.minibar?.splitMode === "half_and_half" || tvData.minibar?.splitMode === "titular") {
      setMbSplitMode(tvData.minibar.splitMode);
    }
    if (!editingNfseDoc && tvData.nfse && !tvData.nfse.restrictedToRequester) {
      setNfseDocInput(tvData.nfse.tomadorCpfCnpj || "");
      setNfseEmailInput(tvData.nfse.tomadorEmail || "");
    }

    if (tvData.ambience?.shouldAutoPlay && autoTriggeredForResRef.current !== resCode) {
      autoTriggeredForResRef.current = resCode;
      setVolume(Number(tvData.ambience.defaultVolume ?? 25));
      window.AndroidTVBridge?.wakeTvCec?.();
      setIsPlaying(true);
    } else if (tvData.ambience?.triggerReason === "auto_standby_timeout" && isPlaying) {
      setIsPlaying(false);
    }
  }, [tvData, editingNfseDoc, isPlaying]);

  // Cache local MP3 (CacheStorage)
  const playlist: any[] = useMemo(() => tvData?.ambience?.playlist || [], [tvData?.ambience?.playlist]);

  useEffect(() => {
    if (typeof window === "undefined" || !("caches" in window) || playlist.length === 0) return;
    let active = true;
    const createdBlobUrls: string[] = [];

    (async () => {
      try {
        const cache = await window.caches.open(TV_AUDIO_CACHE_NAME);
        const map: Record<string, string> = {};
        for (const track of playlist) {
          if (!track?.audioUrl) continue;
          let matched = await cache.match(track.audioUrl);
          if (!matched) {
            const netResp = await fetch(track.audioUrl);
            if (netResp.ok) {
              await cache.put(track.audioUrl, netResp.clone());
              matched = netResp;
            }
          }
          if (matched && active) {
            const blob = await matched.blob();
            const objUrl = URL.createObjectURL(blob);
            createdBlobUrls.push(objUrl);
            map[track.id] = objUrl;
          }
        }
        if (active) {
          setCachedAudioUrls((prev) => ({ ...prev, ...map }));
        }
      } catch {}
    })();

    return () => {
      active = false;
      createdBlobUrls.forEach((u) => URL.revokeObjectURL(u));
    };
  }, [playlist]);

  const currentTrack = playlist[trackIndex % Math.max(1, playlist.length)] || {
    id: "default",
    title: "Soho Bossa Sunset",
    artist: "CorpFlats Lounge",
    synthPreset: "bossa",
    audioUrl: null
  };

  const stopSynth = useCallback(() => {
    if (synthTimerRef.current) {
      window.clearInterval(synthTimerRef.current);
      synthTimerRef.current = null;
    }
  }, []);

  const ensureAudioContext = useCallback(() => {
    try {
      const AudioCtx =
        window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      if (!audioCtxRef.current) {
        audioCtxRef.current = new AudioCtx();
      }
      if (audioCtxRef.current.state === "suspended") {
        audioCtxRef.current.resume().catch(() => {});
      }
      return audioCtxRef.current;
    } catch {
      return null;
    }
  }, []);

  const playWarmChord = useCallback(
    (freqs: number[]) => {
      try {
        if (volume <= 0) return;
        const ctx = ensureAudioContext();
        if (!ctx || ctx.state !== "running") return;

        const now = ctx.currentTime;
        const master = ctx.createGain();
        const level = Math.max(0.09, (volume / 100) * 0.42);
        master.gain.setValueAtTime(level, now);

        const filter = ctx.createBiquadFilter();
        filter.type = "lowpass";
        filter.frequency.setValueAtTime(1650, now);
        filter.Q.setValueAtTime(0.7, now);
        filter.connect(master);
        master.connect(ctx.destination);

        // Baixo acústico suave na tônica (oitava abaixo) com batida bossa (tempo 1 e tempo 3)
        [0, 1.35].forEach((offset, bIdx) => {
          const bassOsc = ctx.createOscillator();
          const bassGain = ctx.createGain();
          bassOsc.type = "sine";
          bassOsc.frequency.setValueAtTime((freqs[0] || 220) * (bIdx === 0 ? 0.5 : 0.75), now + offset);
          bassGain.gain.setValueAtTime(0.0001, now + offset);
          bassGain.gain.linearRampToValueAtTime(0.32, now + offset + 0.04);
          bassGain.gain.exponentialRampToValueAtTime(0.0001, now + offset + 1.15);
          bassOsc.connect(bassGain);
          bassGain.connect(filter);
          bassOsc.start(now + offset);
          bassOsc.stop(now + offset + 1.2);
        });

        // Piano elétrico Rhodes com leve síncope Bossa/Lounge (3 toques suaves por compasso)
        const hits = [
          { offset: 0.0, dur: 1.4, vel: 0.24 },
          { offset: 0.9, dur: 0.85, vel: 0.16 },
          { offset: 1.65, dur: 1.15, vel: 0.20 }
        ];
        hits.forEach(({ offset, dur, vel }) => {
          freqs.forEach((freq, idx) => {
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.type = idx % 2 === 0 ? "sine" : "triangle";
            osc.frequency.setValueAtTime(freq, now + offset);

            const peak = vel / Math.max(2.5, freqs.length * 0.75);
            gain.gain.setValueAtTime(0.0001, now + offset);
            gain.gain.linearRampToValueAtTime(peak, now + offset + 0.035);
            gain.gain.exponentialRampToValueAtTime(0.0001, now + offset + dur);

            osc.connect(gain);
            gain.connect(filter);
            osc.start(now + offset);
            osc.stop(now + offset + dur + 0.05);
          });
        });

        // Nota melódica delicada de ambiente no topo do acorde
        const topFreq = (freqs[freqs.length - 1] || 440) * 1.5;
        const bellOsc = ctx.createOscillator();
        const bellGain = ctx.createGain();
        bellOsc.type = "sine";
        bellOsc.frequency.setValueAtTime(topFreq, now + 0.45);
        bellGain.gain.setValueAtTime(0.0001, now + 0.45);
        bellGain.gain.linearRampToValueAtTime(0.08, now + 0.5);
        bellGain.gain.exponentialRampToValueAtTime(0.0001, now + 1.9);
        bellOsc.connect(bellGain);
        bellGain.connect(filter);
        bellOsc.start(now + 0.45);
        bellOsc.stop(now + 1.95);
      } catch {}
    },
    [volume, ensureAudioContext]
  );

  // Desbloqueio automático de áudio na primeira interação do usuário caso o navegador tenha bloqueado autoplay
  useEffect(() => {
    if (!isPlaying) return;
    const unlock = () => {
      const ctx = ensureAudioContext();
      if (ctx && ctx.state === "running" && !currentTrack?.audioUrl) {
        const prog = SYNTH_CHORD_PROGRESSIONS[currentTrack?.synthPreset || "bossa"] || SYNTH_CHORD_PROGRESSIONS.bossa;
        playWarmChord(prog[0]);
      }
      if (audioElRef.current && currentTrack?.audioUrl && audioElRef.current.paused) {
        audioElRef.current.play().catch(() => {});
      }
    };
    window.addEventListener("pointerdown", unlock, { once: true });
    window.addEventListener("keydown", unlock, { once: true });
    return () => {
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
    };
  }, [isPlaying, currentTrack, ensureAudioContext, playWarmChord]);

  useEffect(() => {
    const audioEl = audioElRef.current;
    const resolvedSrc = currentTrack?.audioUrl ? cachedAudioUrls[currentTrack.id] || currentTrack.audioUrl : null;

    if (!isPlaying) {
      stopSynth();
      if (audioEl) audioEl.pause();
      return;
    }

    if (resolvedSrc && audioEl) {
      stopSynth();
      if (audioEl.src !== new URL(resolvedSrc, window.location.origin).href) {
        audioEl.src = resolvedSrc;
      }
      audioEl.volume = Math.max(0, Math.min(1, volume / 100));
      audioEl.play().catch(() => {});
      return;
    }

    if (audioEl) audioEl.pause();
    stopSynth();
    ensureAudioContext();
    const prog = SYNTH_CHORD_PROGRESSIONS[currentTrack?.synthPreset || "bossa"] || SYNTH_CHORD_PROGRESSIONS.bossa;
    let stepIdx = 0;
    playWarmChord(prog[0]);
    synthTimerRef.current = window.setInterval(() => {
      stepIdx = (stepIdx + 1) % prog.length;
      playWarmChord(prog[stepIdx]);
    }, 2600);

    return () => stopSynth();
  }, [isPlaying, currentTrack, cachedAudioUrls, volume, playWarmChord, stopSynth, ensureAudioContext]);

  useEffect(() => {
    if (audioElRef.current) {
      audioElRef.current.volume = Math.max(0, Math.min(1, volume / 100));
    }
  }, [volume]);

  // Roving Tabindex & Spatial Navigation D-Pad
  const setRovingFocus = useCallback((target: HTMLElement | null) => {
    const container = tvContainerRef.current;
    if (!container || !target) return;
    const all = container.querySelectorAll<HTMLElement>('[data-tv-focusable="true"]');
    all.forEach((el) => {
      el.tabIndex = el === target ? 0 : -1;
    });
    activeFocusRef.current = target;
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const container = tvContainerRef.current;
      if (!container) return;
      const preferred =
        container.querySelector<HTMLElement>('[data-tv-modal-autofocus="true"]:not([disabled])') ||
        container.querySelector<HTMLElement>('[data-tv-autofocus="true"]:not([disabled])') ||
        container.querySelector<HTMLElement>('[data-tv-focusable="true"]:not([disabled])');
      if (preferred) {
        setRovingFocus(preferred);
      }
    }, 55);
    return () => window.clearTimeout(timer);
  }, [
    activeTab,
    staySub,
    minibarTab,
    bfMode,
    bfActiveCatId,
    mapFilter,
    checkoutConfirmOpen,
    portalQrModalOpen,
    requiresPairing,
    loading,
    setRovingFocus
  ]);

  const handleSpatialKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey) return;

    const rawTarget = (e.nativeEvent.composedPath?.()[0] || e.target) as HTMLElement | null;
    const isEditableTarget = Boolean(
      rawTarget?.matches?.(':read-write, select, input[type="range"], [role="slider"]')
    );

    if (e.key === "Escape" || e.key === "BrowserBack" || (e.key === "Backspace" && !isEditableTarget)) {
      if (checkoutConfirmOpen) {
        e.preventDefault();
        setCheckoutConfirmOpen(false);
        return;
      }
      if (portalQrModalOpen) {
        e.preventDefault();
        setPortalQrModalOpen(false);
        return;
      }
      if (launchedAppModal) {
        e.preventDefault();
        setLaunchedAppModal(null);
        return;
      }
      if (activeTab !== "home") {
        e.preventDefault();
        setActiveTab("home");
        return;
      }
    }

    if (isEditableTarget) return;

    const dirMap: Record<string, "up" | "down" | "left" | "right"> = {
      ArrowUp: "up",
      ArrowDown: "down",
      ArrowLeft: "left",
      ArrowRight: "right"
    };
    const dir = dirMap[e.key];
    if (!dir) return;

    const container = tvContainerRef.current;
    if (!container) return;

    const activeEl = document.activeElement as HTMLElement | null;
    if (!activeEl || !container.contains(activeEl) || activeEl.dataset.tvFocusable !== "true") {
      const first = container.querySelector<HTMLElement>('[data-tv-focusable="true"]:not([disabled])');
      if (first) {
        e.preventDefault();
        setRovingFocus(first);
      }
      return;
    }

    const nextCandidate = findSpatialCandidate(container, activeEl, dir);
    if (!nextCandidate) return;

    e.preventDefault();
    recordGuestInteraction(false);
    setRovingFocus(nextCandidate);
  };

  // Atualiza fundo cinematográfico conforme aba ativa
  useEffect(() => {
    if (activeTab === "breakfast") {
      setSpotlightBackdrop("/photos/soho/cafe-mesa-quarto-1600w.webp");
    } else if (activeTab === "minibar") {
      setSpotlightBackdrop("/photos/soho/04-cozinha-equipada-1600w.webp");
    } else if (activeTab === "apps") {
      setSpotlightBackdrop("/photos/soho/01-quarto-bancada-1600w.webp");
    } else if (activeTab === "guide") {
      setSpotlightBackdrop("/photos/soho/06-cobertura-jacuzzi-1600w.webp");
    } else {
      setSpotlightBackdrop("/photos/soho/02-flat-integrado-1600w.webp");
    }
  }, [activeTab]);

  // Simulação automática de Diária Extra
  useEffect(() => {
    if (activeTab !== "stay" || staySub !== "extend" || !tvData?.stayExtension?.eligible) return;
    let cancelled = false;
    (async () => {
      try {
        const q = previewFlat ? `?flat=${encodeURIComponent(previewFlat)}` : "";
        const res = await fetch(`/api/tv/extend-preview${q}`, {
          method: "POST",
          headers: buildAuthHeaders(),
          body: JSON.stringify({ extraNights: extraNightsCount })
        });
        const json = await res.json();
        if (!cancelled) setExtendPreview(json);
      } catch {}
    })();
    return () => {
      cancelled = true;
    };
  }, [activeTab, staySub, extraNightsCount, tvData?.stayExtension?.eligible, previewFlat, buildAuthHeaders]);

  const activeHold = extendCheckoutHold || tvData?.stayExtension?.pendingHold || null;

  useEffect(() => {
    if (!activeHold?.expiresAt) {
      setHoldRemainingSec(null);
      return;
    }
    const tick = () => {
      const diff = Math.max(0, Math.floor((new Date(activeHold.expiresAt).getTime() - Date.now()) / 1000));
      setHoldRemainingSec(diff);
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    const poll = window.setInterval(async () => {
      try {
        const q = previewFlat ? `?flat=${encodeURIComponent(previewFlat)}` : "";
        const r = await fetch(`/api/tv/extend-status${q}`, { headers: buildAuthHeaders() });
        const d = await r.json();
        if (d.status === "paid" || d.committed) {
          setExtendCheckoutHold(null);
          toast({
            title: "Diária Extra Confirmada!",
            description: "Pagamento recebido! Enviamos ao seu WhatsApp o link para atualizar o check-in e avisamos a recepção."
          });
          fetchBootstrap(true);
        }
      } catch {}
    }, 5000);

    return () => {
      window.clearInterval(timer);
      window.clearInterval(poll);
    };
  }, [activeHold?.expiresAt, previewFlat, buildAuthHeaders, fetchBootstrap, toast]);

  // Horários do café agrupados por hora
  const rawBfSlots: string[] = useMemo(() => {
    const raw = tvData?.breakfast?.availableSlots;
    if (!Array.isArray(raw) || raw.length === 0) {
      return ["07:00", "07:15", "07:30", "07:45", "08:00", "08:15", "08:30", "08:45", "09:00", "09:30"];
    }
    return raw.map((s: any) => (typeof s === "string" ? s : s?.time || "08:00"));
  }, [tvData?.breakfast?.availableSlots]);

  const bfHourGroups = useMemo(() => {
    const unique = new Set<string>();
    for (const s of rawBfSlots) {
      const hh = String(s || "").slice(0, 2);
      if (/^\d{2}$/.test(hh)) unique.add(hh);
    }
    return Array.from(unique).sort();
  }, [rawBfSlots]);

  useEffect(() => {
    const hh = String(bfTimeSlot || "").slice(0, 2);
    if (bfHourGroups.includes(hh)) {
      setBfActiveHour(hh);
    } else if (bfHourGroups.length > 0 && !bfHourGroups.includes(bfActiveHour)) {
      setBfActiveHour(bfHourGroups[0]);
    }
  }, [bfHourGroups, bfTimeSlot]);

  const visibleBfSlots = useMemo(() => {
    const filtered = rawBfSlots.filter((s) => s.startsWith(`${bfActiveHour}:`));
    return filtered.length > 0 ? filtered : rawBfSlots;
  }, [rawBfSlots, bfActiveHour]);

  const toggleBfFoodItem = (catId: string, maxPick: number, value: string) => {
    setBfSelectedByCat((prev) => {
      const cur = prev[catId] || [];
      if (cur.includes(value)) {
        return { ...prev, [catId]: cur.filter((v) => v !== value) };
      }
      if (maxPick === 1) {
        return { ...prev, [catId]: [value] };
      }
      if (cur.length >= maxPick) {
        return prev;
      }
      return { ...prev, [catId]: [...cur, value] };
    });
  };

  const openStayFeature = (panel: StaySubPanel) => {
    setStaySub(panel);
    setActiveTab("stay");
  };

  // Handlers de Ações
  const handleToggleDnd = async (enable: boolean, mode: "today" | "stay") => {
    setBusyAction(true);
    try {
      const q = previewFlat ? `?flat=${encodeURIComponent(previewFlat)}` : "";
      const res = await fetch(`/api/tv/dnd${q}`, {
        method: "POST",
        headers: buildAuthHeaders(),
        body: JSON.stringify({ doNotDisturb: enable, mode })
      });
      const json = await res.json();
      if (res.ok && json.success) {
        toast({ title: enable ? "Não Perturbe Ativado" : "Não Perturbe Desativado", description: json.message });
        await fetchBootstrap(true);
      } else {
        toast({ title: "Atenção", description: json.error || "Não foi possível alterar.", variant: "destructive" });
      }
    } finally {
      setBusyAction(false);
    }
  };

  const handleSubmitBreakfast = async () => {
    setBusyAction(true);
    try {
      const q = previewFlat ? `?flat=${encodeURIComponent(previewFlat)}` : "";
      const customFlatList = Object.values(bfSelectedByCat).flat();
      const itemsToSend =
        bfMode === "standard"
          ? [{ name: "Kit Café Completo CorpFlats", quantity: 1 }]
          : customFlatList.map((name) => ({ name, quantity: 1 }));
      const res = await fetch(`/api/tv/breakfast-order${q}`, {
        method: "POST",
        headers: buildAuthHeaders(),
        body: JSON.stringify({
          deliveryTime: bfTimeSlot,
          date: tvData?.breakfast?.targetDate,
          isStandard: bfMode === "standard",
          items: itemsToSend
        })
      });
      const json = await res.json();
      if (res.ok) {
        toast({
          title: "Café da Manhã Agendado!",
          description: `Seu pedido para ${tvData?.breakfast?.targetDateBr} às ${bfTimeSlot} já está na fila da cozinha.`
        });
        await fetchBootstrap(true);
        setActiveTab("home");
      } else {
        toast({ title: "Não foi possível agendar", description: json.error || "Tente novamente.", variant: "destructive" });
      }
    } finally {
      setBusyAction(false);
    }
  };

  const handleSaveMinibarPrefs = async () => {
    setBusyAction(true);
    try {
      const q = previewFlat ? `?flat=${encodeURIComponent(previewFlat)}` : "";
      const res = await fetch(`/api/tv/minibar-preferences${q}`, {
        method: "POST",
        headers: buildAuthHeaders(),
        body: JSON.stringify({
          wantsInvoice: mbWantsInvoice,
          invoicePreference: mbInvoicePref,
          splitMode: tvData?.minibar?.canSplitBill ? mbSplitMode : undefined
        })
      });
      const json = await res.json();
      if (res.ok && json.success) {
        toast({ title: "Preferências Salvas", description: json.message });
        await fetchBootstrap(true);
      } else {
        toast({ title: "Erro", description: json.error || "Falha ao salvar preferências.", variant: "destructive" });
      }
    } finally {
      setBusyAction(false);
    }
  };

  const handleScheduleNfse = async () => {
    setBusyAction(true);
    try {
      const q = previewFlat ? `?flat=${encodeURIComponent(previewFlat)}` : "";
      const res = await fetch(`/api/tv/nfse-request${q}`, {
        method: "POST",
        headers: buildAuthHeaders(),
        body: JSON.stringify({
          tomadorCpfCnpj: nfseDocInput,
          tomadorEmail: nfseEmailInput
        })
      });
      const json = await res.json();
      if (res.ok && json.success) {
        setEditingNfseDoc(false);
        toast({ title: "Nota Fiscal (NFS-e) Agendada!", description: json.message });
        await fetchBootstrap(true);
      } else {
        toast({ title: "Verifique os dados", description: json.error || "CPF/CNPJ inválido.", variant: "destructive" });
      }
    } finally {
      setBusyAction(false);
    }
  };

  const handleConfirmExtendHold = async () => {
    setBusyAction(true);
    try {
      const q = previewFlat ? `?flat=${encodeURIComponent(previewFlat)}` : "";
      const res = await fetch(`/api/tv/extend-confirm${q}`, {
        method: "POST",
        headers: buildAuthHeaders(),
        body: JSON.stringify({ extraNights: extraNightsCount })
      });
      const json = await res.json();
      if (res.ok && (json.success || json.pixCopiaECola || json.committed)) {
        if (json.committed) {
          toast({ title: "Estadia Prorrogada!", description: "Datas atualizadas com sucesso." });
          setExtendCheckoutHold(null);
        } else {
          setExtendCheckoutHold({
            extraNights: extraNightsCount,
            newCheckoutDateBr: extendPreview?.newDates?.checkoutDate
              ? extendPreview.newDates.checkoutDate.split("-").reverse().join("/")
              : "",
            amount: json.additionalAmountToPay ?? extendPreview?.additionalAmountToPay ?? 0,
            expiresAt: json.expiresAt,
            pixCopiaECola: json.pixCopiaECola,
            pixQrCodeUrl: json.pixQrCodeUrl
          });
          toast({
            title: "Pré-Reserva de Diária Extra Criada!",
            description: "Escaneie o QR Code PIX na tela ou pelo seu WhatsApp dentro do prazo para confirmar."
          });
        }
        await fetchBootstrap(true);
      } else {
        toast({
          title: "Indisponível para Prorrogação",
          description: json.message || json.error || "Não foi possível abrir a pré-reserva.",
          variant: "destructive"
        });
      }
    } finally {
      setBusyAction(false);
    }
  };

  const handleCancelExtendHold = async () => {
    setBusyAction(true);
    try {
      const q = previewFlat ? `?flat=${encodeURIComponent(previewFlat)}` : "";
      const res = await fetch(`/api/tv/extend-cancel${q}`, {
        method: "POST",
        headers: buildAuthHeaders()
      });
      if (res.ok) {
        setExtendCheckoutHold(null);
        toast({
          title: "Pré-Reserva de Extensão Cancelada",
          description: "Sua reserva original permanece 100% confirmada e inalterada."
        });
        await fetchBootstrap(true);
      }
    } finally {
      setBusyAction(false);
    }
  };

  const handleExpressCheckout = async () => {
    setBusyAction(true);
    try {
      const q = previewFlat ? `?flat=${encodeURIComponent(previewFlat)}` : "";
      const res = await fetch(`/api/tv/express-checkout${q}`, {
        method: "POST",
        headers: buildAuthHeaders()
      });
      const json = await res.json();
      if (res.ok && json.success !== false) {
        setCheckoutConfirmOpen(false);
        setIsPlaying(false);
        window.AndroidTVBridge?.clearStreamingSessions?.();
        toast({
          title: "Check-out Confirmado! Boa Viagem!",
          description:
            "Avisamos nossa recepção e governança. Caso haja consumo de frigobar, enviaremos o link no WhatsApp após a conferência."
        });
        setActiveTab("home");
        await fetchBootstrap(true);
      } else {
        toast({ title: "Erro ao registrar saída", description: json.error || "Avise a portaria.", variant: "destructive" });
      }
    } finally {
      setBusyAction(false);
    }
  };

  const handleLaunchStreamingApp = (appItem: any) => {
    recordGuestInteraction(true);
    setIsPlaying(false);

    if (window.AndroidTVBridge?.launchApp) {
      const ok = window.AndroidTVBridge.launchApp(appItem.packageName, appItem.webUrl);
      if (ok) return;
    }

    const isAndroidUa = /Android/i.test(navigator.userAgent || "");
    if (isAndroidUa && appItem.packageName) {
      window.location.href = `intent://#Intent;package=${encodeURIComponent(appItem.packageName)};end`;
      return;
    }

    setLaunchedAppModal(appItem);
  };

  // Carrossel suave do Hero Google TV (respeita prefers-reduced-motion e pausa se o hóspede focar um cartão)
  useEffect(() => {
    if (activeTab !== "home" || requiresPairing) return;
    const prefersReduced =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
    if (prefersReduced) return;

    const timer = window.setInterval(() => {
      setSpotlightTitle((curTitle) => {
        if (curTitle) return curTitle;
        setHeroSlideIdx((idx) => (idx + 1) % 4);
        return "";
      });
    }, 12000);
    return () => window.clearInterval(timer);
  }, [activeTab, requiresPairing]);

  // Halo de Foco Nativo Google TV (Material You: outline marfim >= 3:1 + halo champagne + feedback tátil)
  const tvTileFocus =
    "outline-none transition-transform transition-shadow duration-200 ease-out motion-reduce:transition-none active:scale-[0.97] hover:scale-[1.03] focus-visible:scale-[1.055] focus-visible:ring-[2.5px] focus-visible:ring-[#FAF7F2] focus-visible:ring-offset-2 focus-visible:ring-offset-[#071318] focus-visible:shadow-[0_22px_48px_rgba(0,0,0,0.70),0_0_26px_rgba(197,160,89,0.34)] focus:scale-[1.055] focus:ring-[2.5px] focus:ring-[#FAF7F2] focus:ring-offset-2 focus:ring-offset-[#071318] focus:shadow-[0_22px_48px_rgba(0,0,0,0.70),0_0_26px_rgba(197,160,89,0.34)] z-10";

  const tvCircleFocus =
    "outline-none transition-transform transition-shadow duration-200 ease-out motion-reduce:transition-none active:scale-[0.95] hover:scale-[1.08] focus-visible:scale-[1.14] focus-visible:ring-[2.5px] focus-visible:ring-[#FAF7F2] focus-visible:ring-offset-[3px] focus-visible:ring-offset-[#071318] focus-visible:shadow-[0_14px_32px_rgba(0,0,0,0.72),0_0_24px_rgba(197,160,89,0.42)] focus:scale-[1.14] focus:ring-[2.5px] focus:ring-[#FAF7F2] focus:ring-offset-[3px] focus:ring-offset-[#071318] focus:shadow-[0_14px_32px_rgba(0,0,0,0.72),0_0_24px_rgba(197,160,89,0.42)] z-10";

  const tvPillFocus =
    "outline-none transition-transform transition-shadow duration-150 motion-reduce:transition-none active:scale-[0.97] focus-visible:ring-[2.5px] focus-visible:ring-[#FAF7F2] focus-visible:ring-offset-2 focus-visible:ring-offset-[#071318] focus-visible:scale-[1.04] focus:ring-[2.5px] focus:ring-[#FAF7F2] focus:ring-offset-2 focus:ring-offset-[#071318]";

  // ── 1. TELA FULLSCREEN DE PAREAMENTO SMART TV (6 DÍGITOS) ─────────────────
  if (requiresPairing) {
    const formattedCode = pairInfo?.pairCode
      ? `${pairInfo.pairCode.slice(0, 3)} ${pairInfo.pairCode.slice(3)}`
      : "••• •••";

    return (
      <div
        ref={tvContainerRef}
        role="grid"
        aria-label="Pareamento CorpFlats Smart TV"
        onKeyDown={handleSpatialKeyDown}
        className="relative min-h-screen w-full overflow-hidden bg-[#06141A] text-white flex items-center justify-center p-8 select-none"
      >
        <img
          src="/photos/soho/02-flat-integrado-1600w.webp"
          alt="Soho Suite"
          className="absolute inset-0 w-full h-full object-cover opacity-35 scale-105"
        />
        <div
          className="absolute inset-0"
          style={{
            background:
              "radial-gradient(circle at 50% 35%, rgba(15,61,76,0.68) 0%, rgba(9,30,38,0.94) 65%, rgba(5,16,21,0.98) 100%)"
          }}
        />

        <div className="relative z-10 max-w-4xl w-full grid grid-cols-1 md:grid-cols-12 rounded-[32px] overflow-hidden border border-[#C5A059]/40 shadow-[0_32px_80px_rgba(0,0,0,0.65)] bg-[#091E26]/85 backdrop-blur-2xl">
          <div className="md:col-span-7 p-10 flex flex-col justify-between gap-6">
            <div className="space-y-4">
              <div translate="no">
                <CorpFlatsLogo variant="dark" className="h-12" />
              </div>
              <span className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#C5A059]/15 border border-[#C5A059]/45 text-[#E5C98B] text-[10.5px] font-bold uppercase tracking-[0.18em]">
                Xiaomi Google TV • Modo Hotelaria
              </span>
              <h1 className="text-3xl font-extrabold tracking-tight text-white leading-tight">
                Ativar Smart TV do Apartamento
              </h1>
              <p className="text-sm text-white/80 leading-relaxed">
                No painel <span className="font-mono text-[#E5C98B] font-semibold">corpflats.com.br/tv-admin</span>, selecione o número deste flat e insira o código ao lado. A tela iniciará automaticamente.
              </p>
            </div>

            <div className="flex items-center gap-4">
              <div className="flex items-center gap-2 text-xs text-[#E5C98B]">
                <RefreshCw className="w-4 h-4 animate-spin" />
                <span>Aguardando pareamento em tempo real...</span>
              </div>
              <button
                type="button"
                data-tv-focusable="true"
                data-tv-autofocus="true"
                onClick={() => setLocation("/login")}
                className={`ml-auto px-4 py-2 rounded-full bg-white/10 hover:bg-white/15 border border-white/20 text-xs font-bold text-white ${tvPillFocus}`}
              >
                Login Equipe
              </button>
            </div>
          </div>

          <div className="md:col-span-5 bg-[#FAF7F2] text-[#091E26] p-10 flex flex-col items-center justify-center text-center border-l border-[#E7E0D5]">
            <span className="text-[10.5px] font-extrabold uppercase tracking-[0.16em] text-[#8C6D32]">
              Código desta TV
            </span>
            <div className="my-4 px-6 py-4 rounded-2xl bg-white border-2 border-[#C5A059] shadow-sm">
              <span className="font-mono text-4xl lg:text-5xl font-extrabold tracking-[0.16em] text-[#091E26]">
                {formattedCode}
              </span>
            </div>
            <span className="text-xs text-[#5B6673] font-medium">Válido por 15 minutos</span>
          </div>
        </div>
      </div>
    );
  }

  if (loading && !tvData) {
    return (
      <div className="h-screen w-screen bg-[#07161D] text-white flex flex-col items-center justify-center gap-4">
        <CorpFlatsIcon className="w-16 h-16 animate-pulse" />
        <p className="text-xs uppercase tracking-[0.22em] text-[#E5C98B] font-bold">
          CorpFlats Smart TV
        </p>
      </div>
    );
  }

  const res = tvData?.reservation;
  const flatNum = tvData?.flatNumber || previewFlat || "313";
  const greetingPrefix = resolveDayGreeting(clockStr || tvData?.serverTime?.time);
  const currentBfCat =
    BREAKFAST_TV_CATEGORIES.find((c) => c.id === bfActiveCatId) || BREAKFAST_TV_CATEGORIES[0];

  const guestInitial = (res?.firstName || "C").trim().charAt(0).toUpperCase();

  // 4 Slides Cinematográficos do Hero Billboard estilo Google TV
  const heroSlides = [
    {
      id: "welcome",
      eyebrow: res
        ? `Suíte ${flatNum} • Edifício Soho${res?.isB2b ? " • Corporativo B2B" : ""}`
        : `Suíte ${flatNum} • Edifício Soho Residence`,
      title: res ? `${greetingPrefix}, ${res.firstName}` : `${greetingPrefix}, bem-vindo`,
      subtitle: res
        ? `Check-out ${res.checkoutDateBr} até ${res.checkoutTime}  ·  Wi-Fi ${tvData?.wifi?.ssid || "CorpFlats_Soho"}`
        : `Wi-Fi disponível: ${tvData?.wifi?.ssid || "CorpFlats_Soho"}  ·  Senha: ${tvData?.wifi?.password || ""}`,
      image: "/photos/soho/02-flat-integrado-1600w.webp",
      ctaLabel: res ? "Pedir café no quarto" : "Assistir TV ao vivo",
      onCta: () => setActiveTab(res ? "breakfast" : "apps")
    },
    {
      id: "breakfast",
      eyebrow: `Room Service • ${tvData?.breakfast?.targetDateBr || "Amanhã"}`,
      title: "Café da manhã na suíte",
      subtitle: tvData?.breakfast?.existingOrder
        ? `Seu pedido já está agendado para as ${tvData.breakfast.existingOrder.deliveryTime}. Toque para ajustar.`
        : "Escolha a cesta completa Soho ou monte com 23 opções artesanais preparadas na hora.",
      image: "/photos/soho/cafe-mesa-quarto-1600w.webp",
      ctaLabel: "Abrir cardápio do café",
      onCta: () => setActiveTab(res ? "breakfast" : "guide")
    },
    {
      id: "rooftop",
      eyebrow: "Lazer Exclusivo • Cobertura Soho",
      title: "Jacuzzi panorâmica & Spa",
      subtitle: "Aproveite a cobertura com vista aberta, saunas e academia climatizada durante sua estadia.",
      image: "/photos/soho/06-cobertura-jacuzzi-1600w.webp",
      ctaLabel: "Explorar lazer Soho",
      onCta: () => setActiveTab("guide")
    },
    {
      id: "cinema",
      eyebrow: "Xiaomi Google TV • 4K Ultra HD",
      title: "Canais ao vivo & streamings",
      subtitle: "Assista na sua conta com tranquilidade — desconectamos tudo automaticamente no check-out.",
      image: "/photos/soho/01-quarto-bancada-1600w.webp",
      ctaLabel: "Abrir TV & apps",
      onCta: () => setActiveTab("apps")
    }
  ];

  const activeSlide = heroSlides[heroSlideIdx % heroSlides.length];
  const resolvedHeroBg =
    activeTab === "home"
      ? spotlightTitle
        ? spotlightBackdrop
        : activeSlide.image
      : activeTab === "breakfast"
        ? bfMode === "custom" && focusedBfItem
          ? `/images/breakfast/${focusedBfItem.slug}-640w.webp`
          : "/photos/soho/cafe-mesa-quarto-1600w.webp"
        : activeTab === "minibar"
          ? "/photos/soho/04-cozinha-equipada-1600w.webp"
          : activeTab === "guide"
            ? focusedMapSpot?.photo || "/photos/soho/06-cobertura-jacuzzi-1600w.webp"
            : activeTab === "stay"
              ? staySub === "checkout"
                ? "/photos/soho/11-lobby-elevadores-1600w.webp"
                : staySub === "nfse"
                  ? "/photos/soho/03-mesa-jantar-1600w.webp"
                  : staySub === "garage"
                    ? "/photos/soho/12-fachada-garagem-640w.webp"
                    : "/photos/soho/01-quarto-bancada-1600w.webp"
              : spotlightBackdrop;
  const resolvedHeroEyebrow = spotlightEyebrow || activeSlide.eyebrow;
  const resolvedHeroTitle = spotlightTitle || activeSlide.title;
  const resolvedHeroSub = spotlightNote || activeSlide.subtitle;

  const navItems: Array<{ id: TvNavTab; label: string; show?: boolean }> = [
    { id: "home", label: "Para você", show: true },
    { id: "apps", label: "TV ao vivo", show: true },
    { id: "breakfast", label: "Café", show: Boolean(res) },
    { id: "minibar", label: "Frigobar", show: Boolean(res) },
    { id: "stay", label: "Estadia", show: Boolean(res) },
    { id: "guide", label: "Mapa & Soho", show: true }
  ].filter((x) => x.show);

  return (
    <div
      ref={tvContainerRef}
      role="grid"
      aria-label={`CorpFlats Google TV Flat ${flatNum}`}
      onKeyDown={handleSpatialKeyDown}
      className="relative min-h-screen lg:h-screen w-full lg:overflow-hidden bg-[#071318] text-[#FAF7F2] flex flex-col justify-between select-none"
    >
      <audio
        ref={audioElRef}
        onEnded={() => setTrackIndex((i) => i + 1)}
        preload="auto"
        className="hidden"
      />

      {/* ── CAMADA 0: BACKDROP FULL-BLEED IDÊNTICO EM TODAS AS ABAS GOOGLE TV ─ */}
      <div className="pointer-events-none absolute inset-0 overflow-hidden bg-[#071318]">
        <img
          src={resolvedHeroBg}
          alt=""
          className="w-full h-[74%] object-cover object-center transition-all duration-700 motion-reduce:transition-none opacity-90 scale-[1.01]"
        />
        {/* Máscara Radial-Esquerda Google TV: mantém a foto nítida na direita em TODOS os menus */}
        <div
          className="absolute inset-0"
          style={{
            background:
              "linear-gradient(90deg, #071318 0%, rgba(7,19,24,0.92) 34%, rgba(9,30,38,0.42) 62%, rgba(9,30,38,0.08) 100%)"
          }}
        />
        {/* Máscara Vertical Inferior: dissolve a foto suavemente no palco dos trilhos */}
        <div
          className="absolute inset-0"
          style={{
            background:
              "linear-gradient(180deg, rgba(7,19,24,0.72) 0%, rgba(7,19,24,0.06) 24%, rgba(7,19,24,0.68) 54%, #071318 72%, #071318 100%)"
          }}
        />
      </div>

      {/* ── BARRA DE SIMULAÇÃO DISCRETA (SOMENTE STAFF LOGADO NO BROWSER) ─── */}
      {tvData?.accessMode === "staff_preview" && (
        <div className="relative z-40 bg-[#050E12]/90 border-b border-white/10 px-6 py-1 flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <span className="text-[#E5C98B] font-semibold">
            Modo Preview Google TV • Setas do teclado (◀ ▶ ▲ ▼), Enter e Esc
          </span>
          <div className="flex items-center gap-2">
            <select
              value={flatNum}
              onChange={(e) => setPreviewFlat(e.target.value)}
              className="bg-[#091E26] border border-white/15 rounded-full px-2.5 py-0.5 text-white text-[11px] font-semibold"
            >
              {(tvData?.allFlats || [flatNum]).map((fn: string) => (
                <option key={fn} value={fn}>
                  Flat {fn}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => setLocation("/tv-admin")}
              className="px-2.5 py-0.5 rounded-full bg-white/10 hover:bg-white/20 text-[#E5C98B] font-semibold inline-flex items-center gap-1"
            >
              <Settings className="w-3 h-3" />
              <span>Painel 19 TVs</span>
            </button>
          </div>
        </div>
      )}

      {/* ── CAMADA 1: TOP BAR MINIMALISTA GOOGLE TV (ZERO CAIXA PESADA) ───── */}
      <header className="relative z-30 px-7 sm:px-11 pt-5 pb-1 flex items-center justify-between gap-4">
        {/* Esquerda: Avatar Circular do Hóspede + Abas Flutuantes Google TV */}
        <div className="flex items-center gap-5 sm:gap-7 min-w-0">
          {/* Avatar Circular de Perfil (abre QR da Área do Hóspede / Estadia) */}
          <button
            type="button"
            data-tv-focusable="true"
            title={res ? `${res.firstName} • Flat ${flatNum} (Área do Hóspede)` : `CorpFlats Flat ${flatNum}`}
            onClick={() => {
              if (res?.portalFullUrl) {
                setPortalQrModalOpen(true);
              } else {
                setActiveTab("home");
              }
            }}
            className={`w-9 h-9 rounded-full bg-gradient-to-br from-[#0F3D4C] to-[#091E26] border border-[#C5A059]/75 flex items-center justify-center text-sm font-bold text-[#FAF7F2] shrink-0 shadow-lg ${tvCircleFocus}`}
          >
            {res ? guestInitial : <CorpFlatsIcon className="w-5 h-5" />}
          </button>

          {/* Menu Horizontal Limpo estilo Google TV (sem moldura externa) */}
          <nav
            aria-label="Navegação Google TV"
            className="flex items-center gap-1 sm:gap-2 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden py-1"
          >
            {navItems.map((tab) => {
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  data-tv-focusable="true"
                  onClick={() => {
                    setSpotlightTitle("");
                    setSpotlightNote("");
                    setSpotlightEyebrow("");
                    setActiveTab(tab.id);
                  }}
                  className={`px-4 py-1.5 rounded-full text-[13.5px] whitespace-nowrap transition-all ${
                    isActive
                      ? "bg-[#FAF7F2] text-[#091E26] font-bold shadow-[0_6px_20px_rgba(0,0,0,0.35)]"
                      : "text-white/72 font-medium hover:text-white hover:bg-white/10"
                  } ${tvPillFocus}`}
                >
                  {tab.label}
                </button>
              );
            })}
          </nav>
        </div>

        {/* Direita: Áudio Ambiente + Clima Ao Vivo Google Maps + Assinatura CorpFlats + Relógio */}
        <div className="flex items-center gap-3 shrink-0">
          {/* Mini Pill de Áudio Ambiente (Translúcido Minimalista) */}
          <div className="hidden md:flex items-center gap-1 bg-white/8 backdrop-blur-xl border border-white/10 rounded-full pl-2.5 pr-1 py-1">
            <span
              className={`w-2 h-2 rounded-full ${
                isPlaying ? "bg-[#E5C98B] animate-pulse" : "bg-white/35"
              }`}
            />
            <span className="text-[11px] font-medium text-white/80 max-w-[105px] truncate px-1">
              {isPlaying ? currentTrack.title : "Som ambiente"}
            </span>
            <button
              type="button"
              data-tv-focusable="true"
              aria-label={isPlaying ? "Pausar música ambiente" : "Tocar música ambiente"}
              onClick={() => {
                const next = !isPlaying;
                if (next) ensureAudioContext();
                setIsPlaying(next);
                recordGuestInteraction(!next);
              }}
              className={`w-7 h-7 rounded-full hover:bg-white/15 flex items-center justify-center text-[#FAF7F2] ${tvPillFocus}`}
            >
              {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            </button>
            <button
              type="button"
              data-tv-focusable="true"
              aria-label="Próxima faixa"
              onClick={() => {
                ensureAudioContext();
                setTrackIndex((i) => i + 1);
                if (!isPlaying) setIsPlaying(true);
                recordGuestInteraction(false);
              }}
              className={`w-7 h-7 rounded-full hover:bg-white/15 flex items-center justify-center text-white/75 ${tvPillFocus}`}
            >
              <SkipForward className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              data-tv-focusable="true"
              aria-label="Alternar volume"
              onClick={() => {
                ensureAudioContext();
                setVolume((v) => (v <= 0 ? 35 : v < 65 ? 65 : v < 90 ? 90 : 0));
              }}
              className={`w-7 h-7 rounded-full hover:bg-white/15 flex items-center justify-center text-white/75 ${tvPillFocus}`}
            >
              {volume === 0 ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
            </button>
          </div>

          {/* Clima Ao Vivo Google Maps Platform */}
          {weatherData?.temperatureC !== undefined && weatherData?.temperatureC !== null && (
            <button
              type="button"
              data-tv-focusable="true"
              onClick={() => setActiveTab("guide")}
              className={`hidden lg:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/8 backdrop-blur-xl border border-white/10 text-xs text-white/90 ${tvPillFocus}`}
            >
              {String(weatherData.conditionType || "").toUpperCase().includes("RAIN") ? (
                <CloudRain className="w-3.5 h-3.5 text-[#E5C98B]" />
              ) : String(weatherData.conditionType || "").toUpperCase().includes("CLOUD") ? (
                <Cloud className="w-3.5 h-3.5 text-[#E5C98B]" />
              ) : (
                <Sun className="w-3.5 h-3.5 text-[#E5C98B]" />
              )}
              <span className="font-semibold tabular-nums">{weatherData.temperatureC}°C</span>
            </button>
          )}

          {tvData?.dnd?.active && (
            <button
              type="button"
              data-tv-focusable="true"
              onClick={() => openStayFeature("dnd")}
              className={`hidden sm:inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-red-600/85 text-white text-[11px] font-semibold backdrop-blur-md ${tvPillFocus}`}
            >
              <BellOff className="w-3 h-3" />
              <span>Não perturbe</span>
            </button>
          )}

          {/* Assinatura Discreta CORP FLΛTS + Relógio Google TV */}
          <div className="flex items-center gap-3 pl-1">
            <div className="hidden xl:flex flex-col items-end leading-none" translate="no">
              <CorpFlatsWordmark className="text-white/90 text-[13px] tracking-[0.14em]" />
              <span className="text-[10px] font-medium text-[#E5C98B] mt-0.5">Flat {flatNum}</span>
            </div>
            <span className="text-[22px] sm:text-[26px] font-light tracking-tight text-white/95 tabular-nums leading-none">
              {clockStr || tvData?.serverTime?.time || "14:00"}
            </span>
          </div>
        </div>
      </header>

      {/* ══════════════════════════════════════════════════════════════════════ */}
      {/* PALCO CENTRAL GOOGLE TV (MESMA ARQUITETURA ABERTA EM TODAS AS ABAS)    */}
      {/* ══════════════════════════════════════════════════════════════════════ */}
      <main className="relative z-20 flex-1 px-7 sm:px-11 pb-4 pt-1 flex flex-col justify-between overflow-y-auto lg:overflow-hidden">
        {/* ── ABA 1: PARA VOCÊ (HOME AUTÊNTICA GOOGLE TV) ─────────────────── */}
        {activeTab === "home" && (
          <div className="flex flex-col justify-between h-full gap-3">
            {/* CAMADA A: HERO BILLBOARD CINEMATOGRÁFICO COM CARROSSEL GOOGLE TV */}
            <section
              aria-roledescription="carousel"
              aria-label="Destaques da sua hospedagem"
              className="relative flex-1 min-h-[200px] flex flex-col justify-end pb-2 pt-3"
            >
              <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
                <div className="max-w-xl space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[11px] font-semibold tracking-[0.14em] uppercase text-[#E5C98B]">
                      {resolvedHeroEyebrow}
                    </span>
                    {res?.isCheckoutToday && (
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#C5A059] text-[#091E26] text-[10.5px] font-bold">
                        <Clock className="w-3 h-3" />
                        <span>Hoje é seu check-out · até {res.checkoutTime || "12:00"}</span>
                      </span>
                    )}
                    {activeHold && (
                      <button
                        type="button"
                        data-tv-focusable="true"
                        onClick={() => openStayFeature("extend")}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#FAF7F2] text-[#091E26] text-[10.5px] font-bold ${tvPillFocus}`}
                      >
                        <Clock className="w-3 h-3" />
                        <span>PIX Diária Extra Pendente</span>
                      </button>
                    )}
                  </div>

                  <h1 className="text-3xl sm:text-5xl font-semibold tracking-[-0.03em] text-[#FAF7F2] leading-[1.06] drop-shadow-[0_4px_24px_rgba(0,0,0,0.45)]">
                    {resolvedHeroTitle}
                  </h1>

                  <p className="text-sm sm:text-[15px] text-white/78 font-normal leading-relaxed max-w-lg line-clamp-2">
                    {resolvedHeroSub}
                  </p>

                  {/* Ações em Pílula Google TV (incluindo Botão Prático de Check-out no Dia da Saída + QR Área do Hóspede) */}
                  <div className="flex flex-wrap items-center gap-2.5 pt-1.5">
                    {res?.isCheckoutToday ? (
                      <button
                        type="button"
                        data-tv-focusable="true"
                        data-tv-autofocus="true"
                        onFocus={() => {
                          setSpotlightBackdrop("/photos/soho/11-lobby-elevadores-1600w.webp");
                          setSpotlightEyebrow(`Dia do Check-out · Até ${res.checkoutTime || "12:00"}`);
                          setSpotlightTitle("Fazer check-out do flat");
                          setSpotlightNote(
                            "Já está saindo com as malas? Pressione OK para abrir a confirmação: avisamos recepção e governança na hora, desconectamos seus streamings desta TV e enviamos eventual frigobar no WhatsApp."
                          );
                        }}
                        onClick={() => setCheckoutConfirmOpen(true)}
                        className={`px-5 py-2.5 rounded-full bg-[#C5A059] hover:bg-[#E5C98B] text-[#091E26] font-bold text-[13px] inline-flex items-center gap-2 shadow-[0_10px_28px_rgba(0,0,0,0.45)] ${tvPillFocus}`}
                      >
                        <LogOut className="w-4 h-4" />
                        <span>Fazer check-out</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        data-tv-focusable="true"
                        data-tv-autofocus="true"
                        onFocus={() => {
                          setSpotlightTitle("");
                          setSpotlightNote("");
                          setSpotlightEyebrow("");
                        }}
                        onClick={activeSlide.onCta}
                        className={`px-5 py-2.5 rounded-full bg-[#FAF7F2] text-[#091E26] font-bold text-[13px] inline-flex items-center gap-2 shadow-[0_10px_28px_rgba(0,0,0,0.4)] ${tvPillFocus}`}
                      >
                        <Play className="w-3.5 h-3.5 fill-current" />
                        <span>{activeSlide.ctaLabel}</span>
                      </button>
                    )}

                    {res?.portalFullUrl && (
                      <button
                        type="button"
                        data-tv-focusable="true"
                        onFocus={() => {
                          setSpotlightBackdrop("/photos/soho/02-flat-integrado-1600w.webp");
                          setSpotlightEyebrow("No seu celular · QR Code instantâneo");
                          setSpotlightTitle("Área do hóspede");
                          setSpotlightNote(
                            "Aponte a câmera do celular para acessar sua reserva completa, comprovantes, garagem, café, mapa e WhatsApp direto."
                          );
                        }}
                        onClick={() => setPortalQrModalOpen(true)}
                        className={`px-4 py-2.5 rounded-full bg-white/12 hover:bg-white/20 backdrop-blur-xl border border-white/15 text-[#FAF7F2] text-[13px] font-semibold inline-flex items-center gap-2 ${tvPillFocus}`}
                      >
                        <QrCode className="w-3.5 h-3.5 text-[#E5C98B]" />
                        <span>Área do hóspede</span>
                      </button>
                    )}

                    {res && (
                      <button
                        type="button"
                        data-tv-focusable="true"
                        onClick={() => openStayFeature("dnd")}
                        className={`px-4 py-2.5 rounded-full backdrop-blur-xl border text-[13px] font-semibold inline-flex items-center gap-2 ${
                          tvData?.dnd?.active
                            ? "bg-red-600/80 border-red-400/50 text-white"
                            : "bg-white/12 hover:bg-white/20 border-white/15 text-[#FAF7F2]"
                        } ${tvPillFocus}`}
                      >
                        {tvData?.dnd?.active ? <BellOff className="w-3.5 h-3.5" /> : <Bell className="w-3.5 h-3.5 text-[#E5C98B]" />}
                        <span>{tvData?.dnd?.active ? "Não perturbe ativo" : "Não perturbe"}</span>
                      </button>
                    )}

                    <button
                      type="button"
                      data-tv-focusable="true"
                      aria-label="Abrir QR Code do Wi-Fi"
                      onClick={() => openStayFeature("wifi")}
                      className={`px-3.5 py-2.5 rounded-full bg-white/10 hover:bg-white/18 backdrop-blur-xl border border-white/12 text-[#FAF7F2] text-[13px] font-medium inline-flex items-center gap-1.5 ${tvPillFocus}`}
                    >
                      <Wifi className="w-3.5 h-3.5 text-[#E5C98B]" />
                      <span className="hidden sm:inline">Wi-Fi</span>
                    </button>
                  </div>
                </div>

                {/* Indicadores de Carrossel Google TV (WCAG >= 24px alvo + largura ativa distinta) */}
                <div className="flex items-center gap-1 self-end" role="group" aria-label="Escolher destaque">
                  {heroSlides.map((slide, idx) => {
                    const isCurrent = !spotlightTitle && idx === heroSlideIdx % heroSlides.length;
                    return (
                      <button
                        key={slide.id}
                        type="button"
                        data-tv-focusable="true"
                        aria-label={`Destaque ${idx + 1} de ${heroSlides.length}: ${slide.title}`}
                        aria-current={isCurrent ? "true" : undefined}
                        onClick={() => {
                          setSpotlightTitle("");
                          setSpotlightNote("");
                          setSpotlightEyebrow("");
                          setHeroSlideIdx(idx);
                        }}
                        className={`min-w-[24px] min-h-[24px] flex items-center justify-center rounded-full ${tvPillFocus}`}
                      >
                        <span
                          className={`block rounded-full transition-all duration-300 ${
                            isCurrent ? "w-6 h-1.5 bg-[#FAF7F2]" : "w-1.5 h-1.5 bg-white/35"
                          }`}
                        />
                      </button>
                    );
                  })}
                </div>
              </div>
            </section>

            {/* CAMADA B: FILEIRA ICÔNICA "SEUS APPS" DO GOOGLE TV (CÍRCULOS GLOSSY) */}
            <section aria-label="Seus aplicativos e TV ao vivo" className="space-y-2">
              <div className="flex items-center justify-between">
                <h2 className="text-[14px] font-medium text-white/88 tracking-[-0.01em]">
                  Seus apps
                </h2>
                <span className="text-[11px] text-white/50 hidden sm:inline">
                  Contas desconectadas automaticamente no check-out
                </span>
              </div>

              <div className="flex items-start gap-4 sm:gap-5 overflow-x-auto py-2 px-1 -mx-1 [overscroll-behavior-x:contain] [scroll-snap-type:x_proximity] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                {/* Círculo 1: TV Ao Vivo (IPTV Corporativo) */}
                {tvData?.entertainment?.iptvProvider?.enabled && (
                  <button
                    type="button"
                    data-tv-focusable="true"
                    onFocus={() => {
                      setSpotlightBackdrop("/photos/soho/01-quarto-bancada-1600w.webp");
                      setSpotlightEyebrow("TV ao vivo HD • Sem cabo");
                      setSpotlightTitle(tvData.entertainment.iptvProvider.name);
                      setSpotlightNote(
                        "Esportes, notícias, filmes e canais abertos em alta definição direto pela fibra."
                      );
                    }}
                    onClick={() => handleLaunchStreamingApp(tvData.entertainment.iptvProvider)}
                    className="group shrink-0 w-[76px] flex flex-col items-center gap-1.5 outline-none [scroll-snap-align:start]"
                  >
                    <div
                      className={`relative w-[64px] h-[64px] xl:w-[70px] xl:h-[70px] rounded-full flex flex-col items-center justify-center border border-[#C5A059]/60 shadow-xl ${tvCircleFocus} group-focus:scale-[1.14] group-focus:ring-[2.5px] group-focus:ring-[#FAF7F2] group-focus:ring-offset-[3px] group-focus:ring-offset-[#071318]`}
                      style={{ background: "linear-gradient(145deg, #D91E2A 0%, #7C0D16 100%)" }}
                    >
                      <span className="text-[15px] font-black tracking-tight text-white leading-none">tv+</span>
                      <span className="text-[8px] font-bold uppercase tracking-wider text-white/90 mt-0.5">AO VIVO</span>
                      <span className="absolute -top-0.5 -right-0.5 w-3 h-3 rounded-full bg-emerald-400 border-2 border-[#071318]" />
                    </div>
                    <span className="text-[11px] font-medium text-white/75 group-focus:text-[#FAF7F2] truncate w-full text-center">
                      TV ao vivo
                    </span>
                  </button>
                )}

                {/* Círculos 2..N: Apps de Streaming 4K */}
                {(tvData?.entertainment?.streamingApps || []).map((appItem: any) => (
                  <button
                    key={appItem.id}
                    type="button"
                    data-tv-focusable="true"
                    onFocus={() => {
                      setSpotlightBackdrop("/photos/soho/01-quarto-bancada-1600w.webp");
                      setSpotlightEyebrow("Aplicativo nativo 4K Ultra HD");
                      setSpotlightTitle(appItem.name);
                      setSpotlightNote(
                        `${appItem.subtitle || "Streaming em 4K"} · Pressione Home no controle para voltar ao CorpFlats.`
                      );
                    }}
                    onClick={() => handleLaunchStreamingApp(appItem)}
                    className="group shrink-0 w-[76px] flex flex-col items-center gap-1.5 outline-none [scroll-snap-align:start]"
                  >
                    <div
                      className={`w-[64px] h-[64px] xl:w-[70px] xl:h-[70px] rounded-full overflow-hidden border border-white/15 shadow-xl transition-transform transition-shadow duration-200 motion-reduce:transition-none group-hover:scale-[1.08] group-active:scale-[0.95] group-focus:scale-[1.14] group-focus:ring-[2.5px] group-focus:ring-[#FAF7F2] group-focus:ring-offset-[3px] group-focus:ring-offset-[#071318] group-focus:shadow-[0_14px_32px_rgba(0,0,0,0.72),0_0_24px_rgba(197,160,89,0.42)]`}
                    >
                      {renderGoogleTvAppGlyph(appItem.id, appItem.name)}
                    </div>
                    <span className="text-[11px] font-medium text-white/72 group-focus:text-[#FAF7F2] truncate w-full text-center">
                      {appItem.name}
                    </span>
                  </button>
                ))}

                {/* Círculo Final: Ver Todos os Apps */}
                <button
                  type="button"
                  data-tv-focusable="true"
                  onClick={() => setActiveTab("apps")}
                  className="group shrink-0 w-[76px] flex flex-col items-center gap-1.5 outline-none [scroll-snap-align:start]"
                >
                  <div className="w-[64px] h-[64px] xl:w-[70px] xl:h-[70px] rounded-full bg-white/10 backdrop-blur-xl border border-white/15 flex items-center justify-center text-[#FAF7F2] shadow-xl transition-transform duration-200 group-hover:scale-[1.08] group-focus:scale-[1.14] group-focus:ring-[2.5px] group-focus:ring-[#FAF7F2] group-focus:ring-offset-[3px] group-focus:ring-offset-[#071318]">
                    <LayoutGrid className="w-6 h-6 text-[#E5C98B]" />
                  </div>
                  <span className="text-[11px] font-medium text-white/72 group-focus:text-[#FAF7F2] truncate w-full text-center">
                    Ver todos
                  </span>
                </button>
              </div>
            </section>

            {/* CAMADA C: TRILHO 16:9 FULL-BLEED "PARA SUA ESTADIA" (ZERO CAIXAS BRANCAS) */}
            <section aria-label="Serviços da sua estadia" className="space-y-2 pb-1">
              <div className="flex items-center justify-between">
                <h2 className="text-[14px] font-medium text-white/88 tracking-[-0.01em]">
                  {res ? "Para sua estadia" : "Explore o Edifício Soho"}
                </h2>
                <span className="text-[11px] text-white/50 hidden sm:inline">
                  Navegue com ◀ ▶ · Pressione OK para abrir
                </span>
              </div>

              <div className="flex gap-3.5 sm:gap-4 overflow-x-auto py-2 px-1 -mx-1 [overscroll-behavior-x:contain] [scroll-snap-type:x_proximity] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                {res && (
                  <>
                    {/* Poster 1: Café no Quarto */}
                    <button
                      type="button"
                      data-tv-focusable="true"
                      onFocus={() => {
                        setSpotlightBackdrop("/photos/soho/cafe-mesa-quarto-1600w.webp");
                        setSpotlightEyebrow(`Room Service • ${tvData?.breakfast?.targetDateBr || "Amanhã"}`);
                        setSpotlightTitle("Café da manhã no quarto");
                        setSpotlightNote(
                          "Peça a cesta completa CorpFlats ou escolha entre as 23 opções fotográficas do cardápio."
                        );
                      }}
                      onClick={() => setActiveTab("breakfast")}
                      className={`group relative shrink-0 w-[212px] xl:w-[240px] aspect-[16/9] rounded-[16px] overflow-hidden bg-[#0F3D4C] text-left shadow-xl [scroll-snap-align:start] ${tvTileFocus}`}
                    >
                      <BreakfastStandardPicture className="w-full h-full object-cover transition-transform duration-500 group-focus:scale-105" />
                      <div className="absolute inset-0 bg-gradient-to-t from-[#071318]/92 via-[#071318]/28 to-transparent" />
                      <span className="absolute top-2.5 left-2.5 px-2.5 py-0.5 rounded-full bg-[#071318]/70 backdrop-blur-md border border-[#C5A059]/45 text-[#E5C98B] text-[9.5px] font-semibold">
                        {tvData?.breakfast?.existingOrder
                          ? `Agendado ${tvData.breakfast.existingOrder.deliveryTime}`
                          : "23 opções"}
                      </span>
                      <div className="absolute inset-x-3 bottom-2.5">
                        <p className="text-[13.5px] font-semibold text-[#FAF7F2] leading-tight truncate">
                          Café no quarto
                        </p>
                        <p className="text-[11px] text-white/70 truncate">
                          {tvData?.breakfast?.included ? `Entrega ${tvData.breakfast.targetDateBr}` : "Consultar serviço"}
                        </p>
                      </div>
                    </button>

                    {/* Poster 2: Frigobar & Preferência NF */}
                    <button
                      type="button"
                      data-tv-focusable="true"
                      onFocus={() => {
                        setSpotlightBackdrop("/photos/soho/04-cozinha-equipada-1600w.webp");
                        setSpotlightEyebrow("Frigobar & Opção Fiscal");
                        setSpotlightTitle("Frigobar do apartamento");
                        setSpotlightNote(
                          "Consulte preços, acompanhe consumo e escolha sua opção de Nota Fiscal (pagamento liberado após o check-out)."
                        );
                      }}
                      onClick={() => setActiveTab("minibar")}
                      className={`group relative shrink-0 w-[212px] xl:w-[240px] aspect-[16/9] rounded-[16px] overflow-hidden bg-[#091E26] text-left shadow-xl [scroll-snap-align:start] ${tvTileFocus}`}
                    >
                      <img
                        src="/photos/soho/04-cozinha-equipada-640w.webp"
                        alt=""
                        className="w-full h-full object-cover transition-transform duration-500 group-focus:scale-105"
                      />
                      <div className="absolute inset-0 bg-gradient-to-t from-[#071318]/92 via-[#071318]/35 to-transparent" />
                      <span className="absolute top-2.5 left-2.5 px-2.5 py-0.5 rounded-full bg-[#FAF7F2]/90 text-[#091E26] text-[9.5px] font-bold">
                        {tvData?.minibar?.pendingBalance > 0
                          ? formatBRL(tvData.minibar.pendingBalance)
                          : "Cardápio"}
                      </span>
                      <div className="absolute inset-x-3 bottom-2.5">
                        <p className="text-[13.5px] font-semibold text-[#FAF7F2] leading-tight truncate">
                          Frigobar & Nota
                        </p>
                        <p className="text-[11px] text-white/70 truncate">
                          Consumo, preços e NF
                        </p>
                      </div>
                    </button>

                    {/* Poster 3: Não Perturbe (B2B vs Frigobar) */}
                    <button
                      type="button"
                      data-tv-focusable="true"
                      onFocus={() => {
                        setSpotlightBackdrop("/photos/soho/01-quarto-bancada-1600w.webp");
                        setSpotlightEyebrow("Privacidade da suíte");
                        setSpotlightTitle(
                          tvData?.dnd?.scope === "b2b_all" ? "Não perturbe (B2B)" : "Não perturbe frigobar"
                        );
                        setSpotlightNote(
                          tvData?.dnd?.subtitle || "Silencie batidas na porta durante seu descanso."
                        );
                      }}
                      onClick={() => openStayFeature("dnd")}
                      className={`group relative shrink-0 w-[212px] xl:w-[240px] aspect-[16/9] rounded-[16px] overflow-hidden bg-[#091E26] text-left shadow-xl [scroll-snap-align:start] ${tvTileFocus}`}
                    >
                      <img
                        src="/photos/soho/01-quarto-bancada-640w.webp"
                        alt=""
                        className="w-full h-full object-cover transition-transform duration-500 group-focus:scale-105"
                      />
                      <div className="absolute inset-0 bg-gradient-to-t from-[#071318]/94 via-[#091E26]/40 to-transparent" />
                      <span
                        className={`absolute top-2.5 left-2.5 px-2.5 py-0.5 rounded-full text-[9.5px] font-bold backdrop-blur-md ${
                          tvData?.dnd?.active
                            ? "bg-red-600/90 text-white"
                            : "bg-[#071318]/70 border border-white/15 text-[#FAF7F2]"
                        }`}
                      >
                        {tvData?.dnd?.active ? "Ativo agora" : "Desligado"}
                      </span>
                      <div className="absolute inset-x-3 bottom-2.5">
                        <p className="text-[13.5px] font-semibold text-[#FAF7F2] leading-tight truncate">
                          {tvData?.dnd?.scope === "b2b_all" ? "Não perturbe" : "Não perturbe frigobar"}
                        </p>
                        <p className="text-[11px] text-white/70 truncate">
                          {tvData?.dnd?.scope === "b2b_all" ? "Governança e frigobar" : "Reposição do frigobar"}
                        </p>
                      </div>
                    </button>

                    {/* Poster 4: Nota Fiscal (NFS-e) */}
                    <button
                      type="button"
                      data-tv-focusable="true"
                      onFocus={() => {
                        setSpotlightBackdrop("/photos/soho/03-mesa-jantar-1600w.webp");
                        setSpotlightEyebrow("Documento Fiscal • Padrão Nacional");
                        setSpotlightTitle("Nota Fiscal de hospedagem");
                        setSpotlightNote("Confira CPF ou CNPJ cadastrado e agende a emissão automática da NFS-e.");
                      }}
                      onClick={() => openStayFeature("nfse")}
                      className={`group relative shrink-0 w-[212px] xl:w-[240px] aspect-[16/9] rounded-[16px] overflow-hidden bg-[#091E26] text-left shadow-xl [scroll-snap-align:start] ${tvTileFocus}`}
                    >
                      <img
                        src="/photos/soho/03-mesa-jantar-640w.webp"
                        alt=""
                        className="w-full h-full object-cover transition-transform duration-500 group-focus:scale-105"
                      />
                      <div className="absolute inset-0 bg-gradient-to-t from-[#071318]/94 via-[#091E26]/42 to-transparent" />
                      <span className="absolute top-2.5 left-2.5 px-2.5 py-0.5 rounded-full bg-[#071318]/70 backdrop-blur-md border border-[#C5A059]/45 text-[#E5C98B] text-[9.5px] font-semibold">
                        NFS-e
                      </span>
                      <div className="absolute inset-x-3 bottom-2.5">
                        <p className="text-[13.5px] font-semibold text-[#FAF7F2] leading-tight truncate">
                          Pedir Nota Fiscal
                        </p>
                        <p className="text-[11px] text-white/70 truncate">
                          {tvData?.nfse?.emittedInvoice
                            ? "Já emitida"
                            : tvData?.nfse?.autoEmitScheduled
                              ? "Agendada na saída"
                              : "Conferir tomador"}
                        </p>
                      </div>
                    </button>

                    {/* Poster 5: Diária Extra */}
                    <button
                      type="button"
                      data-tv-focusable="true"
                      onFocus={() => {
                        setSpotlightBackdrop("/photos/soho/02-flat-integrado-1600w.webp");
                        setSpotlightEyebrow("Prorrogação de Estadia • Pré-Reserva PIX");
                        setSpotlightTitle("Adicionar diária extra");
                        setSpotlightNote(
                          "Gere uma pré-reserva com QR PIX na tela. Após pagar, você recebe o link de atualização do check-in."
                        );
                      }}
                      onClick={() => openStayFeature("extend")}
                      className={`group relative shrink-0 w-[212px] xl:w-[240px] aspect-[16/9] rounded-[16px] overflow-hidden bg-[#091E26] text-left shadow-xl [scroll-snap-align:start] ${tvTileFocus}`}
                    >
                      <img
                        src="/photos/soho/02-flat-integrado-640w.webp"
                        alt=""
                        className="w-full h-full object-cover transition-transform duration-500 group-focus:scale-105"
                      />
                      <div className="absolute inset-0 bg-gradient-to-t from-[#071318]/94 via-[#091E26]/38 to-transparent" />
                      <span className="absolute top-2.5 left-2.5 px-2.5 py-0.5 rounded-full bg-[#C5A059]/90 text-[#091E26] text-[9.5px] font-bold">
                        +1 a +5 noites
                      </span>
                      <div className="absolute inset-x-3 bottom-2.5">
                        <p className="text-[13.5px] font-semibold text-[#FAF7F2] leading-tight truncate">
                          Diária extra
                        </p>
                        <p className="text-[11px] text-white/70 truncate">
                          Estender com PIX
                        </p>
                      </div>
                    </button>

                    {/* Poster 6: Área do Hóspede no Celular (QR Code) */}
                    {res?.portalFullUrl && (
                      <button
                        type="button"
                        data-tv-focusable="true"
                        onFocus={() => {
                          setSpotlightBackdrop("/photos/soho/02-flat-integrado-1600w.webp");
                          setSpotlightEyebrow("No seu celular · QR Code instantâneo");
                          setSpotlightTitle("Área do hóspede");
                          setSpotlightNote(
                            "Escaneie o QR Code na TV para abrir sua reserva completa no celular (garagem, café, mapa, boletos e WhatsApp)."
                          );
                        }}
                        onClick={() => setPortalQrModalOpen(true)}
                        className={`group relative shrink-0 w-[212px] xl:w-[240px] aspect-[16/9] rounded-[16px] overflow-hidden bg-[#091E26] text-left shadow-xl [scroll-snap-align:start] ${tvTileFocus}`}
                      >
                        <img
                          src="/photos/soho/02-flat-integrado-640w.webp"
                          alt=""
                          className="w-full h-full object-cover transition-transform duration-500 group-focus:scale-105"
                        />
                        <div className="absolute inset-0 bg-gradient-to-t from-[#071318]/94 via-[#091E26]/42 to-transparent" />
                        <span className="absolute top-2.5 left-2.5 px-2.5 py-0.5 rounded-full bg-[#FAF7F2]/92 text-[#091E26] text-[9.5px] font-bold">
                          QR Celular
                        </span>
                        <div className="absolute inset-x-3 bottom-2.5">
                          <p className="text-[13.5px] font-semibold text-[#FAF7F2] leading-tight truncate">
                            Área do hóspede
                          </p>
                          <p className="text-[11px] text-white/70 truncate">
                            Abrir no seu celular
                          </p>
                        </div>
                      </button>
                    )}

                    {/* Poster 7: Check-out Express (abre confirmação anti-clique acidental) */}
                    <button
                      type="button"
                      data-tv-focusable="true"
                      onFocus={() => {
                        setSpotlightBackdrop("/photos/soho/11-lobby-elevadores-1600w.webp");
                        setSpotlightEyebrow(
                          res?.isCheckoutToday ? `Hoje é seu check-out · Até ${res.checkoutTime || "12:00"}` : "Saída Sem Fila · Privacidade Total"
                        );
                        setSpotlightTitle("Fazer check-out");
                        setSpotlightNote(
                          "Já está saindo com as malas? Pressione OK para confirmar — avisamos a recepção e governança na hora e desconectamos seus streamings desta TV."
                        );
                      }}
                      onClick={() => setCheckoutConfirmOpen(true)}
                      className={`group relative shrink-0 w-[212px] xl:w-[240px] aspect-[16/9] rounded-[16px] overflow-hidden bg-[#091E26] text-left shadow-xl [scroll-snap-align:start] ${tvTileFocus}`}
                    >
                      <img
                        src="/photos/soho/11-lobby-elevadores-640w.webp"
                        alt=""
                        className="w-full h-full object-cover transition-transform duration-500 group-focus:scale-105"
                      />
                      <div className="absolute inset-0 bg-gradient-to-t from-[#071318]/94 via-[#091E26]/42 to-transparent" />
                      {res?.isCheckoutToday && (
                        <span className="absolute top-2.5 left-2.5 px-2.5 py-0.5 rounded-full bg-[#C5A059] text-[#091E26] text-[9.5px] font-bold">
                          Hoje até {res.checkoutTime || "12:00"}
                        </span>
                      )}
                      <div className="absolute inset-x-3 bottom-2.5">
                        <p className="text-[13.5px] font-semibold text-[#FAF7F2] leading-tight truncate">
                          Fazer check-out
                        </p>
                        <p className="text-[11px] text-white/70 truncate">
                          Confirmar saída do flat
                        </p>
                      </div>
                    </button>
                  </>
                )}

                {/* Poster Mapa & Soho (sempre visível) */}
                <button
                  type="button"
                  data-tv-focusable="true"
                  onFocus={() => {
                    setSpotlightBackdrop("/photos/soho/06-cobertura-jacuzzi-1600w.webp");
                    setSpotlightEyebrow("Google Maps · Cobertura Soho");
                    setSpotlightTitle("Mapa, entorno & lazer");
                    setSpotlightNote("Explore a jacuzzi, academia, restaurantes próximos e rotas com trânsito ao vivo via QR Code.");
                  }}
                  onClick={() => setActiveTab("guide")}
                  className={`group relative shrink-0 w-[212px] xl:w-[240px] aspect-[16/9] rounded-[16px] overflow-hidden bg-[#091E26] text-left shadow-xl [scroll-snap-align:start] ${tvTileFocus}`}
                >
                  <img
                    src="/photos/soho/06-cobertura-jacuzzi-640w.webp"
                    alt=""
                    className="w-full h-full object-cover transition-transform duration-500 group-focus:scale-105"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-[#071318]/94 via-[#091E26]/32 to-transparent" />
                  <span className="absolute top-2.5 left-2.5 px-2.5 py-0.5 rounded-full bg-[#071318]/70 backdrop-blur-md text-[#E5C98B] text-[9.5px] font-semibold">
                    Google Maps
                  </span>
                  <div className="absolute inset-x-3 bottom-2.5">
                    <p className="text-[13.5px] font-semibold text-[#FAF7F2] leading-tight truncate">
                      Mapa &amp; Lazer Soho
                    </p>
                    <p className="text-[11px] text-white/70 truncate">
                      Rotas, gastronomia e rooftop
                    </p>
                  </div>
                </button>
              </div>
            </section>
          </div>
        )}

        {/* ── ABA 2: TV AO VIVO & APPS (MESMA ARQUITETURA ABERTA DA HOME) ─── */}
        {activeTab === "apps" && (
          <div className="flex flex-col justify-between h-full gap-3">
            {/* Hero Aberto */}
            <section className="flex-1 min-h-[195px] flex flex-col justify-end pb-2 pt-3">
              <div className="max-w-xl space-y-2">
                <span className="text-[11px] font-semibold tracking-[0.14em] uppercase text-[#E5C98B]">
                  {spotlightEyebrow || "Xiaomi Google TV · 4K HDR & Google Cast"}
                </span>
                <h1 className="text-3xl sm:text-5xl font-semibold tracking-[-0.03em] text-[#FAF7F2] leading-[1.06]">
                  {spotlightTitle || tvData?.entertainment?.iptvProvider?.name || "TV ao vivo & streamings"}
                </h1>
                <p className="text-sm sm:text-[15px] text-white/78 max-w-lg line-clamp-2">
                  {spotlightNote ||
                    "Grade de canais ao vivo sem cabo e seus aplicativos em 4K. Privacidade total: desconectamos suas contas automaticamente no check-out."}
                </p>
                <div className="flex flex-wrap items-center gap-2.5 pt-1.5">
                  {tvData?.entertainment?.iptvProvider?.enabled && (
                    <button
                      type="button"
                      data-tv-focusable="true"
                      data-tv-autofocus="true"
                      onClick={() => handleLaunchStreamingApp(tvData.entertainment.iptvProvider)}
                      className={`px-5 py-2.5 rounded-full bg-[#FAF7F2] text-[#091E26] font-bold text-[13px] inline-flex items-center gap-2 shadow-xl ${tvPillFocus}`}
                    >
                      <Play className="w-3.5 h-3.5 fill-current" />
                      <span>Assistir TV ao vivo agora</span>
                    </button>
                  )}
                  <span className="px-4 py-2.5 rounded-full bg-white/10 backdrop-blur-xl border border-white/12 text-xs font-medium text-white/85">
                    Logout automático no check-out
                  </span>
                </div>
              </div>
            </section>

            {/* Trilho 1: Círculos "Seus apps" */}
            <section className="space-y-2">
              <h2 className="text-[14px] font-medium text-white/88">Aplicativos instalados na Xiaomi Box</h2>
              <div className="flex items-start gap-5 overflow-x-auto py-2 px-1 -mx-1 [overscroll-behavior-x:contain] [scroll-snap-type:x_proximity] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                {tvData?.entertainment?.iptvProvider?.enabled && (
                  <button
                    type="button"
                    data-tv-focusable="true"
                    onFocus={() => {
                      setSpotlightEyebrow("TV ao vivo HD · Sem cabo");
                      setSpotlightTitle(tvData.entertainment.iptvProvider.name);
                      setSpotlightNote(tvData.entertainment.iptvProvider.subtitle);
                    }}
                    onClick={() => handleLaunchStreamingApp(tvData.entertainment.iptvProvider)}
                    className="group shrink-0 w-[80px] flex flex-col items-center gap-1.5 outline-none [scroll-snap-align:start]"
                  >
                    <div
                      className="relative w-[68px] h-[68px] rounded-full flex flex-col items-center justify-center border border-[#C5A059]/60 shadow-xl transition-transform duration-200 group-focus:scale-[1.14] group-focus:ring-[2.5px] group-focus:ring-[#FAF7F2] group-focus:ring-offset-[3px] group-focus:ring-offset-[#071318]"
                      style={{ background: "linear-gradient(145deg, #D91E2A 0%, #7C0D16 100%)" }}
                    >
                      <span className="text-[15px] font-black text-white leading-none">tv+</span>
                      <span className="text-[8px] font-bold uppercase text-white/90 mt-0.5">AO VIVO</span>
                      <span className="absolute -top-0.5 -right-0.5 w-3 h-3 rounded-full bg-emerald-400 border-2 border-[#071318]" />
                    </div>
                    <span className="text-[11px] font-medium text-white/75 group-focus:text-[#FAF7F2] truncate w-full text-center">
                      TV ao vivo
                    </span>
                  </button>
                )}

                {(tvData?.entertainment?.streamingApps || []).map((appItem: any) => (
                  <button
                    key={appItem.id}
                    type="button"
                    data-tv-focusable="true"
                    onFocus={() => {
                      setSpotlightEyebrow("App oficial 4K Ultra HD");
                      setSpotlightTitle(appItem.name);
                      setSpotlightNote(`${appItem.subtitle} · Pressione Home no controle para voltar ao CorpFlats.`);
                    }}
                    onClick={() => handleLaunchStreamingApp(appItem)}
                    className="group shrink-0 w-[80px] flex flex-col items-center gap-1.5 outline-none [scroll-snap-align:start]"
                  >
                    <div className="w-[68px] h-[68px] rounded-full overflow-hidden border border-white/15 shadow-xl transition-transform duration-200 group-focus:scale-[1.14] group-focus:ring-[2.5px] group-focus:ring-[#FAF7F2] group-focus:ring-offset-[3px] group-focus:ring-offset-[#071318]">
                      {renderGoogleTvAppGlyph(appItem.id, appItem.name)}
                    </div>
                    <span className="text-[11px] font-medium text-white/75 group-focus:text-[#FAF7F2] truncate w-full text-center">
                      {appItem.name}
                    </span>
                  </button>
                ))}
              </div>
            </section>

            {/* Trilho 2: Tiles 16:9 de Destaque Streaming */}
            <section className="space-y-2 pb-1">
              <h2 className="text-[14px] font-medium text-white/88">Abrir em tela cheia 4K</h2>
              <div className="flex gap-4 overflow-x-auto py-2 px-1 -mx-1 [overscroll-behavior-x:contain] [scroll-snap-type:x_proximity] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                {(tvData?.entertainment?.streamingApps || []).map((appItem: any) => {
                  const theme = STREAMING_CARD_THEMES[appItem.id] || {
                    bg: "linear-gradient(135deg, #091E26 0%, #0F3D4C 100%)",
                    badge: appItem.accentHex || "#C5A059",
                    wordmark: appItem.name
                  };
                  return (
                    <button
                      key={`tile-${appItem.id}`}
                      type="button"
                      data-tv-focusable="true"
                      onClick={() => handleLaunchStreamingApp(appItem)}
                      style={{ background: theme.bg }}
                      className={`shrink-0 w-[212px] aspect-[16/9] rounded-[16px] border border-white/12 p-4 flex flex-col justify-between text-left shadow-xl [scroll-snap-align:start] ${tvTileFocus}`}
                    >
                      <span className="text-[9.5px] font-semibold uppercase tracking-widest text-white/70">4K App</span>
                      <div>
                        <p className="text-lg font-bold text-white leading-tight">{theme.wordmark}</p>
                        <p className="text-[10.5px] text-white/75 truncate">{appItem.subtitle}</p>
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>
          </div>
        )}

        {/* ── ABA 3: CAFÉ NO QUARTO (MESMA ARQUITETURA ABERTA DA HOME) ─────── */}
        {activeTab === "breakfast" && (
          <div className="flex flex-col justify-between h-full gap-3">
            {/* CAMADA A: HERO ABERTO DO CAFÉ (FOTO FULL-BLEED DO PRATO FOCADO + CONTROLES EM PÍLULA) */}
            <section className="flex-1 min-h-[195px] flex flex-col justify-end pb-1 pt-2">
              <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
                <div className="max-w-2xl space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#E5C98B]">
                      Room Service · Entrega {tvData?.breakfast?.targetDateBr}
                    </span>
                    {tvData?.breakfast?.existingOrder && (
                      <span className="px-2.5 py-0.5 rounded-full bg-[#C5A059] text-[#091E26] text-[10px] font-bold">
                        Já agendado para {tvData.breakfast.existingOrder.deliveryTime}
                      </span>
                    )}
                  </div>

                  <h1 className="text-3xl sm:text-5xl font-semibold tracking-[-0.03em] text-[#FAF7F2] leading-[1.06]">
                    {bfMode === "custom" && focusedBfItem ? focusedBfItem.value : "Café da manhã na suíte"}
                  </h1>

                  <p className="text-sm sm:text-[15px] text-white/78 max-w-xl line-clamp-2">
                    {bfMode === "custom" && focusedBfItem
                      ? `${focusedBfItem.subtitle} · ${Object.values(bfSelectedByCat).flat().length} itens marcados para entrega às ${bfTimeSlot}.`
                      : "Servido na porta do flat com café e leite quentinhos, suco natural, pão francês e pão de queijo, frios, manteiga, bolo do dia e fruta fresca."}
                  </p>

                  {/* Pílulas Flutuantes de Modo + Horário + Confirmação direto no Hero Aberto */}
                  <div className="flex flex-wrap items-center gap-2 pt-1.5">
                    {tvData?.breakfast?.included && tvData?.breakfast?.eligibleForTargetDate ? (
                      <button
                        type="button"
                        data-tv-focusable="true"
                        data-tv-autofocus="true"
                        disabled={busyAction}
                        onClick={handleSubmitBreakfast}
                        className={`px-5 py-2.5 rounded-full bg-[#FAF7F2] text-[#091E26] font-bold text-[13px] inline-flex items-center gap-2 shadow-xl ${tvPillFocus}`}
                      >
                        <Check className="w-4 h-4 stroke-[2.8]" />
                        <span>Confirmar pedido às {bfTimeSlot}</span>
                      </button>
                    ) : (
                      <span className="px-4 py-2 rounded-full bg-white/10 text-xs text-white/80">
                        {!tvData?.breakfast?.included ? "Sem café incluso na tarifa" : "Sem nova manhã elegível"}
                      </span>
                    )}

                    <button
                      type="button"
                      data-tv-focusable="true"
                      onClick={() => {
                        setBfMode("standard");
                        setFocusedBfItem(null);
                      }}
                      className={`px-4 py-2.5 rounded-full backdrop-blur-xl border text-[12.5px] font-semibold ${
                        bfMode === "standard"
                          ? "bg-[#C5A059] border-[#E5C98B] text-[#091E26] font-bold"
                          : "bg-white/10 border-white/15 text-[#FAF7F2]"
                      } ${tvPillFocus}`}
                    >
                      Cesta padrão
                    </button>

                    <button
                      type="button"
                      data-tv-focusable="true"
                      onClick={() => setBfMode("custom")}
                      className={`px-4 py-2.5 rounded-full backdrop-blur-xl border text-[12.5px] font-semibold ${
                        bfMode === "custom"
                          ? "bg-[#C5A059] border-[#E5C98B] text-[#091E26] font-bold"
                          : "bg-white/10 border-white/15 text-[#FAF7F2]"
                      } ${tvPillFocus}`}
                    >
                      Personalizar (23 opções)
                    </button>
                  </div>
                </div>

                {/* Horário de Entrega Compacto Flutuante à Direita */}
                <div className="flex flex-col items-start lg:items-end gap-1.5">
                  <div className="flex items-center gap-1.5">
                    <span className="text-[11px] text-white/65 mr-1">Horário:</span>
                    {bfHourGroups.map((hh) => (
                      <button
                        key={hh}
                        type="button"
                        data-tv-focusable="true"
                        onClick={() => setBfActiveHour(hh)}
                        className={`px-3 py-1 rounded-full text-[11px] font-semibold ${
                          bfActiveHour === hh
                            ? "bg-[#FAF7F2] text-[#091E26] font-bold"
                            : "bg-white/10 text-white/80 hover:bg-white/18"
                        } ${tvPillFocus}`}
                      >
                        {hh}h
                      </button>
                    ))}
                  </div>
                  <div className="flex flex-wrap justify-end gap-1.5">
                    {visibleBfSlots.slice(0, 6).map((slot) => (
                      <button
                        key={slot}
                        type="button"
                        data-tv-focusable="true"
                        onClick={() => setBfTimeSlot(slot)}
                        className={`px-3 py-1 rounded-full text-xs font-mono font-semibold ${
                          bfTimeSlot === slot
                            ? "bg-[#C5A059] text-[#091E26] font-bold"
                            : "bg-white/10 text-white/85 hover:bg-white/18"
                        } ${tvPillFocus}`}
                      >
                        {slot}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </section>

            {/* CAMADA B: PÍLULAS DE CATEGORIA SOLTAS + TRILHO HORIZONTAL FULL-BLEED DOS PRATOS */}
            <section className="space-y-2.5 pb-1">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-1.5 overflow-x-auto py-1 [overscroll-behavior-x:contain] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                  {BREAKFAST_TV_CATEGORIES.map((cat) => {
                    const active = bfMode === "custom" && bfActiveCatId === cat.id;
                    const count = (bfSelectedByCat[cat.id] || []).length;
                    return (
                      <button
                        key={cat.id}
                        type="button"
                        data-tv-focusable="true"
                        onClick={() => {
                          setBfMode("custom");
                          setBfActiveCatId(cat.id);
                        }}
                        className={`shrink-0 px-3.5 py-1.5 rounded-full text-xs font-semibold transition-all ${
                          active
                            ? "bg-[#FAF7F2] text-[#091E26] font-bold shadow"
                            : "bg-white/8 text-white/80 hover:bg-white/15"
                        } ${tvPillFocus}`}
                      >
                        {cat.label} ({count}/{cat.maxPick})
                      </button>
                    );
                  })}
                </div>
                <span className="hidden sm:inline text-[11px] text-[#E5C98B] shrink-0">
                  {Object.values(bfSelectedByCat).flat().length} itens selecionados
                </span>
              </div>

              {/* Trilho Horizontal Aberto de Cartões Fotográficos Full-Bleed (idêntico à Home) */}
              <div className="flex gap-4 overflow-x-auto py-2 px-1 -mx-1 [overscroll-behavior-x:contain] [scroll-snap-type:x_proximity] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                {currentBfCat.items.map((item) => {
                  const pickedList = bfSelectedByCat[currentBfCat.id] || [];
                  const selected = pickedList.includes(item.value);
                  return (
                    <button
                      key={item.value}
                      type="button"
                      data-tv-focusable="true"
                      onFocus={() => {
                        setBfMode("custom");
                        setFocusedBfItem(item);
                      }}
                      onClick={() => {
                        setBfMode("custom");
                        toggleBfFoodItem(currentBfCat.id, currentBfCat.maxPick, item.value);
                      }}
                      className={`group relative shrink-0 w-[212px] xl:w-[240px] aspect-[16/10] rounded-[16px] overflow-hidden bg-[#0F3D4C] text-left shadow-xl [scroll-snap-align:start] ${
                        selected ? "ring-2 ring-[#C5A059]" : "opacity-85 hover:opacity-100"
                      } ${tvTileFocus}`}
                    >
                      <BreakfastItemPicture
                        slug={item.slug}
                        alt={item.value}
                        className="w-full h-full object-cover transition-transform duration-500 group-focus:scale-105"
                      />
                      <div className="absolute inset-0 bg-gradient-to-t from-[#071318]/92 via-[#071318]/25 to-transparent" />
                      {selected && (
                        <span className="absolute top-2.5 right-2.5 w-6 h-6 rounded-full bg-[#FAF7F2] text-[#091E26] flex items-center justify-center shadow-lg">
                          <Check className="w-3.5 h-3.5 stroke-[3]" />
                        </span>
                      )}
                      <div className="absolute inset-x-3 bottom-2.5">
                        <p className="font-semibold text-[13px] text-[#FAF7F2] leading-tight truncate">
                          {item.value}
                        </p>
                        <p className="text-[10.5px] text-white/70 truncate">
                          {selected ? "Incluído no pedido" : item.subtitle}
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>
          </div>
        )}

        {/* ── ABA 4: FRIGOBAR (MESMA ARQUITETURA ABERTA DA HOME) ──────────── */}
        {activeTab === "minibar" && (
          <div className="flex flex-col justify-between h-full gap-3">
            {/* CAMADA A: HERO ABERTO DO FRIGOBAR (SALDO + AVISO PÓS-CHECKOUT + OPÇÕES DE NF EM PÍLULAS) */}
            <section className="flex-1 min-h-[195px] flex flex-col justify-end pb-1 pt-2">
              <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
                <div className="max-w-2xl space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#E5C98B]">
                      Frigobar do Flat {flatNum} · Pagamento pós-check-out
                    </span>
                    <span className="px-2.5 py-0.5 rounded-full bg-white/12 text-[#FAF7F2] text-[10.5px] font-mono font-bold">
                      Consumo atual: {formatBRL(tvData?.minibar?.pendingBalance || 0)}
                    </span>
                  </div>

                  <h1 className="text-3xl sm:text-5xl font-semibold tracking-[-0.03em] text-[#FAF7F2] leading-[1.06]">
                    Frigobar &amp; Nota Fiscal
                  </h1>

                  <p className="text-sm sm:text-[15px] text-white/78 max-w-xl leading-relaxed">
                    O pagamento (PIX ou Cartão) é liberado <strong>somente após o check-out</strong> e conferência de saída, com link enviado automaticamente no seu WhatsApp já com a opção de Nota Fiscal escolhida aqui.
                  </p>

                  {/* Pílulas de Modo (Cardápio / Extrato / Opções de Nota) + Salvar */}
                  <div className="flex flex-wrap items-center gap-2 pt-1.5">
                    {[
                      { id: "menu", label: `Cardápio (${(tvData?.minibar?.catalog || []).length})` },
                      { id: "statement", label: `Meu extrato (${formatBRL(tvData?.minibar?.pendingBalance || 0)})` },
                      { id: "invoice", label: "Opções de Nota Fiscal" }
                    ].map((t, idx) => (
                      <button
                        key={t.id}
                        type="button"
                        data-tv-focusable="true"
                        data-tv-autofocus={idx === 0 ? "true" : undefined}
                        onClick={() => setMinibarTab(t.id as any)}
                        className={`px-4 py-2 rounded-full text-[12.5px] font-semibold transition-all ${
                          minibarTab === t.id
                            ? "bg-[#FAF7F2] text-[#091E26] font-bold shadow-xl"
                            : "bg-white/10 border border-white/12 text-[#FAF7F2] hover:bg-white/18"
                        } ${tvPillFocus}`}
                      >
                        {t.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Preferência Rápida de Nota Fiscal Flutuante à Direita */}
                <div className="flex flex-col items-start lg:items-end gap-1.5">
                  <span className="text-[10.5px] font-semibold uppercase tracking-wider text-[#E5C98B]">
                    Preferência de Nota Fiscal (pós-check-out)
                  </span>
                  <div className="flex flex-wrap justify-end gap-1.5">
                    {[
                      { want: true, pref: "detailed", label: "Detalhada" },
                      { want: true, pref: "minibar_consumption", label: "Consumo Frigobar" },
                      { want: true, pref: "water", label: "Água" },
                      { want: false, pref: "detailed", label: "Dispensar NF" }
                    ].map((opt) => {
                      const active =
                        opt.want === mbWantsInvoice && (!opt.want || mbInvoicePref === opt.pref);
                      return (
                        <button
                          key={opt.label}
                          type="button"
                          data-tv-focusable="true"
                          onClick={() => {
                            setMbWantsInvoice(opt.want);
                            if (opt.want) setMbInvoicePref(opt.pref as any);
                          }}
                          className={`px-3 py-1.5 rounded-full text-[11px] font-semibold ${
                            active
                              ? "bg-[#C5A059] text-[#091E26] font-bold"
                              : "bg-white/10 text-white/80 hover:bg-white/18"
                          } ${tvPillFocus}`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                    <button
                      type="button"
                      data-tv-focusable="true"
                      disabled={busyAction}
                      onClick={handleSaveMinibarPrefs}
                      className={`px-3.5 py-1.5 rounded-full bg-[#FAF7F2] text-[#091E26] text-[11px] font-bold shadow ${tvPillFocus}`}
                    >
                      Salvar NF
                    </button>
                  </div>
                </div>
              </div>
            </section>

            {/* CAMADA B: TRILHO HORIZONTAL ABERTO DE PRODUTOS / EXTRATO / CONFIGURAÇÃO NF */}
            <section className="space-y-2 pb-1">
              <div className="flex items-center justify-between">
                <h2 className="text-[14px] font-medium text-white/88">
                  {minibarTab === "menu"
                    ? "Itens disponíveis no seu frigobar"
                    : minibarTab === "statement"
                      ? "Conferências lançadas nesta estadia"
                      : "Configuração detalhada da Nota Fiscal e divisão"}
                </h2>
                <span className="text-[11px] text-white/50 hidden sm:inline">
                  Deslize com ◀ ▶ no controle
                </span>
              </div>

              {minibarTab === "menu" && (
                <div className="flex gap-3.5 overflow-x-auto py-2 px-1 -mx-1 [overscroll-behavior-x:contain] [scroll-snap-type:x_proximity] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                  {(tvData?.minibar?.catalog || []).map((prod: any) => (
                    <div
                      key={prod.id}
                      tabIndex={-1}
                      data-tv-focusable="true"
                      className={`shrink-0 w-[166px] rounded-[18px] bg-white/[0.07] backdrop-blur-xl border border-white/10 overflow-hidden flex flex-col justify-between shadow-xl [scroll-snap-align:start] ${tvTileFocus}`}
                    >
                      <div className="relative h-24 bg-[#FAF7F2]/95 m-1.5 rounded-[13px] p-2 flex items-center justify-center">
                        <FrigobarPicture
                          src={prod.imageUrl}
                          alt={prod.name}
                          width={120}
                          height={90}
                          sizes="140px"
                          className="max-h-20 w-auto object-contain"
                        />
                        {prod.isCourtesy && (
                          <span className="absolute top-1.5 left-1.5 px-2 py-0.5 rounded-full bg-[#0F3D4C] text-[#E5C98B] text-[9px] font-bold uppercase">
                            Cortesia
                          </span>
                        )}
                      </div>
                      <div className="px-3 pb-3 pt-1">
                        <p className="font-semibold text-xs text-[#FAF7F2] truncate">{prod.name}</p>
                        <p className="font-mono text-xs font-bold text-[#E5C98B] mt-0.5">
                          {prod.isCourtesy ? "1º Kit Cortesia" : formatBRL(prod.price)}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {minibarTab === "statement" && (
                <div className="flex gap-3.5 overflow-x-auto py-2 px-1 -mx-1 [overscroll-behavior-x:contain] [scroll-snap-type:x_proximity] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                  {(tvData?.minibar?.dailyLaunches || []).length === 0 ? (
                    <div className="px-5 py-6 rounded-2xl bg-white/[0.06] border border-white/10 text-sm text-white/75">
                      Nenhum item pago lançado no extrato desta estadia até o momento.
                    </div>
                  ) : (
                    (tvData.minibar.dailyLaunches || []).map((group: any) => (
                      <div
                        key={group.dateYmd}
                        tabIndex={-1}
                        data-tv-focusable="true"
                        className={`shrink-0 w-[280px] rounded-[18px] bg-white/[0.07] backdrop-blur-xl border border-white/12 p-4 shadow-xl [scroll-snap-align:start] ${tvTileFocus}`}
                      >
                        <div className="flex justify-between text-xs font-semibold text-[#E5C98B] uppercase mb-2">
                          <span>Conferência {group.dateBr}</span>
                          <span className="font-mono">{formatBRL(group.totalDayAmount)}</span>
                        </div>
                        <div className="divide-y divide-white/10">
                          {(group.items || []).map((it: any, idx: number) => (
                            <div key={idx} className="py-1.5 flex justify-between text-xs text-[#FAF7F2]">
                              <span className="truncate pr-2">
                                {it.quantity}x {it.productName}
                              </span>
                              <span className="font-mono text-[#E5C98B] shrink-0">{formatBRL(it.totalPrice)}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              )}

              {minibarTab === "invoice" && (
                <div className="flex flex-wrap items-center gap-3 py-2">
                  {tvData?.minibar?.canSplitBill && (
                    <div className="flex items-center gap-2 px-4 py-2.5 rounded-full bg-white/[0.07] border border-white/12 text-xs">
                      <span className="text-white/80">Dividir conta 50/50?</span>
                      {(["titular", "half_and_half"] as const).map((mode) => (
                        <button
                          key={mode}
                          type="button"
                          data-tv-focusable="true"
                          onClick={() => setMbSplitMode(mode)}
                          className={`px-3 py-1 rounded-full text-xs font-semibold ${
                            mbSplitMode === mode ? "bg-[#FAF7F2] text-[#091E26] font-bold" : "bg-white/10 text-white/80"
                          } ${tvPillFocus}`}
                        >
                          {mode === "titular" ? "Titular" : "Dividir 50/50"}
                        </button>
                      ))}
                    </div>
                  )}
                  <button
                    type="button"
                    data-tv-focusable="true"
                    disabled={busyAction}
                    onClick={handleSaveMinibarPrefs}
                    className={`px-6 py-2.5 rounded-full bg-[#FAF7F2] text-[#091E26] font-bold text-xs shadow-xl ${tvPillFocus}`}
                  >
                    Salvar preferências fiscais na reserva
                  </button>
                </div>
              )}
            </section>
          </div>
        )}

        {/* ── ABA 5: ESTADIA (MESMA ARQUITETURA ABERTA DA HOME + QR PORTAL) ── */}
        {activeTab === "stay" && (
          <div className="flex flex-col justify-between h-full gap-3">
            {/* CAMADA A: HERO ABERTO DO SERVIÇO SELECIONADO + AÇÕES EM PÍLULA + QR CODE FLUTUANTE */}
            <section className="flex-1 min-h-[215px] flex flex-col justify-end pb-1 pt-2">
              <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-5">
                {/* Esquerda: Conteúdo e Ações do Serviço Ativo */}
                <div className="max-w-2xl space-y-2.5">
                  {staySub === "portal" && (
                    <>
                      <span className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#E5C98B]">
                        No seu celular · Reserva {res?.code}
                      </span>
                      <h1 className="text-3xl sm:text-5xl font-semibold tracking-[-0.03em] text-[#FAF7F2] leading-[1.06]">
                        Área do hóspede no celular
                      </h1>
                      <p className="text-sm sm:text-[15px] text-white/78 max-w-xl">
                        Aponte a câmera do celular para o QR Code ao lado para abrir sua reserva completa: ficha de check-in, garagem, café, frigobar, Google Maps, documentos e WhatsApp direto.
                      </p>
                    </>
                  )}

                  {staySub === "dnd" && (
                    <>
                      <span className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#E5C98B]">
                        Privacidade sincronizada · Flat {flatNum}
                      </span>
                      <h1 className="text-3xl sm:text-5xl font-semibold tracking-[-0.03em] text-[#FAF7F2] leading-[1.06]">
                        {tvData?.dnd?.title || "Não perturbe"}
                      </h1>
                      <p className="text-sm sm:text-[15px] text-white/78 max-w-xl">
                        {tvData?.dnd?.available ? tvData?.dnd?.subtitle : tvData?.dnd?.reasonUnavailable}
                      </p>
                      {tvData?.dnd?.available && (
                        <div className="flex flex-wrap gap-2 pt-1">
                          <button
                            type="button"
                            data-tv-focusable="true"
                            data-tv-autofocus="true"
                            disabled={busyAction}
                            onClick={() => handleToggleDnd(true, "today")}
                            className={`px-5 py-2.5 rounded-full text-xs font-bold ${
                              tvData?.dnd?.active && tvData?.dnd?.mode === "today"
                                ? "bg-[#FAF7F2] text-[#091E26]"
                                : "bg-white/12 border border-white/15 text-[#FAF7F2]"
                            } ${tvPillFocus}`}
                          >
                            Ativar só hoje
                          </button>
                          <button
                            type="button"
                            data-tv-focusable="true"
                            disabled={busyAction}
                            onClick={() => handleToggleDnd(true, "stay")}
                            className={`px-5 py-2.5 rounded-full text-xs font-bold ${
                              tvData?.dnd?.active && tvData?.dnd?.mode === "stay"
                                ? "bg-[#FAF7F2] text-[#091E26]"
                                : "bg-white/12 border border-white/15 text-[#FAF7F2]"
                            } ${tvPillFocus}`}
                          >
                            Toda a estadia
                          </button>
                          <button
                            type="button"
                            data-tv-focusable="true"
                            disabled={busyAction || !tvData?.dnd?.active}
                            onClick={() => handleToggleDnd(false, dndModeChoice)}
                            className={`px-5 py-2.5 rounded-full bg-red-600/85 text-white text-xs font-bold disabled:opacity-35 ${tvPillFocus}`}
                          >
                            Desativar agora
                          </button>
                        </div>
                      )}
                    </>
                  )}

                  {staySub === "nfse" && (
                    <>
                      <span className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#E5C98B]">
                        NFS-e Padrão Nacional
                      </span>
                      <h1 className="text-3xl sm:text-5xl font-semibold tracking-[-0.03em] text-[#FAF7F2] leading-[1.06]">
                        Nota Fiscal de hospedagem
                      </h1>
                      {tvData?.nfse?.restrictedToRequester ? (
                        <p className="text-sm text-white/80 max-w-xl">{tvData.nfse.message}</p>
                      ) : tvData?.nfse?.emittedInvoice ? (
                        <p className="text-sm text-emerald-300 font-medium">
                          NFS-e #{tvData.nfse.emittedInvoice.numero} já emitida! Escaneie o QR Code ao lado para baixar o PDF.
                        </p>
                      ) : (
                        <>
                          <p className="text-sm text-white/80">
                            Tomador: <strong className="text-[#FAF7F2]">{tvData?.nfse?.tomadorNome}</strong> · Doc:{" "}
                            <strong className="font-mono text-[#E5C98B]">{nfseDocInput || "Não informado"}</strong> · Valor:{" "}
                            <strong className="font-mono text-[#FAF7F2]">{formatBRL(tvData?.nfse?.valorTotal || 0)}</strong>
                          </p>
                          {editingNfseDoc && (
                            <div className="flex flex-wrap gap-2 pt-1">
                              <input
                                type="text"
                                value={nfseDocInput}
                                onChange={(e) => setNfseDocInput(e.target.value)}
                                placeholder="CPF ou CNPJ"
                                className="rounded-full bg-white/12 border border-[#C5A059]/60 px-4 py-1.5 text-xs font-mono text-white"
                              />
                              <input
                                type="email"
                                value={nfseEmailInput}
                                onChange={(e) => setNfseEmailInput(e.target.value)}
                                placeholder="E-mail (opcional)"
                                className="rounded-full bg-white/12 border border-[#C5A059]/60 px-4 py-1.5 text-xs text-white"
                              />
                            </div>
                          )}
                          <div className="flex flex-wrap gap-2 pt-1">
                            <button
                              type="button"
                              data-tv-focusable="true"
                              data-tv-autofocus="true"
                              disabled={busyAction}
                              onClick={handleScheduleNfse}
                              className={`px-5 py-2.5 rounded-full bg-[#FAF7F2] text-[#091E26] text-xs font-bold shadow-xl ${tvPillFocus}`}
                            >
                              {tvData?.nfse?.autoEmitScheduled ? "NFS-e agendada (atualizar)" : "Confirmar e solicitar NFS-e"}
                            </button>
                            <button
                              type="button"
                              data-tv-focusable="true"
                              onClick={() => setEditingNfseDoc((v) => !v)}
                              className={`px-4 py-2.5 rounded-full bg-white/12 border border-white/15 text-xs font-semibold text-[#FAF7F2] ${tvPillFocus}`}
                            >
                              {editingNfseDoc ? "Concluir edição" : "Alterar CPF/CNPJ"}
                            </button>
                          </div>
                        </>
                      )}
                    </>
                  )}

                  {staySub === "extend" && (
                    <>
                      <span className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#E5C98B]">
                        Diária inteira · Pré-reserva com PIX (sem late check-out)
                      </span>
                      <h1 className="text-3xl sm:text-5xl font-semibold tracking-[-0.03em] text-[#FAF7F2] leading-[1.06]">
                        {activeHold ? `PIX +${activeHold.extraNights} diária(s)` : "Estender estadia"}
                      </h1>
                      {!tvData?.stayExtension?.eligible ? (
                        <p className="text-sm text-white/80 max-w-xl">{tvData?.stayExtension?.ineligibleReason}</p>
                      ) : activeHold ? (
                        <div className="space-y-2">
                          <p className="text-sm text-white/85">
                            Nova saída: <strong>{activeHold.newCheckoutDateBr}</strong> · Total:{" "}
                            <strong className="font-mono text-[#E5C98B]">{formatBRL(activeHold.amount)}</strong>
                            {holdRemainingSec !== null &&
                              ` · Expira em ${String(Math.floor(holdRemainingSec / 60)).padStart(2, "0")}:${String(
                                holdRemainingSec % 60
                              ).padStart(2, "0")}`}
                          </p>
                          <button
                            type="button"
                            data-tv-focusable="true"
                            onClick={handleCancelExtendHold}
                            className={`px-4 py-2 rounded-full bg-white/12 border border-white/15 text-xs font-semibold text-white ${tvPillFocus}`}
                          >
                            Cancelar pré-reserva extra
                          </button>
                        </div>
                      ) : (
                        <>
                          <p className="text-sm text-white/78 max-w-xl">
                            {extendPreview?.available
                              ? `Nova saída em ${String(extendPreview.newDates?.checkoutDate || "").split("-").reverse().join("/")} às ${res?.checkoutTime || "12:00"} · Adicional PIX: ${formatBRL(extendPreview.additionalAmountToPay || 0)}. Após pagar, enviamos o link de atualização do check-in no WhatsApp.`
                              : extendPreview?.conflictMessage || "Selecione quantas diárias extras deseja simular:"}
                          </p>
                          <div className="flex flex-wrap items-center gap-2 pt-1">
                            {[1, 2, 3, 4, 5].map((n) => (
                              <button
                                key={n}
                                type="button"
                                data-tv-focusable="true"
                                onClick={() => setExtraNightsCount(n)}
                                className={`px-3.5 py-2 rounded-full text-xs font-semibold ${
                                  extraNightsCount === n
                                    ? "bg-[#C5A059] text-[#091E26] font-bold"
                                    : "bg-white/10 text-white/85"
                                } ${tvPillFocus}`}
                              >
                                +{n} {n === 1 ? "noite" : "noites"}
                              </button>
                            ))}
                            <button
                              type="button"
                              data-tv-focusable="true"
                              disabled={busyAction || !extendPreview?.available}
                              onClick={handleConfirmExtendHold}
                              className={`px-5 py-2 rounded-full bg-[#FAF7F2] text-[#091E26] text-xs font-bold disabled:opacity-35 shadow-xl ${tvPillFocus}`}
                            >
                              Gerar pré-reserva PIX
                            </button>
                          </div>
                        </>
                      )}
                    </>
                  )}

                  {staySub === "wifi" && (
                    <>
                      <span className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#E5C98B]">
                        Fibra dedicada · Flat {flatNum}
                      </span>
                      <h1 className="text-3xl sm:text-5xl font-semibold tracking-[-0.03em] text-[#FAF7F2] leading-[1.06]">
                        Wi-Fi pela câmera
                      </h1>
                      <p className="text-sm text-white/78 max-w-lg">
                        Aponte a câmera do celular para o QR Code ao lado para conectar automaticamente.
                      </p>
                      <div className="flex flex-wrap gap-2 pt-1 text-xs">
                        <span className="px-4 py-2 rounded-full bg-white/10 border border-white/12">
                          Rede: <strong className="text-[#FAF7F2]">{tvData?.wifi?.ssid}</strong>
                        </span>
                        <span className="px-4 py-2 rounded-full bg-white/10 border border-white/12 font-mono">
                          Senha: <strong className="text-[#E5C98B]">{tvData?.wifi?.password}</strong>
                        </span>
                      </div>
                    </>
                  )}

                  {staySub === "garage" && (
                    <>
                      <span className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#E5C98B]">
                        Edifício Soho Residence · Estacionamento
                      </span>
                      <h1 className="text-3xl sm:text-5xl font-semibold tracking-[-0.03em] text-[#FAF7F2] leading-[1.06]">
                        Garagem rotativa gratuita
                      </h1>
                      <p className="text-sm text-white/78 max-w-xl">
                        {res?.vehicle?.plate
                          ? `Veículo cadastrado: ${res.vehicle.model || "Carro"} · Placa ${res.vehicle.plate}. Acesso liberado pela portaria 24h.`
                          : "1 vaga rotativa gratuita por apartamento (sujeita à disponibilidade no momento da chegada). Cadastre ou atualize sua placa pela Área do Hóspede no QR Code ao lado."}
                      </p>
                    </>
                  )}

                  {staySub === "checkout" && (
                    <>
                      <span className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#E5C98B]">
                        {res?.isCheckoutToday ? `Hoje é seu check-out · Até ${res.checkoutTime || "12:00"}` : "Saída sem fila"}
                      </span>
                      <h1 className="text-3xl sm:text-5xl font-semibold tracking-[-0.03em] text-[#FAF7F2] leading-[1.06]">
                        Fazer check-out
                      </h1>
                      <p className="text-sm text-white/78 max-w-xl">
                        Aciona o mesmo check-out oficial da recepção e governança, desconecta suas contas de streaming desta TV e envia eventual extrato de frigobar no WhatsApp. Pediremos confirmação antes de concluir.
                      </p>
                      <div className="pt-1">
                        <button
                          type="button"
                          data-tv-focusable="true"
                          data-tv-autofocus="true"
                          onClick={() => setCheckoutConfirmOpen(true)}
                          className={`px-6 py-2.5 rounded-full bg-[#C5A059] hover:bg-[#E5C98B] text-[#091E26] font-bold text-xs inline-flex items-center gap-2 shadow-xl ${tvPillFocus}`}
                        >
                          <LogOut className="w-4 h-4" />
                          <span>Iniciar check-out do Flat {flatNum}</span>
                        </button>
                      </div>
                    </>
                  )}
                </div>

                {/* Direita: Placa QR Code Flutuante Limpa quando aplicável */}
                {((staySub === "portal" || staySub === "garage" || (staySub === "nfse" && tvData?.nfse?.emittedInvoice)) &&
                  res?.portalFullUrl) && (
                  <div className="flex flex-col items-center gap-2 p-3.5 rounded-[22px] bg-[#071318]/75 backdrop-blur-2xl border border-white/15 shrink-0 shadow-2xl">
                    <img
                      src={buildQrImageUrl(res.portalFullUrl, 160)}
                      alt="QR Área do Hóspede"
                      className="w-32 h-32 rounded-2xl bg-[#FAF7F2] p-1.5"
                    />
                    <span className="text-[10.5px] font-semibold text-[#E5C98B]">Escaneie p/ Área do Hóspede</span>
                  </div>
                )}

                {staySub === "wifi" && (
                  <div className="flex flex-col items-center gap-2 p-3.5 rounded-[22px] bg-[#071318]/75 backdrop-blur-2xl border border-white/15 shrink-0 shadow-2xl">
                    <img
                      src={buildQrImageUrl(tvData?.wifi?.qrPayload || "https://corpflats.com.br", 160)}
                      alt="QR Wi-Fi"
                      className="w-32 h-32 rounded-2xl bg-[#FAF7F2] p-1.5"
                    />
                    <span className="text-[10.5px] font-semibold text-[#E5C98B]">Conectar Wi-Fi na câmera</span>
                  </div>
                )}

                {staySub === "extend" && activeHold?.pixCopiaECola && (
                  <div className="flex flex-col items-center gap-2 p-3.5 rounded-[22px] bg-[#071318]/75 backdrop-blur-2xl border border-[#C5A059]/60 shrink-0 shadow-2xl">
                    <img
                      src={activeHold.pixQrCodeUrl || buildQrImageUrl(activeHold.pixCopiaECola, 160)}
                      alt="QR PIX"
                      className="w-32 h-32 rounded-2xl bg-[#FAF7F2] p-1.5"
                    />
                    <span className="text-[10.5px] font-semibold text-[#E5C98B]">Escaneie p/ pagar o PIX</span>
                  </div>
                )}
              </div>
            </section>

            {/* CAMADA B: TRILHO HORIZONTAL FULL-BLEED DOS SERVIÇOS DA ESTADIA (IDÊNTICO À HOME) */}
            <section className="space-y-2 pb-1">
              <h2 className="text-[14px] font-medium text-white/88">Serviços da sua hospedagem</h2>
              <div className="flex gap-3.5 sm:gap-4 overflow-x-auto py-2 px-1 -mx-1 [overscroll-behavior-x:contain] [scroll-snap-type:x_proximity] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                {[
                  {
                    id: "portal" as StaySubPanel,
                    title: "Área do hóspede",
                    sub: "QR Code p/ celular",
                    badge: "QR Celular",
                    photo: "/photos/soho/02-flat-integrado-640w.webp"
                  },
                  {
                    id: "dnd" as StaySubPanel,
                    title: tvData?.dnd?.scope === "b2b_all" ? "Não perturbe" : "Não perturbe frigobar",
                    sub: tvData?.dnd?.active ? "Ativo agora" : "Controlar privacidade",
                    badge: tvData?.dnd?.active ? "Ativo" : "Privacidade",
                    photo: "/photos/soho/01-quarto-bancada-640w.webp"
                  },
                  {
                    id: "nfse" as StaySubPanel,
                    title: "Nota Fiscal (NFS-e)",
                    sub: tvData?.nfse?.autoEmitScheduled ? "Agendada na saída" : "Conferir tomador",
                    badge: "NFS-e",
                    photo: "/photos/soho/03-mesa-jantar-640w.webp"
                  },
                  {
                    id: "extend" as StaySubPanel,
                    title: "Diária extra",
                    sub: "Pré-reserva + PIX",
                    badge: "+ Noites",
                    photo: "/photos/soho/02-flat-integrado-640w.webp"
                  },
                  {
                    id: "wifi" as StaySubPanel,
                    title: "Wi-Fi QR Code",
                    sub: tvData?.wifi?.ssid || "CorpFlats_Soho",
                    badge: "Fibra",
                    photo: "/photos/soho/01-quarto-bancada-640w.webp"
                  },
                  {
                    id: "garage" as StaySubPanel,
                    title: "Garagem gratuita",
                    sub: res?.vehicle?.plate || "Vaga rotativa Soho",
                    badge: "Estacionamento",
                    photo: "/photos/soho/12-fachada-garagem-640w.webp"
                  },
                  {
                    id: "checkout" as StaySubPanel,
                    title: "Fazer check-out",
                    sub: res?.isCheckoutToday ? `Hoje até ${res.checkoutTime || "12:00"}` : "Saída expressa",
                    badge: res?.isCheckoutToday ? "Hoje" : "Check-out",
                    photo: "/photos/soho/11-lobby-elevadores-640w.webp"
                  }
                ].map((card) => {
                  const selected = staySub === card.id;
                  return (
                    <button
                      key={card.id}
                      type="button"
                      data-tv-focusable="true"
                      onFocus={() => setStaySub(card.id)}
                      onClick={() => {
                        setStaySub(card.id);
                        if (card.id === "checkout") setCheckoutConfirmOpen(true);
                      }}
                      className={`group relative shrink-0 w-[204px] xl:w-[228px] aspect-[16/9] rounded-[16px] overflow-hidden bg-[#091E26] text-left shadow-xl [scroll-snap-align:start] ${
                        selected ? "ring-2 ring-[#C5A059]" : "opacity-85 hover:opacity-100"
                      } ${tvTileFocus}`}
                    >
                      <img
                        src={card.photo}
                        alt=""
                        className="w-full h-full object-cover transition-transform duration-500 group-focus:scale-105"
                      />
                      <div className="absolute inset-0 bg-gradient-to-t from-[#071318]/94 via-[#091E26]/36 to-transparent" />
                      <span
                        className={`absolute top-2.5 left-2.5 px-2.5 py-0.5 rounded-full text-[9.5px] font-semibold backdrop-blur-md ${
                          selected ? "bg-[#FAF7F2] text-[#091E26] font-bold" : "bg-[#071318]/72 text-[#E5C98B]"
                        }`}
                      >
                        {card.badge}
                      </span>
                      <div className="absolute inset-x-3 bottom-2.5">
                        <p className="text-[13px] font-semibold text-[#FAF7F2] leading-tight truncate">{card.title}</p>
                        <p className="text-[10.5px] text-white/70 truncate">{card.sub}</p>
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>
          </div>
        )}

        {/* ── ABA 6: MAPA & SOHO (GOOGLE MAPS + ROTAS + CLIMA + LAZER NO MESMO VISUAL DA HOME) ── */}
        {activeTab === "guide" && (
          <div className="flex flex-col justify-between h-full gap-3">
            {/* CAMADA A: HERO ABERTO COM GOOGLE MAPS SPOTLIGHT + QR DE ROTA NO CELULAR */}
            <section className="flex-1 min-h-[205px] flex flex-col justify-end pb-1 pt-2">
              <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-5">
                <div className="max-w-2xl space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#E5C98B]">
                      {mapFilter === "routes"
                        ? `Google Routes com trânsito · ${routeMode === "DRIVE" ? "De carro" : "A pé"}`
                        : focusedMapSpot?.eyebrow || "Edifício Soho · Google Maps & Clima"}
                    </span>
                    {weatherData?.temperatureC !== undefined && (
                      <span className="px-2.5 py-0.5 rounded-full bg-white/12 text-[#FAF7F2] text-[10.5px] font-semibold">
                        Campos {weatherData.temperatureC}°C · {weatherData.conditionLabel}
                      </span>
                    )}
                    {focusedMapSpot?.rating && (
                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#C5A059] text-[#091E26] text-[10.5px] font-bold">
                        <Star className="w-3 h-3 fill-current" />
                        <span>{focusedMapSpot.rating}</span>
                      </span>
                    )}
                    {focusedMapSpot?.openNow !== undefined && focusedMapSpot?.openNow !== null && (
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-[10.5px] font-semibold ${
                          focusedMapSpot.openNow ? "bg-emerald-500/25 text-emerald-200" : "bg-white/10 text-white/75"
                        }`}
                      >
                        {focusedMapSpot.openNow ? "Aberto agora" : "Fechado agora"}
                      </span>
                    )}
                  </div>

                  <h1 className="text-3xl sm:text-5xl font-semibold tracking-[-0.03em] text-[#FAF7F2] leading-[1.06]">
                    {mapFilter === "routes"
                      ? routeData?.durationText
                        ? `${routeData.durationText} · ${routeData.distanceText || ""}`
                        : "Rotas com trânsito ao vivo"
                      : focusedMapSpot?.title || "Cobertura Soho & Google Maps"}
                  </h1>

                  <p className="text-sm sm:text-[15px] text-white/78 max-w-xl line-clamp-2">
                    {mapFilter === "routes"
                      ? `Trajeto saindo da Rua Conselheiro Otaviano, 209 (Edifício Soho) até ${routeData?.originLabel || "destino selecionado"}. Escaneie o QR Code ao lado para abrir direto no Google Maps.`
                      : focusedMapSpot?.subtitle ||
                        "Explore a cobertura com jacuzzi, saunas e academia ou navegue pelos restaurantes, farmácias 24h e rotas ao vivo do Google Maps."}
                  </p>

                  {/* Filtros em Pílula Flutuante (Edifício Soho + Categorias Google Places + Rotas) */}
                  <div className="flex flex-wrap items-center gap-2 pt-1.5">
                    {[
                      { id: "soho" as MapFilterTab, label: "Edifício Soho" },
                      { id: "restaurants" as MapFilterTab, label: "Gastronomia" },
                      { id: "health" as MapFilterTab, label: "Farmácias & Hospitais" },
                      { id: "essentials" as MapFilterTab, label: "Mercados & Bancos" },
                      { id: "routes" as MapFilterTab, label: "Rotas c/ Trânsito" }
                    ].map((f, idx) => (
                      <button
                        key={f.id}
                        type="button"
                        data-tv-focusable="true"
                        data-tv-autofocus={idx === 0 ? "true" : undefined}
                        onClick={() => {
                          setMapFilter(f.id);
                          if (f.id === "soho") setFocusedMapSpot(null);
                        }}
                        className={`px-4 py-2 rounded-full text-xs font-semibold transition-all ${
                          mapFilter === f.id
                            ? "bg-[#FAF7F2] text-[#091E26] font-bold shadow-xl"
                            : "bg-white/10 border border-white/12 text-[#FAF7F2] hover:bg-white/18"
                        } ${tvPillFocus}`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Direita: QR Code Google Maps Instantâneo */}
                <div className="flex flex-col items-center gap-2 p-3.5 rounded-[22px] bg-[#071318]/75 backdrop-blur-2xl border border-white/15 shrink-0 shadow-2xl">
                  <img
                    src={buildQrImageUrl(
                      (mapFilter === "routes"
                        ? routeData?.googleMapsDirectionsUrl
                        : focusedMapSpot?.qrUrl) ||
                        mapsCfg?.googleMapsUrl ||
                        "https://share.google/LHu3541d5lhkdvbL2",
                      150
                    )}
                    alt="QR Google Maps"
                    className="w-28 h-28 rounded-2xl bg-[#FAF7F2] p-1.5"
                  />
                  <span className="text-[10.5px] font-semibold text-[#E5C98B] inline-flex items-center gap-1">
                    <MapPin className="w-3 h-3" />
                    <span>{focusedMapSpot?.qrLabel || "Abrir no Google Maps"}</span>
                  </span>
                </div>
              </div>
            </section>

            {/* CAMADA B: TRILHO HORIZONTAL FULL-BLEED (SOHO / GOOGLE PLACES / ROTAS) */}
            <section className="space-y-2 pb-1">
              <div className="flex items-center justify-between">
                <h2 className="text-[14px] font-medium text-white/88">
                  {mapFilter === "soho"
                    ? "Estrutura do Edifício Soho"
                    : mapFilter === "routes"
                      ? "Principais trajetos a partir do CorpFlats"
                      : loadingNearby
                        ? "Buscando locais próximos no Google Maps..."
                        : "Locais mais bem avaliados no entorno (Google Maps)"}
                </h2>
                {mapFilter === "routes" && (
                  <div className="flex items-center gap-1.5">
                    {(["DRIVE", "WALK"] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        data-tv-focusable="true"
                        onClick={() => setRouteMode(m)}
                        className={`px-3 py-1 rounded-full text-[11px] font-semibold inline-flex items-center gap-1 ${
                          routeMode === m ? "bg-[#FAF7F2] text-[#091E26] font-bold" : "bg-white/10 text-white/80"
                        } ${tvPillFocus}`}
                      >
                        {m === "DRIVE" ? <Car className="w-3 h-3" /> : <Footprints className="w-3 h-3" />}
                        <span>{m === "DRIVE" ? "Carro" : "A pé"}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {mapFilter === "soho" && (
                <div className="flex gap-3.5 sm:gap-4 overflow-x-auto py-2 px-1 -mx-1 [overscroll-behavior-x:contain] [scroll-snap-type:x_proximity] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                  {[
                    {
                      title: "Jacuzzi Panorâmica",
                      sub: "Cobertura · 06h às 22h",
                      badge: "Rooftop",
                      photo: "/photos/soho/06-cobertura-jacuzzi-640w.webp",
                      hero: "/photos/soho/06-cobertura-jacuzzi-1600w.webp",
                      desc: "Jacuzzi aquecida na cobertura do Edifício Soho com vista aberta da cidade, acesso livre aos hóspedes."
                    },
                    {
                      title: "Spa & Saunas",
                      sub: "Seca e a vapor",
                      badge: "Bem-estar",
                      photo: "/photos/soho/08-spa-saunas-640w.webp",
                      hero: "/photos/soho/08-spa-saunas-1600w.webp",
                      desc: "Área de relaxamento com saunas seca e a vapor para descansar após o dia de trabalho."
                    },
                    {
                      title: "Academia Equipada",
                      sub: "Climatizada · Livre",
                      badge: "Fitness",
                      photo: "/photos/soho/09-academia-640w.webp",
                      hero: "/photos/soho/09-academia-1600w.webp",
                      desc: "Estação completa de musculação e cardio climatizada no edifício."
                    },
                    {
                      title: "Terraço Panorâmico",
                      sub: "Área de convivência",
                      badge: "Vista",
                      photo: "/photos/soho/07-terraco-panoramico-640w.webp",
                      hero: "/photos/soho/07-terraco-panoramico-1600w.webp",
                      desc: "Terraço aberto ideal para café da tarde, leitura ou ligações ao ar livre."
                    },
                    {
                      title: "Localização Soho",
                      sub: "R. Conselheiro Otaviano, 209",
                      badge: "Google Maps",
                      photo: "/photos/soho/12-fachada-garagem-640w.webp",
                      hero: "/photos/soho/12-fachada-garagem-640w.webp",
                      desc: "No coração de Campos dos Goytacazes, próximo a restaurantes, hospitais, bancos e farmácias 24h."
                    }
                  ].map((item) => (
                    <button
                      key={item.title}
                      type="button"
                      data-tv-focusable="true"
                      onFocus={() =>
                        setFocusedMapSpot({
                          eyebrow: `Edifício Soho · ${item.badge}`,
                          title: item.title,
                          subtitle: item.desc,
                          photo: item.hero,
                          qrUrl: mapsCfg?.googleMapsUrl || "https://share.google/LHu3541d5lhkdvbL2",
                          qrLabel: "Localização no Google Maps"
                        })
                      }
                      onClick={() =>
                        setFocusedMapSpot({
                          eyebrow: `Edifício Soho · ${item.badge}`,
                          title: item.title,
                          subtitle: item.desc,
                          photo: item.hero,
                          qrUrl: mapsCfg?.googleMapsUrl || "https://share.google/LHu3541d5lhkdvbL2",
                          qrLabel: "Localização no Google Maps"
                        })
                      }
                      className={`group relative shrink-0 w-[212px] xl:w-[240px] aspect-[16/9] rounded-[16px] overflow-hidden bg-[#091E26] text-left shadow-xl [scroll-snap-align:start] ${tvTileFocus}`}
                    >
                      <img
                        src={item.photo}
                        alt=""
                        className="w-full h-full object-cover transition-transform duration-500 group-focus:scale-105"
                      />
                      <div className="absolute inset-0 bg-gradient-to-t from-[#071318]/94 via-[#091E26]/32 to-transparent" />
                      <span className="absolute top-2.5 left-2.5 px-2.5 py-0.5 rounded-full bg-[#071318]/72 text-[#E5C98B] text-[9.5px] font-semibold">
                        {item.badge}
                      </span>
                      <div className="absolute inset-x-3 bottom-2.5">
                        <p className="text-[13px] font-semibold text-[#FAF7F2] leading-tight truncate">{item.title}</p>
                        <p className="text-[10.5px] text-white/70 truncate">{item.sub}</p>
                      </div>
                    </button>
                  ))}
                </div>
              )}

              {["restaurants", "health", "essentials"].includes(mapFilter) && (
                <div className="flex gap-3.5 overflow-x-auto py-2 px-1 -mx-1 [overscroll-behavior-x:contain] [scroll-snap-type:x_proximity] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                  {nearbyPlaces.length === 0 && !loadingNearby ? (
                    (tvData?.entertainment?.localPartners || []).map((partner: any, idx: number) => (
                      <button
                        key={partner.id || idx}
                        type="button"
                        data-tv-focusable="true"
                        onFocus={() =>
                          setFocusedMapSpot({
                            eyebrow: partner.category || "Entorno Soho",
                            title: partner.name,
                            subtitle: partner.description,
                            photo: SOHO_GUIDE_PHOTOS[partner.id] || "/photos/soho/03-mesa-jantar-1600w.webp",
                            qrUrl: partner.url || mapsCfg?.googleMapsUrl || "https://share.google/LHu3541d5lhkdvbL2",
                            qrLabel: "Abrir no celular"
                          })
                        }
                        className={`shrink-0 w-[236px] aspect-[16/9] rounded-[16px] bg-white/[0.07] border border-white/12 p-4 flex flex-col justify-between text-left [scroll-snap-align:start] ${tvTileFocus}`}
                      >
                        <span className="text-[10px] font-semibold text-[#E5C98B]">{partner.category}</span>
                        <div>
                          <p className="text-sm font-semibold text-[#FAF7F2] truncate">{partner.name}</p>
                          <p className="text-[11px] text-white/70 truncate">{partner.highlight}</p>
                        </div>
                      </button>
                    ))
                  ) : (
                    nearbyPlaces.map((p: any) => (
                      <button
                        key={p.id}
                        type="button"
                        data-tv-focusable="true"
                        onFocus={() =>
                          setFocusedMapSpot({
                            eyebrow: `${p.typeLabel || "Google Maps"} · ${p.walkMinutes ? `${p.walkMinutes} min a pé` : p.distanceText || "Próximo"}`,
                            title: p.name,
                            subtitle: p.address || "Escaneie o QR Code ao lado para abrir a rota no Google Maps.",
                            photo:
                              mapFilter === "restaurants"
                                ? "/photos/soho/03-mesa-jantar-1600w.webp"
                                : "/photos/soho/11-lobby-elevadores-1600w.webp",
                            qrUrl: p.googleMapsUri || mapsCfg?.googleMapsUrl,
                            qrLabel: "Rota no Google Maps",
                            rating: p.rating,
                            openNow: p.openNow
                          })
                        }
                        onClick={() =>
                          setFocusedMapSpot({
                            eyebrow: `${p.typeLabel || "Google Maps"} · ${p.walkMinutes ? `${p.walkMinutes} min a pé` : p.distanceText || "Próximo"}`,
                            title: p.name,
                            subtitle: p.address || "Escaneie o QR Code ao lado para abrir a rota no Google Maps.",
                            photo:
                              mapFilter === "restaurants"
                                ? "/photos/soho/03-mesa-jantar-1600w.webp"
                                : "/photos/soho/11-lobby-elevadores-1600w.webp",
                            qrUrl: p.googleMapsUri || mapsCfg?.googleMapsUrl,
                            qrLabel: "Rota no Google Maps",
                            rating: p.rating,
                            openNow: p.openNow
                          })
                        }
                        className={`shrink-0 w-[236px] aspect-[16/9] rounded-[16px] bg-white/[0.07] backdrop-blur-xl border border-white/12 p-4 flex flex-col justify-between text-left shadow-xl [scroll-snap-align:start] ${tvTileFocus}`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[10px] font-semibold text-[#E5C98B] truncate">
                            {p.walkMinutes ? `${p.walkMinutes} min a pé` : p.distanceText || p.typeLabel}
                          </span>
                          {p.rating && (
                            <span className="inline-flex items-center gap-0.5 text-[10.5px] font-bold text-[#FAF7F2]">
                              <Star className="w-3 h-3 text-[#C5A059] fill-current" />
                              {p.rating}
                            </span>
                          )}
                        </div>
                        <div>
                          <p className="text-[13px] font-semibold text-[#FAF7F2] leading-tight truncate">{p.name}</p>
                          <p className="text-[10.5px] text-white/65 truncate mt-0.5">
                            {p.openNow === true ? "Aberto agora · " : p.openNow === false ? "Fechado · " : ""}
                            {p.typeLabel}
                          </p>
                        </div>
                      </button>
                    ))
                  )}
                </div>
              )}

              {mapFilter === "routes" && (
                <div className="flex gap-3.5 overflow-x-auto py-2 px-1 -mx-1 [overscroll-behavior-x:contain] [scroll-snap-type:x_proximity] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                  {[
                    { key: "hospital_beda", label: "Hospital Dr. Beda", sub: "Saúde · Centro", mode: "WALK" as const },
                    { key: "rodoviaria", label: "Rodoviária", sub: "Terminal Roberto Silveira", mode: "DRIVE" as const },
                    { key: "aeroporto", label: "Aeroporto (CAW)", sub: "Bartolomeu Lisandro", mode: "DRIVE" as const },
                    { key: "shopping", label: "Boulevard / BR-101", sub: "Compras & Acesso", mode: "DRIVE" as const },
                    { key: "porto_acu", label: "Porto do Açu", sub: "Distrito Industrial", mode: "DRIVE" as const }
                  ].map((r) => {
                    const active = routePreset === r.key;
                    return (
                      <button
                        key={r.key}
                        type="button"
                        data-tv-focusable="true"
                        onFocus={() => {
                          setRoutePreset(r.key);
                          setRouteMode(r.mode);
                        }}
                        onClick={() => {
                          setRoutePreset(r.key);
                          setRouteMode(r.mode);
                        }}
                        className={`shrink-0 w-[216px] aspect-[16/9] rounded-[16px] p-4 flex flex-col justify-between text-left border shadow-xl [scroll-snap-align:start] ${
                          active
                            ? "bg-[#FAF7F2] text-[#091E26] border-[#FAF7F2]"
                            : "bg-white/[0.07] text-[#FAF7F2] border-white/12"
                        } ${tvTileFocus}`}
                      >
                        <Navigation className={`w-5 h-5 ${active ? "text-[#0F3D4C]" : "text-[#E5C98B]"}`} />
                        <div>
                          <p className="text-[13px] font-bold leading-tight truncate">{r.label}</p>
                          <p className={`text-[10.5px] truncate mt-0.5 ${active ? "text-[#5B6673]" : "text-white/70"}`}>
                            {r.sub}
                          </p>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </section>
          </div>
        )}
      </main>

      {/* ── CAMADA 3: DICA SUTIL FLUTUANTE GOOGLE TV (SEM RODAPÉ WEB PESADO) ── */}
      {activeTab !== "home" && (
        <div className="pointer-events-auto fixed bottom-4 right-7 z-30 hidden sm:flex items-center gap-3 px-4 py-1.5 rounded-full bg-[#071318]/75 backdrop-blur-xl border border-white/12 text-[11px] text-white/75 shadow-lg">
          <button
            type="button"
            onClick={() => setActiveTab("home")}
            className="inline-flex items-center gap-1.5 hover:text-[#FAF7F2] font-medium"
          >
            <ChevronLeft className="w-3.5 h-3.5 text-[#E5C98B]" />
            <span>Voltar para Para você</span>
          </button>
          <span className="text-white/25">·</span>
          <span>Recepção 24h (22) 99712-4021</span>
        </div>
      )}

      {/* ── MODAL DE CONFIRMAÇÃO DE CHECK-OUT (ANTI-CLIQUE ACIDENTAL) ─────── */}
      {checkoutConfirmOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Confirmar check-out do apartamento"
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-xl flex items-center justify-center p-6"
        >
          <div className="max-w-lg w-full rounded-[28px] bg-[#0B202A]/95 backdrop-blur-2xl text-[#FAF7F2] border border-[#C5A059]/55 p-7 sm:p-8 space-y-5 shadow-2xl">
            <div className="flex items-start gap-3.5">
              <div className="w-12 h-12 rounded-2xl bg-[#C5A059]/20 border border-[#C5A059]/50 text-[#E5C98B] flex items-center justify-center shrink-0">
                <LogOut className="w-6 h-6" />
              </div>
              <div>
                <span className="text-[10.5px] font-semibold uppercase tracking-[0.16em] text-[#E5C98B]">
                  Confirmação de Saída · Flat {flatNum}
                </span>
                <h3 className="text-2xl font-semibold text-[#FAF7F2] mt-0.5">
                  Confirmar seu check-out agora?
                </h3>
              </div>
            </div>

            <div className="rounded-2xl bg-white/[0.06] border border-white/10 p-4 space-y-2.5 text-xs sm:text-[13px] text-white/85 leading-relaxed">
              <p className="flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 text-[#E5C98B] shrink-0 mt-0.5" />
                <span>
                  Aciona imediatamente o <strong>check-out oficial</strong>, avisando recepção e governança que o apartamento está liberado.
                </span>
              </p>
              <p className="flex items-start gap-2">
                <ShieldCheck className="w-4 h-4 text-[#E5C98B] shrink-0 mt-0.5" />
                <span>
                  Desconecta automaticamente todas as suas contas de streaming (Netflix, YouTube, Globoplay, Prime, Disney+ e Spotify) desta TV.
                </span>
              </p>
              <p className="flex items-start gap-2">
                <Refrigerator className="w-4 h-4 text-[#E5C98B] shrink-0 mt-0.5" />
                <span>
                  Se houver consumo de frigobar, enviaremos o link PIX/Cartão no seu WhatsApp após a conferência.
                </span>
              </p>
              <p className="flex items-start gap-2">
                <KeyRound className="w-4 h-4 text-[#E5C98B] shrink-0 mt-0.5" />
                <span>Lembre-se de entregar a chave/cartão na portaria ao sair.</span>
              </p>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-3 pt-1">
              <button
                type="button"
                data-tv-focusable="true"
                data-tv-modal-autofocus="true"
                onClick={() => setCheckoutConfirmOpen(false)}
                className={`px-5 py-2.5 rounded-full bg-white/12 hover:bg-white/20 border border-white/15 text-xs sm:text-sm font-semibold text-[#FAF7F2] ${tvPillFocus}`}
              >
                Ainda não, continuar no flat
              </button>
              <button
                type="button"
                data-tv-focusable="true"
                disabled={busyAction}
                onClick={handleExpressCheckout}
                className={`px-6 py-2.5 rounded-full bg-[#C5A059] hover:bg-[#E5C98B] text-[#091E26] text-xs sm:text-sm font-bold shadow-xl disabled:opacity-50 ${tvPillFocus}`}
              >
                {busyAction ? "Registrando saída..." : "Sim, confirmar check-out"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── MODAL QR CODE DA ÁREA DO HÓSPEDE NO CELULAR ──────────────────── */}
      {portalQrModalOpen && res?.portalFullUrl && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="QR Code da Área do Hóspede"
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-xl flex items-center justify-center p-6"
        >
          <div className="max-w-md w-full rounded-[28px] bg-[#0B202A]/95 backdrop-blur-2xl text-[#FAF7F2] border border-white/15 p-7 space-y-5 text-center shadow-2xl">
            <div className="space-y-1">
              <span className="text-[10.5px] font-semibold uppercase tracking-[0.16em] text-[#E5C98B]">
                Reserva {res.code} · Flat {flatNum}
              </span>
              <h3 className="text-2xl font-semibold text-[#FAF7F2]">Área do Hóspede no Celular</h3>
              <p className="text-xs text-white/75 leading-relaxed">
                Aponte a câmera do seu celular para abrir sua área exclusiva com garagem, café da manhã, Google Maps, boletos, comprovantes e recepção 24h.
              </p>
            </div>
            <div className="inline-flex p-3 rounded-[24px] bg-[#FAF7F2] shadow-2xl mx-auto">
              <img
                src={buildQrImageUrl(res.portalFullUrl, 220)}
                alt="QR Code Área do Hóspede"
                className="w-48 h-48 rounded-xl"
              />
            </div>
            <p className="text-[11px] font-mono text-[#E5C98B] truncate px-2">
              {res.portalFullUrl.replace(/^https?:\/\//, "")}
            </p>
            <button
              type="button"
              data-tv-focusable="true"
              data-tv-modal-autofocus="true"
              onClick={() => setPortalQrModalOpen(false)}
              className={`px-6 py-2.5 rounded-full bg-[#FAF7F2] text-[#091E26] text-xs font-bold shadow-xl ${tvPillFocus}`}
            >
              Fechar
            </button>
          </div>
        </div>
      )}

      {/* Modal de Abertura de Streaming no Navegador Desktop */}
      {launchedAppModal && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xl flex items-center justify-center p-6">
          <div className="max-w-md w-full rounded-[28px] bg-[#0B222C]/95 backdrop-blur-2xl text-[#FAF7F2] border border-white/15 p-7 space-y-4 text-center shadow-2xl">
            <div className="w-14 h-14 rounded-full overflow-hidden mx-auto border border-white/15 shadow-lg">
              {renderGoogleTvAppGlyph(launchedAppModal.id || "", launchedAppModal.name)}
            </div>
            <h3 className="text-xl font-semibold">Abrindo {launchedAppModal.name}</h3>
            <p className="text-xs text-white/75 leading-relaxed">
              Na Xiaomi TV Box S da suíte, este botão abre o app oficial{" "}
              <span className="font-mono text-[#E5C98B]">{launchedAppModal.packageName}</span> em 4K. Ao apertar Home no controle, a TV volta para o CorpFlats.
            </p>
            <div className="flex items-center justify-center gap-3 pt-2">
              <button
                type="button"
                data-tv-focusable="true"
                onClick={() => setLaunchedAppModal(null)}
                className={`px-5 py-2.5 rounded-full bg-white/12 hover:bg-white/20 text-xs font-semibold text-[#FAF7F2] ${tvPillFocus}`}
              >
                Fechar
              </button>
              {launchedAppModal.webUrl && (
                <a
                  href={launchedAppModal.webUrl}
                  target="_blank"
                  rel="noreferrer"
                  onClick={() => setLaunchedAppModal(null)}
                  className="px-5 py-2.5 rounded-full bg-[#FAF7F2] text-[#091E26] text-xs font-bold inline-flex items-center gap-1.5"
                >
                  <span>Abrir no navegador</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
