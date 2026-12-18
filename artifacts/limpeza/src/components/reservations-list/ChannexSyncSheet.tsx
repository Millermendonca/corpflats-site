import React, { useState, useEffect, useCallback } from "react";
import {
  RefreshCw,
  Zap,
  Sparkles,
  ExternalLink,
  Settings,
  Terminal,
  ShieldCheck,
  HelpCircle,
  Eye,
  PowerOff,
  Copy,
  Check,
  CreditCard,
  Webhook,
  Activity,
  SlidersHorizontal,
  AlertTriangle,
  MessageSquare
} from "lucide-react";
import { useLocation } from "wouter";
import { navigateFromOverlay } from "@/lib/back-navigation";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
} from "@/components/ui/sheet";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { WbpIntegrationMode } from "@/components/wbp/types";
import { useToast } from "@/hooks/use-toast";

interface ChannexTaskLog {
  id: string;
  timestamp: string;
  endpoint: string;
  taskIds: string[];
  valuesCount: number;
  dateFrom: string;
  dateTo: string;
  trigger: string;
  status: string;
}

interface ChannexDiagnostics {
  environment?: string;
  property?: {
    id: string;
    title: string;
    currency: string;
    timezone: string;
    propertyType: string;
    stateLength: number;
    propertySetupValid: boolean;
  } | null;
  webhooks?: Array<{ id: string; callbackUrl: string; eventMask?: string; isActive: boolean; isSigned: boolean; sendData?: boolean; supportsMessages?: boolean }>;
  messagesWebhookReady?: boolean;
  installedApps?: Array<{ id: string; code: string; isActive: boolean }>;
  channels?: Array<{ id: string; title: string; channel: string; isActive: boolean }>;
  unackedFeedCount?: number;
}

interface ChannexSyncSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialMode?: WbpIntegrationMode;
  pendingQuarantineCount: number;
  onRefreshCentral: () => Promise<void> | void;
}

export const ChannexSyncSheet: React.FC<ChannexSyncSheetProps> = ({
  open,
  onOpenChange,
  initialMode = "observe",
  pendingQuarantineCount,
  onRefreshCentral,
}) => {
  const [, setLocation] = useLocation();
  const { toast } = useToast();
  const [mode, setMode] = useState<WbpIntegrationMode>(initialMode);
  const [isSavingMode, setIsSavingMode] = useState(false);
  const [isPolling, setIsPolling] = useState(false);
  const [isSyncingMessages, setIsSyncingMessages] = useState(false);
  const [isSyncingAri, setIsSyncingAri] = useState(false);
  const [isSettingUp, setIsSettingUp] = useState(false);
  const [isSyncingChannelRules, setIsSyncingChannelRules] = useState(false);
  const [channelSyncResult, setChannelSyncResult] = useState<any>(null);
  const [isLoadingDiag, setIsLoadingDiag] = useState(false);
  const [channexConfig, setChannexConfig] = useState<any>(null);
  const [diagnostics, setDiagnostics] = useState<ChannexDiagnostics | null>(null);
  const [taskLogs, setTaskLogs] = useState<ChannexTaskLog[]>([]);
  const [iframeUrl, setIframeUrl] = useState("");
  const [iframeTarget, setIframeTarget] = useState<string>("/channels");
  const [iframeOpen, setIframeOpen] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [applyOtaMarkup, setApplyOtaMarkup] = useState<boolean>(false);
  const [tariffSettings, setTariffSettings] = useState<any>(null);
  const [isSavingMarkup, setIsSavingMarkup] = useState(false);

  const loadChannexTelemetry = useCallback(async () => {
    try {
      const [modeRes, chxRes, tarRes] = await Promise.all([
        fetch("/api/wbp/mode"),
        fetch("/api/wbp/channex/config"),
        fetch("/api/tariffs/settings"),
      ]);
      if (modeRes.ok) {
        const md = await modeRes.json();
        if (md?.mode) setMode(md.mode);
      }
      if (chxRes.ok) {
        const cd = await chxRes.json();
        if (cd?.config) setChannexConfig(cd.config);
        if (Array.isArray(cd?.taskLogs)) setTaskLogs(cd.taskLogs);
      }
      if (tarRes.ok) {
        const td = await tarRes.json();
        if (td?.settings) {
          setTariffSettings(td.settings);
          if (typeof td.settings.applyPlatformCommissionToOtaSync === "boolean") {
            setApplyOtaMarkup(td.settings.applyPlatformCommissionToOtaSync);
          }
        }
      }
    } catch {
      // Resilient silent fallback
    }
  }, []);

  const handleToggleOtaMarkup = async (nextVal: boolean) => {
    setApplyOtaMarkup(nextVal);
    setIsSavingMarkup(true);
    try {
      const res = await fetch("/api/tariffs/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ applyPlatformCommissionToOtaSync: nextVal }),
      });
      if (res.ok) {
        toast({
          title: nextVal ? "Comissão OTA ativa no envio base" : "Tarifa exata do PMS ativa no envio à Channex",
          description: nextVal
            ? "O PMS embutirá o markup OTA sobre a tarifa base antes de enviar à Channex."
            : "O PMS enviará a tarifa exata cadastrada (ideal para modificadores por canal na Channex).",
        });
      }
    } catch {
      toast({ title: "Erro ao atualizar política de comissão OTA", variant: "destructive" });
    } finally {
      setIsSavingMarkup(false);
    }
  };

  const loadDiagnostics = useCallback(async () => {
    setIsLoadingDiag(true);
    try {
      const res = await fetch("/api/wbp/channex/diagnostics");
      if (res.ok) {
        const data = await res.json();
        if (data?.success) setDiagnostics(data);
      }
    } catch {
      // silent
    } finally {
      setIsLoadingDiag(false);
    }
  }, []);

  useEffect(() => {
    if (open) {
      loadChannexTelemetry();
      loadDiagnostics();
    }
  }, [open, loadChannexTelemetry, loadDiagnostics]);

  const handleSaveMode = async (nextMode: WbpIntegrationMode) => {
    setMode(nextMode);
    setIsSavingMode(true);
    try {
      const res = await fetch("/api/wbp/mode", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: nextMode }),
      });
      if (res.ok) {
        toast({
          title: "Modo Channex atualizado",
          description: `Operação alterada para ${nextMode.toUpperCase()}.`,
        });
      }
    } catch {
      toast({
        title: "Erro ao salvar modo",
        description: "Não foi possível comunicar com o servidor.",
        variant: "destructive",
      });
    } finally {
      setIsSavingMode(false);
    }
  };

  const handlePollFeed = async () => {
    setIsPolling(true);
    try {
      const res = await fetch("/api/wbp/channex/poll-feed", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ bypassSwitch: true }),
      });
      const data = await res.json().catch(() => ({}));
      if (data?.error) {
        toast({ title: "Aviso no Feed Channex", description: data.error });
      } else {
        const capturedPhones = Number(data?.otaChatMessages?.capturedCount || 0);
        toast({
          title: "Feed de reservas consultado!",
          description: `${data?.processedCount ?? 0} revisões processadas na Channex.io${capturedPhones > 0 ? ` • ${capturedPhones} telefone(s) capturado(s) do chat OTA` : ""}.`,
        });
      }
      await loadChannexTelemetry();
      await onRefreshCentral();
    } catch {
      toast({ title: "Consulta de revisões disparada" });
    } finally {
      setIsPolling(false);
    }
  };

  const handleSyncOtaChatMessages = async () => {
    setIsSyncingMessages(true);
    try {
      const res = await fetch("/api/wbp/channex/sync-messages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ repairWebhook: true, bypassSwitch: true }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data?.success === false) {
        toast({
          title: "Erro ao sincronizar chat OTA",
          description: data?.error || "Não foi possível consultar mensagens na Channex.",
          variant: "destructive",
        });
        return;
      }
      const captured = Number(data?.capturedCount || 0);
      const scanned = Number(data?.scannedBookings || 0);
      const repaired = Boolean(data?.webhookRepair?.updated);
      toast({
        title: captured > 0 ? `${captured} telefone(s) capturado(s) do chat OTA!` : "Varredura de Chat OTA concluída",
        description: `${scanned} reserva(s) pendente(s) verificada(s)${repaired ? " • Webhook atualizado para receber evento 'message' em tempo real" : ""}.`,
      });
      await loadDiagnostics();
      await onRefreshCentral();
    } catch {
      toast({ title: "Erro ao sincronizar mensagens do chat OTA", variant: "destructive" });
    } finally {
      setIsSyncingMessages(false);
    }
  };

  const handleFullSyncAri = async () => {
    setIsSyncingAri(true);
    try {
      const res = await fetch("/api/wbp/channex/full-sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ days: 500, bypassSwitch: true }),
      });
      const data = await res.json().catch(() => ({}));
      if (data?.error) {
        toast({ title: "Aviso no Full Sync", description: data.error, variant: "destructive" });
      } else {
        toast({
          title: "Full Sync 500 dias concluído em 2 chamadas!",
          description: `Avail: ${data?.availabilityTaskIds?.[0] || "OK"} • Rest: ${data?.restrictionsTaskIds?.[0] || "OK"}`,
        });
      }
      await loadChannexTelemetry();
    } catch {
      toast({ title: "Sincronização ARI disparada" });
    } finally {
      setIsSyncingAri(false);
    }
  };

  const handleAutoSetup = async () => {
    setIsSettingUp(true);
    try {
      const res = await fetch("/api/wbp/channex/auto-setup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ bypassSwitch: true }),
      });
      const data = await res.json().catch(() => ({}));
      if (data?.success) {
        toast({
          title: "Inventário configurado!",
          description: "2 Room Types (Flat Queen + Flat 2 Solteiro) e 6 Rate Plans sincronizados na Channex.",
        });
        await loadChannexTelemetry();
        await loadDiagnostics();
      } else {
        toast({
          title: "Verifique a chave Channex",
          description: data?.error || "Configure CHANNEX_API_KEY antes do Auto-Setup.",
          variant: "destructive",
        });
      }
    } finally {
      setIsSettingUp(false);
    }
  };

  const formatDerivedRulesText = (rules: any): string => {
    if (!Array.isArray(rules) || rules.length === 0) return "";
    return rules
      .map((r: any) => {
        const pct = Array.isArray(r) ? r[1] : r?.value;
        if (pct === undefined || pct === null) return "";
        const num = Number(pct);
        const formatted = Number.isFinite(num)
          ? num.toFixed(2).replace(".", ",")
          : String(pct).replace(".", ",");
        return `+${formatted}%`;
      })
      .filter(Boolean)
      .join("/");
  };

  const handleSyncChannelRules = async () => {
    setIsSyncingChannelRules(true);
    try {
      const res = await fetch("/api/wbp/channex/channel-pricing", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          force: true,
          forceChannelSync: true,
          bypassSwitch: true,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data?.success === false) {
        toast({
          title: "Erro ao sincronizar regras dos canais",
          description: data?.error || "Não foi possível sincronizar os canais na Channex.io.",
          variant: "destructive",
        });
        return;
      }

      const sync = data?.channexChannelSync || {};
      const results = sync?.results || {};
      const warnings = Array.isArray(sync?.warnings) ? sync.warnings : [];

      const b1Rules = formatDerivedRulesText(results?.bookingSemCafe?.derivedRateRules);
      const b2Rules = formatDerivedRulesText(results?.bookingComCafe?.derivedRateRules);
      const b2Offset = results?.bookingComCafeOffset;
      const airbnbSum = results?.airbnbListingFees?.summary;
      const airbnbListingsCount = Array.isArray(results?.airbnbListingFees?.results)
        ? results.airbnbListingFees.results.length
        : 0;

      const summaryParts: string[] = [];
      if (b1Rules) summaryParts.push(`Booking #1 ${b1Rules}`);
      if (b2Offset?.ok) {
        summaryParts.push(
          `Booking #2 ${b2Rules ? `${b2Rules} ` : ""}offset=${b2Offset.offset ?? 2}/max=${b2Offset.maxAvailability ?? 4}`
        );
      } else if (b2Rules) {
        summaryParts.push(`Booking #2 ${b2Rules}`);
      }
      if (airbnbSum) {
        summaryParts.push(
          `Airbnb fees ${airbnbSum.cleaningGrossSemCafe ?? 62}/${airbnbSum.cleaningGrossComCafe ?? 0}/${airbnbSum.petGross ?? 49}/${airbnbSum.extraGuestGrossComCafe ?? 30}`
        );
      }

      setChannelSyncResult({
        syncedAt: new Date().toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", second: "2-digit" }),
        connected: Boolean(sync?.connected),
        attempted: Boolean(sync?.attempted),
        b1Label: b1Rules ? `Booking #1 ${b1Rules}` : null,
        b2Label: b2Offset?.ok
          ? `Booking #2 ${b2Rules ? `${b2Rules} • ` : ""}offset=${b2Offset.offset ?? 2}/max=${b2Offset.maxAvailability ?? 4}`
          : b2Rules
            ? `Booking #2 ${b2Rules}`
            : null,
        airbnbLabel: airbnbSum
          ? `Airbnb fees ${airbnbSum.cleaningGrossSemCafe ?? 62}/${airbnbSum.cleaningGrossComCafe ?? 0}/${airbnbSum.petGross ?? 49}/${airbnbSum.extraGuestGrossComCafe ?? 30}${airbnbSum.twinBookingLeadTimeHours !== undefined ? ` • lead_time=${airbnbSum.twinBookingLeadTimeHours}h` : ""}${airbnbListingsCount > 0 ? ` (${airbnbListingsCount} anúncios)` : ""}`
          : null,
        warnings,
      });

      toast({
        title: warnings.length > 0
          ? "Regras de Canais Sincronizadas com Avisos"
          : "Regras de Canais Sincronizadas na Channex!",
        description: summaryParts.length > 0
          ? summaryParts.join(" • ")
          : sync?.connected === false
            ? "Channex não conectada (configure API Key e Property ID)."
            : "Configurações processadas na Channex.io.",
        variant: warnings.length > 0 && summaryParts.length === 0 ? "destructive" : "default",
      });

      await loadChannexTelemetry();
      await loadDiagnostics();
    } catch {
      toast({
        title: "Erro de comunicação ao sincronizar canais",
        variant: "destructive",
      });
    } finally {
      setIsSyncingChannelRules(false);
    }
  };

  const handleOpenIframe = async (redirectTo: string = "/channels") => {
    setIframeTarget(redirectTo);
    try {
      const res = await fetch("/api/wbp/channex/iframe-token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ bypassSwitch: true, redirectTo }),
      });
      const data = await res.json().catch(() => ({}));
      if (data?.iframeUrl) {
        setIframeUrl(data.iframeUrl);
        setIframeOpen(true);
      } else {
        toast({
          title: "Token indisponível",
          description: data?.error || "Configure Property ID e CHANNEX_API_KEY nas configurações.",
          variant: "destructive",
        });
      }
    } catch {
      toast({ title: "Erro ao abrir IFrame Channex", variant: "destructive" });
    }
  };

  const handleCopy = (value: string) => {
    if (!value) return;
    navigator.clipboard?.writeText(value);
    setCopiedId(value);
    setTimeout(() => setCopiedId(null), 2000);
  };

  const activeWebhook = diagnostics?.webhooks?.find((w) => w.isActive);
  const messagesWebhookReady = Boolean(diagnostics?.messagesWebhookReady ?? activeWebhook?.supportsMessages);
  const hasBookingCrs = Boolean(diagnostics?.installedApps?.some((a) => a.code === "booking_crs"));
  const hasPciApp = Boolean(diagnostics?.installedApps?.some((a) => a.code === "channex_pci"));

  const extractEntityId = (val: any): string => {
    if (!val) return "";
    if (typeof val === "string") return val;
    if (typeof val === "object") return String(val.id || val.roomTypeId || val.ratePlanId || val.channexId || "");
    return "";
  };

  const queenRoomTypeId =
    extractEntityId(channexConfig?.roomTypes?.queen) ||
    extractEntityId(channexConfig?.roomTypes?.flat_queen) ||
    channexConfig?.roomTypeQueenId ||
    channexConfig?.roomTypeId ||
    "";
  const twinRoomTypeId =
    extractEntityId(channexConfig?.roomTypes?.twin) ||
    extractEntityId(channexConfig?.roomTypes?.flat_twin) ||
    extractEntityId(channexConfig?.roomTypes?.two_single) ||
    channexConfig?.roomTypeTwinId ||
    "";

  const rpMap = channexConfig?.ratePlans || {};
  const ratePlanEntries = [
    {
      key: "queen_sem_cafe",
      label: "Flat Queen • Sem Café",
      meta: "Booking 13017905 & Airbnb 1304",
      id: extractEntityId(rpMap.queen_sem_cafe) || channexConfig?.ratePlanQueenSemCafeId || channexConfig?.ratePlanSemCafeId || "",
    },
    {
      key: "queen_com_cafe",
      label: "Flat Queen • Com Café",
      meta: "Booking 7534145 • Limpeza R$ 0",
      id: extractEntityId(rpMap.queen_com_cafe) || channexConfig?.ratePlanQueenComCafeId || channexConfig?.ratePlanComCafeId || "",
    },
    {
      key: "queen_airbnb_com_cafe",
      label: "Flat Queen • Airbnb Com Café",
      meta: "Airbnb 512 • stop_sell ≤ buffer",
      id: extractEntityId(rpMap.queen_airbnb_com_cafe) || channexConfig?.ratePlanQueenAirbnbComCafeId || "",
    },
    {
      key: "twin_sem_cafe",
      label: "Flat 2 Solteiro • Sem Café",
      meta: "Booking 13017905 & Airbnb 715",
      id: extractEntityId(rpMap.twin_sem_cafe) || channexConfig?.ratePlanTwinSemCafeId || "",
    },
    {
      key: "twin_com_cafe",
      label: "Flat 2 Solteiro • Com Café",
      meta: "Booking 7534145 • Limpeza R$ 0",
      id: extractEntityId(rpMap.twin_com_cafe) || channexConfig?.ratePlanTwinComCafeId || "",
    },
    {
      key: "twin_airbnb_com_cafe",
      label: "Flat 2 Solteiro • Airbnb Com Café",
      meta: "Airbnb 113 • stop_sell ≤ buffer",
      id: extractEntityId(rpMap.twin_airbnb_com_cafe) || channexConfig?.ratePlanTwinAirbnbComCafeId || "",
    },
  ];
  const configuredRoomTypesCount = [queenRoomTypeId, twinRoomTypeId].filter(Boolean).length;
  const configuredRatePlansCount = ratePlanEntries.filter((rp) => Boolean(rp.id)).length;

  const activeTwinCutoffHour = Number(tariffSettings?.twinCutoffHour ?? 11);
  const activeComCafeBuffer = Number(tariffSettings?.airbnbComCafeStopSellThreshold ?? 2);
  const activeGeniusMarkupPct = Number(tariffSettings?.bookingGeniusMarkupPct ?? 17.65);
  const activeTwinSurcharge = Number(tariffSettings?.twinSurchargePerNight ?? 20);

  return (
    <>
      <Sheet open={open} onOpenChange={onOpenChange}>
        <SheetContent className="w-full sm:max-w-lg overflow-y-auto">
          <SheetHeader className="pb-4 border-b">
            <div className="flex items-center justify-between gap-2 pr-6">
              <SheetTitle className="text-lg font-black flex items-center gap-2">
                <Settings className="w-5 h-5 text-[#0F3D4C] dark:text-[#E5C98B]" />
                Sincronização OTAs & Channex.io
              </SheetTitle>
              <div className="flex items-center gap-1.5">
                <Badge className="bg-[#091E26] text-[#E5C98B] border border-[#C5A059]/40 text-[10px] font-bold uppercase">
                  {channexConfig?.environment || "staging"}
                </Badge>
                {pendingQuarantineCount > 0 && (
                  <Badge className="bg-rose-600 text-white text-[10px] font-bold">
                    {pendingQuarantineCount} Quarentena
                  </Badge>
                )}
              </div>
            </div>
            <SheetDescription className="text-xs">
              Controles de ingestão Booking.com / Airbnb, modo operacional, cofre Channex PCI e auditoria ARI de 500 dias.
            </SheetDescription>
          </SheetHeader>

          <div className="space-y-5 py-5">
            {/* Ações Rápidas de Sincronização */}
            <div className="space-y-2.5">
              <h4 className="text-xs font-black uppercase tracking-wider text-muted-foreground">
                Ações Imediatas de Canal
              </h4>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={handlePollFeed}
                  disabled={isPolling}
                  className="justify-start gap-2 h-9 text-xs font-bold rounded-xl"
                >
                  <RefreshCw className={`w-3.5 h-3.5 text-emerald-600 ${isPolling ? "animate-spin" : ""}`} />
                  {isPolling ? "Consultando Feed..." : "Consultar Feed Agora"}
                </Button>

                <Button
                  size="sm"
                  onClick={handleFullSyncAri}
                  disabled={isSyncingAri}
                  className="justify-start gap-2 h-9 text-xs font-bold rounded-xl bg-[#0F3D4C] hover:bg-[#091E26] text-white border border-[#C5A059]/40"
                >
                  <Zap className={`w-3.5 h-3.5 text-[#E5C98B] ${isSyncingAri ? "animate-spin" : ""}`} />
                  {isSyncingAri ? "Sincronizando..." : "Full Sync 500d (2 Calls)"}
                </Button>

                <Button
                  variant="outline"
                  size="sm"
                  onClick={handleAutoSetup}
                  disabled={isSettingUp}
                  className="justify-start gap-2 h-9 text-xs font-semibold rounded-xl"
                >
                  <Sparkles className={`w-3.5 h-3.5 text-[#C5A059] ${isSettingUp ? "animate-spin" : ""}`} />
                  {isSettingUp ? "Configurando..." : "Auto-Setup 19 Flats"}
                </Button>

                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => handleOpenIframe("/channels")}
                  className="justify-start gap-2 h-9 text-xs font-semibold rounded-xl"
                >
                  <ExternalLink className="w-3.5 h-3.5 text-[#0F3D4C] dark:text-[#E5C98B]" />
                  Canais OTA (IFrame)
                </Button>

                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => handleOpenIframe("/inventory")}
                  className="justify-start gap-2 h-9 text-xs font-semibold rounded-xl"
                >
                  <Activity className="w-3.5 h-3.5 text-[#0F3D4C] dark:text-[#E5C98B]" />
                  Inventário 19 Flats (IFrame)
                </Button>

                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => handleOpenIframe("/bookings")}
                  className="justify-start gap-2 h-9 text-xs font-semibold rounded-xl"
                >
                  <CreditCard className="w-3.5 h-3.5 text-[#C5A059]" />
                  Reservas & Cartões PCI
                </Button>

                <Button
                  variant="outline"
                  size="sm"
                  onClick={handleSyncOtaChatMessages}
                  disabled={isSyncingMessages}
                  className="justify-start gap-2 h-9 text-xs font-bold rounded-xl border-[#C5A059]/45 sm:col-span-2"
                >
                  <MessageSquare className={`w-3.5 h-3.5 text-[#0F3D4C] dark:text-[#E5C98B] ${isSyncingMessages ? "animate-pulse" : ""}`} />
                  {isSyncingMessages ? "Varrendo Chat Airbnb / Booking..." : "Sincronizar Chat OTA (Capturar Telefones + Webhook)"}
                </Button>
              </div>

              {/* Botão Executivo: Sincronizar Regras de Canais (Markup + Buffer Com Café + Fees Airbnb) */}
              <Button
                size="sm"
                onClick={handleSyncChannelRules}
                disabled={isSyncingChannelRules}
                data-testid="btn-sync-channex-channel-rules"
                className="w-full justify-center gap-2 h-10 text-xs font-extrabold rounded-xl bg-gradient-to-r from-[#091E26] via-[#0F3D4C] to-[#091E26] hover:from-[#0F3D4C] hover:to-[#091E26] text-white border border-[#C5A059]/60 shadow-sm"
              >
                <SlidersHorizontal className={`w-3.5 h-3.5 text-[#E5C98B] shrink-0 ${isSyncingChannelRules ? "animate-spin" : ""}`} />
                <span className="truncate">
                  {isSyncingChannelRules
                    ? "Sincronizando Regras dos Canais..."
                    : "Sincronizar Regras de Canais (Markup + Buffer Com Café + Fees Airbnb)"}
                </span>
              </Button>

              {channelSyncResult && (
                <div
                  data-testid="channex-channel-rules-result"
                  className="rounded-xl bg-[#091E26] text-white border border-[#C5A059]/50 p-3 space-y-2 text-[11px]"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-black uppercase tracking-widest text-[#E5C98B]">
                      Retorno da Sincronização de Canais
                    </span>
                    <div className="flex items-center gap-1.5">
                      <Badge
                        className={
                          channelSyncResult.warnings?.length > 0
                            ? "bg-amber-600 text-white text-[9.5px] font-bold"
                            : channelSyncResult.connected
                              ? "bg-emerald-600 text-white text-[9.5px] font-bold"
                              : "bg-slate-600 text-white text-[9.5px] font-bold"
                        }
                      >
                        {channelSyncResult.warnings?.length > 0
                          ? `${channelSyncResult.warnings.length} aviso(s)`
                          : channelSyncResult.connected
                            ? "OK"
                            : "Desconectado"}
                      </Badge>
                      <span className="font-mono text-[10px] text-[#CBD5E1]">{channelSyncResult.syncedAt}</span>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {channelSyncResult.b1Label && (
                      <Badge className="bg-[#0F3D4C] text-[#E5C98B] border border-[#C5A059]/45 text-[10px] font-bold font-mono">
                        🏨 {channelSyncResult.b1Label}
                      </Badge>
                    )}
                    {channelSyncResult.b2Label && (
                      <Badge className="bg-[#0F3D4C] text-[#E5C98B] border border-[#C5A059]/45 text-[10px] font-bold font-mono">
                        ☕ {channelSyncResult.b2Label}
                      </Badge>
                    )}
                    {channelSyncResult.airbnbLabel && (
                      <Badge className="bg-[#0F3D4C] text-[#F8FAFC] border border-[#C5A059]/45 text-[10px] font-bold font-mono">
                        🏠 {channelSyncResult.airbnbLabel}
                      </Badge>
                    )}
                    {!channelSyncResult.b1Label && !channelSyncResult.b2Label && !channelSyncResult.airbnbLabel && (
                      <span className="text-[11px] text-[#CBD5E1]">
                        {channelSyncResult.connected
                          ? "Nenhum canal elegível atualizado nesta execução."
                          : "Configure CHANNEX_API_KEY e Property ID para sincronizar os canais."}
                      </span>
                    )}
                  </div>

                  {Array.isArray(channelSyncResult.warnings) && channelSyncResult.warnings.length > 0 && (
                    <div className="rounded-lg bg-amber-500/15 border border-amber-400/40 p-2 space-y-1 text-[10.5px] text-amber-200">
                      <div className="font-bold flex items-center gap-1 text-amber-300">
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                        <span>Avisos da Channex:</span>
                      </div>
                      {channelSyncResult.warnings.map((w: string, i: number) => (
                        <div key={i} className="font-mono text-[10px] break-words">• {w}</div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Modo Operacional */}
            <div className="space-y-2.5 pt-2 border-t">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-black uppercase tracking-wider text-muted-foreground">
                  Modo do Channel Manager
                </h4>
                {isSavingMode && <span className="text-[11px] text-muted-foreground">Salvando...</span>}
              </div>

              <RadioGroup
                value={mode}
                onValueChange={(v) => handleSaveMode(v as WbpIntegrationMode)}
                className="space-y-2"
              >
                <div className="flex items-start space-x-2.5 p-2.5 rounded-xl border bg-emerald-500/5 border-emerald-500/30">
                  <RadioGroupItem value="auto" id="chx-mode-auto" className="mt-0.5" />
                  <Label htmlFor="chx-mode-auto" className="cursor-pointer space-y-0.5">
                    <div className="text-xs font-bold text-emerald-700 dark:text-emerald-300 flex items-center gap-1.5">
                      <ShieldCheck className="w-3.5 h-3.5" />
                      Automático (Produção / Certificação)
                    </div>
                    <p className="text-[11px] text-muted-foreground font-normal">
                      Importa reservas OTA direto no Mapa/Lista, envia deltas ARI automaticamente e isola conflitos na aba Quarentena.
                    </p>
                  </Label>
                </div>

                <div className="flex items-start space-x-2.5 p-2.5 rounded-xl border">
                  <RadioGroupItem value="observe" id="chx-mode-obs" className="mt-0.5" />
                  <Label htmlFor="chx-mode-obs" className="cursor-pointer space-y-0.5">
                    <div className="text-xs font-bold flex items-center gap-1.5">
                      <Eye className="w-3.5 h-3.5 text-amber-600" />
                      Somente Observar (Homologação)
                    </div>
                    <p className="text-[11px] text-muted-foreground font-normal">
                      Recebe o feed das OTAs para conferência sem bloquear calendário automaticamente.
                    </p>
                  </Label>
                </div>

                <div className="flex items-start space-x-2.5 p-2.5 rounded-xl border">
                  <RadioGroupItem value="off" id="chx-mode-off" className="mt-0.5" />
                  <Label htmlFor="chx-mode-off" className="cursor-pointer space-y-0.5">
                    <div className="text-xs font-bold flex items-center gap-1.5 text-muted-foreground">
                      <PowerOff className="w-3.5 h-3.5" />
                      Desligado
                    </div>
                    <p className="text-[11px] text-muted-foreground font-normal">
                      Pausa sincronização automática de disponibilidade, tarifas e webhooks.
                    </p>
                  </Label>
                </div>
              </RadioGroup>

              <div
                className={`p-3 rounded-xl border space-y-2 ${
                  !applyOtaMarkup
                    ? "bg-emerald-500/5 border-emerald-500/30"
                    : "bg-amber-500/10 border-amber-500/40"
                }`}
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <Label htmlFor="chx-ota-markup-toggle" className="text-xs font-bold cursor-pointer">
                        Embutir comissão OTA na tarifa base enviada à Channex
                      </Label>
                      <Badge
                        className={
                          !applyOtaMarkup
                            ? "bg-[#091E26] text-[#E5C98B] border border-[#C5A059]/50 text-[9px] font-bold"
                            : "bg-amber-600 text-white text-[9px] font-bold"
                        }
                      >
                        {!applyOtaMarkup ? "Base Limpa (Recomendado)" : "Atenção: Risco Duplo Gross-Up"}
                      </Badge>
                    </div>
                    <p className="text-[11px] text-muted-foreground leading-snug">
                      {!applyOtaMarkup
                        ? "Desligado (false) = Recomendado! O PMS envia a tarifa base líquida limpa para a Channex aplicar o gross-up independente de cada canal (Booking 13017905 +17,65% + Genius, Booking 7534145 +21,95%, Airbnb 18,21% +22,26%)."
                        : "Ligado (true) = O PMS soma comissão antes do envio. Mantenha DESLIGADO (Base Limpa) ao usar regras de gross-up por canal na Channex."}
                    </p>
                  </div>
                  <Switch
                    id="chx-ota-markup-toggle"
                    checked={applyOtaMarkup}
                    disabled={isSavingMarkup}
                    onCheckedChange={handleToggleOtaMarkup}
                  />
                </div>
              </div>

              {/* Resumo Compacto das Travas Ativas */}
              <div className="rounded-xl bg-[#091E26] text-white border border-[#C5A059]/45 p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-black uppercase tracking-widest text-[#E5C98B]">
                    Travas Comerciais Ativas (Channex V2.0)
                  </span>
                  <button
                    type="button"
                    onClick={() => navigateFromOverlay(setLocation, "/tarifas?tab=canais-regras", () => onOpenChange(false))}
                    className="text-[10px] font-bold text-[#E5C98B] hover:underline cursor-pointer"
                  >
                    Editar em /tarifas →
                  </button>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <Badge className="bg-[#0F3D4C] text-[#E5C98B] border border-[#C5A059]/40 text-[10px] font-bold">
                    ⏰ Corte Twin {String(activeTwinCutoffHour).padStart(2, "0")}h BRT
                  </Badge>
                  <Badge className="bg-[#0F3D4C] text-[#E5C98B] border border-[#C5A059]/40 text-[10px] font-bold">
                    🛡️ Buffer Com Café ≤ {activeComCafeBuffer}
                  </Badge>
                  <Badge className="bg-[#0F3D4C] text-[#E5C98B] border border-[#C5A059]/40 text-[10px] font-bold">
                    ⭐ Genius +{activeGeniusMarkupPct.toFixed(2).replace(".", ",")}%
                  </Badge>
                  <Badge className="bg-[#0F3D4C] text-[#F8FAFC] border border-[#C5A059]/30 text-[10px] font-semibold">
                    🛏️ Twin +R$ {activeTwinSurcharge}/noite
                  </Badge>
                </div>
              </div>
            </div>

            {/* Saúde & Diagnóstico Ao Vivo na Channex */}
            <div className="space-y-2.5 pt-2 border-t">
              <div className="flex items-center justify-between">
                <span className="text-xs font-black uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                  <Webhook className="w-3.5 h-3.5 text-[#C5A059]" />
                  Diagnóstico &amp; Mapeamento Channex
                </span>
                <Button
                  variant="link"
                  size="sm"
                  className="h-auto p-0 text-xs gap-1 text-[#0F3D4C] dark:text-[#E5C98B]"
                  onClick={() => {
                    navigateFromOverlay(setLocation, "/ajuda-wbp", () => onOpenChange(false));
                  }}
                >
                  <HelpCircle className="w-3.5 h-3.5" />
                  Manual Channex
                </Button>
              </div>

              <div className="flex flex-wrap gap-1.5">
                <Badge variant="outline" className={`text-[10px] ${diagnostics?.property?.propertySetupValid ? "border-emerald-500/40 text-emerald-700 dark:text-emerald-300" : "border-amber-500/40 text-amber-700"}`}>
                  {isLoadingDiag ? "Verificando..." : diagnostics?.property?.propertySetupValid ? "Property Setup OK (apart_hotel / SP)" : "Property Setup"}
                </Badge>
                <Badge variant="outline" className={`text-[10px] ${activeWebhook ? "border-emerald-500/40 text-emerald-700 dark:text-emerald-300" : "border-amber-500/40 text-amber-700"}`}>
                  Webhook: {activeWebhook ? (activeWebhook.isSigned ? "Ativo + HMAC" : "Ativo") : "Não registrado"}
                </Badge>
                <Badge variant="outline" className={`text-[10px] ${messagesWebhookReady ? "border-emerald-500/40 text-emerald-700 dark:text-emerald-300" : "border-amber-500/40 text-amber-700"}`}>
                  Chat OTA: {messagesWebhookReady ? "Evento 'message' OK" : "Sem evento 'message'"}
                </Badge>
                <Badge variant="outline" className={`text-[10px] ${hasBookingCrs ? "border-emerald-500/40 text-emerald-700 dark:text-emerald-300" : "text-muted-foreground"}`}>
                  Booking CRS: {hasBookingCrs ? "Ativo" : "Inativo"}
                </Badge>
                <Badge variant="outline" className={`text-[10px] ${hasPciApp ? "border-emerald-500/40 text-emerald-700 dark:text-emerald-300" : "text-muted-foreground"}`}>
                  Channex PCI: {hasPciApp ? "Ativo" : "Inativo"}
                </Badge>
              </div>

              <div className="rounded-xl bg-muted/40 border p-3 text-[11px] space-y-2.5">
                <div className="font-mono space-y-0.5 pb-2 border-b border-border/70">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate font-semibold">Property: {channexConfig?.propertyId || "Não configurado"}</span>
                    {channexConfig?.propertyId && (
                      <Button variant="ghost" size="sm" onClick={() => handleCopy(channexConfig.propertyId)} className="h-5 px-1.5 text-[10px] shrink-0">
                        {copiedId === channexConfig.propertyId ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                      </Button>
                    )}
                  </div>
                  {channexConfig?.webhookCallbackUrl && (
                    <div className="truncate text-[10px] text-muted-foreground">
                      Callback: {channexConfig.webhookCallbackUrl}
                    </div>
                  )}
                </div>

                {/* 2 Room Types (Flat Queen + Flat 2 Solteiro, máx. 2H) */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-black uppercase tracking-wider text-[#0F3D4C] dark:text-[#E5C98B]">
                      2 Room Types (Máx. 2H • Pool 19 Flats)
                    </span>
                    <Badge variant="outline" className="text-[9px] font-bold border-[#C5A059]/50 text-[#0F3D4C] dark:text-[#E5C98B]">
                      {configuredRoomTypesCount}/2 ativos
                    </Badge>
                  </div>
                  <div className="grid grid-cols-1 gap-1.5">
                    {[
                      { label: "Flat Queen (máx. 2H)", id: queenRoomTypeId, desc: "Todos os 19 flats (conversíveis após 11h)" },
                      { label: "Flat 2 Solteiro (máx. 2H)", id: twinRoomTypeId, desc: "Flats c/ tag '2 Camas de Solteiro' · Corte 11h" },
                    ].map((rt) => (
                      <div key={rt.label} className="rounded-lg border bg-background/80 px-2.5 py-1.5 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-bold text-[11px] text-foreground flex items-center gap-1.5">
                            <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${rt.id ? "bg-emerald-500" : "bg-amber-500"}`} />
                            <span className="truncate">{rt.label}</span>
                          </div>
                          <div className="text-[10px] text-muted-foreground truncate">{rt.desc}</div>
                          <div className="font-mono text-[9.5px] text-muted-foreground truncate">
                            {rt.id || "Pendente Auto-Setup"}
                          </div>
                        </div>
                        {rt.id && (
                          <Button variant="ghost" size="sm" onClick={() => handleCopy(rt.id)} className="h-5 px-1.5 text-[10px] shrink-0">
                            {copiedId === rt.id ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                          </Button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>

                {/* 6 Rate Plans */}
                <div className="space-y-1.5 pt-1 border-t border-border/70">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-black uppercase tracking-wider text-[#0F3D4C] dark:text-[#E5C98B]">
                      6 Rate Plans (Sem Café / Com Café Booking / Airbnb)
                    </span>
                    <Badge variant="outline" className="text-[9px] font-bold border-[#C5A059]/50 text-[#0F3D4C] dark:text-[#E5C98B]">
                      {configuredRatePlansCount}/6 ativos
                    </Badge>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                    {ratePlanEntries.map((rp) => (
                      <div key={rp.key} className="rounded-lg border bg-background/80 px-2 py-1.5 space-y-0.5 min-w-0">
                        <div className="flex items-center gap-1.5 font-bold text-[10.5px] text-foreground">
                          <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${rp.id ? "bg-emerald-500" : "bg-amber-500"}`} />
                          <span className="truncate">{rp.label}</span>
                        </div>
                        <div className="text-[9.5px] text-muted-foreground truncate">{rp.meta}</div>
                        <div className="font-mono text-[9px] text-muted-foreground truncate">
                          {rp.id || rp.key}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>

            {/* Últimos Task Logs Channex com botão Copiar Task ID */}
            {taskLogs.length > 0 && (
              <div className="space-y-2 pt-2 border-t">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-black uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                    <Terminal className="w-3.5 h-3.5 text-[#C5A059]" />
                    Task IDs Channex ({taskLogs.length})
                  </h4>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-6 text-[11px] px-2"
                    onClick={loadChannexTelemetry}
                  >
                    Atualizar
                  </Button>
                </div>
                <div className="space-y-1.5 max-h-64 overflow-y-auto pr-1">
                  {taskLogs.slice(0, 15).map((log) => {
                    const tid = log.taskIds?.[0] || "";
                    return (
                      <div
                        key={log.id}
                        className="rounded-lg border bg-muted/20 px-2.5 py-1.5 text-[11px] space-y-0.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="truncate">
                            <span className="font-bold uppercase text-[#0F3D4C] dark:text-[#E5C98B]">
                              /{log.endpoint}
                            </span>
                            <span className="text-muted-foreground ml-1.5">
                              {log.dateFrom} → {log.dateTo} ({log.valuesCount} itens)
                            </span>
                          </div>
                          <Badge variant="outline" className="text-[10px] shrink-0">
                            {log.trigger || log.status}
                          </Badge>
                        </div>
                        {tid && (
                          <div className="flex items-center justify-between gap-2 pt-0.5">
                            <span className="font-mono text-[10px] text-foreground truncate">{tid}</span>
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => handleCopy(tid)}
                              className="h-5 px-1.5 text-[10px] shrink-0"
                            >
                              {copiedId === tid ? (
                                <>
                                  <Check className="w-3 h-3 mr-1 text-emerald-600" />
                                  Copiado
                                </>
                              ) : (
                                <>
                                  <Copy className="w-3 h-3 mr-1" />
                                  Copiar ID
                                </>
                              )}
                            </Button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </SheetContent>
      </Sheet>

      <Dialog open={iframeOpen} onOpenChange={setIframeOpen}>
        <DialogContent className="max-w-5xl h-[85vh] flex flex-col p-0 overflow-hidden">
          <DialogHeader className="px-5 py-3.5 border-b shrink-0 bg-gradient-to-r from-[#091E26] via-[#0F3D4C] to-[#091E26] text-white">
            <div className="flex flex-wrap items-center justify-between gap-2 pr-8">
              <div>
                <DialogTitle className="text-sm font-bold text-white">
                  Painel White-Label Channex.io • CorpFlats Soho Residence
                </DialogTitle>
                <DialogDescription className="text-xs text-[#CBD5E1]">
                  Sessão segura One-Time Token (Canais OTA, Inventário 19 Flats e Cofre PCI-DSS).
                </DialogDescription>
              </div>
              <div className="flex items-center gap-1.5">
                {([
                  { path: "/channels", label: "Canais OTA" },
                  { path: "/inventory", label: "Inventário" },
                  { path: "/bookings", label: "Reservas & PCI" }
                ] as const).map((tab) => (
                  <Button
                    key={tab.path}
                    size="sm"
                    variant="outline"
                    onClick={() => handleOpenIframe(tab.path)}
                    className={`h-7 text-[11px] font-bold border-[#C5A059]/40 ${
                      iframeTarget === tab.path
                        ? "bg-[#C5A059] text-[#091E26] hover:bg-[#E5C98B]"
                        : "bg-white/10 text-white hover:bg-white/20"
                    }`}
                  >
                    {tab.label}
                  </Button>
                ))}
              </div>
            </div>
          </DialogHeader>
          <div className="flex-1 w-full bg-background">
            {iframeUrl && (
              <iframe
                src={iframeUrl}
                title="Channex White-Label Panel"
                className="w-full h-full border-0"
              />
            )}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
};
