import React, { useEffect, useMemo, useRef, useState } from "react"
import { Check, Clock, X } from "lucide-react"
import { BreakfastItemPicture, BreakfastStandardPicture } from "@/components/breakfast-picture"
import { BREAKFAST_CATEGORY_ANCHORS, type BreakfastVisualItem } from "@/components/breakfast-catalog"

export interface BreakfastFoodCardProps {
  item: BreakfastVisualItem
  selected: boolean
  limitDimmed?: boolean
  onClick: () => void
}

/**
 * Card editorial 4:3 para itens do Cardápio Personalizado (Hotel Boutique Matinal).
 * Mantém seleção clara com borda #0F3D4C, anel Champagne #C5A059 e badge no canto.
 */
export function BreakfastFoodCard({
  item,
  selected,
  limitDimmed = false,
  onClick,
}: BreakfastFoodCardProps) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onClick}
      className={`group relative flex flex-col overflow-hidden rounded-2xl border-[1.5px] bg-white text-left transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F3D4C] ${
        selected
          ? "border-[#0F3D4C] ring-[2.5px] ring-[#C5A059]/35 shadow-md shadow-[#091E26]/10"
          : "border-[#E7E0D5] hover:border-[#C5A059] hover:-translate-y-0.5 shadow-2xs"
      } ${limitDimmed && !selected ? "opacity-55" : ""}`}
    >
      <div className="relative w-full aspect-[4/3] bg-[#F3EDE3] overflow-hidden">
        <BreakfastItemPicture
          slug={item.slug}
          alt={item.value}
          className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.04]"
        />
        <span
          aria-hidden="true"
          className={`absolute top-2 right-2 w-6 h-6 rounded-full flex items-center justify-center border-2 transition-all duration-150 ${
            selected
              ? "bg-[#0F3D4C] border-[#E5C98B] text-[#E5C98B] opacity-100 scale-100 shadow-sm"
              : "bg-white/80 border-white/90 text-transparent opacity-0 scale-75"
          }`}
        >
          <Check className="w-3.5 h-3.5 stroke-[3]" />
        </span>
      </div>

      <div
        className={`px-2.5 sm:px-3 py-2.5 flex flex-col gap-0.5 flex-1 transition-colors ${
          selected ? "bg-[#0F3D4C]/[0.04]" : "bg-white"
        }`}
      >
        <span className="font-bold text-[12.5px] sm:text-[13px] text-[#091E26] leading-tight break-words">
          {item.value}
        </span>
        <span className="text-[11px] text-[#5B6673] leading-snug">
          {item.subtitle}
        </span>
      </div>
    </button>
  )
}

export interface BreakfastCategoryJumpBarProps {
  topOffsetClass?: string
}

/**
 * Barra rápida horizontal de categorias para salto direto no modo Personalizar.
 */
export function BreakfastCategoryJumpBar({
  topOffsetClass = "top-[57px]",
}: BreakfastCategoryJumpBarProps) {
  const [activeId, setActiveId] = useState<string>(BREAKFAST_CATEGORY_ANCHORS[0].id)

  const handleJump = (id: string) => {
    setActiveId(id)
    const el = document.getElementById(id)
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "start" })
    }
  }

  return (
    <div
      className={`sticky ${topOffsetClass} z-30 -mx-4 sm:-mx-6 px-4 sm:px-6 py-2.5 bg-white/95 backdrop-blur-md border-b border-[#EFEAE2] flex items-center gap-1.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden`}
    >
      {BREAKFAST_CATEGORY_ANCHORS.map((cat) => {
        const isActive = activeId === cat.id
        return (
          <button
            key={cat.id}
            type="button"
            onClick={() => handleJump(cat.id)}
            className={`shrink-0 px-3 py-1.5 rounded-full text-[11.5px] font-bold border transition-all min-h-[34px] ${
              isActive
                ? "bg-[#0F3D4C] text-white border-[#0F3D4C] shadow-2xs"
                : "bg-[#FAF7F2] text-[#1E293B] border-[#E7E0D5] hover:border-[#C5A059] hover:bg-white"
            }`}
          >
            {cat.label}
          </button>
        )
      })}
    </div>
  )
}

export interface BreakfastHourSlotPickerProps {
  availableSlots: string[]
  deliveryTime: string
  loadingSlots: boolean
  onSelectTime: (slot: string) => void
}

/**
 * Seletor de horários agrupado por hora (05h, 06h, 07h, 08h, 09h...) sem caixa com scroll interno.
 * Derivado 100% do array availableSlots retornado pelo backend.
 */
export function BreakfastHourSlotPicker({
  availableSlots,
  deliveryTime,
  loadingSlots,
  onSelectTime,
}: BreakfastHourSlotPickerProps) {
  const hours = useMemo(() => {
    const unique = new Set<string>()
    for (const s of availableSlots) {
      const hh = String(s || "").slice(0, 2)
      if (/^\d{2}$/.test(hh)) unique.add(hh)
    }
    return Array.from(unique).sort()
  }, [availableSlots])

  const selectedHour = String(deliveryTime || "").slice(0, 2)
  const [activeHour, setActiveHour] = useState<string>(() =>
    hours.includes(selectedHour) ? selectedHour : hours[0] || "08"
  )

  useEffect(() => {
    if (hours.length === 0) return
    if (hours.includes(selectedHour)) {
      setActiveHour(selectedHour)
    } else if (!hours.includes(activeHour)) {
      setActiveHour(hours[0])
    }
  }, [hours, selectedHour])

  const visibleSlots = useMemo(() => {
    if (!activeHour) return availableSlots
    const filtered = availableSlots.filter((s) => s.startsWith(`${activeHour}:`))
    return filtered.length > 0 ? filtered : availableSlots
  }, [availableSlots, activeHour])

  if (loadingSlots) {
    return (
      <div className="p-8 text-center text-xs text-[#5B6673] animate-pulse font-medium">
        Carregando horários disponíveis...
      </div>
    )
  }

  if (availableSlots.length === 0) {
    return (
      <div className="p-4 bg-[#FAF7F2] border border-[#E7E0D5] rounded-2xl text-[#1E293B] text-xs text-center font-medium">
        Sem horários disponíveis para esta data. Por favor, contate a recepção pelo WhatsApp.
      </div>
    )
  }

  return (
    <div className="space-y-3">
      {hours.length > 1 && (
        <div
          className="grid gap-1.5 p-1.5 rounded-2xl bg-[#F4EFE7] border border-[#E7E0D5]"
          style={{ gridTemplateColumns: `repeat(${Math.min(hours.length, 6)}, minmax(0, 1fr))` }}
        >
          {hours.map((h) => {
            const isActive = activeHour === h
            const hasSelected = selectedHour === h
            return (
              <button
                key={h}
                type="button"
                onClick={() => setActiveHour(h)}
                className={`relative py-2 px-1 rounded-xl text-xs font-bold transition-all min-h-[38px] ${
                  isActive
                    ? "bg-[#091E26] text-[#E5C98B] shadow-xs"
                    : "text-[#5B6673] hover:text-[#091E26] hover:bg-white/60"
                }`}
              >
                <span>{h}h</span>
                {hasSelected && (
                  <span
                    aria-hidden="true"
                    className="absolute bottom-1 left-1/2 -translate-x-1/2 w-1.5 h-1.5 rounded-full bg-[#C5A059]"
                  />
                )}
              </button>
            )
          })}
        </div>
      )}

      <div className="grid grid-cols-4 sm:grid-cols-5 gap-2">
        {visibleSlots.map((t) => {
          const isSelected = deliveryTime === t
          return (
            <button
              type="button"
              key={t}
              onClick={() => onSelectTime(t)}
              className={`py-2.5 px-1 rounded-xl text-xs font-bold border-[1.5px] transition-all text-center min-h-[42px] ${
                isSelected
                  ? "bg-[#0F3D4C] text-white border-[#0F3D4C] shadow-sm ring-2 ring-[#C5A059]/35 font-extrabold"
                  : "bg-[#FAF7F2] hover:bg-white border-[#E7E0D5] hover:border-[#C5A059] text-[#1E293B]"
              }`}
            >
              {t}
            </button>
          )
        })}
      </div>

      <p className="text-[11px] text-[#5B6673] text-center pt-0.5 font-medium flex items-center justify-center gap-1.5">
        <Clock className="w-3 h-3 text-[#C5A059] shrink-0" />
        <span>Tolerância de ±10 min conforme a rota de entregas nos andares.</span>
      </p>
    </div>
  )
}

export interface BreakfastStandardLightboxProps {
  open: boolean
  onClose: () => void
  description?: string
}

/**
 * Lightbox nativo <dialog closedby="any"> para ampliar a foto real do Café Padrão CorpFlats.
 * Inclui fallback de clique no backdrop para Safari e contenção de scroll via CSS.
 */
export function BreakfastStandardLightbox({
  open,
  onClose,
  description,
}: BreakfastStandardLightboxProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null)

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (open && !dialog.open) {
      dialog.showModal()
    } else if (!open && dialog.open) {
      dialog.close()
    }
  }, [open])

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return

    const handleClose = () => onClose()
    dialog.addEventListener("close", handleClose)

    // Fallback obrigatório para Safari (browsers sem suporte a closedBy)
    const supportsClosedBy = typeof HTMLDialogElement !== "undefined" && "closedBy" in HTMLDialogElement.prototype
    const handleBackdropClick = (event: MouseEvent) => {
      if (event.target !== dialog) return
      const rect = dialog.getBoundingClientRect()
      const isInside =
        rect.top <= event.clientY &&
        event.clientY <= rect.top + rect.height &&
        rect.left <= event.clientX &&
        event.clientX <= rect.left + rect.width
      if (!isInside) {
        dialog.close()
      }
    }

    if (!supportsClosedBy) {
      dialog.addEventListener("click", handleBackdropClick)
    }

    return () => {
      dialog.removeEventListener("close", handleClose)
      if (!supportsClosedBy) {
        dialog.removeEventListener("click", handleBackdropClick)
      }
    }
  }, [onClose])

  return (
    <dialog
      ref={dialogRef}
      {...({ closedby: "any" } as any)}
      aria-labelledby="cf-std-breakfast-lightbox-title"
      className="cf-breakfast-lightbox m-auto p-0 w-[min(92vw,760px)] max-w-none rounded-[22px] border border-[#C5A059]/45 bg-[#091E26] text-white shadow-2xl overflow-hidden"
    >
      <div className="flex items-center justify-between gap-3 px-4 py-3.5 border-b border-white/10">
        <div className="min-w-0">
          <span className="block text-[10px] font-bold uppercase tracking-[0.14em] text-[#E5C98B]">
            Foto Real • Edifício Soho
          </span>
          <h3 id="cf-std-breakfast-lightbox-title" className="text-sm font-extrabold text-white truncate">
            Café Padrão CorpFlats
          </h3>
        </div>
        <button
          type="button"
          onClick={() => dialogRef.current?.close()}
          aria-label="Fechar foto ampliada"
          className="w-9 h-9 rounded-xl bg-white/10 hover:bg-[#C5A059]/25 border border-white/20 hover:border-[#C5A059] text-white flex items-center justify-center transition-colors shrink-0"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="bg-[#07161D] flex items-center justify-center">
        <BreakfastStandardPicture
          sizes="(max-width: 768px) 92vw, 760px"
          loading="lazy"
          className="w-full max-h-[68vh] object-contain"
        />
      </div>

      <div className="px-4 py-3.5 text-xs text-slate-200 leading-relaxed">
        {description ||
          "Café, leite, suco de laranja, pão francês, pão de queijo, queijo mussarela, presunto, ovos mexidos, manteiga, bolo do dia e fruta do dia — servido em porcelana branca no conforto do seu flat."}
      </div>
    </dialog>
  )
}
