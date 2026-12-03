import React, { useState, useEffect, useRef, useCallback, useMemo } from "react";
import { useRoute, useLocation } from "wouter";
import { CorpFlatsIcon, CorpFlatsWordmark, CorpFlatsLogo } from "@/components/brand-logo";
import { CorpFlatsWeatherWidget } from "@/components/corpflats-maps-suite";
import { BreakfastItemPicture, BreakfastStandardPicture } from "@/components/breakfast-picture";
import {
  BREAKFAST_COFFEE_ITEMS,
  BREAKFAST_OTHER_BEVERAGE_ITEMS,
  BREAKFAST_BREAD_ITEMS,
  BREAKFAST_ACCOMPANIMENT_ITEMS,
  BREAKFAST_COMPLEMENT_ITEMS,
  BREAKFAST_SWEET_ITEMS,
  BREAKFAST_FRUIT_ITEMS,
  BREAKFAST_CUSTOM_MOSAIC_SLUGS,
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
  CheckCircle2,
  Check,
  Clock,
  ArrowLeft,
  Sparkles,
  ShieldCheck,
  AlertCircle,
  RefreshCw,
  Settings,
  Music,
  ExternalLink
} from "lucide-react";

const TV_DEVICE_TOKEN_KEY = "corpflats_tv_device_token_v1";
const TV_TEMP_DEVICE_ID_KEY = "corpflats_tv_temp_id_v1";
const TV_AUDIO_CACHE_NAME = "corpflats-tv-audio-cache-v1";

type TvSection =
  | "home"
  | "dnd"
  | "breakfast"
  | "minibar"
  | "nfse"
  | "extend"
  | "wifi"
  | "guide"
  | "checkout";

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

// Progressões harmônicas suaves (Isentas de ECAD) para reprodução imediata caso não haja MP3 customizado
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

const ALL_EDITORIAL_BREAKFAST_CATEGORIES: Array<{
  id: string;
  title: string;
  rule: string;
  maxPick: number;
  items: BreakfastVisualItem[];
}> = [
  { id: "cafe", title: "Café Quentinho", rule: "Escolha 1 opção", maxPick: 1, items: BREAKFAST_COFFEE_ITEMS },
  { id: "bebidas", title: "Outras Bebidas", rule: "Escolha 1 opção", maxPick: 1, items: BREAKFAST_OTHER_BEVERAGE_ITEMS },
  { id: "paes", title: "Cesta de Pães", rule: "Até 2 opções", maxPick: 2, items: BREAKFAST_BREAD_ITEMS },
  { id: "acomp", title: "Frios & Ovos na Hora", rule: "Até 4 opções", maxPick: 4, items: BREAKFAST_ACCOMPANIMENT_ITEMS },
  { id: "comp", title: "Complementos", rule: "Até 2 opções", maxPick: 2, items: BREAKFAST_COMPLEMENT_ITEMS },
  { id: "doces", title: "Doces & Bolo Caseiro", rule: "Até 2 opções", maxPick: 2, items: BREAKFAST_SWEET_ITEMS },
  { id: "frutas", title: "Frutas Frescas", rule: "Escolha 1 opção", maxPick: 1, items: BREAKFAST_FRUIT_ITEMS }
];

const SOHO_GUIDE_PHOTOS: Record<string, string> = {
  "soho-rooftop": "/photos/soho/06-cobertura-jacuzzi-640w.webp",
  "gastronomia-centro": "/photos/soho/03-mesa-jantar-640w.webp",
  "farmacia-conveniencia": "/photos/soho/11-lobby-elevadores-640w.webp",
  "reserva-direta-vip": "/photos/soho/01-quarto-bancada-640w.webp"
};

/**
 * Seleciona o próximo elemento focável usando geometria visual ao vivo (Spatial Navigation D-Pad).
 */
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
  const [section, setSection] = useState<TvSection>("home");
  const [clockStr, setClockStr] = useState<string>("");

  // Player de Música Ambiente (Cache Offline MP3 + Sintetizador Polifônico Suave)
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
  const [pendingTvDndMode, setPendingTvDndMode] = useState<"today" | "stay" | null>(null);

  // Café da Manhã Editorial (Agrupado por Hora + Cards Fotográficos)
  const [bfTimeSlot, setBfTimeSlot] = useState("08:00");
  const [bfActiveHour, setBfActiveHour] = useState("08");
  const [bfMode, setBfMode] = useState<"standard" | "custom">("standard");
  const [bfSelectedByCat, setBfSelectedByCat] = useState<Record<string, string[]>>({
    cafe: ["Café com leite"],
    bebidas: ["Suco de laranja"],
    paes: ["Pão francês", "Pão de queijo"],
    acomp: ["Queijo mussarela", "Presunto", "Ovos mexidos"],
    comp: ["Manteiga"],
    doces: ["Bolo do dia"],
    frutas: ["Salada de frutas"]
  });

  // Frigobar
  const [minibarTab, setMinibarTab] = useState<"statement" | "menu" | "invoice">("menu");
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
        params.set("section", section);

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
              setSection("home");
              toast({
                title: "Privacidade Concluída",
                description: "Sessões de aplicativos e dados temporários limpos para o próximo hóspede."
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
        // Mantém estado local em caso de oscilação momentânea
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [previewFlat, isPlaying, section, buildAuthHeaders, toast]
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
    if (tvData.minibar?.pendingBalance > 0) {
      setMinibarTab((prev) => (prev === "menu" ? "statement" : prev));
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

  const playWarmChord = useCallback(
    (freqs: number[]) => {
      try {
        const AudioCtx =
          window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtx) return;
        if (!audioCtxRef.current) {
          audioCtxRef.current = new AudioCtx();
        }
        const ctx = audioCtxRef.current;
        if (ctx.state === "suspended") {
          ctx.resume().catch(() => {});
        }
        const now = ctx.currentTime;
        const filter = ctx.createBiquadFilter();
        filter.type = "lowpass";
        filter.frequency.setValueAtTime(680, now);
        filter.connect(ctx.destination);

        const maxGain = Math.max(0.002, (volume / 100) * 0.035);

        freqs.forEach((freq, idx) => {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = idx === 0 ? "sine" : "triangle";
          osc.frequency.setValueAtTime(freq, now);

          gain.gain.setValueAtTime(0.0001, now);
          gain.gain.exponentialRampToValueAtTime(maxGain / freqs.length, now + 0.8);
          gain.gain.exponentialRampToValueAtTime(0.0001, now + 3.9);

          osc.connect(gain);
          gain.connect(filter);
          osc.start(now);
          osc.stop(now + 4.0);
        });
      } catch {}
    },
    [volume]
  );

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
    const prog = SYNTH_CHORD_PROGRESSIONS[currentTrack?.synthPreset || "bossa"] || SYNTH_CHORD_PROGRESSIONS.bossa;
    let stepIdx = 0;
    playWarmChord(prog[0]);
    synthTimerRef.current = window.setInterval(() => {
      stepIdx = (stepIdx + 1) % prog.length;
      playWarmChord(prog[stepIdx]);
    }, 4000);

    return () => stopSynth();
  }, [isPlaying, currentTrack, cachedAudioUrls, volume, playWarmChord, stopSynth]);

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
        container.querySelector<HTMLElement>('[data-tv-autofocus="true"]:not([disabled])') ||
        container.querySelector<HTMLElement>('[data-tv-focusable="true"]:not([disabled])');
      if (preferred) {
        setRovingFocus(preferred);
      }
    }, 60);
    return () => window.clearTimeout(timer);
  }, [section, minibarTab, requiresPairing, loading, setRovingFocus]);

  const handleSpatialKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey) return;

    const rawTarget = (e.nativeEvent.composedPath?.()[0] || e.target) as HTMLElement | null;
    const isEditableTarget = Boolean(
      rawTarget?.matches?.(':read-write, select, input[type="range"], [role="slider"]')
    );

    if (e.key === "Escape" || e.key === "BrowserBack" || (e.key === "Backspace" && !isEditableTarget)) {
      if (launchedAppModal) {
        e.preventDefault();
        setLaunchedAppModal(null);
        return;
      }
      if (section !== "home") {
        e.preventDefault();
        setSection("home");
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

  // Simulação automática de Diária Extra
  useEffect(() => {
    if (section !== "extend" || !tvData?.stayExtension?.eligible) return;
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
  }, [section, extraNightsCount, tvData?.stayExtension?.eligible, previewFlat, buildAuthHeaders]);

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

  // Agrupamento de horários do café da manhã por hora (05h, 06h, 07h, 08h, 09h)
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
        setSection("home");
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
        setIsPlaying(false);
        window.AndroidTVBridge?.clearStreamingSessions?.();
        toast({
          title: "Check-out Confirmado! Boa Viagem!",
          description:
            "Avisamos nossa recepção e governança. Caso haja consumo de frigobar, enviaremos o link no WhatsApp após a conferência."
        });
        setSection("home");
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

  // Foco D-Pad estilo Hotel Boutique Editorial (anel duplo Azul Petróleo + Bronze Champagne)
  const boutiqueFocus =
    "outline-none transition-all duration-150 focus-visible:border-[#0F3D4C] focus-visible:ring-[3.5px] focus-visible:ring-[#C5A059]/55 focus-visible:-translate-y-0.5 focus-visible:shadow-[0_12px_30px_rgba(15,61,76,0.16)] focus:border-[#0F3D4C] focus:ring-[3.5px] focus:ring-[#C5A059]/55";

  // ── 1. TELA DE PAREAMENTO DE 6 DÍGITOS (ESTÉTICA HOTEL BOUTIQUE) ─────────
  if (requiresPairing) {
    const formattedCode = pairInfo?.pairCode
      ? `${pairInfo.pairCode.slice(0, 3)} ${pairInfo.pairCode.slice(3)}`
      : "••• •••";

    return (
      <div
        ref={tvContainerRef}
        role="grid"
        aria-label="Pareamento CorpFlats TV"
        onKeyDown={handleSpatialKeyDown}
        className="min-h-screen bg-[#FAF7F2] text-[#1E293B] flex flex-col select-none"
      >
        <div className="relative h-64 w-full overflow-hidden">
          <img
            src="/photos/soho/02-flat-integrado-1600w.webp"
            alt="Edifício Soho Residence"
            className="w-full h-full object-cover object-center"
          />
          <div
            className="absolute inset-0"
            style={{
              background:
                "linear-gradient(180deg, rgba(9,30,38,0.40) 0%, rgba(9,30,38,0.68) 55%, rgba(9,30,38,0.90) 100%)"
            }}
          />
          <div className="absolute inset-0 flex flex-col items-center justify-center text-center px-6">
            <div translate="no">
              <CorpFlatsLogo variant="dark" className="h-14" />
            </div>
            <span className="mt-3 inline-flex items-center gap-2 px-3.5 py-1 rounded-full bg-[#091E26]/65 border border-[#C5A059]/50 text-[#E5C98B] text-[10.5px] font-bold uppercase tracking-[0.16em]">
              Configuração Inicial • Xiaomi Google TV
            </span>
          </div>
        </div>

        <div className="max-w-xl w-full mx-auto -mt-10 px-6 pb-12 relative z-10">
          <div className="rounded-[24px] bg-white border border-[#E7E0D5] shadow-[0_18px_48px_rgba(9,30,38,0.08)] p-8 sm:p-10 text-center space-y-5">
            <span className="text-[11px] font-bold uppercase tracking-[0.15em] text-[#8C6D32] block">
              Pareamento Seguro por Apartamento
            </span>
            <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-[#091E26]">
              Vincular TV ao Flat
            </h1>
            <p className="text-sm text-[#5B6673] leading-relaxed max-w-md mx-auto">
              Acesse <span className="font-mono font-semibold text-[#0F3D4C]">corpflats.com.br/tv-admin</span> no seu celular ou computador, selecione o número deste flat e informe o código abaixo:
            </p>

            <div className="py-5 px-8 rounded-2xl bg-[#FAF7F2] border-2 border-[#C5A059]/60 inline-block">
              <span className="font-mono text-5xl sm:text-6xl font-extrabold tracking-[0.18em] text-[#091E26]">
                {formattedCode}
              </span>
            </div>

            <div className="flex items-center justify-center gap-2.5 text-xs font-medium text-[#5B6673]">
              <RefreshCw className="w-4 h-4 animate-spin text-[#C5A059]" />
              <span>Aguardando vínculo automático...</span>
            </div>

            <div className="pt-2">
              <button
                type="button"
                data-tv-focusable="true"
                data-tv-autofocus="true"
                onClick={() => setLocation("/login")}
                className={`px-5 py-2.5 rounded-xl bg-[#FAF7F2] hover:bg-[#F4EFE7] text-xs font-bold text-[#0F3D4C] border border-[#E7E0D5] ${boutiqueFocus}`}
              >
                Acesso Administrativo (Equipe)
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (loading && !tvData) {
    return (
      <div className="min-h-screen bg-[#FAF7F2] text-[#091E26] flex flex-col items-center justify-center gap-4">
        <CorpFlatsIcon className="w-14 h-14 animate-pulse" />
        <p className="text-xs uppercase tracking-[0.18em] text-[#8C6D32] font-bold">
          Preparando sua experiência no Flat...
        </p>
      </div>
    );
  }

  const res = tvData?.reservation;
  const flatNum = tvData?.flatNumber || previewFlat || "313";
  const heroPhotoSrc =
    section === "breakfast"
      ? "/photos/soho/cafe-mesa-quarto-1600w.webp"
      : section === "guide"
        ? "/photos/soho/06-cobertura-jacuzzi-1600w.webp"
        : "/photos/soho/02-flat-integrado-1600w.webp";

  return (
    <div
      ref={tvContainerRef}
      role="grid"
      aria-label={`CorpFlats TV Flat ${flatNum}`}
      onKeyDown={handleSpatialKeyDown}
      className="min-h-screen bg-[#FAF7F2] text-[#1E293B] flex flex-col select-none overflow-x-hidden"
    >
      <audio
        ref={audioElRef}
        onEnded={() => setTrackIndex((i) => i + 1)}
        preload="auto"
        className="hidden"
      />

      {/* Barra Superior do Estúdio de Prévia (apenas para Admin/Dev logado) */}
      {tvData?.accessMode === "staff_preview" && (
        <div className="bg-gradient-to-r from-[#07161D] via-[#091E26] to-[#0D2B36] text-[#F8FAFC] border-b border-[#C5A059]/35 px-5 py-2 flex flex-wrap items-center justify-between gap-3 text-xs z-50">
          <div className="flex items-center gap-2.5">
            <span className="w-2 h-2 rounded-full bg-[#C5A059] shadow-[0_0_0_3px_rgba(197,160,89,0.25)]" />
            <span className="font-bold tracking-wide">
              Prévia Gestor • Navegue com Setas do Controle/Teclado (↑ ↓ ← →), Enter e Esc
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[#CBD5E1] font-medium">Apartamento:</span>
            <select
              value={flatNum}
              onChange={(e) => setPreviewFlat(e.target.value)}
              className="bg-white/10 border border-white/20 rounded-lg px-2.5 py-1 text-white font-bold"
            >
              {(tvData?.allFlats || [flatNum]).map((fn: string) => (
                <option key={fn} value={fn} className="text-[#091E26]">
                  Flat {fn}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => setLocation("/tv-admin")}
              className="px-3 py-1 rounded-lg bg-[#C5A059]/20 hover:bg-[#C5A059]/30 border border-[#C5A059]/50 text-[#E5C98B] font-bold inline-flex items-center gap-1.5 transition-colors"
            >
              <Settings className="w-3.5 h-3.5" />
              <span>Central das 19 TVs</span>
            </button>
          </div>
        </div>
      )}

      {/* Navbar Translúcida Hotel Boutique */}
      <header className="sticky top-0 z-40 bg-white/92 backdrop-blur-md border-b border-[#E7E0D5] px-6 lg:px-10 py-3">
        <div className="max-w-[1440px] mx-auto flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <CorpFlatsIcon className="w-10 h-10 shrink-0" />
            <div className="flex items-center gap-3" translate="no">
              <CorpFlatsWordmark className="text-[#0F3D4C] text-lg sm:text-xl" />
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-[#091E26] text-[#E5C98B] border border-[#C5A059]/45 text-xs font-bold">
                Flat {flatNum}
              </span>
            </div>
            <span className="hidden xl:inline text-xs text-[#5B6673] font-medium border-l border-[#E7E0D5] pl-3">
              Edifício Soho Residence Service
            </span>
          </div>

          {/* Mini Player Boutique da Música Ambiente */}
          <div className="flex items-center gap-2 bg-[#FAF7F2] border border-[#E7E0D5] rounded-2xl px-3.5 py-1.5 shadow-2xs">
            <div
              className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 border ${
                isPlaying
                  ? "bg-[#091E26] text-[#E5C98B] border-[#C5A059]/50"
                  : "bg-[#F4EFE7] text-[#5B6673] border-[#E7E0D5]"
              }`}
            >
              <Music className={`w-4 h-4 ${isPlaying ? "animate-pulse" : ""}`} />
            </div>
            <div className="max-w-[180px] pr-1">
              <p className="text-xs font-extrabold text-[#091E26] truncate leading-tight">
                {currentTrack.title}
              </p>
              <p className="text-[10.5px] text-[#5B6673] truncate">
                {isPlaying ? `Ambiente • Volume ${volume}%` : "Trilha Sonora Pausada"}
              </p>
            </div>
            <button
              type="button"
              data-tv-focusable="true"
              aria-label={isPlaying ? "Pausar música ambiente" : "Tocar música ambiente"}
              onClick={() => {
                const next = !isPlaying;
                setIsPlaying(next);
                recordGuestInteraction(!next);
              }}
              className={`p-2 rounded-xl bg-white border border-[#E7E0D5] text-[#0F3D4C] hover:border-[#C5A059] ${boutiqueFocus}`}
            >
              {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            </button>
            <button
              type="button"
              data-tv-focusable="true"
              aria-label="Próxima faixa"
              onClick={() => {
                setTrackIndex((i) => i + 1);
                if (!isPlaying) setIsPlaying(true);
                recordGuestInteraction(false);
              }}
              className={`p-2 rounded-xl bg-white border border-[#E7E0D5] text-[#5B6673] hover:text-[#091E26] hover:border-[#C5A059] ${boutiqueFocus}`}
            >
              <SkipForward className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              data-tv-focusable="true"
              aria-label="Ajustar volume"
              onClick={() => {
                setVolume((v) => (v <= 0 ? 25 : v >= 50 ? 0 : v + 15));
                recordGuestInteraction(false);
              }}
              className={`p-2 rounded-xl bg-white border border-[#E7E0D5] text-[#5B6673] hover:text-[#091E26] hover:border-[#C5A059] ${boutiqueFocus}`}
            >
              {volume === 0 ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
            </button>
          </div>

          {/* Clima Ao Vivo + Relógio & Data */}
          <div className="flex items-center gap-3">
            <CorpFlatsWeatherWidget variant="tv" />
            <div className="text-right">
              <p className="text-2xl font-extrabold tracking-tight text-[#091E26] font-mono leading-none">
                {clockStr || tvData?.serverTime?.time || "14:00"}
              </p>
              <p className="text-[11px] text-[#8C6D32] font-bold uppercase tracking-wider mt-0.5">
                {tvData?.serverTime?.dateBr || "Campos • RJ"}
              </p>
            </div>
          </div>
        </div>
      </header>

      {/* Hero Cinematográfico Editorial com Fotografia Real do Soho */}
      <section className="relative min-h-[210px] lg:min-h-[245px] flex items-end overflow-hidden px-6 lg:px-10 pt-7 pb-12">
        <img
          src={heroPhotoSrc}
          alt="CorpFlats Edifício Soho Residence"
          className="absolute inset-0 w-full h-full object-cover object-[center_58%]"
        />
        <div
          className="absolute inset-0"
          style={{
            background:
              "linear-gradient(180deg, rgba(9,30,38,0.32) 0%, rgba(9,30,38,0.60) 48%, rgba(9,30,38,0.88) 100%)"
          }}
        />

        <div className="relative z-10 max-w-[1440px] w-full mx-auto flex flex-col lg:flex-row lg:items-end justify-between gap-5">
          <div className="space-y-2 text-white max-w-3xl">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-2 px-3.5 py-1 rounded-full bg-[#091E26]/65 border border-[#C5A059]/50 backdrop-blur-md text-[10.5px] font-bold uppercase tracking-[0.16em] text-[#E5C98B]">
                <Sparkles className="w-3 h-3 text-[#C5A059]" />
                {res ? "Hospitalidade Executiva • Sua Estadia" : "Bem-Vindo ao Edifício Soho Residence"}
              </span>
              {res?.isB2b && (
                <span className="inline-flex items-center px-3 py-1 rounded-full bg-[#C5A059]/25 border border-[#E5C98B]/50 backdrop-blur-md text-[10.5px] font-bold text-[#E5C98B]">
                  Corporativo B2B {res.companyName ? `• ${res.companyName}` : ""}
                </span>
              )}
              {tvData?.dnd?.active && (
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-red-600/85 text-white text-[10.5px] font-bold">
                  <BellOff className="w-3 h-3" />
                  Não Perturbe Ativo
                </span>
              )}
            </div>

            <h1 className="text-3xl sm:text-4xl font-extrabold tracking-[-0.025em] leading-tight drop-shadow-md">
              {res
                ? `Olá, ${res.firstName}! Bem-vindo ao seu Flat ${flatNum}.`
                : `Bem-vindo ao CorpFlats — Flat ${flatNum}`}
            </h1>

            <p className="text-xs sm:text-sm text-white/90 flex flex-wrap items-center gap-2 font-medium">
              {res ? (
                <>
                  <span>
                    Entrada: <strong>{res.checkinDateBr}</strong>
                  </span>
                  <span className="text-[#E5C98B]">•</span>
                  <span>
                    Saída prevista:{" "}
                    <strong>
                      {res.checkoutDateBr} até as {res.checkoutTime}
                    </strong>
                  </span>
                  <span className="text-[#E5C98B]">•</span>
                  <span>
                    Reserva <span className="font-mono text-[#E5C98B] font-bold">{res.code}</span>
                  </span>
                </>
              ) : (
                <span>Use as setas do controle remoto para acessar o Wi-Fi, canais ao vivo e seus streamings favoritos.</span>
              )}
            </p>
          </div>

          {/* Card Flutuante de Wi-Fi Rápido no Hero */}
          <button
            type="button"
            data-tv-focusable="true"
            onClick={() => setSection("wifi")}
            className={`flex items-center gap-3.5 bg-white/95 backdrop-blur-md border border-[#E7E0D5] rounded-2xl p-2.5 pr-4 text-left shrink-0 shadow-lg ${boutiqueFocus}`}
          >
            <img
              src={buildQrImageUrl(tvData?.wifi?.qrPayload || "https://corpflats.com.br", 104)}
              alt="QR Code Wi-Fi"
              className="w-16 h-16 rounded-xl bg-white border border-[#E7E0D5] p-1 shrink-0"
            />
            <div className="space-y-0.5">
              <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#8C6D32] flex items-center gap-1">
                <Wifi className="w-3 h-3 text-[#0F3D4C]" />
                Wi-Fi do Apartamento
              </span>
              <p className="text-sm font-extrabold text-[#091E26] leading-tight">{tvData?.wifi?.ssid}</p>
              <p className="text-xs font-mono font-semibold text-[#5B6673]">Senha: {tvData?.wifi?.password}</p>
            </div>
          </button>
        </div>
      </section>

      {/* Container Principal Boutique Sobreposto (-mt-7) */}
      <main className="flex-1 max-w-[1440px] w-full mx-auto -mt-7 px-6 lg:px-10 pb-8 relative z-20 space-y-5">
        {/* Banners de Alerta Ativo (Pré-Reserva de Extensão ou Reassinatura FNRH) */}
        {section === "home" && activeHold && (
          <button
            type="button"
            data-tv-focusable="true"
            onClick={() => setSection("extend")}
            className={`w-full rounded-2xl bg-white border-2 border-[#C5A059] p-4 shadow-md flex items-center justify-between gap-4 text-left ${boutiqueFocus}`}
          >
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-[#C5A059]/20 text-[#8C6D32] flex items-center justify-center shrink-0">
                <Clock className="w-5 h-5" />
              </div>
              <div>
                <p className="text-sm font-extrabold text-[#091E26]">
                  Pré-Reserva de +{activeHold.extraNights} diária(s) extra(s) aguardando pagamento PIX
                </p>
                <p className="text-xs text-[#5B6673]">
                  Clique aqui com o controle remoto para visualizar o QR Code PIX e o cronômetro na tela.
                </p>
              </div>
            </div>
            <span className="px-3.5 py-1.5 rounded-xl bg-[#0F3D4C] text-white text-xs font-bold shrink-0">
              Abrir QR Code PIX
            </span>
          </button>
        )}

        {section !== "home" && (
          <div className="pt-2">
            <button
              type="button"
              data-tv-focusable="true"
              onClick={() => setSection("home")}
              className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white border border-[#E7E0D5] text-[#0F3D4C] text-xs font-extrabold shadow-xs ${boutiqueFocus}`}
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Voltar ao Menu Principal (Tecla Voltar)</span>
            </button>
          </div>
        )}

        {/* ════════════════════════════════════════════════════════════════════ */}
        {/* TELA INICIAL (HOME HOTEL BOUTIQUE EDITORIAL)                        */}
        {/* ════════════════════════════════════════════════════════════════════ */}
        {section === "home" && (
          <div className="space-y-5">
            {res && (
              <div className="rounded-[24px] bg-white border border-[#E7E0D5] shadow-[0_6px_26px_rgba(9,30,38,0.05)] p-5 sm:p-6 space-y-4">
                <div className="flex items-center justify-between gap-3 border-b border-[#EFEAE2] pb-3.5">
                  <div className="flex items-center gap-3">
                    <div className="w-9 h-9 rounded-xl bg-[#FAF7F2] border border-[#C5A059]/40 text-[#0F3D4C] flex items-center justify-center">
                      <Sparkles className="w-4 h-4" />
                    </div>
                    <div>
                      <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#8C6D32] block">
                        Room Service & Autoatendimento
                      </span>
                      <h2 className="text-base sm:text-lg font-extrabold text-[#091E26] tracking-tight">
                        Experiência da Sua Estadia
                      </h2>
                    </div>
                  </div>
                  <span className="hidden sm:inline-flex items-center px-3 py-1 rounded-full bg-[#F4EFE7] border border-[#E7E0D5] text-[11px] font-bold text-[#0F3D4C]">
                    Use as setas do controle e pressione OK
                  </span>
                </div>

                {/* Linha Editorial Superior: 3 Cards Fotográficos de Destaque + 4 Cards Executivos */}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  {/* Card 1: Café da Manhã com Foto Real da Mesa no Soho */}
                  <button
                    type="button"
                    data-tv-focusable="true"
                    data-tv-autofocus="true"
                    onClick={() => setSection("breakfast")}
                    className={`group rounded-[20px] border-[1.5px] border-[#E7E0D5] bg-white overflow-hidden text-left flex flex-col ${boutiqueFocus}`}
                  >
                    <div className="relative aspect-[16/8.5] bg-[#EAE4DA] overflow-hidden w-full">
                      <BreakfastStandardPicture
                        sizes="(max-width: 768px) 92vw, 420px"
                        className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                      />
                      <div
                        className="absolute inset-0"
                        style={{
                          background:
                            "linear-gradient(180deg, rgba(9,30,38,0.08) 0%, rgba(9,30,38,0) 50%, rgba(9,30,38,0.45) 100%)"
                        }}
                      />
                      <span className="absolute top-2.5 left-2.5 px-2.5 py-1 rounded-full bg-gradient-to-r from-[#C5A059] to-[#E5C98B] text-[#091E26] text-[10px] font-extrabold uppercase tracking-wider shadow">
                        {tvData?.breakfast?.existingOrder
                          ? `Agendado ${tvData.breakfast.existingOrder.deliveryTime || ""}`
                          : "Café no Flat"}
                      </span>
                    </div>
                    <div className="p-4 flex-1 flex flex-col justify-between gap-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-extrabold text-[15px] text-[#091E26]">Café da Manhã no Quarto</span>
                        <Coffee className="w-4 h-4 text-[#0F3D4C] shrink-0" />
                      </div>
                      <p className="text-xs text-[#5B6673] leading-relaxed">
                        {tvData?.breakfast?.included
                          ? `Escolha a cesta completa ou monte seus itens para ${tvData.breakfast.targetDateBr}.`
                          : "Consulte informações sobre o serviço matinal."}
                      </p>
                    </div>
                  </button>

                  {/* Card 2: Frigobar & Preferências de Nota Fiscal */}
                  <button
                    type="button"
                    data-tv-focusable="true"
                    onClick={() => setSection("minibar")}
                    className={`group rounded-[20px] border-[1.5px] border-[#E7E0D5] bg-white overflow-hidden text-left flex flex-col ${boutiqueFocus}`}
                  >
                    <div className="relative aspect-[16/8.5] bg-gradient-to-b from-[#F4EFE7] to-[#FAF7F2] p-3 grid grid-cols-4 gap-2 items-center">
                      {["agua_mineral_garrafa", "refrigerante", "cerveja_long_neck", "chocolate_kinder_bueno"].map(
                        (base) => (
                          <div
                            key={base}
                            className="aspect-square rounded-xl bg-white border border-[#E7E0D5] p-1.5 flex items-center justify-center overflow-hidden shadow-2xs"
                          >
                            <img
                              src={`/images/frigobar/${base}-160w.webp`}
                              alt={base}
                              loading="lazy"
                              className="w-full h-full object-contain"
                            />
                          </div>
                        )
                      )}
                      <span className="absolute top-2.5 left-2.5 px-2.5 py-1 rounded-full bg-[#091E26] text-[#E5C98B] border border-[#C5A059]/40 text-[10px] font-bold uppercase tracking-wider">
                        {tvData?.minibar?.pendingBalance > 0
                          ? `Consumo: ${formatBRL(tvData.minibar.pendingBalance)}`
                          : "Cardápio & NF"}
                      </span>
                    </div>
                    <div className="p-4 flex-1 flex flex-col justify-between gap-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-extrabold text-[15px] text-[#091E26]">Frigobar & Nota Fiscal</span>
                        <Refrigerator className="w-4 h-4 text-[#0F3D4C] shrink-0" />
                      </div>
                      <p className="text-xs text-[#5B6673] leading-relaxed">
                        Consulte preços, acompanhe itens lançados e configure sua Nota Fiscal para o pós-check-out.
                      </p>
                    </div>
                  </button>

                  {/* Card 3: Cobertura Soho & Guia Local */}
                  <button
                    type="button"
                    data-tv-focusable="true"
                    onClick={() => setSection("guide")}
                    className={`group rounded-[20px] border-[1.5px] border-[#E7E0D5] bg-white overflow-hidden text-left flex flex-col ${boutiqueFocus}`}
                  >
                    <div className="relative aspect-[16/8.5] bg-[#EAE4DA] overflow-hidden w-full">
                      <img
                        src="/photos/soho/06-cobertura-jacuzzi-640w.webp"
                        alt="Cobertura Soho Residence"
                        loading="lazy"
                        className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                      />
                      <span className="absolute top-2.5 left-2.5 px-2.5 py-1 rounded-full bg-[#091E26]/80 backdrop-blur-sm text-[#E5C98B] border border-[#C5A059]/40 text-[10px] font-bold uppercase tracking-wider">
                        06h às 22h
                      </span>
                    </div>
                    <div className="p-4 flex-1 flex flex-col justify-between gap-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-extrabold text-[15px] text-[#091E26]">Lazer Soho & Guia Local</span>
                        <Compass className="w-4 h-4 text-[#0F3D4C] shrink-0" />
                      </div>
                      <p className="text-xs text-[#5B6673] leading-relaxed">
                        Academia, jacuzzi, saunas na cobertura e curadoria gastronômica próxima.
                      </p>
                    </div>
                  </button>
                </div>

                {/* Segunda Linha de Controles Rápidos da Estadia */}
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5 pt-1">
                  <button
                    type="button"
                    data-tv-focusable="true"
                    onClick={() => setSection("dnd")}
                    className={`rounded-2xl border-[1.5px] p-4 text-left flex items-start gap-3.5 ${
                      tvData?.dnd?.active
                        ? "bg-red-50 border-red-300"
                        : "bg-[#FAF7F2] border-[#E7E0D5] hover:bg-white"
                    } ${boutiqueFocus}`}
                  >
                    <div
                      className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 border ${
                        tvData?.dnd?.active
                          ? "bg-red-600 text-white border-red-700"
                          : "bg-white text-[#0F3D4C] border-[#C5A059]/40"
                      }`}
                    >
                      {tvData?.dnd?.active ? <BellOff className="w-5 h-5" /> : <Bell className="w-5 h-5" />}
                    </div>
                    <div>
                      <span className="font-extrabold text-sm text-[#091E26] block leading-snug">
                        Não Perturbe
                      </span>
                      <span className="text-xs text-[#5B6673] mt-0.5 block">
                        {tvData?.dnd?.active
                          ? "Ativado no momento"
                          : tvData?.dnd?.available
                            ? tvData?.dnd?.scope === "b2b_all"
                              ? "Governança e frigobar"
                              : tvData?.dnd?.scope === "breakfast_and_minibar"
                                ? "Louça do café e frigobar"
                                : "Reposição do frigobar"
                            : "Estadia de 1 diária"}
                      </span>
                    </div>
                  </button>

                  <button
                    type="button"
                    data-tv-focusable="true"
                    onClick={() => setSection("nfse")}
                    className={`rounded-2xl border-[1.5px] border-[#E7E0D5] bg-[#FAF7F2] hover:bg-white p-4 text-left flex items-start gap-3.5 ${boutiqueFocus}`}
                  >
                    <div className="w-10 h-10 rounded-xl bg-white border border-[#C5A059]/40 text-[#0F3D4C] flex items-center justify-center shrink-0">
                      <FileText className="w-5 h-5" />
                    </div>
                    <div>
                      <span className="font-extrabold text-sm text-[#091E26] block leading-snug">
                        Nota Fiscal (NFS-e)
                      </span>
                      <span className="text-xs text-[#5B6673] mt-0.5 block">
                        {tvData?.nfse?.emittedInvoice
                          ? "Nota já emitida"
                          : tvData?.nfse?.autoEmitScheduled
                            ? "Emissão agendada"
                            : "Conferir CPF/CNPJ"}
                      </span>
                    </div>
                  </button>

                  <button
                    type="button"
                    data-tv-focusable="true"
                    onClick={() => setSection("extend")}
                    className={`rounded-2xl border-[1.5px] border-[#E7E0D5] bg-[#FAF7F2] hover:bg-white p-4 text-left flex items-start gap-3.5 ${boutiqueFocus}`}
                  >
                    <div className="w-10 h-10 rounded-xl bg-white border border-[#C5A059]/40 text-[#0F3D4C] flex items-center justify-center shrink-0">
                      <CalendarPlus className="w-5 h-5" />
                    </div>
                    <div>
                      <span className="font-extrabold text-sm text-[#091E26] block leading-snug">
                        Diária Extra
                      </span>
                      <span className="text-xs text-[#5B6673] mt-0.5 block">
                        {activeHold ? "Pré-reserva aguardando PIX" : "Estender estadia no flat"}
                      </span>
                    </div>
                  </button>

                  <button
                    type="button"
                    data-tv-focusable="true"
                    onClick={() => setSection("checkout")}
                    className={`rounded-2xl border-[1.5px] border-[#E7E0D5] bg-[#FAF7F2] hover:bg-white p-4 text-left flex items-start gap-3.5 ${boutiqueFocus}`}
                  >
                    <div className="w-10 h-10 rounded-xl bg-[#091E26] border border-[#C5A059]/50 text-[#E5C98B] flex items-center justify-center shrink-0">
                      <LogOut className="w-5 h-5" />
                    </div>
                    <div>
                      <span className="font-extrabold text-sm text-[#091E26] block leading-snug">
                        Check-out Express
                      </span>
                      <span className="text-xs text-[#5B6673] mt-0.5 block">
                        Avisar saída em 1 clique
                      </span>
                    </div>
                  </button>
                </div>
              </div>
            )}

            {/* Card Boutique de Entretenimento: TV Ao Vivo Corporativa + Streamings */}
            <div className="rounded-[24px] bg-white border border-[#E7E0D5] shadow-[0_6px_26px_rgba(9,30,38,0.05)] p-5 sm:p-6 space-y-4">
              <div className="flex items-center justify-between gap-3 border-b border-[#EFEAE2] pb-3.5">
                <div className="flex items-center gap-3">
                  <div className="w-9 h-9 rounded-xl bg-[#091E26] border border-[#C5A059]/50 text-[#E5C98B] flex items-center justify-center">
                    <Tv className="w-4 h-4" />
                  </div>
                  <div>
                    <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#8C6D32] block">
                      Cinema & Canais Ao Vivo em 4K
                    </span>
                    <h2 className="text-base sm:text-lg font-extrabold text-[#091E26] tracking-tight">
                      TV por Assinatura & Streamings
                    </h2>
                  </div>
                </div>
                <span className="hidden md:inline text-xs text-[#5B6673]">
                  Seus logins são desconectados automaticamente no check-out por privacidade
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
                {tvData?.entertainment?.iptvProvider?.enabled && (
                  <button
                    type="button"
                    data-tv-focusable="true"
                    data-tv-autofocus={!res ? "true" : undefined}
                    onClick={() => handleLaunchStreamingApp(tvData.entertainment.iptvProvider)}
                    className={`rounded-2xl bg-gradient-to-br from-[#091E26] via-[#0F3D4C] to-[#091E26] border-[1.5px] border-[#C5A059] p-4 text-left flex flex-col justify-between min-h-[112px] text-white ${boutiqueFocus}`}
                  >
                    <div className="flex items-center justify-between">
                      <Tv className="w-6 h-6 text-[#E5C98B]" />
                      <span className="text-[9.5px] font-extrabold uppercase tracking-wider px-2 py-0.5 rounded-full bg-gradient-to-r from-[#C5A059] to-[#E5C98B] text-[#091E26]">
                        Ao Vivo
                      </span>
                    </div>
                    <div>
                      <p className="font-extrabold text-sm leading-tight">
                        {tvData.entertainment.iptvProvider.name}
                      </p>
                      <p className="text-[11px] text-[#E5C98B] mt-0.5 truncate">Canais Fechados HD</p>
                    </div>
                  </button>
                )}

                {(tvData?.entertainment?.streamingApps || []).map((appItem: any) => (
                  <button
                    key={appItem.id}
                    type="button"
                    data-tv-focusable="true"
                    onClick={() => handleLaunchStreamingApp(appItem)}
                    className={`rounded-2xl bg-[#FAF7F2] hover:bg-white border-[1.5px] border-[#E7E0D5] p-4 text-left flex flex-col justify-between min-h-[112px] ${boutiqueFocus}`}
                  >
                    <div
                      className="w-9 h-9 rounded-xl flex items-center justify-center font-extrabold text-white text-xs shadow-xs"
                      style={{ backgroundColor: appItem.accentHex || "#0F3D4C" }}
                    >
                      {appItem.name.slice(0, 2).toUpperCase()}
                    </div>
                    <div>
                      <p className="font-extrabold text-sm text-[#091E26]">{appItem.name}</p>
                      <p className="text-[11px] text-[#5B6673] truncate">{appItem.subtitle}</p>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* ════════════════════════════════════════════════════════════════════ */}
        {/* SEÇÃO: CAFÉ DA MANHÃ BOUTIQUE (COM AS 23 FOTOS PADRONIZADAS!)       */}
        {/* ════════════════════════════════════════════════════════════════════ */}
        {section === "breakfast" && (
          <div className="rounded-[24px] bg-white border border-[#E7E0D5] shadow-[0_10px_36px_rgba(9,30,38,0.06)] p-6 sm:p-8 space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#EFEAE2] pb-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-[#FAF7F2] border border-[#C5A059]/40 text-[#0F3D4C] flex items-center justify-center">
                  <Coffee className="w-5 h-5" />
                </div>
                <div>
                  <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#8C6D32] block">
                    Room Service Matinal • Edifício Soho
                  </span>
                  <h2 className="text-xl sm:text-2xl font-extrabold text-[#091E26]">
                    Café da Manhã para {tvData?.breakfast?.targetDateBr}
                  </h2>
                </div>
              </div>
              {tvData?.breakfast?.existingOrder && (
                <span className="px-3.5 py-1.5 rounded-full bg-[#0F3D4C] text-white text-xs font-bold">
                  Pedido já agendado às {tvData.breakfast.existingOrder.deliveryTime}
                </span>
              )}
            </div>

            {!tvData?.breakfast?.included ? (
              <div className="rounded-2xl bg-[#FAF7F2] border border-[#E7E0D5] p-6 space-y-2">
                <p className="font-extrabold text-[#091E26]">Reserva contratada sem café da manhã incluso</p>
                <p className="text-sm text-[#5B6673]">
                  Caso deseje incluir o café da manhã avulso na sua estadia, fale com nossa recepção 24h pelo WhatsApp {(tvData?.hotel?.whatsappDisplay || "(22) 99712-4021")}.
                </p>
              </div>
            ) : !tvData?.breakfast?.eligibleForTargetDate ? (
              <div className="rounded-2xl bg-[#FAF7F2] border border-[#E7E0D5] p-6 text-sm text-[#5B6673]">
                Não há nova manhã elegível para agendamento nesta reserva (verifique a data de saída).
              </div>
            ) : (
              <div className="space-y-6">
                {/* 1. Escolha entre Café Padrão (com foto real) vs Montar / Personalizar (com mosaico 4 fotos) */}
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                  <button
                    type="button"
                    data-tv-focusable="true"
                    data-tv-autofocus="true"
                    onClick={() => setBfMode("standard")}
                    className={`lg:col-span-7 relative rounded-[20px] border-[1.5px] overflow-hidden text-left flex flex-col ${
                      bfMode === "standard"
                        ? "border-[#0F3D4C] ring-[3px] ring-[#C5A059]/35 bg-white shadow-md"
                        : "border-[#E7E0D5] bg-white"
                    } ${boutiqueFocus}`}
                  >
                    <div className="relative aspect-[16/8] w-full bg-[#EAE4DA] overflow-hidden">
                      <BreakfastStandardPicture className="w-full h-full object-cover" />
                      <span className="absolute top-3 left-3 px-3 py-1 rounded-full bg-gradient-to-r from-[#C5A059] to-[#E5C98B] text-[#091E26] text-[10px] font-extrabold uppercase tracking-wider shadow">
                        Recomendado • Mais Prático
                      </span>
                      {bfMode === "standard" && (
                        <span className="absolute top-3 right-3 w-7 h-7 rounded-full bg-[#0F3D4C] border-2 border-[#E5C98B] text-[#E5C98B] flex items-center justify-center shadow">
                          <Check className="w-4 h-4 stroke-[3]" />
                        </span>
                      )}
                    </div>
                    <div className="p-4 space-y-1">
                      <p className="font-extrabold text-base text-[#091E26]">Café Padrão Completo CorpFlats</p>
                      <p className="text-xs text-[#5B6673] leading-relaxed">
                        Café e leite quentinhos, suco natural, pão francês e pão de queijo na cestinha, frios selecionados, manteiga, fatia de bolo caseiro e fruta fresca do dia.
                      </p>
                    </div>
                  </button>

                  <button
                    type="button"
                    data-tv-focusable="true"
                    onClick={() => setBfMode("custom")}
                    className={`lg:col-span-5 relative rounded-[20px] border-[1.5px] overflow-hidden text-left flex flex-col justify-between ${
                      bfMode === "custom"
                        ? "border-[#0F3D4C] ring-[3px] ring-[#C5A059]/35 bg-white shadow-md"
                        : "border-[#E7E0D5] bg-white"
                    } ${boutiqueFocus}`}
                  >
                    <div className="grid grid-cols-4 gap-1.5 p-3 bg-gradient-to-b from-[#F4EFE7] to-white">
                      {BREAKFAST_CUSTOM_MOSAIC_SLUGS.map((slug) => (
                        <div
                          key={slug}
                          className="aspect-[4/3] rounded-xl overflow-hidden border border-[#C5A059]/30 bg-[#F3EDE3]"
                        >
                          <BreakfastItemPicture slug={slug} alt={slug} className="w-full h-full object-cover" />
                        </div>
                      ))}
                    </div>
                    <div className="p-4 space-y-1.5 flex-1 flex flex-col justify-center">
                      <div className="flex items-center justify-between">
                        <span className="px-2.5 py-0.5 rounded-full bg-[#F4EFE7] border border-[#E7E0D5] text-[10px] font-bold text-[#0F3D4C]">
                          Cardápio Fotográfico • 23 Opções
                        </span>
                        {bfMode === "custom" && (
                          <span className="w-6 h-6 rounded-full bg-[#0F3D4C] border-2 border-[#E5C98B] text-[#E5C98B] flex items-center justify-center">
                            <Check className="w-3.5 h-3.5 stroke-[3]" />
                          </span>
                        )}
                      </div>
                      <p className="font-extrabold text-base text-[#091E26]">Montar / Personalizar Minha Cesta</p>
                      <p className="text-xs text-[#5B6673] leading-relaxed">
                        Escolha exatamente suas bebidas, pães, ovos mexidos, frios, bolo e frutas favoritas pelo controle remoto.
                      </p>
                    </div>
                  </button>
                </div>

                {/* 2. Grade Editorial Fotográfica dos 23 Itens quando Personalizar está ativo */}
                {bfMode === "custom" && (
                  <div className="space-y-6 pt-2 border-t border-[#EFEAE2]">
                    {ALL_EDITORIAL_BREAKFAST_CATEGORIES.map((cat) => {
                      const picked = bfSelectedByCat[cat.id] || [];
                      const isFull = cat.maxPick > 1 && picked.length >= cat.maxPick;
                      return (
                        <div key={cat.id} className="space-y-3">
                          <div className="flex items-center justify-between">
                            <h3 className="text-sm font-extrabold text-[#091E26]">{cat.title}</h3>
                            <span
                              className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${
                                isFull
                                  ? "bg-[#0F3D4C] text-[#E5C98B] border-[#0F3D4C]"
                                  : "bg-[#FAF7F2] text-[#0F3D4C] border-[#C5A059]/40"
                              }`}
                            >
                              {cat.rule} ({picked.length}/{cat.maxPick})
                            </span>
                          </div>
                          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
                            {cat.items.map((item) => {
                              const selected = picked.includes(item.value);
                              const dimmed = isFull && !selected;
                              return (
                                <button
                                  key={item.value}
                                  type="button"
                                  data-tv-focusable="true"
                                  onClick={() => toggleBfFoodItem(cat.id, cat.maxPick, item.value)}
                                  className={`group relative flex flex-col overflow-hidden rounded-2xl border-[1.5px] bg-white text-left ${
                                    selected
                                      ? "border-[#0F3D4C] ring-[2.5px] ring-[#C5A059]/40 shadow-sm"
                                      : "border-[#E7E0D5]"
                                  } ${dimmed ? "opacity-55" : ""} ${boutiqueFocus}`}
                                >
                                  <div className="relative w-full aspect-[4/3] bg-[#F3EDE3] overflow-hidden">
                                    <BreakfastItemPicture
                                      slug={item.slug}
                                      alt={item.value}
                                      className="w-full h-full object-cover"
                                    />
                                    {selected && (
                                      <span className="absolute top-2 right-2 w-6 h-6 rounded-full bg-[#0F3D4C] border-2 border-[#E5C98B] text-[#E5C98B] flex items-center justify-center shadow">
                                        <Check className="w-3.5 h-3.5 stroke-[3]" />
                                      </span>
                                    )}
                                  </div>
                                  <div
                                    className={`px-3 py-2.5 flex-1 ${
                                      selected ? "bg-[#0F3D4C]/[0.04]" : "bg-white"
                                    }`}
                                  >
                                    <p className="font-extrabold text-xs sm:text-[13px] text-[#091E26] leading-snug">
                                      {item.value}
                                    </p>
                                    <p className="text-[11px] text-[#5B6673] mt-0.5">{item.subtitle}</p>
                                  </div>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* 3. Horário de Entrega Agrupado por Faixa de Hora (Sem Scroll Interno) */}
                <div className="rounded-2xl bg-[#FAF7F2] border border-[#E7E0D5] p-5 space-y-3.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-extrabold uppercase tracking-wider text-[#091E26]">
                      Escolha o Horário de Entrega na Porta do Flat
                    </span>
                    <span className="text-xs font-bold text-[#0F3D4C]">Selecionado: {bfTimeSlot}</span>
                  </div>

                  {bfHourGroups.length > 1 && (
                    <div className="flex flex-wrap gap-2 p-1.5 rounded-2xl bg-[#F4EFE7] border border-[#E7E0D5]">
                      {bfHourGroups.map((hh) => {
                        const active = bfActiveHour === hh;
                        return (
                          <button
                            key={hh}
                            type="button"
                            data-tv-focusable="true"
                            onClick={() => setBfActiveHour(hh)}
                            className={`px-4 py-2 rounded-xl text-xs font-extrabold transition-all ${
                              active ? "bg-[#091E26] text-[#E5C98B] shadow-xs" : "text-[#5B6673] hover:bg-white"
                            } ${boutiqueFocus}`}
                          >
                            Faixa das {hh}h
                          </button>
                        );
                      })}
                    </div>
                  )}

                  <div className="grid grid-cols-4 sm:grid-cols-6 lg:grid-cols-8 gap-2">
                    {visibleBfSlots.map((slot) => {
                      const isSel = bfTimeSlot === slot;
                      return (
                        <button
                          key={slot}
                          type="button"
                          data-tv-focusable="true"
                          onClick={() => setBfTimeSlot(slot)}
                          className={`py-2.5 px-2 rounded-xl text-xs font-mono font-extrabold border-[1.5px] ${
                            isSel
                              ? "bg-[#0F3D4C] text-white border-[#0F3D4C] ring-2 ring-[#C5A059]/40"
                              : "bg-white text-[#1E293B] border-[#E7E0D5]"
                          } ${boutiqueFocus}`}
                        >
                          {slot}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Aviso de Recolhimento das Louças (10:00 + guardar no frigobar) */}
                {(() => {
                  const dndActiveForBfTarget = Boolean(
                    tvData?.dnd?.active &&
                    (tvData?.dnd?.mode === "stay" || tvData?.breakfast?.targetDate === tvData?.now?.date)
                  );
                  if (dndActiveForBfTarget) {
                    return (
                      <div className="rounded-2xl bg-rose-50/90 border border-rose-200 px-4 py-3 text-xs text-rose-950 font-medium">
                        <strong>🔕 Modo Não Perturbe ativo:</strong> seu café será entregue normalmente no horário escolhido, mas <strong>as louças não serão recolhidas</strong> enquanto o Não Perturbe estiver ativo.
                      </div>
                    );
                  }
                  return (
                    <div className="rounded-2xl bg-[#0F3D4C]/[0.04] border border-[#C5A059]/45 px-4 py-3 text-xs text-[#1E293B] leading-relaxed">
                      <strong className="text-[#091E26]">Recolhimento das louças (a partir das 10:00):</strong> nossa equipe passa a partir das <strong>10:00 em diante</strong> para recolher as louças do café.{" "}
                      <strong>Caso queira manter algum item no flat para depois, guarde-o dentro do frigobar</strong> para que não seja recolhido.
                    </div>
                  );
                })()}

                {/* Barra Final de Confirmação */}
                <div className="flex flex-wrap items-center justify-between gap-4 pt-2">
                  <p className="text-xs text-[#5B6673]">
                    Para pedidos separados por acompanhante, acesse também no celular:{" "}
                    <span className="font-mono font-bold text-[#0F3D4C]">corpflats.com.br/cafe/{res?.code}</span>
                  </p>
                  <button
                    type="button"
                    data-tv-focusable="true"
                    disabled={busyAction}
                    onClick={handleSubmitBreakfast}
                    className={`px-7 py-3.5 rounded-xl bg-[#0F3D4C] hover:bg-[#091E26] text-white border border-[#C5A059]/50 font-extrabold text-sm shadow-md ${boutiqueFocus}`}
                  >
                    Confirmar Café da Manhã às {bfTimeSlot}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* ════════════════════════════════════════════════════════════════════ */}
        {/* SEÇÃO: FRIGOBAR BOUTIQUE (FOTOS REAIS + AVISO PÓS-CHECKOUT + NF)    */}
        {/* ════════════════════════════════════════════════════════════════════ */}
        {section === "minibar" && (
          <div className="rounded-[24px] bg-white border border-[#E7E0D5] shadow-[0_10px_36px_rgba(9,30,38,0.06)] p-6 sm:p-8 space-y-5">
            {/* Banner Educativo Hotel Boutique sobre Pagamento Pós-Checkout */}
            <div className="rounded-2xl bg-[#0F3D4C]/[0.05] border border-[#C5A059]/55 p-4 flex items-start gap-3.5">
              <div className="w-9 h-9 rounded-xl bg-[#091E26] text-[#E5C98B] flex items-center justify-center shrink-0 mt-0.5">
                <AlertCircle className="w-5 h-5" />
              </div>
              <div className="text-xs sm:text-sm text-[#1E293B] leading-relaxed">
                <strong className="text-[#091E26]">Como funciona o pagamento do frigobar?</strong> O fechamento da conta e a liberação do pagamento (PIX ou Cartão) acontecem{" "}
                <strong>somente após o check-out</strong> e a conferência de saída, com envio automático do link direto no seu WhatsApp. Aqui na TV você consulta o cardápio completo, acompanha seu consumo e já deixa sua opção de Nota Fiscal configurada!
              </div>
            </div>

            {/* Pílulas de Navegação do Frigobar */}
            <div className="flex flex-wrap gap-2.5 border-b border-[#EFEAE2] pb-4">
              {[
                {
                  id: "menu",
                  label: `Cardápio & Preços (${(tvData?.minibar?.catalog || []).length})`
                },
                {
                  id: "statement",
                  label: `Meu Consumo Lançado (${formatBRL(tvData?.minibar?.pendingBalance || 0)})`
                },
                {
                  id: "invoice",
                  label: "Opções de Nota Fiscal"
                }
              ].map((tab, idx) => {
                const active = minibarTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    data-tv-focusable="true"
                    data-tv-autofocus={idx === 0 ? "true" : undefined}
                    onClick={() => setMinibarTab(tab.id as any)}
                    className={`px-4 py-2.5 rounded-full text-xs sm:text-sm font-extrabold border transition-all ${
                      active
                        ? "bg-[#0F3D4C] text-white border-[#0F3D4C] shadow-xs"
                        : "bg-[#FAF7F2] text-[#1E293B] border-[#E7E0D5] hover:bg-white"
                    } ${boutiqueFocus}`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>

            {minibarTab === "menu" && (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3.5">
                {(tvData?.minibar?.catalog || []).map((prod: any) => (
                  <div
                    key={prod.id}
                    tabIndex={-1}
                    data-tv-focusable="true"
                    className={`rounded-2xl bg-white border-[1.5px] border-[#E7E0D5] overflow-hidden flex flex-col justify-between ${boutiqueFocus}`}
                  >
                    <div className="relative aspect-[4/3] bg-[#FAF7F2] p-3 flex items-center justify-center border-b border-[#EFEAE2]">
                      <FrigobarPicture
                        src={prod.imageUrl}
                        alt={prod.name}
                        width={160}
                        height={120}
                        sizes="180px"
                        className="max-h-24 w-auto object-contain"
                      />
                      {prod.isCourtesy && (
                        <span className="absolute top-2 left-2 px-2 py-0.5 rounded-full bg-emerald-700 text-white text-[9.5px] font-bold uppercase tracking-wider">
                          Cortesia 1º Kit
                        </span>
                      )}
                    </div>
                    <div className="p-3 space-y-1">
                      <p className="font-extrabold text-xs sm:text-[13px] text-[#091E26] leading-snug">
                        {prod.name}
                      </p>
                      <p className="font-mono text-sm font-extrabold text-[#0F3D4C]">
                        {prod.isCourtesy ? "Cortesia Boas-Vindas" : formatBRL(prod.price)}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {minibarTab === "statement" && (
              <div className="space-y-3">
                {(tvData?.minibar?.dailyLaunches || []).length === 0 ? (
                  <div className="rounded-2xl bg-[#FAF7F2] border border-[#E7E0D5] p-8 text-center text-sm text-[#5B6673] font-medium">
                    Nenhum item pago foi lançado no seu extrato de frigobar até o momento.
                  </div>
                ) : (
                  (tvData.minibar.dailyLaunches || []).map((group: any) => (
                    <div key={group.dateYmd} className="rounded-2xl bg-[#FAF7F2] border border-[#E7E0D5] p-4">
                      <div className="flex items-center justify-between text-xs font-extrabold text-[#8C6D32] uppercase tracking-wider mb-2.5">
                        <span>Reposição de {group.dateBr}</span>
                        <span className="text-[#091E26]">Subtotal: {formatBRL(group.totalDayAmount)}</span>
                      </div>
                      <div className="divide-y divide-[#E7E0D5]">
                        {(group.items || []).map((it: any, idx: number) => (
                          <div key={idx} className="py-2 flex items-center justify-between text-sm">
                            <span className="font-semibold text-[#091E26]">
                              {it.quantity}x {it.productName}
                            </span>
                            <span className="font-mono font-bold text-[#0F3D4C]">{formatBRL(it.totalPrice)}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}

            {minibarTab === "invoice" && (
              <div className="space-y-5">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <button
                    type="button"
                    data-tv-focusable="true"
                    onClick={() => setMbWantsInvoice(true)}
                    className={`p-4 rounded-2xl border-[1.5px] text-left ${
                      mbWantsInvoice
                        ? "bg-[#0F3D4C]/[0.05] border-[#0F3D4C] ring-2 ring-[#C5A059]/30"
                        : "bg-[#FAF7F2] border-[#E7E0D5]"
                    } ${boutiqueFocus}`}
                  >
                    <p className="font-extrabold text-sm text-[#091E26]">Desejo Nota Fiscal do Frigobar</p>
                    <p className="text-xs text-[#5B6673] mt-1">
                      Sua preferência já ficará marcada quando o link de pagamento for liberado após o check-out.
                    </p>
                  </button>
                  <button
                    type="button"
                    data-tv-focusable="true"
                    onClick={() => setMbWantsInvoice(false)}
                    className={`p-4 rounded-2xl border-[1.5px] text-left ${
                      !mbWantsInvoice
                        ? "bg-[#0F3D4C]/[0.05] border-[#0F3D4C] ring-2 ring-[#C5A059]/30"
                        : "bg-[#FAF7F2] border-[#E7E0D5]"
                    } ${boutiqueFocus}`}
                  >
                    <p className="font-extrabold text-sm text-[#091E26]">Dispensar Nota Fiscal do Frigobar</p>
                    <p className="text-xs text-[#5B6673] mt-1">Receber apenas comprovante digital simples.</p>
                  </button>
                </div>

                {mbWantsInvoice && (
                  <div className="space-y-2.5">
                    <span className="text-xs font-extrabold uppercase tracking-wider text-[#8C6D32] block">
                      Como prefere a descrição na Nota Fiscal do Frigobar?
                    </span>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      {[
                        { id: "detailed", title: "Itens Detalhados", desc: "Discrimina cada produto consumido." },
                        { id: "minibar_consumption", title: "Consumo de Frigobar", desc: "Descrição executiva agrupada." },
                        { id: "water", title: "Água Mineral", desc: "Descrição simplificada corporativa." }
                      ].map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          data-tv-focusable="true"
                          onClick={() => setMbInvoicePref(opt.id as any)}
                          className={`p-4 rounded-2xl border-[1.5px] text-left ${
                            mbInvoicePref === opt.id
                              ? "bg-[#0F3D4C]/[0.05] border-[#0F3D4C] ring-2 ring-[#C5A059]/30"
                              : "bg-[#FAF7F2] border-[#E7E0D5]"
                          } ${boutiqueFocus}`}
                        >
                          <p className="font-extrabold text-sm text-[#091E26]">{opt.title}</p>
                          <p className="text-xs text-[#5B6673] mt-0.5">{opt.desc}</p>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {tvData?.minibar?.canSplitBill && (
                  <div className="space-y-2.5">
                    <span className="text-xs font-extrabold uppercase tracking-wider text-[#8C6D32] block">
                      Divisão entre Hóspedes Cadastrados
                    </span>
                    <div className="grid grid-cols-2 gap-3">
                      <button
                        type="button"
                        data-tv-focusable="true"
                        onClick={() => setMbSplitMode("titular")}
                        className={`p-3.5 rounded-2xl border-[1.5px] text-left font-bold text-sm ${
                          mbSplitMode === "titular"
                            ? "bg-[#0F3D4C]/[0.05] border-[#0F3D4C] text-[#091E26]"
                            : "bg-[#FAF7F2] border-[#E7E0D5] text-[#5B6673]"
                        } ${boutiqueFocus}`}
                      >
                        100% no Hóspede Titular
                      </button>
                      <button
                        type="button"
                        data-tv-focusable="true"
                        onClick={() => setMbSplitMode("half_and_half")}
                        className={`p-3.5 rounded-2xl border-[1.5px] text-left font-bold text-sm ${
                          mbSplitMode === "half_and_half"
                            ? "bg-[#0F3D4C]/[0.05] border-[#0F3D4C] text-[#091E26]"
                            : "bg-[#FAF7F2] border-[#E7E0D5] text-[#5B6673]"
                        } ${boutiqueFocus}`}
                      >
                        Dividir Igualmente (50/50)
                      </button>
                    </div>
                  </div>
                )}

                <div className="flex justify-end pt-2">
                  <button
                    type="button"
                    data-tv-focusable="true"
                    disabled={busyAction}
                    onClick={handleSaveMinibarPrefs}
                    className={`px-6 py-3 rounded-xl bg-[#0F3D4C] hover:bg-[#091E26] text-white font-extrabold text-sm ${boutiqueFocus}`}
                  >
                    Salvar Preferências de Nota Fiscal
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* ════════════════════════════════════════════════════════════════════ */}
        {/* SEÇÃO: NÃO PERTURBE (B2B GOVERNANÇA vs. FRIGOBAR ANSERVE)           */}
        {/* ════════════════════════════════════════════════════════════════════ */}
        {section === "dnd" && (
          <div className="max-w-3xl mx-auto rounded-[24px] bg-white border border-[#E7E0D5] shadow-[0_10px_36px_rgba(9,30,38,0.06)] p-7 sm:p-8 space-y-6">
            <div className="flex items-start gap-4 border-b border-[#EFEAE2] pb-4">
              <div className="w-11 h-11 rounded-2xl bg-[#FAF7F2] border border-[#C5A059]/45 text-[#0F3D4C] flex items-center justify-center shrink-0">
                <BellOff className="w-6 h-6" />
              </div>
              <div>
                <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#8C6D32] block">
                  Privacidade & Conforto no Flat
                </span>
                <h2 className="text-2xl font-extrabold text-[#091E26]">{tvData?.dnd?.title}</h2>
                <p className="text-xs sm:text-sm text-[#5B6673] mt-0.5">{tvData?.dnd?.subtitle}</p>
              </div>
            </div>

            {!tvData?.dnd?.available ? (
              <div className="rounded-2xl bg-[#FAF7F2] border border-[#E7E0D5] p-5 text-sm text-[#5B6673]">
                {tvData?.dnd?.reasonUnavailable}
              </div>
            ) : (
              <>
                <div className="rounded-2xl bg-[#FAF7F2] border border-[#E7E0D5] p-5 flex items-center justify-between gap-4">
                  <div>
                    <span className="text-[10px] font-bold uppercase tracking-widest text-[#8C6D32] block">
                      Status Atual do Quarto
                    </span>
                    <p className="text-base sm:text-lg font-extrabold text-[#091E26] mt-0.5">
                      {tvData?.dnd?.active
                        ? tvData.dnd.mode === "stay"
                          ? "Não Perturbe ativado para toda a estadia"
                          : "Não Perturbe ativado para hoje"
                        : "Desativado (atendimento liberado normalmente)"}
                    </p>
                  </div>
                  <span
                    className={`px-3.5 py-1.5 rounded-full text-xs font-extrabold ${
                      tvData?.dnd?.active
                        ? "bg-red-600 text-white"
                        : "bg-emerald-700/15 text-emerald-800 border border-emerald-700/30"
                    }`}
                  >
                    {tvData?.dnd?.active ? "ATIVO" : "LIBERADO"}
                  </span>
                </div>

                {tvData?.dnd?.scope === "breakfast_and_minibar" && (
                  <div className="rounded-2xl bg-amber-50/80 border border-amber-200/80 px-4 py-3 text-xs text-amber-950 font-medium">
                    <strong>Café da Manhã:</strong> o modo Não Perturbe suspende apenas o recolhimento de louças e a reposição do frigobar. A entrega do café agendado continua normalmente no horário escolhido.
                  </div>
                )}

                {pendingTvDndMode ? (
                  <div className="rounded-2xl bg-rose-50/95 border-2 border-rose-300 p-5 sm:p-6 space-y-4">
                    <div className="space-y-1.5">
                      <p className="text-base sm:text-lg font-extrabold text-rose-950">
                        Atenção: as louças do café NÃO serão recolhidas
                      </p>
                      <p className="text-xs sm:text-sm text-rose-900 leading-relaxed">
                        Com o Modo Não Perturbe ativado ({pendingTvDndMode === "stay" ? "Durante Toda a Estadia" : "Apenas Hoje"}), nossa equipe não entrará no flat — portanto{" "}
                        <strong>as louças e bandejas do café da manhã NÃO serão recolhidas</strong>. A entrega do café agendado continua normalmente.
                      </p>
                      <p className="text-xs sm:text-sm font-extrabold text-[#091E26] pt-1">
                        Deseja confirmar a ativação do Modo Não Perturbe?
                      </p>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <button
                        type="button"
                        data-tv-focusable="true"
                        data-tv-autofocus="true"
                        disabled={busyAction}
                        onClick={() => setPendingTvDndMode(null)}
                        className={`p-4 rounded-2xl bg-white hover:bg-[#FAF7F2] border-[1.5px] border-[#E7E0D5] text-center font-extrabold text-[#091E26] ${boutiqueFocus}`}
                      >
                        Cancelar
                      </button>
                      <button
                        type="button"
                        data-tv-focusable="true"
                        disabled={busyAction}
                        onClick={async () => {
                          const modeToApply = pendingTvDndMode;
                          setPendingTvDndMode(null);
                          await handleToggleDnd(true, modeToApply);
                        }}
                        className={`p-4 rounded-2xl bg-[#0F3D4C] hover:bg-[#091E26] text-white border-[1.5px] border-[#C5A059]/60 text-center font-extrabold ${boutiqueFocus}`}
                      >
                        Sim, Confirmar e Ativar
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                    <button
                      type="button"
                      data-tv-focusable="true"
                      data-tv-autofocus="true"
                      disabled={busyAction}
                      onClick={() => {
                        if (tvData?.dnd?.hasBreakfast || tvData?.dnd?.scope === "breakfast_and_minibar") {
                          setPendingTvDndMode("today");
                        } else {
                          handleToggleDnd(true, "today");
                        }
                      }}
                      className={`p-5 rounded-2xl bg-[#FAF7F2] hover:bg-white border-[1.5px] border-[#E7E0D5] text-left space-y-1 ${boutiqueFocus}`}
                    >
                      <p className="font-extrabold text-[#091E26]">Ativar Só Hoje</p>
                      <p className="text-xs text-[#5B6673]">Suspende batidas na porta apenas na data de hoje.</p>
                    </button>

                    <button
                      type="button"
                      data-tv-focusable="true"
                      disabled={busyAction}
                      onClick={() => {
                        if (tvData?.dnd?.hasBreakfast || tvData?.dnd?.scope === "breakfast_and_minibar") {
                          setPendingTvDndMode("stay");
                        } else {
                          handleToggleDnd(true, "stay");
                        }
                      }}
                      className={`p-5 rounded-2xl bg-[#FAF7F2] hover:bg-white border-[1.5px] border-[#E7E0D5] text-left space-y-1 ${boutiqueFocus}`}
                    >
                      <p className="font-extrabold text-[#091E26]">Toda a Estadia</p>
                      <p className="text-xs text-[#5B6673]">Mantém ativo todos os dias até você desativar.</p>
                    </button>

                    <button
                      type="button"
                      data-tv-focusable="true"
                      disabled={busyAction || !tvData?.dnd?.active}
                      onClick={() => handleToggleDnd(false, dndModeChoice)}
                      className={`p-5 rounded-2xl bg-[#0F3D4C] text-white border-[1.5px] border-[#0F3D4C] text-left space-y-1 disabled:opacity-40 ${boutiqueFocus}`}
                    >
                      <p className="font-extrabold">Desativar Agora</p>
                      <p className="text-xs text-white/85">Volta a liberar o atendimento normalmente.</p>
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {/* ════════════════════════════════════════════════════════════════════ */}
        {/* SEÇÃO: NOTA FISCAL DA HOSPEDAGEM (NFS-e)                            */}
        {/* ════════════════════════════════════════════════════════════════════ */}
        {section === "nfse" && (
          <div className="max-w-3xl mx-auto rounded-[24px] bg-white border border-[#E7E0D5] shadow-[0_10px_36px_rgba(9,30,38,0.06)] p-7 sm:p-8 space-y-6">
            <div className="flex items-center gap-3.5 border-b border-[#EFEAE2] pb-4">
              <div className="w-11 h-11 rounded-2xl bg-[#FAF7F2] border border-[#C5A059]/45 text-[#0F3D4C] flex items-center justify-center">
                <FileText className="w-6 h-6" />
              </div>
              <div>
                <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#8C6D32] block">
                  Documento Fiscal Eletrônico
                </span>
                <h2 className="text-2xl font-extrabold text-[#091E26]">Nota Fiscal de Hospedagem (NFS-e)</h2>
              </div>
            </div>

            {tvData?.nfse?.restrictedToRequester ? (
              <div className="rounded-2xl bg-[#FAF7F2] border border-[#E7E0D5] p-6 flex items-start gap-3 text-sm text-[#5B6673] leading-relaxed">
                <ShieldCheck className="w-6 h-6 text-[#0F3D4C] shrink-0 mt-0.5" />
                <span>{tvData.nfse.message}</span>
              </div>
            ) : tvData?.nfse?.emittedInvoice ? (
              <div className="rounded-2xl bg-emerald-50 border border-emerald-200 p-6 flex items-center justify-between gap-6">
                <div className="space-y-1">
                  <span className="px-3 py-1 rounded-full bg-emerald-700 text-white text-xs font-bold">
                    NFS-e Emitida #{tvData.nfse.emittedInvoice.numero}
                  </span>
                  <p className="text-base font-extrabold text-[#091E26] pt-1">
                    Sua Nota Fiscal já foi emitida e enviada para seu WhatsApp e e-mail!
                  </p>
                  <p className="text-xs text-[#5B6673]">Aponte a câmera do celular para baixar o PDF no Portal do Hóspede.</p>
                </div>
                {res?.portalFullUrl && (
                  <img
                    src={buildQrImageUrl(res.portalFullUrl, 130)}
                    alt="QR Code Portal"
                    className="w-28 h-28 rounded-2xl bg-white border border-[#E7E0D5] p-1.5 shrink-0"
                  />
                )}
              </div>
            ) : (
              <div className="space-y-5">
                <div className="rounded-2xl bg-[#FAF7F2] border border-[#E7E0D5] p-5 space-y-2.5 text-sm">
                  <div className="flex justify-between">
                    <span className="text-[#5B6673]">Tomador do Serviço:</span>
                    <strong className="text-[#091E26]">{tvData?.nfse?.tomadorNome}</strong>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[#5B6673]">CPF / CNPJ:</span>
                    <strong className="font-mono text-[#0F3D4C]">{nfseDocInput || "Não informado"}</strong>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[#5B6673]">E-mail para recebimento:</span>
                    <strong className="text-[#091E26]">{nfseEmailInput || "Envio via WhatsApp"}</strong>
                  </div>
                  <div className="flex justify-between border-t border-[#E7E0D5] pt-2.5">
                    <span className="text-[#5B6673]">Valor Total da Hospedagem:</span>
                    <strong className="font-mono text-base text-[#091E26]">
                      {formatBRL(tvData?.nfse?.valorTotal || 0)}
                    </strong>
                  </div>
                </div>

                {editingNfseDoc && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 bg-[#FAF7F2] p-4 rounded-2xl border border-[#C5A059]/50">
                    <div>
                      <label className="text-xs text-[#091E26] font-bold block mb-1">CPF ou CNPJ do Tomador</label>
                      <input
                        type="text"
                        value={nfseDocInput}
                        onChange={(e) => setNfseDocInput(e.target.value)}
                        placeholder="000.000.000-00 ou CNPJ"
                        className="w-full rounded-xl bg-white border border-[#E7E0D5] px-3.5 py-2.5 text-sm text-[#091E26] font-mono"
                      />
                    </div>
                    <div>
                      <label className="text-xs text-[#091E26] font-bold block mb-1">E-mail (opcional)</label>
                      <input
                        type="email"
                        value={nfseEmailInput}
                        onChange={(e) => setNfseEmailInput(e.target.value)}
                        placeholder="financeiro@empresa.com.br"
                        className="w-full rounded-xl bg-white border border-[#E7E0D5] px-3.5 py-2.5 text-sm text-[#091E26]"
                      />
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <button
                    type="button"
                    data-tv-focusable="true"
                    onClick={() => setEditingNfseDoc((v) => !v)}
                    className={`px-4 py-2.5 rounded-xl bg-[#FAF7F2] border border-[#E7E0D5] text-xs font-extrabold text-[#0F3D4C] ${boutiqueFocus}`}
                  >
                    {editingNfseDoc ? "Fechar Edição" : "Alterar CPF / CNPJ"}
                  </button>

                  <button
                    type="button"
                    data-tv-focusable="true"
                    data-tv-autofocus="true"
                    disabled={busyAction}
                    onClick={handleScheduleNfse}
                    className={`px-6 py-3 rounded-xl bg-[#0F3D4C] hover:bg-[#091E26] text-white font-extrabold text-sm ${boutiqueFocus}`}
                  >
                    {tvData?.nfse?.autoEmitScheduled
                      ? "Dados Confirmados (Atualizar NFS-e)"
                      : "Confirmar Dados e Solicitar NFS-e"}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* ════════════════════════════════════════════════════════════════════ */}
        {/* SEÇÃO: DIÁRIA EXTRA (PRÉ-RESERVA OFICIAL — SEM LATE CHECK-OUT)      */}
        {/* ════════════════════════════════════════════════════════════════════ */}
        {section === "extend" && (
          <div className="max-w-4xl mx-auto rounded-[24px] bg-white border border-[#E7E0D5] shadow-[0_10px_36px_rgba(9,30,38,0.06)] p-7 sm:p-8 space-y-6">
            <div className="flex items-center gap-3.5 border-b border-[#EFEAE2] pb-4">
              <div className="w-11 h-11 rounded-2xl bg-[#FAF7F2] border border-[#C5A059]/45 text-[#0F3D4C] flex items-center justify-center">
                <CalendarPlus className="w-6 h-6" />
              </div>
              <div>
                <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#8C6D32] block">
                  Prorrogação de Estadia no Flat {flatNum}
                </span>
                <h2 className="text-2xl font-extrabold text-[#091E26]">Adicionar Diária(s) Extra(s)</h2>
                <p className="text-xs sm:text-sm text-[#5B6673]">
                  Saída atual: <strong>{tvData?.stayExtension?.currentCheckoutDateBr}</strong> até as{" "}
                  {res?.checkoutTime || "12:00"}
                </p>
              </div>
            </div>

            {!tvData?.stayExtension?.eligible ? (
              <div className="rounded-2xl bg-[#FAF7F2] border border-[#E7E0D5] p-6 flex items-center justify-between gap-6">
                <p className="text-sm text-[#5B6673] leading-relaxed">{tvData?.stayExtension?.ineligibleReason}</p>
                {tvData?.hotel?.whatsappUrl && (
                  <img
                    src={buildQrImageUrl(tvData.hotel.whatsappUrl, 130)}
                    alt="WhatsApp Recepção"
                    className="w-28 h-28 rounded-2xl bg-white border border-[#E7E0D5] p-1.5 shrink-0"
                  />
                )}
              </div>
            ) : activeHold ? (
              <div className="rounded-2xl bg-[#FAF7F2] border-2 border-[#C5A059] p-6 grid grid-cols-1 md:grid-cols-3 gap-6 items-center">
                <div className="md:col-span-2 space-y-3">
                  <span className="inline-block px-3 py-1 rounded-full bg-[#C5A059]/25 text-[#6E5119] text-xs font-extrabold">
                    Pré-Reserva de Extensão Garantida • Aguardando PIX
                  </span>
                  <h3 className="text-xl font-extrabold text-[#091E26]">
                    +{activeHold.extraNights} diária(s) extra(s) • Nova saída: {activeHold.newCheckoutDateBr}
                  </h3>
                  <p className="text-2xl font-mono font-extrabold text-[#0F3D4C]">
                    Valor adicional: {formatBRL(activeHold.amount)}
                  </p>
                  {holdRemainingSec !== null && (
                    <p className="text-sm text-[#8C6D32] font-bold">
                      Prazo para pagamento:{" "}
                      <span className="font-mono text-[#091E26]">
                        {String(Math.floor(holdRemainingSec / 60)).padStart(2, "0")}:
                        {String(holdRemainingSec % 60).padStart(2, "0")}
                      </span>
                    </p>
                  )}
                  <p className="text-xs text-[#5B6673] leading-relaxed">
                    Caso não seja pago dentro do prazo, apenas a diária extra expira automaticamente e sua reserva original segue 100% confirmada. Após o pagamento, enviamos no seu WhatsApp o link para atualizar o check-in e avisamos a recepção.
                  </p>
                  <div className="pt-1">
                    <button
                      type="button"
                      data-tv-focusable="true"
                      disabled={busyAction}
                      onClick={handleCancelExtendHold}
                      className={`px-4 py-2 rounded-xl bg-white border border-[#E7E0D5] text-xs font-bold text-[#5B6673] ${boutiqueFocus}`}
                    >
                      Cancelar Pré-Reserva de Diária Extra
                    </button>
                  </div>
                </div>

                <div className="flex flex-col items-center gap-2">
                  {activeHold.pixCopiaECola ? (
                    <>
                      <img
                        src={activeHold.pixQrCodeUrl || buildQrImageUrl(activeHold.pixCopiaECola, 200)}
                        alt="QR Code PIX Banco Inter"
                        className="w-44 h-44 rounded-2xl bg-white border border-[#E7E0D5] p-2 shadow-sm"
                      />
                      <span className="text-xs text-[#0F3D4C] font-bold text-center">
                        Escaneie no app do seu banco (PIX) ou veja no WhatsApp
                      </span>
                    </>
                  ) : (
                    res?.portalFullUrl && (
                      <img
                        src={buildQrImageUrl(res.portalFullUrl, 180)}
                        alt="Portal da Reserva"
                        className="w-40 h-40 rounded-2xl bg-white border border-[#E7E0D5] p-2"
                      />
                    )
                  )}
                </div>
              </div>
            ) : (
              <div className="space-y-5">
                <div>
                  <span className="text-xs font-extrabold uppercase tracking-wider text-[#8C6D32] block mb-2.5">
                    Selecione quantas diárias extras deseja adicionar:
                  </span>
                  <div className="flex flex-wrap gap-2.5">
                    {[1, 2, 3, 4, 5].map((n) => (
                      <button
                        key={n}
                        type="button"
                        data-tv-focusable="true"
                        data-tv-autofocus={n === 1 ? "true" : undefined}
                        onClick={() => setExtraNightsCount(n)}
                        className={`px-5 py-3 rounded-xl font-extrabold text-sm border-[1.5px] ${
                          extraNightsCount === n
                            ? "bg-[#0F3D4C] text-white border-[#0F3D4C] ring-2 ring-[#C5A059]/40"
                            : "bg-[#FAF7F2] text-[#091E26] border-[#E7E0D5]"
                        } ${boutiqueFocus}`}
                      >
                        +{n} {n === 1 ? "Diária" : "Diárias"}
                      </button>
                    ))}
                  </div>
                </div>

                {extendPreview && (
                  <div className="rounded-2xl bg-[#FAF7F2] border border-[#E7E0D5] p-5 space-y-2">
                    {extendPreview.available ? (
                      <>
                        <div className="flex items-center justify-between">
                          <span className="text-sm text-[#5B6673]">Nova Data de Check-out:</span>
                          <strong className="text-base text-[#091E26]">
                            {String(extendPreview.newDates?.checkoutDate || "")
                              .split("-")
                              .reverse()
                              .join("/")}{" "}
                            até as {res?.checkoutTime || "12:00"}
                          </strong>
                        </div>
                        <div className="flex items-center justify-between">
                          <span className="text-sm text-[#5B6673]">Valor das Diárias Extras (PIX):</span>
                          <strong className="text-xl font-mono text-[#0F3D4C]">
                            {formatBRL(extendPreview.additionalAmountToPay || 0)}
                          </strong>
                        </div>
                        <p className="text-xs text-[#5B6673] pt-1">
                          Ao confirmar, abrimos uma <strong>Pré-Reserva de Extensão</strong> com prazo para pagamento PIX. Após pagar, você recebe o link para atualizar seu check-in no WhatsApp e nossa recepção é avisada.
                        </p>
                      </>
                    ) : (
                      <p className="text-sm text-red-600 font-bold">
                        {extendPreview.conflictMessage ||
                          extendPreview.message ||
                          "Este flat já possui outra reserva entrando nas datas selecionadas."}
                      </p>
                    )}
                  </div>
                )}

                <div className="flex justify-end">
                  <button
                    type="button"
                    data-tv-focusable="true"
                    disabled={busyAction || !extendPreview?.available}
                    onClick={handleConfirmExtendHold}
                    className={`px-6 py-3.5 rounded-xl bg-[#0F3D4C] hover:bg-[#091E26] text-white font-extrabold text-sm disabled:opacity-40 ${boutiqueFocus}`}
                  >
                    Gerar Pré-Reserva de +{extraNightsCount} {extraNightsCount === 1 ? "Diária" : "Diárias"}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* ════════════════════════════════════════════════════════════════════ */}
        {/* SEÇÃO: WI-FI QR CODE AMPLIADO                                       */}
        {/* ════════════════════════════════════════════════════════════════════ */}
        {section === "wifi" && (
          <div className="max-w-2xl mx-auto rounded-[24px] bg-white border border-[#E7E0D5] shadow-[0_10px_36px_rgba(9,30,38,0.06)] p-8 text-center space-y-5">
            <div className="w-12 h-12 rounded-2xl bg-[#FAF7F2] border border-[#C5A059]/45 text-[#0F3D4C] flex items-center justify-center mx-auto">
              <Wifi className="w-6 h-6" />
            </div>
            <div>
              <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#8C6D32] block">
                Conexão Automática por Câmera
              </span>
              <h2 className="text-2xl font-extrabold text-[#091E26] mt-1">Wi-Fi Exclusivo do Apartamento</h2>
              <p className="text-sm text-[#5B6673] mt-1">
                Aponte a câmera do celular para conectar sem digitar senha:
              </p>
            </div>
            <div className="inline-block p-3 rounded-2xl bg-[#FAF7F2] border border-[#E7E0D5]">
              <img
                src={buildQrImageUrl(tvData?.wifi?.qrPayload || "https://corpflats.com.br", 220)}
                alt="QR Code Wi-Fi"
                className="w-52 h-52 rounded-xl bg-white p-2"
              />
            </div>
            <div className="grid grid-cols-2 gap-4 text-left bg-[#FAF7F2] rounded-2xl p-4 border border-[#E7E0D5]">
              <div>
                <p className="text-[10px] uppercase tracking-wider text-[#8C6D32] font-bold">Nome da Rede</p>
                <p className="text-lg font-extrabold text-[#091E26] mt-0.5">{tvData?.wifi?.ssid}</p>
              </div>
              <div>
                <p className="text-[10px] uppercase tracking-wider text-[#8C6D32] font-bold">Senha</p>
                <p className="text-lg font-mono font-extrabold text-[#0F3D4C] mt-0.5">{tvData?.wifi?.password}</p>
              </div>
            </div>
          </div>
        )}

        {/* ════════════════════════════════════════════════════════════════════ */}
        {/* SEÇÃO: GUIA LOCAL & LAZER NA COBERTURA SOHO (COM FOTOS REAIS)       */}
        {/* ════════════════════════════════════════════════════════════════════ */}
        {section === "guide" && (
          <div className="rounded-[24px] bg-white border border-[#E7E0D5] shadow-[0_10px_36px_rgba(9,30,38,0.06)] p-6 sm:p-8 space-y-5">
            <div className="border-b border-[#EFEAE2] pb-4">
              <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#8C6D32] block">
                Bem-Estar & Gastronomia
              </span>
              <h2 className="text-2xl font-extrabold text-[#091E26]">Lazer na Cobertura Soho & Guia Local</h2>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {(tvData?.entertainment?.localPartners || []).map((partner: any, idx: number) => {
                const photo = SOHO_GUIDE_PHOTOS[partner.id] || "/photos/soho/07-terraco-panoramico-640w.webp";
                return (
                  <div
                    key={partner.id || idx}
                    tabIndex={-1}
                    data-tv-focusable="true"
                    data-tv-autofocus={idx === 0 ? "true" : undefined}
                    className={`rounded-2xl bg-[#FAF7F2] border-[1.5px] border-[#E7E0D5] overflow-hidden flex flex-col sm:flex-row ${boutiqueFocus}`}
                  >
                    <div className="sm:w-44 h-36 sm:h-auto bg-[#EAE4DA] shrink-0 overflow-hidden">
                      <img src={photo} alt={partner.name} loading="lazy" className="w-full h-full object-cover" />
                    </div>
                    <div className="p-4 flex-1 flex items-center justify-between gap-3">
                      <div className="space-y-1">
                        <span className="inline-block px-2.5 py-0.5 rounded-full bg-white border border-[#E7E0D5] text-[10px] font-bold text-[#0F3D4C]">
                          {partner.category}
                        </span>
                        <h3 className="text-base font-extrabold text-[#091E26]">{partner.name}</h3>
                        <p className="text-xs text-[#5B6673] leading-relaxed">{partner.description}</p>
                        {partner.highlight && (
                          <p className="text-xs font-extrabold text-[#8C6D32] pt-0.5">{partner.highlight}</p>
                        )}
                      </div>
                      {partner.url && (
                        <img
                          src={buildQrImageUrl(partner.url, 96)}
                          alt={partner.name}
                          className="w-20 h-20 rounded-xl bg-white border border-[#E7E0D5] p-1 shrink-0"
                        />
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* ════════════════════════════════════════════════════════════════════ */}
        {/* SEÇÃO: CHECK-OUT EXPRESS COM 1 CLIQUE                               */}
        {/* ════════════════════════════════════════════════════════════════════ */}
        {section === "checkout" && (
          <div className="max-w-2xl mx-auto rounded-[24px] bg-white border border-[#E7E0D5] shadow-[0_10px_36px_rgba(9,30,38,0.06)] p-8 space-y-5 text-center">
            <div className="w-14 h-14 rounded-2xl bg-[#091E26] border border-[#C5A059]/50 text-[#E5C98B] flex items-center justify-center mx-auto">
              <LogOut className="w-7 h-7" />
            </div>
            <div className="space-y-2">
              <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#8C6D32] block">
                Saída Rápida Sem Fila
              </span>
              <h2 className="text-2xl font-extrabold text-[#091E26]">Já está deixando o Flat {flatNum}?</h2>
              <p className="text-sm text-[#5B6673] leading-relaxed max-w-lg mx-auto">
                Ao confirmar abaixo, avisamos imediatamente nossa recepção e governança, desconectamos seus aplicativos de streaming desta TV por privacidade e, caso haja consumo de frigobar, você receberá o link no WhatsApp após a conferência.
              </p>
            </div>
            <div className="flex items-center justify-center gap-3.5 pt-2">
              <button
                type="button"
                data-tv-focusable="true"
                onClick={() => setSection("home")}
                className={`px-5 py-3 rounded-xl bg-[#FAF7F2] border border-[#E7E0D5] text-sm font-bold text-[#1E293B] ${boutiqueFocus}`}
              >
                Ainda estou no Flat
              </button>
              <button
                type="button"
                data-tv-focusable="true"
                data-tv-autofocus="true"
                disabled={busyAction}
                onClick={handleExpressCheckout}
                className={`px-6 py-3 rounded-xl bg-[#0F3D4C] hover:bg-[#091E26] text-white font-extrabold text-sm ${boutiqueFocus}`}
              >
                Confirmar Minha Saída (Check-out)
              </button>
            </div>
          </div>
        )}

        {/* Rodapé Editorial */}
        <footer className="pt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-[#5B6673] font-medium">
          <span>CorpFlats • Edifício Soho Residence • Recepção Digital 24h: (22) 99712-4021</span>
          <span>Controle Remoto: Setas navegam • OK seleciona • Voltar retorna</span>
        </footer>
      </main>

      {/* Modal Boutique de Streaming quando testado em navegador Desktop */}
      {launchedAppModal && (
        <div className="fixed inset-0 z-50 bg-[#091E26]/70 backdrop-blur-sm flex items-center justify-center p-6">
          <div className="max-w-md w-full rounded-[24px] bg-white border border-[#E7E0D5] p-7 space-y-4 text-center shadow-2xl">
            <div className="w-12 h-12 rounded-2xl bg-[#FAF7F2] border border-[#C5A059]/45 text-[#0F3D4C] flex items-center justify-center mx-auto">
              <Tv className="w-6 h-6" />
            </div>
            <h3 className="text-xl font-extrabold text-[#091E26]">Abrindo {launchedAppModal.name}</h3>
            <p className="text-xs text-[#5B6673] leading-relaxed">
              Na Xiaomi TV Box S do apartamento, este card abre diretamente o aplicativo oficial{" "}
              <span className="font-mono font-bold text-[#0F3D4C]">{launchedAppModal.packageName}</span> em 4K e retorna ao CorpFlats ao apertar o botão Home.
            </p>
            <div className="flex items-center justify-center gap-3 pt-2">
              <button
                type="button"
                data-tv-focusable="true"
                onClick={() => setLaunchedAppModal(null)}
                className={`px-4 py-2.5 rounded-xl bg-[#FAF7F2] border border-[#E7E0D5] text-xs font-bold text-[#1E293B] ${boutiqueFocus}`}
              >
                Fechar
              </button>
              {launchedAppModal.webUrl && (
                <a
                  href={launchedAppModal.webUrl}
                  target="_blank"
                  rel="noreferrer"
                  onClick={() => setLaunchedAppModal(null)}
                  className="px-5 py-2.5 rounded-xl bg-[#0F3D4C] text-white text-xs font-extrabold inline-flex items-center gap-1.5"
                >
                  <span>Abrir {launchedAppModal.name}</span>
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
