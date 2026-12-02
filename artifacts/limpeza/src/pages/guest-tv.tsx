import React, { useState, useEffect, useRef, useCallback, useMemo } from "react";
import { useRoute, useLocation } from "wouter";
import { CorpFlatsIcon, CorpFlatsWordmark, CorpFlatsLogo } from "@/components/brand-logo";
import { Badge } from "@/components/ui/badge";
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
  Clock,
  QrCode,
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

// Progressões harmônicas suaves (Isentas de ECAD) para reprodução imediata caso ainda não haja MP3 enviado
const SYNTH_CHORD_PROGRESSIONS: Record<string, number[][]> = {
  bossa: [
    [261.63, 329.63, 392.0, 493.88], // Cmaj7
    [293.66, 349.23, 440.0, 523.25], // Dm7
    [196.0, 246.94, 329.63, 392.0], // G6
    [261.63, 329.63, 440.0, 493.88] // Cmaj7(13)
  ],
  jazz: [
    [349.23, 440.0, 523.25, 659.25], // Fmaj7
    [329.63, 392.0, 493.88, 587.33], // Em7
    [293.66, 349.23, 440.0, 523.25], // Dm7
    [261.63, 329.63, 392.0, 493.88] // Cmaj7
  ],
  acoustic: [
    [220.0, 277.18, 329.63, 415.3], // Amaj7
    [293.66, 369.99, 440.0, 554.37], // Dmaj7
    [246.94, 293.66, 369.99, 440.0], // Bm7
    [329.63, 415.3, 493.88, 587.33] // E7
  ],
  lounge: [
    [233.08, 293.66, 349.23, 440.0], // Bbmaj7
    [196.0, 233.08, 293.66, 349.23], // Gm7
    [261.63, 311.13, 392.0, 466.16], // Cm7
    [349.23, 440.0, 523.25, 622.25] // F9
  ]
};

/**
 * Seleciona o próximo elemento focável usando geometria visual ao vivo (Spatial Navigation D-Pad).
 * Respeita sobreposição no eixo perpendicular antes de recorrer ao score ponderado,
 * e retorna null nas bordas para preservar a rolagem nativa do navegador.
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

  // Token de dispositivo pareado ou preview admin por URL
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

  // Estado principal do Bootstrap e Pareamento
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

  // Estados de Formulários Interativos por Seção
  const [busyAction, setBusyAction] = useState(false);
  const [dndModeChoice, setDndModeChoice] = useState<"today" | "stay">("today");

  // Café da manhã
  const [bfTimeSlot, setBfTimeSlot] = useState("08:00");
  const [bfMode, setBfMode] = useState<"standard" | "custom">("standard");
  const [bfSelectedItems, setBfSelectedItems] = useState<string[]>([]);

  // Frigobar (Cardápio, Extrato e Opções de NF — Sem cobrança pré-checkout)
  const [minibarTab, setMinibarTab] = useState<"statement" | "menu" | "invoice">("statement");
  const [mbWantsInvoice, setMbWantsInvoice] = useState<boolean>(true);
  const [mbInvoicePref, setMbInvoicePref] = useState<"detailed" | "water" | "minibar_consumption">("detailed");
  const [mbSplitMode, setMbSplitMode] = useState<"titular" | "half_and_half">("titular");

  // Nota Fiscal da Hospedagem (NFS-e)
  const [nfseDocInput, setNfseDocInput] = useState("");
  const [nfseEmailInput, setNfseEmailInput] = useState("");
  const [editingNfseDoc, setEditingNfseDoc] = useState(false);

  // Diária Extra (Pré-Reserva com Prazo + PIX)
  const [extraNightsCount, setExtraNightsCount] = useState(1);
  const [extendPreview, setExtendPreview] = useState<any | null>(null);
  const [extendCheckoutHold, setExtendCheckoutHold] = useState<any | null>(null);
  const [holdRemainingSec, setHoldRemainingSec] = useState<number | null>(null);

  // Modal de Abertura de Streaming quando testado em navegador Desktop
  const [launchedAppModal, setLaunchedAppModal] = useState<any | null>(null);

  // Relógio local ao vivo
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

  // Busca Bootstrap da TV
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

          // Processa Comandos Remotos enviados pelo Painel /tv-admin ou Gatilho de Check-out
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
                description: "Sessões de aplicativos e dados temporários foram limpos para o próximo hóspede."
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
        // Mantém estado em cache se oscilar Wi-Fi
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

  // Solicitação e Polling de Pareamento de 6 Dígitos quando não pareado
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

  // Sincroniza estados iniciais da reserva quando carrega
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

    // Gatilho automático da Música Ambiente de Boas-Vindas (1x por sessão da reserva)
    if (tvData.ambience?.shouldAutoPlay && autoTriggeredForResRef.current !== resCode) {
      autoTriggeredForResRef.current = resCode;
      setVolume(Number(tvData.ambience.defaultVolume ?? 25));
      window.AndroidTVBridge?.wakeTvCec?.();
      setIsPlaying(true);
    } else if (tvData.ambience?.triggerReason === "auto_standby_timeout" && isPlaying) {
      setIsPlaying(false);
    }
  }, [tvData, editingNfseDoc, isPlaying]);

  // Cache local (CacheStorage) dos arquivos MP3 para tocar 100% offline sem consumir internet repetida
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

  // Motor de Áudio Híbrido (MP3 Offline ou Sintetizador Polifônico Suave)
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
      if (audioEl) {
        audioEl.pause();
      }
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

    // Fallback polifônico suave isento de ECAD quando a faixa usa preset instrumental nativo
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

  // Gerenciamento de Roving Tabindex & Navegação Espacial D-Pad (Controle Remoto Android TV)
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

  // Ao mudar de seção, foca automaticamente o elemento principal da tela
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

    if ((e.key === "Escape" || e.key === "BrowserBack" || (e.key === "Backspace" && !isEditableTarget))) {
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
    // Se não houver candidato na direção pressionada, NÃO chama preventDefault(), preservando a rolagem nativa
    if (!nextCandidate) return;

    e.preventDefault();
    recordGuestInteraction(false);
    setRovingFocus(nextCandidate);
  };

  // Simulação automática de Diária Extra quando entra na aba extend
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

  // Contagem regressiva e polling automático da Pré-Reserva de Diária Extra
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

  // Handlers de Ações do Hóspede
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
      const itemsToSend =
        bfMode === "standard"
          ? [{ name: "Kit Café Completo CorpFlats", quantity: 1 }]
          : bfSelectedItems.map((name) => ({ name, quantity: 1 }));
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
          description: `Seu pedido para ${tvData?.breakfast?.targetDateBr} às ${bfTimeSlot} já está na fila de produção.`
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
            "Avisamos nossa recepção e governança. Caso haja consumo de frigobar, você receberá o link no WhatsApp após a conferência."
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

  const tvFocusClass =
    "outline-none transition-all duration-150 focus-visible:ring-2 focus-visible:ring-[#C5A059] focus-visible:border-[#C5A059] focus-visible:scale-[1.015] focus-visible:shadow-[0_0_28px_rgba(197,160,89,0.28)] focus:ring-2 focus:ring-[#C5A059] focus:border-[#C5A059]";

  // ── 1. TELA DE PAREAMENTO DE 6 DÍGITOS (TV BOX NOVA) ─────────────────────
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
        className="min-h-screen bg-gradient-to-br from-[#091E26] via-[#0F3D4C] to-[#06151B] text-[#F8FAFC] flex flex-col items-center justify-center p-8 select-none"
      >
        <div className="max-w-2xl w-full rounded-2xl bg-[#091E26]/90 border border-[#C5A059]/45 shadow-2xl p-10 text-center space-y-6">
          <div className="flex justify-center" translate="no">
            <CorpFlatsLogo variant="dark" className="h-16" />
          </div>
          <Badge className="bg-[#C5A059]/15 text-[#E5C98B] border border-[#C5A059]/40 uppercase tracking-widest text-xs px-4 py-1">
            Configuração Inicial • Android TV Box
          </Badge>
          <h1 className="text-3xl font-extrabold tracking-tight">Vincular TV ao Apartamento</h1>
          <p className="text-[#CBD5E1] text-base max-w-lg mx-auto leading-relaxed">
            No painel administrativo <span className="font-mono text-[#E5C98B]">/tv-admin</span> do CorpFlats, escolha o número deste flat e digite o código abaixo:
          </p>

          <div className="py-6 px-8 rounded-2xl bg-[#06151B] border-2 border-[#C5A059]/60 inline-block shadow-inner">
            <span className="font-mono text-5xl sm:text-6xl font-extrabold tracking-[0.2em] text-[#E5C98B]">
              {formattedCode}
            </span>
          </div>

          <div className="flex items-center justify-center gap-3 text-sm text-[#CBD5E1]">
            <RefreshCw className="w-4 h-4 animate-spin text-[#C5A059]" />
            <span>Aguardando confirmação automática do painel...</span>
          </div>

          <div className="pt-2">
            <button
              type="button"
              data-tv-focusable="true"
              data-tv-autofocus="true"
              onClick={() => setLocation("/login")}
              className={`px-5 py-2.5 rounded-xl bg-[#0F3D4C] hover:bg-[#103948] text-xs font-semibold text-[#CBD5E1] border border-[#C5A059]/30 ${tvFocusClass}`}
            >
              Acesso Administrativo (Equipe)
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (loading && !tvData) {
    return (
      <div className="min-h-screen bg-[#091E26] text-white flex flex-col items-center justify-center gap-4">
        <CorpFlatsIcon className="w-14 h-14 animate-pulse" />
        <p className="text-sm uppercase tracking-widest text-[#E5C98B] font-semibold">
          Iniciando CorpFlats TV...
        </p>
      </div>
    );
  }

  const res = tvData?.reservation;
  const flatNum = tvData?.flatNumber || previewFlat || "313";
  const bfMenuItems: string[] = (() => {
    const raw = tvData?.breakfast?.menu;
    if (!Array.isArray(raw)) return ["Pão de Queijo Artesanal", "Ovos Mexidos Cremosos", "Frutas da Estação", "Bolo Caseiro do Dia", "Café Especial Coado", "Suco Natural"];
    const names: string[] = [];
    for (const entry of raw) {
      if (typeof entry === "string") names.push(entry);
      else if (Array.isArray(entry?.items)) {
        entry.items.forEach((it: any) => {
          if (it?.name && it?.active !== false) names.push(it.name);
        });
      } else if (entry?.name && entry?.active !== false) {
        names.push(entry.name);
      }
    }
    return names.length > 0
      ? Array.from(new Set(names)).slice(0, 12)
      : ["Pão de Queijo Artesanal", "Ovos Mexidos Cremosos", "Frutas da Estação", "Bolo Caseiro do Dia", "Café Especial Coado", "Suco Natural"];
  })();

  return (
    <div
      ref={tvContainerRef}
      role="grid"
      aria-label={`CorpFlats TV Flat ${flatNum}`}
      onKeyDown={handleSpatialKeyDown}
      className="min-h-screen bg-gradient-to-br from-[#07161D] via-[#091E26] to-[#0D2E3A] text-[#F8FAFC] flex flex-col select-none overflow-x-hidden"
    >
      <audio
        ref={audioElRef}
        onEnded={() => setTrackIndex((i) => i + 1)}
        preload="auto"
        className="hidden"
      />

      {/* Barra Superior Exclusiva de Preview quando Admin/Dev está logado no navegador */}
      {tvData?.accessMode === "staff_preview" && (
        <div className="bg-[#06151B] border-b border-[#C5A059]/30 px-6 py-2 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2">
            <Badge className="bg-[#C5A059]/20 text-[#E5C98B] border border-[#C5A059]/40 text-[11px]">
              Modo Preview Gestor • Use as Setas do Teclado (↑ ↓ ← →) + Enter + Esc
            </Badge>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[#CBD5E1]">Simular Flat:</span>
            <select
              value={flatNum}
              onChange={(e) => setPreviewFlat(e.target.value)}
              className="bg-[#091E26] border border-[#C5A059]/40 rounded-lg px-2.5 py-1 text-white font-semibold"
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
              className="px-3 py-1 rounded-lg bg-[#0F3D4C] hover:bg-[#103948] border border-[#C5A059]/40 text-[#E5C98B] font-semibold flex items-center gap-1.5"
            >
              <Settings className="w-3.5 h-3.5" />
              <span>Painel das 19 TVs</span>
            </button>
          </div>
        </div>
      )}

      {/* Header Institucional 10-Foot UI */}
      <header className="px-8 pt-6 pb-4 flex flex-wrap items-center justify-between gap-4 border-b border-[#C5A059]/20">
        <div className="flex items-center gap-4">
          <CorpFlatsIcon className="w-12 h-12 shrink-0" />
          <div>
            <div className="flex items-center gap-3" translate="no">
              <CorpFlatsWordmark className="text-white text-2xl" />
              <span className="px-3 py-0.5 rounded-full bg-[#C5A059]/15 border border-[#C5A059]/40 text-[#E5C98B] text-xs font-bold uppercase tracking-widest">
                Flat {flatNum}
              </span>
            </div>
            <p className="text-xs text-[#CBD5E1] mt-0.5">
              Edifício Soho Residence Service • Campos dos Goytacazes - RJ
            </p>
          </div>
        </div>

        {/* Mini Player da Música Ambiente Integrado ao Topo */}
        <div className="flex items-center gap-3 bg-[#091E26]/90 border border-[#C5A059]/35 rounded-2xl px-4 py-2">
          <Music className={`w-4 h-4 text-[#C5A059] ${isPlaying ? "animate-pulse" : "opacity-60"}`} />
          <div className="max-w-[190px] pr-2">
            <p className="text-xs font-bold text-white truncate">{currentTrack.title}</p>
            <p className="text-[11px] text-[#CBD5E1] truncate">
              {isPlaying ? `Ambiente • Vol ${volume}%` : "Música Ambiente Pausada"}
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
            className={`p-2 rounded-xl bg-[#0F3D4C] hover:bg-[#103948] border border-[#C5A059]/30 text-[#E5C98B] ${tvFocusClass}`}
          >
            {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
          </button>
          <button
            type="button"
            data-tv-focusable="true"
            aria-label="Próxima faixa ambiente"
            onClick={() => {
              setTrackIndex((i) => i + 1);
              if (!isPlaying) setIsPlaying(true);
              recordGuestInteraction(false);
            }}
            className={`p-2 rounded-xl bg-[#0F3D4C] hover:bg-[#103948] border border-[#C5A059]/30 text-[#CBD5E1] ${tvFocusClass}`}
          >
            <SkipForward className="w-4 h-4" />
          </button>
          <button
            type="button"
            data-tv-focusable="true"
            aria-label="Alternar volume ambiente"
            onClick={() => {
              setVolume((v) => (v <= 0 ? 25 : v >= 50 ? 0 : v + 15));
              recordGuestInteraction(false);
            }}
            className={`p-2 rounded-xl bg-[#0F3D4C] hover:bg-[#103948] border border-[#C5A059]/30 text-[#CBD5E1] ${tvFocusClass}`}
          >
            {volume === 0 ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
          </button>
        </div>

        {/* Relógio & Data */}
        <div className="text-right">
          <p className="text-3xl font-extrabold tracking-tight text-white font-mono">
            {clockStr || tvData?.serverTime?.time || "14:00"}
          </p>
          <p className="text-xs text-[#E5C98B] font-semibold uppercase tracking-wider">
            {tvData?.serverTime?.dateBr || ""}
          </p>
        </div>
      </header>

      {/* Conteúdo Principal */}
      <main className="flex-1 px-8 py-6 max-w-[1600px] w-full mx-auto flex flex-col justify-between gap-6">
        {section !== "home" && (
          <div>
            <button
              type="button"
              data-tv-focusable="true"
              onClick={() => setSection("home")}
              className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#091E26] border border-[#C5A059]/40 text-[#E5C98B] text-sm font-bold ${tvFocusClass}`}
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Voltar ao Início (Tecla Voltar)</span>
            </button>
          </div>
        )}

        {/* ── TELA INICIAL (HOME 10-FOOT HUB) ─────────────────────────────── */}
        {section === "home" && (
          <div className="space-y-6">
            {/* Hero de Boas-Vindas Personalizado */}
            <div className="rounded-2xl bg-gradient-to-r from-[#091E26] via-[#0F3D4C] to-[#091E26] border border-[#C5A059]/45 p-6 sm:p-7 shadow-xl flex flex-col lg:flex-row lg:items-center justify-between gap-6">
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-2.5">
                  <span className="text-xs font-bold uppercase tracking-[0.18em] text-[#E5C98B]">
                    {res ? "Estadia Confirmada • Hospitalidade Executiva" : "Apartamento Pronto • Soho Residence"}
                  </span>
                  {res?.isB2b && (
                    <Badge className="bg-[#C5A059]/20 text-[#E5C98B] border border-[#C5A059]/40 text-[11px]">
                      Corporativo B2B {res.companyName ? `• ${res.companyName}` : ""}
                    </Badge>
                  )}
                  {tvData?.dnd?.active && (
                    <Badge className="bg-[#EF4444]/20 text-red-200 border border-[#EF4444]/50 text-[11px]">
                      Não Perturbe Ativo
                    </Badge>
                  )}
                </div>

                <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-white">
                  {res
                    ? `Olá, ${res.firstName}! Bem-vindo ao Flat ${flatNum}.`
                    : `Bem-vindo ao CorpFlats — Flat ${flatNum}`}
                </h1>

                <p className="text-sm sm:text-base text-[#CBD5E1]">
                  {res ? (
                    <>
                      Entrada: <strong className="text-white">{res.checkinDateBr}</strong> • Saída prevista:{" "}
                      <strong className="text-white">
                        {res.checkoutDateBr} até as {res.checkoutTime}
                      </strong>{" "}
                      • Reserva <span className="font-mono text-[#E5C98B]">{res.code}</span>
                    </>
                  ) : (
                    "Utilize as setas do controle remoto para conectar ao Wi-Fi ou acessar seus aplicativos de streaming."
                  )}
                </p>

                {activeHold && (
                  <div className="pt-1">
                    <button
                      type="button"
                      data-tv-focusable="true"
                      onClick={() => setSection("extend")}
                      className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#F59E0B]/20 border border-[#FBBF24]/50 text-[#FBBF24] text-xs font-bold ${tvFocusClass}`}
                    >
                      <Clock className="w-4 h-4" />
                      <span>
                        Pré-Reserva de +{activeHold.extraNights} diária(s) aguardando pagamento PIX — Clique para ver QR Code
                      </span>
                    </button>
                  </div>
                )}

                {tvData?.stayExtension?.needsReSignature && tvData?.stayExtension?.reSignatureUrl && (
                  <div className="pt-1">
                    <span className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-xl bg-[#10B981]/20 border border-[#34D399]/40 text-[#34D399] text-xs font-semibold">
                      <CheckCircle2 className="w-4 h-4" />
                      <span>Prorrogação paga! Lembre-se de confirmar o link de atualização do check-in enviado no seu WhatsApp.</span>
                    </span>
                  </div>
                )}
              </div>

              {/* Card Rápido Wi-Fi QR no Hero */}
              <button
                type="button"
                data-tv-focusable="true"
                onClick={() => setSection("wifi")}
                className={`flex items-center gap-4 bg-[#06151B]/90 border border-[#C5A059]/40 rounded-2xl p-3.5 text-left shrink-0 ${tvFocusClass}`}
              >
                <img
                  src={buildQrImageUrl(tvData?.wifi?.qrPayload || "https://corpflats.com.br", 110)}
                  alt="QR Code Wi-Fi"
                  className="w-20 h-20 rounded-xl bg-white p-1 shrink-0"
                />
                <div className="pr-2 space-y-1">
                  <div className="flex items-center gap-1.5 text-[#E5C98B] text-xs font-bold uppercase tracking-wider">
                    <Wifi className="w-3.5 h-3.5" />
                    <span>Wi-Fi do Flat</span>
                  </div>
                  <p className="text-sm font-bold text-white">{tvData?.wifi?.ssid}</p>
                  <p className="text-xs font-mono text-[#CBD5E1]">Senha: {tvData?.wifi?.password}</p>
                  <p className="text-[11px] text-[#E5C98B] underline">Ampliar na tela</p>
                </div>
              </button>
            </div>

            {/* Grade de Serviços Interativos da Hospedagem */}
            {res && (
              <div>
                <h2 className="text-xs font-bold uppercase tracking-[0.18em] text-[#E5C98B] mb-3">
                  Serviços da Sua Hospedagem
                </h2>
                <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-7 gap-3.5">
                  <button
                    type="button"
                    data-tv-focusable="true"
                    data-tv-autofocus="true"
                    onClick={() => setSection("breakfast")}
                    className={`rounded-2xl bg-[#091E26]/95 border border-[#C5A059]/30 p-4 text-left flex flex-col justify-between min-h-[132px] ${tvFocusClass}`}
                  >
                    <Coffee className="w-7 h-7 text-[#C5A059]" />
                    <div>
                      <p className="font-bold text-sm text-white">Café da Manhã</p>
                      <p className="text-xs text-[#CBD5E1] mt-0.5">
                        {tvData?.breakfast?.existingOrder
                          ? `Agendado ${tvData.breakfast.existingOrder.deliveryTime || ""}`
                          : tvData?.breakfast?.included
                            ? "Escolher itens"
                            : "Ver informações"}
                      </p>
                    </div>
                  </button>

                  <button
                    type="button"
                    data-tv-focusable="true"
                    onClick={() => setSection("dnd")}
                    className={`rounded-2xl bg-[#091E26]/95 border ${
                      tvData?.dnd?.active ? "border-[#EF4444]/70 bg-[#EF4444]/10" : "border-[#C5A059]/30"
                    } p-4 text-left flex flex-col justify-between min-h-[132px] ${tvFocusClass}`}
                  >
                    {tvData?.dnd?.active ? (
                      <BellOff className="w-7 h-7 text-[#EF4444]" />
                    ) : (
                      <Bell className="w-7 h-7 text-[#C5A059]" />
                    )}
                    <div>
                      <p className="font-bold text-sm text-white">
                        {tvData?.dnd?.scope === "b2b_all" ? "Não Perturbe" : "Não Perturbe Frigobar"}
                      </p>
                      <p className="text-xs text-[#CBD5E1] mt-0.5">
                        {tvData?.dnd?.active ? "Ativado agora" : tvData?.dnd?.available ? "Toque para ativar" : "Estadia 1 noite"}
                      </p>
                    </div>
                  </button>

                  <button
                    type="button"
                    data-tv-focusable="true"
                    onClick={() => setSection("minibar")}
                    className={`rounded-2xl bg-[#091E26]/95 border border-[#C5A059]/30 p-4 text-left flex flex-col justify-between min-h-[132px] ${tvFocusClass}`}
                  >
                    <Refrigerator className="w-7 h-7 text-[#C5A059]" />
                    <div>
                      <p className="font-bold text-sm text-white">Frigobar & NF</p>
                      <p className="text-xs text-[#CBD5E1] mt-0.5">
                        {tvData?.minibar?.pendingBalance > 0
                          ? `Consumo: ${formatBRL(tvData.minibar.pendingBalance)}`
                          : "Cardápio e consumo"}
                      </p>
                    </div>
                  </button>

                  <button
                    type="button"
                    data-tv-focusable="true"
                    onClick={() => setSection("nfse")}
                    className={`rounded-2xl bg-[#091E26]/95 border border-[#C5A059]/30 p-4 text-left flex flex-col justify-between min-h-[132px] ${tvFocusClass}`}
                  >
                    <FileText className="w-7 h-7 text-[#C5A059]" />
                    <div>
                      <p className="font-bold text-sm text-white">Nota Fiscal</p>
                      <p className="text-xs text-[#CBD5E1] mt-0.5">
                        {tvData?.nfse?.emittedInvoice
                          ? "NFS-e emitida"
                          : tvData?.nfse?.autoEmitScheduled
                            ? "Emissão agendada"
                            : "Solicitar NFS-e"}
                      </p>
                    </div>
                  </button>

                  <button
                    type="button"
                    data-tv-focusable="true"
                    onClick={() => setSection("extend")}
                    className={`rounded-2xl bg-[#091E26]/95 border border-[#C5A059]/30 p-4 text-left flex flex-col justify-between min-h-[132px] ${tvFocusClass}`}
                  >
                    <CalendarPlus className="w-7 h-7 text-[#C5A059]" />
                    <div>
                      <p className="font-bold text-sm text-white">Diária Extra</p>
                      <p className="text-xs text-[#CBD5E1] mt-0.5">
                        {activeHold ? "Pagamento pendente" : "Estender estadia"}
                      </p>
                    </div>
                  </button>

                  <button
                    type="button"
                    data-tv-focusable="true"
                    onClick={() => setSection("guide")}
                    className={`rounded-2xl bg-[#091E26]/95 border border-[#C5A059]/30 p-4 text-left flex flex-col justify-between min-h-[132px] ${tvFocusClass}`}
                  >
                    <Compass className="w-7 h-7 text-[#C5A059]" />
                    <div>
                      <p className="font-bold text-sm text-white">Guia & Lazer</p>
                      <p className="text-xs text-[#CBD5E1] mt-0.5">Cobertura e dicas</p>
                    </div>
                  </button>

                  <button
                    type="button"
                    data-tv-focusable="true"
                    onClick={() => setSection("checkout")}
                    className={`rounded-2xl bg-[#091E26]/95 border border-[#2DD4BF]/40 p-4 text-left flex flex-col justify-between min-h-[132px] ${tvFocusClass}`}
                  >
                    <LogOut className="w-7 h-7 text-[#2DD4BF]" />
                    <div>
                      <p className="font-bold text-sm text-white">Check-out</p>
                      <p className="text-xs text-[#CBD5E1] mt-0.5">Avisar saída rápida</p>
                    </div>
                  </button>
                </div>
              </div>
            )}

            {/* Central de Entretenimento: TV Ao Vivo Corporativa (IPTV) + Streamings */}
            <div>
              <h2 className="text-xs font-bold uppercase tracking-[0.18em] text-[#E5C98B] mb-3">
                TV Ao Vivo & Aplicativos de Streaming
              </h2>
              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3.5">
                {tvData?.entertainment?.iptvProvider?.enabled && (
                  <button
                    type="button"
                    data-tv-focusable="true"
                    data-tv-autofocus={!res ? "true" : undefined}
                    onClick={() => handleLaunchStreamingApp(tvData.entertainment.iptvProvider)}
                    className={`rounded-2xl bg-gradient-to-br from-[#0F3D4C] to-[#091E26] border-2 border-[#C5A059]/60 p-4 text-left flex flex-col justify-between min-h-[120px] ${tvFocusClass}`}
                  >
                    <div className="flex items-center justify-between">
                      <Tv className="w-7 h-7 text-[#E5C98B]" />
                      <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded bg-[#C5A059] text-[#091E26]">
                        Ao Vivo
                      </span>
                    </div>
                    <div>
                      <p className="font-extrabold text-sm text-white">
                        {tvData.entertainment.iptvProvider.name}
                      </p>
                      <p className="text-[11px] text-[#E5C98B] truncate">Canais Fechados HD</p>
                    </div>
                  </button>
                )}

                {(tvData?.entertainment?.streamingApps || []).map((appItem: any) => (
                  <button
                    key={appItem.id}
                    type="button"
                    data-tv-focusable="true"
                    onClick={() => handleLaunchStreamingApp(appItem)}
                    className={`rounded-2xl bg-[#091E26]/95 border border-white/15 p-4 text-left flex flex-col justify-between min-h-[120px] ${tvFocusClass}`}
                  >
                    <div
                      className="w-9 h-9 rounded-xl flex items-center justify-center font-extrabold text-white text-sm shadow"
                      style={{ backgroundColor: appItem.accentHex || "#0F3D4C" }}
                    >
                      {appItem.name.slice(0, 2).toUpperCase()}
                    </div>
                    <div>
                      <p className="font-bold text-sm text-white">{appItem.name}</p>
                      <p className="text-[11px] text-[#CBD5E1] truncate">{appItem.subtitle}</p>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* ── SEÇÃO: NÃO PERTURBE (B2B GOVERNANÇA vs. FRIGOBAR ANSERVE) ───── */}
        {section === "dnd" && (
          <div className="max-w-3xl mx-auto w-full rounded-2xl bg-[#091E26]/95 border border-[#C5A059]/40 p-8 space-y-6">
            <div className="flex items-start gap-4">
              <div className="p-3.5 rounded-2xl bg-[#0F3D4C] border border-[#C5A059]/40">
                <BellOff className="w-8 h-8 text-[#E5C98B]" />
              </div>
              <div>
                <h2 className="text-2xl font-extrabold text-white">{tvData?.dnd?.title}</h2>
                <p className="text-sm text-[#CBD5E1] mt-1">{tvData?.dnd?.subtitle}</p>
              </div>
            </div>

            {!tvData?.dnd?.available ? (
              <div className="rounded-xl bg-[#0F3D4C]/60 border border-[#C5A059]/30 p-5 text-sm text-[#CBD5E1]">
                {tvData?.dnd?.reasonUnavailable}
              </div>
            ) : (
              <>
                <div className="rounded-xl bg-[#06151B] border border-[#C5A059]/25 p-5 flex items-center justify-between">
                  <div>
                    <p className="text-xs uppercase tracking-widest text-[#E5C98B] font-bold">Status Atual</p>
                    <p className="text-lg font-bold text-white mt-0.5">
                      {tvData?.dnd?.active
                        ? tvData.dnd.mode === "stay"
                          ? "Ativado para toda a estadia"
                          : "Ativado para hoje"
                        : "Desativado (atendimento liberado normalmente)"}
                    </p>
                  </div>
                  <Badge
                    className={
                      tvData?.dnd?.active
                        ? "bg-[#EF4444] text-white text-xs px-3 py-1"
                        : "bg-[#10B981]/20 text-[#34D399] border border-[#34D399]/40 text-xs px-3 py-1"
                    }
                  >
                    {tvData?.dnd?.active ? "NÃO PERTURBE ATIVO" : "LIBERADO"}
                  </Badge>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <button
                    type="button"
                    data-tv-focusable="true"
                    data-tv-autofocus="true"
                    disabled={busyAction}
                    onClick={() => handleToggleDnd(true, "today")}
                    className={`p-5 rounded-2xl bg-[#0F3D4C] border border-[#C5A059]/40 text-left space-y-1 ${tvFocusClass}`}
                  >
                    <p className="font-bold text-white">Ativar Só Hoje</p>
                    <p className="text-xs text-[#CBD5E1]">Suspende visitas na porta somente na data de hoje.</p>
                  </button>

                  <button
                    type="button"
                    data-tv-focusable="true"
                    disabled={busyAction}
                    onClick={() => handleToggleDnd(true, "stay")}
                    className={`p-5 rounded-2xl bg-[#0F3D4C] border border-[#C5A059]/40 text-left space-y-1 ${tvFocusClass}`}
                  >
                    <p className="font-bold text-white">Toda a Estadia</p>
                    <p className="text-xs text-[#CBD5E1]">Mantém ativo todos os dias até você desativar.</p>
                  </button>

                  <button
                    type="button"
                    data-tv-focusable="true"
                    disabled={busyAction || !tvData?.dnd?.active}
                    onClick={() => handleToggleDnd(false, dndModeChoice)}
                    className={`p-5 rounded-2xl bg-[#06151B] border border-white/20 text-left space-y-1 disabled:opacity-40 ${tvFocusClass}`}
                  >
                    <p className="font-bold text-[#34D399]">Desativar Agora</p>
                    <p className="text-xs text-[#CBD5E1]">Volta a liberar o atendimento normal.</p>
                  </button>
                </div>
              </>
            )}
          </div>
        )}

        {/* ── SEÇÃO: CAFÉ DA MANHÃ NO FLAT ────────────────────────────────── */}
        {section === "breakfast" && (
          <div className="max-w-4xl mx-auto w-full rounded-2xl bg-[#091E26]/95 border border-[#C5A059]/40 p-8 space-y-6">
            <div className="flex items-center justify-between gap-4 flex-wrap">
              <div className="flex items-center gap-3">
                <Coffee className="w-8 h-8 text-[#C5A059]" />
                <div>
                  <h2 className="text-2xl font-extrabold text-white">Café da Manhã no Flat</h2>
                  <p className="text-sm text-[#CBD5E1]">
                    Entrega programada para <strong>{tvData?.breakfast?.targetDateBr}</strong>
                  </p>
                </div>
              </div>
              {tvData?.breakfast?.existingOrder && (
                <Badge className="bg-[#10B981]/20 text-[#34D399] border border-[#34D399]/40 px-3 py-1">
                  Pedido já registrado para {tvData.breakfast.existingOrder.deliveryTime}
                </Badge>
              )}
            </div>

            {!tvData?.breakfast?.included ? (
              <div className="rounded-xl bg-[#0F3D4C]/60 border border-[#C5A059]/35 p-6 space-y-2">
                <p className="font-bold text-white">Reserva contratada sem café da manhã incluso</p>
                <p className="text-sm text-[#CBD5E1]">
                  Caso deseje incluir café da manhã avulso na sua hospedagem, aponte a câmera do celular para falar com nossa recepção no WhatsApp {(tvData?.hotel?.whatsappDisplay || "(22) 99712-4021")}.
                </p>
              </div>
            ) : !tvData?.breakfast?.eligibleForTargetDate ? (
              <div className="rounded-xl bg-[#0F3D4C]/60 border border-[#C5A059]/35 p-6 text-sm text-[#CBD5E1]">
                Não há nova manhã elegível para agendamento nesta reserva (verifique a data de saída).
              </div>
            ) : (
              <div className="space-y-5">
                <div>
                  <p className="text-xs font-bold uppercase tracking-widest text-[#E5C98B] mb-2.5">
                    1. Escolha o Horário de Entrega
                  </p>
                  <div className="flex flex-wrap gap-2.5">
                    {(tvData.breakfast.availableSlots || ["07:00", "07:30", "08:00", "08:30", "09:00", "09:30"])
                      .slice(0, 8)
                      .map((slotRaw: any, idx: number) => {
                        const slotTime = typeof slotRaw === "string" ? slotRaw : slotRaw?.time || "08:00";
                        const selected = bfTimeSlot === slotTime;
                        return (
                          <button
                            key={slotTime}
                            type="button"
                            data-tv-focusable="true"
                            data-tv-autofocus={idx === 0 ? "true" : undefined}
                            onClick={() => setBfTimeSlot(slotTime)}
                            className={`px-4 py-2.5 rounded-xl font-mono text-sm font-bold border ${
                              selected
                                ? "bg-[#C5A059] text-[#091E26] border-[#E5C98B]"
                                : "bg-[#06151B] text-white border-[#C5A059]/30"
                            } ${tvFocusClass}`}
                          >
                            {slotTime}
                          </button>
                        );
                      })}
                  </div>
                </div>

                <div>
                  <p className="text-xs font-bold uppercase tracking-widest text-[#E5C98B] mb-2.5">
                    2. Modalidade da Cesta
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <button
                      type="button"
                      data-tv-focusable="true"
                      onClick={() => setBfMode("standard")}
                      className={`p-4 rounded-xl border text-left ${
                        bfMode === "standard"
                          ? "bg-[#0F3D4C] border-[#C5A059]"
                          : "bg-[#06151B] border-white/15"
                      } ${tvFocusClass}`}
                    >
                      <p className="font-bold text-white">Cesta Completa Padrão CorpFlats</p>
                      <p className="text-xs text-[#CBD5E1] mt-1">
                        Seleção completa de pães, frutas, frios, bolo caseiro e bebidas quentes/frias.
                      </p>
                    </button>
                    <button
                      type="button"
                      data-tv-focusable="true"
                      onClick={() => setBfMode("custom")}
                      className={`p-4 rounded-xl border text-left ${
                        bfMode === "custom"
                          ? "bg-[#0F3D4C] border-[#C5A059]"
                          : "bg-[#06151B] border-white/15"
                      } ${tvFocusClass}`}
                    >
                      <p className="font-bold text-white">Personalizar Itens na Tela</p>
                      <p className="text-xs text-[#CBD5E1] mt-1">
                        Marque apenas os itens de sua preferência pelo controle remoto.
                      </p>
                    </button>
                  </div>
                </div>

                {bfMode === "custom" && (
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                    {bfMenuItems.map((itemName) => {
                      const checked = bfSelectedItems.includes(itemName);
                      return (
                        <button
                          key={itemName}
                          type="button"
                          data-tv-focusable="true"
                          onClick={() =>
                            setBfSelectedItems((prev) =>
                              prev.includes(itemName) ? prev.filter((x) => x !== itemName) : [...prev, itemName]
                            )
                          }
                          className={`p-3 rounded-xl border text-left text-xs font-semibold flex items-center justify-between gap-2 ${
                            checked
                              ? "bg-[#0F3D4C] border-[#C5A059] text-white"
                              : "bg-[#06151B] border-white/15 text-[#CBD5E1]"
                          } ${tvFocusClass}`}
                        >
                          <span className="truncate">{itemName}</span>
                          {checked && <CheckCircle2 className="w-4 h-4 text-[#E5C98B] shrink-0" />}
                        </button>
                      );
                    })}
                  </div>
                )}

                <div className="pt-2 flex items-center justify-between flex-wrap gap-4">
                  <p className="text-xs text-[#CBD5E1]">
                    Para pedidos individuais por acompanhante ou restrições alimentares, acesse também <span className="font-mono text-[#E5C98B]">corpflats.com.br/cafe/{res?.code}</span>.
                  </p>
                  <button
                    type="button"
                    data-tv-focusable="true"
                    disabled={busyAction || (bfMode === "custom" && bfSelectedItems.length === 0)}
                    onClick={handleSubmitBreakfast}
                    className={`px-6 py-3 rounded-xl bg-gradient-to-r from-[#C5A059] to-[#E5C98B] text-[#091E26] font-extrabold text-sm disabled:opacity-40 ${tvFocusClass}`}
                  >
                    Confirmar Café para {bfTimeSlot}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* ── SEÇÃO: FRIGOBAR (CARDÁPIO, CONSUMO & OPÇÕES DE NF — PÓS-CHECKOUT) ── */}
        {section === "minibar" && (
          <div className="max-w-5xl mx-auto w-full rounded-2xl bg-[#091E26]/95 border border-[#C5A059]/40 p-7 space-y-5">
            {/* Aviso Fixo Obrigatório sobre Pagamento Pós-Check-out */}
            <div className="rounded-xl bg-[#0F3D4C]/85 border-l-4 border-[#C5A059] p-4 flex items-start gap-3">
              <AlertCircle className="w-5 h-5 text-[#E5C98B] shrink-0 mt-0.5" />
              <div className="text-xs sm:text-sm text-[#F8FAFC] leading-relaxed">
                <strong className="text-[#E5C98B]">Como funciona o pagamento do frigobar?</strong>{" "}
                O fechamento da conta e o link para pagamento (PIX ou Cartão) são liberados{" "}
                <strong>somente após o check-out</strong> e a conferência final de saída, enviados automaticamente no seu WhatsApp. Aqui na TV você pode consultar o cardápio, acompanhar os lançamentos diários e já deixar sua preferência de Nota Fiscal salva!
              </div>
            </div>

            {/* Abas Internas do Frigobar */}
            <div className="flex flex-wrap gap-3">
              <button
                type="button"
                data-tv-focusable="true"
                data-tv-autofocus="true"
                onClick={() => setMinibarTab("statement")}
                className={`px-4 py-2.5 rounded-xl text-sm font-bold border ${
                  minibarTab === "statement"
                    ? "bg-[#C5A059] text-[#091E26] border-[#E5C98B]"
                    : "bg-[#06151B] text-white border-[#C5A059]/30"
                } ${tvFocusClass}`}
              >
                Meu Consumo ({formatBRL(tvData?.minibar?.pendingBalance || 0)})
              </button>
              <button
                type="button"
                data-tv-focusable="true"
                onClick={() => setMinibarTab("menu")}
                className={`px-4 py-2.5 rounded-xl text-sm font-bold border ${
                  minibarTab === "menu"
                    ? "bg-[#C5A059] text-[#091E26] border-[#E5C98B]"
                    : "bg-[#06151B] text-white border-[#C5A059]/30"
                } ${tvFocusClass}`}
              >
                Cardápio & Preços ({(tvData?.minibar?.catalog || []).length})
              </button>
              <button
                type="button"
                data-tv-focusable="true"
                onClick={() => setMinibarTab("invoice")}
                className={`px-4 py-2.5 rounded-xl text-sm font-bold border ${
                  minibarTab === "invoice"
                    ? "bg-[#C5A059] text-[#091E26] border-[#E5C98B]"
                    : "bg-[#06151B] text-white border-[#C5A059]/30"
                } ${tvFocusClass}`}
              >
                Opções de Nota Fiscal
              </button>
            </div>

            {minibarTab === "statement" && (
              <div className="space-y-4">
                {(tvData?.minibar?.dailyLaunches || []).length === 0 ? (
                  <div className="rounded-xl bg-[#06151B] border border-white/10 p-6 text-center text-sm text-[#CBD5E1]">
                    Nenhum consumo pago lançado até o momento nesta hospedagem.
                  </div>
                ) : (
                  <div className="space-y-3 max-h-[340px] overflow-y-auto pr-2">
                    {(tvData.minibar.dailyLaunches || []).map((group: any) => (
                      <div key={group.dateYmd} className="rounded-xl bg-[#06151B] border border-[#C5A059]/25 p-4">
                        <div className="flex items-center justify-between text-xs font-bold text-[#E5C98B] mb-2">
                          <span>Conferência de {group.dateBr}</span>
                          <span>Subtotal: {formatBRL(group.totalDayAmount)}</span>
                        </div>
                        <div className="divide-y divide-white/10">
                          {(group.items || []).map((it: any, idx: number) => (
                            <div key={idx} className="py-1.5 flex items-center justify-between text-sm">
                              <span className="text-white">
                                {it.quantity}x {it.productName}
                              </span>
                              <span className="font-mono text-[#CBD5E1]">{formatBRL(it.totalPrice)}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {minibarTab === "menu" && (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3 max-h-[360px] overflow-y-auto pr-2">
                {(tvData?.minibar?.catalog || []).map((prod: any) => (
                  <div
                    key={prod.id}
                    tabIndex={-1}
                    data-tv-focusable="true"
                    className={`rounded-xl bg-[#06151B] border border-white/15 p-3.5 flex flex-col justify-between gap-2 ${tvFocusClass}`}
                  >
                    <div>
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-[10px] uppercase tracking-wider text-[#CBD5E1]">
                          {prod.category || "Item"}
                        </span>
                        {prod.isCourtesy && (
                          <Badge className="bg-[#10B981]/20 text-[#34D399] text-[10px] px-1.5 py-0">
                            CortesiaBoas-Vindas
                          </Badge>
                        )}
                      </div>
                      <p className="font-bold text-sm text-white mt-1">{prod.name}</p>
                    </div>
                    <p className="font-mono text-sm font-extrabold text-[#E5C98B]">
                      {prod.isCourtesy ? "Cortesia (1º kit)" : formatBRL(prod.price)}
                    </p>
                  </div>
                ))}
              </div>
            )}

            {minibarTab === "invoice" && (
              <div className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <button
                    type="button"
                    data-tv-focusable="true"
                    onClick={() => setMbWantsInvoice(true)}
                    className={`p-4 rounded-xl border text-left ${
                      mbWantsInvoice ? "bg-[#0F3D4C] border-[#C5A059]" : "bg-[#06151B] border-white/15"
                    } ${tvFocusClass}`}
                  >
                    <p className="font-bold text-white">Desejo Nota Fiscal do Frigobar</p>
                    <p className="text-xs text-[#CBD5E1] mt-0.5">Emitida após o pagamento no pós-check-out.</p>
                  </button>
                  <button
                    type="button"
                    data-tv-focusable="true"
                    onClick={() => setMbWantsInvoice(false)}
                    className={`p-4 rounded-xl border text-left ${
                      !mbWantsInvoice ? "bg-[#0F3D4C] border-[#C5A059]" : "bg-[#06151B] border-white/15"
                    } ${tvFocusClass}`}
                  >
                    <p className="font-bold text-white">Não preciso de Nota Fiscal do Frigobar</p>
                    <p className="text-xs text-[#CBD5E1] mt-0.5">Apenas recibo digital simples após pagamento.</p>
                  </button>
                </div>

                {mbWantsInvoice && (
                  <div>
                    <p className="text-xs font-bold uppercase tracking-widest text-[#E5C98B] mb-2">
                      Formato da Descrição na Nota Fiscal do Frigobar
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      {[
                        { id: "detailed", title: "Itens Detalhados", desc: "Lista cada produto consumido." },
                        { id: "minibar_consumption", title: "Consumo de Frigobar", desc: "Descrição agrupada executiva." },
                        { id: "water", title: "Água Mineral", desc: "Descrição simplificada corporativa." }
                      ].map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          data-tv-focusable="true"
                          onClick={() => setMbInvoicePref(opt.id as any)}
                          className={`p-3.5 rounded-xl border text-left ${
                            mbInvoicePref === opt.id
                              ? "bg-[#0F3D4C] border-[#C5A059]"
                              : "bg-[#06151B] border-white/15"
                          } ${tvFocusClass}`}
                        >
                          <p className="font-bold text-sm text-white">{opt.title}</p>
                          <p className="text-xs text-[#CBD5E1] mt-0.5">{opt.desc}</p>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {tvData?.minibar?.canSplitBill && (
                  <div>
                    <p className="text-xs font-bold uppercase tracking-widest text-[#E5C98B] mb-2">
                      Divisão da Conta entre Hóspedes do Flat
                    </p>
                    <div className="grid grid-cols-2 gap-3">
                      <button
                        type="button"
                        data-tv-focusable="true"
                        onClick={() => setMbSplitMode("titular")}
                        className={`p-3.5 rounded-xl border text-left ${
                          mbSplitMode === "titular" ? "bg-[#0F3D4C] border-[#C5A059]" : "bg-[#06151B] border-white/15"
                        } ${tvFocusClass}`}
                      >
                        <p className="font-bold text-sm text-white">100% no Titular</p>
                      </button>
                      <button
                        type="button"
                        data-tv-focusable="true"
                        onClick={() => setMbSplitMode("half_and_half")}
                        className={`p-3.5 rounded-xl border text-left ${
                          mbSplitMode === "half_and_half" ? "bg-[#0F3D4C] border-[#C5A059]" : "bg-[#06151B] border-white/15"
                        } ${tvFocusClass}`}
                      >
                        <p className="font-bold text-sm text-white">Dividir Igualmente (50/50)</p>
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
                    className={`px-6 py-3 rounded-xl bg-gradient-to-r from-[#C5A059] to-[#E5C98B] text-[#091E26] font-extrabold text-sm ${tvFocusClass}`}
                  >
                    Salvar Preferências de Frigobar
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* ── SEÇÃO: NOTA FISCAL DA HOSPEDAGEM (NFS-e) ────────────────────── */}
        {section === "nfse" && (
          <div className="max-w-3xl mx-auto w-full rounded-2xl bg-[#091E26]/95 border border-[#C5A059]/40 p-8 space-y-6">
            <div className="flex items-center gap-3">
              <FileText className="w-8 h-8 text-[#C5A059]" />
              <div>
                <h2 className="text-2xl font-extrabold text-white">Nota Fiscal de Hospedagem (NFS-e)</h2>
                <p className="text-sm text-[#CBD5E1]">Conferência e agendamento automático para o check-out</p>
              </div>
            </div>

            {tvData?.nfse?.restrictedToRequester ? (
              <div className="rounded-xl bg-[#0F3D4C]/60 border border-[#C5A059]/35 p-6 text-sm text-[#CBD5E1] leading-relaxed">
                <ShieldCheck className="w-6 h-6 text-[#E5C98B] mb-2" />
                {tvData.nfse.message}
              </div>
            ) : tvData?.nfse?.emittedInvoice ? (
              <div className="rounded-xl bg-[#10B981]/15 border border-[#34D399]/40 p-6 flex items-center justify-between gap-6">
                <div className="space-y-1">
                  <Badge className="bg-[#10B981] text-white">NFS-e Emitida #{tvData.nfse.emittedInvoice.numero}</Badge>
                  <p className="text-base font-bold text-white pt-1">
                    Sua Nota Fiscal já foi emitida e enviada para seu WhatsApp/e-mail!
                  </p>
                  <p className="text-xs text-[#CBD5E1]">Aponte a câmera para abrir no Portal do Hóspede.</p>
                </div>
                {res?.portalFullUrl && (
                  <img
                    src={buildQrImageUrl(res.portalFullUrl, 130)}
                    alt="QR Code Portal"
                    className="w-28 h-28 rounded-xl bg-white p-1.5 shrink-0"
                  />
                )}
              </div>
            ) : (
              <div className="space-y-5">
                <div className="rounded-xl bg-[#06151B] border border-[#C5A059]/25 p-5 space-y-3">
                  <div className="flex justify-between text-sm">
                    <span className="text-[#CBD5E1]">Tomador:</span>
                    <strong className="text-white">{tvData?.nfse?.tomadorNome}</strong>
                  </div>
                  <div className="flex justify-between text-sm">
                    <span className="text-[#CBD5E1]">CPF / CNPJ:</span>
                    <strong className="font-mono text-[#E5C98B]">{nfseDocInput || "Não informado"}</strong>
                  </div>
                  <div className="flex justify-between text-sm">
                    <span className="text-[#CBD5E1]">E-mail de Envio:</span>
                    <strong className="text-white">{nfseEmailInput || "Envio via WhatsApp"}</strong>
                  </div>
                  <div className="flex justify-between text-sm border-t border-white/10 pt-2">
                    <span className="text-[#CBD5E1]">Valor Total da Hospedagem:</span>
                    <strong className="font-mono text-white">{formatBRL(tvData?.nfse?.valorTotal || 0)}</strong>
                  </div>
                </div>

                {editingNfseDoc && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 bg-[#06151B] p-4 rounded-xl border border-[#C5A059]/40">
                    <div>
                      <label className="text-xs text-[#E5C98B] font-bold block mb-1">CPF ou CNPJ do Tomador</label>
                      <input
                        type="text"
                        value={nfseDocInput}
                        onChange={(e) => setNfseDocInput(e.target.value)}
                        placeholder="000.000.000-00 ou CNPJ"
                        className="w-full rounded-lg bg-[#091E26] border border-[#C5A059]/40 px-3 py-2 text-sm text-white font-mono"
                      />
                    </div>
                    <div>
                      <label className="text-xs text-[#E5C98B] font-bold block mb-1">E-mail (opcional)</label>
                      <input
                        type="email"
                        value={nfseEmailInput}
                        onChange={(e) => setNfseEmailInput(e.target.value)}
                        placeholder="financeiro@empresa.com.br"
                        className="w-full rounded-lg bg-[#091E26] border border-[#C5A059]/40 px-3 py-2 text-sm text-white"
                      />
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <button
                    type="button"
                    data-tv-focusable="true"
                    onClick={() => setEditingNfseDoc((v) => !v)}
                    className={`px-4 py-2.5 rounded-xl bg-[#0F3D4C] border border-[#C5A059]/35 text-xs font-bold text-[#E5C98B] ${tvFocusClass}`}
                  >
                    {editingNfseDoc ? "Fechar Edição" : "Alterar CPF / CNPJ"}
                  </button>

                  <button
                    type="button"
                    data-tv-focusable="true"
                    data-tv-autofocus="true"
                    disabled={busyAction}
                    onClick={handleScheduleNfse}
                    className={`px-6 py-3 rounded-xl bg-gradient-to-r from-[#C5A059] to-[#E5C98B] text-[#091E26] font-extrabold text-sm ${tvFocusClass}`}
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

        {/* ── SEÇÃO: DIÁRIA EXTRA (PRÉ-RESERVA OFICIAL — SEM LATE CHECK-OUT) ── */}
        {section === "extend" && (
          <div className="max-w-4xl mx-auto w-full rounded-2xl bg-[#091E26]/95 border border-[#C5A059]/40 p-8 space-y-6">
            <div className="flex items-center gap-3">
              <CalendarPlus className="w-8 h-8 text-[#C5A059]" />
              <div>
                <h2 className="text-2xl font-extrabold text-white">Prorrogar Estadia (+ Diária Extra)</h2>
                <p className="text-sm text-[#CBD5E1]">
                  Saída atual: <strong>{tvData?.stayExtension?.currentCheckoutDateBr}</strong> até {res?.checkoutTime || "12:00"}
                </p>
              </div>
            </div>

            {!tvData?.stayExtension?.eligible ? (
              <div className="rounded-xl bg-[#0F3D4C]/60 border border-[#C5A059]/35 p-6 flex items-center justify-between gap-6">
                <p className="text-sm text-[#CBD5E1] leading-relaxed">{tvData?.stayExtension?.ineligibleReason}</p>
                {tvData?.hotel?.whatsappUrl && (
                  <img
                    src={buildQrImageUrl(tvData.hotel.whatsappUrl, 130)}
                    alt="WhatsApp Recepção"
                    className="w-28 h-28 rounded-xl bg-white p-1.5 shrink-0"
                  />
                )}
              </div>
            ) : activeHold ? (
              <div className="rounded-2xl bg-[#06151B] border-2 border-[#FBBF24]/60 p-6 grid grid-cols-1 md:grid-cols-3 gap-6 items-center">
                <div className="md:col-span-2 space-y-3">
                  <Badge className="bg-[#F59E0B]/20 text-[#FBBF24] border border-[#FBBF24]/40">
                    Pré-Reserva de Extensão Garantida • Aguardando PIX
                  </Badge>
                  <h3 className="text-xl font-extrabold text-white">
                    +{activeHold.extraNights} diária(s) extra(s) • Nova saída: {activeHold.newCheckoutDateBr}
                  </h3>
                  <p className="text-2xl font-mono font-extrabold text-[#E5C98B]">
                    Valor adicional: {formatBRL(activeHold.amount)}
                  </p>
                  {holdRemainingSec !== null && (
                    <p className="text-sm text-[#FBBF24] font-semibold">
                      Tempo restante para pagamento:{" "}
                      <span className="font-mono">
                        {String(Math.floor(holdRemainingSec / 60)).padStart(2, "0")}:
                        {String(holdRemainingSec % 60).padStart(2, "0")}
                      </span>
                    </p>
                  )}
                  <p className="text-xs text-[#CBD5E1] leading-relaxed">
                    Fique tranquilo: se o pagamento não for concluído no prazo, apenas a diária extra expira e sua reserva original permanece 100% garantida. Assim que pagar, você receberá no WhatsApp o link para atualizar seu check-in e nossa recepção será avisada automaticamente.
                  </p>
                  <div className="pt-2">
                    <button
                      type="button"
                      data-tv-focusable="true"
                      disabled={busyAction}
                      onClick={handleCancelExtendHold}
                      className={`px-4 py-2 rounded-xl bg-[#091E26] border border-white/20 text-xs font-semibold text-[#CBD5E1] ${tvFocusClass}`}
                    >
                      Cancelar Pré-Reserva de Diária Extra
                    </button>
                  </div>
                </div>

                <div className="flex flex-col items-center gap-2">
                  {activeHold.pixCopiaECola ? (
                    <>
                      <img
                        src={
                          activeHold.pixQrCodeUrl ||
                          buildQrImageUrl(activeHold.pixCopiaECola, 200)
                        }
                        alt="QR Code PIX Banco Inter"
                        className="w-44 h-44 rounded-2xl bg-white p-2"
                      />
                      <span className="text-xs text-[#E5C98B] font-semibold text-center">
                        Escaneie no app do seu banco (PIX) ou veja no seu WhatsApp
                      </span>
                    </>
                  ) : (
                    res?.portalFullUrl && (
                      <img
                        src={buildQrImageUrl(res.portalFullUrl, 180)}
                        alt="Abrir Portal da Reserva"
                        className="w-40 h-40 rounded-2xl bg-white p-2"
                      />
                    )
                  )}
                </div>
              </div>
            ) : (
              <div className="space-y-5">
                <div>
                  <p className="text-xs font-bold uppercase tracking-widest text-[#E5C98B] mb-2.5">
                    Quantas diárias extras deseja acrescentar?
                  </p>
                  <div className="flex flex-wrap gap-3">
                    {[1, 2, 3, 4, 5].map((n) => (
                      <button
                        key={n}
                        type="button"
                        data-tv-focusable="true"
                        data-tv-autofocus={n === 1 ? "true" : undefined}
                        onClick={() => setExtraNightsCount(n)}
                        className={`px-5 py-3 rounded-xl font-bold text-sm border ${
                          extraNightsCount === n
                            ? "bg-[#C5A059] text-[#091E26] border-[#E5C98B]"
                            : "bg-[#06151B] text-white border-[#C5A059]/30"
                        } ${tvFocusClass}`}
                      >
                        +{n} {n === 1 ? "Diária" : "Diárias"}
                      </button>
                    ))}
                  </div>
                </div>

                {extendPreview && (
                  <div className="rounded-xl bg-[#06151B] border border-[#C5A059]/30 p-5 space-y-2">
                    {extendPreview.available ? (
                      <>
                        <div className="flex items-center justify-between">
                          <span className="text-sm text-[#CBD5E1]">Nova Data de Check-out:</span>
                          <strong className="text-base text-white">
                            {String(extendPreview.newDates?.checkoutDate || "")
                              .split("-")
                              .reverse()
                              .join("/")}{" "}
                            até as {res?.checkoutTime || "12:00"}
                          </strong>
                        </div>
                        <div className="flex items-center justify-between">
                          <span className="text-sm text-[#CBD5E1]">Valor das Diárias Extras (PIX):</span>
                          <strong className="text-xl font-mono text-[#E5C98B]">
                            {formatBRL(extendPreview.additionalAmountToPay || 0)}
                          </strong>
                        </div>
                        <p className="text-xs text-[#CBD5E1] pt-1">
                          Ao confirmar, abrimos uma <strong>Pré-Reserva de Extensão</strong> com prazo para pagamento PIX. Após o pagamento, você recebe no WhatsApp o link para atualizar o check-in e a recepção é notificada.
                        </p>
                      </>
                    ) : (
                      <p className="text-sm text-[#EF4444] font-semibold">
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
                    className={`px-6 py-3 rounded-xl bg-gradient-to-r from-[#C5A059] to-[#E5C98B] text-[#091E26] font-extrabold text-sm disabled:opacity-40 ${tvFocusClass}`}
                  >
                    Gerar Pré-Reserva de +{extraNightsCount} {extraNightsCount === 1 ? "Diária" : "Diárias"}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* ── SEÇÃO: WI-FI QR CODE AMPLIADO ────────────────────────────────── */}
        {section === "wifi" && (
          <div className="max-w-2xl mx-auto w-full rounded-2xl bg-[#091E26]/95 border border-[#C5A059]/45 p-8 text-center space-y-5">
            <Wifi className="w-10 h-10 text-[#C5A059] mx-auto" />
            <h2 className="text-2xl font-extrabold text-white">Conecte-se ao Wi-Fi sem Digitar</h2>
            <p className="text-sm text-[#CBD5E1]">
              Aponte a câmera do seu celular para o QR Code abaixo para conectar automaticamente:
            </p>
            <div className="inline-block p-3 rounded-2xl bg-white shadow-xl">
              <img
                src={buildQrImageUrl(tvData?.wifi?.qrPayload || "https://corpflats.com.br", 220)}
                alt="QR Code Wi-Fi"
                className="w-52 h-52"
              />
            </div>
            <div className="grid grid-cols-2 gap-4 text-left bg-[#06151B] rounded-xl p-4 border border-[#C5A059]/30">
              <div>
                <p className="text-xs uppercase tracking-wider text-[#E5C98B] font-bold">Rede (SSID)</p>
                <p className="text-lg font-bold text-white mt-0.5">{tvData?.wifi?.ssid}</p>
              </div>
              <div>
                <p className="text-xs uppercase tracking-wider text-[#E5C98B] font-bold">Senha</p>
                <p className="text-lg font-mono font-bold text-white mt-0.5">{tvData?.wifi?.password}</p>
              </div>
            </div>
          </div>
        )}

        {/* ── SEÇÃO: GUIA LOCAL & LAZER SOHO ───────────────────────────────── */}
        {section === "guide" && (
          <div className="max-w-5xl mx-auto w-full space-y-4">
            <h2 className="text-2xl font-extrabold text-white flex items-center gap-2.5">
              <Compass className="w-7 h-7 text-[#C5A059]" />
              <span>Lazer no Edifício & Guia Local</span>
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {(tvData?.entertainment?.localPartners || []).map((partner: any, idx: number) => (
                <div
                  key={partner.id || idx}
                  tabIndex={-1}
                  data-tv-focusable="true"
                  data-tv-autofocus={idx === 0 ? "true" : undefined}
                  className={`rounded-2xl bg-[#091E26]/95 border border-[#C5A059]/35 p-5 flex items-center justify-between gap-4 ${tvFocusClass}`}
                >
                  <div className="space-y-1.5">
                    <Badge className="bg-[#C5A059]/15 text-[#E5C98B] border border-[#C5A059]/35 text-[10px]">
                      {partner.category}
                    </Badge>
                    <h3 className="text-lg font-bold text-white">{partner.name}</h3>
                    <p className="text-xs text-[#CBD5E1] leading-relaxed">{partner.description}</p>
                    {partner.highlight && (
                      <p className="text-xs font-semibold text-[#34D399] pt-0.5">{partner.highlight}</p>
                    )}
                  </div>
                  {partner.url && (
                    <div className="shrink-0 text-center space-y-1">
                      <img
                        src={buildQrImageUrl(partner.url, 110)}
                        alt={partner.name}
                        className="w-24 h-24 rounded-xl bg-white p-1"
                      />
                      <span className="text-[10px] text-[#E5C98B] block">Ler no celular</span>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* ── SEÇÃO: CHECK-OUT EXPRESS COM 1 CLIQUE ────────────────────────── */}
        {section === "checkout" && (
          <div className="max-w-2xl mx-auto w-full rounded-2xl bg-[#091E26]/95 border border-[#2DD4BF]/50 p-8 space-y-6 text-center">
            <LogOut className="w-12 h-12 text-[#2DD4BF] mx-auto" />
            <h2 className="text-2xl font-extrabold text-white">Já está deixando o Flat {flatNum}?</h2>
            <p className="text-sm text-[#CBD5E1] leading-relaxed">
              Ao confirmar sua saída abaixo, nossa recepção e governança são avisadas na hora, seus logins de streaming nesta TV são limpos automaticamente por privacidade e, caso haja consumo de frigobar, enviaremos o link de fechamento no seu WhatsApp após a conferência.
            </p>
            <div className="flex items-center justify-center gap-4 pt-2">
              <button
                type="button"
                data-tv-focusable="true"
                onClick={() => setSection("home")}
                className={`px-5 py-3 rounded-xl bg-[#06151B] border border-white/20 text-sm font-bold text-white ${tvFocusClass}`}
              >
                Ainda estou no Flat
              </button>
              <button
                type="button"
                data-tv-focusable="true"
                data-tv-autofocus="true"
                disabled={busyAction}
                onClick={handleExpressCheckout}
                className={`px-6 py-3 rounded-xl bg-[#2DD4BF] text-[#091E26] font-extrabold text-sm ${tvFocusClass}`}
              >
                Confirmar Minha Saída (Check-out)
              </button>
            </div>
          </div>
        )}

        {/* Rodapé Discreto */}
        <footer className="pt-2 border-t border-white/10 flex flex-wrap items-center justify-between gap-2 text-xs text-[#CBD5E1]">
          <span>Atendimento & Recepção Digital 24h no WhatsApp: (22) 99712-4021</span>
          <span>Navegue com as setas do controle remoto • OK seleciona • Voltar retorna</span>
        </footer>
      </main>

      {/* Modal Informativo ao Clicar num Streaming no Navegador Desktop (Fora da Android TV Box) */}
      {launchedAppModal && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-6">
          <div className="max-w-md w-full rounded-2xl bg-[#091E26] border border-[#C5A059]/50 p-6 space-y-4 text-center shadow-2xl">
            <Sparkles className="w-8 h-8 text-[#E5C98B] mx-auto" />
            <h3 className="text-xl font-extrabold text-white">Abrindo {launchedAppModal.name}</h3>
            <p className="text-xs text-[#CBD5E1] leading-relaxed">
              Na Android TV Box do flat, este botão abre diretamente o aplicativo oficial{" "}
              <span className="font-mono text-[#E5C98B]">{launchedAppModal.packageName}</span> em 4K. Como você está testando no computador, você pode abrir a versão web em nova aba:
            </p>
            <div className="flex items-center justify-center gap-3 pt-2">
              <button
                type="button"
                data-tv-focusable="true"
                onClick={() => setLaunchedAppModal(null)}
                className={`px-4 py-2 rounded-xl bg-[#06151B] border border-white/20 text-xs font-bold text-white ${tvFocusClass}`}
              >
                Fechar
              </button>
              {launchedAppModal.webUrl && (
                <a
                  href={launchedAppModal.webUrl}
                  target="_blank"
                  rel="noreferrer"
                  onClick={() => setLaunchedAppModal(null)}
                  className="px-4 py-2 rounded-xl bg-[#C5A059] text-[#091E26] text-xs font-extrabold inline-flex items-center gap-1.5"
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
