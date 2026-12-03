import { useState, useEffect, useCallback, useMemo } from "react"
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Switch } from "@/components/ui/switch"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter
} from "@/components/ui/dialog"
import { useToast } from "@/hooks/use-toast"
import {
  Zap,
  ZapOff,
  CloudLightning,
  Sun,
  Wind,
  CloudRain,
  Users,
  ShieldCheck,
  AlertTriangle,
  RefreshCw,
  CheckCircle2,
  Plug,
  Save,
  RotateCcw,
  Phone,
  Copy,
  KeyRound,
  History,
  Eye,
  Clock,
  ChevronDown,
  ChevronUp,
  HelpCircle,
  WifiOff,
  XCircle,
  Sparkles
} from "lucide-react"

interface PowerOutageRecipientPreview {
  guestKey: string
  phone: string
  formattedPhone: string
  name: string
  firstName: string
  fullName: string
  role: "titular" | "acompanhante"
  isCompanion: boolean
  reservationCode: string
  flatNumber: string
  unitsLabel: string
  checkinDate: string
  checkoutDate: string
  eligibilityReason: string
  eligibilityLabel: string
}

interface PowerOutageExcludedPreview {
  reservationCode: string
  flatNumber: string
  guestName: string
  reason: string
  reasonLabel: string
}

interface WeatherSnapshot {
  ok: boolean
  source: string
  city: string
  isStormActive: boolean
  reason: string
  conditionType: string
  conditionLabel: string
  temperatureC: number | null
  windKmh: number | null
  windGustKmh: number | null
  precipitationMm: number | null
  checkedAt: string
}

interface PowerOutageIncident {
  id: string
  status: "active" | "resolved" | "cancelled"
  source: string
  triggeredBy: string
  dryRun: boolean
  startedAt: string
  startedTimeBr: string
  restoredAt: string | null
  restoredTimeBr: string | null
  durationLabel: string | null
  isStormMode: boolean
  weatherSnapshot?: WeatherSnapshot | null
  eligibleCount: number
  eligibleFlatsCount: number
  excludedCount: number
  recoveryRecipientsCount?: number
  recoverySkippedCheckedOutCount?: number
  outageBroadcastCampaignId: string | null
  recoveryBroadcastCampaignId: string | null
}

interface PowerOutageStatusPayload {
  success: boolean
  config: {
    enabled: boolean
    dryRunMode: boolean
    outageDebounceSeconds: number
    recoveryDebounceSeconds: number
    pollIntervalSeconds: number
    checkinIncludeFromTime: string
    checkoutCutoffTime: string
    respectApprovedLateCheckout: boolean
    includeCompanions: boolean
    minDelaySeconds: number
    maxDelaySeconds: number
    weatherStormEnabled: boolean
    notifyAdminOnEvents: boolean
    notifyAdminOnInternetDrop: boolean
    webhookToken: string
    tuya: {
      region: string
      accessId: string
      hasAccessSecret: boolean
      accessSecretMasked: string
      primaryDeviceId: string
      primaryDeviceName: string
      referenceDeviceId: string
      referenceDeviceName: string
      configured: boolean
    }
    templates: {
      outageNormal: string
      outageStorm: string
      restored: string
    }
  }
  state: {
    status: "normal" | "outage_pending_debounce" | "outage_active" | "recovery_pending_debounce"
    activeIncidentId: string | null
    offlineSince: string | null
    onlineStableSince: string | null
    lastOutageStartedAt: string | null
    lastRestoredAt: string | null
    internetSuspectedDown: boolean
    lastPollAt: string | null
    lastPollError: string | null
    sensorStatus: {
      primaryOnline: boolean | null
      primaryName: string
      referenceOnline: boolean | null
      referenceName: string
      source: string
      updatedAt: string | null
    }
    lastWeatherSnapshot: WeatherSnapshot | null
  }
  activeIncident: PowerOutageIncident | null
  incidents: PowerOutageIncident[]
  eligiblePreview: {
    recipients: PowerOutageRecipientPreview[]
    excluded: PowerOutageExcludedPreview[]
    evaluatedAt: string
    todayStr: string
    currentTimeBr: string
    stats: {
      totalRecipients: number
      titularesCount: number
      companionsCount: number
      flatsCount: number
      excludedCount: number
      excludedCheckoutCount: number
      excludedB2bCount: number
    }
  }
  recoveryPreview: {
    recipients: PowerOutageRecipientPreview[]
    skippedCheckedOut: Array<{ phone: string; name: string; flatNumber: string }>
    totalNotifiedOnOutage: number
  } | null
  tuyaRegions: Array<{ key: string; label: string; baseUrl: string }>
  defaultTemplates: {
    outageNormal: string
    outageStorm: string
    restored: string
  }
  webhookUrl: string
  zapiConfigured: boolean
  testModeOnly: boolean
  adminWhatsApp: string
}

interface PowerOutageMonitorPanelProps {
  onInspectCampaign?: (campaignId: string) => void
  onStatusChange?: (status: string) => void
}

const TEMPLATE_VARIABLES = [
  { tag: "{{primeiro_nome}}", label: "Primeiro Nome" },
  { tag: "{{unidade}}", label: "Flat" },
  { tag: "{{hora_atual}}", label: "Hora (Brasília)" },
  { tag: "{{condicao_clima}}", label: "Clima Atual" },
  { tag: "{{duracao_queda}}", label: "Duração da Queda" }
]

function renderPreviewText(
  template: string,
  sampleGuest: PowerOutageRecipientPreview | null,
  weather: WeatherSnapshot | null,
  isStorm: boolean
): string {
  const now = new Date()
  const timeStr = now.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })
  const firstName = sampleGuest?.firstName || "Carlos"
  const fullName = sampleGuest?.fullName || "Carlos Eduardo Mendes"
  const unit = sampleGuest?.unitsLabel || sampleGuest?.flatNumber || "509"
  const condicao = weather?.conditionLabel || (isStorm ? "Tempestade" : "Tempo firme")

  return String(template || "")
    .split("{{primeiro_nome}}").join(firstName)
    .split("{{nome_completo}}").join(fullName)
    .split("{{unidade}}").join(unit)
    .split("{{quarto}}").join(unit)
    .split("{{hora_atual}}").join(timeStr)
    .split("{{condicao_clima}}").join(condicao)
    .split("{{duracao_queda}}").join("28 min")
}

function renderSimpleWhatsAppMarkdown(text: string) {
  // Renderização limpa e segura de *negrito* e _itálico_ sem innerHTML
  const lines = text.split("\n")
  return lines.map((line, lineIdx) => {
    const parts = line.split(/(\*[^*\n]+\*|_[^_\n]+_)/g)
    return (
      <span key={lineIdx}>
        {parts.map((part, pIdx) => {
          if (part.startsWith("*") && part.endsWith("*") && part.length > 2) {
            return <strong key={pIdx} className="font-bold">{part.slice(1, -1)}</strong>
          }
          if (part.startsWith("_") && part.endsWith("_") && part.length > 2) {
            return <em key={pIdx} className="italic">{part.slice(1, -1)}</em>
          }
          return <span key={pIdx}>{part}</span>
        })}
        {lineIdx < lines.length - 1 && "\n"}
      </span>
    )
  })
}

function formatElapsedSince(isoStr: string | null | undefined, tickMs: number): string {
  if (!isoStr) return "0 min"
  const start = new Date(isoStr).getTime()
  if (!Number.isFinite(start)) return "0 min"
  const totalSec = Math.max(0, Math.floor((tickMs - start) / 1000))
  if (totalSec < 60) return `${totalSec}s`
  const mins = Math.floor(totalSec / 60)
  const secs = totalSec % 60
  if (mins < 60) return `${mins}min ${String(secs).padStart(2, "0")}s`
  const hrs = Math.floor(mins / 60)
  const remMin = mins % 60
  return `${hrs}h ${remMin}min`
}

export function PowerOutageMonitorPanel({ onInspectCampaign, onStatusChange }: PowerOutageMonitorPanelProps) {
  const { toast } = useToast()

  const [payload, setPayload] = useState<PowerOutageStatusPayload | null>(null)
  const [loading, setLoading] = useState(true)
  const [savingConfig, setSavingConfig] = useState(false)
  const [testingTuya, setTestingTuya] = useState(false)
  const [pollingTuya, setPollingTuya] = useState(false)
  const [refreshingWeather, setRefreshingWeather] = useState(false)
  const [sendingTestWa, setSendingTestWa] = useState(false)
  const [triggeringAction, setTriggeringAction] = useState(false)

  // Estado editável de configuração
  const [enabled, setEnabled] = useState(false)
  const [dryRunMode, setDryRunMode] = useState(false)
  const [outageDebounceSeconds, setOutageDebounceSeconds] = useState(120)
  const [recoveryDebounceSeconds, setRecoveryDebounceSeconds] = useState(120)
  const [pollIntervalSeconds, setPollIntervalSeconds] = useState(30)
  const [checkinIncludeFromTime, setCheckinIncludeFromTime] = useState("10:00")
  const [checkoutCutoffTime, setCheckoutCutoffTime] = useState("12:00")
  const [respectApprovedLateCheckout, setRespectApprovedLateCheckout] = useState(true)
  const [includeCompanions, setIncludeCompanions] = useState(true)
  const [minDelaySeconds, setMinDelaySeconds] = useState(1)
  const [maxDelaySeconds, setMaxDelaySeconds] = useState(3)
  const [weatherStormEnabled, setWeatherStormEnabled] = useState(true)
  const [notifyAdminOnEvents, setNotifyAdminOnEvents] = useState(true)
  const [notifyAdminOnInternetDrop, setNotifyAdminOnInternetDrop] = useState(true)

  // Credenciais Tuya
  const [tuyaRegion, setTuyaRegion] = useState("us")
  const [tuyaAccessId, setTuyaAccessId] = useState("")
  const [tuyaAccessSecret, setTuyaAccessSecret] = useState("")
  const [tuyaPrimaryDeviceId, setTuyaPrimaryDeviceId] = useState("")
  const [tuyaReferenceDeviceId, setTuyaReferenceDeviceId] = useState("")

  // Templates editáveis
  const [tplOutageNormal, setTplOutageNormal] = useState("")
  const [tplOutageStorm, setTplOutageStorm] = useState("")
  const [tplRestored, setTplRestored] = useState("")
  const [activeTemplateTab, setActiveTemplateTab] = useState<"outageNormal" | "outageStorm" | "restored">("outageNormal")
  const [testPhone, setTestPhone] = useState("")

  // Painéis colapsáveis & modais
  const [audienceExpanded, setAudienceExpanded] = useState(false)
  const [audienceView, setAudienceView] = useState<"eligible" | "excluded">("eligible")
  const [tuyaGuideOpen, setTuyaGuideOpen] = useState(false)
  const [triggerModalOpen, setTriggerModalOpen] = useState(false)
  const [manualWeatherMode, setManualWeatherMode] = useState<"auto" | "storm" | "normal">("auto")
  const [manualDryRun, setManualDryRun] = useState(false)
  const [restoreModalOpen, setRestoreModalOpen] = useState(false)
  const [restoreSendBroadcast, setRestoreSendBroadcast] = useState(true)

  // Relógio de atualização para cronômetro de queda ativa
  const [nowTickMs, setNowTickMs] = useState(Date.now())
  const [hydratedFormOnce, setHydratedFormOnce] = useState(false)

  const syncFormFromPayload = useCallback((data: PowerOutageStatusPayload) => {
    const c = data.config
    setEnabled(Boolean(c.enabled))
    setDryRunMode(Boolean(c.dryRunMode))
    setOutageDebounceSeconds(Number(c.outageDebounceSeconds ?? 120))
    setRecoveryDebounceSeconds(Number(c.recoveryDebounceSeconds ?? 120))
    setPollIntervalSeconds(Number(c.pollIntervalSeconds ?? 30))
    setCheckinIncludeFromTime(c.checkinIncludeFromTime || "10:00")
    setCheckoutCutoffTime(c.checkoutCutoffTime || "12:00")
    setRespectApprovedLateCheckout(c.respectApprovedLateCheckout !== false)
    setIncludeCompanions(c.includeCompanions !== false)
    setMinDelaySeconds(Number(c.minDelaySeconds ?? 1))
    setMaxDelaySeconds(Number(c.maxDelaySeconds ?? 3))
    setWeatherStormEnabled(c.weatherStormEnabled !== false)
    setNotifyAdminOnEvents(c.notifyAdminOnEvents !== false)
    setNotifyAdminOnInternetDrop(c.notifyAdminOnInternetDrop !== false)
    setTuyaRegion(c.tuya?.region || "us")
    setTuyaAccessId(c.tuya?.accessId || "")
    setTuyaAccessSecret("") // Nunca preenche segredo mascarado no input editável
    setTuyaPrimaryDeviceId(c.tuya?.primaryDeviceId || "")
    setTuyaReferenceDeviceId(c.tuya?.referenceDeviceId || "")
    setTplOutageNormal(c.templates?.outageNormal || data.defaultTemplates.outageNormal)
    setTplOutageStorm(c.templates?.outageStorm || data.defaultTemplates.outageStorm)
    setTplRestored(c.templates?.restored || data.defaultTemplates.restored)
    setManualDryRun(Boolean(c.dryRunMode))
    setTestPhone((prev) => prev || data.adminWhatsApp || "5522997124021")
  }, [])

  const fetchStatus = useCallback(
    async (syncForm = false) => {
      try {
        const res = await fetch("/api/power-outage/status")
        if (!res.ok) return
        const data: PowerOutageStatusPayload = await res.json()
        if (data?.success) {
          setPayload(data)
          onStatusChange?.(data.state?.status || "normal")
          if (syncForm || !hydratedFormOnce) {
            syncFormFromPayload(data)
            setHydratedFormOnce(true)
          }
        }
      } catch (err) {
        console.warn("Erro ao carregar Monitor de Energia:", err)
      } finally {
        setLoading(false)
      }
    },
    [hydratedFormOnce, onStatusChange, syncFormFromPayload]
  )

  useEffect(() => {
    fetchStatus(true)
    const interval = setInterval(() => fetchStatus(false), 12000)
    return () => clearInterval(interval)
  }, [fetchStatus])

  // Atualiza cronômetro a cada 1s quando em queda ou debounce
  const currentPowerStatus = payload?.state?.status || "normal"
  useEffect(() => {
    if (currentPowerStatus === "normal") return
    const timer = setInterval(() => setNowTickMs(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [currentPowerStatus])

  const handleSaveConfig = async (overrides?: Record<string, any>) => {
    setSavingConfig(true)
    try {
      const bodyPayload: Record<string, any> = {
        enabled,
        dryRunMode,
        outageDebounceSeconds,
        recoveryDebounceSeconds,
        pollIntervalSeconds,
        checkinIncludeFromTime,
        checkoutCutoffTime,
        respectApprovedLateCheckout,
        includeCompanions,
        minDelaySeconds,
        maxDelaySeconds,
        weatherStormEnabled,
        notifyAdminOnEvents,
        notifyAdminOnInternetDrop,
        tuya: {
          region: tuyaRegion,
          accessId: tuyaAccessId,
          ...(tuyaAccessSecret.trim() ? { accessSecret: tuyaAccessSecret.trim() } : {}),
          primaryDeviceId: tuyaPrimaryDeviceId,
          referenceDeviceId: tuyaReferenceDeviceId
        },
        templates: {
          outageNormal: tplOutageNormal,
          outageStorm: tplOutageStorm,
          restored: tplRestored
        },
        ...(overrides || {})
      }

      const res = await fetch("/api/power-outage/config", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(bodyPayload)
      })
      const data = await res.json()
      if (!res.ok || !data.success) {
        throw new Error(data.error || "Falha ao salvar configurações.")
      }
      setTuyaAccessSecret("")
      await fetchStatus(true)
      toast({
        title: "Configurações salvas",
        description: "Regras do Monitor de Energia e templates atualizados com sucesso."
      })
    } catch (err: any) {
      toast({
        variant: "destructive",
        title: "Erro ao salvar",
        description: err?.message || "Não foi possível salvar as configurações."
      })
    } finally {
      setSavingConfig(false)
    }
  }

  const handleTestTuya = async () => {
    setTestingTuya(true)
    try {
      const res = await fetch("/api/power-outage/tuya/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tuya: {
            region: tuyaRegion,
            accessId: tuyaAccessId,
            ...(tuyaAccessSecret.trim() ? { accessSecret: tuyaAccessSecret.trim() } : {}),
            primaryDeviceId: tuyaPrimaryDeviceId,
            referenceDeviceId: tuyaReferenceDeviceId
          }
        })
      })
      const data = await res.json()
      if (!res.ok || !data.success) {
        throw new Error(data.error || "Não foi possível conectar na Tuya Cloud.")
      }
      await fetchStatus(false)
      toast({
        title: "Conexão Tuya validada!",
        description: `Tomada "${data.primary?.name}" está ${data.primary?.online ? "ONLINE (com energia)" : "OFFLINE (sem energia)"}${data.reference?.ok ? ` • Referência "${data.reference.name}": ${data.reference.online ? "ONLINE" : "OFFLINE"}` : ""}.`
      })
    } catch (err: any) {
      toast({
        variant: "destructive",
        title: "Falha no teste Tuya",
        description: err?.message || "Verifique Access ID, Access Secret, Região e Device ID."
      })
    } finally {
      setTestingTuya(false)
    }
  }

  const handlePollTuyaNow = async () => {
    setPollingTuya(true)
    try {
      const res = await fetch("/api/power-outage/tuya/poll", { method: "POST" })
      const data = await res.json()
      await fetchStatus(false)
      if (!data.success) {
        toast({
          variant: "destructive",
          title: "Verificação Tuya",
          description: data.result?.error || data.result?.reason || "Configure a tomada Tuya primeiro."
        })
      } else {
        toast({
          title: "Tomada verificada",
          description: `Status principal: ${data.result?.primary?.online ? "ONLINE" : "OFFLINE"} • Ação: ${data.result?.transition?.action || "ok"}`
        })
      }
    } catch (err: any) {
      toast({ variant: "destructive", title: "Erro", description: err?.message })
    } finally {
      setPollingTuya(false)
    }
  }

  const handleRefreshWeather = async () => {
    setRefreshingWeather(true)
    try {
      const res = await fetch("/api/power-outage/weather/refresh", { method: "POST" })
      const data = await res.json()
      if (!res.ok || !data.success) throw new Error(data.error || "Erro ao consultar clima.")
      await fetchStatus(false)
      toast({
        title: "Clima atualizado (Campos dos Goytacazes)",
        description: data.weather?.reason || "Leitura meteorológica atualizada."
      })
    } catch (err: any) {
      toast({ variant: "destructive", title: "Erro ao atualizar clima", description: err?.message })
    } finally {
      setRefreshingWeather(false)
    }
  }

  const handleManualTriggerOutage = async () => {
    setTriggeringAction(true)
    try {
      const res = await fetch("/api/power-outage/manual-trigger", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          weatherMode: manualWeatherMode,
          dryRun: manualDryRun
        })
      })
      const data = await res.json()
      if (!res.ok || !data.success) throw new Error(data.error || "Erro ao acionar falta de energia.")
      setTriggerModalOpen(false)
      await fetchStatus(false)
      toast({
        title: manualDryRun ? "Simulação de Queda Ativada" : "Modo Falta de Energia ATIVADO",
        description: manualDryRun
          ? `Dry-Run concluído: ${data.audience?.recipients?.length || 0} hóspedes simulados (enviado resumo apenas ao Admin).`
          : `Disparo urgente iniciado para ${data.audience?.recipients?.length || 0} hóspede(s) e IA Sofia informada.`
      })
    } catch (err: any) {
      toast({ variant: "destructive", title: "Erro no acionamento", description: err?.message })
    } finally {
      setTriggeringAction(false)
    }
  }

  const handleManualRestore = async () => {
    setTriggeringAction(true)
    try {
      const res = await fetch("/api/power-outage/manual-restore", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sendBroadcast: restoreSendBroadcast })
      })
      const data = await res.json()
      if (!res.ok || !data.success) throw new Error(data.error || "Erro ao informar restabelecimento.")
      setRestoreModalOpen(false)
      await fetchStatus(false)
      toast({
        title: "Energia Restabelecida!",
        description: restoreSendBroadcast
          ? `Aviso de volta disparado para ${data.recoveryAudience?.recipients?.length || 0} hóspede(s).`
          : "Incidente encerrado sem envio de broadcast."
      })
    } catch (err: any) {
      toast({ variant: "destructive", title: "Erro ao restabelecer", description: err?.message })
    } finally {
      setTriggeringAction(false)
    }
  }

  const handleCancelActive = async () => {
    setTriggeringAction(true)
    try {
      const res = await fetch("/api/power-outage/cancel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: "Cancelado manualmente pelo operador no painel" })
      })
      const data = await res.json()
      if (!res.ok || !data.success) throw new Error(data.error || "Erro ao cancelar.")
      await fetchStatus(false)
      toast({
        title: "Estado resetado para Energia Normal",
        description: "Nenhuma mensagem de restabelecimento foi enviada."
      })
    } catch (err: any) {
      toast({ variant: "destructive", title: "Erro", description: err?.message })
    } finally {
      setTriggeringAction(false)
    }
  }

  const handleTestTemplateWhatsApp = async () => {
    setSendingTestWa(true)
    try {
      const customText =
        activeTemplateTab === "outageNormal"
          ? tplOutageNormal
          : activeTemplateTab === "outageStorm"
            ? tplOutageStorm
            : tplRestored
      const res = await fetch("/api/power-outage/test-send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          templateKey: activeTemplateTab,
          customText,
          testPhone
        })
      })
      const data = await res.json()
      if (!res.ok || !data.success) throw new Error(data.error || "Falha no disparo de teste.")
      toast({
        title: "Prévia enviada no WhatsApp!",
        description: `Mensagem de teste enviada para ${data.phone}${data.simulated ? " (Modo Sandbox)" : ""}.`
      })
    } catch (err: any) {
      toast({ variant: "destructive", title: "Erro ao enviar teste", description: err?.message })
    } finally {
      setSendingTestWa(false)
    }
  }

  const handleCopyWebhook = async (eventSuffix: "power_lost" | "power_restored") => {
    if (!payload?.webhookUrl) return
    const full = `${payload.webhookUrl}&event=${eventSuffix}`
    try {
      await navigator.clipboard.writeText(full)
      toast({
        title: "URL do Webhook copiada!",
        description: `Evento "${eventSuffix}" copiado para a área de transferência.`
      })
    } catch {
      toast({ variant: "destructive", title: "Não foi possível copiar automaticamente." })
    }
  }

  const handleRotateWebhookToken = async () => {
    try {
      const res = await fetch("/api/power-outage/webhook/rotate-token", { method: "POST" })
      const data = await res.json()
      if (!res.ok || !data.success) throw new Error(data.error || "Erro ao rotacionar token.")
      await fetchStatus(false)
      toast({
        title: "Token do Webhook rotacionado",
        description: "Atualize a nova URL nas automações externas que utilizam este webhook."
      })
    } catch (err: any) {
      toast({ variant: "destructive", title: "Erro", description: err?.message })
    }
  }

  const activeTemplateValue =
    activeTemplateTab === "outageNormal"
      ? tplOutageNormal
      : activeTemplateTab === "outageStorm"
        ? tplOutageStorm
        : tplRestored

  const setActiveTemplateValue = (val: string) => {
    if (activeTemplateTab === "outageNormal") setTplOutageNormal(val)
    else if (activeTemplateTab === "outageStorm") setTplOutageStorm(val)
    else setTplRestored(val)
  }

  const sampleRecipient = payload?.eligiblePreview?.recipients?.[0] || null
  const renderedPreview = useMemo(
    () =>
      renderPreviewText(
        activeTemplateValue,
        sampleRecipient,
        payload?.state?.lastWeatherSnapshot || null,
        activeTemplateTab === "outageStorm"
      ),
    [activeTemplateValue, sampleRecipient, payload?.state?.lastWeatherSnapshot, activeTemplateTab]
  )

  if (loading && !payload) {
    return (
      <Card className="border-border rounded-2xl">
        <CardContent className="p-8 flex items-center justify-center gap-2 text-sm text-muted-foreground">
          <RefreshCw className="w-4 h-4 animate-spin text-[#C5A059]" />
          Carregando Monitor de Energia CorpFlats...
        </CardContent>
      </Card>
    )
  }

  const state = payload?.state
  const weather = state?.lastWeatherSnapshot || null
  const eligibleStats = payload?.eligiblePreview?.stats
  const isOutageActive = state?.status === "outage_active" || state?.status === "recovery_pending_debounce"
  const isDebounceOutage = state?.status === "outage_pending_debounce"

  return (
    <div className="space-y-4">
      {/* 1. HERO EXECUTIVO DE STATUS AO VIVO (IDENTIDADE PETRÓLEO + BRONZE CHAMPAGNE) */}
      <div className="rounded-2xl bg-gradient-to-br from-[#091E26] via-[#0F3D4C] to-[#091E26] border border-[#C5A059]/40 p-5 text-white shadow-xl space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-[10px] font-bold tracking-[0.2em] uppercase text-[#E5C98B]">
                CORPFLATS • MONITOR DE ENERGIA &amp; COMUNICAÇÃO DE CRISE
              </span>
              {dryRunMode && (
                <Badge className="bg-amber-500/20 text-amber-300 border border-amber-400/40 text-[10px] font-bold">
                  Modo Simulação (Dry-Run)
                </Badge>
              )}
              {state?.internetSuspectedDown && (
                <Badge className="bg-amber-500/20 text-amber-200 border border-amber-400/50 text-[10px] font-bold flex items-center gap-1">
                  <WifiOff className="w-3 h-3" /> Suspeita de Queda de Internet (Bloqueado)
                </Badge>
              )}
            </div>

            <div className="flex items-center gap-3 flex-wrap">
              {isOutageActive ? (
                <div className="flex items-center gap-2.5">
                  <div className="w-10 h-10 rounded-xl bg-rose-500/20 border border-rose-400/60 flex items-center justify-center animate-pulse">
                    <ZapOff className="w-5 h-5 text-rose-400" />
                  </div>
                  <div>
                    <h2 className="text-lg md:text-xl font-extrabold tracking-tight text-white flex items-center gap-2">
                      FALTA DE ENERGIA GERAL ATIVA
                      <Badge className="bg-rose-600 text-white border-0 text-xs font-black animate-pulse">
                        {formatElapsedSince(payload?.activeIncident?.startedAt || state?.lastOutageStartedAt, nowTickMs)}
                      </Badge>
                    </h2>
                    <p className="text-xs text-slate-300">
                      IA Sofia ciente da queda geral •{" "}
                      {state?.status === "recovery_pending_debounce"
                        ? "Tomada voltou ONLINE — validando estabilidade antes de avisar restabelecimento..."
                        : "Aguardando retorno da energia ou confirmação manual."}
                    </p>
                  </div>
                </div>
              ) : isDebounceOutage ? (
                <div className="flex items-center gap-2.5">
                  <div className="w-10 h-10 rounded-xl bg-amber-500/20 border border-amber-400/60 flex items-center justify-center animate-pulse">
                    <AlertTriangle className="w-5 h-5 text-amber-300" />
                  </div>
                  <div>
                    <h2 className="text-lg md:text-xl font-extrabold tracking-tight text-white">
                      Sensor Offline — Validando Anti-Piscão ({formatElapsedSince(state?.offlineSince, nowTickMs)})
                    </h2>
                    <p className="text-xs text-slate-300">
                      Se a tomada não religar em {outageDebounceSeconds}s, o broadcast será disparado automaticamente.
                    </p>
                  </div>
                </div>
              ) : (
                <div className="flex items-center gap-2.5">
                  <div className="w-10 h-10 rounded-xl bg-emerald-500/15 border border-emerald-400/40 flex items-center justify-center">
                    <Zap className="w-5 h-5 text-emerald-400" />
                  </div>
                  <div>
                    <h2 className="text-lg md:text-xl font-extrabold tracking-tight text-white flex items-center gap-2">
                      Energia Normal no Edifício Soho
                      <Badge className="bg-emerald-500/20 text-emerald-300 border border-emerald-400/40 text-[11px] font-bold">
                        {enabled ? "Monitor Automático LIGADO" : "Somente Manual"}
                      </Badge>
                    </h2>
                    <p className="text-xs text-slate-300">
                      Corredores, elevadores e recepção contam com gerador; apartamentos monitorados em tempo real.
                    </p>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Botões de Ação Manual Rápida */}
          <div className="flex items-center gap-2 flex-wrap shrink-0">
            {isOutageActive ? (
              <>
                <Button
                  size="sm"
                  onClick={() => {
                    setRestoreSendBroadcast(true)
                    setRestoreModalOpen(true)
                  }}
                  className="h-10 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold gap-1.5 shadow-lg"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  Informar Energia Restabelecida
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={triggeringAction}
                  onClick={handleCancelActive}
                  className="h-10 px-3 rounded-xl bg-transparent border-white/25 text-slate-200 hover:bg-white/10 hover:text-white text-xs font-bold gap-1.5"
                >
                  <XCircle className="w-3.5 h-3.5" />
                  Encerrar sem Disparar
                </Button>
              </>
            ) : (
              <>
                {isDebounceOutage && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={triggeringAction}
                    onClick={handleCancelActive}
                    className="h-10 px-3 rounded-xl bg-transparent border-amber-400/50 text-amber-200 hover:bg-amber-500/15 text-xs font-bold gap-1.5"
                  >
                    <XCircle className="w-3.5 h-3.5" />
                    Cancelar Debounce
                  </Button>
                )}
                <Button
                  size="sm"
                  onClick={() => {
                    setManualWeatherMode("auto")
                    setManualDryRun(dryRunMode)
                    setTriggerModalOpen(true)
                  }}
                  className="h-10 px-4 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold gap-1.5 shadow-lg border border-rose-400/40"
                >
                  <ZapOff className="w-4 h-4" />
                  Acionar Falta de Energia (Manual)
                </Button>
              </>
            )}
          </div>
        </div>

        {/* 3 Cards de Telemetria dentro do Hero */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-1">
          {/* Card 1: Tomada Tuya */}
          <div className="rounded-xl bg-[#091E26]/70 border border-[#C5A059]/30 p-3.5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-[#E5C98B] flex items-center gap-1.5">
                <Plug className="w-3.5 h-3.5" />
                Sensor Tomada Tuya
              </span>
              <Button
                size="sm"
                variant="ghost"
                disabled={pollingTuya}
                onClick={handlePollTuyaNow}
                className="h-7 px-2 text-[11px] text-slate-200 hover:text-white hover:bg-white/10 rounded-lg gap-1"
              >
                <RefreshCw className={`w-3 h-3 ${pollingTuya ? "animate-spin" : ""}`} />
                Verificar
              </Button>
            </div>

            {payload?.config?.tuya?.configured ? (
              <div className="space-y-1 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-slate-300 truncate">
                    {state?.sensorStatus?.primaryName || payload.config.tuya.primaryDeviceName || "Tomada Principal"}
                  </span>
                  <Badge
                    className={
                      state?.sensorStatus?.primaryOnline === true
                        ? "bg-emerald-500/20 text-emerald-300 border-emerald-400/40 text-[10px]"
                        : state?.sensorStatus?.primaryOnline === false
                          ? "bg-rose-500/25 text-rose-200 border-rose-400/50 text-[10px]"
                          : "bg-slate-700/60 text-slate-300 border-slate-600 text-[10px]"
                    }
                  >
                    {state?.sensorStatus?.primaryOnline === true
                      ? "ONLINE"
                      : state?.sensorStatus?.primaryOnline === false
                        ? "OFFLINE"
                        : "Aguardando"}
                  </Badge>
                </div>
                {payload.config.tuya.referenceDeviceId && (
                  <div className="flex items-center justify-between text-[11px] text-slate-400">
                    <span className="truncate">Ref. Gerador: {state?.sensorStatus?.referenceName || "Configurada"}</span>
                    <span>
                      {state?.sensorStatus?.referenceOnline === true
                        ? "🟢 Online"
                        : state?.sensorStatus?.referenceOnline === false
                          ? "🔴 Offline"
                          : "—"}
                    </span>
                  </div>
                )}
                {state?.lastPollError && (
                  <p className="text-[11px] text-amber-300 truncate" title={state.lastPollError}>
                    ⚠️ {state.lastPollError}
                  </p>
                )}
              </div>
            ) : (
              <p className="text-xs text-slate-300">
                Não conectada ainda. Preencha as credenciais Tuya abaixo ou utilize o Webhook / Acionamento Manual.
              </p>
            )}
          </div>

          {/* Card 2: Clima Campos dos Goytacazes */}
          <div className="rounded-xl bg-[#091E26]/70 border border-[#C5A059]/30 p-3.5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-[#E5C98B] flex items-center gap-1.5">
                {weather?.isStormActive ? <CloudLightning className="w-3.5 h-3.5" /> : <Sun className="w-3.5 h-3.5" />}
                Clima • Campos (RJ)
              </span>
              <Button
                size="sm"
                variant="ghost"
                disabled={refreshingWeather}
                onClick={handleRefreshWeather}
                className="h-7 px-2 text-[11px] text-slate-200 hover:text-white hover:bg-white/10 rounded-lg gap-1"
              >
                <RefreshCw className={`w-3 h-3 ${refreshingWeather ? "animate-spin" : ""}`} />
                Atualizar
              </Button>
            </div>

            {weather ? (
              <div className="space-y-1 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-white">
                    {weather.temperatureC !== null ? `${weather.temperatureC}°C • ` : ""}
                    {weather.conditionLabel}
                  </span>
                  <Badge
                    className={
                      weather.isStormActive
                        ? "bg-amber-500/25 text-amber-200 border-amber-400/50 text-[10px] font-bold"
                        : "bg-emerald-500/20 text-emerald-300 border-emerald-400/40 text-[10px]"
                    }
                  >
                    {weather.isStormActive ? "⛈️ Temporal Ativo" : "☀️ Sem Temporal"}
                  </Badge>
                </div>
                <div className="flex items-center gap-3 text-[11px] text-slate-300">
                  <span className="flex items-center gap-1">
                    <Wind className="w-3 h-3 text-[#C5A059]" />
                    {weather.windKmh !== null ? `${weather.windKmh} km/h` : "—"}
                    {weather.windGustKmh !== null ? ` (raj. ${weather.windGustKmh})` : ""}
                  </span>
                  <span className="flex items-center gap-1">
                    <CloudRain className="w-3 h-3 text-[#C5A059]" />
                    {weather.precipitationMm !== null ? `${weather.precipitationMm} mm/h` : "0 mm"}
                  </span>
                </div>
              </div>
            ) : (
              <p className="text-xs text-slate-300">
                Clique em <strong>Atualizar</strong> para consultar o clima ao vivo (Google Weather + backup Open-Meteo).
              </p>
            )}
          </div>

          {/* Card 3: Público Elegível Agora */}
          <div className="rounded-xl bg-[#091E26]/70 border border-[#C5A059]/30 p-3.5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-[#E5C98B] flex items-center gap-1.5">
                <Users className="w-3.5 h-3.5" />
                Elegíveis Agora ({payload?.eligiblePreview?.currentTimeBr || "--:--"})
              </span>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setAudienceExpanded((prev) => !prev)}
                className="h-7 px-2 text-[11px] text-slate-200 hover:text-white hover:bg-white/10 rounded-lg gap-1"
              >
                {audienceExpanded ? "Ocultar" : "Ver Lista"}
                {audienceExpanded ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
              </Button>
            </div>
            <div className="flex items-baseline gap-2">
              <span className="text-2xl font-black text-white">{eligibleStats?.totalRecipients ?? 0}</span>
              <span className="text-xs text-slate-300">
                contato(s) em <strong className="text-[#E5C98B]">{eligibleStats?.flatsCount ?? 0}</strong> flat(s)
              </span>
            </div>
            <p className="text-[11px] text-slate-300">
              {eligibleStats?.titularesCount ?? 0} titulares • {eligibleStats?.companionsCount ?? 0} acompanhantes •{" "}
              <span className="text-slate-400">
                {eligibleStats?.excludedCount ?? 0} excluído(s) (check-out/B2B)
              </span>
            </p>
          </div>
        </div>
      </div>

      {/* 2. LISTA EXPANSÍVEL DO PÚBLICO ELEGÍVEL / EXCLUÍDO EM TEMPO REAL */}
      {audienceExpanded && payload?.eligiblePreview && (
        <Card className="rounded-2xl border-border">
          <CardHeader className="pb-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <CardTitle className="text-sm font-extrabold text-foreground flex items-center gap-2">
                <Users className="w-4 h-4 text-[#0F3D4C] dark:text-[#C5A059]" />
                Auditoria do Público-Alvo neste Momento ({payload.eligiblePreview.currentTimeBr})
              </CardTitle>
              <CardDescription className="text-xs">
                Regra ativa: em estadia + check-in hoje a partir de {checkinIncludeFromTime} (ou já no flat) + check-out hoje até {checkoutCutoffTime}
                {respectApprovedLateCheckout ? " (ou late check-out aprovado)" : ""}, excluindo check-outs já informados e contatos de agências B2B.
              </CardDescription>
            </div>
            <div className="flex items-center gap-1.5">
              <Button
                size="sm"
                variant={audienceView === "eligible" ? "default" : "outline"}
                onClick={() => setAudienceView("eligible")}
                className={
                  audienceView === "eligible"
                    ? "h-8 text-xs font-bold rounded-xl bg-[#0F3D4C] hover:bg-[#091E26] text-white"
                    : "h-8 text-xs font-bold rounded-xl"
                }
              >
                Receberiam ({payload.eligiblePreview.recipients.length})
              </Button>
              <Button
                size="sm"
                variant={audienceView === "excluded" ? "default" : "outline"}
                onClick={() => setAudienceView("excluded")}
                className={
                  audienceView === "excluded"
                    ? "h-8 text-xs font-bold rounded-xl bg-[#0F3D4C] hover:bg-[#091E26] text-white"
                    : "h-8 text-xs font-bold rounded-xl"
                }
              >
                Excluídos ({payload.eligiblePreview.excluded.length})
              </Button>
            </div>
          </CardHeader>
          <CardContent>
            {audienceView === "eligible" ? (
              payload.eligiblePreview.recipients.length === 0 ? (
                <p className="text-xs text-muted-foreground py-4 text-center">
                  Nenhum hóspede elegível encontrado no horário atual.
                </p>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2 max-h-72 overflow-y-auto pr-1">
                  {payload.eligiblePreview.recipients.map((rec) => (
                    <div
                      key={rec.guestKey}
                      className="p-2.5 rounded-xl border border-border bg-muted/30 flex items-start justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-bold text-foreground truncate flex items-center gap-1.5">
                          <span>{rec.name}</span>
                          {rec.isCompanion && (
                            <Badge variant="outline" className="text-[9px] px-1.5 py-0 border-[#C5A059]/50 text-[#0F3D4C] dark:text-[#E5C98B]">
                              Acomp.
                            </Badge>
                          )}
                        </div>
                        <div className="text-[11px] font-mono text-muted-foreground">{rec.formattedPhone}</div>
                        <div className="text-[10px] text-emerald-700 dark:text-emerald-400 font-medium mt-0.5">
                          {rec.eligibilityLabel}
                        </div>
                      </div>
                      <Badge className="bg-[#091E26] text-[#E5C98B] border border-[#C5A059]/40 text-[10px] font-bold shrink-0">
                        Flat {rec.unitsLabel || rec.flatNumber}
                      </Badge>
                    </div>
                  ))}
                </div>
              )
            ) : payload.eligiblePreview.excluded.length === 0 ? (
              <p className="text-xs text-muted-foreground py-4 text-center">
                Nenhuma reserva excluída hoje.
              </p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2 max-h-72 overflow-y-auto pr-1">
                {payload.eligiblePreview.excluded.map((ex, idx) => (
                  <div
                    key={`${ex.reservationCode}_${idx}`}
                    className="p-2.5 rounded-xl border border-border bg-muted/20 flex items-start justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-bold text-foreground truncate">{ex.guestName}</div>
                      <div className="text-[11px] text-amber-700 dark:text-amber-400 font-medium">{ex.reasonLabel}</div>
                    </div>
                    {ex.flatNumber && (
                      <Badge variant="outline" className="text-[10px] shrink-0">
                        Flat {ex.flatNumber}
                      </Badge>
                    )}
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* 3. EDITOR & PRÉVIA ESTILO WHATSAPP DAS 3 MENSAGENS */}
      <Card className="rounded-2xl border-border">
        <CardHeader className="pb-3">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div>
              <CardTitle className="text-base font-extrabold text-foreground flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-[#C5A059]" />
                Mensagens Automáticas &amp; Prévia Real no WhatsApp
              </CardTitle>
              <CardDescription className="text-xs">
                Personalize as 3 variações oficiais (Queda Normal, Queda com Temporal em Campos e Energia Restabelecida).
              </CardDescription>
            </div>
            <div className="flex items-center gap-1.5 flex-wrap">
              {(
                [
                  { id: "outageNormal", label: "⚡ Queda (Normal)" },
                  { id: "outageStorm", label: "⛈️ Queda (Temporal)" },
                  { id: "restored", label: "✅ Restabelecida" }
                ] as const
              ).map((tab) => (
                <Button
                  key={tab.id}
                  size="sm"
                  variant={activeTemplateTab === tab.id ? "default" : "outline"}
                  onClick={() => setActiveTemplateTab(tab.id)}
                  className={
                    activeTemplateTab === tab.id
                      ? "h-8 text-xs font-bold rounded-xl bg-[#0F3D4C] hover:bg-[#091E26] text-white border border-[#C5A059]/40"
                      : "h-8 text-xs font-bold rounded-xl"
                  }
                >
                  {tab.label}
                </Button>
              ))}
            </div>
          </div>
        </CardHeader>
        <CardContent className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Coluna Editor */}
          <div className="lg:col-span-7 space-y-3">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-[11px] font-bold text-muted-foreground mr-1">Variáveis:</span>
              {TEMPLATE_VARIABLES.map((v) => (
                <button
                  key={v.tag}
                  type="button"
                  onClick={() => setActiveTemplateValue(`${activeTemplateValue}${activeTemplateValue.endsWith(" ") ? "" : " "}${v.tag}`)}
                  className="text-[11px] font-mono px-2 py-0.5 rounded-lg bg-[#0F3D4C]/10 hover:bg-[#0F3D4C]/20 text-[#0F3D4C] dark:text-[#E5C98B] border border-[#C5A059]/30 transition-colors"
                >
                  {v.tag}
                </button>
              ))}
            </div>

            <Textarea
              rows={12}
              value={activeTemplateValue}
              onChange={(e) => setActiveTemplateValue(e.target.value)}
              className="font-sans text-sm leading-relaxed rounded-xl"
            />

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-1">
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    if (!payload?.defaultTemplates) return
                    setActiveTemplateValue(payload.defaultTemplates[activeTemplateTab])
                  }}
                  className="h-9 text-xs font-bold rounded-xl gap-1.5"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Restaurar Padrão
                </Button>
                <Button
                  size="sm"
                  disabled={savingConfig}
                  onClick={() => handleSaveConfig()}
                  className="h-9 text-xs font-bold rounded-xl bg-[#0F3D4C] hover:bg-[#091E26] text-white border border-[#C5A059]/40 gap-1.5"
                >
                  <Save className="w-3.5 h-3.5" />
                  {savingConfig ? "Salvando..." : "Salvar Mensagens"}
                </Button>
              </div>

              <div className="flex items-center gap-1.5">
                <Input
                  value={testPhone}
                  onChange={(e) => setTestPhone(e.target.value)}
                  placeholder="WhatsApp teste (ex: 22997124021)"
                  className="h-9 w-44 text-xs font-mono rounded-xl"
                />
                <Button
                  size="sm"
                  variant="outline"
                  disabled={sendingTestWa}
                  onClick={handleTestTemplateWhatsApp}
                  className="h-9 text-xs font-bold rounded-xl border-[#C5A059]/50 text-[#0F3D4C] dark:text-[#E5C98B] hover:bg-[#0F3D4C]/10 gap-1.5 shrink-0"
                >
                  <Phone className="w-3.5 h-3.5" />
                  {sendingTestWa ? "Enviando..." : "Testar no WA"}
                </Button>
              </div>
            </div>
          </div>

          {/* Coluna Prévia Balão WhatsApp */}
          <div className="lg:col-span-5 flex flex-col">
            <div className="rounded-2xl overflow-hidden border border-border flex-1 flex flex-col bg-[#efeae2] dark:bg-[#0b141a]">
              <div className="bg-[#008069] dark:bg-[#1f2c34] text-white px-4 py-2.5 flex items-center justify-between">
                <div>
                  <div className="text-xs font-bold">CorpFlats • Prévia WhatsApp</div>
                  <div className="text-[10px] text-white/80">
                    Exemplo: {sampleRecipient ? `${sampleRecipient.name} (Flat ${sampleRecipient.unitsLabel})` : "Carlos Eduardo (Flat 509)"}
                  </div>
                </div>
                <Badge className="bg-white/15 text-white border-0 text-[10px]">
                  {activeTemplateTab === "outageNormal"
                    ? "Clima Normal"
                    : activeTemplateTab === "outageStorm"
                      ? "Com Temporal"
                      : "Restabelecida"}
                </Badge>
              </div>

              <div className="p-4 flex-1 flex flex-col justify-center">
                <div className="bg-[#d9fdd3] dark:bg-[#005c4b] text-slate-900 dark:text-slate-100 rounded-2xl rounded-tr-sm p-3.5 shadow-sm text-[13px] leading-relaxed whitespace-pre-wrap break-words font-sans">
                  {renderSimpleWhatsAppMarkdown(renderedPreview)}
                  <div className="text-[10px] text-slate-600 dark:text-slate-300 text-right mt-1.5 font-mono">
                    {new Date().toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })} ✓✓
                  </div>
                </div>
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* 4. CONFIGURAÇÃO DA TOMADA TUYA / SMART LIFE / POSITIVO, REGRAS E WEBHOOK */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Coluna Esquerda: Tuya Cloud + Webhook */}
        <Card className="lg:col-span-7 rounded-2xl border-border">
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div>
                <CardTitle className="text-base font-extrabold text-foreground flex items-center gap-2">
                  <Plug className="w-4 h-4 text-[#C5A059]" />
                  Integração Tomada Inteligente (Tuya / Smart Life / Positivo)
                </CardTitle>
                <CardDescription className="text-xs">
                  Conecte uma tomada Wi-Fi na rede externa (sem gerador). Opcionalmente adicione uma 2ª tomada no gerador para diferenciar queda de luz de queda de internet.
                </CardDescription>
              </div>
              <Button
                size="sm"
                variant="outline"
                onClick={() => setTuyaGuideOpen((prev) => !prev)}
                className="h-8 text-xs font-bold rounded-xl gap-1.5 border-[#C5A059]/40"
              >
                <HelpCircle className="w-3.5 h-3.5 text-[#C5A059]" />
                {tuyaGuideOpen ? "Ocultar Guia" : "Como Configurar (5 min)"}
              </Button>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            {tuyaGuideOpen && (
              <div className="rounded-xl bg-[#091E26] text-slate-100 border border-[#C5A059]/40 p-4 text-xs space-y-2">
                <div className="font-bold text-[#E5C98B] uppercase tracking-wider text-[11px]">
                  Passo a passo rápido — Tuya / Smart Life / Positivo
                </div>
                <ol className="list-decimal list-inside space-y-1.5 text-slate-200 leading-relaxed">
                  <li>
                    Cadastre a tomada no app <strong>Smart Life</strong> ou <strong>Tuya Smart</strong> (tomadas Positivo funcionam direto no Smart Life!) e plugue-a numa tomada do prédio <strong>sem gerador</strong>.
                  </li>
                  <li>
                    Acesse <strong className="text-[#E5C98B]">iot.tuya.com</strong> → crie uma conta gratuita → <em>Cloud → Development → Create Cloud Project</em> → escolha Data Center <strong>Western America</strong> (padrão Brasil) e habilite a API <strong>IoT Core</strong>.
                  </li>
                  <li>
                    Na aba <strong>Overview</strong> do projeto, copie o <strong>Access ID</strong> e o <strong>Access Secret</strong> e cole nos campos abaixo.
                  </li>
                  <li>
                    Na aba <strong>Devices → Link Tuya App Account</strong>, escaneie o QR Code com o app Smart Life e copie o <strong>Device ID</strong> da tomada na lista de dispositivos.
                  </li>
                  <li>
                    Clique em <strong>Testar Conexão Tuya</strong>, salve, ative o <strong>Modo Simulação (Dry-Run)</strong> e tire a tomada da parede por 2 minutos para validar o alerta no seu WhatsApp antes de liberar o envio real!
                  </li>
                </ol>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs font-bold">Região Tuya Data Center</Label>
                <select
                  value={tuyaRegion}
                  onChange={(e) => setTuyaRegion(e.target.value)}
                  className="w-full h-9 rounded-xl border border-input bg-background px-3 text-xs font-medium"
                >
                  {(payload?.tuyaRegions || []).map((r) => (
                    <option key={r.key} value={r.key}>
                      {r.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-bold">Access ID (Client ID)</Label>
                <Input
                  value={tuyaAccessId}
                  onChange={(e) => setTuyaAccessId(e.target.value)}
                  placeholder="Ex: 7x9k2m..."
                  className="h-9 text-xs font-mono rounded-xl"
                />
              </div>

              <div className="space-y-1.5 sm:col-span-2">
                <Label className="text-xs font-bold flex items-center justify-between">
                  <span>Access Secret</span>
                  {payload?.config?.tuya?.hasAccessSecret && (
                    <span className="text-[10px] font-normal text-emerald-600 dark:text-emerald-400">
                      Salvo ({payload.config.tuya.accessSecretMasked}) — deixe em branco para manter
                    </span>
                  )}
                </Label>
                <Input
                  type="password"
                  value={tuyaAccessSecret}
                  onChange={(e) => setTuyaAccessSecret(e.target.value)}
                  placeholder={
                    payload?.config?.tuya?.hasAccessSecret
                      ? "•••••••••••••••• (salvo com segurança)"
                      : "Cole aqui o Access Secret da Tuya Cloud"
                  }
                  className="h-9 text-xs font-mono rounded-xl"
                />
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-bold">Device ID — Tomada Principal (Sem Gerador)</Label>
                <Input
                  value={tuyaPrimaryDeviceId}
                  onChange={(e) => setTuyaPrimaryDeviceId(e.target.value)}
                  placeholder="Ex: eb1a2b3c4d5e6f..."
                  className="h-9 text-xs font-mono rounded-xl"
                />
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-bold">
                  Device ID — Referência no Gerador <span className="text-muted-foreground font-normal">(Opcional)</span>
                </Label>
                <Input
                  value={tuyaReferenceDeviceId}
                  onChange={(e) => setTuyaReferenceDeviceId(e.target.value)}
                  placeholder="Opcional: evita falso alarme se o Wi-Fi cair"
                  className="h-9 text-xs font-mono rounded-xl"
                />
              </div>
            </div>

            <div className="flex items-center gap-2 flex-wrap pt-1">
              <Button
                size="sm"
                variant="outline"
                disabled={testingTuya}
                onClick={handleTestTuya}
                className="h-9 text-xs font-bold rounded-xl border-[#C5A059]/50 gap-1.5"
              >
                <Plug className="w-3.5 h-3.5 text-[#C5A059]" />
                {testingTuya ? "Testando Tuya..." : "Testar Conexão Tuya"}
              </Button>
              <Button
                size="sm"
                disabled={savingConfig}
                onClick={() => handleSaveConfig()}
                className="h-9 text-xs font-bold rounded-xl bg-[#0F3D4C] hover:bg-[#091E26] text-white border border-[#C5A059]/40 gap-1.5"
              >
                <Save className="w-3.5 h-3.5" />
                {savingConfig ? "Salvando..." : "Salvar Configurações"}
              </Button>
            </div>

            {/* Webhook Alternativo */}
            <div className="pt-3 border-t border-border space-y-2">
              <div className="flex items-center justify-between gap-2">
                <Label className="text-xs font-bold text-foreground">
                  Webhook Externo Alternativo (IFTTT / Home Assistant / MacroDroid / Shelly)
                </Label>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={handleRotateWebhookToken}
                  className="h-7 px-2 text-[11px] font-bold text-muted-foreground hover:text-foreground gap-1"
                >
                  <KeyRound className="w-3 h-3" />
                  Novo Token
                </Button>
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => handleCopyWebhook("power_lost")}
                  className="h-8 text-[11px] font-bold rounded-xl gap-1.5"
                >
                  <Copy className="w-3 h-3" />
                  Copiar URL Queda (power_lost)
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => handleCopyWebhook("power_restored")}
                  className="h-8 text-[11px] font-bold rounded-xl gap-1.5"
                >
                  <Copy className="w-3 h-3" />
                  Copiar URL Volta (power_restored)
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Coluna Direita: Regras Automáticas, Debounce & Janela de Hóspedes */}
        <Card className="lg:col-span-5 rounded-2xl border-border">
          <CardHeader className="pb-3">
            <CardTitle className="text-base font-extrabold text-foreground flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-[#C5A059]" />
              Regras de Automação, Debounce &amp; Público
            </CardTitle>
            <CardDescription className="text-xs">
              Defina o comportamento do disparo 100% automático e a janela horária dos hóspedes.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3.5">
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-3 p-2.5 rounded-xl bg-muted/40 border border-border">
                <div>
                  <div className="text-xs font-bold text-foreground">Monitor Automático (Tuya 24/7)</div>
                  <div className="text-[11px] text-muted-foreground">Dispara sozinho após debounce sem precisar de OK</div>
                </div>
                <Switch checked={enabled} onCheckedChange={setEnabled} />
              </div>

              <div className="flex items-center justify-between gap-3 p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30">
                <div>
                  <div className="text-xs font-bold text-foreground">Modo Simulação (Dry-Run)</div>
                  <div className="text-[11px] text-muted-foreground">Testa tudo avisando só o Admin (0 msg aos hóspedes)</div>
                </div>
                <Switch checked={dryRunMode} onCheckedChange={setDryRunMode} />
              </div>

              <div className="flex items-center justify-between gap-3 px-1">
                <span className="text-xs font-semibold">Cruzar Clima (Temporal em Campos)</span>
                <Switch checked={weatherStormEnabled} onCheckedChange={setWeatherStormEnabled} />
              </div>

              <div className="flex items-center justify-between gap-3 px-1">
                <span className="text-xs font-semibold">Incluir Acompanhantes com WhatsApp</span>
                <Switch checked={includeCompanions} onCheckedChange={setIncludeCompanions} />
              </div>

              <div className="flex items-center justify-between gap-3 px-1">
                <span className="text-xs font-semibold">Respeitar Late Check-out Aprovado</span>
                <Switch checked={respectApprovedLateCheckout} onCheckedChange={setRespectApprovedLateCheckout} />
              </div>

              <div className="flex items-center justify-between gap-3 px-1">
                <span className="text-xs font-semibold">Notificar Admin no WhatsApp em eventos</span>
                <Switch checked={notifyAdminOnEvents} onCheckedChange={setNotifyAdminOnEvents} />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5 pt-2 border-t border-border">
              <div className="space-y-1">
                <Label className="text-[11px] font-bold">Debounce Queda (seg)</Label>
                <Input
                  type="number"
                  min={0}
                  max={1800}
                  value={outageDebounceSeconds}
                  onChange={(e) => setOutageDebounceSeconds(Number(e.target.value) || 0)}
                  className="h-8 text-xs font-mono rounded-xl"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-[11px] font-bold">Debounce Volta (seg)</Label>
                <Input
                  type="number"
                  min={0}
                  max={1800}
                  value={recoveryDebounceSeconds}
                  onChange={(e) => setRecoveryDebounceSeconds(Number(e.target.value) || 0)}
                  className="h-8 text-xs font-mono rounded-xl"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-[11px] font-bold">Check-in hoje a partir de</Label>
                <Input
                  type="time"
                  value={checkinIncludeFromTime}
                  onChange={(e) => setCheckinIncludeFromTime(e.target.value)}
                  className="h-8 text-xs font-mono rounded-xl"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-[11px] font-bold">Check-out hoje até</Label>
                <Input
                  type="time"
                  value={checkoutCutoffTime}
                  onChange={(e) => setCheckoutCutoffTime(e.target.value)}
                  className="h-8 text-xs font-mono rounded-xl"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-[11px] font-bold">Intervalo Tuya (seg)</Label>
                <Input
                  type="number"
                  min={15}
                  max={300}
                  value={pollIntervalSeconds}
                  onChange={(e) => setPollIntervalSeconds(Number(e.target.value) || 30)}
                  className="h-8 text-xs font-mono rounded-xl"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-[11px] font-bold">Delay Fila (min / max s)</Label>
                <div className="flex items-center gap-1.5">
                  <Input
                    type="number"
                    min={1}
                    max={30}
                    value={minDelaySeconds}
                    onChange={(e) => setMinDelaySeconds(Number(e.target.value) || 1)}
                    className="h-8 text-xs font-mono rounded-xl"
                  />
                  <Input
                    type="number"
                    min={1}
                    max={60}
                    value={maxDelaySeconds}
                    onChange={(e) => setMaxDelaySeconds(Number(e.target.value) || 3)}
                    className="h-8 text-xs font-mono rounded-xl"
                  />
                </div>
              </div>
            </div>

            <Button
              disabled={savingConfig}
              onClick={() => handleSaveConfig()}
              className="w-full h-9 text-xs font-bold rounded-xl bg-[#0F3D4C] hover:bg-[#091E26] text-white border border-[#C5A059]/40 gap-1.5"
            >
              <Save className="w-3.5 h-3.5" />
              {savingConfig ? "Salvando..." : "Salvar Regras & Ativar Alterações"}
            </Button>
          </CardContent>
        </Card>
      </div>

      {/* 5. HISTÓRICO DE INCIDENTES DE ENERGIA */}
      <Card className="rounded-2xl border-border">
        <CardHeader className="pb-3">
          <CardTitle className="text-base font-extrabold text-foreground flex items-center gap-2">
            <History className="w-4 h-4 text-[#C5A059]" />
            Histórico de Quedas &amp; Restabelecimentos
          </CardTitle>
          <CardDescription className="text-xs">
            Registro auditável de todos os eventos automáticos, simulados e manuais com acesso direto aos logs de entrega no WhatsApp.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {!payload?.incidents || payload.incidents.length === 0 ? (
            <div className="text-xs text-muted-foreground py-6 text-center">
              Nenhuma falta de energia registrada até o momento.
            </div>
          ) : (
            <div className="space-y-2">
              {payload.incidents.map((inc) => (
                <div
                  key={inc.id}
                  className="p-3 rounded-xl border border-border bg-muted/20 flex flex-col md:flex-row md:items-center justify-between gap-3 text-xs"
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <Badge
                        className={
                          inc.status === "active"
                            ? "bg-rose-600 text-white text-[10px] font-bold"
                            : inc.status === "resolved"
                              ? "bg-emerald-600 text-white text-[10px] font-bold"
                              : "bg-slate-500 text-white text-[10px] font-bold"
                        }
                      >
                        {inc.status === "active"
                          ? "EM ANDAMENTO"
                          : inc.status === "resolved"
                            ? "RESTABELECIDA"
                            : "CANCELADA"}
                      </Badge>
                      {inc.dryRun && (
                        <Badge variant="outline" className="text-[10px] border-amber-500/50 text-amber-600 dark:text-amber-400">
                          Simulação
                        </Badge>
                      )}
                      {inc.isStormMode && (
                        <Badge variant="outline" className="text-[10px] border-amber-500/50 text-amber-600 dark:text-amber-400">
                          ⛈️ Temporal
                        </Badge>
                      )}
                      <span className="font-bold text-foreground">
                        {new Date(inc.startedAt).toLocaleDateString("pt-BR")} às {inc.startedTimeBr}
                        {inc.restoredTimeBr ? ` → ${inc.restoredTimeBr}` : ""}
                      </span>
                      {inc.durationLabel && (
                        <span className="text-muted-foreground flex items-center gap-1 font-mono text-[11px]">
                          <Clock className="w-3 h-3" /> {inc.durationLabel}
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-muted-foreground">
                      Origem: <strong>{inc.source === "tuya_auto" ? "Tomada Tuya" : inc.source === "webhook" ? "Webhook" : "Manual"}</strong> ({inc.triggeredBy}) •{" "}
                      Queda: <strong>{inc.eligibleCount}</strong> contato(s) em <strong>{inc.eligibleFlatsCount}</strong> flat(s)
                      {inc.recoveryRecipientsCount !== undefined && (
                        <> • Volta: <strong>{inc.recoveryRecipientsCount}</strong> contato(s)</>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
                    {inc.outageBroadcastCampaignId && onInspectCampaign && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => onInspectCampaign(inc.outageBroadcastCampaignId!)}
                        className="h-7 text-[11px] font-bold rounded-lg gap-1"
                      >
                        <Eye className="w-3 h-3" /> Log Queda
                      </Button>
                    )}
                    {inc.recoveryBroadcastCampaignId && onInspectCampaign && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => onInspectCampaign(inc.recoveryBroadcastCampaignId!)}
                        className="h-7 text-[11px] font-bold rounded-lg gap-1"
                      >
                        <Eye className="w-3 h-3" /> Log Volta
                      </Button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* MODAL: CONFIRMAR ACIONAMENTO MANUAL DE FALTA DE ENERGIA */}
      <Dialog open={triggerModalOpen} onOpenChange={setTriggerModalOpen}>
        <DialogContent className="max-w-md rounded-2xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base font-extrabold">
              <ZapOff className="w-5 h-5 text-rose-600" />
              Acionar Modo Falta de Energia
            </DialogTitle>
            <DialogDescription className="text-xs">
              Serão notificados <strong>{eligibleStats?.totalRecipients ?? 0} contato(s)</strong> em{" "}
              <strong>{eligibleStats?.flatsCount ?? 0} flat(s)</strong> elegíveis agora, e a IA Sofia ficará ciente da queda geral.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 py-2">
            <div className="space-y-1.5">
              <Label className="text-xs font-bold">Texto Climático (Campos dos Goytacazes)</Label>
              <div className="grid grid-cols-3 gap-1.5">
                {(
                  [
                    { id: "auto", label: "Automático" },
                    { id: "storm", label: "⛈️ Temporal" },
                    { id: "normal", label: "⚡ Normal" }
                  ] as const
                ).map((opt) => (
                  <Button
                    key={opt.id}
                    type="button"
                    size="sm"
                    variant={manualWeatherMode === opt.id ? "default" : "outline"}
                    onClick={() => setManualWeatherMode(opt.id)}
                    className={
                      manualWeatherMode === opt.id
                        ? "h-8 text-xs font-bold rounded-xl bg-[#0F3D4C] hover:bg-[#091E26] text-white"
                        : "h-8 text-xs font-bold rounded-xl"
                    }
                  >
                    {opt.label}
                  </Button>
                ))}
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30">
              <div>
                <div className="text-xs font-bold">Executar em Modo Simulação (Dry-Run)</div>
                <div className="text-[11px] text-muted-foreground">Avisa somente o Admin, sem enviar aos hóspedes</div>
              </div>
              <Switch checked={manualDryRun} onCheckedChange={setManualDryRun} />
            </div>
          </div>

          <DialogFooter className="gap-2">
            <Button variant="outline" size="sm" onClick={() => setTriggerModalOpen(false)} className="rounded-xl">
              Cancelar
            </Button>
            <Button
              size="sm"
              disabled={triggeringAction}
              onClick={handleManualTriggerOutage}
              className="rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold gap-1.5"
            >
              <ZapOff className="w-4 h-4" />
              {triggeringAction
                ? "Acionando..."
                : manualDryRun
                  ? "Simular Queda (Dry-Run)"
                  : "Confirmar & Disparar Agora"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* MODAL: CONFIRMAR RESTABELECIMENTO DE ENERGIA */}
      <Dialog open={restoreModalOpen} onOpenChange={setRestoreModalOpen}>
        <DialogContent className="max-w-md rounded-2xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base font-extrabold">
              <CheckCircle2 className="w-5 h-5 text-emerald-600" />
              Informar Energia Restabelecida
            </DialogTitle>
            <DialogDescription className="text-xs">
              Encerra o modo de falta de energia geral, retoma operação normal da IA Sofia e avisa apenas os hóspedes notificados nesta queda que ainda não fizeram check-out (
              <strong>{payload?.recoveryPreview?.recipients?.length ?? 0} contato(s)</strong>).
            </DialogDescription>
          </DialogHeader>

          <div className="py-2">
            <div className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-muted/40 border border-border">
              <div>
                <div className="text-xs font-bold">Disparar mensagem de "Energia Restabelecida"</div>
                <div className="text-[11px] text-muted-foreground">
                  {payload?.recoveryPreview?.skippedCheckedOut?.length
                    ? `${payload.recoveryPreview.skippedCheckedOut.length} hóspede(s) já deram check-out e foram removidos automaticamente.`
                    : "Enviado somente para quem recebeu o alerta da queda."}
                </div>
              </div>
              <Switch checked={restoreSendBroadcast} onCheckedChange={setRestoreSendBroadcast} />
            </div>
          </div>

          <DialogFooter className="gap-2">
            <Button variant="outline" size="sm" onClick={() => setRestoreModalOpen(false)} className="rounded-xl">
              Cancelar
            </Button>
            <Button
              size="sm"
              disabled={triggeringAction}
              onClick={handleManualRestore}
              className="rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold gap-1.5"
            >
              <CheckCircle2 className="w-4 h-4" />
              {triggeringAction ? "Processando..." : "Confirmar Restabelecimento"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
