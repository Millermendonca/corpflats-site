import { useState, useEffect } from "react"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Badge } from "@/components/ui/badge"
import { RotateCcw, AlertTriangle, CheckCircle2, FileText, Gift, Ban, RefreshCw, ShieldAlert } from "lucide-react"

interface PmsCancelRefundDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  reservation: any | null
  onConfirmCancel: (payload: {
    refundResolution: "auto_refund" | "partial_refund" | "credit" | "no_refund"
    refundAmount?: number
    reason: string
  }) => Promise<void>
}

function fmtMoney(v: any) {
  return Number(v || 0).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

export function PmsCancelRefundDialog({
  open,
  onOpenChange,
  reservation,
  onConfirmCancel
}: PmsCancelRefundDialogProps) {
  const [loadingPreview, setLoadingPreview] = useState(false)
  const [preview, setPreview] = useState<any | null>(null)
  const [resolution, setResolution] = useState<"auto_refund" | "partial_refund" | "credit" | "no_refund">("no_refund")
  const [customAmount, setCustomAmount] = useState("")
  const [reason, setReason] = useState("")
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    if (!open || !reservation?.id) {
      setPreview(null)
      setReason("")
      return
    }
    let cancelled = false
    setLoadingPreview(true)
    fetch(`/api/pms/reservations/${encodeURIComponent(String(reservation.id))}/refund-preview`, {
      credentials: "include"
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (cancelled) return
        setPreview(data)
        const paid = Number(data?.paidAmount ?? reservation.paidAmount ?? 0)
        setCustomAmount(paid > 0 ? paid.toFixed(2) : "0.00")
        if (paid > 0.01 && !data?.isExternalChannel) {
          setResolution(data?.isBeforeDeadline ? "auto_refund" : "no_refund")
        } else {
          setResolution("no_refund")
        }
      })
      .catch(() => {
        if (!cancelled) setPreview(null)
      })
      .finally(() => {
        if (!cancelled) setLoadingPreview(false)
      })
    return () => {
      cancelled = true
    }
  }, [open, reservation?.id])

  const paidAmount = Number(preview?.paidAmount ?? reservation?.paidAmount ?? 0)
  const isPaid = paidAmount > 0.01
  const isExternal = Boolean(preview?.isExternalChannel)
  const hasAutoGateway = Boolean(preview?.hasAutoGateway)
  const activeInvoices = Array.isArray(preview?.activeInvoices) ? preview.activeInvoices : []

  const handleConfirm = async () => {
    setSubmitting(true)
    try {
      const parsedAmt = resolution === "auto_refund"
        ? paidAmount
        : resolution === "no_refund"
          ? 0
          : Math.min(paidAmount, Math.max(0, Number(String(customAmount).replace(",", ".")) || 0))
      await onConfirmCancel({
        refundResolution: isPaid ? resolution : "no_refund",
        refundAmount: isPaid ? parsedAmt : 0,
        reason: reason.trim()
      })
      onOpenChange(false)
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg rounded-2xl max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="text-base font-black flex items-center gap-2 text-rose-700 dark:text-rose-400">
            <RotateCcw className="w-4 h-4" />
            <span>Cancelar Reserva • {reservation?.code || `#${reservation?.id}`}</span>
          </DialogTitle>
          <DialogDescription className="text-xs">
            Flat {reservation?.flatNumber || "—"} • {reservation?.guestName || "Hóspede"}
          </DialogDescription>
        </DialogHeader>

        {loadingPreview ? (
          <div className="py-8 text-center text-xs text-muted-foreground flex items-center justify-center gap-2">
            <RefreshCw className="w-4 h-4 animate-spin" />
            <span>Verificando pagamentos, gateway de estorno e NFS-e...</span>
          </div>
        ) : (
          <div className="space-y-3.5 text-xs">
            {/* Resumo financeiro */}
            <div className="p-3 rounded-xl bg-muted/40 border border-border grid grid-cols-2 gap-2">
              <div>
                <div className="text-[10px] font-bold uppercase text-muted-foreground">Valor Pago</div>
                <div className={`text-base font-black font-mono ${isPaid ? "text-emerald-600" : "text-muted-foreground"}`}>
                  R$ {fmtMoney(paidAmount)}
                </div>
              </div>
              <div>
                <div className="text-[10px] font-bold uppercase text-muted-foreground">Política 24h</div>
                <div className="pt-0.5">
                  {preview?.isBeforeDeadline ? (
                    <Badge className="bg-emerald-600 text-white text-[10px]">Dentro do prazo gratuito</Badge>
                  ) : (
                    <Badge className="bg-amber-600 text-white text-[10px]">Menos de 24h / Retenção</Badge>
                  )}
                </div>
              </div>
            </div>

            {/* Gateway detectado ou aviso */}
            {isPaid && (
              <div className={`p-2.5 rounded-xl border text-[11px] flex items-start gap-2 ${
                isExternal
                  ? "bg-amber-500/10 border-amber-500/30 text-amber-800 dark:text-amber-300"
                  : hasAutoGateway
                    ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-800 dark:text-emerald-300"
                    : "bg-orange-500/10 border-orange-500/30 text-orange-800 dark:text-orange-300"
              }`}>
                {hasAutoGateway && !isExternal ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                ) : (
                  <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                )}
                <div>
                  {isExternal ? (
                    <span>Canal externo (<strong>{preview?.channel}</strong>): estorno automático bloqueado. Trate reembolso pelo canal ou escolha crédito/sem estorno.</span>
                  ) : hasAutoGateway ? (
                    <span>
                      Gateway pronto para devolução automática na origem (
                      {(preview?.detectedGateways || []).map((g: any) =>
                        g.gateway === "inter_pix" ? "PIX Banco Inter" : "Mercado Pago"
                      ).join(" + ")}
                      • disponível: <strong>R$ {fmtMoney(preview?.totalGatewayRefundable)}</strong>).
                    </span>
                  ) : (
                    <span>Nenhum e2eId/mpPaymentId salvo nesta reserva. Se escolher estornar, o sistema tentará resgatar no Inter/MP e, se não achar, colocará na aba <strong>Estornos</strong> para envio PIX por chave ou baixa manual.</span>
                  )}
                </div>
              </div>
            )}

            {/* Alerta de NFS-e ativa */}
            {activeInvoices.length > 0 && (
              <div className="p-2.5 rounded-xl bg-indigo-500/10 border border-indigo-500/30 text-indigo-800 dark:text-indigo-200 text-[11px] flex items-start gap-2">
                <FileText className="w-4 h-4 shrink-0 mt-0.5" />
                <div>
                  <strong>NFS-e Nº {activeInvoices.map((i: any) => i.numeroNfse).join(", ")} ativa.</strong>{" "}
                  Em estorno integral de 100%, o sistema tentará cancelar a nota automaticamente na SEFIN Nacional; em estorno parcial, será gerado alerta para /notas.
                </div>
              </div>
            )}

            {/* Opções de tratamento financeiro (somente quando há valor pago) */}
            {isPaid ? (
              <div className="space-y-2">
                <Label className="text-xs font-bold">Tratamento financeiro do pagamento:</Label>
                <div className="grid grid-cols-1 gap-2">
                  {!isExternal && (
                    <button
                      type="button"
                      onClick={() => {
                        setResolution("auto_refund")
                        setCustomAmount(paidAmount.toFixed(2))
                      }}
                      className={`p-3 rounded-xl border text-left transition-all flex items-start gap-2.5 ${
                        resolution === "auto_refund"
                          ? "border-emerald-600 bg-emerald-500/10 ring-1 ring-emerald-500"
                          : "border-border hover:bg-muted/40"
                      }`}
                    >
                      <RotateCcw className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                      <div>
                        <div className="font-bold text-foreground">Estornar 100% agora via API (R$ {fmtMoney(paidAmount)})</div>
                        <div className="text-[11px] text-muted-foreground">Devolve direto na conta/cartão de origem (Inter PIX ou Mercado Pago)</div>
                      </div>
                    </button>
                  )}

                  {!isExternal && (
                    <button
                      type="button"
                      onClick={() => setResolution("partial_refund")}
                      className={`p-3 rounded-xl border text-left transition-all flex items-start gap-2.5 ${
                        resolution === "partial_refund"
                          ? "border-blue-600 bg-blue-500/10 ring-1 ring-blue-500"
                          : "border-border hover:bg-muted/40"
                      }`}
                    >
                      <AlertTriangle className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
                      <div>
                        <div className="font-bold text-foreground">Estorno Parcial via API (informar valor)</div>
                        <div className="text-[11px] text-muted-foreground">Devolve apenas parte do valor pago retendo multa/diárias</div>
                      </div>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => setResolution("credit")}
                    className={`p-3 rounded-xl border text-left transition-all flex items-start gap-2.5 ${
                      resolution === "credit"
                        ? "border-indigo-600 bg-indigo-500/10 ring-1 ring-indigo-500"
                        : "border-border hover:bg-muted/40"
                    }`}
                  >
                    <Gift className="w-4 h-4 text-indigo-600 shrink-0 mt-0.5" />
                    <div>
                      <div className="font-bold text-foreground">Converter em Crédito no CRM</div>
                      <div className="text-[11px] text-muted-foreground">Mantém o saldo como crédito para futura hospedagem sem saída de caixa</div>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => setResolution("no_refund")}
                    className={`p-3 rounded-xl border text-left transition-all flex items-start gap-2.5 ${
                      resolution === "no_refund"
                        ? "border-rose-600 bg-rose-500/10 ring-1 ring-rose-500"
                        : "border-border hover:bg-muted/40"
                    }`}
                  >
                    <Ban className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                    <div>
                      <div className="font-bold text-foreground">Cancelar Sem Estorno (Retenção / No-Show / OTA)</div>
                      <div className="text-[11px] text-muted-foreground">Cancela a reserva sem devolver valores financeiros</div>
                    </div>
                  </button>
                </div>

                {(resolution === "partial_refund" || resolution === "credit") && (
                  <div className="space-y-1 pt-1">
                    <Label className="text-xs font-bold">
                      {resolution === "credit" ? "Valor do crédito (R$)" : "Valor a estornar (R$)"} (máx. R$ {fmtMoney(paidAmount)})
                    </Label>
                    <Input
                      type="number"
                      step="0.01"
                      min="0.01"
                      max={paidAmount}
                      value={customAmount}
                      onChange={(e) => setCustomAmount(e.target.value)}
                      className="rounded-xl text-xs font-mono"
                    />
                  </div>
                )}
              </div>
            ) : (
              <div className="p-3 rounded-xl bg-slate-500/10 border border-border text-muted-foreground">
                Esta reserva não possui pagamento liquidado. O cancelamento será imediato e sem estorno financeiro.
              </div>
            )}

            <div className="space-y-1">
              <Label className="text-xs font-bold">Motivo do cancelamento (opcional)</Label>
              <Input
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Ex.: Desistência do hóspede, no-show, remarcação..."
                className="rounded-xl text-xs"
              />
            </div>
          </div>
        )}

        <DialogFooter className="gap-2 pt-2">
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={submitting} className="rounded-xl text-xs">
            Voltar
          </Button>
          <Button
            variant="destructive"
            onClick={handleConfirm}
            disabled={submitting || loadingPreview}
            className="rounded-xl text-xs font-bold gap-1.5"
          >
            {submitting ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : null}
            <span>
              {submitting
                ? "Processando..."
                : isPaid && resolution === "auto_refund"
                  ? "Cancelar e Estornar 100%"
                  : isPaid && resolution === "partial_refund"
                    ? "Cancelar e Estornar Parcial"
                    : isPaid && resolution === "credit"
                      ? "Cancelar e Gerar Crédito"
                      : "Confirmar Cancelamento"}
            </span>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
