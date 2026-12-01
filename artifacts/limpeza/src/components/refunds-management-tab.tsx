import { useState, useEffect, useCallback } from "react"
import { useLocation } from "wouter"
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Badge } from "@/components/ui/badge"
import { Switch } from "@/components/ui/switch"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog"
import {
  RotateCcw, CheckCircle2, Clock, AlertTriangle, XCircle, RefreshCw,
  Search, Send, Gift, Check, FileText, ShieldAlert, Settings2, ExternalLink, Ban
} from "lucide-react"
import { useToast } from "@/hooks/use-toast"

interface RefundsManagementTabProps {
  onPendingCountChange?: (count: number) => void
  onRefundMutated?: () => void
}

function fmtMoney(v: any) {
  return Number(v || 0).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

function fmtDateTime(iso?: string | null) {
  if (!iso) return "—"
  try {
    return new Date(iso).toLocaleString("pt-BR", {
      timeZone: "America/Sao_Paulo",
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit"
    })
  } catch {
    return String(iso)
  }
}

function getStatusMeta(status: string) {
  switch (status) {
    case "estornado":
      return { label: "Estornado", badgeClass: "bg-emerald-600 text-white", icon: CheckCircle2 }
    case "processando":
      return { label: "Processando (Banco)", badgeClass: "bg-blue-600 text-white", icon: Clock }
    case "aguardando_aprovacao":
      return { label: "Aguardando Aprovação (> Teto)", badgeClass: "bg-amber-600 text-white", icon: ShieldAlert }
    case "pendente_manual":
      return { label: "Pendente (Ação Manual)", badgeClass: "bg-orange-600 text-white", icon: AlertTriangle }
    case "falhou":
      return { label: "Falhou no Gateway", badgeClass: "bg-rose-600 text-white", icon: XCircle }
    case "credito_gerado":
      return { label: "Crédito CRM", badgeClass: "bg-indigo-600 text-white", icon: Gift }
    case "cancelado":
      return { label: "Encerrado (Sem Estorno)", badgeClass: "bg-slate-500 text-white", icon: Ban }
    default:
      return { label: status || "Pendente", badgeClass: "bg-slate-600 text-white", icon: Clock }
  }
}

function getGatewayLabel(gw?: string | null) {
  if (gw === "inter_pix") return "PIX Devolução (Banco Inter)"
  if (gw === "inter_pix_cashout") return "PIX Envio Chave (Banco Inter)"
  if (gw === "mercadopago") return "Cartão (Mercado Pago)"
  if (gw === "credit") return "Crédito CRM"
  if (gw === "manual_external") return "Baixa Manual (Externo)"
  return "Não identificado"
}

export function RefundsManagementTab({ onPendingCountChange, onRefundMutated }: RefundsManagementTabProps) {
  const [, setLocation] = useLocation()
  const { toast } = useToast()

  const [refunds, setRefunds] = useState<any[]>([])
  const [summary, setSummary] = useState<any>({})
  const [loading, setLoading] = useState(true)
  const [statusFilter, setStatusFilter] = useState<string>("pending_action")
  const [searchQuery, setSearchQuery] = useState("")
  const [busyId, setBusyId] = useState<string | null>(null)

  // Configuração rápida de teto / NFS-e
  const [configOpen, setConfigOpen] = useState(false)
  const [autoRefundEnabled, setAutoRefundEnabled] = useState(true)
  const [autoRefundLimit, setAutoRefundLimit] = useState("2000")
  const [autoCancelNfse, setAutoCancelNfse] = useState(true)
  const [savingConfig, setSavingConfig] = useState(false)

  // Modal PIX Cash-out por Chave
  const [pixModalRec, setPixModalRec] = useState<any | null>(null)
  const [pixKeyInput, setPixKeyInput] = useState("")
  const [pixAmountInput, setPixAmountInput] = useState("")
  const [pixNotesInput, setPixNotesInput] = useState("")

  // Modal Converter em Crédito
  const [creditModalRec, setCreditModalRec] = useState<any | null>(null)
  const [creditAmountInput, setCreditAmountInput] = useState("")
  const [creditNotesInput, setCreditNotesInput] = useState("")
  const [creditNotifyGuest, setCreditNotifyGuest] = useState(true)

  // Modal Baixa Manual / Encerrar
  const [manualModalRec, setManualModalRec] = useState<any | null>(null)
  const [manualAction, setManualAction] = useState<"manual_refunded" | "dismiss_no_refund">("manual_refunded")
  const [manualReceiptInput, setManualReceiptInput] = useState("")
  const [manualAmountInput, setManualAmountInput] = useState("")
  const [manualNotesInput, setManualNotesInput] = useState("")
  const [manualNotifyGuest, setManualNotifyGuest] = useState(true)

  const fetchRefunds = useCallback(async (silent = false) => {
    if (!silent) setLoading(true)
    try {
      const qs = new URLSearchParams()
      if (statusFilter) qs.set("status", statusFilter)
      if (searchQuery.trim()) qs.set("q", searchQuery.trim())
      const res = await fetch(`/api/pms/refunds?${qs.toString()}`, { credentials: "include" })
      if (res.ok) {
        const data = await res.json()
        setRefunds(Array.isArray(data.refunds) ? data.refunds : [])
        setSummary(data.summary || {})
        if (onPendingCountChange) {
          onPendingCountChange(Number(data.summary?.pendingActionCount || 0))
        }
        if (data.config) {
          setAutoRefundEnabled(data.config.autoRefundEnabled !== false)
          setAutoRefundLimit(String(data.config.autoRefundLimit ?? 2000))
          setAutoCancelNfse(data.config.autoCancelNfseOnFullRefund !== false)
        }
      }
    } catch (err: any) {
      toast({ title: "Erro ao carregar estornos", description: err?.message || "Tente novamente.", variant: "destructive" })
    } finally {
      setLoading(false)
    }
  }, [statusFilter, searchQuery, onPendingCountChange, toast])

  useEffect(() => {
    fetchRefunds()
  }, [fetchRefunds])

  const handleExecuteGateway = async (rec: any) => {
    setBusyId(rec.id)
    try {
      const res = await fetch(`/api/pms/refunds/${encodeURIComponent(rec.id)}/execute`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({})
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || "Falha ao executar estorno via gateway.")
      const st = data.refund?.status
      toast({
        title: st === "estornado"
          ? "Estorno concluído no gateway!"
          : st === "processando"
            ? "Devolução enviada ao banco (EM_PROCESSAMENTO)"
            : "Estorno requer tratativa manual",
        description: data.refund?.receiptId
          ? `Protocolo: ${data.refund.receiptId}`
          : (data.refund?.pendingReason || "Status atualizado."),
        variant: st === "falhou" ? "destructive" : "default"
      })
      await fetchRefunds(true)
      onRefundMutated?.()
    } catch (err: any) {
      toast({ title: "Erro no estorno", description: err?.message || "Tente novamente.", variant: "destructive" })
    } finally {
      setBusyId(null)
    }
  }

  const handleSyncStatus = async (rec: any) => {
    setBusyId(rec.id)
    try {
      const res = await fetch(`/api/pms/refunds/${encodeURIComponent(rec.id)}/sync-status`, {
        method: "POST",
        credentials: "include"
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || "Falha ao consultar status no Banco Inter.")
      toast({
        title: data.changed ? `Status atualizado: ${data.refund?.status}` : "Ainda em processamento no banco",
        description: data.refund?.receiptId ? `Protocolo: ${data.refund.receiptId}` : "Consulte novamente em instantes."
      })
      await fetchRefunds(true)
      onRefundMutated?.()
    } catch (err: any) {
      toast({ title: "Erro ao consultar", description: err?.message, variant: "destructive" })
    } finally {
      setBusyId(null)
    }
  }

  const handleSubmitPixCashout = async () => {
    if (!pixModalRec) return
    if (!pixKeyInput.trim()) {
      toast({ title: "Informe a chave PIX", variant: "destructive" })
      return
    }
    setBusyId(pixModalRec.id)
    try {
      const res = await fetch(`/api/pms/refunds/${encodeURIComponent(pixModalRec.id)}/pix-cashout`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          pixKey: pixKeyInput.trim(),
          amount: pixAmountInput ? Number(pixAmountInput.replace(",", ".")) : undefined,
          notes: pixNotesInput.trim()
        })
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || "Falha ao enviar PIX.")
      toast({
        title: "PIX de estorno enviado pelo Banco Inter!",
        description: `Comprovante/TxId: ${data.refund?.receiptId || "OK"}`
      })
      setPixModalRec(null)
      await fetchRefunds(true)
      onRefundMutated?.()
    } catch (err: any) {
      toast({ title: "Erro ao enviar PIX", description: err?.message, variant: "destructive" })
    } finally {
      setBusyId(null)
    }
  }

  const handleSubmitCredit = async () => {
    if (!creditModalRec) return
    setBusyId(creditModalRec.id)
    try {
      const res = await fetch(`/api/pms/refunds/${encodeURIComponent(creditModalRec.id)}/convert-credit`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          amount: creditAmountInput ? Number(creditAmountInput.replace(",", ".")) : undefined,
          notes: creditNotesInput.trim(),
          notifyGuest: creditNotifyGuest
        })
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || "Falha ao gerar crédito.")
      toast({
        title: "Crédito gerado no CRM!",
        description: `Código: ${data.refund?.creditCode || "OK"} • R$ ${fmtMoney(data.refund?.refundedAmount)}`
      })
      setCreditModalRec(null)
      await fetchRefunds(true)
      onRefundMutated?.()
    } catch (err: any) {
      toast({ title: "Erro ao gerar crédito", description: err?.message, variant: "destructive" })
    } finally {
      setBusyId(null)
    }
  }

  const handleSubmitManual = async () => {
    if (!manualModalRec) return
    setBusyId(manualModalRec.id)
    try {
      const res = await fetch(`/api/pms/refunds/${encodeURIComponent(manualModalRec.id)}/mark-manual`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          action: manualAction,
          receiptId: manualReceiptInput.trim(),
          amount: manualAmountInput ? Number(manualAmountInput.replace(",", ".")) : undefined,
          notes: manualNotesInput.trim(),
          notifyGuest: manualAction === "manual_refunded" ? manualNotifyGuest : false
        })
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || "Falha ao salvar baixa manual.")
      toast({
        title: manualAction === "dismiss_no_refund" ? "Estorno encerrado (sem devolução)" : "Baixa manual registrada!",
        description: manualAction === "dismiss_no_refund"
          ? "Reserva marcada sem estorno."
          : `R$ ${fmtMoney(data.refund?.refundedAmount)} marcado como estornado.`
      })
      setManualModalRec(null)
      await fetchRefunds(true)
      onRefundMutated?.()
    } catch (err: any) {
      toast({ title: "Erro na baixa manual", description: err?.message, variant: "destructive" })
    } finally {
      setBusyId(null)
    }
  }

  const handleSaveConfig = async () => {
    setSavingConfig(true)
    try {
      const res = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          refundConfig: {
            autoRefundEnabled,
            autoRefundLimit: Math.max(0, Number(String(autoRefundLimit).replace(",", ".")) || 0),
            autoCancelNfseOnFullRefund: autoCancelNfse
          }
        })
      })
      if (!res.ok) throw new Error("Falha ao salvar regras de estorno.")
      toast({ title: "Regras de estorno atualizadas!" })
      setConfigOpen(false)
      await fetchRefunds(true)
    } catch (err: any) {
      toast({ title: "Erro", description: err?.message, variant: "destructive" })
    } finally {
      setSavingConfig(false)
    }
  }

  return (
    <div className="space-y-4">
      {/* KPIs de Estornos */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Card className="border-border/60 rounded-2xl">
          <CardContent className="p-4 space-y-1">
            <div className="text-[11px] font-bold uppercase text-muted-foreground flex items-center justify-between">
              <span>Pendentes de Ação</span>
              <AlertTriangle className="w-4 h-4 text-amber-500" />
            </div>
            <div className="text-2xl font-black text-amber-600">{summary.pendingActionCount || 0}</div>
            <div className="text-[11px] text-muted-foreground font-mono">
              R$ {fmtMoney(summary.pendingAmount)} em aberto
            </div>
          </CardContent>
        </Card>

        <Card className="border-border/60 rounded-2xl">
          <CardContent className="p-4 space-y-1">
            <div className="text-[11px] font-bold uppercase text-muted-foreground flex items-center justify-between">
              <span>Aguardando Aprovação</span>
              <ShieldAlert className="w-4 h-4 text-orange-500" />
            </div>
            <div className="text-2xl font-black text-orange-600">{summary.awaitingApprovalCount || 0}</div>
            <div className="text-[11px] text-muted-foreground">
              Acima do teto de R$ {fmtMoney(autoRefundLimit)}
            </div>
          </CardContent>
        </Card>

        <Card className="border-border/60 rounded-2xl">
          <CardContent className="p-4 space-y-1">
            <div className="text-[11px] font-bold uppercase text-muted-foreground flex items-center justify-between">
              <span>Estornos Concluídos</span>
              <CheckCircle2 className="w-4 h-4 text-emerald-500" />
            </div>
            <div className="text-2xl font-black text-emerald-600">{summary.completedCount || 0}</div>
            <div className="text-[11px] text-muted-foreground font-mono">
              R$ {fmtMoney(summary.refundedAmount)} devolvidos
            </div>
          </CardContent>
        </Card>

        <Card className="border-border/60 rounded-2xl">
          <CardContent className="p-4 space-y-1">
            <div className="text-[11px] font-bold uppercase text-muted-foreground flex items-center justify-between">
              <span>Créditos Gerados</span>
              <Gift className="w-4 h-4 text-indigo-500" />
            </div>
            <div className="text-2xl font-black text-indigo-600">{summary.creditCount || 0}</div>
            <div className="text-[11px] text-muted-foreground font-mono">
              R$ {fmtMoney(summary.creditAmount)} em CRM
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Filtros + Regras */}
      <Card className="border-border/60 bg-card rounded-2xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {[
              { id: "pending_action", label: `Pendentes (${summary.pendingActionCount || 0})` },
              { id: "aguardando_aprovacao", label: `Acima do Teto (${summary.awaitingApprovalCount || 0})` },
              { id: "falhou", label: `Falhos (${summary.failedCount || 0})` },
              { id: "processando", label: `Processando (${summary.processingCount || 0})` },
              { id: "estornado", label: `Concluídos (${summary.completedCount || 0})` },
              { id: "credito_gerado", label: `Créditos (${summary.creditCount || 0})` },
              { id: "all", label: `Todos (${summary.totalCount || 0})` }
            ].map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setStatusFilter(f.id)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all ${
                  statusFilter === f.id
                    ? "bg-primary text-primary-foreground shadow-xs"
                    : "bg-muted/60 text-muted-foreground hover:text-foreground"
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => setConfigOpen(true)} className="h-8 text-xs font-bold rounded-xl gap-1.5">
              <Settings2 className="w-3.5 h-3.5" />
              <span>Regras (Teto R$ {fmtMoney(autoRefundLimit)})</span>
            </Button>
            <Button variant="outline" size="sm" onClick={() => fetchRefunds()} disabled={loading} className="h-8 text-xs font-bold rounded-xl gap-1.5">
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
              <span>Atualizar</span>
            </Button>
          </div>
        </div>

        <div className="relative">
          <Search className="w-4 h-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
          <Input
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Buscar por código da reserva (ex.: RES-712-0768), hóspede, flat ou protocolo..."
            className="pl-9 h-9 text-xs rounded-xl"
          />
        </div>
      </Card>

      {/* Lista de Estornos */}
      {loading ? (
        <Card className="rounded-2xl border-border/60 p-8 text-center text-xs text-muted-foreground">
          Carregando fila de estornos...
        </Card>
      ) : refunds.length === 0 ? (
        <Card className="rounded-2xl border-border/60 p-8 text-center space-y-2">
          <RotateCcw className="w-8 h-8 text-muted-foreground/50 mx-auto" />
          <div className="text-sm font-bold text-foreground">Nenhum estorno encontrado neste filtro</div>
          <p className="text-xs text-muted-foreground">
            Todos os cancelamentos e reduções elegíveis aparecerão automaticamente aqui com status em tempo real.
          </p>
        </Card>
      ) : (
        <div className="space-y-3">
          {refunds.map((rec) => {
            const meta = getStatusMeta(rec.status)
            const StatusIcon = meta.icon
            const isActionable = ["aguardando_aprovacao", "pendente_manual", "falhou"].includes(rec.status)
            const isProcessing = rec.status === "processando"
            const nfseAlert = Array.isArray(rec.nfseActions)
              ? rec.nfseActions.find((a: any) => a && (a.status === "manual_alert" || a.status === "cancel_failed"))
              : null
            const nfseAutoCancelled = Array.isArray(rec.nfseActions)
              ? rec.nfseActions.find((a: any) => a && a.status === "cancelled_auto")
              : null

            return (
              <Card key={rec.id} className="rounded-2xl border-border/70 bg-card shadow-2xs overflow-hidden">
                <CardContent className="p-4 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono font-black text-sm text-foreground">{rec.reservationCode}</span>
                        {rec.flatNumber && (
                          <Badge variant="outline" className="text-[10px] font-bold">Flat {rec.flatNumber}</Badge>
                        )}
                        <Badge className={`text-[10px] font-bold gap-1 ${meta.badgeClass}`}>
                          <StatusIcon className="w-3 h-3" />
                          <span>{meta.label}</span>
                        </Badge>
                        {rec.isLegacyBackfill && (
                          <Badge variant="outline" className="text-[10px] font-bold border-amber-400 text-amber-700 bg-amber-50 dark:bg-amber-950/40 dark:text-amber-300">
                            Cancelamento anterior — conferir
                          </Badge>
                        )}
                      </div>
                      <div className="text-xs font-semibold text-foreground">
                        {rec.guestName} {rec.guestPhone ? `• ${rec.guestPhone}` : ""}
                      </div>
                      <div className="text-[11px] text-muted-foreground flex flex-wrap gap-x-3 gap-y-0.5">
                        <span>Origem: <strong>{rec.originLabel || rec.origin}</strong></span>
                        <span>Meio: <strong>{getGatewayLabel(rec.gateway)}</strong></span>
                        <span>Criado em: <strong>{fmtDateTime(rec.createdAt)}</strong></span>
                        {rec.completedAt && <span>Concluído em: <strong>{fmtDateTime(rec.completedAt)}</strong></span>}
                      </div>
                    </div>

                    <div className="text-right shrink-0">
                      <div className="text-lg font-black font-mono text-foreground">
                        R$ {fmtMoney(rec.requestedAmount)}
                      </div>
                      {Number(rec.refundedAmount) > 0 && (
                        <div className="text-[11px] font-bold text-emerald-600 font-mono">
                          Devolvido: R$ {fmtMoney(rec.refundedAmount)}
                        </div>
                      )}
                      {rec.receiptId && (
                        <div className="text-[10px] text-muted-foreground font-mono">
                          Ref: {rec.receiptId}
                        </div>
                      )}
                    </div>
                  </div>

                  {rec.pendingReason && (
                    <div className={`p-2.5 rounded-xl text-xs border ${
                      rec.status === "falhou"
                        ? "bg-rose-500/10 border-rose-500/30 text-rose-700 dark:text-rose-300"
                        : "bg-amber-500/10 border-amber-500/30 text-amber-800 dark:text-amber-300"
                    }`}>
                      {rec.pendingReason}
                    </div>
                  )}

                  {nfseAutoCancelled && (
                    <div className="p-2.5 rounded-xl text-xs bg-emerald-500/10 border border-emerald-500/30 text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
                      <FileText className="w-4 h-4 shrink-0" />
                      <span>{nfseAutoCancelled.message}</span>
                    </div>
                  )}

                  {nfseAlert && (
                    <div className="p-2.5 rounded-xl text-xs bg-rose-500/10 border border-rose-500/30 text-rose-700 dark:text-rose-300 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <FileText className="w-4 h-4 shrink-0" />
                        <span><strong>NFS-e:</strong> {nfseAlert.message}</span>
                      </div>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setLocation("/notas")}
                        className="h-7 text-[11px] font-bold rounded-lg gap-1 border-rose-400 text-rose-700"
                      >
                        <ExternalLink className="w-3 h-3" />
                        <span>Abrir /notas</span>
                      </Button>
                    </div>
                  )}

                  {/* Ações do Administrador */}
                  {(isActionable || isProcessing) && (
                    <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-border/50">
                      {isActionable && (
                        <>
                          <Button
                            size="sm"
                            disabled={busyId === rec.id}
                            onClick={() => handleExecuteGateway(rec)}
                            className="h-8 text-xs font-bold rounded-xl gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white"
                          >
                            <RotateCcw className={`w-3.5 h-3.5 ${busyId === rec.id ? "animate-spin" : ""}`} />
                            <span>
                              {rec.status === "aguardando_aprovacao"
                                ? "Aprovar e Estornar via API"
                                : "Executar / Tentar via Gateway"}
                            </span>
                          </Button>

                          <Button
                            size="sm"
                            variant="outline"
                            disabled={busyId === rec.id}
                            onClick={() => {
                              setPixModalRec(rec)
                              setPixKeyInput(rec.guestDocument || rec.guestPhone || "")
                              setPixAmountInput(String(Number(rec.requestedAmount || 0).toFixed(2)))
                              setPixNotesInput("")
                            }}
                            className="h-8 text-xs font-bold rounded-xl gap-1.5"
                          >
                            <Send className="w-3.5 h-3.5 text-teal-600" />
                            <span>Enviar PIX (Chave)</span>
                          </Button>

                          <Button
                            size="sm"
                            variant="outline"
                            disabled={busyId === rec.id}
                            onClick={() => {
                              setCreditModalRec(rec)
                              setCreditAmountInput(String(Number(rec.requestedAmount || 0).toFixed(2)))
                              setCreditNotesInput("")
                              setCreditNotifyGuest(true)
                            }}
                            className="h-8 text-xs font-bold rounded-xl gap-1.5"
                          >
                            <Gift className="w-3.5 h-3.5 text-indigo-600" />
                            <span>Converter em Crédito</span>
                          </Button>

                          <Button
                            size="sm"
                            variant="outline"
                            disabled={busyId === rec.id}
                            onClick={() => {
                              setManualModalRec(rec)
                              setManualAction("manual_refunded")
                              setManualReceiptInput("")
                              setManualAmountInput(String(Number(rec.requestedAmount || 0).toFixed(2)))
                              setManualNotesInput("")
                              setManualNotifyGuest(true)
                            }}
                            className="h-8 text-xs font-bold rounded-xl gap-1.5"
                          >
                            <Check className="w-3.5 h-3.5" />
                            <span>Baixa Manual / Encerrar</span>
                          </Button>
                        </>
                      )}

                      {isProcessing && (
                        <Button
                          size="sm"
                          disabled={busyId === rec.id}
                          onClick={() => handleSyncStatus(rec)}
                          className="h-8 text-xs font-bold rounded-xl gap-1.5 bg-blue-600 hover:bg-blue-700 text-white"
                        >
                          <RefreshCw className={`w-3.5 h-3.5 ${busyId === rec.id ? "animate-spin" : ""}`} />
                          <span>Consultar Liquidação no Banco Inter</span>
                        </Button>
                      )}
                    </div>
                  )}
                </CardContent>
              </Card>
            )
          })}
        </div>
      )}

      {/* Modal: Regras de Estorno */}
      <Dialog open={configOpen} onOpenChange={setConfigOpen}>
        <DialogContent className="sm:max-w-md rounded-2xl">
          <DialogHeader>
            <DialogTitle className="text-base font-black flex items-center gap-2">
              <Settings2 className="w-4 h-4 text-primary" />
              <span>Regras do Motor de Estornos</span>
            </DialogTitle>
            <DialogDescription className="text-xs">
              Defina o teto de segurança para estornos automáticos no Portal do Hóspede e o tratamento automático de NFS-e.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 text-xs py-2">
            <div className="flex items-center justify-between gap-3 p-3 rounded-xl bg-muted/40 border border-border">
              <div>
                <div className="font-bold">Estorno automático no autoatendimento</div>
                <div className="text-[11px] text-muted-foreground">Dispara devolução PIX Inter / MP na hora até o teto configurado</div>
              </div>
              <Switch checked={autoRefundEnabled} onCheckedChange={setAutoRefundEnabled} />
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs font-bold">Teto de segurança para estorno automático (R$)</Label>
              <Input
                type="number"
                step="0.01"
                min="0"
                value={autoRefundLimit}
                onChange={(e) => setAutoRefundLimit(e.target.value)}
                className="rounded-xl text-xs font-mono"
              />
              <p className="text-[11px] text-muted-foreground">
                Acima deste valor, o cancelamento gera alerta urgente no WhatsApp e aguarda aprovação em 1 clique do gestor. Use 0 para sem limite.
              </p>
            </div>

            <div className="flex items-center justify-between gap-3 p-3 rounded-xl bg-muted/40 border border-border">
              <div>
                <div className="font-bold">Cancelar NFS-e automaticamente em estorno 100%</div>
                <div className="text-[11px] text-muted-foreground">Transmite evento e101101 na SEFIN Nacional quando a nota for exclusiva da reserva</div>
              </div>
              <Switch checked={autoCancelNfse} onCheckedChange={setAutoCancelNfse} />
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setConfigOpen(false)} className="rounded-xl text-xs">Cancelar</Button>
            <Button onClick={handleSaveConfig} disabled={savingConfig} className="rounded-xl text-xs font-bold">
              {savingConfig ? "Salvando..." : "Salvar Regras"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Modal: Enviar PIX por Chave */}
      <Dialog open={Boolean(pixModalRec)} onOpenChange={(o) => { if (!o) setPixModalRec(null) }}>
        <DialogContent className="sm:max-w-md rounded-2xl">
          <DialogHeader>
            <DialogTitle className="text-base font-black flex items-center gap-2">
              <Send className="w-4 h-4 text-teal-600" />
              <span>Enviar PIX de Estorno • {pixModalRec?.reservationCode}</span>
            </DialogTitle>
            <DialogDescription className="text-xs">
              Dispara transferência PIX via Banco Inter para a chave informada do hóspede (use quando não houver e2eId de devolução automática).
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 text-xs py-1">
            <div className="space-y-1">
              <Label className="text-xs font-bold">Chave PIX do Beneficiário (CPF, CNPJ, E-mail, Telefone ou Aleatória)</Label>
              <Input value={pixKeyInput} onChange={(e) => setPixKeyInput(e.target.value)} placeholder="Informe a chave PIX confirmada com o hóspede" className="rounded-xl text-xs" />
            </div>
            <div className="space-y-1">
              <Label className="text-xs font-bold">Valor a enviar (R$)</Label>
              <Input type="number" step="0.01" value={pixAmountInput} onChange={(e) => setPixAmountInput(e.target.value)} className="rounded-xl text-xs font-mono" />
            </div>
            <div className="space-y-1">
              <Label className="text-xs font-bold">Observação interna (opcional)</Label>
              <Textarea value={pixNotesInput} onChange={(e) => setPixNotesInput(e.target.value)} rows={2} className="rounded-xl text-xs" />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPixModalRec(null)} className="rounded-xl text-xs">Cancelar</Button>
            <Button onClick={handleSubmitPixCashout} disabled={busyId === pixModalRec?.id} className="rounded-xl text-xs font-bold bg-teal-600 hover:bg-teal-700 text-white">
              {busyId === pixModalRec?.id ? "Enviando PIX..." : "Confirmar Envio PIX"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Modal: Converter em Crédito */}
      <Dialog open={Boolean(creditModalRec)} onOpenChange={(o) => { if (!o) setCreditModalRec(null) }}>
        <DialogContent className="sm:max-w-md rounded-2xl">
          <DialogHeader>
            <DialogTitle className="text-base font-black flex items-center gap-2">
              <Gift className="w-4 h-4 text-indigo-600" />
              <span>Converter em Crédito CRM • {creditModalRec?.reservationCode}</span>
            </DialogTitle>
            <DialogDescription className="text-xs">
              Gera saldo de crédito vinculado ao hóspede/solicitante para futuras hospedagens.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 text-xs py-1">
            <div className="space-y-1">
              <Label className="text-xs font-bold">Valor do crédito (R$)</Label>
              <Input type="number" step="0.01" value={creditAmountInput} onChange={(e) => setCreditAmountInput(e.target.value)} className="rounded-xl text-xs font-mono" />
            </div>
            <div className="space-y-1">
              <Label className="text-xs font-bold">Observação / Condição (opcional)</Label>
              <Textarea value={creditNotesInput} onChange={(e) => setCreditNotesInput(e.target.value)} rows={2} className="rounded-xl text-xs" />
            </div>
            <div className="flex items-center justify-between p-2.5 rounded-xl bg-muted/40 border border-border">
              <span className="font-semibold">Notificar hóspede no WhatsApp</span>
              <Switch checked={creditNotifyGuest} onCheckedChange={setCreditNotifyGuest} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCreditModalRec(null)} className="rounded-xl text-xs">Cancelar</Button>
            <Button onClick={handleSubmitCredit} disabled={busyId === creditModalRec?.id} className="rounded-xl text-xs font-bold bg-indigo-600 hover:bg-indigo-700 text-white">
              {busyId === creditModalRec?.id ? "Gerando..." : "Gerar Crédito CRM"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Modal: Baixa Manual / Encerrar */}
      <Dialog open={Boolean(manualModalRec)} onOpenChange={(o) => { if (!o) setManualModalRec(null) }}>
        <DialogContent className="sm:max-w-md rounded-2xl">
          <DialogHeader>
            <DialogTitle className="text-base font-black">Baixa Manual • {manualModalRec?.reservationCode}</DialogTitle>
            <DialogDescription className="text-xs">
              Registre um estorno já feito pelo aplicativo do banco/Mercado Pago ou encerre a pendência caso não haja valor a devolver.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 text-xs py-1">
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setManualAction("manual_refunded")}
                className={`p-2.5 rounded-xl border text-left font-bold ${
                  manualAction === "manual_refunded"
                    ? "border-emerald-500 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                    : "border-border text-muted-foreground"
                }`}
              >
                ✓ Já estornei fora do sistema
              </button>
              <button
                type="button"
                onClick={() => setManualAction("dismiss_no_refund")}
                className={`p-2.5 rounded-xl border text-left font-bold ${
                  manualAction === "dismiss_no_refund"
                    ? "border-rose-500 bg-rose-500/10 text-rose-700 dark:text-rose-300"
                    : "border-border text-muted-foreground"
                }`}
              >
                ✕ Encerrar sem estorno
              </button>
            </div>

            {manualAction === "manual_refunded" && (
              <>
                <div className="space-y-1">
                  <Label className="text-xs font-bold">Valor estornado (R$)</Label>
                  <Input type="number" step="0.01" value={manualAmountInput} onChange={(e) => setManualAmountInput(e.target.value)} className="rounded-xl text-xs font-mono" />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs font-bold">ID / Protocolo do Comprovante (opcional)</Label>
                  <Input value={manualReceiptInput} onChange={(e) => setManualReceiptInput(e.target.value)} placeholder="Ex.: E18236120... ou protocolo MP" className="rounded-xl text-xs font-mono" />
                </div>
                <div className="flex items-center justify-between p-2.5 rounded-xl bg-muted/40 border border-border">
                  <span className="font-semibold">Enviar confirmação de estorno no WhatsApp</span>
                  <Switch checked={manualNotifyGuest} onCheckedChange={setManualNotifyGuest} />
                </div>
              </>
            )}

            <div className="space-y-1">
              <Label className="text-xs font-bold">Observação / Justificativa</Label>
              <Textarea value={manualNotesInput} onChange={(e) => setManualNotesInput(e.target.value)} rows={2} placeholder="Ex.: Devolução feita manualmente pelo app Inter em 01/12..." className="rounded-xl text-xs" />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setManualModalRec(null)} className="rounded-xl text-xs">Cancelar</Button>
            <Button onClick={handleSubmitManual} disabled={busyId === manualModalRec?.id} className="rounded-xl text-xs font-bold">
              {busyId === manualModalRec?.id ? "Salvando..." : "Confirmar"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
