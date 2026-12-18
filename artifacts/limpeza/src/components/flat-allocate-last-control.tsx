import React, { useEffect, useState, useCallback } from "react"
import { Switch } from "@/components/ui/switch"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { useToast } from "@/hooks/use-toast"
import {
  Hourglass,
  ArrowRightLeft,
  CalendarClock,
  Lock,
  CheckCircle2,
  AlertTriangle,
  Loader2,
  Link2,
  Send,
} from "lucide-react"

interface AllocateLastSource {
  type: "manual" | "observation" | "diary"
  id?: string | number
  label: string
  reason: string
  expectedResolutionDate?: string | null
}

interface ImpactReservationItem {
  reservationId: number
  code: string
  guestName: string
  channel: string
  checkinDate: string
  checkoutDate: string
  status: string
  twinBeds?: boolean
  canReallocate: boolean
  blockedReason: string | null
  blockedLabel: string | null
  suggestedFlat: { id: number; number: string } | null
}

interface ImpactData {
  upcomingReservations: ImpactReservationItem[]
  eligibleCount: number
  blockedCount: number
}

interface FlatAllocateLastControlProps {
  flat: any
  onUpdated?: (updatedFlat?: any) => void
  compact?: boolean
}

function fmtDateBr(iso?: string | null) {
  if (!iso || iso.length < 10) return ""
  const [y, m, d] = iso.slice(0, 10).split("-")
  return `${d}/${m}/${y}`
}

function fmtShortBr(iso?: string | null) {
  if (!iso || iso.length < 10) return ""
  const [, m, d] = iso.slice(0, 10).split("-")
  return `${d}/${m}`
}

export function FlatAllocateLastControl({
  flat,
  onUpdated,
  compact = false,
}: FlatAllocateLastControlProps) {
  const { toast } = useToast()
  const flatId = flat?.id
  const flatNumber = flat?.number

  const initialInfo = flat?.allocateLast || {}
  const initialEnabled = Boolean(flat?.isAllocateLast ?? initialInfo?.enabled)
  const initialReason = String(
    initialInfo?.manualReason || flat?.allocateLastReason || initialInfo?.reason || ""
  )
  const initialExpDate = String(
    flat?.allocateLastExpectedDate || initialInfo?.expectedResolutionDate || ""
  ).slice(0, 10)

  const [enabled, setEnabled] = useState<boolean>(initialEnabled)
  const [reason, setReason] = useState<string>(initialReason)
  const [expectedDate, setExpectedDate] = useState<string>(initialExpDate)
  const [sources, setSources] = useState<AllocateLastSource[]>(
    Array.isArray(initialInfo?.sources) ? initialInfo.sources : []
  )
  const [saving, setSaving] = useState(false)
  const [loadingImpact, setLoadingImpact] = useState(false)
  const [reallocating, setReallocating] = useState(false)
  const [impact, setImpact] = useState<ImpactData | null>(null)

  const fetchImpact = useCallback(async () => {
    if (!flatId) return
    setLoadingImpact(true)
    try {
      const res = await fetch(`/api/flats/${flatId}/allocate-last/impact`, {
        credentials: "include",
      })
      if (res.ok) {
        const data = await res.json()
        setImpact({
          upcomingReservations: Array.isArray(data.upcomingReservations)
            ? data.upcomingReservations
            : [],
          eligibleCount: Number(data.eligibleCount || 0),
          blockedCount: Number(data.blockedCount || 0),
        })
        if (data.allocateLast) {
          setEnabled(Boolean(data.allocateLast.enabled))
          setSources(
            Array.isArray(data.allocateLast.sources) ? data.allocateLast.sources : []
          )
          if (data.allocateLast.manualReason || data.allocateLast.reason) {
            setReason(data.allocateLast.manualReason || data.allocateLast.reason)
          }
          if (data.allocateLast.expectedResolutionDate) {
            setExpectedDate(String(data.allocateLast.expectedResolutionDate).slice(0, 10))
          }
        }
      }
    } catch (_) {
      // ignore silent fetch failure
    } finally {
      setLoadingImpact(false)
    }
  }, [flatId])

  useEffect(() => {
    const info = flat?.allocateLast || {}
    const isEn = Boolean(flat?.isAllocateLast ?? info?.enabled)
    setEnabled(isEn)
    setReason(String(info?.manualReason || flat?.allocateLastReason || info?.reason || ""))
    setExpectedDate(
      String(flat?.allocateLastExpectedDate || info?.expectedResolutionDate || "").slice(0, 10)
    )
    setSources(Array.isArray(info?.sources) ? info.sources : [])
    setImpact(null)
    if (isEn && flatId) {
      fetchImpact()
    }
  }, [flat?.id, flat?.isAllocateLast, flat?.allocateLastReason, flat?.allocateLastExpectedDate, fetchImpact])

  const linkedSources = sources.filter((s) => s.type !== "manual")

  const handleSave = async (nextEnabled: boolean) => {
    if (!flatId) return
    if (nextEnabled && !reason.trim() && linkedSources.length === 0) {
      toast({
        title: "Informe o motivo",
        description:
          "Escreva por que este flat deve ficar por último (ex.: sem blackout na janela).",
        variant: "destructive",
      })
      return
    }
    setSaving(true)
    try {
      const res = await fetch(`/api/flats/${flatId}/allocate-last`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          enabled: nextEnabled,
          reason: nextEnabled ? reason.trim() : "",
          expectedResolutionDate: nextEnabled && expectedDate ? expectedDate : null,
          clearLinked: !nextEnabled,
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        throw new Error(data.error || "Não foi possível atualizar a prioridade do flat.")
      }
      setEnabled(Boolean(data.flat?.isAllocateLast))
      setSources(
        Array.isArray(data.flat?.allocateLast?.sources) ? data.flat.allocateLast.sources : []
      )
      if (!nextEnabled) {
        setReason("")
        setExpectedDate("")
        setImpact(null)
      } else if (data.impact) {
        setImpact(data.impact)
      }
      toast({
        title: nextEnabled
          ? `Apt ${flatNumber} marcado como Última Opção`
          : `Apt ${flatNumber} voltou ao rodízio normal`,
        description: nextEnabled
          ? data.impact?.upcomingReservations?.length > 0
            ? `Encontramos ${data.impact.upcomingReservations.length} reserva(s) futura(s) neste flat. Você pode remanejar em 1 clique abaixo.`
            : "Site, OTAs, IA Sofia e PMS só usarão este flat quando não houver outro normal livre."
          : "O apartamento voltou a concorrer normalmente no Fair-Share.",
      })
      onUpdated?.(data.flat)
    } catch (err: any) {
      toast({
        title: "Erro ao atualizar flat",
        description: err.message,
        variant: "destructive",
      })
    } finally {
      setSaving(false)
    }
  }

  const handleReallocateEligible = async () => {
    if (!flatId) return
    setReallocating(true)
    try {
      const res = await fetch(`/api/flats/${flatId}/allocate-last/reallocate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({}),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        throw new Error(data.error || "Falha ao remanejar reservas.")
      }
      if (data.impact) {
        setImpact(data.impact)
      }
      const movedList = Array.isArray(data.moved) ? data.moved : []
      toast({
        title:
          movedList.length > 0
            ? `${movedList.length} reserva(s) remanejada(s)!`
            : "Nenhuma reserva elegível para remanejar",
        description:
          movedList.length > 0
            ? movedList
                .map((m: any) => `${m.code} → Apt ${m.toFlatNumber}`)
                .join(" • ")
            : "As reservas existentes estão travadas, com instruções já enviadas ou sem outro flat normal livre.",
      })
      onUpdated?.()
    } catch (err: any) {
      toast({
        title: "Erro ao remanejar",
        description: err.message,
        variant: "destructive",
      })
    } finally {
      setReallocating(false)
    }
  }

  if (!flatId) return null

  const isPersistedEnabled = Boolean(flat?.isAllocateLast ?? flat?.allocateLast?.enabled)

  return (
    <div
      className={`rounded-2xl border transition-all ${
        enabled || isPersistedEnabled
          ? "border-[#C5A059] bg-amber-50/70 dark:bg-[#091E26] dark:border-[#C5A059]/60 shadow-sm"
          : "border-border/80 bg-slate-50/70 dark:bg-slate-900/50"
      } ${compact ? "p-3 space-y-2.5" : "p-4 space-y-3"}`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2.5 min-w-0">
          <div
            className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 border ${
              enabled || isPersistedEnabled
                ? "bg-[#091E26] text-[#E5C98B] border-[#C5A059]/60"
                : "bg-[#0F3D4C]/10 text-[#0F3D4C] dark:text-[#E5C98B] border-[#0F3D4C]/20"
            }`}
          >
            <Hourglass className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-xs font-extrabold text-[#091E26] dark:text-slate-100 leading-tight">
                Deixar Apt {flatNumber} por Último na Alocação
              </span>
              {(enabled || isPersistedEnabled) && (
                <Badge
                  variant="outline"
                  className="bg-[#091E26] text-[#E5C98B] border-[#C5A059]/60 text-[9.5px] font-bold px-1.5 py-0"
                >
                  ⏳ Última Opção Ativa
                </Badge>
              )}
            </div>
            <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-snug mt-0.5">
              Continua vendável em todos os canais, mas só entra quando não sobrar nenhum outro flat normal livre.
            </p>
          </div>
        </div>

        <Switch
          checked={enabled}
          disabled={saving}
          onCheckedChange={(checked) => {
            setEnabled(checked)
            if (!checked && isPersistedEnabled) {
              handleSave(false)
            } else if (checked && !impact) {
              fetchImpact()
            }
          }}
        />
      </div>

      {/* Vínculos automáticos ativos (Ocorrências / Itens Retirados) */}
      {linkedSources.length > 0 && (
        <div className="flex flex-wrap gap-1.5 pt-0.5">
          {linkedSources.map((src, idx) => (
            <span
              key={`${src.type}-${src.id ?? idx}`}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10px] font-bold bg-amber-500/15 text-amber-900 dark:text-[#E5C98B] border border-amber-500/30"
            >
              <Link2 className="w-3 h-3 shrink-0" />
              <span>
                {src.label}: {src.reason}
              </span>
            </span>
          ))}
        </div>
      )}

      {enabled && (
        <div className="space-y-2.5 pt-1 border-t border-[#C5A059]/25">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div className="sm:col-span-2 space-y-1">
              <Label className="text-[11px] font-bold text-[#091E26] dark:text-slate-200">
                Motivo (interno para equipe, alertas e IA Sofia) *
              </Label>
              <Input
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Ex.: Sem cortina blackout na janela (em lavagem)"
                className="h-9 text-xs rounded-xl bg-white dark:bg-slate-950 border-slate-300 dark:border-slate-700"
              />
            </div>
            <div className="space-y-1">
              <Label className="text-[11px] font-bold text-[#091E26] dark:text-slate-200 flex items-center gap-1">
                <CalendarClock className="w-3 h-3 text-[#C5A059]" />
                Previsão (opcional)
              </Label>
              <Input
                type="date"
                value={expectedDate}
                onChange={(e) => setExpectedDate(e.target.value)}
                className="h-9 text-xs rounded-xl bg-white dark:bg-slate-950 border-slate-300 dark:border-slate-700"
              />
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 flex-wrap">
            <span className="text-[10px] text-slate-500 dark:text-slate-400">
              O hóspede não é avisado automaticamente; você recebe alerta se o flat for alocado.
            </span>
            <div className="flex items-center gap-2">
              {isPersistedEnabled && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={saving}
                  onClick={() => handleSave(false)}
                  className="h-8 rounded-xl text-[11px] font-bold border-slate-300 dark:border-slate-700"
                >
                  Desativar
                </Button>
              )}
              <Button
                type="button"
                size="sm"
                disabled={saving}
                onClick={() => handleSave(true)}
                className="h-8 rounded-xl text-[11px] font-bold bg-[#0F3D4C] hover:bg-[#091E26] text-white border border-[#C5A059]/40 gap-1.5"
              >
                {saving ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <CheckCircle2 className="w-3.5 h-3.5 text-[#E5C98B]" />
                )}
                <span>{isPersistedEnabled ? "Atualizar Motivo" : "Ativar Última Opção"}</span>
              </Button>
            </div>
          </div>

          {/* Alerta de Reservas Futuras já alocadas neste flat + Remanejamento 1-clique */}
          {loadingImpact && (
            <div className="flex items-center gap-2 text-[11px] text-slate-500 py-1">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              Verificando reservas futuras já agendadas no Apt {flatNumber}...
            </div>
          )}

          {!loadingImpact && impact && impact.upcomingReservations.length > 0 && (
            <div className="rounded-xl border border-amber-500/40 bg-white/90 dark:bg-slate-950/70 p-3 space-y-2">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-1.5 text-[11px] font-extrabold text-amber-800 dark:text-amber-300">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    {impact.upcomingReservations.length} reserva(s) futura(s) já alocada(s) no Apt {flatNumber}
                  </span>
                </div>
                {impact.eligibleCount > 0 && (
                  <Button
                    type="button"
                    size="sm"
                    disabled={reallocating}
                    onClick={handleReallocateEligible}
                    className="h-7 px-2.5 rounded-lg text-[10.5px] font-bold bg-[#0F3D4C] hover:bg-[#091E26] text-white border border-[#C5A059]/50 gap-1.5"
                  >
                    {reallocating ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <ArrowRightLeft className="w-3 h-3 text-[#E5C98B]" />
                    )}
                    <span>
                      Remanejar {impact.eligibleCount} elegível{impact.eligibleCount > 1 ? "is" : ""} (1 clique)
                    </span>
                  </Button>
                )}
              </div>

              <div className="space-y-1 max-h-36 overflow-y-auto pr-0.5">
                {impact.upcomingReservations.map((item) => (
                  <div
                    key={item.reservationId}
                    className="flex items-center justify-between gap-2 text-[10.5px] px-2 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-900 border border-border/60"
                  >
                    <div className="min-w-0">
                      <span className="font-bold text-slate-900 dark:text-slate-100">
                        {item.code}
                      </span>{" "}
                      <span className="text-slate-600 dark:text-slate-300 truncate">
                        • {item.guestName} ({fmtShortBr(item.checkinDate)} → {fmtShortBr(item.checkoutDate)})
                      </span>
                    </div>
                    {item.canReallocate && item.suggestedFlat ? (
                      <span className="shrink-0 inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 font-bold text-[10px]">
                        <ArrowRightLeft className="w-2.5 h-2.5" />
                        Mover p/ Apt {item.suggestedFlat.number}
                      </span>
                    ) : (
                      <span
                        className="shrink-0 inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-200/80 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-semibold text-[10px]"
                        title={item.blockedLabel || undefined}
                      >
                        {item.blockedReason === "locked" ? (
                          <Lock className="w-2.5 h-2.5 text-amber-600" />
                        ) : item.blockedReason === "instructions_sent" ? (
                          <Send className="w-2.5 h-2.5 text-amber-600" />
                        ) : null}
                        {item.blockedLabel || "Mantida no flat"}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {!loadingImpact && impact && impact.upcomingReservations.length === 0 && isPersistedEnabled && (
            <div className="text-[10.5px] text-emerald-700 dark:text-emerald-400 font-semibold flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              Nenhuma reserva futura agendada no Apt {flatNumber} no momento.
              {expectedDate && (
                <span className="text-slate-500 dark:text-slate-400 font-normal">
                  • Previsão: {fmtDateBr(expectedDate)}
                </span>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
