import { memo, useState, useEffect, useRef, useMemo } from "react"
import { useLocation } from "wouter"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Badge } from "@/components/ui/badge"
import { 
  Calendar, Coffee, Building2, Sparkles, User, ShieldCheck, Check, ArrowRight, ArrowLeft,
  QrCode, CreditCard, Copy, ExternalLink, Clock, Car, Heart, AlertTriangle, MessageCircle,
  Lock, CheckCircle2, Shield, Flame, Zap, HelpCircle, PhoneCall, RefreshCw,
  MapPin, FileText, Home, Camera, X
} from "lucide-react"
import { format } from "date-fns"
import { ptBR } from "date-fns/locale"
import { AddToCalendar } from "@/components/add-to-calendar"
import { calculateCancellationPolicy } from "@/lib/cancellation-helper"
import type { RoomConfig } from "@/pages/booking-engine"
import { loginWithGooglePopup, initGoogleOneTap, cancelGoogleOneTap, updateAccountProfile, saveSessionLocally } from "@/lib/auth-client"
import { maskPhone, maskCpf } from "@/components/complete-profile-modal"
import { isPlausibleCpfOrPassport } from "@/lib/phone-mask"
import {
  inspectSlotDuplicates,
  type GuestSlotCandidate,
  type SlotDuplicateInspection,
} from "@/lib/duplicate-guest-guard"
import { compressImage } from "@/lib/image-compression"
import { CorpFlatsIcon, CorpFlatsWordmark } from "@/components/brand-logo"
import { useStableCallback } from "@/lib/render-freeze"
import { useToast } from "@/hooks/use-toast"
import {
  getSessionTrackingId,
  resetSessionTrackingId,
  getStoredAttribution,
  trackGenerateLead,
  trackAddPaymentInfo,
  trackPurchase,
} from "@/lib/analytics-tracking"
import { openSmartWhatsAppConcierge, buildSmartConciergeUrl } from "@/lib/whatsapp-concierge"

const FUNNEL_DRAFT_STORAGE_KEY = "corpflats_funnel_draft_v1"
const FUNNEL_DRAFT_TTL_MS = 24 * 60 * 60 * 1000

function readSavedFunnelDraft(): any | null {
  if (typeof window === "undefined") return null
  try {
    const raw = localStorage.getItem(FUNNEL_DRAFT_STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    if (!parsed?.savedAt || Date.now() - Number(parsed.savedAt) > FUNNEL_DRAFT_TTL_MS) {
      localStorage.removeItem(FUNNEL_DRAFT_STORAGE_KEY)
      return null
    }
    return parsed
  } catch {
    return null
  }
}

const FUNNEL_STEPS = [
  { step: 1, label: "1. Extras & Camas" },
  { step: 2, label: "2. Seus Dados" },
  { step: 3, label: "3. Pagamento" },
] as const

const FunnelDialogHeader = memo(function FunnelDialogHeader({ currentStep }: { currentStep: number }) {
  return (
    <DialogHeader className="pb-2 border-b border-slate-100 dark:border-slate-800">
      <div className="flex items-center justify-between gap-2 pr-6">
        <div className="flex items-center gap-2.5 min-w-0">
          <CorpFlatsIcon className="w-8 h-8" />
          <div className="min-w-0">
            <DialogTitle className="text-sm sm:text-base font-bold text-[#0F3D4C] dark:text-slate-100 leading-none">
              <CorpFlatsWordmark className="text-sm sm:text-base text-[#0F3D4C] dark:text-slate-100" />
            </DialogTitle>
            <DialogDescription className="sr-only">
              Reserva de hospedagem CorpFlats Soho Residence
            </DialogDescription>
          </div>
        </div>
      </div>

      {currentStep < 4 && (
        <div className="pt-2.5">
          <div role="list" aria-label="Etapas da reserva" className="grid grid-cols-3 gap-1.5 text-center">
            {FUNNEL_STEPS.map((s) => (
              <div
                key={s.step}
                role="listitem"
                aria-current={currentStep === s.step ? "step" : undefined}
                className="space-y-1"
              >
                <div className={`h-1.5 rounded-full transition-all duration-300 ${
                  currentStep === s.step 
                    ? "bg-[#0F3D4C]" 
                    : currentStep > s.step 
                    ? "bg-[#C5A059]" 
                    : "bg-slate-200 dark:bg-slate-800"
                }`} />
                <span className={`text-[10px] font-bold block truncate ${
                  currentStep === s.step 
                    ? "text-[#0F3D4C] dark:text-[#E5C98B]" 
                    : currentStep > s.step 
                    ? "text-[#091E26] dark:text-[#C5A059]" 
                    : "text-slate-400"
                }`}>
                  {s.label}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </DialogHeader>
  )
})

function formatBrl(val: number): string {
  const num = Math.round(Number(val || 0) * 100) / 100
  return num.toLocaleString("pt-BR", {
    minimumFractionDigits: Number.isInteger(num) ? 0 : 2,
    maximumFractionDigits: 2,
  })
}

const FunnelStaySummaryCard = memo(function FunnelStaySummaryCard({
  checkin,
  checkout,
  nights,
  ratePlan,
  selectedDailyRate,
  otaSelectedDailyRate,
  onToggleRatePlan,
  canToggleRatePlan = true,
  planRestrictionNote = null,
}: {
  checkin: string
  checkout: string
  nights: number
  ratePlan: "with_breakfast" | "room_only"
  selectedDailyRate: number
  otaSelectedDailyRate?: number
  onToggleRatePlan: () => void
  canToggleRatePlan?: boolean
  planRestrictionNote?: string | null
}) {
  const [breakfastZoomOpen, setBreakfastZoomOpen] = useState(false)

  return (
    <div className="rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-3.5 sm:p-4 space-y-3 shadow-2xs">
      <div className="flex items-center justify-between pb-2 border-b border-slate-200/80 dark:border-slate-700/80">
        <span className="text-[11px] font-bold text-slate-600 dark:text-slate-400 uppercase tracking-wider flex items-center gap-1.5">
          <Calendar className="w-3.5 h-3.5 text-[#0F3D4C]" />
          <span>Resumo da Hospedagem</span>
        </span>
        <Badge variant="secondary" className="bg-[#0F3D4C]/10 text-[#0F3D4C] border border-[#C5A059]/30 font-bold text-[11px] px-2.5 py-0.5 rounded-lg">
          {nights} {nights === 1 ? "diária" : "diárias"}
        </Badge>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        <div className="bg-white dark:bg-slate-900 p-3 rounded-xl border border-slate-200/80 dark:border-slate-700/80 flex items-center gap-3 shadow-2xs">
          <div className="w-9 h-9 rounded-xl bg-[#0F3D4C]/8 text-[#0F3D4C] border border-[#C5A059]/25 flex items-center justify-center shrink-0">
            <Calendar className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">
              Check-in
            </span>
            <span className="text-xs sm:text-sm font-extrabold text-slate-900 dark:text-slate-100 block truncate">
              {formatDisplayDate(checkin)}
            </span>
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 p-3 rounded-xl border border-slate-200/80 dark:border-slate-700/80 flex items-center gap-3 shadow-2xs">
          <div className="w-9 h-9 rounded-xl bg-[#0F3D4C]/8 text-[#0F3D4C] border border-[#C5A059]/25 flex items-center justify-center shrink-0">
            <Calendar className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">
              Check-out
            </span>
            <span className="text-xs sm:text-sm font-extrabold text-slate-900 dark:text-slate-100 block truncate">
              {formatDisplayDate(checkout)}
            </span>
          </div>
        </div>
      </div>

      <div className="bg-white dark:bg-slate-900 p-3 rounded-xl border border-slate-200/80 dark:border-slate-700/80 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 shadow-2xs">
        <div className="flex items-center gap-2.5 min-w-0">
          {ratePlan === "with_breakfast" ? (
            <button
              type="button"
              onClick={() => setBreakfastZoomOpen(true)}
              aria-label="Ampliar foto do café da manhã servido no flat"
              title="Ver foto ampliada do café da manhã"
              className="rounded-lg overflow-hidden border border-[#C5A059]/40 shrink-0 group/bf focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0F3D4C]"
            >
              <img
                src="/photos/soho/cafe-mesa-close-160w.webp"
                alt="Café da manhã servido na mesa do flat"
                width={112}
                height={84}
                loading="lazy"
                decoding="async"
                className="w-14 h-10.5 aspect-[4/3] object-cover block group-hover/bf:scale-105 transition-transform"
              />
            </button>
          ) : (
            <div className="w-9 h-9 rounded-xl bg-[#091E26] text-[#C5A059] border border-[#C5A059]/40 flex items-center justify-center shrink-0 font-bold">
              <Building2 className="w-4 h-4" />
            </div>
          )}
          <div className="min-w-0">
            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">
              Tarifa Selecionada
            </span>
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-xs sm:text-sm font-extrabold text-slate-900 dark:text-slate-100">
                {ratePlan === "with_breakfast" ? "Com Café da Manhã" : "Somente Hospedagem (Sem Café)"}
              </span>
              <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 flex items-center gap-1">
                <span>•</span>
                {otaSelectedDailyRate && otaSelectedDailyRate > selectedDailyRate && (
                  <span translate="no" className="text-[11px] text-slate-400 line-through" title="Valor no Booking e Airbnb">
                    R$ {formatBrl(otaSelectedDailyRate)}
                  </span>
                )}
                <span className="text-slate-800 dark:text-slate-200 font-bold">
                  <span translate="no">R$ {formatBrl(selectedDailyRate)}</span>/noite no <span translate="no">PIX</span>
                </span>
              </span>
            </div>
          </div>
        </div>

        {canToggleRatePlan ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onToggleRatePlan}
            className="min-h-[44px] sm:h-8 px-3 text-xs font-bold rounded-xl border-slate-200 dark:border-slate-700 text-[#0F3D4C] dark:text-[#E5C98B] hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0 self-start sm:self-auto gap-1.5 transition-all"
          >
            <RefreshCw className="w-3.5 h-3.5 text-[#0F3D4C]" aria-hidden="true" />
            <span>Trocar para {ratePlan === "with_breakfast" ? "Sem Café" : "Com Café"}</span>
          </Button>
        ) : (
          <span className="text-[11px] font-semibold text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 px-2.5 py-1 rounded-lg shrink-0">
            {planRestrictionNote || "Único plano disponível nestas datas"}
          </span>
        )}
      </div>

      <Dialog open={breakfastZoomOpen} onOpenChange={setBreakfastZoomOpen}>
        <DialogContent
          overlayClassName="z-[105]"
          className="sm:max-w-lg p-4 sm:p-5 rounded-3xl bg-white border border-slate-200 z-[110] space-y-3"
        >
          <DialogHeader>
            <DialogTitle className="text-sm sm:text-base font-extrabold text-slate-900 flex items-center gap-2 text-balance">
              <Coffee className="w-4 h-4 text-[#0F3D4C] shrink-0" aria-hidden="true" />
              <span>Café da manhã servido no seu flat</span>
            </DialogTitle>
            <DialogDescription className="text-xs text-slate-500 text-pretty">
              Entregue diretamente no apartamento entre 05:00 e 09:30, no horário agendado por você.
            </DialogDescription>
          </DialogHeader>
          <div className="rounded-2xl overflow-hidden border border-slate-200 bg-slate-100">
            <picture>
              <source type="image/webp" srcSet="/photos/soho/cafe-mesa-close-640w.webp" />
              <img
                src="/photos/soho/cafe-mesa-close.jpg"
                alt="Mesa posta de café da manhã no flat da CorpFlats Soho Residence"
                width={1200}
                height={670}
                loading="lazy"
                decoding="async"
                className="w-full h-auto aspect-[1200/670] object-cover block"
              />
            </picture>
          </div>
          <div className="flex items-center justify-between gap-2 pt-0.5">
            <span className="text-[11px] text-slate-500 font-medium text-pretty">
              Pães, pão de queijo quentinho, frios, frutas frescas, ovos mexidos, bolo, suco e café.
            </span>
            <Button
              type="button"
              onClick={() => setBreakfastZoomOpen(false)}
              className="bg-[#0F3D4C] hover:bg-[#091E26] text-white font-bold text-xs h-8.5 px-3.5 rounded-xl shrink-0"
            >
              Voltar à reserva
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
})

const FunnelRoomConfigList = memo(function FunnelRoomConfigList({
  rooms,
  defaultCheckin,
  defaultCheckout,
  minDate,
  ratePlan,
  occupancySecondGuestDiff,
  twinFeeUnit,
  twinFeeType = "per_stay",
  otaTwinFeeUnit,
  extraBedFeeUnit,
  extraBedFeeType = "per_stay",
  otaExtraBedFeeUnit,
  showTwinOption = true,
  allowTwinBeds = true,
  twinDisabledReason,
  allowThirdGuest = false,
  withBreakfastClosed = false,
  roomOnlyClosed = false,
  addRoom,
  removeRoom,
  updateRoom,
}: {
  rooms: RoomConfig[]
  defaultCheckin?: string
  defaultCheckout?: string
  minDate?: string
  ratePlan: "with_breakfast" | "room_only"
  occupancySecondGuestDiff: number
  twinFeeUnit: number
  twinFeeType?: string
  otaTwinFeeUnit?: number
  extraBedFeeUnit: number
  extraBedFeeType?: string
  otaExtraBedFeeUnit?: number
  showTwinOption?: boolean
  allowTwinBeds?: boolean
  twinDisabledReason?: string | null
  allowThirdGuest?: boolean
  withBreakfastClosed?: boolean
  roomOnlyClosed?: boolean
  addRoom: () => void
  removeRoom: (id: number) => void
  updateRoom: (id: number, field: string, value: any) => void
}) {
  const twinFeeSuffix = twinFeeUnit > 0 ? ` (+R$ ${formatBrl(twinFeeUnit)}${twinFeeType === "per_night" ? "/noite" : ""})` : ""
  const extraBedSuffix = extraBedFeeUnit > 0 ? `+R$ ${formatBrl(extraBedFeeUnit)}${extraBedFeeType === "per_night" ? "/noite" : ""}` : "Incluso"
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <Label className="text-xs font-bold text-slate-900 dark:text-slate-100">
          Configuração dos Flats ({rooms.length}{rooms.length > 1 ? " • Pagamento Único" : ""}):
        </Label>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={addRoom}
          className="text-[11px] font-bold h-7 px-2.5 rounded-lg text-[#0F3D4C] border-slate-300 hover:bg-slate-100"
        >
          + Adicionar Flat
        </Button>
      </div>

      <div className="space-y-2">
        {rooms.map((r, idx) => {
          const effPlan = r.ratePlan || ratePlan
          return (
            <div key={r.id} className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-2.5">
              <div className="flex items-center justify-between text-xs font-bold flex-wrap gap-2">
                <span className="text-slate-900 dark:text-slate-100">Flat Soho #{idx + 1}</span>
                <div className="flex items-center gap-3">
                  {rooms.length > 1 && (
                    <label className="inline-flex items-center gap-1 text-[10px] font-semibold text-slate-600 dark:text-slate-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={Boolean(r.customDates)}
                        onChange={(e) =>
                          updateRoom(r.id, "__patch__", {
                            customDates: e.target.checked,
                            checkinDate: r.checkinDate || defaultCheckin || "",
                            checkoutDate: r.checkoutDate || defaultCheckout || "",
                          })
                        }
                        className="rounded accent-[#0F3D4C]"
                      />
                      <span>Datas próprias neste flat</span>
                    </label>
                  )}
                  {rooms.length > 1 && (
                    <button
                      type="button"
                      onClick={() => removeRoom(r.id)}
                      className="text-slate-500 hover:text-rose-600 hover:underline text-[10px]"
                    >
                      Remover
                    </button>
                  )}
                </div>
              </div>

              {rooms.length > 1 && r.customDates && (
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div className="space-y-0.5">
                    <Label className="text-[10px] text-slate-500 font-bold">Check-in deste Flat:</Label>
                    <Input
                      type="date"
                      min={minDate}
                      value={r.checkinDate || defaultCheckin || ""}
                      onChange={(e) => updateRoom(r.id, "checkinDate", e.target.value)}
                      className="h-9 text-xs bg-white dark:bg-slate-900 rounded-xl"
                    />
                  </div>
                  <div className="space-y-0.5">
                    <Label className="text-[10px] text-slate-500 font-bold">Check-out deste Flat:</Label>
                    <Input
                      type="date"
                      min={r.checkinDate || defaultCheckin || minDate}
                      value={r.checkoutDate || defaultCheckout || ""}
                      onChange={(e) => updateRoom(r.id, "checkoutDate", e.target.value)}
                      className="h-9 text-xs bg-white dark:bg-slate-900 rounded-xl"
                    />
                  </div>
                </div>
              )}

              <div className={`grid grid-cols-1 ${rooms.length > 1 ? "sm:grid-cols-3" : "sm:grid-cols-2"} gap-2 text-xs`}>
                <div className="space-y-1">
                  <Label className="text-[10px] text-slate-500 font-bold">Configuração de Cama:</Label>
                  <select
                    value={r.bedType}
                    onChange={e => updateRoom(r.id, "bedType", e.target.value as any)}
                    className="w-full min-h-[44px] sm:min-h-[36px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-base sm:text-xs font-bold text-slate-900 dark:text-slate-100"
                  >
                    <option value="queen">1 Cama Queen Casal</option>
                    {showTwinOption && (
                      <option value="twin" disabled={!allowTwinBeds}>
                        2 Camas Solteiro{twinFeeSuffix}{!allowTwinBeds ? " — Indisponível" : ""}
                      </option>
                    )}
                  </select>
                  {showTwinOption && !allowTwinBeds && twinDisabledReason && (
                    <p className="text-[10px] text-amber-700 dark:text-amber-400 font-medium leading-tight">
                      {twinDisabledReason}
                    </p>
                  )}
                  {r.bedType === "twin" && otaTwinFeeUnit && otaTwinFeeUnit > twinFeeUnit && (
                    <p className="text-[10px] text-emerald-700 dark:text-emerald-400 font-medium">
                      Nas plataformas: <span translate="no" className="line-through text-slate-400">R$ {formatBrl(otaTwinFeeUnit)}</span> • Direto: <span translate="no">R$ {formatBrl(twinFeeUnit)}</span>
                    </p>
                  )}
                </div>

                <div className="space-y-1">
                  <Label className="text-[10px] text-slate-500 font-bold">Hóspedes:</Label>
                  <select
                    value={allowThirdGuest ? r.adults : Math.min(2, r.adults)}
                    onChange={e => updateRoom(r.id, "adults", Number(e.target.value))}
                    className="w-full min-h-[44px] sm:min-h-[36px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-base sm:text-xs font-bold text-slate-900 dark:text-slate-100"
                  >
                    <option value="1">1 Hóspede</option>
                    <option value="2">
                      {effPlan === "with_breakfast" && occupancySecondGuestDiff > 0
                        ? `2 Hóspedes (+R$ ${formatBrl(occupancySecondGuestDiff)}/noite)`
                        : "2 Hóspedes"}
                    </option>
                    {allowThirdGuest && (
                      <option value="3">
                        {effPlan === "with_breakfast" && occupancySecondGuestDiff > 0
                          ? `3 Hósp. (+R$ ${formatBrl(occupancySecondGuestDiff * 2)}/noite • Colchonete ${extraBedSuffix})`
                          : `3 Hósp. (Colchonete ${extraBedSuffix})`}
                      </option>
                    )}
                  </select>
                  {allowThirdGuest && r.adults === 3 && otaExtraBedFeeUnit && otaExtraBedFeeUnit > extraBedFeeUnit && (
                    <p className="text-[10px] text-emerald-700 dark:text-emerald-400 font-medium">
                      Colchonete nas plataformas: <span translate="no" className="line-through text-slate-400">R$ {formatBrl(otaExtraBedFeeUnit)}</span> • Direto: <span translate="no">R$ {formatBrl(extraBedFeeUnit)}</span>
                    </p>
                  )}
                </div>

                {rooms.length > 1 && (
                  <div className="space-y-1">
                    <Label className="text-[10px] text-slate-500 font-bold">Café neste Flat:</Label>
                    <select
                      value={r.ratePlan || ""}
                      onChange={(e) => updateRoom(r.id, "ratePlan", e.target.value || undefined)}
                      className="w-full min-h-[44px] sm:min-h-[36px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-base sm:text-xs font-bold text-slate-900 dark:text-slate-100"
                    >
                      <option value="">Seguir plano geral ({ratePlan === "with_breakfast" ? "Com Café" : "Sem Café"})</option>
                      <option value="with_breakfast" disabled={withBreakfastClosed}>
                        {withBreakfastClosed ? "Com Café da Manhã (Indisponível nestas datas)" : "Com Café da Manhã"}
                      </option>
                      <option value="room_only" disabled={roomOnlyClosed}>
                        {roomOnlyClosed ? "Sem Café (Indisponível nestas datas)" : "Sem Café (Só Hospedagem)"}
                      </option>
                    </select>
                  </div>
                )}
              </div>

              {rooms.length > 1 && (
                <div className="pt-1 border-t border-slate-200/70 dark:border-slate-700/70 space-y-1.5">
                  <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-700 dark:text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(r.hasVehicle)}
                      onChange={(e) => updateRoom(r.id, "hasVehicle", e.target.checked)}
                      className="rounded accent-[#0F3D4C]"
                    />
                    <span>Veículo para garagem neste Flat #{idx + 1}</span>
                  </label>
                  {r.hasVehicle && (
                    <div className="grid grid-cols-2 gap-2">
                      <Input
                        value={r.vehiclePlate || ""}
                        onChange={(e) => updateRoom(r.id, "vehiclePlate", e.target.value.toUpperCase())}
                        placeholder="Placa (ex: ABC1D23)"
                        autoCorrect="off"
                        autoCapitalize="none"
                        spellCheck={false}
                        className="h-8 text-xs font-mono uppercase bg-white dark:bg-slate-900 rounded-xl"
                      />
                      <Input
                        value={r.vehicleModel || ""}
                        onChange={(e) => updateRoom(r.id, "vehicleModel", e.target.value)}
                        placeholder="Modelo / Cor"
                        className="h-8 text-xs bg-white dark:bg-slate-900 rounded-xl"
                      />
                    </div>
                  )}
                </div>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
})

const FunnelPriceBreakdownCard = memo(function FunnelPriceBreakdownCard({
  nights,
  flatsCount,
  totalRoomNights,
  hasCustomRoomDates = false,
  hasMixedRatePlan = false,
  ratePlan,
  subtotal,
  cleaningFee,
  otaCleaningFee,
  extraBedFee,
  otaExtraBedFee,
  lateCheckout,
  lateCheckoutTime,
  lateCheckoutFee,
  otaLateCheckoutFee,
  petFee,
  otaPetFee,
  twinFee,
  otaTwinFee,
  paymentMethod,
  pixDiscountAmount,
  totalAmount,
  otaReferenceTotal,
  otaSavingsAmount,
  policyType,
  policyExplanation,
}: {
  nights: number
  flatsCount: number
  totalRoomNights?: number
  hasCustomRoomDates?: boolean
  hasMixedRatePlan?: boolean
  ratePlan: "with_breakfast" | "room_only"
  subtotal: number
  cleaningFee: number
  otaCleaningFee?: number
  extraBedFee: number
  otaExtraBedFee?: number
  lateCheckout: boolean
  lateCheckoutTime: string
  lateCheckoutFee: number
  otaLateCheckoutFee?: number
  petFee: number
  otaPetFee?: number
  twinFee: number
  otaTwinFee?: number
  paymentMethod: "pix" | "card"
  pixDiscountAmount: number
  totalAmount: number
  otaReferenceTotal?: number
  otaSavingsAmount?: number
  policyType: string
  policyExplanation: string
}) {
  const nightsSummaryText = hasCustomRoomDates && totalRoomNights
    ? `${totalRoomNights} ${totalRoomNights === 1 ? "diária somada" : "diárias somadas"} • ${flatsCount} flats`
    : `${nights} ${nights === 1 ? "noite" : "noites"} • ${flatsCount} ${flatsCount === 1 ? "flat" : "flats"}`
  const planSummaryText = hasMixedRatePlan
    ? "Planos por flat"
    : (ratePlan === "with_breakfast" ? "Com Café" : "Sem Café")
  return (
    <>
      <div className="bg-slate-50 dark:bg-slate-800/60 p-4 rounded-2xl border border-slate-200 dark:border-slate-700 space-y-2 text-xs">
        <div className="flex justify-between gap-2 text-slate-600 dark:text-slate-400">
          <span>Diárias ({nightsSummaryText} • {planSummaryText}):</span>
          <span className="shrink-0">R$ {formatBrl(subtotal)}</span>
        </div>

        {cleaningFee > 0 && (
          <div className="flex justify-between gap-2 text-slate-600 dark:text-slate-400">
            <span>Taxa de Limpeza:</span>
            <span className="shrink-0">
              {otaCleaningFee && otaCleaningFee > cleaningFee && (
                <span className="line-through text-slate-400 mr-1.5" title="Valor no Booking e Airbnb">
                  R$ {formatBrl(otaCleaningFee)}
                </span>
              )}
              + R$ {formatBrl(cleaningFee)}
            </span>
          </div>
        )}

        {extraBedFee > 0 && (
          <div className="flex justify-between gap-2 text-slate-600 dark:text-slate-400">
            <span>Colchonete Extra (3º Hóspede):</span>
            <span className="shrink-0">
              {otaExtraBedFee && otaExtraBedFee > extraBedFee && (
                <span className="line-through text-slate-400 mr-1.5" title="Valor no Booking e Airbnb">
                  R$ {formatBrl(otaExtraBedFee)}
                </span>
              )}
              + R$ {formatBrl(extraBedFee)}
            </span>
          </div>
        )}

        {lateCheckout && (
          <div className="flex justify-between gap-2 text-slate-600 dark:text-slate-400">
            <span>Late Check-out no Domingo (até {lateCheckoutTime}):</span>
            {lateCheckoutFee === 0 ? (
              <span className="text-[#0F3D4C] font-semibold shrink-0">Cortesia (R$ 0)</span>
            ) : (
              <span className="shrink-0">
                {otaLateCheckoutFee && otaLateCheckoutFee > lateCheckoutFee && (
                  <span className="line-through text-slate-400 mr-1.5" title="Valor no Booking e Airbnb">
                    R$ {formatBrl(otaLateCheckoutFee)}
                  </span>
                )}
                + R$ {formatBrl(lateCheckoutFee)}
              </span>
            )}
          </div>
        )}

        {petFee > 0 && (
          <div className="flex justify-between gap-2 text-slate-600 dark:text-slate-400">
            <span>Taxa de Higienização Pet:</span>
            <span className="shrink-0">
              {otaPetFee && otaPetFee > petFee && (
                <span className="line-through text-slate-400 mr-1.5" title="Valor no Booking e Airbnb">
                  R$ {formatBrl(otaPetFee)}
                </span>
              )}
              + R$ {formatBrl(petFee)}
            </span>
          </div>
        )}

        {twinFee > 0 && (
          <div className="flex justify-between gap-2 text-slate-600 dark:text-slate-400">
            <span>Configuração 2 Camas Solteiro:</span>
            <span className="shrink-0">
              {otaTwinFee && otaTwinFee > twinFee && (
                <span className="line-through text-slate-400 mr-1.5" title="Valor no Booking e Airbnb">
                  R$ {formatBrl(otaTwinFee)}
                </span>
              )}
              + R$ {formatBrl(twinFee)}
            </span>
          </div>
        )}

        {paymentMethod === "pix" && pixDiscountAmount > 0 && (
          <div className="flex justify-between gap-2 text-[#0F3D4C] dark:text-[#E5C98B] font-semibold pt-1 border-t border-slate-200 dark:border-slate-700">
            <span>Desconto no <span translate="no">PIX</span>:</span>
            <span translate="no" className="shrink-0">- R$ {formatBrl(pixDiscountAmount)}</span>
          </div>
        )}

        {otaReferenceTotal && otaSavingsAmount && otaSavingsAmount > 0 && (
          <div className="pt-2 border-t border-slate-200/80 dark:border-slate-700/80 space-y-1">
            <div className="flex justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
              <span>Mesma estadia no Booking / Airbnb (c/ taxas):</span>
              <span translate="no" className="line-through shrink-0">R$ {formatBrl(otaReferenceTotal)}</span>
            </div>
            <div className="flex justify-between gap-2 text-[11px] font-bold text-emerald-700 dark:text-emerald-400">
              <span>Economia reservando direto no site:</span>
              <span translate="no" className="shrink-0">- R$ {formatBrl(otaSavingsAmount)}</span>
            </div>
          </div>
        )}

        <div className="pt-2 border-t border-slate-200 dark:border-slate-700 flex justify-between items-center gap-2 text-sm font-black text-slate-900 dark:text-white">
          <span>Valor Final a Pagar:</span>
          <span translate="no" className="text-[#091E26] dark:text-[#E5C98B] text-xl shrink-0">
            R$ {formatBrl(totalAmount)}
          </span>
        </div>
      </div>

      <div className="p-3 rounded-2xl bg-slate-50/70 dark:bg-slate-800/40 border border-slate-200/80 text-[11px] text-slate-600 dark:text-slate-400 space-y-1">
        <div className="flex flex-wrap items-center justify-between gap-1.5 font-bold text-slate-800 dark:text-slate-200">
          <span className="flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-[#0F3D4C] shrink-0" />
            <span>Política de Cancelamento: {policyType === "flexivel" ? "Cancelamento Gratuito (até 24h antes)" : "Menos de 24h para o Check-in"}</span>
          </span>
        </div>
        <p>{policyExplanation}</p>
      </div>
    </>
  )
})

const FunnelMinorNoticeDialog = memo(function FunnelMinorNoticeDialog({
  open,
  onOpenChange,
  onAcknowledge,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onAcknowledge: () => void
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md p-6 rounded-3xl z-[100]">
        <DialogHeader>
          <div className="w-12 h-12 rounded-2xl bg-amber-100 dark:bg-amber-900/50 flex items-center justify-center text-amber-600 text-2xl mb-2">
            👶
          </div>
          <DialogTitle className="text-base font-black text-slate-900 dark:text-slate-100">
            Atenção: Hospedagem de Menores de Idade
          </DialogTitle>
          <DialogDescription className="text-xs text-slate-600 dark:text-slate-400">
            Legislação Federal - Estatuto da Criança e do Adolescente (ECA - Art. 82)
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3 text-xs text-slate-700 dark:text-slate-300 leading-relaxed py-2">
          <p>
            Identificamos que o hóspede possui <strong>menos de 18 anos</strong>.
          </p>
          <div className="p-3 bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 rounded-2xl space-y-2">
            <p className="font-bold text-amber-900 dark:text-amber-200">
              Conforme o Artigo 82 da Lei Federal nº 8.069/1990:
            </p>
            <ul className="list-disc pl-4 space-y-1.5 text-amber-800 dark:text-amber-300 text-[11px]">
              <li>
                A hospedagem só é permitida caso o menor esteja acompanhado dos pais ou de um responsável maior expressamente autorizado;
              </li>
              <li>
                Caso desacompanhado dos pais, é <strong>estritamente obrigatória</strong> a apresentação na recepção da <strong>autorização formal por escrito assinada pelos pais com firma reconhecida em cartório</strong>.
              </li>
            </ul>
          </div>
          <p className="text-[11px] text-slate-500">
            Nossa equipe no Edifício Soho realizará a conferência desta documentação no momento da entrega das chaves.
          </p>
        </div>

        <div className="pt-2 flex justify-end gap-2">
          <Button
            type="button"
            onClick={onAcknowledge}
            className="w-full bg-slate-900 hover:bg-slate-800 dark:bg-white dark:text-slate-900 text-white font-bold text-xs h-auto min-h-10 py-2.5 px-4 rounded-xl whitespace-normal leading-snug text-center"
          >
            Estou Ciente e Apresentarei a Autorização com Firma Reconhecida
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
})

export function formatDisplayDate(dateStr: string): string {
  if (!dateStr) return ""
  try {
    const parts = dateStr.split("-").map(Number)
    if (parts.length === 3) {
      const d = new Date(parts[0], parts[1] - 1, parts[2], 12, 0, 0)
      const rawWeek = format(d, "EEE", { locale: ptBR })
      const cleanWeek = rawWeek.replace(".", "").trim()
      const capitalizedWeek = cleanWeek.charAt(0).toUpperCase() + cleanWeek.slice(1)
      const day = format(d, "dd")
      const rawMonth = format(d, "MMMM", { locale: ptBR })
      const capitalizedMonth = rawMonth.charAt(0).toUpperCase() + rawMonth.slice(1)
      return `${capitalizedWeek}, ${day} ${capitalizedMonth}`
    }
  } catch {}
  return dateStr
}

export interface BookingFunnelModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  checkin: string
  checkout: string
  nights: number
  rooms: RoomConfig[]
  ratePlan: "with_breakfast" | "room_only"
  setRatePlan: (plan: "with_breakfast" | "room_only") => void
  updateRoom: (id: number, field: string, value: any) => void
  addRoom: () => void
  removeRoom: (id: number) => void
  siteConfig: any
  guestAccount: any
  onOpenAuthModal: () => void
  onSuccessBooking?: (reservation: any) => void
  availabilityData?: any
  initialIsWorkTrip?: boolean
  initialBringingPet?: boolean
  pagePath?: string
  pageLabel?: string
}

export function BookingFunnelModal({
  open,
  onOpenChange,
  checkin,
  checkout,
  nights,
  rooms,
  ratePlan,
  setRatePlan,
  updateRoom,
  addRoom,
  removeRoom,
  siteConfig,
  guestAccount,
  onOpenAuthModal,
  onSuccessBooking,
  availabilityData,
  initialIsWorkTrip,
  initialBringingPet,
  pagePath,
  pageLabel,
}: BookingFunnelModalProps) {
  const [, setLocation] = useLocation()
  const { toast } = useToast()
  // Funnel Stepper (1 to 4: 1. Extras, 2. Seus Dados, 3. Pagamento, 4. Conclusão)
  const [currentStep, setCurrentStep] = useState<1 | 2 | 3 | 4>(1)
  const [invalidField, setInvalidField] = useState<string | null>(null)
  const [stepValidationError, setStepValidationError] = useState<string | null>(null)
  const petRulesCheckboxRef = useRef<HTMLInputElement>(null)

  const clearFieldValidation = (fieldKey?: string) => {
    if (!fieldKey || invalidField === fieldKey) {
      setInvalidField(null)
    }
    setStepValidationError(null)
  }

  const reportValidationFailure = (
    fieldKey: string | null,
    domId: string | null,
    title: string,
    message: string
  ) => {
    setInvalidField(fieldKey)
    setStepValidationError(message)
    toast({
      variant: "destructive",
      title,
      description: message,
    })
    if (typeof window !== "undefined") {
      requestAnimationFrame(() => {
        if (fieldKey === "petRules" && petRulesCheckboxRef.current) {
          petRulesCheckboxRef.current.focus()
          return
        }
        if (domId) {
          const el = document.getElementById(domId)
          if (el && typeof (el as HTMLElement).focus === "function") {
            ;(el as HTMLElement).focus()
          }
        }
      })
    }
  }

  // Session ID unificada com o site principal e Concierge WhatsApp (evita carrinhos duplicados no /funil-vendas)
  const [sessionId] = useState(() => getSessionTrackingId())

  // Helper para carregar perfil em cache local
  const getCachedProfile = () => {
    if (typeof window === "undefined") return null
    try {
      const raw = localStorage.getItem("corpflats_guest_profile")
      return raw ? JSON.parse(raw) : null
    } catch {
      return null
    }
  }

  // Solicitante vs Hóspede (quando quem reserva não é o próprio hóspede)
  const [requesterType, setRequesterType] = useState<"guest" | "other_person">(() => {
    const draft = readSavedFunnelDraft()
    return draft?.requesterType === "other_person" ? "other_person" : "guest"
  })
  const [requesterName, setRequesterName] = useState(() => guestAccount?.name || getCachedProfile()?.name || readSavedFunnelDraft()?.requesterName || "")
  const [requesterPhone, setRequesterPhone] = useState(() => maskPhone(guestAccount?.phone || getCachedProfile()?.phone || readSavedFunnelDraft()?.requesterPhone || ""))
  const [requesterEmail, setRequesterEmail] = useState(() => guestAccount?.email || getCachedProfile()?.email || (typeof window !== "undefined" ? localStorage.getItem("corpflats_guest_email") || "" : "") || readSavedFunnelDraft()?.requesterEmail || "")
  const [requesterDocument, setRequesterDocument] = useState(() => maskCpf(guestAccount?.document || getCachedProfile()?.document || ""))
  const isSeparateRequester = requesterType !== "guest"

  // Guest Details com inicialização a partir de guestAccount, cache local ou rascunho de 24h
  const [guestName, setGuestName] = useState(() => guestAccount?.name || getCachedProfile()?.name || readSavedFunnelDraft()?.guestName || "")
  const [guestPhone, setGuestPhone] = useState(() => maskPhone(guestAccount?.phone || getCachedProfile()?.phone || readSavedFunnelDraft()?.guestPhone || ""))
  const [guestEmail, setGuestEmail] = useState(() => guestAccount?.email || getCachedProfile()?.email || (typeof window !== "undefined" ? localStorage.getItem("corpflats_guest_email") || "" : "") || readSavedFunnelDraft()?.guestEmail || "")
  const [guestDocument, setGuestDocument] = useState(() => maskCpf(guestAccount?.document || getCachedProfile()?.document || ""))
  const [guestAddress, setGuestAddress] = useState(() => guestAccount?.address || getCachedProfile()?.address || "")
  const [guestCity, setGuestCity] = useState(() => guestAccount?.city || getCachedProfile()?.city || "")
  const [guestState, setGuestState] = useState(() => guestAccount?.state || getCachedProfile()?.state || "RJ")
  const [guestCep, setGuestCep] = useState(() => guestAccount?.cep || getCachedProfile()?.cep || "")
  const [loadingFunnelCep, setLoadingFunnelCep] = useState(false)
  const [isSavingPostRegistration, setIsSavingPostRegistration] = useState(false)
  const [postRegistrationSaved, setPostRegistrationSaved] = useState(false)

  const handleSelectRequesterMode = (nextMode: "guest" | "other_person") => {
    if (nextMode === requesterType) return
    const acc = guestAccount || getCachedProfile()
    if (nextMode === "other_person") {
      if (!requesterName.trim() && guestName.trim()) setRequesterName(guestName)
      if (!requesterPhone.trim() && guestPhone.trim()) setRequesterPhone(guestPhone)
      if (!requesterEmail.trim() && guestEmail.trim()) setRequesterEmail(guestEmail)
      if (!requesterDocument.trim() && guestDocument.trim()) setRequesterDocument(guestDocument)
      // Se os campos de hóspede continham os próprios dados do solicitante logado/em cache, limpa-os para não enviar o solicitante como hóspede
      const isSelfPrefilled = Boolean(
        (acc?.name && guestName.trim() === String(acc.name).trim()) ||
        (acc?.email && guestEmail.trim().toLowerCase() === String(acc.email).trim().toLowerCase()) ||
        (guestName.trim() && guestName.trim() === (requesterName.trim() || guestName.trim()))
      )
      if (isSelfPrefilled) {
        setGuestName("")
        setGuestPhone("")
        setGuestEmail("")
        setGuestDocument("")
        setGuestAddress("")
        setGuestCity("")
        setGuestCep("")
      }
      if (docFileName === "documento_salvo_no_cadastro") {
        setDocFileBase64("")
        setDocFileName("")
        setAiInspectionResult(null)
        setDocInspectionError(null)
      }
    } else {
      if (!guestName.trim() && (acc?.name || requesterName.trim())) setGuestName(acc?.name || requesterName)
      if (!guestPhone.trim() && (acc?.phone || requesterPhone.trim())) setGuestPhone(maskPhone(acc?.phone || requesterPhone))
      if (!guestEmail.trim() && (acc?.email || requesterEmail.trim())) setGuestEmail(acc?.email || requesterEmail)
      if (!guestDocument.trim() && (acc?.document || requesterDocument.trim())) setGuestDocument(maskCpf(acc?.document || requesterDocument))
      if (!docFileBase64 && acc?.docPhotoUrl) {
        setDocFileBase64(acc.docPhotoUrl)
        setDocFileName("documento_salvo_no_cadastro")
        setDocFileType(acc.docPhotoUrl.startsWith("data:application/pdf") || acc.docPhotoUrl.toLowerCase().includes(".pdf") ? "pdf" : "image")
      }
    }
    setRequesterType(nextMode)
  }

  // Anexo de Documento Oficial Obrigatório & Inspeção de IA (pré-carregado se já salvo anteriormente)
  const [docFileBase64, setDocFileBase64] = useState<string>(() => guestAccount?.docPhotoUrl || getCachedProfile()?.docPhotoUrl || "")
  const [docFileName, setDocFileName] = useState<string>(() => (guestAccount?.docPhotoUrl || getCachedProfile()?.docPhotoUrl) ? "documento_salvo_no_cadastro" : "")
  const [docFileType, setDocFileType] = useState<"pdf" | "image">(() => {
    const saved = guestAccount?.docPhotoUrl || getCachedProfile()?.docPhotoUrl || ""
    return saved.startsWith("data:application/pdf") || saved.toLowerCase().includes(".pdf") ? "pdf" : "image"
  })
  const [isInspectingDoc, setIsInspectingDoc] = useState(false)
  const [aiInspectionResult, setAiInspectionResult] = useState<any | null>(null)
  const [docInspectionError, setDocInspectionError] = useState<string | null>(null)
  const [showMinorNoticeModal, setShowMinorNoticeModal] = useState(false)
  const [minorNoticeAcknowledged, setMinorNoticeAcknowledged] = useState(false)
  // PJ Corporate Billing
  const [isWorkTrip, setIsWorkTrip] = useState(() => Boolean(initialIsWorkTrip || readSavedFunnelDraft()?.isWorkTrip))
  const [companyCnpj, setCompanyCnpj] = useState("")
  const [companyName, setCompanyName] = useState("")
  const [companyEmail, setCompanyEmail] = useState("")
  const [companyPhone, setCompanyPhone] = useState("")

  // Veículo
  const [hasVehicle, setHasVehicle] = useState(false)
  const [vehiclePlate, setVehiclePlate] = useState("")
  const [vehicleModel, setVehicleModel] = useState("")

  // Documento oficial enviado apenas na etapa de Check-in Digital (/pre-checkin) antes da chegada
  const deferDocToPreCheckin = true
  const purchaseTrackedRef = useRef<string | null>(null)

  // Upsells & Extras
  const earlyCheckin = false // Early check-in nunca oferecido conforme regra de negócio
  const [lateCheckout, setLateCheckout] = useState(false)
  const [lateCheckoutTime, setLateCheckoutTime] = useState("18:00")
  const [bringingPet, setBringingPet] = useState(() => Boolean(initialBringingPet || readSavedFunnelDraft()?.bringingPet))
  const [petCount, setPetCount] = useState(() => Number(readSavedFunnelDraft()?.petCount) || 1)
  const [petRulesAccepted, setPetRulesAccepted] = useState(false)

  useEffect(() => {
    if (!open) return
    if (initialIsWorkTrip) setIsWorkTrip(true)
    if (initialBringingPet && siteConfig?.petPolicy?.enabled !== false) setBringingPet(true)
  }, [open, initialIsWorkTrip, initialBringingPet, siteConfig?.petPolicy?.enabled])

  // Valida se o check-out ocorre no Domingo (0 = Domingo)
  const isSundayCheckout = useMemo(() => {
    if (!checkout) return false
    const parts = checkout.split("-").map(Number)
    if (parts.length !== 3) return false
    const d = new Date(parts[0], parts[1] - 1, parts[2], 12, 0, 0)
    return d.getDay() === 0
  }, [checkout])

  // Se a data de checkout mudar para outro dia que não é domingo, desativa o late check-out
  useEffect(() => {
    if (!isSundayCheckout && lateCheckout) {
      setLateCheckout(false)
      setLateCheckoutTime("18:00")
    }
  }, [isSundayCheckout, lateCheckout])

  // Payment Selection
  const [paymentMethod, setPaymentMethod] = useState<"pix" | "card">(() =>
    readSavedFunnelDraft()?.paymentMethod === "card" ? "card" : "pix"
  )

  // Persiste rascunho não sensível (incluindo configuração dos flats) por 24h enquanto o hóspede preenche o funil
  useEffect(() => {
    if (typeof window === "undefined" || !open || currentStep >= 4) return
    try {
      const sanitizedRooms = rooms.map((r, idx) => ({
        id: Number(r.id) > 0 ? Number(r.id) : idx + 1,
        bedType: r.bedType === "twin" ? "twin" : "queen",
        adults: Math.min(2, Math.max(1, Number(r.adults) || 2)),
        ...(r.customDates && r.checkinDate && r.checkoutDate
          ? { customDates: true, checkinDate: r.checkinDate, checkoutDate: r.checkoutDate }
          : {}),
        ...(r.ratePlan ? { ratePlan: r.ratePlan } : {}),
      }))
      localStorage.setItem(
        FUNNEL_DRAFT_STORAGE_KEY,
        JSON.stringify({
          savedAt: Date.now(),
          checkin,
          checkout,
          ratePlan,
          rooms: sanitizedRooms,
          requesterType,
          requesterName: requesterName.trim(),
          requesterPhone: requesterPhone.trim(),
          requesterEmail: requesterEmail.trim(),
          guestName: guestName.trim(),
          guestPhone: guestPhone.trim(),
          guestEmail: guestEmail.trim(),
          bringingPet,
          petCount: bringingPet ? petCount : 0,
          isWorkTrip,
          deferDocToPreCheckin,
          paymentMethod,
        })
      )
    } catch {}
  }, [
    open,
    currentStep,
    checkin,
    checkout,
    ratePlan,
    rooms,
    requesterType,
    requesterName,
    requesterPhone,
    requesterEmail,
    guestName,
    guestPhone,
    guestEmail,
    bringingPet,
    petCount,
    isWorkTrip,
    deferDocToPreCheckin,
    paymentMethod,
  ])

  useEffect(() => {
    setInvalidField(null)
    setStepValidationError(null)
  }, [currentStep, requesterType])
  const [isProcessing, setIsProcessing] = useState(false)
  const [confirmedReservation, setConfirmedReservation] = useState<any | null>(null)
  const [minibarRestrictionBlock, setMinibarRestrictionBlock] = useState<any | null>(null)
  const [pixData, setPixData] = useState<any | null>(null)
  const [mpInitPoint, setMpInitPoint] = useState<string | null>(null)
  const [pixCopied, setPixCopied] = useState(false)
  const [pixKeyCopied, setPixKeyCopied] = useState(false)
  const [isPixPaid, setIsPixPaid] = useState(false)

  // Polling para checar status do pagamento (PIX e Cartão) automaticamente na etapa 4 e disparar Purchase real
  useEffect(() => {
    if (currentStep !== 4 || !confirmedReservation || isPixPaid) return;
    const resCode = String(confirmedReservation.code || confirmedReservation.reservationCode || "");
    if (!resCode) return;
    const confirmedValue = Number(
      confirmedReservation.totalPrice ??
      confirmedReservation.totalAmount ??
      confirmedReservation.pixTotalAmount ??
      0
    );

    const interval = setInterval(async () => {
      try {
        const res = await fetch(`/api/pms/reservations/${encodeURIComponent(resCode)}/payment-status`);
        if (res.ok) {
          const data = await res.json();
          if (data.paid || data.paymentStatus === "pago_total" || data.paymentStatus === "pago") {
            setIsPixPaid(true);
            if (purchaseTrackedRef.current !== resCode) {
              purchaseTrackedRef.current = resCode;
              trackPurchase({
                reservationCode: resCode,
                value: Number(data.amount || confirmedValue || 0),
                paymentMethod,
                nights,
                roomsCount: rooms.length,
              });
            }
            clearInterval(interval);
          }
        }
      } catch {}
    }, 4000);

    return () => clearInterval(interval);
  }, [currentStep, paymentMethod, confirmedReservation, isPixPaid, nights, rooms.length]);

  const handleResetAndNewBooking = () => {
    setCurrentStep(1);
    setConfirmedReservation(null);
    setPixData(null);
    setIsPixPaid(false);
    setMpInitPoint(null);
    setPixCopied(false);
    setPixKeyCopied(false);
    purchaseTrackedRef.current = null;
  };

  // Exit-Intent Modal (Desktop mouseleave + Mobile/Desktop fechamento em Etapas 2 e 3)
  const [showExitIntent, setShowExitIntent] = useState(false)
  const exitIntentTriggeredRef = useRef(false)

  const resolveConfirmedPortalPath = (resObj: any): string => {
    if (!resObj) return "";
    const pkgPath = String(resObj?.packageSummary?.packagePortalPath || "").trim();
    if (pkgPath) return pkgPath;
    const resCode = String(resObj?.code || resObj?.reservationCode || resObj?.id || "").trim();
    if (!resCode) return "";
    if (resCode.toUpperCase().startsWith("PKG-")) {
      const reqTok = String(
        resObj?.packageSummary?.requesterPortalToken || resObj?.requesterPortalToken || ""
      ).trim();
      return `/solicitante/${encodeURIComponent(resCode)}${reqTok ? `?t=${encodeURIComponent(reqTok)}` : ""}`;
    }
    return `/minha-reserva/${encodeURIComponent(resCode)}`;
  };

  const handleForceCloseModal = () => {
    const targetPath = resolveConfirmedPortalPath(confirmedReservation);
    setShowExitIntent(false);
    onOpenChange(false);
    if (currentStep === 4) {
      setTimeout(() => {
        handleResetAndNewBooking();
        if (targetPath) {
          setLocation(targetPath);
        }
      }, 150);
    }
  };

  const handleCloseModal = () => {
    if ((currentStep === 2 || currentStep === 3) && !exitIntentTriggeredRef.current) {
      exitIntentTriggeredRef.current = true;
      setShowExitIntent(true);
      return;
    }
    handleForceCloseModal();
  };

  // Se o modal for reaberto e estava na etapa 4 (concluída), reinicia na etapa 1 para uma nova reserva
  useEffect(() => {
    if (!open) {
      exitIntentTriggeredRef.current = false;
      setShowExitIntent(false);
      return;
    }
    if (open && currentStep === 4 && isPixPaid) {
      handleResetAndNewBooking();
    }
  }, [open]);

  // Google One Tap carregado sob demanda apenas na Etapa 2 (nunca no cold-load sobre o Hero LCP)
  useEffect(() => {
    if (open && currentStep === 2 && !guestAccount && !guestEmail) {
      initGoogleOneTap((user) => {
        if (user.name) setGuestName(user.name)
        if (user.email) setGuestEmail(user.email)
        if (user.phone) setGuestPhone(maskPhone(user.phone))
        if (user.document) setGuestDocument(maskCpf(user.document))
        if (user.address) setGuestAddress(user.address)
        if (user.city) setGuestCity(user.city)
        if (user.state) setGuestState(user.state)
        if (user.cep) setGuestCep(user.cep)
        if (user.docPhotoUrl) {
          setDocFileBase64(user.docPhotoUrl)
          setDocFileName("documento_salvo_no_cadastro")
          setDocFileType(
            user.docPhotoUrl.startsWith("data:application/pdf") ||
              user.docPhotoUrl.toLowerCase().includes(".pdf")
              ? "pdf"
              : "image"
          )
        }
      })
    } else {
      cancelGoogleOneTap()
    }
    return () => {
      cancelGoogleOneTap()
    }
  }, [open, currentStep, guestAccount, guestEmail])

  // Auto-fill from guestAccount if logged in or when modal opens
  useEffect(() => {
    const acc = guestAccount || getCachedProfile()
    if (acc) {
      if (acc.name && !requesterName) setRequesterName(acc.name)
      if (acc.phone && !requesterPhone) setRequesterPhone(maskPhone(acc.phone))
      if (acc.email && !requesterEmail) setRequesterEmail(acc.email)
      if (acc.document && !requesterDocument) setRequesterDocument(maskCpf(acc.document))
      if (!isSeparateRequester) {
        if (acc.name && (!guestName || guestName !== acc.name)) setGuestName(acc.name)
        if (acc.phone) setGuestPhone(maskPhone(acc.phone))
        if (acc.email && (!guestEmail || guestEmail !== acc.email)) setGuestEmail(acc.email)
        if (acc.document) setGuestDocument(maskCpf(acc.document))
        if (acc.address && (!guestAddress || guestAddress !== acc.address)) setGuestAddress(acc.address)
        if (acc.city && (!guestCity || guestCity !== acc.city)) setGuestCity(acc.city)
        if (acc.state && (!guestState || guestState !== acc.state)) setGuestState(acc.state)
        if (acc.cep && (!guestCep || guestCep !== acc.cep)) setGuestCep(acc.cep)
        if (acc.docPhotoUrl && !docFileBase64) {
          setDocFileBase64(acc.docPhotoUrl)
          setDocFileName("documento_salvo_no_cadastro")
          setDocFileType(acc.docPhotoUrl.startsWith("data:application/pdf") || acc.docPhotoUrl.toLowerCase().includes(".pdf") ? "pdf" : "image")
        }
      }
      if (acc.vehicle?.plate) {
        setHasVehicle(true)
        setVehiclePlate(acc.vehicle.plate)
        setVehicleModel(acc.vehicle.model || "")
      }
      if (acc.companyData?.cnpj) {
        setIsWorkTrip(true)
        setCompanyCnpj(acc.companyData.cnpj)
        setCompanyName(acc.companyData.companyName || "")
      }
    }
  }, [guestAccount, open])

  // Login direto com o Google de dentro da etapa 3 do funil
  const handleGoogleLoginInFunnel = async () => {
    try {
      await loginWithGooglePopup((user) => {
        if (user.name) setGuestName(user.name)
        if (user.email) setGuestEmail(user.email)
        if (user.phone) setGuestPhone(maskPhone(user.phone))
        if (user.document) setGuestDocument(maskCpf(user.document))
        if (user.address) setGuestAddress(user.address)
        if (user.city) setGuestCity(user.city)
        if (user.state) setGuestState(user.state)
        if (user.cep) setGuestCep(user.cep)
        if (user.docPhotoUrl) {
          setDocFileBase64(user.docPhotoUrl)
          setDocFileName("documento_salvo_no_cadastro")
          setDocFileType(user.docPhotoUrl.startsWith("data:application/pdf") || user.docPhotoUrl.toLowerCase().includes(".pdf") ? "pdf" : "image")
        }
        if (user.vehicle?.plate) {
          setHasVehicle(true)
          setVehiclePlate(user.vehicle.plate)
          setVehicleModel(user.vehicle.model || "")
        }
      })
    } catch {}
  }

  // Consulta e Estado de Disponibilidade Real
  const [internalAvailability, setInternalAvailability] = useState<any>(availabilityData || null)

  useEffect(() => {
    if (availabilityData) {
      setInternalAvailability(availabilityData)
    } else if (open && checkin && checkout) {
      fetch(`/api/reservations/availability?checkin=${checkin}&checkout=${checkout}`)
        .then(res => res.json())
        .then(data => setInternalAvailability(data))
        .catch(() => {})
    }
  }, [availabilityData, open, checkin, checkout])

  const activeAvailability = availabilityData || internalAvailability
  const isWithBreakfastClosedFunnel = Boolean(activeAvailability?.planRestrictions?.with_breakfast?.closed)
  const isRoomOnlyClosedFunnel = Boolean(activeAvailability?.planRestrictions?.room_only?.closed)
  const canToggleRatePlanFunnel = !(
    (ratePlan === "with_breakfast" && isRoomOnlyClosedFunnel) ||
    (ratePlan === "room_only" && isWithBreakfastClosedFunnel)
  )
  const minAvailable = typeof activeAvailability?.minAvailableOnAnyDate === "number"
    ? activeAvailability.minAvailableOnAnyDate
    : (typeof activeAvailability?.totalAvailableFlats === "number" ? activeAvailability.totalAvailableFlats : null)

  // Trava temporal para check-in no mesmo dia (padrão 12:00 em America/Sao_Paulo) e capacidade máxima (2 padrão, 3 quando colchonete ativo)
  const showTwinOption = siteConfig?.bedConfig?.allowTwinBeds !== false
  const twinCutoffStr = String(siteConfig?.bedConfig?.twinSameDayCutoffTime || "12:00")
  const [twinCutoffH, twinCutoffM] = twinCutoffStr.split(":").map((v) => parseInt(v, 10) || 0)
  const nowDateObj = new Date()
  const todayFunnelIso = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(nowDateObj)
  const brtFunnelParts = new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Sao_Paulo",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(nowDateObj)
  const brtFunnelH = parseInt(brtFunnelParts.find((p) => p.type === "hour")?.value || "0", 10) || 0
  const brtFunnelM = parseInt(brtFunnelParts.find((p) => p.type === "minute")?.value || "0", 10) || 0
  const nowTotalMins = brtFunnelH * 60 + brtFunnelM
  const isSameDayCheckinFunnel = checkin === todayFunnelIso
  const isTwinSameDayCutoff = isSameDayCheckinFunnel && nowTotalMins >= (twinCutoffH * 60 + twinCutoffM)
  const isExtraBedSameDayCutoff = isSameDayCheckinFunnel && nowTotalMins >= ((Number(siteConfig?.extraBedConfig?.cutoffHour) || 12) * 60)
  const isTwinAvailable = showTwinOption && (activeAvailability ? activeAvailability.allowTwinBeds !== false : true) && !isTwinSameDayCutoff
  const twinDisabledReason = !showTwinOption
    ? null
    : isTwinSameDayCutoff
      ? `Solicitação de 2 camas de solteiro para check-in hoje encerrada às ${twinCutoffStr}.`
      : activeAvailability?.allowTwinBeds === false
        ? (activeAvailability?.twinCutoffMessage || activeAvailability?.twinBedsUnavailableReason || "Sem flats com layout de 2 camas de solteiro disponíveis nestas datas.")
        : null
  const allowThirdGuest = Boolean(siteConfig?.extraBedConfig?.enabled === true) && !isExtraBedSameDayCutoff
  const maxAllowedPets = Math.min(4, Math.max(1, Number(siteConfig?.petPolicy?.maxPets) || 2))

  useEffect(() => {
    if (!isTwinAvailable) {
      rooms.forEach((r) => {
        if (r.bedType === "twin") updateRoom(r.id, "bedType", "queen")
      })
    }
    if (!allowThirdGuest) {
      rooms.forEach((r) => {
        if (r.adults > 2) updateRoom(r.id, "adults", 2)
      })
    }
  }, [isTwinAvailable, allowThirdGuest, rooms, updateRoom])

  useEffect(() => {
    if (siteConfig?.petPolicy?.enabled === false && bringingPet) {
      setBringingPet(false)
      setPetRulesAccepted(false)
    } else if (petCount > maxAllowedPets) {
      setPetCount(maxAllowedPets)
    }
  }, [siteConfig?.petPolicy?.enabled, maxAllowedPets, bringingPet, petCount])

  // Mostrar essa mensagem somente quando tiver 5 flats ou menos disponíveis para uma ou mais datas solicitadas
  const showUrgencyBanner = Boolean(
    activeAvailability?.hasLowAvailability ?? (minAvailable !== null ? minAvailable <= 5 : false)
  )

  // Pricing & Calculations (Sincronizados com SEBRAE / Calendário / Preços + datas próprias por flat)
  const [customWindowPricingMap, setCustomWindowPricingMap] = useState<Record<string, any>>({})
  const [customWindowAvailabilityMap, setCustomWindowAvailabilityMap] = useState<Record<string, number>>({})

  useEffect(() => {
    if (!open || rooms.length < 2) return
    for (const rm of rooms) {
      if (!rm.customDates) continue
      const rIn = (rm.checkinDate || checkin || "").trim()
      const rOut = (rm.checkoutDate || checkout || "").trim()
      if (!rIn || !rOut || rOut <= rIn) continue
      if (rIn === checkin && rOut === checkout) continue
      const winKey = `${rIn}|${rOut}`
      if (customWindowPricingMap[winKey] && customWindowAvailabilityMap[winKey] !== undefined) continue
      fetch(`/api/reservations/availability?checkin=${encodeURIComponent(rIn)}&checkout=${encodeURIComponent(rOut)}`)
        .then((res) => (res.ok ? res.json() : null))
        .then((json) => {
          if (json?.dynamicPricing) {
            setCustomWindowPricingMap((prev) =>
              prev[winKey] ? prev : { ...prev, [winKey]: json.dynamicPricing }
            )
          }
          if (typeof json?.totalAvailableFlats === "number") {
            setCustomWindowAvailabilityMap((prev) =>
              prev[winKey] !== undefined ? prev : { ...prev, [winKey]: json.totalAvailableFlats }
            )
          }
        })
        .catch(() => {})
    }
  }, [open, rooms, checkin, checkout, customWindowPricingMap, customWindowAvailabilityMap])

  const mainAvailableFlats: number | null =
    typeof activeAvailability?.totalAvailableFlats === "number"
      ? activeAvailability.totalAvailableFlats
      : null

  const modalStockIssue = useMemo(() => {
    const byWindow = new Map<string, { checkinDate: string; checkoutDate: string; requested: number }>()
    for (const rm of rooms) {
      const rIn = (rm.customDates && rm.checkinDate ? rm.checkinDate : checkin) || ""
      const rOut = (rm.customDates && rm.checkoutDate ? rm.checkoutDate : checkout) || ""
      if (!rIn || !rOut || rOut <= rIn) continue
      const key = `${rIn}|${rOut}`
      const entry = byWindow.get(key)
      if (entry) entry.requested += 1
      else byWindow.set(key, { checkinDate: rIn, checkoutDate: rOut, requested: 1 })
    }
    const mainKey = `${checkin}|${checkout}`
    for (const [key, info] of Array.from(byWindow.entries())) {
      const available = key === mainKey ? mainAvailableFlats : customWindowAvailabilityMap[key]
      if (typeof available === "number" && (available === 0 || info.requested > available)) {
        return {
          checkinDate: info.checkinDate,
          checkoutDate: info.checkoutDate,
          requested: info.requested,
          available,
        }
      }
    }
    return null
  }, [rooms, checkin, checkout, mainAvailableFlats, customWindowAvailabilityMap])

  const flatsCount = rooms.length
  const dynPricing = activeAvailability?.dynamicPricing
  const breakfastSurchargePerGuest = Number(
    dynPricing?.breakfastSurchargePerGuest ??
    siteConfig?.pricing?.breakfastSurchargePerGuest ??
    20
  )
  const comCafeExtraGuestNet = Number(
    dynPricing?.comCafeExtraGuestNet ??
    siteConfig?.pricing?.comCafeExtraGuestNet ??
    breakfastSurchargePerGuest ??
    20
  )
  const cardMarkupPercent = Number(
    dynPricing?.cardMarkupPercent ??
    siteConfig?.pricing?.cardMarkupPercent ??
    siteConfig?.pricing?.pixDiscountPercent ??
    5
  )
  const fallbackBaseSemCafe = Number(
    dynPricing?.avgRoomOnlyRate ??
    siteConfig?.ratePlans?.room_only?.dailyRate ??
    216.49
  )
  const perNightBaseSemCafe: number[] =
    Array.isArray(dynPricing?.discountedSemCafeRates) && dynPricing.discountedSemCafeRates.length === nights
      ? dynPricing.discountedSemCafeRates.map((d: any) => Number(d.rate) || fallbackBaseSemCafe)
      : Array.from({ length: nights }, () => fallbackBaseSemCafe)

  const hasIndependentComCafeRate = Boolean(
    dynPricing?.hasIndependentComCafeRate ??
    siteConfig?.pricing?.hasIndependentComCafeRate ??
    (Array.isArray(dynPricing?.discountedComCafe1HRates) && dynPricing.discountedComCafe1HRates.length > 0) ??
    (Number(siteConfig?.pricing?.comCafeBaseRate ?? 0) > 0)
  )
  const fallbackComCafe1H = Number(
    dynPricing?.avgWithBreakfast1GuestRate ??
    siteConfig?.ratePlans?.with_breakfast?.dailyRate1Guest ??
    dynPricing?.comCafeBaseRate ??
    siteConfig?.pricing?.comCafeBaseRate ??
    siteConfig?.ratePlans?.with_breakfast?.dailyRate ??
    (fallbackBaseSemCafe + breakfastSurchargePerGuest)
  )
  const perNightComCafe1H: number[] =
    Array.isArray(dynPricing?.discountedComCafe1HRates) && dynPricing.discountedComCafe1HRates.length === nights
      ? dynPricing.discountedComCafe1HRates.map((d: any) => Number(d.rate) || fallbackComCafe1H)
      : Array.from({ length: nights }, () => fallbackComCafe1H)

  const roomOnlyPixSubtotal = Math.round(
    perNightBaseSemCafe.reduce((acc, r) => acc + r * flatsCount, 0) * 100
  ) / 100
  const withBreakfastPixSubtotal = Math.round(
    perNightBaseSemCafe.reduce(
      (acc, r, nightIdx) =>
        acc +
        rooms.reduce((s, rm) => {
          const pax = Math.min(3, Math.max(1, Number(rm.adults) || 1))
          const nightRate = hasIndependentComCafeRate
            ? (perNightComCafe1H[nightIdx] ?? fallbackComCafe1H) + Math.max(0, pax - 1) * comCafeExtraGuestNet
            : r + pax * breakfastSurchargePerGuest
          return s + Math.round(nightRate * 100) / 100
        }, 0),
      0
    ) * 100
  ) / 100

  const roomOnlyAvgRate = Math.round((roomOnlyPixSubtotal / (nights * flatsCount)) * 100) / 100
  const withBreakfastAvgRate = Math.round((withBreakfastPixSubtotal / (nights * flatsCount)) * 100) / 100

  const rawWithBreakfast = siteConfig?.ratePlans?.with_breakfast || {}
  const withBreakfastConfig = {
    dailyRate: withBreakfastAvgRate,
    cleaningFeeType: "per_stay",
    description: "Diária com Café da Manhã servido exclusivamente no flat",
    ...rawWithBreakfast,
    cleaningFeeEnabled: hasIndependentComCafeRate ? false : Boolean(rawWithBreakfast.cleaningFeeEnabled),
    cleaningFeeAmount: hasIndependentComCafeRate ? 0 : Number(rawWithBreakfast.cleaningFeeAmount ?? 0)
  }
  withBreakfastConfig.dailyRate = withBreakfastAvgRate

  const rawRoomOnly = activeAvailability?.ratePlans?.room_only || siteConfig?.ratePlans?.room_only || {}
  const roomOnlyConfig = {
    dailyRate: roomOnlyAvgRate,
    cleaningFeeType: "per_stay",
    description: "Hospedagem em flat completo sem café da manhã",
    ...rawRoomOnly,
    cleaningFeeEnabled: rawRoomOnly.cleaningFeeEnabled !== false,
    cleaningFeeAmount: Number(activeAvailability?.ratePlans?.room_only?.cleaningFeeAmount ?? rawRoomOnly.cleaningFeeAmount ?? 50)
  }
  roomOnlyConfig.dailyRate = roomOnlyAvgRate

  const currentPlan = ratePlan === "with_breakfast" ? withBreakfastConfig : roomOnlyConfig
  const selectedDailyRate = ratePlan === "with_breakfast" ? withBreakfastAvgRate : roomOnlyAvgRate

  const { pixAccommodationSubtotal, totalRoomNights, hasCustomRoomDates, hasMixedRatePlan } = useMemo(() => {
    if (rooms.length <= 1) {
      return {
        pixAccommodationSubtotal: ratePlan === "with_breakfast" ? withBreakfastPixSubtotal : roomOnlyPixSubtotal,
        totalRoomNights: nights,
        hasCustomRoomDates: false,
        hasMixedRatePlan: false,
      }
    }

    const baseDateRateLookup = new Map<string, number>()
    if (Array.isArray(dynPricing?.baseSemCafeRates)) {
      for (const item of dynPricing.baseSemCafeRates) {
        if (item?.date && Number(item?.rate) > 0) baseDateRateLookup.set(String(item.date), Number(item.rate))
      }
    }
    const discountedDateRateLookup = new Map<string, number>()
    if (Array.isArray(dynPricing?.discountedSemCafeRates)) {
      for (const item of dynPricing.discountedSemCafeRates) {
        if (item?.date && Number(item?.rate) > 0) discountedDateRateLookup.set(String(item.date), Number(item.rate))
      }
    }
    const baseComCafeDateLookup = new Map<string, number>()
    if (Array.isArray(dynPricing?.baseComCafe1HRates)) {
      for (const item of dynPricing.baseComCafe1HRates) {
        if (item?.date && Number(item?.rate) > 0) baseComCafeDateLookup.set(String(item.date), Number(item.rate))
      }
    }
    const discountedComCafeDateLookup = new Map<string, number>()
    if (Array.isArray(dynPricing?.discountedComCafe1HRates)) {
      for (const item of dynPricing.discountedComCafe1HRates) {
        if (item?.date && Number(item?.rate) > 0) discountedComCafeDateLookup.set(String(item.date), Number(item.rate))
      }
    }
    for (const winDyn of Object.values(customWindowPricingMap)) {
      if (Array.isArray(winDyn?.baseSemCafeRates)) {
        for (const item of winDyn.baseSemCafeRates) {
          if (item?.date && Number(item?.rate) > 0 && !baseDateRateLookup.has(String(item.date))) {
            baseDateRateLookup.set(String(item.date), Number(item.rate))
          }
        }
      }
      if (Array.isArray(winDyn?.baseComCafe1HRates)) {
        for (const item of winDyn.baseComCafe1HRates) {
          if (item?.date && Number(item?.rate) > 0 && !baseComCafeDateLookup.has(String(item.date))) {
            baseComCafeDateLookup.set(String(item.date), Number(item.rate))
          }
        }
      }
    }

    let totalSub = 0
    let sumNights = 0
    const windowSet = new Set<string>()
    const planSet = new Set<string>()

    for (const rm of rooms) {
      const rIn = rm.customDates && rm.checkinDate ? rm.checkinDate : checkin
      const rOut = rm.customDates && rm.checkoutDate ? rm.checkoutDate : checkout
      windowSet.add(`${rIn}|${rOut}`)
      const effPlan = rm.ratePlan || ratePlan
      planSet.add(effPlan)
      const pax = Math.min(3, Math.max(1, Number(rm.adults) || 1))
      const isRmBf = effPlan === "with_breakfast"

      let rmNights = nights
      const rmDates: string[] = []
      if (rIn && rOut && rOut > rIn) {
        const startMs = new Date(`${rIn}T12:00:00Z`).getTime()
        const endMs = new Date(`${rOut}T12:00:00Z`).getTime()
        const diff = Math.round((endMs - startMs) / 86400000)
        if (diff > 0) {
          rmNights = diff
          for (let nIdx = 0; nIdx < diff; nIdx++) {
            rmDates.push(new Date(startMs + nIdx * 86400000).toISOString().slice(0, 10))
          }
        }
      }
      sumNights += rmNights

      const rmDyn = rIn === checkin && rOut === checkout ? dynPricing : customWindowPricingMap[`${rIn}|${rOut}`]
      const rmUseIndepBf = Boolean(
        isRmBf && (hasIndependentComCafeRate || (Array.isArray(rmDyn?.discountedComCafe1HRates) && rmDyn.discountedComCafe1HRates.length === rmNights))
      )
      if (rmUseIndepBf && Array.isArray(rmDyn?.discountedComCafe1HRates) && rmDyn.discountedComCafe1HRates.length === rmNights) {
        const extraPaxAdd = Math.max(0, pax - 1) * comCafeExtraGuestNet
        for (const dItem of rmDyn.discountedComCafe1HRates) {
          const base1H = Number(dItem?.rate) || fallbackComCafe1H
          totalSub += Math.round((base1H + extraPaxAdd) * 100) / 100
        }
      } else if (!rmUseIndepBf && Array.isArray(rmDyn?.discountedSemCafeRates) && rmDyn.discountedSemCafeRates.length === rmNights) {
        const bfAdd = isRmBf ? pax * breakfastSurchargePerGuest : 0
        for (const dItem of rmDyn.discountedSemCafeRates) {
          const baseNight = Number(dItem?.rate) || fallbackBaseSemCafe
          totalSub += Math.round((baseNight + bfAdd) * 100) / 100
        }
      } else if (rmDates.length === rmNights) {
        let stayDisc = 0
        if (rmNights >= 30) stayDisc = 0.25
        else if (rmNights >= 15) stayDisc = 0.15
        else if (rmNights >= 7) stayDisc = 0.10
        for (const dStr of rmDates) {
          if (rmUseIndepBf) {
            const rawCc = baseComCafeDateLookup.get(dStr)
            const discCc = rawCc !== undefined
              ? (stayDisc > 0 ? Math.round(rawCc * (1 - stayDisc) * 100) / 100 : rawCc)
              : (discountedComCafeDateLookup.get(dStr) ?? fallbackComCafe1H)
            totalSub += Math.round((discCc + Math.max(0, pax - 1) * comCafeExtraGuestNet) * 100) / 100
          } else {
            const rawNight = baseDateRateLookup.get(dStr)
            const discNight = rawNight !== undefined
              ? (stayDisc > 0 ? Math.round(rawNight * (1 - stayDisc) * 100) / 100 : rawNight)
              : (discountedDateRateLookup.get(dStr) ?? fallbackBaseSemCafe)
            const bfAdd = isRmBf ? pax * breakfastSurchargePerGuest : 0
            totalSub += Math.round((discNight + bfAdd) * 100) / 100
          }
        }
      } else {
        const fallbackNight = rmUseIndepBf
          ? fallbackComCafe1H + Math.max(0, pax - 1) * comCafeExtraGuestNet
          : fallbackBaseSemCafe + (isRmBf ? pax * breakfastSurchargePerGuest : 0)
        totalSub += Math.round(fallbackNight * 100) / 100 * rmNights
      }
    }

    return {
      pixAccommodationSubtotal: Math.round(totalSub * 100) / 100,
      totalRoomNights: sumNights,
      hasCustomRoomDates: windowSet.size > 1 || !windowSet.has(`${checkin}|${checkout}`),
      hasMixedRatePlan: planSet.size > 1,
    }
  }, [
    rooms,
    ratePlan,
    withBreakfastPixSubtotal,
    roomOnlyPixSubtotal,
    checkin,
    checkout,
    nights,
    dynPricing,
    customWindowPricingMap,
    fallbackBaseSemCafe,
    fallbackComCafe1H,
    hasIndependentComCafeRate,
    comCafeExtraGuestNet,
    breakfastSurchargePerGuest,
  ])

  const discountPercent = 0
  const discountAmount = 0

  // Taxa de Limpeza (respeita o plano individual de cada flat quando em pacote multi-flat)
  const cleaningFeePerFlat = currentPlan.cleaningFeeEnabled
    ? (currentPlan.cleaningFeeType === "per_night" ? (Number(currentPlan.cleaningFeeAmount) || 0) * nights : (Number(currentPlan.cleaningFeeAmount) || 0))
    : 0
  const cleaningFee = useMemo(() => {
    if (rooms.length <= 1) {
      return Math.round(cleaningFeePerFlat * flatsCount * 100) / 100
    }
    let sumClean = 0
    for (const rm of rooms) {
      const effPlan = rm.ratePlan || ratePlan
      const cfg = effPlan === "with_breakfast" ? withBreakfastConfig : roomOnlyConfig
      if (cfg.cleaningFeeEnabled) {
        const rIn = rm.customDates && rm.checkinDate ? rm.checkinDate : checkin
        const rOut = rm.customDates && rm.checkoutDate ? rm.checkoutDate : checkout
        const rmNights = rIn && rOut && rOut > rIn
          ? Math.max(1, Math.round((new Date(`${rOut}T12:00:00Z`).getTime() - new Date(`${rIn}T12:00:00Z`).getTime()) / 86400000))
          : nights
        sumClean += cfg.cleaningFeeType === "per_night" ? (Number(cfg.cleaningFeeAmount) || 0) * rmNights : (Number(cfg.cleaningFeeAmount) || 0)
      }
    }
    return Math.round(sumClean * 100) / 100
  }, [rooms, ratePlan, cleaningFeePerFlat, flatsCount, checkin, checkout, nights, withBreakfastConfig, roomOnlyConfig])

  // Taxa de Camas Solteiro (Twin) — respeita diárias individuais por flat quando customDates está ativo
  const twinCount = useMemo(() => rooms.filter(r => r.bedType === "twin").length, [rooms])
  const twinFeeUnit = Number(activeAvailability?.bedConfig?.twinFeeAmount ?? siteConfig?.bedConfig?.twinFeeAmount ?? 20)
  const twinFee = useMemo(() => {
    const isPerNight = (activeAvailability?.bedConfig?.twinFeeType || siteConfig?.bedConfig?.twinFeeType || "per_night") === "per_night"
    if (!isPerNight) return twinCount * twinFeeUnit
    return rooms.reduce((acc, rm) => {
      if (rm.bedType !== "twin") return acc
      const rIn = rm.customDates && rm.checkinDate ? rm.checkinDate : checkin
      const rOut = rm.customDates && rm.checkoutDate ? rm.checkoutDate : checkout
      const rmNights = rIn && rOut && rOut > rIn
        ? Math.max(1, Math.round((new Date(`${rOut}T12:00:00Z`).getTime() - new Date(`${rIn}T12:00:00Z`).getTime()) / 86400000))
        : nights
      return acc + twinFeeUnit * rmNights
    }, 0)
  }, [rooms, twinCount, twinFeeUnit, siteConfig?.bedConfig?.twinFeeType, checkin, checkout, nights])

  // Taxa de Colchonete Extra — respeita diárias individuais por flat quando customDates está ativo
  const extraBedCount = useMemo(() => rooms.filter(r => r.adults === 3).length, [rooms])
  const extraBedFeeUnit = siteConfig?.extraBedConfig?.feeAmount ?? 60
  const extraBedFee = useMemo(() => {
    const isPerNight = siteConfig?.extraBedConfig?.feeType === "per_night"
    if (!isPerNight) return extraBedCount * extraBedFeeUnit
    return rooms.reduce((acc, rm) => {
      if (rm.adults !== 3) return acc
      const rIn = rm.customDates && rm.checkinDate ? rm.checkinDate : checkin
      const rOut = rm.customDates && rm.checkoutDate ? rm.checkoutDate : checkout
      const rmNights = rIn && rOut && rOut > rIn
        ? Math.max(1, Math.round((new Date(`${rOut}T12:00:00Z`).getTime() - new Date(`${rIn}T12:00:00Z`).getTime()) / 86400000))
        : nights
      return acc + extraBedFeeUnit * rmNights
    }, 0)
  }, [rooms, extraBedCount, extraBedFeeUnit, siteConfig?.extraBedConfig?.feeType, checkin, checkout, nights])

  // Taxa Pet
  const petFeePerUnit = Number(activeAvailability?.petPolicy?.feeAmount ?? siteConfig?.petPolicy?.feeAmount ?? 40)
  const petFee = bringingPet
    ? (siteConfig?.petPolicy?.feeType === "per_night" ? petFeePerUnit * nights * petCount : petFeePerUnit * petCount)
    : 0

  // Upsell Domingo: Late Check-out com Tarifação Dinâmica por Horário
  const lateCheckoutTier = useMemo(() => {
    if (!isSundayCheckout || !lateCheckout) {
      return { feePerFlat: 0, feeTotal: 0, isFree: false, isDailyRate: false }
    }
    const [hStr, mStr] = (lateCheckoutTime || "18:00").split(":")
    const hours = (parseInt(hStr, 10) || 0) + ((parseInt(mStr || "0", 10) || 0) / 60)

    if (hours <= 13.0) {
      return {
        feePerFlat: 0,
        feeTotal: 0,
        isFree: true,
        isDailyRate: false
      }
    } else if (hours <= 18.0) {
      return {
        feePerFlat: 50,
        feeTotal: 50 * flatsCount,
        isFree: false,
        isDailyRate: false
      }
    } else {
      return {
        feePerFlat: selectedDailyRate,
        feeTotal: Math.round(selectedDailyRate * flatsCount * 100) / 100,
        isFree: false,
        isDailyRate: true
      }
    }
  }, [isSundayCheckout, lateCheckout, lateCheckoutTime, selectedDailyRate, flatsCount])

  const earlyCheckinFee = 0
  const lateCheckoutFee = lateCheckoutTier.feeTotal
  const extrasTotal = Math.round((cleaningFee + twinFee + extraBedFee + petFee + earlyCheckinFee + lateCheckoutFee) * 100) / 100

  // Preço Normal Canônico = Valor Final no PIX (100% integral)
  const pixTotalAmount = Math.round((pixAccommodationSubtotal + extrasTotal) * 100) / 100

  // Preço no Cartão = Incremento silencioso embutido (ex: +5%) exibido como preço padrão
  const baseTotalAmount = Math.round(pixTotalAmount * (1 + cardMarkupPercent / 100) * 100) / 100
  const pixDiscountPercent = cardMarkupPercent
  const pixDiscountAmount = Math.round((baseTotalAmount - pixTotalAmount) * 100) / 100
  const subtotal = Math.round((baseTotalAmount - extrasTotal) * 100) / 100

  // Valor Ativo
  const totalAmount = paymentMethod === "pix" ? pixTotalAmount : baseTotalAmount
  const currentTotalDiscount = paymentMethod === "pix" ? pixDiscountAmount : 0

  // Referência comparativa real contra plataformas (Gross-Up Channex: Preço Base ÷ (1 - comissão))
  const otaSemCafeFactor = Number(
    dynPricing?.otaComparison?.referenceMultiplier ??
    siteConfig?.pricing?.otaComparison?.referenceMultiplier ??
    (1 + Math.max(0, Number(dynPricing?.otaComparison?.referenceMarkupPercent ?? siteConfig?.pricing?.otaComparison?.referenceMarkupPercent ?? 19.95)) / 100)
  )
  const otaComCafeFactor = Number(
    dynPricing?.otaComparison?.comCafeReferenceMultiplier ??
    siteConfig?.pricing?.otaComparison?.comCafeReferenceMultiplier ??
    1.2211
  )
  const otaFactor = ratePlan === "with_breakfast" ? otaComCafeFactor : otaSemCafeFactor
  const otaSelectedDailyRate = Math.round(selectedDailyRate * otaFactor * 100) / 100
  const otaCleaningFee = Math.round(cleaningFee * otaFactor * 100) / 100
  const otaTwinFeeUnit = Math.round(twinFeeUnit * otaFactor * 100) / 100
  const otaTwinFee = Math.round(twinFee * otaFactor * 100) / 100
  const otaExtraBedFeeUnit = Math.round(extraBedFeeUnit * otaFactor * 100) / 100
  const otaExtraBedFee = Math.round(extraBedFee * otaFactor * 100) / 100
  const otaPetFeePerUnit = Math.round(petFeePerUnit * otaFactor * 100) / 100
  const otaPetFee = Math.round(petFee * otaFactor * 100) / 100
  const otaLateCheckoutFee = Math.round(lateCheckoutFee * otaFactor * 100) / 100
  const otaReferenceTotal = Math.round(pixTotalAmount * otaFactor * 100) / 100
  const otaSavingsAmount = Math.max(0, Math.round((otaReferenceTotal - totalAmount) * 100) / 100)

  // Política de Cancelamento (memoizada para evitar instanciar Date e recalcular a cada tecla)
  const freeCancelHrs = Number(siteConfig?.cancellationPolicy?.freeCancellationHours ?? 24)
  const noShowPenaltyPct = Number(siteConfig?.cancellationPolicy?.noShowPenaltyPercent ?? 100)
  const cancellationPolicy = useMemo(
    () => calculateCancellationPolicy(new Date(), checkin, totalAmount, "14:00", new Date(), freeCancelHrs, noShowPenaltyPct),
    [checkin, totalAmount, freeCancelHrs, noShowPenaltyPct]
  )

  const totalGuestsCount = useMemo(
    () => rooms.reduce((acc, r) => acc + (Number(r.adults) || 2), 0),
    [rooms]
  )

  const handleToggleRatePlan = useStableCallback(() => {
    const nextPlan = ratePlan === "with_breakfast" ? "room_only" : "with_breakfast"
    if (nextPlan === "with_breakfast" && isWithBreakfastClosedFunnel) return
    if (nextPlan === "room_only" && isRoomOnlyClosedFunnel) return
    setRatePlan(nextPlan)
  })

  const stableAddRoom = useStableCallback(addRoom)
  const stableRemoveRoom = useStableCallback(removeRoom)
  const stableUpdateRoom = useStableCallback(updateRoom)

  const handleAcknowledgeMinorNotice = useStableCallback(() => {
    setMinorNoticeAcknowledged(true)
    setShowMinorNoticeModal(false)
  })

  // Telemetria do Funil
  const sendFunnelTelemetry = async (stepNum: number, stepNameStr: string, customStatus?: string) => {
    try {
      await fetch("/api/funnel/track", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId,
          step: stepNum,
          stepName: stepNameStr,
          guestName: guestName.trim() || requesterName.trim(),
          guestPhone: guestPhone.trim() || requesterPhone.trim(),
          guestEmail: guestEmail.trim() || requesterEmail.trim(),
          guestDocument: guestDocument.trim() || requesterDocument.trim(),
          requesterType,
          checkinDate: checkin,
          checkoutDate: checkout,
          flatsCount,
          roomsCount: flatsCount,
          adultsCount: totalGuestsCount,
          pagePath: pagePath || (typeof window !== "undefined" ? window.location.pathname : "/"),
          attribution: getStoredAttribution(),
          ratePlan,
          rooms,
          extras: {
            earlyCheckin: false,
            lateCheckout,
            lateCheckoutTime: lateCheckout ? lateCheckoutTime : null,
            earlyCheckinFee: 0,
            lateCheckoutFee,
            hasPet: bringingPet,
            petCount: bringingPet ? petCount : 0,
            twinCount,
            extraBedCount
          },
          paymentMethod,
          totalAmount,
          subtotal,
          discountAmount: currentTotalDiscount,
          status: customStatus || (stepNum === 5 ? "concluido" : (stepNum >= 3 ? "em_andamento" : "pesquisando"))
        })
      })
    } catch {
      // Ignora falhas silenciosas de telemetria
    }
  }

  // Dispara telemetria ao abrir ou avançar etapas (mantendo compatibilidade com métricas analíticas)
  useEffect(() => {
    if (open) {
      const telemetryMap: Record<number, { num: number; name: string }> = {
        1: { num: 2, name: "personalizacao_extras" },
        2: { num: 3, name: "identificacao_lead" },
        3: { num: 4, name: "checkout_pagamento" },
        4: { num: 5, name: "reserva_confirmada" }
      }
      const item = telemetryMap[currentStep] || { num: 2, name: "personalizacao_extras" }
      sendFunnelTelemetry(item.num, item.name)
    }
  }, [open, currentStep])

  // Exit-Intent Listener (apenas se já estiver em etapa de extras, dados ou checkout)
  useEffect(() => {
    const handleMouseLeave = (e: MouseEvent) => {
      if (open && currentStep >= 1 && currentStep <= 3 && !exitIntentTriggeredRef.current && e.clientY <= 10) {
        exitIntentTriggeredRef.current = true
        setShowExitIntent(true)
      }
    }
    window.addEventListener("mouseleave", handleMouseLeave)
    return () => window.removeEventListener("mouseleave", handleMouseLeave)
  }, [open, currentStep])

  const funnelDuplicateGuestMap = useMemo(() => {
    const map = new Map<
      number,
      { g1: SlotDuplicateInspection; g2: SlotDuplicateInspection }
    >()
    const emptyInsp: SlotDuplicateInspection = {
      hasConflict: false,
      firstConflict: null,
      byField: {},
    }
    const priorSlots: GuestSlotCandidate[] = []

    rooms.forEach((rm, idx) => {
      const rIn = rm.customDates && rm.checkinDate ? rm.checkinDate : checkin
      const rOut = rm.customDates && rm.checkoutDate ? rm.checkoutDate : checkout
      const flatLabel = `Flat #${idx + 1}`

      let g1Slot: GuestSlotCandidate
      if (rooms.length >= 2) {
        const reqHere =
          idx === 0 &&
          (rm.requesterIsGuest1 !== undefined
            ? Boolean(rm.requesterIsGuest1)
            : !isSeparateRequester)
        const informLater = Boolean(
          rm.informGuestsLater ?? (!reqHere && !rm.guest1?.name && !rm.guest1?.phone && !rm.guest1?.document)
        )
        g1Slot = {
          flatIndex: idx,
          flatLabel,
          guestIndex: 1,
          name: reqHere ? (isSeparateRequester ? requesterName : guestName) : rm.guest1?.name,
          phone: reqHere ? (isSeparateRequester ? requesterPhone : guestPhone) : rm.guest1?.phone,
          document: reqHere ? (isSeparateRequester ? requesterDocument : guestDocument) : rm.guest1?.document,
          informLater: !reqHere && informLater,
          checkinDate: rIn,
          checkoutDate: rOut,
        }
      } else {
        const singleInformLater = Boolean(
          isSeparateRequester && !guestName.trim() && !guestPhone.trim() && !guestDocument.trim()
        )
        g1Slot = {
          flatIndex: 0,
          flatLabel,
          guestIndex: 1,
          name: guestName,
          phone: guestPhone,
          document: guestDocument,
          informLater: singleInformLater,
          checkinDate: rIn,
          checkoutDate: rOut,
        }
      }

      const g1Insp = idx >= 1 ? inspectSlotDuplicates(g1Slot, priorSlots) : emptyInsp
      if (!g1Slot.informLater) {
        priorSlots.push(g1Slot)
      }

      let g2Insp = emptyInsp
      const hasAnyG2Input = Boolean(
        rm.guest2?.name?.trim() || rm.guest2?.phone?.trim() || rm.guest2?.document?.trim()
      )
      const g2Later = Boolean(
        g1Slot.informLater || (rm.guest2InformLater ?? !hasAnyG2Input)
      )
      if (rm.adults >= 2 && !g2Later) {
        const g2Slot: GuestSlotCandidate = {
          flatIndex: idx,
          flatLabel,
          guestIndex: 2,
          name: rm.guest2?.name,
          phone: rm.guest2?.phone,
          document: rm.guest2?.document,
          informLater: false,
          checkinDate: rIn,
          checkoutDate: rOut,
        }
        g2Insp = inspectSlotDuplicates(g2Slot, priorSlots)
        priorSlots.push(g2Slot)
      }

      map.set(rm.id, { g1: g1Insp, g2: g2Insp })
    })

    return map
  }, [
    rooms,
    checkin,
    checkout,
    isSeparateRequester,
    requesterName,
    requesterPhone,
    requesterDocument,
    guestName,
    guestPhone,
    guestDocument,
  ])

  // Avançar Etapa com Validações Acessíveis (sem window.alert bloqueante)
  const handleNextStep = () => {
    if (currentStep === 1) {
      if (rooms.length >= 2) {
        for (let i = 0; i < rooms.length; i++) {
          const rm = rooms[i]
          const rIn = rm.customDates && rm.checkinDate ? rm.checkinDate : checkin
          const rOut = rm.customDates && rm.checkoutDate ? rm.checkoutDate : checkout
          if (todayFunnelIso && rIn && rIn < todayFunnelIso) {
            reportValidationFailure(
              `roomDates_${rm.id}`,
              "",
              `Data passada no Flat #${i + 1}`,
              `A data de check-in do Flat #${i + 1} não pode ser anterior a hoje.`
            )
            return
          }
          if (!rIn || !rOut || rOut <= rIn) {
            reportValidationFailure(
              `roomDates_${rm.id}`,
              "",
              `Datas inválidas no Flat #${i + 1}`,
              `A data de check-out deve ser posterior à data de check-in no Flat #${i + 1}.`
            )
            return
          }
        }
      }
      if (modalStockIssue) {
        const msg =
          modalStockIssue.available === 0
            ? `Não há flats disponíveis de ${formatDisplayDate(modalStockIssue.checkinDate)} a ${formatDisplayDate(modalStockIssue.checkoutDate)}. Ajuste as datas para continuar.`
            : `Para ${formatDisplayDate(modalStockIssue.checkinDate)} a ${formatDisplayDate(modalStockIssue.checkoutDate)}, temos apenas ${modalStockIssue.available} ${modalStockIssue.available === 1 ? "flat disponível" : "flats disponíveis"} (você selecionou ${modalStockIssue.requested}). Remova um flat ou ajuste as datas.`
        reportValidationFailure(
          "stock",
          null,
          "Disponibilidade insuficiente",
          msg
        )
        return
      }
      if (bringingPet && !petRulesAccepted) {
        reportValidationFailure(
          "petRules",
          "funnel-pet-rules-checkbox",
          "Aceite do regulamento Pet necessário",
          "Marque a confirmação de leitura das regras de convivência pet para avançar."
        )
        return
      }
      setInvalidField(null)
      setStepValidationError(null)
      setCurrentStep(2)
    } else if (currentStep === 2) {
      for (let i = 0; i < rooms.length; i++) {
        const rm = rooms[i]
        const dupInfo = funnelDuplicateGuestMap.get(rm.id)
        if (dupInfo?.g1.firstConflict) {
          const c = dupInfo.g1.firstConflict
          const domSuffix = c.matchedField === "document" ? "doc" : c.matchedField
          reportValidationFailure(
            `flatGuest1_${rm.id}_${c.matchedField}`,
            `funnel-rm-${rm.id}-g1-${domSuffix}`,
            c.title,
            c.message
          )
          return
        }
        if (dupInfo?.g2.firstConflict) {
          const c = dupInfo.g2.firstConflict
          const domSuffix = c.matchedField === "document" ? "doc" : c.matchedField
          reportValidationFailure(
            `flatGuest2_${rm.id}_${c.matchedField}`,
            `funnel-rm-${rm.id}-g2-${domSuffix}`,
            c.title,
            c.message
          )
          return
        }
      }
      if (rooms.length >= 2) {
        for (let i = 0; i < rooms.length; i++) {
          const rm = rooms[i]
          const reqHere = i === 0 && (rm.requesterIsGuest1 !== undefined ? Boolean(rm.requesterIsGuest1) : !isSeparateRequester)
          const informLater = Boolean(rm.informGuestsLater ?? (!reqHere && !rm.guest1?.name))
          if (!reqHere && !informLater) {
            const g1Nm = String(rm.guest1?.name || "").trim()
            const g1Ph = String(rm.guest1?.phone || "").replace(/\D/g, "")
            if (g1Nm.split(/\s+/).filter(Boolean).length < 2 || g1Ph.length < 10) {
              reportValidationFailure(
                `flatGuest1_${rm.id}`,
                `funnel-rm-${rm.id}-g1-name`,
                `Dados incompletos no Flat #${i + 1}`,
                `Preencha Nome Completo e WhatsApp com DDD do Hóspede 1 no Flat #${i + 1}, ou clique em "Informar depois" para cadastrar após o pagamento.`
              )
              return
            }
          }
        }
      }
      if (isSeparateRequester) {
        if (!requesterName.trim()) {
          reportValidationFailure(
            "requesterName",
            "funnel-requester-name",
            "Nome do solicitante obrigatório",
            "Por favor, informe o nome do solicitante ou responsável pela reserva."
          )
          return
        }
        const cleanReqPhone = requesterPhone.replace(/\D/g, "")
        const isIntlReqPhone = requesterPhone.trim().startsWith("+") && !cleanReqPhone.startsWith("55")
        if (!requesterPhone.trim() || cleanReqPhone.length < (isIntlReqPhone ? 8 : 10)) {
          reportValidationFailure(
            "requesterPhone",
            "funnel-requester-phone",
            "WhatsApp do solicitante inválido",
            "Por favor, informe um WhatsApp/telefone válido do solicitante com DDD (ou DDI internacional com +)."
          )
          return
        }
        if (!requesterEmail.trim() || !requesterEmail.includes("@") || !requesterEmail.includes(".")) {
          reportValidationFailure(
            "requesterEmail",
            "funnel-requester-email",
            "E-mail do solicitante inválido",
            "Por favor, informe um e-mail válido do solicitante para envio do voucher e do link de cadastro do hóspede."
          )
          return
        }
        const rawOptionalGuestDoc = guestDocument.trim()
        if (!(rooms.length >= 2 && isSeparateRequester) && rawOptionalGuestDoc && !isPlausibleCpfOrPassport(rawOptionalGuestDoc)) {
          reportValidationFailure(
            "guestDocument",
            "funnel-guest-doc",
            "Documento do hóspede inválido",
            "O CPF ou Passaporte do hóspede informado parece inválido. Corrija-o ou deixe em branco para preencher posteriormente pelo link."
          )
          return
        }
        setInvalidField(null)
        setStepValidationError(null)
        sendFunnelTelemetry(3, "identificacao_lead", "em_andamento")
        trackGenerateLead({
          name: requesterName.trim(),
          email: requesterEmail.trim(),
          phone: requesterPhone.trim(),
          isWorkTrip,
          value: pixTotalAmount,
        })
        setCurrentStep(3)
        return
      }

      if (!guestName.trim()) {
        reportValidationFailure(
          "guestName",
          "funnel-guest-name",
          "Nome completo obrigatório",
          "Por favor, informe seu nome completo."
        )
        return
      }
      const cleanFunnelPhone = guestPhone.replace(/\D/g, "")
      const isIntlFunnelPhone = guestPhone.trim().startsWith("+") && !cleanFunnelPhone.startsWith("55")
      if (!guestPhone.trim() || cleanFunnelPhone.length < (isIntlFunnelPhone ? 8 : 10)) {
        reportValidationFailure(
          "guestPhone",
          "funnel-guest-phone",
          "WhatsApp inválido",
          "Por favor, informe um WhatsApp válido com DDD (ou DDI internacional com +)."
        )
        return
      }
      if (!guestEmail.trim() || !guestEmail.includes("@") || !guestEmail.includes(".")) {
        reportValidationFailure(
          "guestEmail",
          "funnel-guest-email",
          "E-mail inválido",
          "Por favor, informe um e-mail válido para envio do voucher."
        )
        return
      }
      const rawFunnelDoc = guestDocument.trim()
      const isFunnelDocValid = isPlausibleCpfOrPassport(rawFunnelDoc)
      if (!rawFunnelDoc || !isFunnelDocValid) {
        reportValidationFailure(
          "guestDocument",
          "funnel-guest-doc",
          "CPF ou Passaporte inválido",
          "Por favor, informe um CPF válido (11 dígitos) ou número de Passaporte válido para registro da reserva."
        )
        return
      }

      const resolvedFunnelDocType = /[a-zA-Z]/.test(rawFunnelDoc) ? "Passaporte" : "CPF"

      // Sincroniza dados (incluindo documento anexado) com o cache local e conta no servidor para nunca mais pedir novamente
      try {
        const currentProf = getCachedProfile() || {}
        saveSessionLocally({
          ...currentProf,
          id: currentProf.id || guestAccount?.id || guestEmail.trim(),
          name: guestName.trim(),
          email: guestEmail.trim(),
          phone: guestPhone.trim(),
          docType: resolvedFunnelDocType,
          document: guestDocument.trim(),
          address: guestAddress.trim(),
          city: guestCity.trim(),
          state: guestState.trim(),
          cep: guestCep.trim(),
          docPhotoUrl: docFileBase64 || currentProf.docPhotoUrl || null
        })
      } catch {}

      if (cleanFunnelPhone.length >= (isIntlFunnelPhone ? 8 : 10) || isFunnelDocValid) {
        updateAccountProfile({
          name: guestName.trim(),
          phone: guestPhone.trim(),
          docType: resolvedFunnelDocType,
          document: guestDocument.trim(),
          address: guestAddress.trim(),
          city: guestCity.trim(),
          state: guestState.trim(),
          cep: guestCep.trim(),
          docPhotoUrl: docFileBase64 || undefined,
          ...(hasVehicle && vehiclePlate
            ? {
                vehicle: {
                  ...(guestAccount?.vehicle || {}),
                  plate: vehiclePlate.toUpperCase().trim(),
                  model: vehicleModel.trim()
                }
              }
            : {}),
          ...(isWorkTrip && companyCnpj
            ? {
                companyData: {
                  ...(guestAccount?.companyData || {}),
                  cnpj: companyCnpj.trim(),
                  companyName: companyName.trim(),
                  ...(companyEmail.trim() ? { companyEmail: companyEmail.trim() } : {}),
                  ...(companyPhone.trim() ? { companyPhone: companyPhone.trim() } : {})
                }
              }
            : {})
        }).then(res => {
          if (res?.success && res.user) {
            saveSessionLocally(res.user)
          }
        }).catch(() => {})
      }

      // Registra o lead imediatamente no backend como carrinho ativo
      sendFunnelTelemetry(3, "identificacao_lead", "em_andamento")
      trackGenerateLead({
        name: guestName.trim(),
        email: guestEmail.trim(),
        phone: guestPhone.trim(),
        isWorkTrip,
        value: pixTotalAmount,
      })
      setCurrentStep(3)
    }
  }

  // Finalizar Reserva no Passo 4
  const handleConfirmReservation = async () => {
    setIsProcessing(true)
    try {
      const resolvedRequesterType = isSeparateRequester
        ? (isWorkTrip && companyName.trim() ? "company" : "other_person")
        : "guest"

      const enrichedRoomsForPayload = rooms.map((rm, idx) => {
        const effIn = rm.customDates && rm.checkinDate ? rm.checkinDate : checkin
        const effOut = rm.customDates && rm.checkoutDate ? rm.checkoutDate : checkout
        const effPlan = rm.ratePlan || ratePlan
        const reqStaysInFlat1 =
          idx === 0 &&
          (rm.requesterIsGuest1 !== undefined ? Boolean(rm.requesterIsGuest1) : !isSeparateRequester)
        const informLater =
          rooms.length >= 2
            ? Boolean(rm.informGuestsLater ?? (!reqStaysInFlat1 && !rm.guest1?.name))
            : Boolean(rm.informGuestsLater)
        return {
          ...rm,
          checkinDate: effIn,
          checkoutDate: effOut,
          ratePlan: effPlan,
          includeBreakfast: effPlan === "with_breakfast",
          requesterIsGuest1: reqStaysInFlat1,
          informGuestsLater: informLater,
          guest1: reqStaysInFlat1
            ? {
                name: (isSeparateRequester ? requesterName : guestName).trim(),
                phone: (isSeparateRequester ? requesterPhone : guestPhone).trim(),
                email: (isSeparateRequester ? requesterEmail : guestEmail).trim(),
                document: (isSeparateRequester ? requesterDocument : guestDocument).trim(),
                informLater: false
              }
            : rm.guest1 || undefined,
          guest2: rm.adults >= 2 ? (rm.guest2 || { informLater: Boolean(rm.guest2InformLater ?? true) }) : undefined,
          guest2InformLater: rm.adults >= 2 ? Boolean(rm.guest2InformLater ?? !rm.guest2?.name) : false,
          vehicle: rm.hasVehicle && rm.vehiclePlate
            ? { plate: rm.vehiclePlate.toUpperCase().trim(), model: (rm.vehicleModel || "").trim() }
            : (idx === 0 && hasVehicle && vehiclePlate ? { plate: vehiclePlate.toUpperCase().trim(), model: vehicleModel.trim() } : null)
        }
      })

      const solNamePkg = (isSeparateRequester ? requesterName : guestName).trim()
      const solPhonePkg = (isSeparateRequester ? requesterPhone : guestPhone).trim()
      const solEmailPkg = (isSeparateRequester ? requesterEmail : guestEmail).trim()
      const solDocPkg = (isSeparateRequester ? requesterDocument : guestDocument).trim()

      const payload = {
        sessionId,
        requesterType: rooms.length >= 2 && !enrichedRoomsForPayload[0]?.requesterIsGuest1
          ? (isWorkTrip && companyName.trim() ? "company" : "other_person")
          : resolvedRequesterType,
        deferDocToPreCheckin: !docFileBase64,
        attribution: getStoredAttribution(),
        ...(isSeparateRequester || rooms.length >= 2
          ? {
              requesterName: solNamePkg,
              requesterPhone: solPhonePkg,
              requesterEmail: solEmailPkg,
              requesterDocument: solDocPkg,
              requesterInfo: {
                type: resolvedRequesterType,
                name: solNamePkg,
                phone: solPhonePkg,
                whatsapp: solPhonePkg,
                email: solEmailPkg,
                document: solDocPkg
              }
            }
          : {}),
        guestName: guestName.trim(),
        guestPhone: guestPhone.trim(),
        guestEmail: guestEmail.trim(),
        guestDocument: guestDocument.trim(),
        guestDocType: /[a-zA-Z]/.test(guestDocument.trim()) ? "Passaporte" : "CPF",
        guestAddress: guestAddress.trim(),
        guestCity: guestCity.trim(),
        guestState: guestState.trim(),
        guestCep: guestCep.trim(),
        guestDocumentFile: docFileBase64 || "",
        docPhotoBase64: docFileBase64 || "",
        hasMinor: Boolean(aiInspectionResult?.isMinor),
        minorAge: aiInspectionResult?.calculatedAge || null,
        isCamposResident: Boolean(aiInspectionResult?.isCamposResident),
        riskAttentionAlert: Boolean(aiInspectionResult?.isCamposResident),
        riskAttentionReason: aiInspectionResult?.isCamposResident ? "Radar Operacional: Hóspede com documento ou endereço de Campos dos Goytacazes/RJ" : "",
        checkinDate: checkin,
        checkoutDate: checkout,
        numGuests: totalGuestsCount,
        flatsCount: rooms.length,
        rooms: enrichedRoomsForPayload,
        ratePlan,
        includeBreakfast: ratePlan === "with_breakfast",
        bedType: rooms.some(r => r.bedType === "twin") ? "twin" : "queen",
        twinBeds: rooms.some(r => r.bedType === "twin"),
        twinFee,
        extraBedFee,
        dailyRate: selectedDailyRate,
        cleaningFee,
        earlyCheckin: false,
        lateCheckout,
        lateCheckoutTime: lateCheckout ? lateCheckoutTime : null,
        earlyCheckinFee: 0,
        lateCheckoutFee,
        hasPet: bringingPet,
        petCount: bringingPet ? petCount : 0,
        petFee,
        paymentMethod,
        totalAmount,
        pixTotalAmount,
        cardTotalAmount: baseTotalAmount,
        baseTotalAmount,
        pixDiscountPercent,
        pixDiscountAmount: paymentMethod === "pix" ? pixDiscountAmount : 0,
        discountAmount: currentTotalDiscount,
        isWorkTrip,
        companyData: isWorkTrip
          ? {
              ...(guestAccount?.companyData || {}),
              cnpj: companyCnpj,
              companyName,
              companyEmail: companyEmail || (isSeparateRequester ? requesterEmail.trim() : "") || guestAccount?.companyData?.companyEmail || "",
              companyPhone: companyPhone || (isSeparateRequester ? requesterPhone.trim() : "") || guestAccount?.companyData?.companyPhone || ""
            }
          : null,
        vehicle: hasVehicle
          ? {
              ...(guestAccount?.vehicle || {}),
              plate: vehiclePlate,
              model: vehicleModel
            }
          : null
      }

      const res = await fetch("/api/reservations/direct-booking", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      })

      const data = await res.json()
      if (res.ok && data.reservation) {
        const createdResCode = String(data.reservation.code || data.reservation.reservationCode || "")
        setConfirmedReservation({
          ...data.reservation,
          ...(data.packageSummary ? { packageSummary: data.packageSummary } : {}),
        })
        if (paymentMethod === "pix" && data.pixData) {
          setPixData(data.pixData)
        }
        if (data.initPoint) {
          setMpInitPoint(data.initPoint)
        }
        trackAddPaymentInfo({
          reservationCode: createdResCode,
          paymentMethod,
          value: totalAmount,
          nights,
          roomsCount: rooms.length,
        })
        sendFunnelTelemetry(5, "reserva_confirmada", "concluido")
        try {
          localStorage.removeItem(FUNNEL_DRAFT_STORAGE_KEY)
          resetSessionTrackingId()
        } catch {}
        setCurrentStep(4)
        if (onSuccessBooking) onSuccessBooking(data.reservation)
      } else if (res.status === 403 && data?.code === "GUEST_MINIBAR_RESTRICTION" && data?.restriction) {
        setMinibarRestrictionBlock(data.restriction)
      } else {
        toast({
          variant: "destructive",
          title: "Não foi possível concluir a reserva",
          description: data.error || "Erro ao processar sua reserva.",
        })
      }
    } catch {
      toast({
        variant: "destructive",
        title: "Falha de conexão",
        description: "Erro ao conectar ao servidor. Tente novamente em instantes.",
      })
    } finally {
      setIsProcessing(false)
    }
  }

  // Complementação cadastral pós-pagamento na Etapa 4
  const handleSavePostPaymentRegistration = async () => {
    if (!guestAddress.trim()) {
      toast({
        variant: "destructive",
        title: "Endereço obrigatório",
        description: "Por favor, informe seu endereço residencial completo.",
      })
      return
    }
    setIsSavingPostRegistration(true)
    try {
      const resCode = confirmedReservation?.code || confirmedReservation?.reservationCode || confirmedReservation?.id
      if (resCode) {
        await fetch(`/api/pms/reservations/${encodeURIComponent(resCode)}/guest-data`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: guestName.trim(),
            phone: guestPhone.trim(),
            email: guestEmail.trim(),
            document: guestDocument.trim(),
            address: guestAddress.trim(),
            city: guestCity.trim(),
            state: guestState.trim(),
            cep: guestCep.trim()
          })
        })
      }

      await updateAccountProfile({
        name: guestName.trim(),
        phone: guestPhone.trim(),
        document: guestDocument.trim(),
        address: guestAddress.trim(),
        city: guestCity.trim(),
        state: guestState.trim(),
        cep: guestCep.trim()
      })

      setPostRegistrationSaved(true)
      if (confirmedReservation) {
        confirmedReservation.guestAddress = guestAddress.trim()
        confirmedReservation.guestCity = guestCity.trim()
        confirmedReservation.guestState = guestState.trim()
        confirmedReservation.guestCep = guestCep.trim()
      }
    } catch {
      toast({
        variant: "destructive",
        title: "Aviso ao salvar endereço",
        description: "Erro ao salvar dados cadastrais no servidor. Seus dados básicos continuam válidos.",
      })
    } finally {
      setIsSavingPostRegistration(false)
    }
  }

  const whatsappNumber = siteConfig?.branding?.whatsapp || "5522997124021"
  const activeStepLabel = FUNNEL_STEPS.find((s) => s.step === currentStep)?.label
  const handleOpenFunnelConcierge = (placement: "funnel_step_helper" | "funnel_exit_intent" | "footer_contact") => {
    openSmartWhatsAppConcierge({
      whatsappNumber,
      placement,
      pagePath: pagePath || (typeof window !== "undefined" ? window.location.pathname : "/"),
      pageLabel,
      checkinDate: checkin,
      checkoutDate: checkout,
      nights,
      adultsCount: totalGuestsCount,
      roomsCount: rooms.length,
      bedType: rooms.some((r) => r.bedType === "twin") ? "twin" : "queen",
      ratePlan,
      pixTotalAmount: activeAvailability ? pixTotalAmount : undefined,
      funnelStep: currentStep,
      funnelStepLabel: activeStepLabel,
      isWorkTrip,
    })
  }
  const whatsappUrl = buildSmartConciergeUrl({
    whatsappNumber,
    placement: "footer_contact",
    pagePath: pagePath || (typeof window !== "undefined" ? window.location.pathname : "/"),
    pageLabel,
    checkinDate: checkin,
    checkoutDate: checkout,
    nights,
    adultsCount: totalGuestsCount,
    roomsCount: rooms.length,
    bedType: rooms.some((r) => r.bedType === "twin") ? "twin" : "queen",
    ratePlan,
    pixTotalAmount: activeAvailability ? pixTotalAmount : undefined,
    isWorkTrip,
  })

  return (
    <>
    <Dialog open={open} onOpenChange={(isOpen) => {
      if (!isOpen) handleCloseModal();
      else onOpenChange(true);
    }}>
      <DialogContent className="sm:max-w-2xl max-w-[96vw] w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-4 sm:p-7 shadow-2xl max-h-[92vh] overflow-y-auto">
        <FunnelDialogHeader currentStep={currentStep} />

        {/* ── ETAPA 1: PERSONALIZAÇÃO & EXTRAS ────────────────────────────── */}
        {currentStep === 1 && (
          <div className="space-y-4 py-2 animate-in fade-in">
            {/* Banner de Disponibilidade em Tempo Real (Escassez, Indisponibilidade ou Confirmação Imediata) */}
            {modalStockIssue ? (
              <div
                id="funnel-stock-status"
                role="alert"
                aria-live="assertive"
                className="p-3 bg-rose-50 dark:bg-rose-950/40 border border-rose-300 dark:border-rose-800 rounded-2xl flex items-start gap-2.5 text-xs text-rose-900 dark:text-rose-200 font-semibold shadow-2xs"
              >
                <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" aria-hidden="true" />
                <span>
                  {modalStockIssue.available === 0
                    ? `Sem flats disponíveis de ${formatDisplayDate(modalStockIssue.checkinDate)} a ${formatDisplayDate(modalStockIssue.checkoutDate)}. Ajuste as datas para continuar.`
                    : `Para ${formatDisplayDate(modalStockIssue.checkinDate)} a ${formatDisplayDate(modalStockIssue.checkoutDate)}, restam apenas ${modalStockIssue.available} ${modalStockIssue.available === 1 ? "flat disponível" : "flats disponíveis"} (você selecionou ${modalStockIssue.requested}). Remova um flat ou ajuste as datas.`}
                </span>
              </div>
            ) : showUrgencyBanner ? (
              <div
                id="funnel-stock-status"
                role="status"
                aria-live="polite"
                className="p-3 bg-[#0F3D4C]/[0.05] border border-[#C5A059]/40 rounded-2xl flex items-center justify-between gap-2 text-xs shadow-2xs"
              >
                <div className="flex items-center gap-2 text-[#091E26] dark:text-slate-200 font-semibold">
                  <Flame className="w-4 h-4 text-[#C5A059] shrink-0" aria-hidden="true" />
                  <span>
                    Disponível! Alta procura para essas datas — {minAvailable === 1 ? "resta apenas 1 unidade" : `restam ${minAvailable} unidades`} no Soho Residence.
                  </span>
                </div>
                <Badge className="bg-[#091E26] text-[#E5C98B] border border-[#C5A059]/40 font-bold text-[10px] shrink-0">
                  Desconto no PIX
                </Badge>
              </div>
            ) : activeAvailability?.available === true ? (
              <div
                id="funnel-stock-status"
                role="status"
                aria-live="polite"
                className="p-3 bg-emerald-50/90 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/80 rounded-2xl flex items-center justify-between gap-2 text-xs shadow-2xs"
              >
                <div className="flex items-center gap-2 text-emerald-900 dark:text-emerald-200 font-semibold">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
                  <span>
                    {rooms.length > 1
                      ? `${rooms.length} flats disponíveis para suas datas! Confirmação imediata online.`
                      : "Disponibilidade confirmada para suas datas! Confirmação imediata online."}
                  </span>
                </div>
                <Badge className="bg-[#091E26] text-[#E5C98B] border border-[#C5A059]/40 font-bold text-[10px] shrink-0">
                  -5% OFF PIX
                </Badge>
              </div>
            ) : null}

            {/* ── Card Resumo da Hospedagem: Datas & Tarifa ── */}
            <FunnelStaySummaryCard
              checkin={checkin}
              checkout={checkout}
              nights={nights}
              ratePlan={ratePlan}
              selectedDailyRate={selectedDailyRate}
              otaSelectedDailyRate={otaSelectedDailyRate}
              onToggleRatePlan={handleToggleRatePlan}
              canToggleRatePlan={canToggleRatePlanFunnel}
              planRestrictionNote={
                isWithBreakfastClosedFunnel
                  ? "Com Café indisponível nestas datas"
                  : isRoomOnlyClosedFunnel
                    ? "Sem Café indisponível nestas datas"
                    : null
              }
            />

            {/* Configuração de Camas & Lotação por Flat */}
            <FunnelRoomConfigList
              rooms={rooms}
              defaultCheckin={checkin}
              defaultCheckout={checkout}
              minDate={todayFunnelIso}
              ratePlan={ratePlan}
              occupancySecondGuestDiff={breakfastSurchargePerGuest}
              twinFeeUnit={twinFeeUnit}
              twinFeeType={siteConfig?.bedConfig?.twinFeeType || "per_stay"}
              otaTwinFeeUnit={otaTwinFeeUnit}
              extraBedFeeUnit={extraBedFeeUnit}
              extraBedFeeType={siteConfig?.extraBedConfig?.feeType || "per_stay"}
              otaExtraBedFeeUnit={otaExtraBedFeeUnit}
              showTwinOption={showTwinOption}
              allowTwinBeds={isTwinAvailable}
              twinDisabledReason={twinDisabledReason}
              allowThirdGuest={allowThirdGuest}
              withBreakfastClosed={isWithBreakfastClosedFunnel}
              roomOnlyClosed={isRoomOnlyClosedFunnel}
              addRoom={stableAddRoom}
              removeRoom={stableRemoveRoom}
              updateRoom={stableUpdateRoom}
            />

            {/* Up-sell Exclusivo de Domingo: Late Check-out com Tarifação Inteligente */}
            {isSundayCheckout && (
              <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                <Label className="text-xs font-bold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-[#C5A059]" />
                  <span>Adicional de Domingo:</span>
                </Label>

                <div className="grid grid-cols-1 gap-2.5">
                  {/* Late Check-out Especial no Domingo */}
                  <div
                    onClick={() => {
                      if (!lateCheckout) {
                        setLateCheckout(true)
                      }
                    }}
                    className={`p-3.5 rounded-2xl border-2 transition-all flex flex-col gap-3 ${
                      lateCheckout
                        ? "border-[#0F3D4C] bg-[#0F3D4C]/[0.04] text-slate-900 dark:text-slate-100 ring-2 ring-[#C5A059]/30 shadow-xs"
                        : "border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 cursor-pointer hover:border-slate-300"
                    }`}
                  >
                    <div className="flex items-start gap-2.5">
                      <input
                        type="checkbox"
                        checked={lateCheckout}
                        onChange={(e) => {
                          e.stopPropagation()
                          setLateCheckout(!lateCheckout)
                        }}
                        className="mt-1 rounded text-[#0F3D4C] accent-[#0F3D4C] focus:ring-[#0F3D4C] cursor-pointer"
                      />
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-1 flex-wrap">
                          <span className="font-bold text-xs flex items-center gap-1.5 text-slate-900 dark:text-slate-100">
                            <Clock className="w-3.5 h-3.5 text-[#0F3D4C]" />
                            <span>Late Check-out no Domingo</span>
                          </span>
                          <Badge className="bg-[#091E26] text-[#E5C98B] border border-[#C5A059]/40 text-[10px] px-2 py-0.5">
                            {lateCheckout
                              ? (lateCheckoutTier.isFree
                                  ? "Cortesia (R$ 0)"
                                  : (lateCheckoutTier.isDailyRate
                                      ? `+ R$ ${lateCheckoutFee} (1 diária)`
                                      : `+ R$ ${lateCheckoutFee}`))
                              : "+ R$ 50"
                            }
                          </Badge>
                        </div>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 leading-tight">
                          {lateCheckout
                            ? "Escolha abaixo o horário que deseja desocupar o flat:"
                            : "Estenda sua saída no domingo além das 12h."
                          }
                        </p>
                      </div>
                    </div>

                    {/* Sub-painel com horário pretendido de saída revelado ao selecionar */}
                    {lateCheckout && (
                      <div
                        onClick={(e) => e.stopPropagation()}
                        className="pt-2 border-t border-slate-200/80 dark:border-slate-700 space-y-2.5 animate-in fade-in-50 duration-200"
                      >
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                          <Label className="text-[11px] font-bold text-slate-800 dark:text-slate-200">
                            Horário de saída:
                          </Label>

                          <div className="flex items-center gap-2">
                            <select
                              value={lateCheckoutTime}
                              onChange={(e) => setLateCheckoutTime(e.target.value)}
                              className="min-h-[44px] sm:h-8 text-base sm:text-xs font-semibold bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl px-2.5 py-0 text-slate-800 dark:text-slate-100 shadow-xs focus:ring-1 focus:ring-[#0F3D4C] outline-none"
                            >
                              <optgroup label="Cortesia CorpFlats (Gratuito)">
                                <option value="12:30">Até 12:30 — Cortesia (R$ 0)</option>
                                <option value="13:00">Até 13:00 — Cortesia (R$ 0)</option>
                              </optgroup>
                              <optgroup label="Saída até 18:00 (R$ 50 por flat)">
                                <option value="14:00">Até 14:00 — + R$ 50</option>
                                <option value="15:00">Até 15:00 — + R$ 50</option>
                                <option value="16:00">Até 16:00 — + R$ 50</option>
                                <option value="17:00">Até 17:00 — + R$ 50</option>
                                <option value="18:00">Até 18:00 — + R$ 50 (Recomendado)</option>
                              </optgroup>
                              <optgroup label="Após 18:00 (+ 1 diária)">
                                <option value="19:00">Até 19:00 — +1 diária (R$ {selectedDailyRate})</option>
                                <option value="20:00">Até 20:00 — +1 diária (R$ {selectedDailyRate})</option>
                                <option value="21:00">Até 21:00 — +1 diária (R$ {selectedDailyRate})</option>
                                <option value="22:00">Até 22:00 — +1 diária (R$ {selectedDailyRate})</option>
                              </optgroup>
                            </select>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* Módulo Pet Friendly */}
            {siteConfig?.petPolicy?.enabled !== false && (
            <div className="p-3.5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <Heart className="w-4 h-4 text-[#0F3D4C] shrink-0" />
                  <div className="min-w-0">
                    <span className="text-xs font-bold text-slate-900 dark:text-slate-100 block">Vai viajar com cachorro de pequeno porte?</span>
                    <span className="text-[10px] text-slate-500">
                      Taxa pet:{" "}
                      {otaPetFeePerUnit > petFeePerUnit && (
                        <span className="line-through text-slate-400 mr-1" title="Valor no Booking e Airbnb">
                          R$ {formatBrl(otaPetFeePerUnit)}
                        </span>
                      )}
                      <strong className="text-slate-700 dark:text-slate-300">R$ {formatBrl(petFeePerUnit)}/cachorro</strong> ({siteConfig?.petPolicy?.feeType === "per_night" ? "por diária" : "por estadia"} • até 10kg, máx. {maxAllowedPets})
                    </span>
                  </div>
                </div>

                <div className="flex gap-1.5 shrink-0">
                  <Button
                    type="button"
                    size="sm"
                    variant={bringingPet ? "default" : "outline"}
                    onClick={() => setBringingPet(true)}
                    className={`h-7 text-xs font-bold rounded-xl px-3 ${bringingPet ? "bg-[#0F3D4C] hover:bg-[#091E26] text-white" : ""}`}
                  >
                    Sim
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant={!bringingPet ? "default" : "outline"}
                    onClick={() => { setBringingPet(false); setPetRulesAccepted(false); }}
                    className={`h-7 text-xs font-bold rounded-xl px-3 ${!bringingPet ? "bg-[#0F3D4C] hover:bg-[#091E26] text-white" : ""}`}
                  >
                    Não
                  </Button>
                </div>
              </div>

              {bringingPet && (
                <div className="pt-2 border-t border-slate-200 dark:border-slate-700 space-y-3 text-xs animate-in fade-in">
                  <div className="flex items-center justify-between">
                    <div>
                      <span className="text-slate-700 dark:text-slate-200 font-bold block">
                        Quantidade de Cachorros (Até 10kg):
                      </span>
                      <span className="text-[10px] text-slate-500">
                        {siteConfig?.petPolicy?.allowedSpecies || "Apenas cachorros de porte pequeno (até 10kg)"}
                      </span>
                    </div>
                    <div className="flex gap-1.5">
                      {Array.from({ length: maxAllowedPets }, (_, idx) => idx + 1).map(n => (
                        <Button
                          key={n}
                          type="button"
                          size="sm"
                          variant={petCount === n ? "default" : "outline"}
                          onClick={() => setPetCount(n)}
                          className={`h-6 w-7 text-xs font-bold rounded-lg ${petCount === n ? "bg-[#0F3D4C] hover:bg-[#091E26] text-white" : ""}`}
                        >
                          {n}
                        </Button>
                      ))}
                    </div>
                  </div>

                  {/* Regulamento Pet */}
                  <div className="p-3.5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 space-y-2 text-[11px] text-slate-700 dark:text-slate-300 leading-relaxed shadow-2xs">
                    <div className="font-bold flex items-center gap-1.5 text-xs text-slate-900 dark:text-slate-100">
                      <span>Regulamento de Hospedagem Pet (Edifício Soho)</span>
                    </div>
                    <div className="whitespace-pre-line text-[10.5px] leading-relaxed text-slate-600 dark:text-slate-400 max-h-40 overflow-y-auto pr-1">
                      {siteConfig?.petPolicy?.rules || `• Exclusivo para cachorros de pequeno porte (até 10 kg), máximo de 2 por flat. Outros animais não são permitidos.
• Taxa de higienização de R$ 40 por cachorro por estadia.
• Nas áreas comuns, transporte obrigatório no colo ou bolsa/caixa.
• Uso exclusivo do elevador de serviço ao transitar com o pet.
• Proibido deixar o animal sozinho no flat por longos períodos.
• O titular responde por eventuais danos ao enxoval ou mobiliário.`}
                    </div>
                  </div>

                  <label
                    htmlFor="funnel-pet-rules-checkbox"
                    className={`flex items-start gap-2 text-[11px] font-semibold cursor-pointer p-2 rounded-xl transition-colors ${
                      invalidField === "petRules"
                        ? "bg-red-50 dark:bg-red-950/40 border border-red-300 dark:border-red-800 text-red-800 dark:text-red-200"
                        : "text-slate-700 dark:text-slate-300 pt-0.5"
                    }`}
                  >
                    <input
                      id="funnel-pet-rules-checkbox"
                      ref={petRulesCheckboxRef}
                      type="checkbox"
                      checked={petRulesAccepted}
                      aria-invalid={invalidField === "petRules" ? "true" : undefined}
                      aria-describedby={invalidField === "petRules" ? "funnel-pet-rules-error" : undefined}
                      onChange={e => {
                        setPetRulesAccepted(e.target.checked)
                        if (e.target.checked) clearFieldValidation("petRules")
                      }}
                      className="rounded text-[#0F3D4C] accent-[#0F3D4C] mt-0.5"
                    />
                    <span>
                      Li e concordo com as regras de convivência pet e taxa de higienização (+ R$ {formatBrl(petFee)}).
                    </span>
                  </label>
                  {invalidField === "petRules" && stepValidationError && (
                    <p id="funnel-pet-rules-error" role="alert" className="text-[11px] font-semibold text-red-600 dark:text-red-400">
                      {stepValidationError}
                    </p>
                  )}
                </div>
              )}
            </div>
            )}

            {/* Navegação */}
            <div className="flex flex-col-reverse sm:flex-row justify-between items-stretch sm:items-center gap-2 pt-2">
              <Button
                variant="outline"
                onClick={handleCloseModal}
                className="text-xs font-bold rounded-xl min-h-[44px] sm:h-10 px-4 w-full sm:w-auto"
              >
                <ArrowLeft className="w-3.5 h-3.5 mr-1 shrink-0" />
                Voltar ao site
              </Button>

              <Button
                onClick={handleNextStep}
                aria-disabled={Boolean(modalStockIssue) || undefined}
                aria-describedby={modalStockIssue ? "funnel-stock-status" : undefined}
                className={`bg-[#0F3D4C] text-white border border-[#C5A059]/40 font-black text-xs h-auto min-h-[44px] sm:min-h-10 py-2.5 px-6 rounded-xl shadow-md gap-1.5 w-full sm:w-auto whitespace-normal leading-tight text-center ${
                  modalStockIssue ? "opacity-55 cursor-not-allowed" : "hover:bg-[#091E26]"
                }`}
              >
                <span>Avançar para Seus Dados</span>
                <ArrowRight className="w-4 h-4 shrink-0 text-[#E5C98B]" />
              </Button>
            </div>

            <div className="pt-1 text-center">
              <button
                type="button"
                onClick={() => handleOpenFunnelConcierge("funnel_step_helper")}
                className="inline-flex items-center justify-center gap-1.5 text-[11px] font-semibold text-slate-500 hover:text-[#0F3D4C] dark:text-slate-400 dark:hover:text-[#E5C98B] py-1.5 px-2.5 rounded-lg transition-colors"
              >
                <MessageCircle className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                <span>Dúvida rápida sobre camas, café ou regras pet? Falar com Concierge 24h</span>
              </button>
            </div>
          </div>
        )}

        {/* ── ETAPA 2: IDENTIFICAÇÃO & CAPTURA DE LEAD ────────────────────── */}
        {currentStep === 2 && (
          <div className="space-y-4 py-2 animate-in fade-in">
            {/* Banner de Identificação / Login */}
            {guestAccount || guestEmail ? (
              <div className="p-3 bg-[#0F3D4C]/[0.05] border border-[#C5A059]/40 rounded-2xl flex items-center justify-between gap-3 text-xs shadow-2xs">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-8 h-8 rounded-xl bg-[#091E26] text-[#C5A059] border border-[#C5A059]/40 flex items-center justify-center font-bold shrink-0">
                    <CheckCircle2 className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <span className="font-bold text-slate-900 dark:text-slate-100 flex flex-wrap items-center gap-1.5">
                      <span>Conectado como {guestAccount?.name || guestName || "Hóspede"}</span>
                      <Badge className="bg-[#0F3D4C] text-white text-[9px] py-0 px-1.5 font-bold shrink-0">
                        ✓ Verificado
                      </Badge>
                    </span>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400 break-all block">
                      {guestAccount?.email || guestEmail}
                    </span>
                  </div>
                </div>
              </div>
            ) : (
              <div className="p-3 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs shadow-2xs">
                <div className="flex items-center gap-2">
                  <User className="w-4 h-4 text-[#0F3D4C] shrink-0" />
                  <div>
                    <span className="font-bold text-slate-900 dark:text-slate-100 block">Já possui cadastro?</span>
                    <span className="text-[11px] text-slate-500">Conecte sua conta para preencher seus dados automaticamente.</span>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={handleGoogleLoginInFunnel}
                    className="bg-white hover:bg-slate-50 text-slate-800 font-bold text-xs h-7 px-2.5 rounded-xl border-slate-300 shadow-xs flex items-center gap-1.5"
                  >
                    <svg className="w-3.5 h-3.5" viewBox="0 0 24 24">
                      <path fill="#4285F4" d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"/>
                      <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.1-6.72-4.93H1.25v3.15C3.26 21.36 7.34 24 12 24Z"/>
                      <path fill="#FBBC05" d="M5.28 14.27c-.25-.72-.38-1.49-.38-2.27s.14-1.55.38-2.27V6.58H1.25C.45 8.18 0 9.98 0 12s.45 3.82 1.25 5.42l4.03-3.15Z"/>
                      <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.34 0 3.26 2.64 1.25 6.58l4.03 3.15c.95-2.83 3.6-4.98 6.72-4.98Z"/>
                    </svg>
                    <span>Google</span>
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    onClick={onOpenAuthModal}
                    className="bg-[#0F3D4C] hover:bg-[#091E26] text-white font-bold text-xs h-7 px-3 rounded-xl shrink-0"
                  >
                    Entrar
                  </Button>
                </div>
              </div>
            )}

            {/* Seletor Semântico: Para quem é a hospedagem? */}
            {stepValidationError && (
              <div
                role="alert"
                aria-live="assertive"
                className="p-3 rounded-2xl border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/40 text-red-800 dark:text-red-200 text-xs font-semibold flex items-start gap-2"
              >
                <AlertTriangle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
                <span>{stepValidationError}</span>
              </div>
            )}

            <fieldset className="p-3 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 space-y-2">
              <legend className="text-xs font-bold text-slate-900 dark:text-slate-100 px-1">
                Para quem é a hospedagem?
              </legend>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <label
                  htmlFor="funnel-req-guest"
                  className={`p-2.5 rounded-xl border-2 cursor-pointer flex items-start gap-2.5 transition-all text-left ${
                    !isSeparateRequester
                      ? "border-[#0F3D4C] bg-white dark:bg-slate-900 ring-1 ring-[#C5A059]/30 shadow-2xs"
                      : "border-slate-200 dark:border-slate-700 bg-white/70 dark:bg-slate-900/50 hover:border-slate-300"
                  }`}
                >
                  <input
                    id="funnel-req-guest"
                    type="radio"
                    name="requesterType"
                    value="guest"
                    checked={!isSeparateRequester}
                    onChange={() => handleSelectRequesterMode("guest")}
                    className="mt-0.5 accent-[#0F3D4C] shrink-0"
                  />
                  <span className="min-w-0">
                    <span className="text-xs font-bold text-slate-900 dark:text-slate-100 block">
                      Para mim (Sou o Hóspede)
                    </span>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400 block leading-snug">
                      Vou me hospedar pessoalmente.
                    </span>
                  </span>
                </label>

                <label
                  htmlFor="funnel-req-other"
                  className={`p-2.5 rounded-xl border-2 cursor-pointer flex items-start gap-2.5 transition-all text-left ${
                    isSeparateRequester
                      ? "border-[#0F3D4C] bg-white dark:bg-slate-900 ring-1 ring-[#C5A059]/30 shadow-2xs"
                      : "border-slate-200 dark:border-slate-700 bg-white/70 dark:bg-slate-900/50 hover:border-slate-300"
                  }`}
                >
                  <input
                    id="funnel-req-other"
                    type="radio"
                    name="requesterType"
                    value="other_person"
                    checked={isSeparateRequester}
                    onChange={() => handleSelectRequesterMode("other_person")}
                    className="mt-0.5 accent-[#0F3D4C] shrink-0"
                  />
                  <span className="min-w-0">
                    <span className="text-xs font-bold text-slate-900 dark:text-slate-100 block">
                      Para outra pessoa / Empresa
                    </span>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400 block leading-snug">
                      Sou solicitante; posso preencher o hóspede depois via link.
                    </span>
                  </span>
                </label>
              </div>
            </fieldset>

            {/* Bloco do Solicitante (quando quem reserva não é o próprio hóspede) */}
            {isSeparateRequester && (
              <div className="p-3.5 rounded-2xl border border-[#0F3D4C]/30 bg-[#0F3D4C]/[0.04] dark:bg-slate-800/60 space-y-3 animate-in fade-in">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="text-xs font-bold text-[#0F3D4C] dark:text-[#E5C98B] flex items-center gap-1.5">
                    <Building2 className="w-3.5 h-3.5 shrink-0" />
                    <span>Dados do Solicitante / Responsável pela Reserva</span>
                  </span>
                  <Badge variant="outline" className="text-[9px] font-bold border-[#C5A059]/60 text-[#0F3D4C] dark:text-[#E5C98B]">
                    Obrigatório
                  </Badge>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <Label htmlFor="funnel-requester-name" className="text-xs font-bold text-slate-700 dark:text-slate-300">
                      Nome do Solicitante ou Empresa <span aria-hidden="true">*</span>
                    </Label>
                    <Input
                      id="funnel-requester-name"
                      name="requesterName"
                      autoComplete="name"
                      required
                      aria-invalid={invalidField === "requesterName" ? "true" : "false"}
                      value={requesterName}
                      onChange={e => {
                        setRequesterName(e.target.value)
                        clearFieldValidation("requesterName")
                      }}
                      placeholder="Ex: Maria Oliveira / RH Empresa"
                      className="text-base sm:text-xs min-h-[44px] sm:h-9 rounded-xl bg-white dark:bg-slate-900"
                    />
                  </div>

                  <div className="space-y-1">
                    <Label htmlFor="funnel-requester-phone" className="text-xs font-bold text-slate-700 dark:text-slate-300">
                      WhatsApp / Telefone com DDD <span aria-hidden="true">*</span>
                    </Label>
                    <Input
                      id="funnel-requester-phone"
                      name="requesterPhone"
                      type="tel"
                      inputMode="tel"
                      autoComplete="tel"
                      required
                      aria-invalid={invalidField === "requesterPhone" ? "true" : "false"}
                      value={requesterPhone}
                      onChange={e => {
                        setRequesterPhone(maskPhone(e.target.value))
                        clearFieldValidation("requesterPhone")
                      }}
                      placeholder="(22) 99999-9999"
                      className="text-base sm:text-xs min-h-[44px] sm:h-9 rounded-xl bg-white dark:bg-slate-900 font-bold text-slate-900 dark:text-slate-100"
                    />
                  </div>

                  <div className="space-y-1">
                    <Label htmlFor="funnel-requester-email" className="text-xs font-bold text-slate-700 dark:text-slate-300">
                      E-mail do Solicitante <span aria-hidden="true">*</span>
                    </Label>
                    <Input
                      id="funnel-requester-email"
                      name="requesterEmail"
                      type="email"
                      autoComplete="email"
                      autoCorrect="off"
                      autoCapitalize="none"
                      spellCheck={false}
                      required
                      aria-invalid={invalidField === "requesterEmail" ? "true" : "false"}
                      value={requesterEmail}
                      onChange={e => {
                        setRequesterEmail(e.target.value)
                        clearFieldValidation("requesterEmail")
                      }}
                      placeholder="solicitante@empresa.com.br"
                      className="text-base sm:text-xs min-h-[44px] sm:h-9 rounded-xl bg-white dark:bg-slate-900"
                    />
                  </div>

                  <div className="space-y-1">
                    <Label htmlFor="funnel-requester-doc" className="text-xs font-bold text-slate-700 dark:text-slate-300">
                      <span translate="no">CPF</span> ou <span translate="no">CNPJ</span> do Solicitante (Opcional)
                    </Label>
                    <Input
                      id="funnel-requester-doc"
                      name="requesterDocument"
                      autoCorrect="off"
                      autoCapitalize="none"
                      spellCheck={false}
                      value={requesterDocument}
                      onChange={e => setRequesterDocument(maskCpf(e.target.value))}
                      placeholder="000.000.000-00"
                      className="text-base sm:text-xs min-h-[44px] sm:h-9 rounded-xl bg-white dark:bg-slate-900 font-mono"
                    />
                  </div>
                </div>

                <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-snug bg-white/80 dark:bg-slate-900/60 p-2.5 rounded-xl border border-slate-200/80 dark:border-slate-700">
                  Assim que a reserva for confirmada, enviaremos no seu <strong>E-mail</strong> e <strong>WhatsApp</strong> o link exclusivo para cadastrar ou encaminhar ao hóspede antes do check-in.
                </p>
              </div>
            )}

            {/* Formulário Principal de Dados do Hóspede (oculto em pacotes multi-flat com solicitante separado, pois os hóspedes são preenchidos por flat abaixo) */}
            {!(rooms.length >= 2 && isSeparateRequester) && (
            <div className="space-y-2.5">
              {isSeparateRequester && (
                <div className="flex items-center justify-between gap-2 flex-wrap pt-1">
                  <span className="text-xs font-bold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                    <User className="w-3.5 h-3.5 text-[#0F3D4C] shrink-0" />
                    <span>Dados do Hóspede</span>
                  </span>
                  <Badge variant="secondary" className="text-[9px] font-bold bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 border border-amber-300/60">
                    Opcional agora — pode preencher depois pelo link
                  </Badge>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label htmlFor="funnel-guest-name" className="text-xs font-bold text-slate-700 dark:text-slate-300">
                    {isSeparateRequester ? "Nome Completo do Hóspede (Opcional)" : <>Nome Completo <span aria-hidden="true">*</span></>}
                  </Label>
                  <Input
                    id="funnel-guest-name"
                    name="guestName"
                    autoComplete={isSeparateRequester ? "off" : "name"}
                    required={!isSeparateRequester}
                    aria-invalid={invalidField === "guestName" ? "true" : (!isSeparateRequester ? "false" : undefined)}
                    value={guestName}
                    onChange={e => {
                      setGuestName(e.target.value)
                      clearFieldValidation("guestName")
                    }}
                    placeholder={isSeparateRequester ? "Preencher agora ou deixar para o link" : "Ex: Carlos Eduardo Silveira"}
                    className="text-base sm:text-xs min-h-[44px] sm:h-9 rounded-xl bg-slate-50 dark:bg-slate-800"
                  />
                </div>

                <div className="space-y-1">
                  <Label htmlFor="funnel-guest-phone" className="text-xs font-bold text-slate-700 dark:text-slate-300">
                    {isSeparateRequester ? "WhatsApp do Hóspede (Opcional)" : <>WhatsApp / Celular com DDD <span aria-hidden="true">*</span></>}
                  </Label>
                  <Input
                    id="funnel-guest-phone"
                    name="guestPhone"
                    type="tel"
                    inputMode="tel"
                    autoComplete={isSeparateRequester ? "off" : "tel"}
                    required={!isSeparateRequester}
                    aria-invalid={invalidField === "guestPhone" ? "true" : (!isSeparateRequester ? "false" : undefined)}
                    value={guestPhone}
                    onChange={e => {
                      setGuestPhone(maskPhone(e.target.value))
                      clearFieldValidation("guestPhone")
                    }}
                    placeholder="(22) 99999-9999"
                    className="text-base sm:text-xs min-h-[44px] sm:h-9 rounded-xl bg-slate-50 dark:bg-slate-800 font-bold text-slate-900 dark:text-slate-100"
                  />
                </div>

                <div className="space-y-1">
                  <Label htmlFor="funnel-guest-email" className="text-xs font-bold text-slate-700 dark:text-slate-300">
                    {isSeparateRequester ? "E-mail do Hóspede (Opcional)" : <>E-mail <span aria-hidden="true">*</span></>}
                  </Label>
                  <Input
                    id="funnel-guest-email"
                    name="guestEmail"
                    type="email"
                    autoComplete={isSeparateRequester ? "off" : "email"}
                    autoCorrect="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    required={!isSeparateRequester}
                    aria-invalid={invalidField === "guestEmail" ? "true" : (!isSeparateRequester ? "false" : undefined)}
                    value={guestEmail}
                    onChange={e => {
                      setGuestEmail(e.target.value)
                      clearFieldValidation("guestEmail")
                    }}
                    placeholder="seu@email.com"
                    className="text-base sm:text-xs min-h-[44px] sm:h-9 rounded-xl bg-slate-50 dark:bg-slate-800"
                  />
                </div>

                <div className="space-y-1">
                  <Label htmlFor="funnel-guest-doc" className="text-xs font-bold text-slate-700 dark:text-slate-300">
                    {isSeparateRequester ? <><span translate="no">CPF</span> ou Passaporte do Hóspede (Opcional)</> : <><span translate="no">CPF</span> ou Passaporte <span aria-hidden="true">*</span></>}
                  </Label>
                  <Input
                    id="funnel-guest-doc"
                    name="guestDocument"
                    autoComplete="off"
                    autoCorrect="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    required={!isSeparateRequester}
                    aria-invalid={invalidField === "guestDocument" ? "true" : (!isSeparateRequester ? "false" : undefined)}
                    value={guestDocument}
                    onChange={e => {
                      setGuestDocument(maskCpf(e.target.value))
                      clearFieldValidation("guestDocument")
                    }}
                    placeholder="000.000.000-00 ou Passaporte"
                    className="text-base sm:text-xs min-h-[44px] sm:h-9 rounded-xl bg-slate-50 dark:bg-slate-800 font-mono"
                  />
                </div>

                <details
                  open={Boolean(isWorkTrip || guestCep || guestAddress)}
                  className="sm:col-span-2 rounded-xl border border-slate-200/80 dark:border-slate-700/80 bg-slate-50/60 dark:bg-slate-800/40 p-2.5"
                >
                  <summary className="cursor-pointer text-xs font-semibold text-slate-600 dark:text-slate-300 select-none flex items-center justify-between gap-2 py-0.5">
                    <span>Adicionar CEP e Endereço Residencial agora (Opcional)</span>
                    <span className="text-[10px] text-slate-400 font-normal">Para FNRH / Nota Fiscal</span>
                  </summary>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2.5">
                    <div className="space-y-1">
                      <Label htmlFor="funnel-guest-cep" className="text-xs font-bold text-slate-700 dark:text-slate-300 flex items-center justify-between">
                        <span>CEP Residencial (Opcional)</span>
                        {loadingFunnelCep && <span className="text-[10px] text-[#0F3D4C] font-normal">Buscando...</span>}
                      </Label>
                      <Input
                        id="funnel-guest-cep"
                        name="guestCep"
                        inputMode="numeric"
                        autoComplete={isSeparateRequester ? "off" : "postal-code"}
                        value={guestCep}
                        onChange={async e => {
                          const val = e.target.value.replace(/\D/g, "");
                          setGuestCep(val);
                          if (val.length === 8) {
                            setLoadingFunnelCep(true);
                            try {
                              const res = await fetch(`/api/lookup-cep/${val}`);
                              if (res.ok) {
                                const data = await res.json();
                                if (data.logradouro) setGuestAddress(`${data.logradouro}, ${data.bairro || ''}`.trim());
                                if (data.cidade) setGuestCity(data.cidade);
                                if (data.uf) setGuestState(data.uf);
                              }
                            } catch {}
                            finally {
                              setLoadingFunnelCep(false);
                            }
                          }
                        }}
                        placeholder="00000-000"
                        maxLength={9}
                        className="text-base sm:text-xs min-h-[44px] sm:h-9 rounded-xl bg-white dark:bg-slate-900 font-mono"
                      />
                    </div>

                    <div className="space-y-1">
                      <Label htmlFor="funnel-guest-address" className="text-xs font-bold text-slate-700 dark:text-slate-300">
                        Endereço Residencial (Opcional)
                      </Label>
                      <Input
                        id="funnel-guest-address"
                        name="guestAddress"
                        autoComplete={isSeparateRequester ? "off" : "street-address"}
                        value={guestAddress}
                        onChange={e => setGuestAddress(e.target.value)}
                        placeholder="Rua, número, bairro e cidade"
                        className="text-base sm:text-xs min-h-[44px] sm:h-9 rounded-xl bg-white dark:bg-slate-900"
                      />
                    </div>
                  </div>
                </details>
              </div>
            </div>
            )}

            {/* Cadastro de Hóspede 1 e Hóspede 2 por Flat (Pacote Multi-Flat ou 2º Hóspede) */}
            {(rooms.length >= 2 || (rooms.length === 1 && rooms[0]?.adults >= 2)) && (
              <fieldset className="p-3.5 rounded-2xl border border-[#0F3D4C]/30 bg-[#0F3D4C]/[0.03] space-y-3 text-xs">
                <legend className="px-1.5 font-black text-xs text-[#0F3D4C] dark:text-[#E5C98B]">
                  {rooms.length >= 2
                    ? `Hóspedes de Cada Flat do Pacote (${rooms.length} Flats • 1 Pagamento Único)`
                    : "Dados do 2º Hóspede (Acompanhante)"}
                </legend>
                {rooms.length >= 2 && (
                  <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
                    Você (Solicitante) receberá <strong>1 único PIX/link e recibo do pacote todo</strong>. Para cada flat abaixo, preencha o Hóspede 1 e 2 agora ou marque <strong>"Informar depois"</strong> (enviaremos 1 link único após o pagamento). Os hóspedes recebem apenas as instruções do seu flat, sem ver valores.
                  </p>
                )}

                <div className="space-y-2.5">
                  {rooms.map((rm, idx) => {
                    const isFlat1 = idx === 0
                    const reqHere = isFlat1 && (rm.requesterIsGuest1 !== undefined ? Boolean(rm.requesterIsGuest1) : !isSeparateRequester)
                    const hasAnyG1Input = Boolean(rm.guest1?.name || rm.guest1?.phone || rm.guest1?.document)
                    const informLater = rooms.length >= 2
                      ? Boolean(rm.informGuestsLater ?? (!reqHere && !hasAnyG1Input))
                      : false
                    const hasAnyG2Input = Boolean(rm.guest2?.name || rm.guest2?.phone || rm.guest2?.document)
                    const g2Later = Boolean(rm.guest2InformLater ?? !hasAnyG2Input)
                    const roomDup = funnelDuplicateGuestMap.get(rm.id)
                    const g1Dup = roomDup?.g1
                    const g2Dup = roomDup?.g2

                    return (
                      <div key={rm.id} className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 space-y-2.5">
                        <div className="flex items-center justify-between flex-wrap gap-2">
                          <span className="font-bold text-slate-900 dark:text-slate-100">
                            Flat #{idx + 1} ({rm.adults} {rm.adults === 1 ? "hóspede" : "hóspedes"})
                          </span>

                          {rooms.length >= 2 && (
                            <div className="flex items-center gap-2 flex-wrap">
                              {isFlat1 && (
                                <label className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 text-emerald-900 dark:text-emerald-300 text-[11px] font-bold cursor-pointer">
                                  <input
                                    type="checkbox"
                                    checked={reqHere}
                                    onChange={(e) =>
                                      stableUpdateRoom(rm.id, "__patch__", {
                                        requesterIsGuest1: e.target.checked,
                                        informGuestsLater: e.target.checked ? false : rm.informGuestsLater
                                      })
                                    }
                                    className="rounded accent-emerald-700"
                                  />
                                  <span>O próprio Solicitante ficará neste flat</span>
                                </label>
                              )}

                              {!reqHere && (
                                <button
                                  type="button"
                                  onClick={() => stableUpdateRoom(rm.id, "informGuestsLater", !informLater)}
                                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-colors ${
                                    informLater
                                      ? "bg-amber-50 border-amber-300 text-amber-900"
                                      : "bg-slate-100 border-slate-300 text-slate-700"
                                  }`}
                                >
                                  {informLater ? "⏳ Informar depois (link pós-pagamento)" : "Preencher agora"}
                                </button>
                              )}
                            </div>
                          )}
                        </div>

                        {rooms.length >= 2 && !reqHere && !informLater && (
                          <div className="space-y-2 pt-1">
                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                              <Input
                                id={`funnel-rm-${rm.id}-g1-name`}
                                value={rm.guest1?.name || ""}
                                aria-invalid={g1Dup?.byField.name ? "true" : undefined}
                                onChange={(e) => {
                                  clearFieldValidation()
                                  stableUpdateRoom(rm.id, "__patch__", { informGuestsLater: false, guest1: { ...(rm.guest1 || {}), name: e.target.value } })
                                }}
                                placeholder="Nome Completo Hóspede 1 *"
                                className={`h-9 text-xs ${g1Dup?.byField.name ? "border-rose-500 ring-1 ring-rose-500/40 bg-rose-50/40 dark:bg-rose-950/20" : ""}`}
                              />
                              <Input
                                id={`funnel-rm-${rm.id}-g1-phone`}
                                type="tel"
                                inputMode="tel"
                                value={rm.guest1?.phone || ""}
                                aria-invalid={g1Dup?.byField.phone ? "true" : undefined}
                                onChange={(e) => {
                                  clearFieldValidation()
                                  stableUpdateRoom(rm.id, "__patch__", { informGuestsLater: false, guest1: { ...(rm.guest1 || {}), phone: maskPhone(e.target.value) } })
                                }}
                                placeholder="WhatsApp Hóspede 1 *"
                                className={`h-9 text-xs ${g1Dup?.byField.phone ? "border-rose-500 ring-1 ring-rose-500/40 bg-rose-50/40 dark:bg-rose-950/20" : ""}`}
                              />
                              <Input
                                id={`funnel-rm-${rm.id}-g1-doc`}
                                value={rm.guest1?.document || ""}
                                aria-invalid={g1Dup?.byField.document ? "true" : undefined}
                                onChange={(e) => {
                                  clearFieldValidation()
                                  stableUpdateRoom(rm.id, "__patch__", { informGuestsLater: false, guest1: { ...(rm.guest1 || {}), document: maskCpf(e.target.value) } })
                                }}
                                placeholder="CPF Hóspede 1 (Opcional)"
                                autoCorrect="off"
                                autoCapitalize="none"
                                spellCheck={false}
                                className={`h-9 text-xs font-mono ${g1Dup?.byField.document ? "border-rose-500 ring-1 ring-rose-500/40 bg-rose-50/40 dark:bg-rose-950/20" : ""}`}
                              />
                            </div>
                            {g1Dup?.firstConflict && (
                              <div role="alert" className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-300 dark:border-rose-800 text-rose-900 dark:text-rose-200 text-[11px] space-y-2">
                                <div className="flex items-start gap-2 font-semibold">
                                  <AlertTriangle className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                                  <span>{g1Dup.firstConflict.message}</span>
                                </div>
                                <div className="flex flex-wrap gap-1.5 pl-5">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      clearFieldValidation()
                                      stableUpdateRoom(rm.id, "__patch__", {
                                        informGuestsLater: true,
                                        guest1: { name: "", phone: "", document: "" },
                                      })
                                    }}
                                    className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-rose-300 dark:border-rose-700 text-rose-800 dark:text-rose-200 hover:bg-rose-100/70 font-bold text-[10px] transition-colors"
                                  >
                                    ⏳ Informar hóspedes deste flat depois
                                  </button>
                                </div>
                              </div>
                            )}
                          </div>
                        )}

                        {rm.adults >= 2 && (!informLater || rooms.length === 1) && (
                          <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[11px] font-bold text-slate-700 dark:text-slate-300">Hóspede 2 (Acompanhante):</span>
                              <button
                                type="button"
                                onClick={() => stableUpdateRoom(rm.id, "guest2InformLater", !g2Later)}
                                className={`px-2 py-0.5 rounded-md text-[10px] font-bold border ${
                                  g2Later
                                    ? "bg-amber-50 border-amber-300 text-amber-800"
                                    : "bg-slate-100 border-slate-300 text-slate-700"
                                }`}
                              >
                                {g2Later ? "⏳ Informar Hóspede 2 depois" : "Informar depois"}
                              </button>
                            </div>
                            {!g2Later && (
                              <div className="space-y-2">
                                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                                  <Input
                                    id={`funnel-rm-${rm.id}-g2-name`}
                                    value={rm.guest2?.name || ""}
                                    aria-invalid={g2Dup?.byField.name ? "true" : undefined}
                                    onChange={(e) => {
                                      clearFieldValidation()
                                      stableUpdateRoom(rm.id, "__patch__", { guest2InformLater: false, guest2: { ...(rm.guest2 || {}), name: e.target.value } })
                                    }}
                                    placeholder="Nome Completo Hóspede 2"
                                    className={`h-9 text-xs ${g2Dup?.byField.name ? "border-rose-500 ring-1 ring-rose-500/40 bg-rose-50/40 dark:bg-rose-950/20" : ""}`}
                                  />
                                  <Input
                                    id={`funnel-rm-${rm.id}-g2-phone`}
                                    type="tel"
                                    inputMode="tel"
                                    value={rm.guest2?.phone || ""}
                                    aria-invalid={g2Dup?.byField.phone ? "true" : undefined}
                                    onChange={(e) => {
                                      clearFieldValidation()
                                      stableUpdateRoom(rm.id, "__patch__", { guest2InformLater: false, guest2: { ...(rm.guest2 || {}), phone: maskPhone(e.target.value) } })
                                    }}
                                    placeholder="WhatsApp Hóspede 2"
                                    className={`h-9 text-xs ${g2Dup?.byField.phone ? "border-rose-500 ring-1 ring-rose-500/40 bg-rose-50/40 dark:bg-rose-950/20" : ""}`}
                                  />
                                  <Input
                                    id={`funnel-rm-${rm.id}-g2-doc`}
                                    value={rm.guest2?.document || ""}
                                    aria-invalid={g2Dup?.byField.document ? "true" : undefined}
                                    onChange={(e) => {
                                      clearFieldValidation()
                                      stableUpdateRoom(rm.id, "__patch__", { guest2InformLater: false, guest2: { ...(rm.guest2 || {}), document: maskCpf(e.target.value) } })
                                    }}
                                    placeholder="CPF Hóspede 2 (Opcional)"
                                    autoCorrect="off"
                                    autoCapitalize="none"
                                    spellCheck={false}
                                    className={`h-9 text-xs font-mono ${g2Dup?.byField.document ? "border-rose-500 ring-1 ring-rose-500/40 bg-rose-50/40 dark:bg-rose-950/20" : ""}`}
                                  />
                                </div>
                                {g2Dup?.firstConflict && (
                                  <div role="alert" className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-300 dark:border-rose-800 text-rose-900 dark:text-rose-200 text-[11px] space-y-2">
                                    <div className="flex items-start gap-2 font-semibold">
                                      <AlertTriangle className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                                      <span>{g2Dup.firstConflict.message}</span>
                                    </div>
                                    <div className="flex flex-wrap gap-1.5 pl-5">
                                      <button
                                        type="button"
                                        onClick={() => {
                                          clearFieldValidation()
                                          stableUpdateRoom(rm.id, "__patch__", {
                                            guest2InformLater: true,
                                            guest2: { name: "", phone: "", document: "" },
                                          })
                                        }}
                                        className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-rose-300 dark:border-rose-700 text-rose-800 dark:text-rose-200 hover:bg-rose-100/70 font-bold text-[10px] transition-colors"
                                      >
                                        ⏳ Informar acompanhante depois
                                      </button>
                                      {rm.adults === 2 && (
                                        <button
                                          type="button"
                                          onClick={() => {
                                            clearFieldValidation()
                                            stableUpdateRoom(rm.id, "__patch__", {
                                              adults: 1,
                                              guest2InformLater: false,
                                              guest2: undefined,
                                            })
                                          }}
                                          className="px-2.5 py-1 rounded-lg bg-slate-900 text-white hover:bg-slate-800 font-bold text-[10px] transition-colors"
                                        >
                                          👤 Alterar para 1 hóspede
                                        </button>
                                      )}
                                    </div>
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>
              </fieldset>
            )}

            {/* Nota tranquila de 1 linha: documento oficial apenas no Check-in Digital antes da chegada */}
            <div className="px-3.5 py-2 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200/80 dark:border-slate-700/70 flex items-center gap-2 text-[11px] text-slate-600 dark:text-slate-300">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
              <span>Não é necessário anexar foto de documento agora — o envio será feito depois no <strong>Check-in Digital</strong> antes da chegada.</span>
            </div>

            {/* Veículo & Portaria */}
            <div className="p-3 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/30 space-y-2 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                  <Car className="w-3.5 h-3.5 text-[#0F3D4C] shrink-0" />
                  <span>Vai utilizar a Garagem Coberta? (Inclusa)</span>
                </span>
                <input
                  type="checkbox"
                  checked={hasVehicle}
                  onChange={e => setHasVehicle(e.target.checked)}
                  className="w-5 h-5 rounded text-[#0F3D4C] accent-[#0F3D4C] shrink-0"
                />
              </div>

              {hasVehicle && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1 animate-in fade-in">
                  <Input
                    value={vehiclePlate}
                    onChange={e => setVehiclePlate(e.target.value.toUpperCase())}
                    placeholder="Placa do Carro"
                    className="text-base sm:text-xs min-h-[44px] sm:h-9 rounded-xl uppercase font-mono"
                  />
                  <Input
                    value={vehicleModel}
                    onChange={e => setVehicleModel(e.target.value)}
                    placeholder="Modelo (Ex: Corolla)"
                    className="text-base sm:text-xs min-h-[44px] sm:h-9 rounded-xl"
                  />
                </div>
              )}
            </div>

            {/* Viagem a Trabalho / Faturamento PJ */}
            <div className="p-3 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/30 space-y-2 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                  <Building2 className="w-3.5 h-3.5 text-[#0F3D4C] shrink-0" />
                  <span>Viagem Corporativa / Nota Fiscal PJ (<span translate="no">NFS-e</span>)</span>
                </span>
                <input
                  type="checkbox"
                  checked={isWorkTrip}
                  onChange={e => setIsWorkTrip(e.target.checked)}
                  className="w-5 h-5 rounded text-[#0F3D4C] accent-[#0F3D4C] shrink-0"
                />
              </div>

              {isWorkTrip && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1 animate-in fade-in">
                  <Input
                    value={companyCnpj}
                    onChange={e => setCompanyCnpj(e.target.value)}
                    placeholder="CNPJ da Empresa"
                    className="text-base sm:text-xs min-h-[44px] sm:h-9 rounded-xl font-mono"
                  />
                  <Input
                    value={companyName}
                    onChange={e => setCompanyName(e.target.value)}
                    placeholder="Razão Social"
                    className="text-base sm:text-xs min-h-[44px] sm:h-9 rounded-xl"
                  />
                </div>
              )}
            </div>

            {/* Navegação */}
            <div className="flex flex-col-reverse sm:flex-row justify-between items-stretch sm:items-center gap-2 pt-2">
              <Button
                variant="outline"
                onClick={() => setCurrentStep(1)}
                className="text-xs font-bold rounded-xl min-h-[44px] sm:h-10 px-4 w-full sm:w-auto"
              >
                <ArrowLeft className="w-3.5 h-3.5 mr-1 shrink-0" />
                Voltar
              </Button>

              <Button
                onClick={handleNextStep}
                className="bg-[#0F3D4C] hover:bg-[#091E26] text-white border border-[#C5A059]/40 font-black text-xs h-auto min-h-[44px] sm:min-h-10 py-2.5 px-6 rounded-xl shadow-md gap-1.5 w-full sm:w-auto whitespace-normal leading-tight text-center"
              >
                <span>Avançar para Pagamento</span>
                <ArrowRight className="w-4 h-4 shrink-0 text-[#E5C98B]" />
              </Button>
            </div>

            <div className="pt-1 text-center">
              <button
                type="button"
                onClick={() => handleOpenFunnelConcierge("funnel_step_helper")}
                className="inline-flex items-center justify-center gap-1.5 text-[11px] font-semibold text-slate-500 hover:text-[#0F3D4C] dark:text-slate-400 dark:hover:text-[#E5C98B] py-1.5 px-2.5 rounded-lg transition-colors"
              >
                <MessageCircle className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                <span>Dúvida com cadastro, CNPJ ou reserva corporativa? Falar no WhatsApp 24h</span>
              </button>
            </div>
          </div>
        )}

        {/* ── ETAPA 3: CHECKOUT & PAGAMENTO TRANSPARENTE ───────────────────── */}
        {currentStep === 3 && (
          <div className="space-y-4 py-2 animate-in fade-in">
            {/* Comparador de Formas de Pagamento */}
            <div className="space-y-2">
              <Label className="text-xs font-bold text-slate-900 dark:text-slate-100 block">
                Forma de Pagamento:
              </Label>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {/* Opção 1: PIX Instantâneo */}
                <div
                  onClick={() => setPaymentMethod("pix")}
                  className={`p-3.5 rounded-2xl border-2 text-left relative cursor-pointer transition-all ${
                    paymentMethod === "pix"
                      ? "border-[#0F3D4C] bg-[#0F3D4C]/[0.05] ring-2 ring-[#C5A059]/35 shadow-xs"
                      : "border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-slate-300"
                  }`}
                >
                  <div className="flex items-center gap-2.5">
                    <div className={`w-9 h-9 rounded-xl flex items-center justify-center font-bold shrink-0 ${
                      paymentMethod === "pix"
                        ? "bg-[#091E26] text-[#C5A059] border border-[#C5A059]/40"
                        : "bg-slate-100 text-slate-600"
                    }`}>
                      <QrCode className="w-4 h-4" />
                    </div>
                    <div>
                      <span className="font-bold text-xs block text-slate-900 dark:text-slate-100"><span translate="no">PIX</span> Instantâneo</span>
                      <span translate="no" className="text-[#091E26] dark:text-slate-100 font-black text-base">
                        R$ {formatBrl(pixTotalAmount)}
                      </span>
                    </div>
                  </div>
                  <p className="text-[10.5px] text-slate-600 dark:text-slate-400 font-medium mt-1.5">
                    Economia de <span translate="no">R$ {formatBrl(pixDiscountAmount)}</span> no <span translate="no">PIX</span> • Liberação na hora
                  </p>
                </div>

                {/* Opção 2: Cartão de Crédito Mercado Pago */}
                <div
                  onClick={() => setPaymentMethod("card")}
                  className={`p-3.5 rounded-2xl border-2 text-left cursor-pointer transition-all ${
                    paymentMethod === "card"
                      ? "border-[#0F3D4C] bg-[#0F3D4C]/[0.05] ring-2 ring-[#C5A059]/35 shadow-xs"
                      : "border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-slate-300"
                  }`}
                >
                  <div className="flex items-center gap-2.5">
                    <div className={`w-9 h-9 rounded-xl flex items-center justify-center font-bold shrink-0 ${
                      paymentMethod === "card"
                        ? "bg-[#091E26] text-[#C5A059] border border-[#C5A059]/40"
                        : "bg-slate-100 text-slate-600"
                    }`}>
                      <CreditCard className="w-4 h-4" />
                    </div>
                    <div>
                      <span className="font-bold text-xs block text-slate-900 dark:text-slate-100">Cartão de Crédito</span>
                      <span translate="no" className="text-[#091E26] dark:text-slate-100 font-black text-base">
                        R$ {formatBrl(baseTotalAmount)}
                      </span>
                    </div>
                  </div>
                  <p className="text-[10.5px] text-slate-500 font-medium mt-1.5">
                    Checkout Seguro Mercado Pago
                  </p>
                </div>
              </div>
            </div>

            {/* Resumo Financeiro Consolidado & Política de Cancelamento */}
            <FunnelPriceBreakdownCard
              nights={nights}
              flatsCount={flatsCount}
              totalRoomNights={totalRoomNights}
              hasCustomRoomDates={hasCustomRoomDates}
              hasMixedRatePlan={hasMixedRatePlan}
              ratePlan={ratePlan}
              subtotal={subtotal}
              cleaningFee={cleaningFee}
              otaCleaningFee={otaCleaningFee}
              extraBedFee={extraBedFee}
              otaExtraBedFee={otaExtraBedFee}
              lateCheckout={lateCheckout}
              lateCheckoutTime={lateCheckoutTime}
              lateCheckoutFee={lateCheckoutFee}
              otaLateCheckoutFee={otaLateCheckoutFee}
              petFee={petFee}
              otaPetFee={otaPetFee}
              twinFee={twinFee}
              otaTwinFee={otaTwinFee}
              paymentMethod={paymentMethod}
              pixDiscountAmount={pixDiscountAmount}
              totalAmount={totalAmount}
              otaReferenceTotal={otaReferenceTotal}
              otaSavingsAmount={otaSavingsAmount}
              policyType={cancellationPolicy.policyType}
              policyExplanation={cancellationPolicy.explanation}
            />

            {/* Navegação & Botão de Confirmação */}
            <div className="flex flex-col-reverse sm:flex-row justify-between items-stretch sm:items-center gap-2 pt-2">
              <Button
                variant="outline"
                onClick={() => setCurrentStep(2)}
                className="text-xs font-bold rounded-xl min-h-[44px] sm:h-10 px-4 w-full sm:w-auto"
              >
                <ArrowLeft className="w-3.5 h-3.5 mr-1 shrink-0" />
                Voltar
              </Button>

              <Button
                onClick={handleConfirmReservation}
                disabled={isProcessing}
                className="bg-gradient-to-r from-[#091E26] via-[#0F3D4C] to-[#091E26] hover:brightness-110 text-white border border-[#C5A059]/50 font-black text-xs h-auto min-h-[44px] py-2.5 px-6 rounded-xl shadow-md shadow-[#091E26]/20 gap-2 w-full sm:w-auto whitespace-normal leading-tight text-center"
              >
                <Lock className="w-4 h-4 shrink-0 text-[#E5C98B]" />
                <span>
                  {isProcessing ? (
                    "Confirmando..."
                  ) : paymentMethod === "pix" ? (
                    <>Pagar com <span translate="no">PIX: R$ {formatBrl(totalAmount)}</span></>
                  ) : (
                    <>Pagar com Cartão: <span translate="no">R$ {formatBrl(totalAmount)}</span></>
                  )}
                </span>
              </Button>
            </div>

            <div className="pt-1 text-center">
              <button
                type="button"
                onClick={() => handleOpenFunnelConcierge("funnel_step_helper")}
                className="inline-flex items-center justify-center gap-1.5 text-[11px] font-semibold text-slate-500 hover:text-[#0F3D4C] dark:text-slate-400 dark:hover:text-[#E5C98B] py-1.5 px-2.5 rounded-lg transition-colors"
              >
                <MessageCircle className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                <span>Precisa de faturamento corporativo ou ajuda no pagamento? Falar no WhatsApp 24h</span>
              </button>
            </div>
          </div>
        )}

        {/* ── ETAPA 4: VOUCHER DIGITAL & PÓS-VENDA ─────────────────────────── */}
        {currentStep === 4 && confirmedReservation && (
          <div className="space-y-4 py-2 text-center animate-in zoom-in-95">
            <div className="w-12 h-12 rounded-2xl bg-[#091E26] text-[#C5A059] border border-[#C5A059]/40 flex items-center justify-center mx-auto shadow-xs">
              {!isPixPaid ? (
                <Clock className="w-6 h-6" />
              ) : (
                <CheckCircle2 className="w-6 h-6" />
              )}
            </div>

            <div className="space-y-1">
              <h3 className="text-lg sm:text-xl font-black text-slate-900 dark:text-slate-100">
                {paymentMethod === "pix" && !isPixPaid
                  ? <>Conclua o Pagamento <span translate="no">PIX</span></>
                  : paymentMethod === "card" && !isPixPaid
                  ? "Conclua o Pagamento no Cartão"
                  : "Reserva Confirmada!"}
              </h3>
              <p className="text-xs text-slate-500">
                {paymentMethod === "pix" && !isPixPaid ? (
                  <>Escaneie o QR Code ou copie o código abaixo para confirmação imediata.</>
                ) : paymentMethod === "card" && !isPixPaid ? (
                  <>Clique no botão seguro do Mercado Pago abaixo para finalizar seu pagamento.</>
                ) : (
                  <>Seu voucher foi enviado para <strong translate="no" className="break-all">{isSeparateRequester ? requesterEmail : guestEmail}</strong>.</>
                )}
              </p>
            </div>

            <div className="bg-slate-50 dark:bg-slate-800/80 p-4 rounded-2xl border border-slate-200 dark:border-slate-700 text-left space-y-2 text-xs">
              <div className="flex justify-between items-center gap-2">
                <span className="text-slate-500 shrink-0">
                  {rooms.length >= 2 ? "Código do Pacote:" : "Código da Reserva:"}
                </span>
                <span translate="no" className="font-mono font-black text-[#0F3D4C] dark:text-[#E5C98B] text-sm text-right">
                  {confirmedReservation.code || confirmedReservation.reservationCode}
                </span>
              </div>
              {(isSeparateRequester || rooms.length >= 2) && (requesterName.trim() || guestName.trim()) && (
                <div className="flex justify-between items-center gap-2">
                  <span className="text-slate-500 shrink-0">Solicitante:</span>
                  <span className="font-bold text-slate-900 dark:text-slate-100 text-right break-words">
                    {(isSeparateRequester ? requesterName : guestName).trim()}
                  </span>
                </div>
              )}
              {rooms.length < 2 && (
                <div className="flex justify-between items-center gap-2">
                  <span className="text-slate-500 shrink-0">Hóspede:</span>
                  <span className="font-bold text-slate-900 dark:text-slate-100 text-right break-words">
                    {guestName.trim() || "A Definir (link enviado ao solicitante)"}
                  </span>
                </div>
              )}
              {(() => {
                const pkgItemsList = Array.isArray(confirmedReservation.packageSummary?.items)
                  ? confirmedReservation.packageSummary.items
                  : null
                const flatWindows = pkgItemsList && pkgItemsList.length >= 2
                  ? pkgItemsList.map((it: any, i: number) => {
                      const fIn = it.checkinDate || checkin
                      const fOut = it.checkoutDate || checkout
                      const fNights = fIn && fOut && fOut > fIn
                        ? Math.max(1, Math.round((new Date(`${fOut}T12:00:00Z`).getTime() - new Date(`${fIn}T12:00:00Z`).getTime()) / 86400000))
                        : nights
                      return {
                        label: it.flatNumber ? `Flat ${it.flatNumber}` : `Flat #${i + 1}`,
                        inDate: fIn,
                        outDate: fOut,
                        nights: fNights,
                      }
                    })
                  : rooms.map((rm, i) => {
                      const fIn = rm.customDates && rm.checkinDate ? rm.checkinDate : checkin
                      const fOut = rm.customDates && rm.checkoutDate ? rm.checkoutDate : checkout
                      const fNights = fIn && fOut && fOut > fIn
                        ? Math.max(1, Math.round((new Date(`${fOut}T12:00:00Z`).getTime() - new Date(`${fIn}T12:00:00Z`).getTime()) / 86400000))
                        : nights
                      return {
                        label: `Flat #${i + 1}`,
                        inDate: fIn,
                        outDate: fOut,
                        nights: fNights,
                      }
                    })
                const distinctWindows = new Set(flatWindows.map((w: any) => `${w.inDate}|${w.outDate}`))
                if (rooms.length >= 2 && (distinctWindows.size > 1 || hasCustomRoomDates)) {
                  return (
                    <div className="space-y-1.5 pt-0.5">
                      <span className="text-slate-500 block">Período por Flat:</span>
                      <div className="space-y-1 pl-2 border-l-2 border-[#0F3D4C]/30">
                        {flatWindows.map((fw: any, fIdx: number) => (
                          <div key={fIdx} className="flex justify-between items-center gap-2 text-[11px]">
                            <span translate="no" className="font-bold text-slate-700 dark:text-slate-300 shrink-0">
                              {fw.label}:
                            </span>
                            <span className="font-bold text-slate-900 dark:text-slate-100 text-right">
                              {formatDisplayDate(fw.inDate)} a {formatDisplayDate(fw.outDate)} ({fw.nights} {fw.nights === 1 ? "noite" : "noites"})
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )
                }
                const singleWin = flatWindows[0] || { inDate: checkin, outDate: checkout, nights }
                return (
                  <div className="flex justify-between items-center gap-2">
                    <span className="text-slate-500 shrink-0">Período:</span>
                    <span className="font-bold text-slate-900 dark:text-slate-100 text-right">
                      {formatDisplayDate(singleWin.inDate)} a {formatDisplayDate(singleWin.outDate)} ({singleWin.nights} {singleWin.nights === 1 ? "noite" : "noites"})
                    </span>
                  </div>
                )
              })()}
              <div className="flex justify-between items-center gap-2">
                <span className="text-slate-500 shrink-0">Acomodação:</span>
                <span translate="no" className="font-bold text-slate-900 dark:text-slate-100 text-right">
                  {rooms.length >= 2 ? `Flats ${confirmedReservation.flatNumber}` : `Flat ${confirmedReservation.flatNumber}`}
                </span>
              </div>
              {(() => {
                const totalAdultsConfirm = rooms.reduce((acc, rm) => acc + Math.max(1, Number(rm.adults) || 1), 0)
                const distinctBedsConfirm = Array.from(
                  new Set(
                    rooms.map((rm) => {
                      const base = rm.bedType === "twin" ? "2 Camas de Solteiro" : "Cama de Casal"
                      return Number(rm.adults) >= 3 ? `${base} + Colchão Extra` : base
                    })
                  )
                )
                const bedConfirmLabel =
                  distinctBedsConfirm.length === 1
                    ? distinctBedsConfirm[0]
                    : rooms
                        .map((rm, idx) => `Flat #${idx + 1}: ${rm.bedType === "twin" ? "2 Solteiro" : "Casal"}${Number(rm.adults) >= 3 ? " + Extra" : ""}`)
                        .join(" • ")
                return (
                  <>
                    <div className="flex justify-between items-center gap-2">
                      <span className="text-slate-500 shrink-0">Hóspedes:</span>
                      <span className="font-bold text-slate-900 dark:text-slate-100 text-right">
                        {totalAdultsConfirm} {totalAdultsConfirm === 1 ? "pessoa" : "pessoas"}
                      </span>
                    </div>
                    <div className="flex justify-between items-center gap-2">
                      <span className="text-slate-500 shrink-0">Configuração de Cama:</span>
                      <span className="font-bold text-slate-900 dark:text-slate-100 text-right">
                        {bedConfirmLabel}
                      </span>
                    </div>
                  </>
                )
              })()}
              <div className="flex flex-wrap justify-between items-center gap-2 pt-1.5 border-t border-slate-200 dark:border-slate-700">
                <span className="text-slate-500">Status:</span>
                {!isPixPaid ? (
                  <Badge className="bg-[#C5A059]/20 text-[#091E26] dark:text-[#E5C98B] border border-[#C5A059]/50 font-bold text-[10px]">
                    Aguardando Pagamento
                  </Badge>
                ) : (
                  <Badge className="bg-[#0F3D4C] text-white font-bold text-[10px]">
                    ✓ Confirmada & Paga
                  </Badge>
                )}
              </div>
            </div>

            {((isSeparateRequester && (!guestName.trim() || !docFileBase64 || confirmedReservation.guestPending)) ||
              (!isSeparateRequester && !docFileBase64)) && (
              <p className="px-3.5 py-2 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/80 dark:border-slate-700 text-[11px] text-slate-600 dark:text-slate-300 flex items-center justify-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                <span>
                  {isSeparateRequester
                    ? "Após o pagamento, enviaremos no WhatsApp e e-mail o link do Check-in Digital do hóspede antes da chegada."
                    : "O envio do documento será feito depois no Check-in Digital (/pre-checkin) antes da chegada."}
                </span>
              </p>
            )}

            {/* Se Pagamento foi PIX */}
            {paymentMethod === "pix" && (
              <div className="p-4 bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 rounded-2xl space-y-3">
                {isPixPaid ? (
                  <div className="py-3 text-center space-y-1.5">
                    <div className="w-10 h-10 bg-[#0F3D4C] text-[#E5C98B] rounded-full flex items-center justify-center mx-auto shadow-xs">
                      <Check className="w-5 h-5" />
                    </div>
                    <h4 className="text-sm font-black text-slate-900 dark:text-slate-100">
                      Pagamento <span translate="no">PIX</span> Confirmado!
                    </h4>
                    <p className="text-xs text-slate-600 dark:text-slate-300">
                      Sua reserva está 100% quitada e garantida.
                    </p>
                  </div>
                ) : (
                  <>
                    {pixData?.pixCopiaECola && (
                      <>
                        <div className="bg-white p-3 rounded-xl border border-slate-200 inline-block shadow-2xs mx-auto">
                          <img
                            src={`https://api.qrserver.com/v1/create-qr-code/?size=160x160&data=${encodeURIComponent(pixData.pixCopiaECola)}`}
                            alt="QR Code PIX"
                            width={144}
                            height={144}
                            className="w-36 h-36 mx-auto rounded-lg"
                          />
                        </div>

                        <div className="space-y-1.5 text-left">
                          <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block">
                            Código <span translate="no">PIX</span> Copia e Cola
                          </span>
                          <div className="flex gap-2">
                            <Input
                              readOnly
                              translate="no"
                              value={pixData.pixCopiaECola}
                              className="text-[11px] font-mono bg-white dark:bg-slate-900 min-h-[44px] sm:h-9 min-w-0"
                            />
                            <Button
                              size="sm"
                              onClick={() => {
                                navigator.clipboard.writeText(pixData.pixCopiaECola)
                                setPixCopied(true)
                                setTimeout(() => setPixCopied(false), 3000)
                              }}
                              className="bg-[#0F3D4C] hover:bg-[#091E26] text-white font-bold text-xs min-h-[44px] sm:h-9 px-3.5 rounded-xl shrink-0"
                            >
                              {pixCopied ? <Check className="w-3.5 h-3.5 mr-1 text-[#E5C98B]" /> : <Copy className="w-3.5 h-3.5 mr-1" />}
                              <span>{pixCopied ? "Copiado!" : "Copiar"}</span>
                            </Button>
                          </div>
                        </div>
                      </>
                    )}

                    {/* Chave Pix Direta CNPJ como alternativa */}
                    <div className="pt-2 border-t border-slate-200/80 dark:border-slate-700 flex flex-wrap items-center justify-between gap-2 text-xs bg-white dark:bg-slate-900 p-2.5 rounded-xl border border-slate-200/60">
                      <div className="text-left">
                        <span className="text-[10px] text-slate-500 font-semibold block">Chave <span translate="no">PIX (CNPJ</span> Banco Inter):</span>
                        <span translate="no" className="font-mono font-bold text-slate-800 dark:text-slate-100 text-xs">47.964.813/0001-65</span>
                      </div>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          navigator.clipboard.writeText("47964813000165")
                          setPixKeyCopied(true)
                          setTimeout(() => setPixKeyCopied(false), 3000)
                        }}
                        className="min-h-[40px] sm:h-8 text-xs font-semibold border-slate-200 text-[#0F3D4C] hover:bg-slate-100 rounded-xl px-3 shrink-0"
                      >
                        {pixKeyCopied ? <Check className="w-3.5 h-3.5 mr-1 text-[#0F3D4C]" /> : <Copy className="w-3.5 h-3.5 mr-1" />}
                        <span>{pixKeyCopied ? "Copiado!" : "Copiar CNPJ"}</span>
                      </Button>
                    </div>
                  </>
                )}
              </div>
            )}

            {/* Se Pagamento foi Cartão */}
            {paymentMethod === "card" && (isPixPaid || mpInitPoint) && (
              <div className="p-4 bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 rounded-2xl space-y-2.5">
                {isPixPaid ? (
                  <div className="py-3 text-center space-y-1.5">
                    <div className="w-10 h-10 bg-[#0F3D4C] text-[#E5C98B] rounded-full flex items-center justify-center mx-auto shadow-xs">
                      <Check className="w-5 h-5" />
                    </div>
                    <h4 className="text-sm font-black text-slate-900 dark:text-slate-100">
                      Pagamento no Cartão Confirmado!
                    </h4>
                    <p className="text-xs text-slate-600 dark:text-slate-300">
                      Sua reserva está 100% quitada e garantida.
                    </p>
                  </div>
                ) : (
                  <>
                    <p className="text-xs text-slate-700 dark:text-slate-200 font-bold">
                      Prossiga para finalizar o pagamento no ambiente seguro do Mercado Pago:
                    </p>
                    <Button
                      onClick={() => mpInitPoint && window.open(mpInitPoint, "_blank")}
                      className="w-full bg-[#0F3D4C] hover:bg-[#091E26] text-white border border-[#C5A059]/40 font-black text-xs h-auto min-h-[44px] py-2.5 rounded-xl shadow-md gap-2 whitespace-normal leading-tight text-center"
                    >
                      <CreditCard className="w-4 h-4 shrink-0 text-[#E5C98B]" />
                      <span>Pagar com Cartão no Mercado Pago</span>
                      <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                    </Button>
                  </>
                )}
              </div>
            )}

            {/* Ações Pós-Venda: Calendário & Portal da Reserva */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <AddToCalendar
                variant="compact"
                reservation={{
                  id: confirmedReservation.id,
                  reservationCode: confirmedReservation.code || confirmedReservation.reservationCode,
                  guestName: guestName.trim() || requesterName.trim() || "Hóspede CorpFlats",
                  flatNumber: confirmedReservation.flatNumber,
                  checkinDate: checkin,
                  checkoutDate: checkout,
                  numGuests: totalGuestsCount
                }}
              />

              <a
                href={whatsappUrl}
                target="_blank"
                rel="noreferrer"
                className="h-8 px-3 bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 font-bold text-xs rounded-xl flex items-center justify-center gap-1.5 transition-colors"
              >
                <MessageCircle className="w-3.5 h-3.5 text-[#0F3D4C]" />
                <span>WhatsApp</span>
              </a>
            </div>

            <div className="pt-1">
              <Button
                onClick={() => {
                  const targetPath = resolveConfirmedPortalPath(confirmedReservation);
                  onOpenChange(false);
                  if (targetPath) {
                    setLocation(targetPath);
                  }
                }}
                className="w-full bg-gradient-to-r from-[#091E26] via-[#0F3D4C] to-[#091E26] hover:brightness-110 text-white border border-[#C5A059]/50 text-xs font-bold rounded-xl min-h-[44px] h-11 gap-2 shadow-md"
              >
                <span>
                  {String(confirmedReservation?.code || "").toUpperCase().startsWith("PKG-")
                    ? "Concluir e Abrir Portal do Solicitante"
                    : "Concluir e Acessar Minha Reserva"}
                </span>
                <ArrowRight className="w-4 h-4 text-[#E5C98B]" aria-hidden="true" />
              </Button>
            </div>
          </div>
        )}

        {/* ── Modal Suave de Retenção de Saída (Exit-Intent Desktop + Mobile) ── */}
        {showExitIntent && (
          <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-6 max-w-sm w-full text-center space-y-3 shadow-2xl animate-in zoom-in-95">
              <div className="w-10 h-10 rounded-2xl bg-[#0F3D4C]/10 text-[#0F3D4C] border border-[#C5A059]/40 flex items-center justify-center mx-auto">
                <Sparkles className="w-5 h-5 text-[#C5A059]" />
              </div>

              <h4 className="font-black text-slate-900 dark:text-slate-100 text-base">
                Falta pouco para garantir sua tarifa direta!
              </h4>

              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                Seus dados ficam salvos. No site oficial você garante <strong>-5% OFF no <span translate="no">PIX</span></strong>, <strong>1 vaga coberta inclusa</strong> e <strong><span translate="no">NFS-e</span> automática</strong>. Se tiver qualquer dúvida, nossa Concierge 24h ajuda na hora:
              </p>

              <div className="space-y-2 pt-1">
                <Button
                  type="button"
                  onClick={() => setShowExitIntent(false)}
                  className="w-full bg-[#0F3D4C] hover:bg-[#091E26] text-white border border-[#C5A059]/40 font-black text-xs min-h-[44px] rounded-xl flex items-center justify-center gap-2 shadow-md"
                >
                  <ShieldCheck className="w-4 h-4 text-[#E5C98B] shrink-0" />
                  <span>Continuar Reserva Online (-5% OFF PIX)</span>
                </Button>

                <button
                  type="button"
                  onClick={() => {
                    setShowExitIntent(false)
                    handleOpenFunnelConcierge("funnel_exit_intent")
                  }}
                  className="w-full bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-300 font-bold text-xs min-h-[44px] rounded-xl flex items-center justify-center gap-2 transition-colors px-3"
                >
                  <MessageCircle className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span>Tirar Dúvida / Concluir no WhatsApp 24h</span>
                </button>

                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={handleForceCloseModal}
                  className="w-full text-[11px] text-slate-400 hover:text-slate-600 font-semibold min-h-[36px]"
                >
                  Fechar janela mesmo assim
                </Button>
              </div>
            </div>
          </div>
        )}
        {minibarRestrictionBlock && (
          <div className="fixed inset-0 z-[70] bg-[#091E26]/75 backdrop-blur-xs flex items-center justify-center p-4">
            <div className="w-full max-w-md bg-white border border-[#C5A059]/50 rounded-[24px] p-6 shadow-2xl space-y-4">
              <div className="space-y-1">
                <span className="text-[10px] font-black uppercase tracking-widest text-[#C5A059] block">
                  Atendimento CorpFlats
                </span>
                <h3 className="text-base font-extrabold text-[#091E26]">
                  Regularização Necessária para Nova Reserva
                </h3>
                <p className="text-xs text-[#475569] leading-relaxed">
                  Identificamos uma pendência de frigobar referente a uma estadia anterior. Assim que quitada pelo link oficial abaixo, seu cadastro é desbloqueado automaticamente na hora.
                </p>
              </div>
              <div className="p-3.5 rounded-2xl bg-[#091E26] text-white border border-[#C5A059]/40 space-y-1.5 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-slate-300">Reserva de Origem:</span>
                  <strong className="font-mono">{minibarRestrictionBlock.primaryDebt?.reservationCode || "—"}</strong>
                </div>
                <div className="flex items-center justify-between text-sm pt-1 border-t border-white/10">
                  <span className="text-slate-200">Total Atualizado:</span>
                  <strong className="font-mono text-[#E5C98B]">
                    R$ {Number(minibarRestrictionBlock.totalWithCharges || 0).toLocaleString("pt-BR", { minimumFractionDigits: 2 })}
                  </strong>
                </div>
              </div>
              <div className="flex flex-col gap-2">
                {minibarRestrictionBlock.primaryPaymentUrl && (
                  <a
                    href={minibarRestrictionBlock.primaryPaymentUrl}
                    className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-[#0F3D4C] hover:bg-[#091E26] text-white border border-[#C5A059]/50 font-bold text-xs flex items-center justify-center gap-2 transition-colors"
                  >
                    <span>Regularizar Pendência e Desbloquear Agora</span>
                  </a>
                )}
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setMinibarRestrictionBlock(null)}
                  className="w-full rounded-xl text-xs font-bold"
                >
                  Voltar
                </Button>
              </div>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>

    {/* Modal Informativo: Menor de Idade (ECA Art. 82) */}
    <FunnelMinorNoticeDialog
      open={showMinorNoticeModal}
      onOpenChange={setShowMinorNoticeModal}
      onAcknowledge={handleAcknowledgeMinorNotice}
    />
    </>
  )
}

export default BookingFunnelModal
