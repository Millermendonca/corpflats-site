import React, { useState, useEffect, useRef, useMemo } from "react"
import { HoverCard, HoverCardTrigger, HoverCardContent } from "@/components/ui/hover-card"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Building2,
  Bed,
  BedDouble,
  Wind,
  AirVent,
  Microwave,
  Tv,
  SlidersHorizontal,
  X,
  Wrench,
  PackageOpen,
  FileText,
  Check,
  Slash,
  ClipboardList,
  Hourglass,
} from "lucide-react"
import { getFlatOrganizedInventory, renderAmenityIcon } from "@/lib/flat-amenities"

interface FlatInventoryHoverCardProps {
  flat: any
  isSuppressed?: boolean
  isOpenMobile?: boolean
  onCloseMobile?: () => void
  onEditFlat: (flat: any) => void
  onOpenMaintenance?: (flat: any) => void
  children: React.ReactNode
}

export function FlatInventoryHoverCard({
  flat,
  isSuppressed = false,
  isOpenMobile = false,
  onCloseMobile,
  onEditFlat,
  onOpenMaintenance,
  children,
}: FlatInventoryHoverCardProps) {
  const [isOpen, setIsOpen] = useState(false)
  const [isNarrowScreen, setIsNarrowScreen] = useState(false)
  const cardContentRef = useRef<HTMLDivElement>(null)
  const openedAtRef = useRef<number>(0)

  const isCardOpen = !isSuppressed && (Boolean(isOpenMobile) || isOpen)

  const handleClose = () => {
    setIsOpen(false)
    onCloseMobile?.()
  }

  useEffect(() => {
    if (isSuppressed) {
      handleClose()
    }
  }, [isSuppressed])

  useEffect(() => {
    if (!isCardOpen) return
    openedAtRef.current = Date.now()
    if (typeof window !== "undefined") {
      setIsNarrowScreen(window.innerWidth < 640 || window.matchMedia("(pointer: coarse)").matches)
    }
  }, [isCardOpen])

  // WCAG 1.4.13 (Dismissible): permite fechar com Escape tanto no hover/foco quanto no celular
  useEffect(() => {
    if (!isCardOpen) return
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation()
        handleClose()
      }
    }
    window.addEventListener("keydown", handleKeyDown, true)
    return () => window.removeEventListener("keydown", handleKeyDown, true)
  }, [isCardOpen])

  // Fecha ao rolar a grade externa, mantendo aberto se a rolagem for dentro do próprio card
  useEffect(() => {
    if (!isCardOpen) return
    const handleScroll = (e: Event) => {
      if (Date.now() - openedAtRef.current < 450) return
      const target = e.target as Node | null
      if (
        cardContentRef.current &&
        target &&
        (cardContentRef.current === target || cardContentRef.current.contains(target))
      ) {
        return
      }
      handleClose()
    }
    window.addEventListener("scroll", handleScroll, true)
    return () => window.removeEventListener("scroll", handleScroll, true)
  }, [isCardOpen])

  const inventory = useMemo(() => getFlatOrganizedInventory(flat), [flat])

  const cleaningStatus = flat?.cleaningStatus || "clean"
  const isDirty = cleaningStatus === "dirty"
  const isCleaningNow = cleaningStatus === "cleaning_now"
  const isMinibarPending = Boolean(flat?.isMinibarPendingForCheckin)

  const openMaintenanceIssues: any[] = Array.isArray(flat?.openMaintenanceIssues)
    ? flat.openMaintenanceIssues
    : []
  const itemsOutside: any[] = Array.isArray(flat?.itemsOutside) ? flat.itemsOutside : []
  const isAllocateLast = Boolean(flat?.isAllocateLast ?? flat?.allocateLast?.enabled)
  const allocateLastReason = String(flat?.allocateLastReason || flat?.allocateLast?.reason || "").trim()
  const allocateLastExpectedDate = flat?.allocateLastExpectedDate || flat?.allocateLast?.expectedResolutionDate || null

  const { highlights, groups, technicalDetails, notes, floorNumber, totalItemsCount } = inventory

  return (
    <HoverCard
      open={isCardOpen}
      onOpenChange={(open) => {
        if (!isSuppressed) {
          setIsOpen(open)
          if (!open) {
            onCloseMobile?.()
          }
        }
      }}
      openDelay={180}
      closeDelay={260}
    >
      <HoverCardTrigger asChild>{children}</HoverCardTrigger>

      <HoverCardContent
        ref={cardContentRef}
        side={isNarrowScreen ? "bottom" : "right"}
        align="start"
        sideOffset={8}
        collisionPadding={12}
        avoidCollisions={true}
        onOpenAutoFocus={(e) => {
          // WCAG 3.2.1: nunca roubar o foco automaticamente ao exibir o hovercard
          e.preventDefault()
        }}
        onPointerDownOutside={(e) => {
          const target = e.target as HTMLElement | null
          if (target?.closest(`[data-flat-header-id="${flat?.id}"]`)) {
            e.preventDefault()
            return
          }
          if (
            cardContentRef.current &&
            target &&
            (cardContentRef.current === target || cardContentRef.current.contains(target))
          ) {
            e.preventDefault()
            return
          }
          if (Date.now() - openedAtRef.current < 350) {
            e.preventDefault()
            return
          }
          handleClose()
        }}
        onInteractOutside={(e) => {
          const target = e.target as HTMLElement | null
          if (target?.closest(`[data-flat-header-id="${flat?.id}"]`)) {
            e.preventDefault()
            return
          }
          if (
            cardContentRef.current &&
            target &&
            (cardContentRef.current === target || cardContentRef.current.contains(target))
          ) {
            e.preventDefault()
            return
          }
          if (Date.now() - openedAtRef.current < 350) {
            e.preventDefault()
            return
          }
          handleClose()
        }}
        onWheel={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
        className="w-[335px] sm:w-[365px] max-w-[calc(100vw-20px)] max-h-[min(84dvh,530px)] overflow-y-auto overflow-x-hidden p-0 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 shadow-2xl z-50 text-xs relative overscroll-contain [scrollbar-width:thin] motion-reduce:animate-none motion-reduce:transition-none"
      >
        {/* ── 1. Cabeçalho do Apartamento ───────────────────────────────────── */}
        <div className="p-3.5 pb-3 bg-slate-50/90 dark:bg-slate-950/60 border-b border-slate-100 dark:border-slate-800/80 sticky top-0 z-10 backdrop-blur-md">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-primary/10 text-primary font-black text-xs flex items-center justify-center shrink-0 border border-primary/20">
                {flat?.number}
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <h4 className="text-sm font-black text-slate-900 dark:text-slate-50 leading-tight">
                    Apartamento {flat?.number}
                  </h4>
                  {floorNumber && (
                    <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400 bg-slate-200/70 dark:bg-slate-800 px-1.5 py-0.5 rounded-md">
                      {floorNumber}º Andar
                    </span>
                  )}
                </div>
                <p className="text-[10.5px] text-slate-500 dark:text-slate-400 font-medium mt-0.5">
                  Inventário & configuração da unidade ({totalItemsCount}{" "}
                  {totalItemsCount === 1 ? "item" : "itens"})
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {isDirty ? (
                <Badge
                  variant="outline"
                  className="bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/50 dark:text-rose-300 dark:border-rose-800 text-[10px] font-bold px-2 py-0.5"
                >
                  🔴 Sujo
                </Badge>
              ) : isCleaningNow ? (
                <Badge
                  variant="outline"
                  className="bg-amber-50 text-amber-800 border-amber-300 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-700 text-[10px] font-bold px-2 py-0.5"
                >
                  🧹 Limpando
                </Badge>
              ) : isMinibarPending ? (
                <Badge
                  variant="outline"
                  className="bg-cyan-50 text-cyan-800 border-cyan-300 dark:bg-cyan-950/50 dark:text-cyan-300 dark:border-cyan-700 text-[10px] font-bold px-2 py-0.5"
                >
                  🧊 Aguard. Frigobar
                </Badge>
              ) : (
                <Badge
                  variant="outline"
                  className="bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800 text-[10px] font-bold px-2 py-0.5"
                >
                  🟢 Limpo
                </Badge>
              )}

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation()
                  handleClose()
                }}
                className="w-6 h-6 rounded-full flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-slate-800 transition-colors focus-visible:outline-2 focus-visible:outline-primary"
                aria-label={`Fechar detalhes do Apartamento ${flat?.number}`}
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Alertas Operacionais (Flat por Último, Manutenção aberta ou Item retirado do flat) */}
          {(isAllocateLast || openMaintenanceIssues.length > 0 || itemsOutside.length > 0) && (
            <div className="mt-2.5 space-y-1.5">
              {isAllocateLast && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation()
                    handleClose()
                    onEditFlat(flat)
                  }}
                  className="w-full text-left flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl border border-[#C5A059]/70 bg-[#091E26] text-[#E5C98B] text-[10.5px] font-bold transition-colors cursor-pointer hover:bg-[#0F3D4C]"
                >
                  <span className="flex items-start gap-1.5 min-w-0">
                    <Hourglass className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[#C5A059]" />
                    <span className="min-w-0">
                      <span className="block leading-tight">
                        Última Opção na Alocação
                        {allocateLastExpectedDate ? ` • Prev.: ${String(allocateLastExpectedDate).slice(8, 10)}/${String(allocateLastExpectedDate).slice(5, 7)}` : ""}
                      </span>
                      {allocateLastReason && (
                        <span className="block text-[10px] font-medium text-slate-200 truncate mt-0.5">
                          {allocateLastReason}
                        </span>
                      )}
                    </span>
                  </span>
                  <span className="underline shrink-0 text-[9.5px] text-[#E5C98B]">Gerenciar</span>
                </button>
              )}

              {openMaintenanceIssues.length > 0 && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation()
                    handleClose()
                    onOpenMaintenance?.(flat)
                  }}
                  className={`w-full text-left flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl border text-[10.5px] font-bold transition-colors cursor-pointer ${
                    flat?.hasImpeditiveMaintenance
                      ? "bg-rose-50 dark:bg-rose-950/60 border-rose-300 dark:border-rose-800 text-rose-800 dark:text-rose-200"
                      : "bg-amber-50 dark:bg-amber-950/60 border-amber-300 dark:border-amber-800 text-amber-900 dark:text-amber-200"
                  }`}
                >
                  <span className="flex items-center gap-1.5 truncate">
                    <Wrench className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">
                      {openMaintenanceIssues.length}{" "}
                      {openMaintenanceIssues.length === 1 ? "manutenção em aberto" : "manutenções em aberto"}:{" "}
                      {openMaintenanceIssues[0]?.text}
                    </span>
                  </span>
                  <span className="underline shrink-0 text-[9.5px]">Ver</span>
                </button>
              )}

              {itemsOutside.map((item: any) => (
                <div
                  key={item.id}
                  className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-amber-50 dark:bg-amber-950/60 border border-amber-300 dark:border-amber-800 text-amber-900 dark:text-amber-200 text-[10.5px] font-bold"
                >
                  <PackageOpen className="w-3.5 h-3.5 shrink-0 text-amber-600" />
                  <span className="truncate">
                    Item fora do flat: {item.itemName || item.title}
                    {item.itemDestination ? ` (${item.itemDestination})` : ""}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* ── 2. Resumo Rápido dos 4 Itens-Chave ────────────────────────────── */}
        <div className="p-3.5 space-y-3">
          <div className="grid grid-cols-2 gap-2">
            {/* Cama */}
            <div className="flex items-start gap-2 p-2 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-100 dark:border-slate-800">
              <div
                className={`w-6 h-6 rounded-lg flex items-center justify-center shrink-0 mt-0.5 ${
                  !highlights.hasBed
                    ? "bg-slate-200/80 dark:bg-slate-800 text-slate-400"
                    : highlights.isTwin
                      ? "bg-sky-100 dark:bg-sky-950 text-sky-600 dark:text-sky-400"
                      : "bg-indigo-100 dark:bg-indigo-950 text-indigo-600 dark:text-indigo-400"
                }`}
              >
                {!highlights.hasBed ? (
                  <Slash className="w-3.5 h-3.5" />
                ) : highlights.isTwin ? (
                  <BedDouble className="w-3.5 h-3.5" />
                ) : (
                  <Bed className="w-3.5 h-3.5" />
                )}
              </div>
              <div className="min-w-0 leading-tight">
                <span className="text-[9.5px] uppercase tracking-wider text-slate-400 font-bold block">
                  Cama
                </span>
                <span
                  className={`text-[11px] font-extrabold block truncate ${
                    highlights.hasBed
                      ? "text-slate-800 dark:text-slate-100"
                      : "text-slate-400 dark:text-slate-500 font-semibold"
                  }`}
                >
                  {highlights.bedLabel}
                </span>
                {highlights.bedSubLabel && (
                  <span className="text-[9.5px] text-slate-500 dark:text-slate-400 block truncate">
                    {highlights.bedSubLabel}
                  </span>
                )}
              </div>
            </div>

            {/* Climatização */}
            <div className="flex items-start gap-2 p-2 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-100 dark:border-slate-800">
              <div
                className={`w-6 h-6 rounded-lg flex items-center justify-center shrink-0 mt-0.5 ${
                  !highlights.hasAir
                    ? "bg-slate-200/80 dark:bg-slate-800 text-slate-400"
                    : highlights.isSplit
                      ? "bg-sky-100 dark:bg-sky-950 text-sky-600 dark:text-sky-400"
                      : "bg-teal-100 dark:bg-teal-950 text-teal-600 dark:text-teal-400"
                }`}
              >
                {!highlights.hasAir ? (
                  <Slash className="w-3.5 h-3.5" />
                ) : highlights.isSplit ? (
                  <Wind className="w-3.5 h-3.5" />
                ) : (
                  <AirVent className="w-3.5 h-3.5" />
                )}
              </div>
              <div className="min-w-0 leading-tight">
                <span className="text-[9.5px] uppercase tracking-wider text-slate-400 font-bold block">
                  Ar-Condicionado
                </span>
                <span
                  className={`text-[11px] font-extrabold block truncate ${
                    highlights.hasAir
                      ? "text-slate-800 dark:text-slate-100"
                      : "text-slate-400 dark:text-slate-500 font-semibold"
                  }`}
                >
                  {highlights.airLabel}
                </span>
                {highlights.airSubLabel && (
                  <span className="text-[9.5px] text-slate-500 dark:text-slate-400 block truncate">
                    {highlights.airSubLabel}
                  </span>
                )}
              </div>
            </div>

            {/* Micro-ondas */}
            <div
              className={`flex items-start gap-2 p-2 rounded-xl border ${
                highlights.hasMicrowave
                  ? "bg-amber-50/70 dark:bg-amber-950/30 border-amber-200/80 dark:border-amber-800/60"
                  : "bg-slate-50 dark:bg-slate-800/50 border-slate-100 dark:border-slate-800"
              }`}
            >
              <div
                className={`w-6 h-6 rounded-lg flex items-center justify-center shrink-0 mt-0.5 ${
                  highlights.hasMicrowave
                    ? "bg-amber-100 dark:bg-amber-900/60 text-amber-600 dark:text-amber-400"
                    : "bg-slate-200/80 dark:bg-slate-800 text-slate-400"
                }`}
              >
                {highlights.hasMicrowave ? (
                  <Microwave className="w-3.5 h-3.5" />
                ) : (
                  <Slash className="w-3.5 h-3.5" />
                )}
              </div>
              <div className="min-w-0 leading-tight">
                <span className="text-[9.5px] uppercase tracking-wider text-slate-400 font-bold block">
                  Micro-ondas
                </span>
                <span
                  className={`text-[11px] font-extrabold block truncate ${
                    highlights.hasMicrowave
                      ? "text-amber-900 dark:text-amber-200"
                      : "text-slate-500 dark:text-slate-400"
                  }`}
                >
                  {highlights.microwaveLabel}
                </span>
              </div>
            </div>

            {/* TV & Canais */}
            <div className="flex items-start gap-2 p-2 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-100 dark:border-slate-800">
              <div
                className={`w-6 h-6 rounded-lg flex items-center justify-center shrink-0 mt-0.5 ${
                  highlights.hasTvInfo
                    ? "bg-violet-100 dark:bg-violet-950 text-violet-600 dark:text-violet-400"
                    : "bg-slate-200/80 dark:bg-slate-800 text-slate-400"
                }`}
              >
                <Tv className="w-3.5 h-3.5" />
              </div>
              <div className="min-w-0 leading-tight">
                <span className="text-[9.5px] uppercase tracking-wider text-slate-400 font-bold block">
                  TV & Canais
                </span>
                <span
                  className={`text-[11px] font-extrabold block truncate ${
                    highlights.hasTvInfo
                      ? "text-slate-800 dark:text-slate-100"
                      : "text-slate-400 dark:text-slate-500 font-semibold"
                  }`}
                >
                  {highlights.tvLabel}
                </span>
                {highlights.tvSubLabel && (
                  <span className="text-[9.5px] text-slate-500 dark:text-slate-400 block truncate">
                    {highlights.tvSubLabel}
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* ── 3. Lista Organizada por Categoria ───────────────────────────── */}
          <div className="space-y-2.5 pt-0.5">
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1">
                <ClipboardList className="w-3 h-3 text-primary" />
                Tudo que tem neste Flat
              </span>
            </div>

            <div className="space-y-2.5">
              {groups.map((group) => (
                <div
                  key={group.categoryId}
                  className="rounded-xl border border-slate-100 dark:border-slate-800/90 bg-slate-50/40 dark:bg-slate-900/40 p-2.5 space-y-1.5"
                >
                  <div className="flex items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                    {renderAmenityIcon(group.iconName, "w-3 h-3 text-primary shrink-0")}
                    <span>{group.title}</span>
                    <span className="text-[9.5px] font-bold text-slate-400 ml-auto">
                      {group.items.length}
                    </span>
                  </div>

                  <ul className="grid grid-cols-2 gap-1.5">
                    {group.items.map((item) => (
                      <li
                        key={item.id}
                        className="flex items-center gap-1.5 px-2 py-1 rounded-lg bg-white dark:bg-slate-800/90 border border-slate-200/70 dark:border-slate-700/70 text-[11px] font-semibold text-slate-800 dark:text-slate-100 shadow-2xs min-w-0"
                      >
                        <span className={`shrink-0 ${item.colorClass || "text-primary"}`}>
                          {renderAmenityIcon(item.iconName, "w-3 h-3")}
                        </span>
                        <span className="truncate leading-tight" title={item.label}>
                          {item.label}
                        </span>
                        <Check className="w-2.5 h-2.5 text-emerald-500 ml-auto shrink-0 opacity-80" />
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </div>

          {/* ── 4. Ficha Técnica & Observações (se cadastradas) ─────────────── */}
          {(technicalDetails.length > 0 || notes) && (
            <div className="rounded-xl border border-indigo-200/70 dark:border-indigo-900/60 bg-indigo-50/40 dark:bg-indigo-950/20 p-2.5 space-y-2">
              <div className="flex items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-wider text-indigo-700 dark:text-indigo-300">
                <FileText className="w-3 h-3 shrink-0" />
                <span>Ficha Técnica & Observações</span>
              </div>

              {technicalDetails.length > 0 && (
                <div className="space-y-1">
                  {technicalDetails.map((td) => (
                    <div
                      key={td.key}
                      className="flex items-baseline justify-between gap-2 text-[10.5px] border-b border-indigo-100/80 dark:border-indigo-900/40 last:border-0 pb-1 last:pb-0"
                    >
                      <span className="font-semibold text-slate-500 dark:text-slate-400 shrink-0">
                        {td.label}:
                      </span>
                      <span className="font-bold text-slate-800 dark:text-slate-100 text-right">
                        {td.value}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              {notes && (
                <p className="text-[11px] text-slate-700 dark:text-slate-200 leading-snug whitespace-pre-wrap bg-white/80 dark:bg-slate-900/60 p-2 rounded-lg border border-indigo-100 dark:border-indigo-900/50">
                  {notes}
                </p>
              )}
            </div>
          )}
        </div>

        {/* ── 5. Rodapé de Ação (Editar Itens no PC ou Celular) ─────────────── */}
        <div className="p-3 pt-2.5 border-t border-slate-100 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-950/70 sticky bottom-0 z-10 backdrop-blur-md flex items-center justify-between gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={(e) => {
              e.stopPropagation()
              handleClose()
              onEditFlat(flat)
            }}
            className="w-full h-8.5 rounded-xl text-[11px] font-extrabold gap-1.5 border-primary/30 text-primary hover:bg-primary hover:text-primary-foreground transition-colors cursor-pointer"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span>Editar Itens / Comodidades do Flat</span>
          </Button>
        </div>
      </HoverCardContent>
    </HoverCard>
  )
}
