import React, { useId, useMemo, useState } from "react";
import { format, addDays, parseISO, differenceInDays } from "date-fns";
import {
  Building2,
  Calendar as CalendarIcon,
  CalendarDays,
  Check,
  CheckCircle2,
  Clock,
  Coffee,
  DollarSign,
  Minus,
  Package,
  Plus,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  User,
  Users,
  AlertCircle,
  BedDouble,
} from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Popover, PopoverContent, PopoverAnchor } from "@/components/ui/popover";
import { formatSmartPhone } from "@/lib/phone-mask";
import { cn } from "@/lib/utils";
import {
  round2Money,
  getCleaningFeeSummary,
  type SimpleDailyRateItem,
  type SimpleChargeItem,
  type PmsTariffQuoteResponse,
  type ResolvedFixedTariff,
} from "@/lib/simplified-reservation-pricing";
import {
  evaluateSimpleFlatAvailability,
  type SimpleWhatsappPaymentMode,
} from "@/lib/simplified-reservation-helpers";
import { getBestCrmGuestDisplayName } from "@/lib/crm-guest-search";
import { CardPricingControl } from "@/components/card-pricing-control";
import type { CardPricingMode } from "@/lib/card-pricing";

export interface SimpleMultiFlatItemLike {
  uid: string;
  flatId: string;
  sameDatesAsPrimary: boolean;
  checkinDate: string;
  checkoutDate: string;
  guestCount: "1" | "2" | "3";
  requesterIsGuest1: boolean;
  informGuestsLater: boolean;
  guest1: {
    guestId: string;
    name: string;
    cpf: string;
    phone: string;
    email: string;
  };
  includeBreakfast: boolean;
  twinBeds: boolean;
  extraMattress?: boolean;
  dailyRate: string;
  dailyRates: SimpleDailyRateItem[];
  charges: SimpleChargeItem[];
  rateioTargetInput: string;
}

export interface SimplifiedMultiFlatSectionProps {
  channel: string;
  requesterType: "guest" | "other_person" | "company" | "agency_b2b";
  onSelectMultiFlatOrigin: (origin: "whatsapp" | "company" | "booking" | "airbnb") => void;
  onSwitchToAdvanced: () => void;

  // Empresa PJ block rendered by parent when origin === "company"
  companySelectorSlot?: React.ReactNode;

  // Responsável / Solicitante para WhatsApp / Booking / Airbnb
  requesterName: string;
  requesterPhone: string;
  onChangeRequesterName: (val: string) => void;
  onChangeRequesterPhone: (val: string) => void;
  onSelectCrmRequester?: (guest: any) => void;
  searchIndexedCrm: (query: string, includeCompany: boolean, limit?: number) => any[];
  onVerifyPhone?: (phone: string) => void;

  // Flats do lote
  flats: SimpleMultiFlatItemLike[];
  onSetFlatCount: (count: number) => void;
  onRemoveFlat?: (uid: string) => void;
  differentDatesMode: boolean;
  onToggleDifferentDatesMode: (enabled: boolean) => void;
  onPrimaryDatesChange: (checkin: string, checkout: string) => void;
  onFlatDatesChange: (uid: string, checkin: string, checkout: string) => void;
  onPatchFlat: (uid: string, patch: Partial<SimpleMultiFlatItemLike>) => void;
  onToggleRequesterIsGuest1: (checked: boolean) => void;

  // Disponibilidade & Range Picker
  flatsList: any[];
  reservationsList: any[];
  blocksList: any[];
  fairShareResult: any;
  loadingFairShare: boolean;
  isRangePickerOpen: boolean;
  rangePickerContent: React.ReactNode;
  onOpenRangePicker: (initialDate?: string) => void;
  onCloseRangePicker: () => void;

  // Café da Manhã global do lote
  includeBreakfast: boolean;
  onChangeBreakfastAll: (include: boolean) => void;

  // Precificação do lote
  packageTotalAmount: number;
  baseDailyRate: number;
  cleaningFeePerFlat: number;
  hasCleaningFee: boolean;
  isManualPrice: boolean;
  loadingTariffQuote: boolean;
  tariffQuote: PmsTariffQuoteResponse | null;
  activeFixedTariff?: ResolvedFixedTariff | null;
  onReapplyFixedTariff?: () => void;
  onRecalculateTariff: () => void;
  onChangeBaseDailyRateAll: (rate: number) => void;
  onAdjustAllFlatsNightsDelta: (delta: number) => void;
  onChangePackageFixedTotal: (total: number) => void;
  onChangeCleaningFeeAll: (amount: number) => void;
  onRemoveCleaningFeeAll: () => void;
  onAddCleaningFeeAll: () => void;

  // Pagamento & WhatsApp
  isFaturadoBoleto: boolean;
  boletoTermDays: number;
  collectAtCheckin: boolean;
  whatsappPaymentMode: SimpleWhatsappPaymentMode;
  onChangeWhatsappPaymentMode: (mode: SimpleWhatsappPaymentMode) => void;
  sendWhatsappOnCreate: boolean;
  onChangeSendWhatsappOnCreate: (val: boolean) => void;

  // CRM
  saveBillingToCrm?: boolean;
  onChangeSaveBillingToCrm?: (val: boolean) => void;
  saveFixedRateToCrm?: boolean;
  onChangeSaveFixedRateToCrm?: (val: boolean) => void;

  // Valor no Cartão de Crédito (opcional: padrão +5%, sem acréscimo ou valor exato)
  cardPricingMode?: CardPricingMode;
  customCardAmount?: number | null;
  onChangeCardPricingMode?: (mode: CardPricingMode) => void;
  onChangeCustomCardAmount?: (amount: number | null) => void;

  submitAttempted: boolean;
}

function formatCentsMask(val: number | string | undefined | null): string {
  if (val === "" || val === undefined || val === null) return "";
  const num = Number(val);
  if (isNaN(num) || num === 0) return "";
  const cents = Math.round(Math.abs(num) * 100);
  if (cents === 0) return "";
  return (cents / 100).toLocaleString("pt-BR", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function parseCentsMask(raw: string): number {
  const digits = raw.replace(/\D/g, "");
  if (!digits) return 0;
  const cents = parseInt(digits, 10);
  if (isNaN(cents) || cents === 0) return 0;
  return Number((cents / 100).toFixed(2));
}

function keepCursorAtEnd(e: React.SyntheticEvent<HTMLInputElement>) {
  const target = e.currentTarget;
  requestAnimationFrame(() => {
    try {
      if (target.selectionStart === target.selectionEnd) {
        const len = target.value.length;
        target.setSelectionRange(len, len);
      }
    } catch {}
  });
}

function safeParseIso(str?: string): Date | null {
  if (!str || !/^\d{4}-\d{2}-\d{2}$/.test(str)) return null;
  const d = parseISO(str);
  if (isNaN(d.getTime())) return null;
  const yr = d.getFullYear();
  if (yr < 2000 || yr > 2100) return null;
  return d;
}

function fmtBrl(v: number): string {
  return (Number(v) || 0).toLocaleString("pt-BR", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export function SimplifiedMultiFlatSection({
  channel,
  requesterType,
  onSelectMultiFlatOrigin,
  onSwitchToAdvanced,
  companySelectorSlot,
  requesterName,
  requesterPhone,
  onChangeRequesterName,
  onChangeRequesterPhone,
  onSelectCrmRequester,
  searchIndexedCrm,
  onVerifyPhone,
  flats,
  onSetFlatCount,
  onRemoveFlat,
  differentDatesMode,
  onToggleDifferentDatesMode,
  onPrimaryDatesChange,
  onFlatDatesChange,
  onPatchFlat,
  onToggleRequesterIsGuest1,
  flatsList,
  reservationsList,
  blocksList,
  fairShareResult,
  loadingFairShare,
  isRangePickerOpen,
  rangePickerContent,
  onOpenRangePicker,
  onCloseRangePicker,
  includeBreakfast,
  onChangeBreakfastAll,
  packageTotalAmount,
  baseDailyRate,
  cleaningFeePerFlat,
  hasCleaningFee,
  isManualPrice,
  loadingTariffQuote,
  tariffQuote,
  activeFixedTariff,
  onReapplyFixedTariff,
  onRecalculateTariff,
  onChangeBaseDailyRateAll,
  onAdjustAllFlatsNightsDelta,
  onChangePackageFixedTotal,
  onChangeCleaningFeeAll,
  onRemoveCleaningFeeAll,
  onAddCleaningFeeAll,
  isFaturadoBoleto,
  boletoTermDays,
  collectAtCheckin,
  whatsappPaymentMode,
  onChangeWhatsappPaymentMode,
  sendWhatsappOnCreate,
  onChangeSendWhatsappOnCreate,
  cardPricingMode = "auto",
  customCardAmount = null,
  onChangeCardPricingMode,
  onChangeCustomCardAmount,
  saveBillingToCrm,
  onChangeSaveBillingToCrm,
  saveFixedRateToCrm,
  onChangeSaveFixedRateToCrm,
  submitAttempted,
}: SimplifiedMultiFlatSectionProps) {
  const uid = useId();
  const [showSolSuggestions, setShowSolSuggestions] = useState(false);

  const primaryFlat = flats[0];
  const checkinDate = primaryFlat?.checkinDate || "";
  const checkoutDate = primaryFlat?.checkoutDate || "";
  const isCompanyOrigin = requesterType === "company";
  const isOtaOrigin = channel === "booking" || channel === "airbnb";
  const activeOrigin: "whatsapp" | "company" | "booking" | "airbnb" =
    channel === "booking"
      ? "booking"
      : channel === "airbnb"
        ? "airbnb"
        : isCompanyOrigin
          ? "company"
          : "whatsapp";

  const nightsPrimary = useMemo(() => {
    const d1 = safeParseIso(checkinDate);
    const d2 = safeParseIso(checkoutDate);
    if (!d1 || !d2 || d2 <= d1) return Math.max(1, primaryFlat?.dailyRates?.length || 1);
    return Math.max(1, differenceInDays(d2, d1));
  }, [checkinDate, checkoutDate, primaryFlat?.dailyRates?.length]);

  const totalNightsAll = useMemo(
    () => flats.reduce((acc, fl) => acc + (fl.dailyRates?.length || 0), 0),
    [flats]
  );

  const totalCleaningAll = useMemo(
    () => round2Money(flats.reduce((acc, fl) => acc + getCleaningFeeSummary(fl.charges).cleaningFee, 0)),
    [flats]
  );

  const totalNightsSubAll = useMemo(
    () =>
      round2Money(
        flats.reduce(
          (acc, fl) => acc + (fl.dailyRates || []).reduce((s, d) => s + (Number(d.rate) || 0), 0),
          0
        )
      ),
    [flats]
  );

  const primaryAvail = useMemo(
    () =>
      evaluateSimpleFlatAvailability({
        flatsList,
        reservationsList,
        blocksList,
        fairShareResult,
        checkinDate,
        checkoutDate,
        flatId: primaryFlat?.flatId || "",
      }),
    [flatsList, reservationsList, blocksList, fairShareResult, checkinDate, checkoutDate, primaryFlat?.flatId]
  );

  const solCrmMatches = useMemo(
    () => (!isCompanyOrigin && requesterName.trim().length > 0 ? searchIndexedCrm(requesterName, true, 6) : []),
    [isCompanyOrigin, requesterName, searchIndexedCrm]
  );

  const showReqNameError =
    submitAttempted && !isCompanyOrigin && !requesterName.trim() && !String(primaryFlat?.guest1?.name || "").trim();
  const showDatesError = Boolean((checkinDate && checkoutDate && checkoutDate <= checkinDate) || (submitAttempted && (!checkinDate || !checkoutDate)));
  const showWhatsappPayControls = !isOtaOrigin && !isFaturadoBoleto && !collectAtCheckin;

  const originPills: Array<{ id: "whatsapp" | "company" | "booking" | "airbnb"; label: string; dot: string }> = [
    { id: "whatsapp", label: "WhatsApp Direto", dot: "bg-emerald-500" },
    { id: "company", label: "Empresa (PJ)", dot: "bg-[#C5A059]" },
    { id: "booking", label: "Booking.com", dot: "bg-sky-600" },
    { id: "airbnb", label: "Airbnb", dot: "bg-rose-600" },
  ];

  return (
    <div className="space-y-3.5">
      {/* ========================================================= */}
      {/* ORIGEM DO LOTE (4 pílulas rápidas) + SOLICITANTE/EMPRESA  */}
      {/* ========================================================= */}
      <fieldset className="p-3.5 rounded-2xl border-2 border-[#0F3D4C]/35 dark:border-[#C5A059]/40 bg-[#0F3D4C]/[0.03] dark:bg-[#091E26]/70 space-y-3">
        <legend className="sr-only">Origem e Solicitante do Pacote Multi-Flat</legend>
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="text-xs font-extrabold text-[#091E26] dark:text-[#E5C98B] flex items-center gap-1.5">
            <Package className="w-4 h-4 text-[#C5A059]" aria-hidden="true" />
            <span>Origem do Pacote Multi-Flat</span>
          </div>
          <Badge className="bg-[#091E26] text-[#E5C98B] border border-[#C5A059]/45 text-[10px] font-bold hover:bg-[#091E26]">
            {flats.length} Flats • 1 Localizador Único
          </Badge>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
          {originPills.map((pill) => {
            const active = activeOrigin === pill.id;
            const inputId = `${uid}-origin-${pill.id}`;
            return (
              <label
                key={pill.id}
                htmlFor={inputId}
                className={cn(
                  "flex items-center justify-between gap-1.5 px-2.5 py-2 min-h-[40px] rounded-xl border-2 cursor-pointer transition-all select-none focus-within:ring-2 focus-within:ring-[#0F3D4C] focus-within:ring-offset-1",
                  active
                    ? "border-[#0F3D4C] bg-[#0F3D4C] text-white shadow-xs dark:border-[#C5A059] dark:bg-[#0F3D4C]"
                    : "border-border bg-background hover:border-[#0F3D4C]/50 text-foreground"
                )}
              >
                <input
                  id={inputId}
                  type="radio"
                  name="simplified_multiflat_origin"
                  value={pill.id}
                  checked={active}
                  onChange={() => onSelectMultiFlatOrigin(pill.id)}
                  className="sr-only"
                />
                <span className="flex items-center gap-1.5 font-extrabold text-[11px] truncate">
                  <span className={cn("w-2 h-2 rounded-full shrink-0", pill.dot)} aria-hidden="true" />
                  <span className="truncate">{pill.label}</span>
                </span>
                {active && <Check className="w-3.5 h-3.5 text-[#E5C98B] shrink-0" aria-hidden="true" />}
              </label>
            );
          })}
        </div>

        {/* Se Empresa PJ, reutiliza o bloco de Empresa Parceira + Solicitante + Faturamento */}
        {isCompanyOrigin ? (
          companySelectorSlot
        ) : (
          <div className="pt-2 border-t border-border/60 space-y-2">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="text-[11px] font-extrabold text-foreground">
                Responsável / Solicitante do Pacote
              </span>
              <label className="flex items-center gap-1.5 text-[11px] font-bold text-[#0F3D4C] dark:text-[#E5C98B] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={Boolean(primaryFlat?.requesterIsGuest1)}
                  onChange={(e) => onToggleRequesterIsGuest1(e.target.checked)}
                  className="rounded border-[#0F3D4C]"
                />
                <span>Sou hóspede do Flat 1</span>
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 items-start">
              <div className="space-y-1 relative">
                <Label htmlFor={`${uid}-sol-name`} className="text-xs font-bold text-foreground block">
                  Nome do Solicitante <span className="text-rose-600" aria-hidden="true">*</span>
                </Label>
                <Input
                  id={`${uid}-sol-name`}
                  name="multiflat_requester_name"
                  type="text"
                  autoComplete="name"
                  enterKeyHint="next"
                  value={requesterName}
                  aria-invalid={showReqNameError ? "true" : "false"}
                  aria-describedby={showReqNameError ? `${uid}-sol-err` : undefined}
                  onChange={(e) => {
                    onChangeRequesterName(e.target.value);
                    setShowSolSuggestions(true);
                  }}
                  onFocus={() => {
                    if (requesterName.trim().length > 0) setShowSolSuggestions(true);
                  }}
                  onBlur={() => setTimeout(() => setShowSolSuggestions(false), 140)}
                  placeholder="Quem está reservando o pacote..."
                  className={cn(
                    "text-base sm:text-xs h-11 sm:h-9 bg-background",
                    showReqNameError && "border-rose-500 focus-visible:ring-rose-500"
                  )}
                />
                {showSolSuggestions && solCrmMatches.length > 0 && (
                  <div className="absolute left-0 right-0 top-full mt-1 bg-popover/95 backdrop-blur-sm border border-border shadow-2xl rounded-2xl z-50 overflow-hidden max-h-48 overflow-y-auto">
                    <div className="px-2.5 py-1 bg-muted/60 text-[10px] font-bold text-muted-foreground border-b">
                      Contatos no CRM ({solCrmMatches.length})
                    </div>
                    <div className="divide-y divide-border/40">
                      {solCrmMatches.map((g: any) => (
                        <button
                          key={g.id}
                          type="button"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => {
                            onSelectCrmRequester?.(g);
                            if (g.phone) onVerifyPhone?.(g.phone);
                            setShowSolSuggestions(false);
                          }}
                          className="w-full text-left p-2 hover:bg-[#0F3D4C]/10 transition-colors flex items-start gap-2 cursor-pointer"
                        >
                          <User className="w-3.5 h-3.5 text-[#0F3D4C] dark:text-[#E5C98B] shrink-0 mt-0.5" />
                          <div className="min-w-0 flex-1">
                            <div className="text-xs font-bold text-foreground truncate">
                              {getBestCrmGuestDisplayName(g)}
                            </div>
                            <div className="text-[10px] text-muted-foreground truncate">
                              {g.phone || "Sem telefone"}
                              {g.companyName ? ` • ${g.companyName}` : ""}
                            </div>
                          </div>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                {showReqNameError && (
                  <div id={`${uid}-sol-err`} className="text-[11px] font-semibold text-rose-700 dark:text-rose-300 flex items-center gap-1">
                    <AlertCircle className="w-3 h-3 shrink-0" aria-hidden="true" />
                    <span>Informe o nome do solicitante do pacote.</span>
                  </div>
                )}
              </div>

              <div className="space-y-1">
                <Label htmlFor={`${uid}-sol-phone`} className="text-xs font-bold text-foreground block">
                  WhatsApp do Solicitante <span className="text-[10.5px] font-normal text-muted-foreground">(p/ enviar PIX e links)</span>
                </Label>
                <Input
                  id={`${uid}-sol-phone`}
                  name="multiflat_requester_phone"
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel"
                  enterKeyHint="next"
                  value={requesterPhone}
                  onChange={(e) => onChangeRequesterPhone(formatSmartPhone(e.target.value))}
                  onBlur={() => {
                    if (requesterPhone.replace(/\D/g, "").length >= 10) onVerifyPhone?.(requesterPhone);
                  }}
                  placeholder="(22) 99999-9999"
                  className="text-base sm:text-xs h-11 sm:h-9 bg-background"
                />
              </div>
            </div>
          </div>
        )}
      </fieldset>

      {/* ========================================================= */}
      {/* 2. QUANTIDADE DE FLATS & PERÍODO                          */}
      {/* ========================================================= */}
      <div className="p-3.5 rounded-2xl border border-border bg-slate-50/80 dark:bg-slate-900/60 space-y-3">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="text-xs font-extrabold text-foreground flex items-center gap-1.5">
            <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-[#0F3D4C] text-white text-[10.5px] font-black">
              2
            </span>
            <span>Quantidade de Flats &amp; Período</span>
          </div>

          <div className="flex items-center gap-1.5 flex-wrap">
            <div className="flex items-center gap-1 bg-background border border-border rounded-xl p-0.5">
              {[2, 3, 4, 5].map((cnt) => (
                <button
                  key={cnt}
                  type="button"
                  onClick={() => onSetFlatCount(cnt)}
                  className={cn(
                    "h-7 px-2.5 rounded-lg text-xs font-black transition-all cursor-pointer",
                    flats.length === cnt
                      ? "bg-[#0F3D4C] text-white shadow-2xs"
                      : "text-muted-foreground hover:text-foreground hover:bg-muted/60"
                  )}
                >
                  {cnt}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-0.5 bg-background border border-border rounded-xl p-0.5">
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={flats.length <= 2}
                onClick={() => onSetFlatCount(Math.max(2, flats.length - 1))}
                aria-label="Diminuir quantidade de flats"
                className="h-7 w-7 p-0 cursor-pointer"
              >
                <Minus className="w-3.5 h-3.5" />
              </Button>
              <span className="px-2 text-xs font-black tabular-nums">{flats.length} flats</span>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={flats.length >= 19}
                onClick={() => onSetFlatCount(Math.min(19, flats.length + 1))}
                aria-label="Aumentar quantidade de flats"
                className="h-7 w-7 p-0 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
              </Button>
            </div>
          </div>
        </div>

        {/* Período principal */}
        <Popover
          open={isRangePickerOpen}
          onOpenChange={(open) => {
            if (!open) onCloseRangePicker();
          }}
        >
          <PopoverAnchor asChild>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <Label htmlFor={`${uid}-cin`} className="text-xs font-bold text-foreground block">
                  Check-in {differentDatesMode ? "(Base / Flat 1)" : "(Todos os flats)"} <span className="text-rose-600" aria-hidden="true">*</span>
                </Label>
                <div className="relative flex items-center">
                  <Input
                    id={`${uid}-cin`}
                    name="multiflat_checkin"
                    type="date"
                    value={checkinDate}
                    min="2020-01-01"
                    max="2099-12-31"
                    aria-invalid={showDatesError ? "true" : "false"}
                    onChange={(e) => {
                      const val = e.target.value;
                      const dCin = safeParseIso(val);
                      const dCout = safeParseIso(checkoutDate);
                      let targetCout = checkoutDate;
                      if (dCin && (!dCout || dCout <= dCin)) {
                        targetCout = format(addDays(dCin, 1), "yyyy-MM-dd");
                      }
                      onPrimaryDatesChange(val, targetCout);
                    }}
                    className={cn(
                      "text-base sm:text-xs h-11 sm:h-9 w-full bg-background pr-9 pl-2.5 [&::-webkit-calendar-picker-indicator]:opacity-0 [&::-webkit-calendar-picker-indicator]:pointer-events-none [&::-webkit-calendar-picker-indicator]:absolute [&::-webkit-calendar-picker-indicator]:right-0 [&::-webkit-calendar-picker-indicator]:w-8",
                      showDatesError && "border-rose-500"
                    )}
                  />
                  <button
                    type="button"
                    onClick={() => onOpenRangePicker(checkinDate)}
                    className="absolute right-1.5 z-10 p-1.5 text-emerald-600 hover:text-emerald-700 dark:text-emerald-400 cursor-pointer rounded"
                    aria-label="Abrir calendário pelo check-in"
                  >
                    <CalendarIcon className="w-4 h-4" aria-hidden="true" />
                  </button>
                </div>
              </div>

              <div className="space-y-1">
                <Label htmlFor={`${uid}-cout`} className="text-xs font-bold text-foreground block">
                  Check-out {differentDatesMode ? "(Base / Flat 1)" : "(Todos os flats)"} <span className="text-rose-600" aria-hidden="true">*</span>
                </Label>
                <div className="relative flex items-center">
                  <Input
                    id={`${uid}-cout`}
                    name="multiflat_checkout"
                    type="date"
                    value={checkoutDate}
                    min="2020-01-01"
                    max="2099-12-31"
                    aria-invalid={showDatesError ? "true" : "false"}
                    onChange={(e) => onPrimaryDatesChange(checkinDate, e.target.value)}
                    className={cn(
                      "text-base sm:text-xs h-11 sm:h-9 w-full bg-background pr-9 pl-2.5 [&::-webkit-calendar-picker-indicator]:opacity-0 [&::-webkit-calendar-picker-indicator]:pointer-events-none [&::-webkit-calendar-picker-indicator]:absolute [&::-webkit-calendar-picker-indicator]:right-0 [&::-webkit-calendar-picker-indicator]:w-8",
                      showDatesError && "border-rose-500"
                    )}
                  />
                  <button
                    type="button"
                    onClick={() => onOpenRangePicker(checkinDate || checkoutDate)}
                    className="absolute right-1.5 z-10 p-1.5 text-rose-600 hover:text-rose-700 dark:text-rose-400 cursor-pointer rounded"
                    aria-label="Abrir calendário pelo check-out"
                  >
                    <CalendarIcon className="w-4 h-4" aria-hidden="true" />
                  </button>
                </div>
              </div>
            </div>
          </PopoverAnchor>
          <PopoverContent
            align="center"
            side="bottom"
            sideOffset={8}
            className="z-[70] w-[310px] sm:w-[330px] max-w-[calc(100vw-2rem)] p-3 bg-popover border border-border shadow-2xl rounded-2xl"
          >
            {isRangePickerOpen ? rangePickerContent : null}
          </PopoverContent>
        </Popover>

        <div className="flex items-center justify-between gap-2 flex-wrap pt-1 text-[11px]">
          <div className="flex items-center gap-2 flex-wrap">
            <Badge variant="outline" className="text-[11px] font-bold bg-background">
              <CalendarDays className="w-3 h-3 mr-1 text-[#0F3D4C] dark:text-[#E5C98B]" />
              {differentDatesMode
                ? `${totalNightsAll} diárias no total`
                : `${nightsPrimary} ${nightsPrimary === 1 ? "diária" : "diárias"} × ${flats.length} flats = ${totalNightsAll} diárias`}
            </Badge>
            {!loadingFairShare && primaryAvail.availableCount < flats.length && !differentDatesMode && (
              <span className="text-rose-600 dark:text-rose-400 font-bold flex items-center gap-1">
                <AlertCircle className="w-3.5 h-3.5" />
                Apenas {primaryAvail.availableCount} flat(s) livre(s) neste período
              </span>
            )}
          </div>

          <button
            type="button"
            aria-pressed={differentDatesMode}
            onClick={() => onToggleDifferentDatesMode(!differentDatesMode)}
            className={cn(
              "px-2.5 py-1 rounded-lg border text-[11px] font-bold transition-colors cursor-pointer",
              differentDatesMode
                ? "bg-[#0F3D4C] text-white border-[#0F3D4C]"
                : "bg-background text-[#0F3D4C] dark:text-[#E5C98B] border-[#0F3D4C]/35 hover:border-[#0F3D4C]"
            )}
          >
            {differentDatesMode ? "✓ Datas diferentes por flat (ativo)" : "📅 Datas diferentes por flat?"}
          </button>
        </div>
      </div>

      {/* ========================================================= */}
      {/* 3. LISTA COMPACTA DE FLATS & HÓSPEDES                     */}
      {/* ========================================================= */}
      <div className="p-3.5 rounded-2xl border border-border bg-slate-50/80 dark:bg-slate-900/60 space-y-2.5">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="text-xs font-extrabold text-foreground flex items-center gap-1.5">
            <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-[#0F3D4C] text-white text-[10.5px] font-black">
              3
            </span>
            <span>Apartamentos &amp; Hóspedes ({flats.length} Flats)</span>
          </div>
          <span className="text-[10.5px] text-muted-foreground">
            Nome/WhatsApp opcionais — em branco entra como <strong>A definir</strong> (link único)
          </span>
        </div>

        <div className="space-y-2">
          {flats.map((fl, idx) => {
            const effCin = idx > 0 && fl.sameDatesAsPrimary && !differentDatesMode ? checkinDate : fl.checkinDate;
            const effCout = idx > 0 && fl.sameDatesAsPrimary && !differentDatesMode ? checkoutDate : fl.checkoutDate;
            const flAvail = evaluateSimpleFlatAvailability({
              flatsList,
              reservationsList,
              blocksList,
              fairShareResult,
              checkinDate: effCin,
              checkoutDate: effCout,
              flatId: fl.flatId,
            });
            const usedIdsByOthers = new Set(
              flats
                .filter((other, oIdx) => {
                  if (other.uid === fl.uid || !other.flatId || other.flatId === "auto") return false;
                  const oCin = oIdx > 0 && other.sameDatesAsPrimary && !differentDatesMode ? checkinDate : other.checkinDate;
                  const oCout = oIdx > 0 && other.sameDatesAsPrimary && !differentDatesMode ? checkoutDate : other.checkoutDate;
                  return effCin < oCout && effCout > oCin;
                })
                .map((o) => String(o.flatId))
            );
            const isDupInBatch = Boolean(fl.flatId && fl.flatId !== "auto" && usedIdsByOthers.has(String(fl.flatId)));
            const flNightsSum = round2Money((fl.dailyRates || []).reduce((s, d) => s + (Number(d.rate) || 0), 0));
            const flChargesSum = round2Money((fl.charges || []).reduce((s, c) => s + (Number(c.amount) || 0), 0));
            const flSub = Math.max(0, round2Money(flNightsSum + flChargesSum));
            const lockedToRequester = idx === 0 && !isCompanyOrigin && Boolean(fl.requesterIsGuest1);

            return (
              <div
                key={fl.uid}
                className={cn(
                  "p-2.5 rounded-xl bg-background border space-y-2 transition-colors",
                  isDupInBatch || (fl.flatId && fl.flatId !== "auto" && !flAvail.isSelectedAvailable)
                    ? "border-rose-400 bg-rose-50/30 dark:bg-rose-950/20"
                    : "border-border"
                )}
              >
                {/* Linha superior: Flat # + Seletor Apt + 1/2/3 Hósp + Casal/Twin + Colchão Extra + Subtotal */}
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-1.5 flex-wrap flex-1 min-w-0">
                    <Badge className="bg-[#091E26] text-[#E5C98B] border border-[#C5A059]/45 text-[10px] font-black px-2 py-0.5 hover:bg-[#091E26] shrink-0">
                      Flat {idx + 1}
                    </Badge>

                    <div className="w-40 sm:w-44 min-w-0">
                      <Select
                        value={fl.flatId || "auto"}
                        onValueChange={(val) => onPatchFlat(fl.uid, { flatId: val })}
                      >
                        <SelectTrigger
                          aria-label={`Apartamento do Flat ${idx + 1}`}
                          className={cn(
                            "h-8 text-xs font-bold bg-background",
                            (isDupInBatch || (fl.flatId !== "auto" && !flAvail.isSelectedAvailable)) && "border-rose-500 text-rose-700"
                          )}
                        >
                          <SelectValue placeholder="Automático" />
                        </SelectTrigger>
                        <SelectContent className="max-h-60">
                          <SelectItem value="auto">⚡ Automático (Quarto da Vez)</SelectItem>
                          {flAvail.effectiveFlatsList.map((f: any) => {
                            const takenHere = usedIdsByOthers.has(String(f.id));
                            const fStat = flAvail.matchingFairShare?.allStats?.find(
                              (s: any) => Number(s.flat?.id) === Number(f.id)
                            );
                            const isFree = fStat ? Boolean(fStat.isAvailable) : Boolean(flAvail.localByFlatId[String(f.id)]?.isAvailable ?? true);
                            return (
                              <SelectItem key={f.id} value={String(f.id)}>
                                <span className="font-bold">Apt {f.number}</span>
                                <span className="ml-1.5 text-[10px] opacity-80">
                                  {takenHere
                                    ? "⚠️ já no lote"
                                    : !isFree
                                      ? "🔴 ocupado"
                                      : "🟢 livre"}
                                </span>
                              </SelectItem>
                            );
                          })}
                        </SelectContent>
                      </Select>
                    </div>

                    {/* 1, 2 ou 3 Hóspedes */}
                    <div className="inline-flex rounded-lg border border-border p-0.5 bg-muted/40 shrink-0">
                      {(["1", "2", "3"] as const).map((cnt) => (
                        <button
                          key={cnt}
                          type="button"
                          aria-pressed={fl.guestCount === cnt}
                          onClick={() =>
                            onPatchFlat(fl.uid, {
                              guestCount: cnt,
                              extraMattress:
                                cnt === "3"
                                  ? true
                                  : fl.guestCount === "3"
                                    ? false
                                    : Boolean(fl.extraMattress),
                            })
                          }
                          className={cn(
                            "h-6 px-2 rounded-md text-[10.5px] font-extrabold transition-colors cursor-pointer flex items-center gap-0.5",
                            fl.guestCount === cnt
                              ? "bg-[#0F3D4C] text-white"
                              : "text-muted-foreground hover:text-foreground"
                          )}
                          title={
                            cnt === "3"
                              ? "3 hóspedes (marca Colchão Extra automaticamente)"
                              : `${cnt} ${cnt === "1" ? "hóspede" : "hóspedes"}`
                          }
                        >
                          {cnt === "1" ? <User className="w-3 h-3" /> : <Users className="w-3 h-3" />}
                          <span>{cnt}</span>
                        </button>
                      ))}
                    </div>

                    {/* Casal / 2 Solteiro */}
                    <button
                      type="button"
                      aria-pressed={Boolean(fl.twinBeds)}
                      onClick={() => onPatchFlat(fl.uid, { twinBeds: !fl.twinBeds })}
                      className={cn(
                        "h-7 px-2 rounded-lg border text-[10.5px] font-bold transition-colors cursor-pointer flex items-center gap-1 shrink-0",
                        fl.twinBeds
                          ? "bg-[#C5A059]/20 border-[#C5A059] text-[#091E26] dark:text-[#E5C98B]"
                          : "bg-background border-border text-muted-foreground hover:text-foreground"
                      )}
                      title="Alternar entre Cama de Casal e 2 Camas de Solteiro"
                    >
                      <BedDouble className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span>{fl.twinBeds ? "2 Solteiro" : "Casal"}</span>
                    </button>

                    {/* Colchão Extra (marcado automaticamente com 3 hóspedes; opcional para 1-2) */}
                    {(() => {
                      const isThreeGuests = fl.guestCount === "3";
                      const extraMattressActive = Boolean(fl.extraMattress || isThreeGuests);
                      return (
                        <button
                          type="button"
                          aria-pressed={extraMattressActive}
                          onClick={() => {
                            if (isThreeGuests) {
                              if (!fl.extraMattress) onPatchFlat(fl.uid, { extraMattress: true });
                              return;
                            }
                            onPatchFlat(fl.uid, { extraMattress: !fl.extraMattress });
                          }}
                          className={cn(
                            "h-7 px-2 rounded-lg border text-[10.5px] font-bold transition-colors flex items-center gap-1 shrink-0",
                            extraMattressActive
                              ? "bg-[#091E26] border-[#C5A059]/70 text-[#E5C98B] shadow-xs"
                              : "bg-background border-border text-muted-foreground hover:text-foreground hover:border-[#0F3D4C]/40",
                            isThreeGuests ? "cursor-default" : "cursor-pointer"
                          )}
                          title={
                            isThreeGuests
                              ? "Colchão Extra marcado automaticamente para 3 hóspedes"
                              : "Marcar ou desmarcar Colchão Extra neste flat"
                          }
                        >
                          {extraMattressActive ? (
                            <Check className="w-3 h-3 text-[#E5C98B] shrink-0" aria-hidden="true" />
                          ) : (
                            <Plus className="w-3 h-3 shrink-0" aria-hidden="true" />
                          )}
                          <span>Colchão Extra</span>
                        </button>
                      );
                    })()}
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <span className="text-xs font-black text-[#0F3D4C] dark:text-[#E5C98B] tabular-nums">
                      R$ {fmtBrl(flSub)}
                    </span>
                    {flats.length > 2 && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => (onRemoveFlat ? onRemoveFlat(fl.uid) : onSetFlatCount(flats.length - 1))}
                        aria-label={`Remover Flat ${idx + 1}`}
                        className="h-6 w-6 p-0 text-muted-foreground hover:text-rose-600 cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                      </Button>
                    )}
                  </div>
                </div>

                {/* Datas individuais quando modo "Datas diferentes por flat" estiver ativo */}
                {differentDatesMode && (
                  <div className="grid grid-cols-2 gap-2 pt-1">
                    <div>
                      <Label htmlFor={`${uid}-f${idx}-cin`} className="text-[10px] font-bold text-muted-foreground">
                        Entrada Flat {idx + 1}
                      </Label>
                      <Input
                        id={`${uid}-f${idx}-cin`}
                        type="date"
                        value={effCin}
                        onChange={(e) => {
                          const v = e.target.value;
                          const d1 = safeParseIso(v);
                          const d2 = safeParseIso(effCout);
                          const nextOut = d1 && (!d2 || d2 <= d1) ? format(addDays(d1, 1), "yyyy-MM-dd") : effCout;
                          onFlatDatesChange(fl.uid, v, nextOut);
                        }}
                        className="h-8 text-xs bg-background"
                      />
                    </div>
                    <div>
                      <Label htmlFor={`${uid}-f${idx}-cout`} className="text-[10px] font-bold text-muted-foreground">
                        Saída Flat {idx + 1}
                      </Label>
                      <Input
                        id={`${uid}-f${idx}-cout`}
                        type="date"
                        value={effCout}
                        onChange={(e) => onFlatDatesChange(fl.uid, effCin, e.target.value)}
                        className="h-8 text-xs bg-background"
                      />
                    </div>
                  </div>
                )}

                {/* Hóspede 1 opcional (se vazio -> "A definir") */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <Input
                    type="text"
                    aria-label={`Nome do Hóspede do Flat ${idx + 1} (opcional)`}
                    disabled={lockedToRequester}
                    value={lockedToRequester ? requesterName : fl.guest1.name}
                    onChange={(e) =>
                      onPatchFlat(fl.uid, {
                        informGuestsLater: !e.target.value.trim(),
                        guest1: { ...fl.guest1, guestId: "manual", name: e.target.value },
                      })
                    }
                    placeholder={
                      lockedToRequester
                        ? "Mesmo nome do Solicitante"
                        : `Hóspede Flat ${idx + 1} (vazio = A definir via link)`
                    }
                    className="h-8 text-xs bg-background"
                  />
                  <Input
                    type="tel"
                    inputMode="tel"
                    aria-label={`WhatsApp do Hóspede do Flat ${idx + 1} (opcional)`}
                    disabled={lockedToRequester}
                    value={lockedToRequester ? requesterPhone : fl.guest1.phone}
                    onChange={(e) =>
                      onPatchFlat(fl.uid, {
                        guest1: { ...fl.guest1, phone: formatSmartPhone(e.target.value) },
                      })
                    }
                    placeholder="WhatsApp (opcional)"
                    className="h-8 text-xs bg-background"
                  />
                </div>

                {(isDupInBatch || (fl.flatId && fl.flatId !== "auto" && !flAvail.isSelectedAvailable)) && (
                  <div className="text-[11px] font-semibold text-rose-700 dark:text-rose-300 flex items-center gap-1">
                    <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      {isDupInBatch
                        ? "Este apartamento já está escolhido em outro flat deste lote no mesmo período."
                        : `Apt ${flAvail.resolvedSelectedFlatNumber} indisponível nestas datas. Selecione outro livre ou Automático.`}
                    </span>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* ========================================================= */}
      {/* 4. CAFÉ DA MANHÃ DO LOTE                                  */}
      {/* ========================================================= */}
      <fieldset className="p-3.5 rounded-2xl border border-border bg-slate-50/80 dark:bg-slate-900/60 space-y-2">
        <legend className="sr-only">Café da Manhã do Pacote</legend>
        <div aria-hidden="true" className="text-xs font-extrabold text-foreground flex items-center gap-1.5">
          <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-[#0F3D4C] text-white text-[10.5px] font-black">
            4
          </span>
          <span>Café da Manhã (Todos os {flats.length} Flats)</span>
        </div>
        <div className="grid grid-cols-2 gap-2.5">
          <label
            htmlFor={`${uid}-bf-no`}
            className={cn(
              "flex items-center justify-between gap-2 px-3 py-2 min-h-[44px] rounded-xl border-2 cursor-pointer transition-all select-none",
              !includeBreakfast
                ? "border-[#0F3D4C] bg-[#0F3D4C]/[0.06] dark:bg-[#091E26] text-foreground shadow-xs"
                : "border-border bg-background hover:border-[#0F3D4C]/40"
            )}
          >
            <input
              id={`${uid}-bf-no`}
              type="radio"
              name="multiflat_breakfast"
              checked={!includeBreakfast}
              onChange={() => onChangeBreakfastAll(false)}
              className="sr-only"
            />
            <span className="font-extrabold text-xs">Sem Café</span>
            {!includeBreakfast && <Check className="w-4 h-4 text-[#0F3D4C] dark:text-[#E5C98B]" />}
          </label>
          <label
            htmlFor={`${uid}-bf-yes`}
            className={cn(
              "flex items-center justify-between gap-2 px-3 py-2 min-h-[44px] rounded-xl border-2 cursor-pointer transition-all select-none",
              includeBreakfast
                ? "border-amber-600 bg-amber-50 dark:bg-amber-950/50 text-amber-950 dark:text-amber-100 shadow-xs"
                : "border-border bg-background hover:border-amber-400/70"
            )}
          >
            <input
              id={`${uid}-bf-yes`}
              type="radio"
              name="multiflat_breakfast"
              checked={includeBreakfast}
              onChange={() => onChangeBreakfastAll(true)}
              className="sr-only"
            />
            <span className="flex items-center gap-1.5 font-extrabold text-xs">
              <Coffee className="w-4 h-4 text-amber-600 dark:text-amber-400" />
              <span>Com Café</span>
            </span>
            {includeBreakfast && <Check className="w-4 h-4 text-amber-600 dark:text-amber-400" />}
          </label>
        </div>
      </fieldset>

      {/* ========================================================= */}
      {/* 5. VALORES CONSOLIDADOS DO PACOTE                         */}
      {/* ========================================================= */}
      <div className="p-3.5 rounded-2xl border border-[#C5A059]/45 bg-[#0F3D4C]/[0.03] dark:bg-[#091E26]/65 space-y-3">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="text-xs font-extrabold text-foreground flex items-center gap-1.5 flex-wrap">
            <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-[#0F3D4C] text-white text-[10.5px] font-black">
              5
            </span>
            <DollarSign className="w-3.5 h-3.5 text-[#C5A059] -ml-0.5" />
            <span>Valores do Pacote ({flats.length} Flats)</span>
            {loadingTariffQuote ? (
              <Badge variant="outline" className="text-[10px] font-semibold gap-1 bg-background">
                <RefreshCw className="w-2.5 h-2.5 animate-spin" />
                Tarifário...
              </Badge>
            ) : activeFixedTariff && !isManualPrice ? (
              <Badge className="text-[10px] font-bold bg-[#091E26] text-[#E5C98B] border border-[#C5A059]/45">
                💎 Tarifa Fixa ({activeFixedTariff.sourceLabel})
              </Badge>
            ) : isManualPrice ? (
              <Badge variant="outline" className="text-[10px] font-bold bg-amber-500/15 text-amber-800 dark:text-amber-200 border-amber-400/50">
                Editado manualmente
              </Badge>
            ) : tariffQuote ? (
              <Badge variant="outline" className="text-[10px] font-bold bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30">
                ✓ Tarifário aplicado
              </Badge>
            ) : null}
          </div>

          <div className="flex items-center gap-1.5">
            {activeFixedTariff && isManualPrice && onReapplyFixedTariff ? (
              <Button
                type="button"
                size="sm"
                onClick={onReapplyFixedTariff}
                className="h-7 px-2.5 text-[11px] font-bold bg-[#0F3D4C] hover:bg-[#091E26] text-white cursor-pointer"
              >
                💎 Reaplicar Tarifa Fixa
              </Button>
            ) : (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={loadingTariffQuote}
                onClick={onRecalculateTariff}
                className="h-7 px-2.5 text-[11px] font-bold gap-1 cursor-pointer"
              >
                <RefreshCw className={cn("w-3 h-3", loadingTariffQuote && "animate-spin")} />
                <span>Recalcular Tarifário</span>
              </Button>
            )}
          </div>
        </div>

        {/* Diária base <-> Total Fechado do Pacote */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 items-start">
          <div className="space-y-1">
            <Label htmlFor={`${uid}-rate`} className="text-xs font-bold text-foreground block">
              Diária Base (por flat)
            </Label>
            <div className="relative">
              <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-bold text-muted-foreground pointer-events-none">
                R$
              </span>
              <Input
                id={`${uid}-rate`}
                name="multiflat_base_daily_rate"
                type="text"
                inputMode="numeric"
                placeholder="0,00"
                value={formatCentsMask(baseDailyRate)}
                onFocus={keepCursorAtEnd}
                onClick={keepCursorAtEnd}
                onChange={(e) => onChangeBaseDailyRateAll(parseCentsMask(e.target.value))}
                className="text-base sm:text-sm h-11 sm:h-10 pl-9 pr-3 font-extrabold text-right bg-background"
              />
            </div>
            <div className="flex items-center gap-1 pt-0.5">
              <button
                type="button"
                onClick={() => onAdjustAllFlatsNightsDelta(-10)}
                className="h-6 px-2 rounded-md border border-border bg-background hover:border-[#0F3D4C] text-[10.5px] font-extrabold cursor-pointer"
              >
                −R$ 10
              </button>
              <button
                type="button"
                onClick={() => onAdjustAllFlatsNightsDelta(10)}
                className="h-6 px-2 rounded-md border border-[#C5A059]/60 bg-[#0F3D4C]/[0.06] dark:bg-[#091E26] hover:bg-[#0F3D4C] hover:text-white text-[10.5px] font-extrabold text-[#0F3D4C] dark:text-[#E5C98B] cursor-pointer"
              >
                +R$ 10
              </button>
              <button
                type="button"
                onClick={() => onAdjustAllFlatsNightsDelta(20)}
                className="h-6 px-2 rounded-md border border-[#C5A059]/50 bg-background hover:border-[#0F3D4C] text-[10.5px] font-bold text-[#0F3D4C] dark:text-[#E5C98B] cursor-pointer"
              >
                +R$ 20
              </button>
            </div>
          </div>

          <div className="space-y-1">
            <Label htmlFor={`${uid}-pkg-total`} className="text-xs font-bold text-[#0F3D4C] dark:text-[#E5C98B] block">
              Total Fechado do Pacote ({flats.length} Flats)
            </Label>
            <div className="relative">
              <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-bold text-[#0F3D4C] dark:text-[#E5C98B] pointer-events-none">
                R$
              </span>
              <Input
                id={`${uid}-pkg-total`}
                name="multiflat_package_total"
                type="text"
                inputMode="numeric"
                placeholder="0,00"
                value={formatCentsMask(packageTotalAmount)}
                onFocus={keepCursorAtEnd}
                onClick={keepCursorAtEnd}
                onChange={(e) => onChangePackageFixedTotal(parseCentsMask(e.target.value))}
                className="text-base sm:text-sm h-11 sm:h-10 pl-9 pr-3 font-black text-right bg-background border-[#0F3D4C]/45 dark:border-[#C5A059]/50 text-[#0F3D4C] dark:text-[#E5C98B]"
              />
            </div>
            <span className="text-[10px] text-muted-foreground block">
              Ao editar o total, o valor é rateado automaticamente entre todos os flats.
            </span>
          </div>
        </div>

        {/* Taxa de Limpeza por Flat */}
        {hasCleaningFee ? (
          <div className="p-2.5 rounded-xl bg-background border border-border flex items-center justify-between gap-2 flex-wrap">
            <Label htmlFor={`${uid}-clean`} className="text-xs font-bold text-foreground flex items-center gap-1.5">
              <span aria-hidden="true">🧹</span>
              <span>Taxa de Limpeza (por flat • total R$ {fmtBrl(totalCleaningAll)})</span>
            </Label>
            <div className="flex items-center gap-1.5 ml-auto">
              <div className="relative w-28">
                <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[11px] font-bold text-muted-foreground pointer-events-none">
                  R$
                </span>
                <Input
                  id={`${uid}-clean`}
                  type="text"
                  inputMode="numeric"
                  placeholder="0,00"
                  value={formatCentsMask(cleaningFeePerFlat)}
                  onFocus={keepCursorAtEnd}
                  onClick={keepCursorAtEnd}
                  onChange={(e) => onChangeCleaningFeeAll(parseCentsMask(e.target.value))}
                  className="text-base sm:text-xs h-9 sm:h-8 pl-8 pr-2 font-bold text-right bg-background"
                />
              </div>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={onRemoveCleaningFeeAll}
                aria-label="Remover taxa de limpeza de todos os flats"
                className="h-8 w-8 p-0 text-muted-foreground hover:text-rose-600 cursor-pointer"
              >
                <Trash2 className="w-4 h-4" />
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
            <span>Sem taxa de limpeza nos flats do pacote.</span>
            <button
              type="button"
              onClick={onAddCleaningFeeAll}
              className="font-bold text-[#0F3D4C] dark:text-[#E5C98B] hover:underline flex items-center gap-1 cursor-pointer"
            >
              <Plus className="w-3 h-3" />
              <span>Adicionar Limpeza em Todos</span>
            </button>
          </div>
        )}

        {/* Resumo Consolidado do Pacote */}
        <div className="pt-2 border-t border-border/60 flex items-center justify-between gap-2 flex-wrap text-[11px] text-muted-foreground">
          <span>
            {flats.length} flats • {totalNightsAll} diárias (R$ {fmtBrl(totalNightsSubAll)})
            {totalCleaningAll > 0 ? ` + Limpeza (R$ ${fmtBrl(totalCleaningAll)})` : ""}
          </span>
          <span className="font-black text-xs text-[#091E26] dark:text-[#E5C98B]">
            Total do Pacote: R$ {fmtBrl(packageTotalAmount)}
          </span>
        </div>

        {/* Regra de Valor no Cartão de Crédito (apenas quando não OTA/Boleto) */}
        {!isOtaOrigin && !isFaturadoBoleto && onChangeCardPricingMode && onChangeCustomCardAmount && packageTotalAmount > 0 && (
          <CardPricingControl
            mode={cardPricingMode}
            customCardAmount={customCardAmount}
            pixTotalAmount={packageTotalAmount}
            isPackage
            compact
            onChangeMode={onChangeCardPricingMode}
            onChangeCustomCardAmount={onChangeCustomCardAmount}
          />
        )}

        {/* Salvar padrões CRM */}
        {!isOtaOrigin && (onChangeSaveBillingToCrm || onChangeSaveFixedRateToCrm) && (
          <div className="pt-2 border-t border-border/60 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-[11px]">
            {onChangeSaveBillingToCrm && (
              <label className="flex items-center gap-1.5 cursor-pointer text-foreground font-semibold">
                <input
                  type="checkbox"
                  checked={Boolean(saveBillingToCrm)}
                  onChange={(e) => onChangeSaveBillingToCrm(e.target.checked)}
                  className="rounded"
                />
                <span>Salvar faturamento como padrão no CRM</span>
              </label>
            )}
            {onChangeSaveFixedRateToCrm && (
              <label className="flex items-center gap-1.5 cursor-pointer text-amber-800 dark:text-amber-300 font-semibold">
                <input
                  type="checkbox"
                  checked={Boolean(saveFixedRateToCrm)}
                  onChange={(e) => onChangeSaveFixedRateToCrm(e.target.checked)}
                  className="rounded border-amber-500"
                />
                <span>💎 Fixar tarifa no CRM</span>
              </label>
            )}
          </div>
        )}
      </div>

      {/* ========================================================= */}
      {/* 6. PAGAMENTO, STATUS & ENVIO WHATSAPP                     */}
      {/* ========================================================= */}
      <div className="p-3.5 rounded-2xl border border-border bg-slate-50/80 dark:bg-slate-900/60 space-y-2.5">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="text-xs font-extrabold text-foreground flex items-center gap-1.5">
            <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-[#0F3D4C] text-white text-[10.5px] font-black">
              6
            </span>
            <span>Pagamento &amp; Status do Pacote</span>
          </div>

          {isOtaOrigin ? (
            <Badge className="text-[10px] font-bold bg-emerald-600 text-white">
              ✓ Confirmada • Pago ({channel === "booking" ? "Booking.com" : "Airbnb"})
            </Badge>
          ) : isFaturadoBoleto ? (
            <Badge className="text-[10px] font-bold bg-amber-600 text-white">
              🏦 Confirmada • Faturado Boleto ({boletoTermDays}d)
            </Badge>
          ) : collectAtCheckin ? (
            <Badge className="text-[10px] font-bold bg-amber-600 text-white">
              🏨 Confirmada • Cobrar no Check-in
            </Badge>
          ) : whatsappPaymentMode === "pre_reserva" ? (
            <Badge className="text-[10px] font-bold bg-amber-600 text-white">
              ⏳ Pré-Reserva (2h) • 1 PIX Único
            </Badge>
          ) : (
            <Badge className="text-[10px] font-bold bg-emerald-600 text-white">
              ✓ Confirmada • Pago Integral
            </Badge>
          )}
        </div>

        {showWhatsappPayControls && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <label
              htmlFor={`${uid}-pay-pre`}
              className={cn(
                "flex items-center justify-between gap-2 px-3 py-2.5 min-h-[50px] rounded-xl border-2 cursor-pointer transition-all select-none",
                whatsappPaymentMode === "pre_reserva"
                  ? "border-amber-600 bg-amber-50 dark:bg-amber-950/60 text-amber-950 dark:text-amber-100"
                  : "border-border bg-background hover:border-amber-400"
              )}
            >
              <input
                id={`${uid}-pay-pre`}
                type="radio"
                name="multiflat_payment_mode"
                checked={whatsappPaymentMode === "pre_reserva"}
                onChange={() => onChangeWhatsappPaymentMode("pre_reserva")}
                className="sr-only"
              />
              <div className="min-w-0">
                <span className="flex items-center gap-1.5 font-extrabold text-xs">
                  <Clock className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                  <span>Pré-Reserva (2h)</span>
                  <span className="text-[9px] px-1.5 py-0.5 rounded-full bg-amber-200/90 dark:bg-amber-900 text-amber-950 dark:text-amber-100">
                    Padrão
                  </span>
                </span>
                <span className="text-[10.5px] text-muted-foreground block mt-0.5">
                  Gera 1 PIX Único de R$ {fmtBrl(packageTotalAmount)}
                </span>
              </div>
              {whatsappPaymentMode === "pre_reserva" && <Check className="w-4 h-4 text-amber-600 shrink-0" />}
            </label>

            <label
              htmlFor={`${uid}-pay-paid`}
              className={cn(
                "flex items-center justify-between gap-2 px-3 py-2.5 min-h-[50px] rounded-xl border-2 cursor-pointer transition-all select-none",
                whatsappPaymentMode === "paid"
                  ? "border-emerald-600 bg-emerald-50 dark:bg-emerald-950/60 text-emerald-950 dark:text-emerald-100"
                  : "border-border bg-background hover:border-emerald-400"
              )}
            >
              <input
                id={`${uid}-pay-paid`}
                type="radio"
                name="multiflat_payment_mode"
                checked={whatsappPaymentMode === "paid"}
                onChange={() => onChangeWhatsappPaymentMode("paid")}
                className="sr-only"
              />
              <div className="min-w-0">
                <span className="flex items-center gap-1.5 font-extrabold text-xs">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  <span>Já Pago</span>
                </span>
                <span className="text-[10.5px] text-muted-foreground block mt-0.5">
                  Confirma os {flats.length} flats na hora
                </span>
              </div>
              {whatsappPaymentMode === "paid" && <Check className="w-4 h-4 text-emerald-600 shrink-0" />}
            </label>
          </div>
        )}

        {/* Checkbox discreto de disparo automático WhatsApp + atalho Avançado */}
        <div className="pt-2 border-t border-border/60 flex items-center justify-between gap-2 flex-wrap text-[11px]">
          <label className="flex items-center gap-1.5 cursor-pointer font-semibold text-foreground select-none">
            <input
              type="checkbox"
              checked={sendWhatsappOnCreate}
              onChange={(e) => onChangeSendWhatsappOnCreate(e.target.checked)}
              className="rounded border-[#0F3D4C]"
            />
            <span>Enviar WhatsApp automático ao solicitante ao criar</span>
          </label>

          <button
            type="button"
            onClick={onSwitchToAdvanced}
            className="text-[10.5px] font-bold text-[#0F3D4C] dark:text-[#E5C98B] hover:underline flex items-center gap-1 cursor-pointer"
          >
            <SlidersHorizontal className="w-3 h-3" />
            <span>Taxas/B2B/Prazos? Avançado</span>
          </button>
        </div>
      </div>
    </div>
  );
}
