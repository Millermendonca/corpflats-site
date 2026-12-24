import React, { useState, useMemo, useEffect } from "react"
import { Link } from "wouter"
import {
  Lock,
  Unlock,
  Coffee,
  BedDouble,
  Ban,
  ChevronDown,
  ChevronUp,
  CheckCircle2,
  Building2,
  RefreshCw,
  ShieldAlert,
  ExternalLink,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Badge } from "@/components/ui/badge"
import { useToast } from "@/hooks/use-toast"

export interface ActiveStopSellRange {
  id: string
  startDate: string
  endDate: string
  daysCount: number
  scope: "all" | "com_cafe" | "sem_cafe"
  planId: "all" | "com_cafe" | "sem_cafe"
  label: string
  dates: string[]
}

export interface ActiveRoomBlockItem {
  id: number | string
  flatId?: number | string | null
  flatNumber: string
  startDate: string
  endDate: string
  reason?: string
  notes?: string
}

interface AvailabilityBlocksPanelProps {
  selectedMonth: string
  activeStopSellRanges: ActiveStopSellRange[]
  activeRoomBlocks: ActiveRoomBlockItem[]
  daysInMonth: any[]
  onUpdated: () => Promise<void> | void
}

function formatBrDate(iso: string): string {
  if (!iso || iso.length < 10) return iso || ""
  const [y, m, d] = iso.slice(0, 10).split("-")
  return `${d}/${m}/${y}`
}

function formatShortBrDate(iso: string): string {
  if (!iso || iso.length < 10) return iso || ""
  const [, m, d] = iso.slice(0, 10).split("-")
  return `${d}/${m}`
}

function formatLocalYmd(date: Date): string {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, "0")
  const d = String(date.getDate()).padStart(2, "0")
  return `${y}-${m}-${d}`
}

function getMonthRange(monthStr: string): { from: string; to: string } {
  const [y, m] = monthStr.split("-").map(Number)
  const lastDay = new Date(y, m, 0).getDate()
  return {
    from: `${y}-${String(m).padStart(2, "0")}-01`,
    to: `${y}-${String(m).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`,
  }
}

export const AvailabilityBlocksPanel: React.FC<AvailabilityBlocksPanelProps> = ({
  selectedMonth,
  activeStopSellRanges,
  activeRoomBlocks,
  daysInMonth,
  onUpdated,
}) => {
  const { toast } = useToast()
  const initialBounds = useMemo(() => getMonthRange(selectedMonth), [selectedMonth])

  const [isOpen, setIsOpen] = useState<boolean>(false)
  const [actionMode, setActionMode] = useState<"block" | "unblock">("block")
  const [planTarget, setPlanTarget] = useState<"com_cafe" | "sem_cafe" | "all">("com_cafe")
  const [dateStart, setDateStart] = useState<string>(() => formatLocalYmd(new Date()))
  const [dateEnd, setDateEnd] = useState<string>(() => formatLocalYmd(new Date(Date.now() + 6 * 86400000)))
  const [weekdays, setWeekdays] = useState<number[]>([1, 2, 3, 4, 5, 6, 0])
  const [submitting, setSubmitting] = useState<boolean>(false)
  const [unblockingId, setUnblockingId] = useState<string | null>(null)
  const [showRoomBlocksList, setShowRoomBlocksList] = useState<boolean>(false)

  useEffect(() => {
    const today = formatLocalYmd(new Date())
    if (selectedMonth === today.slice(0, 7)) {
      setDateStart(today)
      setDateEnd(initialBounds.to)
    } else {
      setDateStart(initialBounds.from)
      setDateEnd(initialBounds.to)
    }
  }, [selectedMonth, initialBounds.from, initialBounds.to])

  const matchingDaysCount = useMemo(() => {
    if (!dateStart || !dateEnd || dateStart > dateEnd) return 0
    const s = new Date(`${dateStart}T12:00:00Z`)
    const e = new Date(`${dateEnd}T12:00:00Z`)
    if (isNaN(s.getTime()) || isNaN(e.getTime()) || s > e) return 0
    const wdSet = new Set(weekdays)
    let count = 0
    const cur = new Date(s)
    while (cur <= e && count < 501) {
      if (wdSet.size === 0 || wdSet.has(cur.getUTCDay())) count++
      cur.setUTCDate(cur.getUTCDate() + 1)
    }
    return count
  }, [dateStart, dateEnd, weekdays])

  const monthStats = useMemo(() => {
    let closedComCafeDays = 0
    let closedSemCafeDays = 0
    let closedAllDays = 0
    let minFree: number | null = null
    for (const d of daysInMonth || []) {
      if (d?.stopSellAll) closedAllDays++
      else if (d?.stopSellComCafe) closedComCafeDays++
      else if (d?.stopSellSemCafe) closedSemCafeDays++
      if (typeof d?.freeTotal === "number") {
        if (minFree === null || d.freeTotal < minFree) minFree = d.freeTotal
      }
    }
    return { closedComCafeDays, closedSemCafeDays, closedAllDays, minFree }
  }, [daysInMonth])

  const planLabel = (plan: "com_cafe" | "sem_cafe" | "all") =>
    plan === "com_cafe" ? "Com Café" : plan === "sem_cafe" ? "Sem Café" : "Todos os Planos"

  const applyStopSellPeriod = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!dateStart || !dateEnd || dateStart > dateEnd) {
      toast({
        title: "Período inválido",
        description: "A data final deve ser igual ou posterior à data inicial.",
        variant: "destructive",
      })
      return
    }
    if (matchingDaysCount === 0) {
      toast({
        title: "Nenhum dia selecionado",
        description: "Selecione ao menos um dia da semana que exista dentro do período.",
        variant: "destructive",
      })
      return
    }

    setSubmitting(true)
    try {
      const stopSellVal = actionMode === "block"
      const res = await fetch("/api/wbp/restrictions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          dateStart,
          dateEnd,
          planId: planTarget,
          stopSell: stopSellVal,
          applyAsDefault: false,
          fields: ["stop_sell"],
          ...(weekdays.length > 0 && weekdays.length < 7 ? { weekdays } : {}),
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || data?.error) {
        throw new Error(data?.error || "Falha ao atualizar bloqueio de vendas.")
      }
      toast({
        title: stopSellVal
          ? `Vendas bloqueadas: ${planLabel(planTarget)}`
          : `Vendas liberadas: ${planLabel(planTarget)}`,
        description: `${formatShortBrDate(dateStart)} → ${formatShortBrDate(dateEnd)} (${matchingDaysCount} dia${matchingDaysCount === 1 ? "" : "s"}) sincronizado no Site Direto, WhatsApp e Channex (Booking/Airbnb).`,
      })
      await onUpdated()
    } catch (err: any) {
      toast({
        title: "Erro ao salvar disponibilidade",
        description: err?.message || "Não foi possível comunicar com o servidor.",
        variant: "destructive",
      })
    } finally {
      setSubmitting(false)
    }
  }

  const handleQuickUnblockRange = async (range: ActiveStopSellRange) => {
    setUnblockingId(range.id)
    try {
      const res = await fetch("/api/wbp/restrictions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          dateStart: range.startDate,
          dateEnd: range.endDate,
          planId: range.planId,
          stopSell: false,
          applyAsDefault: false,
          fields: ["stop_sell"],
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || data?.error) {
        throw new Error(data?.error || "Falha ao desbloquear período.")
      }
      toast({
        title: "Período desbloqueado!",
        description: `${range.label} liberado de ${formatShortBrDate(range.startDate)} a ${formatShortBrDate(range.endDate)} no Site, WhatsApp e Channex.`,
      })
      await onUpdated()
    } catch (err: any) {
      toast({
        title: "Erro ao desbloquear",
        description: err?.message || "Não foi possível liberar este período.",
        variant: "destructive",
      })
    } finally {
      setUnblockingId(null)
    }
  }

  const totalStopSellRanges = activeStopSellRanges.length
  const totalRoomBlocks = activeRoomBlocks.length

  return (
    <section
      aria-labelledby="availability-blocks-heading"
      data-testid="availability-blocks-panel"
      className="w-full min-w-0 rounded-2xl border border-[#C5A059]/45 bg-white dark:bg-slate-900 shadow-xs overflow-hidden"
    >
      {/* Cabeçalho Executivo CorpFlats */}
      <div className="bg-gradient-to-r from-[#091E26] via-[#0F3D4C] to-[#091E26] px-3.5 sm:px-4 py-3 text-white flex flex-wrap items-center justify-between gap-2.5 border-b border-[#C5A059]/35">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-xl bg-[#C5A059]/15 border border-[#C5A059]/45 flex items-center justify-center shrink-0">
            <Lock className="w-4 h-4 text-[#E5C98B]" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h2 id="availability-blocks-heading" className="text-xs sm:text-sm font-black tracking-tight text-white flex items-center gap-2 flex-wrap">
              <span>Disponibilidade &amp; Bloqueios de Vendas</span>
              {totalStopSellRanges > 0 ? (
                <Badge className="bg-rose-600 text-white border border-rose-400/50 text-[10px] font-extrabold px-2 py-0">
                  {totalStopSellRanges} bloqueio{totalStopSellRanges === 1 ? "" : "s"} ativo{totalStopSellRanges === 1 ? "" : "s"}
                </Badge>
              ) : (
                <Badge className="bg-emerald-600/25 text-emerald-200 border border-emerald-400/40 text-[10px] font-bold px-2 py-0">
                  Tudo aberto
                </Badge>
              )}
            </h2>
            <p className="text-[11px] text-[#CBD5E1] leading-snug mt-0.5">
              Bloqueios aplicados aqui fecham imediatamente o <strong>Site Direto</strong>, o <strong>WhatsApp (Sofia)</strong> e as <strong>OTAs (Booking + Airbnb via Channex)</strong>.
            </p>
          </div>
        </div>

        <Button
          type="button"
          size="sm"
          aria-expanded={isOpen}
          aria-controls="availability-blocks-quick-form"
          onClick={() => setIsOpen((v) => !v)}
          className={`min-h-[44px] sm:min-h-[38px] px-3.5 rounded-xl text-xs font-extrabold gap-1.5 border shrink-0 transition-colors cursor-pointer ${
            isOpen
              ? "bg-[#C5A059] hover:bg-[#E5C98B] text-[#091E26] border-[#E5C98B]"
              : "bg-white/10 hover:bg-white/20 text-[#E5C98B] border-[#C5A059]/55"
          }`}
        >
          <Lock className="w-3.5 h-3.5" aria-hidden="true" />
          <span>{isOpen ? "Fechar Controle" : "Bloquear / Liberar Período"}</span>
          {isOpen ? <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" /> : <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />}
        </Button>
      </div>

      {/* Corpo: Resumo de Bloqueios Ativos (sempre visível em 1 olhar) */}
      <div className="p-3 sm:p-4 space-y-3 bg-[#F8FAFC]/80 dark:bg-slate-950/35">
        {/* Lista de Stop-Sell Ativos (hoje e futuros) */}
        {totalStopSellRanges > 0 ? (
          <div className="space-y-2" role="region" aria-label="Bloqueios de plano ativos">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="text-[11px] font-extrabold uppercase tracking-wider text-rose-700 dark:text-rose-300 flex items-center gap-1.5">
                <ShieldAlert className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>Stop-Sell Ativos (Hoje e Futuros)</span>
              </span>
              {(monthStats.closedAllDays > 0 || monthStats.closedComCafeDays > 0 || monthStats.closedSemCafeDays > 0) && (
                <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                  Neste mês:{" "}
                  {monthStats.closedComCafeDays > 0 && <strong className="text-rose-700 dark:text-rose-300">{monthStats.closedComCafeDays}d Com Café off </strong>}
                  {monthStats.closedSemCafeDays > 0 && <strong className="text-rose-700 dark:text-rose-300">{monthStats.closedSemCafeDays}d Sem Café off </strong>}
                  {monthStats.closedAllDays > 0 && <strong className="text-rose-700 dark:text-rose-300">{monthStats.closedAllDays}d tudo fechado</strong>}
                </span>
              )}
            </div>

            <ul className="grid grid-cols-1 md:grid-cols-2 gap-2">
              {activeStopSellRanges.map((rng) => {
                const isComOnly = rng.scope === "com_cafe"
                const isSemOnly = rng.scope === "sem_cafe"
                const isUnblocking = unblockingId === rng.id
                return (
                  <li
                    key={rng.id}
                    className="rounded-xl border border-rose-200 dark:border-rose-900/60 bg-white dark:bg-slate-900 px-3 py-2.5 flex items-center justify-between gap-2.5 shadow-2xs"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <Badge className="bg-rose-100 text-rose-800 border border-rose-300 dark:bg-rose-950/70 dark:text-rose-200 dark:border-rose-800 text-[10px] font-extrabold gap-1 px-1.5 py-0">
                          {isComOnly ? (
                            <Coffee className="w-3 h-3" aria-hidden="true" />
                          ) : isSemOnly ? (
                            <BedDouble className="w-3 h-3" aria-hidden="true" />
                          ) : (
                            <Ban className="w-3 h-3" aria-hidden="true" />
                          )}
                          <span>{isComOnly ? "Com Café Fechado" : isSemOnly ? "Sem Café Fechado" : "Tudo Fechado"}</span>
                        </Badge>
                        <span className="text-[11px] font-bold font-mono text-[#091E26] dark:text-white">
                          {formatBrDate(rng.startDate)} → {formatBrDate(rng.endDate)}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        {rng.daysCount} {rng.daysCount === 1 ? "noite bloqueada" : "noites bloqueadas"} • Site, WhatsApp e Channex
                      </p>
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={isUnblocking}
                      onClick={() => handleQuickUnblockRange(rng)}
                      aria-label={`Desbloquear ${rng.label} de ${formatBrDate(rng.startDate)} a ${formatBrDate(rng.endDate)}`}
                      className="min-h-[40px] sm:min-h-[34px] px-2.5 text-xs font-bold border-emerald-300 text-emerald-700 hover:bg-emerald-50 dark:border-emerald-800 dark:text-emerald-300 rounded-xl gap-1 shrink-0 cursor-pointer"
                    >
                      {isUnblocking ? (
                        <RefreshCw className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <Unlock className="w-3.5 h-3.5" aria-hidden="true" />
                      )}
                      <span>{isUnblocking ? "Abrindo..." : "Desbloquear"}</span>
                    </Button>
                  </li>
                )
              })}
            </ul>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 text-emerald-800 dark:text-emerald-300 font-semibold">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" aria-hidden="true" />
              <span>Nenhum Stop-Sell ativo — planos Sem Café e Com Café estão abertos para venda no Site, WhatsApp e OTAs.</span>
            </div>
            {monthStats.minFree !== null && (
              <Badge variant="outline" className="text-[10.5px] font-mono border-[#0F3D4C]/30 text-[#0F3D4C] dark:text-[#E5C98B]">
                Menor saldo no mês: {monthStats.minFree}/19 livres
              </Badge>
            )}
          </div>
        )}

        {/* Faixa de Bloqueios Físicos de Flats no Mapa PMS (roomBlocks) */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200/80 dark:border-slate-800 text-[11px]">
          <div className="flex items-center gap-2 flex-wrap">
            <Building2 className="w-3.5 h-3.5 text-[#0F3D4C] dark:text-[#E5C98B] shrink-0" aria-hidden="true" />
            <span className="font-bold text-[#1E293B] dark:text-slate-200">
              Bloqueios físicos no Mapa PMS:
            </span>
            {totalRoomBlocks > 0 ? (
              <button
                type="button"
                aria-expanded={showRoomBlocksList}
                onClick={() => setShowRoomBlocksList((v) => !v)}
                className="inline-flex items-center gap-1 font-bold text-amber-800 dark:text-amber-300 hover:underline cursor-pointer"
              >
                <span>{totalRoomBlocks} bloqueio{totalRoomBlocks === 1 ? "" : "s"} ativo{totalRoomBlocks === 1 ? "" : "s"} (reduz inventário em todos os canais)</span>
                {showRoomBlocksList ? <ChevronUp className="w-3 h-3" aria-hidden="true" /> : <ChevronDown className="w-3 h-3" aria-hidden="true" />}
              </button>
            ) : (
              <span className="text-slate-500 dark:text-slate-400">Nenhum apartamento bloqueado por manutenção/interdição.</span>
            )}
          </div>
          <Link
            href="/reservas"
            className="inline-flex items-center gap-1 font-bold text-[#0F3D4C] dark:text-[#E5C98B] hover:underline shrink-0"
          >
            <span>Bloquear flat específico no Mapa PMS</span>
            <ExternalLink className="w-3 h-3" aria-hidden="true" />
          </Link>
        </div>

        {showRoomBlocksList && totalRoomBlocks > 0 && (
          <ul className="flex flex-wrap gap-1.5 pt-1">
            {activeRoomBlocks.slice(0, 12).map((b) => (
              <li
                key={String(b.id)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-50 dark:bg-amber-950/35 border border-amber-200 dark:border-amber-800/60 text-[11px] text-amber-950 dark:text-amber-200 font-semibold"
              >
                <span className="font-black">Apt {b.flatNumber}</span>
                <span className="font-mono text-[10.5px]">
                  {formatShortBrDate(b.startDate)} → {formatShortBrDate(b.endDate)}
                </span>
                {b.reason && <span className="text-amber-700 dark:text-amber-400">({b.reason})</span>}
              </li>
            ))}
          </ul>
        )}

        {/* Formulário Rápido Inline: Bloquear / Liberar Período em Poucos Cliques */}
        {isOpen && (
          <form
            id="availability-blocks-quick-form"
            aria-labelledby="availability-blocks-heading"
            onSubmit={applyStopSellPeriod}
            className="mt-2 p-3.5 sm:p-4 rounded-xl border border-[#0F3D4C]/25 dark:border-[#C5A059]/35 bg-white dark:bg-slate-900 space-y-3.5 shadow-2xs"
          >
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-end">
              {/* 1. Ação: Bloquear vs Liberar */}
              <div className="lg:col-span-4 space-y-1">
                <span className="text-xs font-bold text-[#1E293B] dark:text-slate-200 block">
                  1. O que deseja fazer?
                </span>
                <div className="grid grid-cols-2 gap-1.5" role="group" aria-label="Tipo de ação">
                  <button
                    type="button"
                    aria-pressed={actionMode === "block"}
                    onClick={() => setActionMode("block")}
                    className={`min-h-[44px] sm:min-h-[38px] px-2.5 rounded-xl text-xs font-extrabold border transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                      actionMode === "block"
                        ? "bg-rose-700 text-white border-rose-700 shadow-2xs"
                        : "bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:border-rose-400"
                    }`}
                  >
                    <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Bloquear</span>
                  </button>
                  <button
                    type="button"
                    aria-pressed={actionMode === "unblock"}
                    onClick={() => setActionMode("unblock")}
                    className={`min-h-[44px] sm:min-h-[38px] px-2.5 rounded-xl text-xs font-extrabold border transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                      actionMode === "unblock"
                        ? "bg-emerald-700 text-white border-emerald-700 shadow-2xs"
                        : "bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:border-emerald-400"
                    }`}
                  >
                    <Unlock className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Liberar</span>
                  </button>
                </div>
              </div>

              {/* 2. Plano Alvo */}
              <div className="lg:col-span-4 space-y-1">
                <span className="text-xs font-bold text-[#1E293B] dark:text-slate-200 block">
                  2. Plano alvo
                </span>
                <div className="grid grid-cols-3 gap-1" role="group" aria-label="Plano alvo do bloqueio">
                  {([
                    { id: "com_cafe", label: "Com Café" },
                    { id: "sem_cafe", label: "Sem Café" },
                    { id: "all", label: "Ambos" },
                  ] as const).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      aria-pressed={planTarget === opt.id}
                      onClick={() => setPlanTarget(opt.id)}
                      className={`min-h-[44px] sm:min-h-[38px] px-2 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                        planTarget === opt.id
                          ? "bg-[#0F3D4C] text-white border-[#0F3D4C] ring-2 ring-[#C5A059]/35"
                          : "bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:border-[#C5A059]"
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* 3. Datas De -> Até */}
              <div className="lg:col-span-4 grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <Label htmlFor="avail-block-start" className="text-xs font-bold text-[#1E293B] dark:text-slate-200">
                    De (inclusive)
                  </Label>
                  <Input
                    id="avail-block-start"
                    name="dateStart"
                    type="date"
                    required
                    value={dateStart}
                    onChange={(e) => setDateStart(e.target.value)}
                    className="min-h-[44px] sm:min-h-[38px] text-base sm:text-xs font-mono font-bold bg-white dark:bg-slate-950 border-[#0F3D4C]/30"
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="avail-block-end" className="text-xs font-bold text-[#1E293B] dark:text-slate-200">
                    Até (inclusive)
                  </Label>
                  <Input
                    id="avail-block-end"
                    name="dateEnd"
                    type="date"
                    required
                    value={dateEnd}
                    onChange={(e) => setDateEnd(e.target.value)}
                    className="min-h-[44px] sm:min-h-[38px] text-base sm:text-xs font-mono font-bold bg-white dark:bg-slate-950 border-[#0F3D4C]/30"
                  />
                </div>
              </div>
            </div>

            {/* Linha 2: Dias da Semana + Atalhos + Botão Enviar */}
            <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
              <div className="space-y-1.5 flex-1">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="text-[11px] font-bold text-slate-600 dark:text-slate-300">
                    Dias da semana no intervalo ({matchingDaysCount} {matchingDaysCount === 1 ? "noite" : "noites"})
                  </span>
                  <div className="flex items-center gap-2 text-[11px]">
                    <button
                      type="button"
                      onClick={() => setWeekdays([1, 2, 3, 4, 5, 6, 0])}
                      className="font-bold text-[#0F3D4C] dark:text-[#E5C98B] hover:underline cursor-pointer"
                    >
                      Todos
                    </button>
                    <span className="text-slate-300">•</span>
                    <button
                      type="button"
                      onClick={() => setWeekdays([5, 6])}
                      className="font-bold text-[#0F3D4C] dark:text-[#E5C98B] hover:underline cursor-pointer"
                    >
                      Sex/Sáb
                    </button>
                    <span className="text-slate-300">•</span>
                    <button
                      type="button"
                      onClick={() => {
                        const t0 = new Date()
                        const t7 = new Date(t0.getTime() + 6 * 86400000)
                        setDateStart(formatLocalYmd(t0))
                        setDateEnd(formatLocalYmd(t7))
                        setWeekdays([1, 2, 3, 4, 5, 6, 0])
                      }}
                      className="font-bold text-[#0F3D4C] dark:text-[#E5C98B] hover:underline cursor-pointer"
                    >
                      Próx. 7d
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-7 gap-1 max-w-md">
                  {([
                    { id: 1, label: "Seg" },
                    { id: 2, label: "Ter" },
                    { id: 3, label: "Qua" },
                    { id: 4, label: "Qui" },
                    { id: 5, label: "Sex" },
                    { id: 6, label: "Sáb" },
                    { id: 0, label: "Dom" },
                  ] as const).map((wd) => {
                    const active = weekdays.includes(wd.id)
                    return (
                      <button
                        key={wd.id}
                        type="button"
                        aria-pressed={active}
                        onClick={() =>
                          setWeekdays((prev) =>
                            active ? prev.filter((x) => x !== wd.id) : [...prev, wd.id]
                          )
                        }
                        className={`min-h-[38px] rounded-lg text-[11px] font-bold border transition-all cursor-pointer ${
                          active
                            ? "bg-[#0F3D4C] text-white border-[#0F3D4C]"
                            : "bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-[#C5A059]"
                        }`}
                      >
                        {wd.label}
                      </button>
                    )
                  })}
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <Button
                  type="submit"
                  disabled={submitting || matchingDaysCount === 0}
                  className={`w-full sm:w-auto min-h-[44px] sm:min-h-[40px] px-5 rounded-xl text-xs font-extrabold gap-1.5 shadow-sm cursor-pointer ${
                    actionMode === "block"
                      ? "bg-rose-700 hover:bg-rose-800 text-white border border-rose-500/40"
                      : "bg-[#0F3D4C] hover:bg-[#091E26] text-white border border-[#C5A059]/45"
                  }`}
                >
                  {submitting ? (
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  ) : actionMode === "block" ? (
                    <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                  ) : (
                    <Unlock className="w-3.5 h-3.5 text-[#E5C98B]" aria-hidden="true" />
                  )}
                  <span>
                    {submitting
                      ? "Sincronizando..."
                      : actionMode === "block"
                        ? `Bloquear ${planLabel(planTarget)} (${matchingDaysCount}d)`
                        : `Liberar ${planLabel(planTarget)} (${matchingDaysCount}d)`}
                  </span>
                </Button>
              </div>
            </div>
          </form>
        )}
      </div>
    </section>
  )
}
