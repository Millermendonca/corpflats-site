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
  Activity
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
  webhooks?: Array<{ id: string; callbackUrl: string; isActive: boolean; isSigned: boolean }>;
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
  const [isSyncingAri, setIsSyncingAri] = useState(false);
  const [isSettingUp, setIsSettingUp] = useState(false);
  const [isLoadingDiag, setIsLoadingDiag] = useState(false);
  const [channexConfig, setChannexConfig] = useState<any>(null);
  const [diagnostics, setDiagnostics] = useState<ChannexDiagnostics | null>(null);
  const [taskLogs, setTaskLogs] = useState<ChannexTaskLog[]>([]);
  const [iframeUrl, setIframeUrl] = useState("");
  const [iframeTarget, setIframeTarget] = useState<string>("/channels");
  const [iframeOpen, setIframeOpen] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [applyOtaMarkup, setApplyOtaMarkup] = useState<boolean>(false);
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
        if (typeof td?.settings?.applyPlatformCommissionToOtaSync === "boolean") {
          setApplyOtaMarkup(td.settings.applyPlatformCommissionToOtaSync);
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
        toast({
          title: "Feed de reservas consultado!",
          description: `${data?.processedCount ?? 0} revisões processadas na Channex.io.`,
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
          description: "19 Flats + Tarifas Com Café e Sem Café sincronizados na Channex.",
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
  const hasBookingCrs = Boolean(diagnostics?.installedApps?.some((a) => a.code === "booking_crs"));
  const hasPciApp = Boolean(diagnostics?.installedApps?.some((a) => a.code === "channex_pci"));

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
              </div>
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

              <div className="flex items-center justify-between gap-3 p-2.5 rounded-xl border bg-muted/20">
                <div className="space-y-0.5">
                  <Label htmlFor="chx-ota-markup-toggle" className="text-xs font-bold cursor-pointer block">
                    Embutir comissão OTA na tarifa base enviada à Channex
                  </Label>
                  <p className="text-[11px] text-muted-foreground">
                    Desligado = envia a tarifa exata do PMS (recomendado para modificadores por canal na Channex).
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

            {/* Saúde & Diagnóstico Ao Vivo na Channex */}
            <div className="space-y-2 pt-2 border-t">
              <div className="flex items-center justify-between">
                <span className="text-xs font-black uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                  <Webhook className="w-3.5 h-3.5 text-[#C5A059]" />
                  Diagnóstico & Mapeamento Channex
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
                <Badge variant="outline" className={`text-[10px] ${hasBookingCrs ? "border-emerald-500/40 text-emerald-700 dark:text-emerald-300" : "text-muted-foreground"}`}>
                  Booking CRS: {hasBookingCrs ? "Ativo" : "Inativo"}
                </Badge>
                <Badge variant="outline" className={`text-[10px] ${hasPciApp ? "border-emerald-500/40 text-emerald-700 dark:text-emerald-300" : "text-muted-foreground"}`}>
                  Channex PCI: {hasPciApp ? "Ativo" : "Inativo"}
                </Badge>
              </div>

              <div className="rounded-xl bg-muted/40 border p-3 text-[11px] space-y-1 font-mono">
                <div className="truncate">Property: {channexConfig?.propertyId || "Não configurado"}</div>
                <div className="truncate">Flat (19 un.): {channexConfig?.roomTypeId || "Não configurado"}</div>
                <div className="truncate">Sem Café: {channexConfig?.ratePlanSemCafeId || "Não configurado"}</div>
                <div className="truncate">Com Café: {channexConfig?.ratePlanComCafeId || "Não configurado"}</div>
                {channexConfig?.webhookCallbackUrl && (
                  <div className="truncate text-muted-foreground pt-0.5">
                    Callback: {channexConfig.webhookCallbackUrl}
                  </div>
                )}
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
