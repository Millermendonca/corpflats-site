import React, { useEffect, useMemo, useState } from "react";
import {
  Building2,
  Calendar,
  CheckCircle2,
  ChevronLeft,
  Clock,
  Gift,
  History,
  MessageSquare,
  Minus,
  Plus,
  RefreshCw,
  Search,
  User,
  X
} from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from "@/components/ui/dialog";

export interface MinibarRetroactiveProduct {
  id: string;
  name: string;
  category?: string;
  price: number;
  cost?: number;
  isCourtesy?: boolean;
  defaultQuantity?: number;
}

export interface DepartedReservationSummary {
  id: number | string;
  code: string;
  flatNumber: string;
  guestName: string;
  guestPhone?: string;
  numGuests?: number;
  checkIn: string;
  checkInBr: string;
  checkOut: string;
  checkOutBr: string;
  checkoutTime?: string | null;
  isCheckoutOnSelectedDate?: boolean;
  isConsumptionFaturado?: boolean;
  hasPriorPostCheckoutAction?: boolean;
  totalLaunchedAmount: number;
  totalPaidAmount: number;
  pendingBalance: number;
  hadPriorConsumptionWhatsapp?: boolean;
  dailyLaunches?: Array<{
    dateYmd: string;
    dateBr: string;
    totalDayAmount: number;
    pendingDayAmount: number;
    items: Array<{
      productId: string;
      productName: string;
      quantity: number;
      unitPrice: number;
      totalPrice: number;
      isCourtesy?: boolean;
      isInternalAdjustment?: boolean;
      paymentStatus?: string;
    }>;
  }>;
  welcomeKitSummary?: {
    waterCupsConsumed: number;
    peanutsConsumed: number;
    totalCourtesyValue: number;
  };
}

export interface MinibarRetroactiveLaunchDialogProps {
  open: boolean;
  onClose: () => void;
  onSuccess?: () => void;
  products?: MinibarRetroactiveProduct[];
  initialFlatNumber?: string;
  initialReservationCode?: string;
  inspectorName?: string;
  inspectorId?: number | string;
  anserveToken?: string | null;
  onShiftExpired?: () => void;
}

const SOHO_FLATS = [
  "101", "102", "113", "114", "116", "211", "212", "215",
  "313", "408", "509", "511", "512", "605", "712", "715",
  "904", "905", "907", "1004", "1304"
];

function formatYmdToBr(ymd: string): string {
  const m = String(ymd || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return ymd;
  return `${m[3]}/${m[2]}/${m[1]}`;
}

function getTodayYmdBr(): string {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Sao_Paulo",
      year: "numeric",
      month: "2-digit",
      day: "2-digit"
    }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

function buildStayDateOptions(checkIn: string, checkOut: string): string[] {
  const mIn = String(checkIn || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const mOut = String(checkOut || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!mIn || !mOut) return checkOut ? [checkOut] : [];
  const start = new Date(Date.UTC(Number(mIn[1]), Number(mIn[2]) - 1, Number(mIn[3])));
  const end = new Date(Date.UTC(Number(mOut[1]), Number(mOut[2]) - 1, Number(mOut[3])));
  const diffDays = Math.round((end.getTime() - start.getTime()) / 86400000);
  if (diffDays < 0 || diffDays > 10) return [checkOut];
  const out: string[] = [];
  for (let i = 0; i <= diffDays; i++) {
    const d = new Date(start.getTime() + i * 86400000);
    out.push(d.toISOString().slice(0, 10));
  }
  return out;
}

export function MinibarRetroactiveLaunchDialog({
  open,
  onClose,
  onSuccess,
  products: propProducts,
  initialFlatNumber = "",
  initialReservationCode = "",
  inspectorName,
  inspectorId,
  anserveToken,
  onShiftExpired
}: MinibarRetroactiveLaunchDialogProps) {
  const { toast } = useToast();

  // Filters
  const [searchQuery, setSearchQuery] = useState("");
  const [dateFilter, setDateFilter] = useState("");
  const [flatFilter, setFlatFilter] = useState(initialFlatNumber || "todos");

  // Server metadata & list
  const [loadingList, setLoadingList] = useState(false);
  const [listError, setListError] = useState<string | null>(null);
  const [reservations, setReservations] = useState<DepartedReservationSummary[]>([]);
  const [isManager, setIsManager] = useState<boolean>(true);
  const [maxLookbackDays, setMaxLookbackDays] = useState<number | null>(null);
  const [defaultWindowDays, setDefaultWindowDays] = useState<number>(30);
  const [cutoffDateYmd, setCutoffDateYmd] = useState<string | null>(null);
  const [dateFilterOutOfWindow, setDateFilterOutOfWindow] = useState<boolean>(false);
  const [todayStr, setTodayStr] = useState<string>(() => getTodayYmdBr());

  // Catalog (fallback fetch when parent doesn't supply products)
  const [fetchedProducts, setFetchedProducts] = useState<MinibarRetroactiveProduct[]>([]);
  const products = useMemo(
    () => (Array.isArray(propProducts) && propProducts.length > 0 ? propProducts : fetchedProducts),
    [propProducts, fetchedProducts]
  );

  // Selected reservation & launch form
  const [selectedRes, setSelectedRes] = useState<DepartedReservationSummary | null>(null);
  const [launchDateYmd, setLaunchDateYmd] = useState<string>("");
  const [productSearch, setProductSearch] = useState<string>("");
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const [waterConsumed, setWaterConsumed] = useState<number>(0);
  const [peanutsConsumed, setPeanutsConsumed] = useState<number>(0);
  const [notes, setNotes] = useState<string>("");
  const [submitting, setSubmitting] = useState<boolean>(false);

  // Reset modal state on open
  useEffect(() => {
    if (!open) return;
    setFlatFilter(initialFlatNumber || "todos");
    setSearchQuery(initialReservationCode || "");
    setDateFilter("");
    setSelectedRes(null);
    setLaunchDateYmd("");
    setProductSearch("");
    setQuantities({});
    setWaterConsumed(0);
    setPeanutsConsumed(0);
    setNotes("");
    setListError(null);
  }, [open, initialFlatNumber, initialReservationCode]);

  // Fetch products if parent did not pass them
  useEffect(() => {
    if (!open) return;
    if (Array.isArray(propProducts) && propProducts.length > 0) return;
    let cancelled = false;
    const headers: Record<string, string> = {};
    if (anserveToken) headers["x-anserve-token"] = anserveToken;
    fetch("/api/minibar/products", { credentials: "include", headers })
      .then((r) => r.json())
      .then((data) => {
        if (!cancelled && data?.success && Array.isArray(data.products)) {
          setFetchedProducts(data.products);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [open, propProducts, anserveToken]);

  // Fetch departed reservations whenever filters change
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setLoadingList(true);
      setListError(null);
      try {
        const params = new URLSearchParams();
        if (dateFilter) params.set("date", dateFilter);
        if (searchQuery.trim()) params.set("q", searchQuery.trim());
        if (flatFilter && flatFilter !== "todos") params.set("flatNumber", flatFilter);
        params.set("limit", "60");

        const headers: Record<string, string> = {};
        if (anserveToken) headers["x-anserve-token"] = anserveToken;

        const res = await fetch(
          `/api/minibar/inspections/departed-reservations?${params.toString()}`,
          { credentials: "include", headers }
        );
        const data = await res.json().catch(() => ({}));
        if (cancelled) return;

        if (res.status === 401 || data?.code === "SHIFT_EXPIRED") {
          onShiftExpired?.();
          onClose();
          return;
        }
        if (!res.ok || !data?.success) {
          setListError(data?.error || "Não foi possível carregar as reservas finalizadas.");
          setReservations([]);
          return;
        }

        const list: DepartedReservationSummary[] = Array.isArray(data.reservations)
          ? data.reservations
          : [];
        setReservations(list);
        setIsManager(Boolean(data.isManager));
        setMaxLookbackDays(data.maxLookbackDays ?? null);
        setDefaultWindowDays(Number(data.defaultWindowDays || 30));
        setCutoffDateYmd(data.cutoffDateYmd || null);
        setDateFilterOutOfWindow(Boolean(data.dateFilterOutOfWindow));
        if (data.todayStr) setTodayStr(String(data.todayStr));

        if (initialReservationCode && !selectedRes) {
          const exact = list.find(
            (r) => r.code.toLowerCase() === initialReservationCode.trim().toLowerCase()
          );
          if (exact) {
            handleSelectReservation(exact);
          }
        }
      } catch (err: any) {
        if (!cancelled) {
          setListError(err?.message || "Erro de comunicação ao buscar reservas.");
        }
      } finally {
        if (!cancelled) setLoadingList(false);
      }
    }, 180);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, dateFilter, searchQuery, flatFilter, anserveToken]);

  const handleSelectReservation = (r: DepartedReservationSummary) => {
    setSelectedRes(r);
    setLaunchDateYmd(r.checkOut || todayStr);
    setProductSearch("");
    setQuantities({});
    setWaterConsumed(0);
    setPeanutsConsumed(0);
    setNotes("");
  };

  const nonCourtesyProducts = useMemo(() => {
    const q = productSearch.trim().toLowerCase();
    return products
      .filter((p) => !p.isCourtesy)
      .filter((p) => (!q ? true : p.name.toLowerCase().includes(q) || (p.category || "").toLowerCase().includes(q)));
  }, [products, productSearch]);

  const calc = useMemo(() => {
    let totalUnits = 0;
    let totalAmount = 0;
    const items: Array<{ productId: string; quantity: number }> = [];
    for (const prod of products) {
      if (prod.isCourtesy) continue;
      const qty = Math.max(0, Number(quantities[prod.id]) || 0);
      if (qty > 0) {
        totalUnits += qty;
        totalAmount += qty * (Number(prod.price) || 0);
        items.push({ productId: prod.id, quantity: qty });
      }
    }
    return {
      totalUnits,
      totalAmount: Number(totalAmount.toFixed(2)),
      items
    };
  }, [products, quantities]);

  const savedWater = Math.min(2, Math.max(0, Number(selectedRes?.welcomeKitSummary?.waterCupsConsumed) || 0));
  const savedPeanuts = Math.min(2, Math.max(0, Number(selectedRes?.welcomeKitSummary?.peanutsConsumed) || 0));
  const maxWaterToAdd = Math.max(0, 2 - savedWater);
  const maxPeanutsToAdd = Math.max(0, 2 - savedPeanuts);

  const stayDateChips = useMemo(() => {
    if (!selectedRes) return [];
    return buildStayDateOptions(selectedRes.checkIn, selectedRes.checkOut);
  }, [selectedRes]);

  const handleSubmit = async () => {
    if (!selectedRes) return;
    const hasPaid = calc.items.length > 0;
    const hasCourtesy = waterConsumed > 0 || peanutsConsumed > 0;
    if (!hasPaid && !hasCourtesy) {
      toast({
        title: "Nenhum item selecionado",
        description: "Selecione ao menos 1 produto pago ou cortesia do Kit de Boas-Vindas para lançar.",
        variant: "destructive"
      });
      return;
    }

    setSubmitting(true);
    try {
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (anserveToken) headers["x-anserve-token"] = anserveToken;

      const res = await fetch("/api/minibar/inspections", {
        method: "POST",
        headers,
        credentials: "include",
        body: JSON.stringify({
          flatNumber: selectedRes.flatNumber,
          reservationCode: selectedRes.code,
          targetLastReservationCode: selectedRes.code,
          isRetroactivePostCheckout: true,
          isFinalCheckoutInspection: true,
          isDailyLaunch: true,
          status: "lancamento_diario",
          launchDate: launchDateYmd || selectedRes.checkOut || todayStr,
          inspectedBy: inspectorName || undefined,
          inspectorId: inspectorId || undefined,
          welcomeKitConsumption: {
            waterCups: waterConsumed,
            mendoratoPeanuts: peanutsConsumed
          },
          consumedItems: calc.items,
          restockedItems: calc.items.map((it) => ({
            productId: it.productId,
            quantity: it.quantity,
            isCourtesy: false
          })),
          notes: notes.trim() || undefined
        })
      });

      const data = await res.json().catch(() => ({}));
      if (res.status === 401 || data?.code === "SHIFT_EXPIRED") {
        onShiftExpired?.();
        onClose();
        return;
      }

      if (!res.ok || !data?.success) {
        toast({
          title: "Não foi possível registrar o lançamento",
          description: data?.error || "Verifique os dados e tente novamente.",
          variant: "destructive"
        });
        return;
      }

      const pendingNow = Number(data.statement?.pendingBalance ?? calc.totalAmount);
      const autoConvRetro = Number(data.autoConvertedWaterCupsToCourtesy) || 0;
      const autoConvPrefix =
        autoConvRetro > 0
          ? `🎁 ${autoConvRetro} copo(s) d'água convertido(s) automaticamente para cortesia (R$ 0,00). `
          : "";
      const effectiveRetroAmt = Number(data.inspection?.discrepancyTotalAmount ?? calc.totalAmount);
      const hasEffectivePaidRetro = effectiveRetroAmt > 0.01;
      toast({
        title: hasEffectivePaidRetro
          ? `Lançamento pós-checkout salvo — ${selectedRes.code}!`
          : `Cortesia retroativa registrada — ${selectedRes.code}!`,
        description:
          autoConvPrefix +
          (hasEffectivePaidRetro
            ? data.whatsappSofiaAlertSent
              ? selectedRes.isConsumptionFaturado
                ? `R$ ${effectiveRetroAmt.toFixed(2)} lançado (Dia ${formatYmdToBr(launchDateYmd)}). Informativo de consumo faturado enviado no WhatsApp.`
                : `R$ ${effectiveRetroAmt.toFixed(2)} lançado (Dia ${formatYmdToBr(launchDateYmd)}). Cobrança do saldo pendente (R$ ${pendingNow.toFixed(2)}) enviada automaticamente no WhatsApp!`
              : `R$ ${effectiveRetroAmt.toFixed(2)} lançado na reserva ${selectedRes.code} (Dia ${formatYmdToBr(launchDateYmd)}).`
            : `Cortesias atualizadas para a estadia de ${selectedRes.guestName} (R$ 0,00 • sem disparo de WhatsApp).`)
      });

      onSuccess?.();
      onClose();
    } catch (err: any) {
      toast({
        title: "Erro de comunicação",
        description: err?.message || "Falha na conexão com o servidor.",
        variant: "destructive"
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(isOpen) => !isOpen && onClose()}>
      <DialogContent className="sm:max-w-2xl max-h-[92dvh] overflow-y-auto overscroll-contain rounded-2xl p-0 border border-[#C5A059]/40">
        {/* Cabeçalho Executivo CorpFlats */}
        <div className="bg-gradient-to-r from-[#091E26] via-[#0F3D4C] to-[#091E26] px-5 py-4 text-white border-b border-[#C5A059]/35 rounded-t-2xl">
          <DialogHeader className="text-left space-y-1">
            <div className="flex items-center justify-between gap-2 flex-wrap pr-6">
              <DialogTitle className="text-base sm:text-lg font-extrabold tracking-tight text-white flex items-center gap-2">
                <History className="w-5 h-5 text-[#C5A059] shrink-0" aria-hidden="true" />
                <span>Lançamento Pós-Checkout (Retroativo)</span>
              </DialogTitle>
              <Badge className="bg-[#C5A059]/15 text-[#E5C98B] border border-[#C5A059]/40 text-[10px] font-bold uppercase tracking-wider">
                {maxLookbackDays !== null
                  ? `Últimos ${maxLookbackDays} dias`
                  : `Histórico completo • padrão ${defaultWindowDays}d`}
              </Badge>
            </div>
            <DialogDescription className="text-xs text-slate-200/90">
              Localize por data, hóspede, código ou flat uma reserva que já fez check-out para lançar itens esquecidos no frigobar.
            </DialogDescription>
          </DialogHeader>
        </div>

        <div className="p-4 sm:p-5 space-y-4">
          {!selectedRes ? (
            /* ── ETAPA 1: BUSCA E SELEÇÃO DE RESERVA FINALIZADA ── */
            <div className="space-y-3.5">
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                <div className="sm:col-span-5 space-y-1">
                  <Label htmlFor="retro-guest-search" className="text-[11px] font-bold text-foreground">
                    Hóspede, código ou flat
                  </Label>
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none" />
                    <Input
                      id="retro-guest-search"
                      type="search"
                      autoCorrect="off"
                      autoCapitalize="none"
                      spellCheck={false}
                      placeholder="Ex: Maria, RES-605, 605..."
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      className="h-10 pl-8 text-xs rounded-xl"
                    />
                  </div>
                </div>

                <div className="sm:col-span-4 space-y-1">
                  <div className="flex items-center justify-between">
                    <Label htmlFor="retro-date-filter" className="text-[11px] font-bold text-foreground">
                      Data (estadia ou saída)
                    </Label>
                    {dateFilter && (
                      <button
                        type="button"
                        onClick={() => setDateFilter("")}
                        className="text-[10px] font-bold text-[#0F3D4C] dark:text-[#E5C98B] hover:underline"
                      >
                        Limpar
                      </button>
                    )}
                  </div>
                  <Input
                    id="retro-date-filter"
                    type="date"
                    min={cutoffDateYmd || undefined}
                    max={todayStr}
                    value={dateFilter}
                    onChange={(e) => setDateFilter(e.target.value)}
                    className="h-10 text-xs font-mono rounded-xl"
                  />
                </div>

                <div className="sm:col-span-3 space-y-1">
                  <Label htmlFor="retro-flat-filter" className="text-[11px] font-bold text-foreground">
                    Flat
                  </Label>
                  <select
                    id="retro-flat-filter"
                    value={flatFilter}
                    onChange={(e) => setFlatFilter(e.target.value)}
                    className="w-full h-10 text-xs font-bold rounded-xl border border-input bg-background px-2.5"
                  >
                    <option value="todos">Todos os Flats</option>
                    {SOHO_FLATS.map((f) => (
                      <option key={f} value={f}>
                        Flat {f}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {dateFilterOutOfWindow && cutoffDateYmd && (
                <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/35 text-xs text-amber-900 dark:text-amber-200 font-medium">
                  A data selecionada está fora da janela de <strong>{maxLookbackDays} dias</strong> permitida para repositoras (a partir de {formatYmdToBr(cutoffDateYmd)}). Para reservas mais antigas, solicite ao Gestor Anserve ou Administração.
                </div>
              )}

              <div className="flex items-center justify-between text-[11px] text-muted-foreground px-0.5">
                <span>
                  {dateFilter
                    ? `Reservas finalizadas que passaram por ${formatYmdToBr(dateFilter)} (saídas do dia no topo):`
                    : searchQuery.trim() || flatFilter !== "todos"
                    ? "Resultados encontrados:"
                    : `Check-outs recentes (últimos ${defaultWindowDays} dias):`}
                </span>
                <span className="font-bold text-foreground">
                  {loadingList ? "Buscando..." : `${reservations.length} ${reservations.length === 1 ? "reserva" : "reservas"}`}
                </span>
              </div>

              {loadingList ? (
                <div className="py-10 text-center space-y-2 text-xs text-muted-foreground">
                  <RefreshCw className="w-6 h-6 animate-spin text-[#0F3D4C] dark:text-[#E5C98B] mx-auto" />
                  <p>Localizando reservas que já fizeram check-out...</p>
                </div>
              ) : listError ? (
                <div className="p-4 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-700 dark:text-rose-300">
                  {listError}
                </div>
              ) : reservations.length === 0 ? (
                <div className="p-8 rounded-2xl border border-dashed border-border bg-muted/20 text-center space-y-1.5">
                  <Calendar className="w-7 h-7 text-muted-foreground mx-auto opacity-70" />
                  <p className="text-xs font-bold text-foreground">
                    Nenhuma reserva finalizada encontrada com estes filtros
                  </p>
                  <p className="text-[11px] text-muted-foreground">
                    {isManager
                      ? "Tente buscar pelo nome do hóspede, código da reserva ou outra data."
                      : `Apenas reservas com check-out nos últimos ${maxLookbackDays ?? 7} dias aparecem para o seu perfil.`}
                  </p>
                </div>
              ) : (
                <div className="space-y-2 max-h-[360px] overflow-y-auto overscroll-contain pr-1">
                  {reservations.map((r) => {
                    const waterQty = Number(r.welcomeKitSummary?.waterCupsConsumed || 0);
                    const peanutQty = Number(r.welcomeKitSummary?.peanutsConsumed || 0);
                    return (
                      <button
                        key={`${r.code}-${r.id}`}
                        type="button"
                        onClick={() => handleSelectReservation(r)}
                        className="w-full text-left p-3.5 rounded-2xl border border-border bg-card hover:border-[#0F3D4C] dark:hover:border-[#C5A059] hover:bg-[#0F3D4C]/[0.03] dark:hover:bg-[#091E26]/70 transition-all group"
                      >
                        <div className="flex items-start justify-between gap-2 flex-wrap">
                          <div className="flex items-center gap-2 flex-wrap min-w-0">
                            <Badge className="bg-[#091E26] text-[#E5C98B] border border-[#C5A059]/40 text-[10px] font-black shrink-0">
                              Flat {r.flatNumber}
                            </Badge>
                            <span className="font-extrabold text-xs sm:text-sm text-foreground truncate max-w-[240px]">
                              {r.guestName}
                            </span>
                            <span className="font-mono text-[11px] text-muted-foreground font-semibold">
                              {r.code}
                            </span>
                            {r.isCheckoutOnSelectedDate && (
                              <Badge className="bg-[#0F3D4C] text-white border border-[#C5A059]/40 text-[9px] font-bold">
                                Check-out nesta data
                              </Badge>
                            )}
                            {r.isConsumptionFaturado && (
                              <Badge variant="outline" className="text-[9px] font-bold border-[#C5A059]/50 text-foreground">
                                <Building2 className="w-2.5 h-2.5 mr-1 text-[#C5A059]" />
                                Faturado
                              </Badge>
                            )}
                          </div>

                          <div className="flex items-center gap-1.5 flex-wrap shrink-0">
                            {r.totalPaidAmount > 0 && (
                              <Badge className="bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30 text-[10px] font-bold">
                                ✓ R$ {r.totalPaidAmount.toFixed(2)} pago
                              </Badge>
                            )}
                            {r.pendingBalance > 0 && (
                              <Badge className="bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/30 text-[10px] font-bold">
                                R$ {r.pendingBalance.toFixed(2)} pendente
                              </Badge>
                            )}
                            {r.totalLaunchedAmount <= 0 && (
                              <Badge variant="outline" className="text-[10px] text-muted-foreground">
                                Sem consumo pago
                              </Badge>
                            )}
                          </div>
                        </div>

                        <div className="mt-2 flex items-center justify-between gap-2 text-[11px] text-muted-foreground flex-wrap">
                          <div className="flex items-center gap-3 flex-wrap">
                            <span className="flex items-center gap-1">
                              <Calendar className="w-3 h-3 text-[#C5A059]" />
                              Estadia: <strong className="text-foreground">{r.checkInBr}</strong> →{" "}
                              <strong className="text-foreground">{r.checkOutBr}</strong>
                              {r.checkoutTime ? ` (${r.checkoutTime})` : ""}
                            </span>
                            {(waterQty > 0 || peanutQty > 0) && (
                              <span className="text-[10px] font-semibold">
                                🎁 💧 {waterQty}/2 • 🥜 {peanutQty}/2
                              </span>
                            )}
                          </div>
                          <span className="text-[11px] font-extrabold text-[#0F3D4C] dark:text-[#E5C98B] group-hover:underline">
                            Selecionar →
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          ) : (
            /* ── ETAPA 2: FORMULÁRIO DE LANÇAMENTO NA RESERVA SELECIONADA ── */
            <div className="space-y-4">
              {/* Card da Reserva Selecionada */}
              <div className="p-3.5 rounded-2xl border border-[#0F3D4C]/30 dark:border-[#C5A059]/40 bg-[#0F3D4C]/[0.04] dark:bg-[#091E26]/70 space-y-2.5">
                <div className="flex items-start justify-between gap-2 flex-wrap">
                  <div className="space-y-0.5 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <Badge className="bg-[#091E26] text-[#E5C98B] border border-[#C5A059]/40 text-[10px] font-black">
                        Flat {selectedRes.flatNumber}
                      </Badge>
                      <span className="font-extrabold text-sm text-foreground flex items-center gap-1.5">
                        <User className="w-3.5 h-3.5 text-[#C5A059] shrink-0" />
                        <span>{selectedRes.guestName}</span>
                      </span>
                      <span className="font-mono text-xs text-muted-foreground font-semibold">
                        ({selectedRes.code})
                      </span>
                    </div>
                    <p className="text-[11px] text-muted-foreground">
                      Check-in <strong>{selectedRes.checkInBr}</strong> → Check-out{" "}
                      <strong>{selectedRes.checkOutBr}</strong>
                      {selectedRes.checkoutTime ? ` às ${selectedRes.checkoutTime}` : ""}
                      {selectedRes.isConsumptionFaturado ? " • Consumo Faturado" : ""}
                    </p>
                  </div>

                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setSelectedRes(null)}
                    className="h-8 rounded-xl text-xs font-bold border-[#0F3D4C]/30 dark:border-[#C5A059]/40 shrink-0"
                  >
                    <ChevronLeft className="w-3.5 h-3.5 mr-1" />
                    Trocar reserva
                  </Button>
                </div>

                {/* Resumo do que já existe lançado na reserva (anti-duplicidade) */}
                <div className="grid grid-cols-3 gap-2 text-center">
                  <div className="p-2 rounded-xl bg-card border border-border">
                    <span className="text-[10px] text-muted-foreground block">Já Lançado</span>
                    <strong className="text-xs font-black font-mono text-foreground">
                      R$ {selectedRes.totalLaunchedAmount.toFixed(2)}
                    </strong>
                  </div>
                  <div className="p-2 rounded-xl bg-emerald-500/10 border border-emerald-500/25">
                    <span className="text-[10px] text-emerald-700 dark:text-emerald-300 block">Já Pago</span>
                    <strong className="text-xs font-black font-mono text-emerald-700 dark:text-emerald-300">
                      R$ {selectedRes.totalPaidAmount.toFixed(2)}
                    </strong>
                  </div>
                  <div className="p-2 rounded-xl bg-amber-500/10 border border-amber-500/25">
                    <span className="text-[10px] text-amber-800 dark:text-amber-300 block">A Pagar</span>
                    <strong className="text-xs font-black font-mono text-amber-700 dark:text-amber-300">
                      R$ {selectedRes.pendingBalance.toFixed(2)}
                    </strong>
                  </div>
                </div>

                {Array.isArray(selectedRes.dailyLaunches) && selectedRes.dailyLaunches.length > 0 && (
                  <div className="p-2.5 rounded-xl bg-card/90 border border-border space-y-1 text-[11px]">
                    <span className="font-bold text-muted-foreground block text-[10px] uppercase tracking-wider">
                      Consumo já registrado nesta estadia:
                    </span>
                    <div className="space-y-1 max-h-24 overflow-y-auto">
                      {selectedRes.dailyLaunches.map((dg) => (
                        <div key={dg.dateYmd} className="flex items-start justify-between gap-2">
                          <span className="font-bold text-foreground shrink-0">Dia {dg.dateBr}:</span>
                          <span className="text-muted-foreground text-right">
                            {(dg.items || [])
                              .map((it) => `${it.quantity}x ${it.productName}${it.isCourtesy ? " (Cortesia)" : ""}`)
                              .join(", ")}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Aviso claro sobre disparo de WhatsApp */}
                <div className="p-2.5 rounded-xl bg-card border border-[#C5A059]/35 text-[11px] flex items-start gap-2">
                  <MessageSquare className="w-4 h-4 text-[#0F3D4C] dark:text-[#E5C98B] shrink-0 mt-0.5" />
                  <span className="text-foreground leading-snug">
                    {calc.totalUnits === 0 && (waterConsumed > 0 || peanutsConsumed > 0) ? (
                      <>
                        <strong>Apenas cortesia selecionada (R$ 0,00):</strong> atualiza estoque/repasse no sistema <strong>sem enviar WhatsApp</strong> ao hóspede.
                      </>
                    ) : selectedRes.isConsumptionFaturado ? (
                      <>
                        <strong>Consumo Faturado:</strong> ao lançar itens pagos, será enviado um informativo atualizado no WhatsApp (sem link de cobrança individual).
                      </>
                    ) : selectedRes.hasPriorPostCheckoutAction ? (
                      <>
                        <strong>Atualização pós-checkout automática:</strong> ao salvar itens pagos, o hóspede receberá no WhatsApp uma mensagem educada de revisão complementar com o link apenas do saldo pendente.
                      </>
                    ) : (
                      <>
                        <strong>Cobrança pós-checkout automática:</strong> ao salvar itens pagos, o hóspede receberá no WhatsApp o resumo final do frigobar com o link de pagamento.
                      </>
                    )}
                  </span>
                </div>
              </div>

              {/* Data do Consumo */}
              <div className="p-3 rounded-2xl bg-muted/40 border border-border space-y-2">
                <div className="flex items-center justify-between gap-3 flex-wrap">
                  <div className="flex items-center gap-2">
                    <Calendar className="w-4 h-4 text-[#0F3D4C] dark:text-[#E5C98B]" />
                    <div>
                      <Label htmlFor="retro-launch-date" className="text-xs font-bold block">
                        Data do Consumo no Extrato
                      </Label>
                      <span className="text-[10px] text-muted-foreground">
                        Padrão: data do check-out ({selectedRes.checkOutBr}) • Editável para qualquer dia da estadia
                      </span>
                    </div>
                  </div>
                  <Input
                    id="retro-launch-date"
                    type="date"
                    min={selectedRes.checkIn || undefined}
                    max={todayStr}
                    value={launchDateYmd}
                    onChange={(e) => setLaunchDateYmd(e.target.value)}
                    className="w-40 h-9 text-xs font-bold font-mono rounded-xl"
                  />
                </div>

                {stayDateChips.length > 1 && (
                  <div className="flex items-center gap-1.5 flex-wrap pt-0.5">
                    {stayDateChips.map((d) => {
                      const active = d === launchDateYmd;
                      const isOut = d === selectedRes.checkOut;
                      return (
                        <button
                          key={d}
                          type="button"
                          onClick={() => setLaunchDateYmd(d)}
                          className={`px-2.5 py-1 rounded-lg text-[10px] font-bold border transition-all ${
                            active
                              ? "bg-[#0F3D4C] text-white border-[#C5A059]/60"
                              : "bg-card text-foreground border-border hover:bg-muted"
                          }`}
                        >
                          {formatYmdToBr(d).slice(0, 5)}
                          {isOut ? " (Saída)" : ""}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Kit de Boas-Vindas (Cortesia da Casa) */}
              <div className="p-3.5 rounded-2xl bg-amber-500/5 border border-[#C5A059]/40 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Gift className="w-4 h-4 text-[#C5A059] shrink-0" />
                    <div>
                      <h4 className="text-xs font-black text-foreground">
                        Kit de Boas-Vindas (Cortesia da Casa)
                      </h4>
                      <p className="text-[10px] text-muted-foreground">
                        Opcional • Limite de 2 unidades de cada por estadia (sem disparo de WhatsApp se lançar só cortesia)
                      </p>
                    </div>
                  </div>
                  <Badge className="bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/30 text-[9px] font-black">
                    R$ 0,00
                  </Badge>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div className="p-2.5 rounded-xl bg-card border border-border flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <span className="font-bold text-xs text-foreground block truncate">
                        💧 Copo d&apos;Água (200ml)
                      </span>
                      <span className="text-[10px] text-muted-foreground block">
                        {savedWater >= 2
                          ? "✓ Já salvo: 2/2 (limite atingido)"
                          : savedWater > 0
                          ? `✓ Já salvo: ${savedWater}/2 • Adicionar:`
                          : "Estoque Anserve • R$ 0,00"}
                      </span>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      {[0, 1, 2].map((num) => (
                        <button
                          key={num}
                          type="button"
                          disabled={num > maxWaterToAdd}
                          onClick={() => {
                            setWaterConsumed(num);
                            if (Math.min(2, savedWater + num) < 2) {
                              setQuantities((prev) => {
                                if (!prev["prod_agua_mineral_copo"]) return prev;
                                return { ...prev, prod_agua_mineral_copo: 0 };
                              });
                            }
                          }}
                          className={`px-2 h-8 min-w-[30px] rounded-lg text-xs font-black transition-all disabled:opacity-30 ${
                            waterConsumed === num
                              ? "bg-[#0F3D4C] text-white"
                              : "bg-muted/70 text-foreground hover:bg-muted"
                          }`}
                        >
                          {savedWater > 0 ? `+${num}` : `${num}`}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="p-2.5 rounded-xl bg-card border border-border flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <span className="font-bold text-xs text-foreground block truncate">
                        🥜 Amendoim Mendorato
                      </span>
                      <span className="text-[10px] text-muted-foreground block">
                        {savedPeanuts >= 2
                          ? "✓ Já salvo: 2/2 (limite atingido)"
                          : savedPeanuts > 0
                          ? `✓ Já salvo: ${savedPeanuts}/2 • Adicionar:`
                          : "Hotel Próprio • R$ 0,00"}
                      </span>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      {[0, 1, 2].map((num) => (
                        <button
                          key={num}
                          type="button"
                          disabled={num > maxPeanutsToAdd}
                          onClick={() => setPeanutsConsumed(num)}
                          className={`px-2 h-8 min-w-[30px] rounded-lg text-xs font-black transition-all disabled:opacity-30 ${
                            peanutsConsumed === num
                              ? "bg-[#0F3D4C] text-white"
                              : "bg-muted/70 text-foreground hover:bg-muted"
                          }`}
                        >
                          {savedPeanuts > 0 ? `+${num}` : `${num}`}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </div>

              {/* Lista de Produtos Pagos */}
              <div className="border border-border rounded-2xl overflow-hidden bg-card">
                <div className="p-2.5 border-b border-border bg-muted/30 flex items-center gap-2">
                  <Search className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                  <input
                    type="search"
                    placeholder="Filtrar produto do frigobar..."
                    value={productSearch}
                    onChange={(e) => setProductSearch(e.target.value)}
                    className="bg-transparent text-xs outline-none flex-1 min-w-0"
                  />
                  {productSearch && (
                    <button
                      type="button"
                      onClick={() => setProductSearch("")}
                      className="text-muted-foreground hover:text-foreground"
                      aria-label="Limpar filtro de produto"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                <div className="divide-y divide-border max-h-[34vh] overflow-y-auto overscroll-contain">
                  {nonCourtesyProducts.map((prod) => {
                    const qty = Math.max(0, Number(quantities[prod.id]) || 0);
                    const subtotal = qty * (Number(prod.price) || 0);
                    const isWaterCupProd = prod.id === "prod_agua_mineral_copo";
                    const effectiveWaterSelected = Math.min(2, savedWater + waterConsumed);
                    const remainingFreeWaterCups = Math.max(0, 2 - effectiveWaterSelected);
                    const waterCupCourtesyActive = isWaterCupProd && remainingFreeWaterCups > 0;

                    return (
                      <div
                        key={prod.id}
                        className={`p-3 flex items-center justify-between gap-3 transition-colors ${
                          qty > 0
                            ? "bg-[#0F3D4C]/[0.06] dark:bg-[#C5A059]/10"
                            : waterCupCourtesyActive
                            ? "bg-amber-500/[0.04]"
                            : "bg-card"
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-bold text-xs sm:text-sm text-foreground block truncate">
                              {prod.name}
                            </span>
                            {isWaterCupProd && (
                              waterCupCourtesyActive ? (
                                <Badge className="bg-[#091E26] text-[#E5C98B] border border-[#C5A059]/45 text-[9px] px-1.5 py-0 h-4 font-bold">
                                  🎁 Cortesia {effectiveWaterSelected}/2 (R$ 0,00)
                                </Badge>
                              ) : (
                                <Badge className="bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30 text-[9px] px-1.5 py-0 h-4 font-bold">
                                  ✓ Cortesia 2/2 usada • extra R$ {Number(prod.price).toFixed(2)}
                                </Badge>
                              )
                            )}
                          </div>
                          <span className="text-[11px] text-muted-foreground block">
                            {waterCupCourtesyActive ? (
                              <span className="text-[#0F3D4C] dark:text-[#E5C98B] font-semibold">
                                Primeiros 2 copos são cortesia (faltam {remainingFreeWaterCups}/2) — tocar em + lança como cortesia R$ 0,00.
                              </span>
                            ) : (
                              <>R$ {Number(prod.price).toFixed(2)} un.</>
                            )}
                          </span>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          {qty > 0 && (
                            <span className="text-xs font-black font-mono text-[#0F3D4C] dark:text-[#E5C98B] mr-1">
                              R$ {subtotal.toFixed(2)}
                            </span>
                          )}
                          <button
                            type="button"
                            aria-label={`Diminuir ${prod.name}`}
                            disabled={qty <= 0}
                            onClick={() =>
                              setQuantities((prev) => ({
                                ...prev,
                                [prod.id]: Math.max(0, qty - 1)
                              }))
                            }
                            className="w-8 h-8 rounded-xl bg-muted/70 hover:bg-muted disabled:opacity-30 flex items-center justify-center border border-border"
                          >
                            <Minus className="w-3.5 h-3.5" />
                          </button>
                          <span className="font-black text-sm min-w-[24px] text-center">{qty}</span>
                          <button
                            type="button"
                            aria-label={
                              waterCupCourtesyActive
                                ? `Lançar 1 Copo d'Água como cortesia (${effectiveWaterSelected + 1}/2)`
                                : `Aumentar ${prod.name}`
                            }
                            onClick={() => {
                              if (waterCupCourtesyActive) {
                                setWaterConsumed((prev) => Math.min(maxWaterToAdd, prev + 1));
                                return;
                              }
                              setQuantities((prev) => ({
                                ...prev,
                                [prod.id]: qty + 1
                              }));
                            }}
                            className={`w-8 h-8 rounded-xl flex items-center justify-center shadow-xs ${
                              waterCupCourtesyActive
                                ? "bg-[#091E26] hover:bg-[#0F3D4C] text-[#E5C98B] border border-[#C5A059]/60"
                                : "bg-[#0F3D4C] hover:bg-[#091E26] text-white"
                            }`}
                          >
                            <Plus className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="bg-muted/80 border-t border-border p-3 flex items-center justify-between gap-2">
                  <div>
                    <span className="text-[11px] text-muted-foreground font-bold block">
                      Novo lançamento ({formatYmdToBr(launchDateYmd)}):
                    </span>
                    <span className="text-xs font-bold text-foreground">
                      {calc.totalUnits} {calc.totalUnits === 1 ? "item pago" : "itens pagos"}
                      {waterConsumed + peanutsConsumed > 0
                        ? ` + ${waterConsumed + peanutsConsumed} cortesia(s)`
                        : ""}
                    </span>
                  </div>
                  <div className="text-right">
                    <span className="text-base font-black font-mono text-[#0F3D4C] dark:text-[#E5C98B]">
                      R$ {calc.totalAmount.toFixed(2)}
                    </span>
                  </div>
                </div>
              </div>

              {/* Observação */}
              <div className="space-y-1.5">
                <Label htmlFor="retro-notes" className="text-xs font-bold">
                  Observações (Opcional)
                </Label>
                <Textarea
                  id="retro-notes"
                  placeholder="Ex: Item esquecido na conferência de saída, lançado após revisão."
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="text-xs rounded-xl resize-y min-h-[54px]"
                />
              </div>
            </div>
          )}

          <DialogFooter className="pt-2 flex flex-col sm:flex-row gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={onClose}
              className="rounded-xl text-xs font-bold min-h-[42px]"
            >
              Cancelar
            </Button>
            {selectedRes && (
              <Button
                type="button"
                disabled={
                  submitting ||
                  (calc.totalUnits === 0 && waterConsumed === 0 && peanutsConsumed === 0)
                }
                onClick={handleSubmit}
                className="rounded-xl text-xs font-bold min-h-[42px] bg-[#0F3D4C] hover:bg-[#091E26] text-white border border-[#C5A059]/40"
              >
                {submitting ? (
                  <>
                    <RefreshCw className="w-3.5 h-3.5 mr-1.5 animate-spin" />
                    Salvando lançamento...
                  </>
                ) : calc.totalUnits > 0 ? (
                  <>
                    <CheckCircle2 className="w-3.5 h-3.5 mr-1.5 text-[#E5C98B]" />
                    {selectedRes.isConsumptionFaturado
                      ? `Salvar & Enviar Informativo (R$ ${calc.totalAmount.toFixed(2)})`
                      : `Salvar & Enviar Cobrança (R$ ${calc.totalAmount.toFixed(2)})`}
                  </>
                ) : (
                  <>
                    <Gift className="w-3.5 h-3.5 mr-1.5 text-[#E5C98B]" />
                    Salvar Cortesia Retroativa (R$ 0,00)
                  </>
                )}
              </Button>
            )}
          </DialogFooter>
        </div>
      </DialogContent>
    </Dialog>
  );
}
