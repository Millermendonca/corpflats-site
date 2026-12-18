import React, { useEffect, useMemo, useState } from "react";
import {
  Calendar,
  Minus,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw
} from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from "@/components/ui/dialog";

export interface MinibarConsumptionCorrectionTarget {
  reservationCode?: string;
  flatNumber?: string;
  orderId?: string | null;
  launchDate?: string;
  guestName?: string;
}

interface DayGroupItem {
  productId: string;
  productName: string;
  quantity: number;
  paidQuantity?: number;
  remainingQuantity?: number;
  unitPrice: number;
  totalPrice: number;
  isCourtesy?: boolean;
  isInternalAdjustment?: boolean;
  paymentStatus?: string;
}

interface DayGroup {
  dateYmd: string;
  dateBr: string;
  totalDayAmount: number;
  pendingDayAmount: number;
  items: DayGroupItem[];
}

interface CatalogProduct {
  id: string;
  name: string;
  price: number;
  category?: string;
  isCourtesy?: boolean;
}

export interface MinibarConsumptionCorrectionDialogProps {
  target: MinibarConsumptionCorrectionTarget | null;
  onClose: () => void;
  onCorrected?: () => void;
}

export function MinibarConsumptionCorrectionDialog({
  target,
  onClose,
  onCorrected
}: MinibarConsumptionCorrectionDialogProps) {
  const { toast } = useToast();

  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [flatNumber, setFlatNumber] = useState("");
  const [reservationCode, setReservationCode] = useState("");
  const [guestName, setGuestName] = useState("");
  const [hadPriorWhatsapp, setHadPriorWhatsapp] = useState(false);
  const [courtesyWaterUsed, setCourtesyWaterUsed] = useState(0);
  const [dailyLaunches, setDailyLaunches] = useState<DayGroup[]>([]);
  const [catalog, setCatalog] = useState<CatalogProduct[]>([]);

  const [selectedDateYmd, setSelectedDateYmd] = useState("");
  const [editQuantities, setEditQuantities] = useState<Record<string, number>>({});
  const [reason, setReason] = useState("");
  const [addProductId, setAddProductId] = useState("");
  const [sendCorrectionWa, setSendCorrectionWa] = useState(true);

  useEffect(() => {
    if (!target) return;
    let cancelled = false;

    const loadContext = async () => {
      setLoading(true);
      setLoadError(null);
      setReason("");
      setAddProductId("");
      setSendCorrectionWa(true);

      try {
        const params = new URLSearchParams();
        if (target.reservationCode) params.set("reservationCode", target.reservationCode);
        if (target.flatNumber) params.set("flatNumber", target.flatNumber);
        if (target.orderId) params.set("orderId", target.orderId);
        if (target.launchDate) params.set("launchDate", target.launchDate);

        const res = await fetch(`/api/minibar/consumption-correction/context?${params.toString()}`, {
          credentials: "include"
        });
        const data = await res.json().catch(() => ({}));
        if (cancelled) return;

        if (!res.ok || !data?.success) {
          setLoadError(data?.error || "Não foi possível carregar os itens de consumo desta reserva.");
          return;
        }

        const groups: DayGroup[] = Array.isArray(data.statement?.dailyLaunches)
          ? data.statement.dailyLaunches
          : [];
        const prods: CatalogProduct[] = Array.isArray(data.products) ? data.products : [];

        setFlatNumber(String(data.flatNumber || target.flatNumber || ""));
        setReservationCode(String(data.reservation?.code || target.reservationCode || ""));
        setGuestName(String(data.reservation?.guestName || target.guestName || "Hóspede"));
        setHadPriorWhatsapp(Boolean(data.hadPriorConsumptionWhatsapp));
        setCourtesyWaterUsed(Math.min(2, Math.max(0, Number(data.statement?.welcomeKitSummary?.waterCupsConsumed) || 0)));
        setDailyLaunches(groups);
        setCatalog(prods);

        const defaultDay =
          String(data.defaultDateYmd || target.launchDate || groups[groups.length - 1]?.dateYmd || "");
        setSelectedDateYmd(defaultDay);
      } catch (err: any) {
        if (!cancelled) {
          setLoadError(err?.message || "Falha de comunicação ao carregar consumo.");
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    };

    loadContext();
    return () => {
      cancelled = true;
    };
  }, [target]);

  const paidDayGroups = useMemo(() => {
    return dailyLaunches.filter(
      (g) => Array.isArray(g.items) && g.items.some((it) => !it.isCourtesy && !it.isInternalAdjustment)
    );
  }, [dailyLaunches]);

  const activeDaySnapshot = useMemo(() => {
    const group =
      paidDayGroups.find((g) => g.dateYmd === selectedDateYmd) ||
      dailyLaunches.find((g) => g.dateYmd === selectedDateYmd);

    const origQtyMap: Record<string, number> = {};
    const lockedPaidMap: Record<string, number> = {};
    const origProductIds: string[] = [];
    let origTotal = 0;

    if (group && Array.isArray(group.items)) {
      for (const it of group.items) {
        if (!it || !it.productId || it.isCourtesy || it.isInternalAdjustment) continue;
        const q = Math.max(0, Number(it.quantity) || 0);
        if (q <= 0) continue;
        if (!origQtyMap[it.productId]) origProductIds.push(it.productId);
        origQtyMap[it.productId] = (origQtyMap[it.productId] || 0) + q;
        const paidQ =
          it.paymentStatus === "pago"
            ? q
            : Math.min(q, Math.max(0, Number(it.paidQuantity) || 0));
        if (paidQ > 0) {
          lockedPaidMap[it.productId] = (lockedPaidMap[it.productId] || 0) + paidQ;
        }
        origTotal += Number(it.totalPrice ?? q * (Number(it.unitPrice) || 0));
      }
    }

    const totalUnits = Object.values(origQtyMap).reduce((s, n) => s + n, 0);
    const totalLockedPaid = Object.values(lockedPaidMap).reduce((s, n) => s + n, 0);

    return {
      dateYmd: group?.dateYmd || selectedDateYmd,
      dateBr:
        group?.dateBr ||
        (selectedDateYmd
          ? selectedDateYmd.split("-").reverse().join("/")
          : ""),
      origQtyMap,
      lockedPaidMap,
      origProductIds,
      origTotal: Number(origTotal.toFixed(2)),
      totalUnits,
      totalLockedPaid,
      isFullyPaidLocked: totalUnits > 0 && totalLockedPaid >= totalUnits
    };
  }, [paidDayGroups, dailyLaunches, selectedDateYmd]);

  useEffect(() => {
    setEditQuantities({ ...activeDaySnapshot.origQtyMap });
    setAddProductId("");
  }, [activeDaySnapshot.dateYmd, dailyLaunches]);

  const visibleProductIds = useMemo(() => {
    return Array.from(
      new Set([
        ...activeDaySnapshot.origProductIds,
        ...Object.keys(editQuantities).filter((pid) => Number(editQuantities[pid]) > 0)
      ])
    );
  }, [activeDaySnapshot.origProductIds, editQuantities]);

  const availableProductsToAdd = useMemo(() => {
    return catalog.filter((p) => !p.isCourtesy && !visibleProductIds.includes(p.id));
  }, [catalog, visibleProductIds]);

  const { nextTotal, hasDiff } = useMemo(() => {
    let sum = 0;
    let changed = false;
    const allIds = new Set([
      ...Object.keys(activeDaySnapshot.origQtyMap),
      ...Object.keys(editQuantities)
    ]);
    for (const pid of allIds) {
      const prev = Number(activeDaySnapshot.origQtyMap[pid] || 0);
      const cur = Math.max(0, Number(editQuantities[pid] || 0));
      if (prev !== cur) changed = true;
      if (cur > 0) {
        const prod = catalog.find((p) => p.id === pid);
        const fallbackItem = dailyLaunches
          .flatMap((g) => g.items || [])
          .find((x) => x.productId === pid && !x.isCourtesy);
        const uPrice = Number(prod?.price ?? fallbackItem?.unitPrice ?? 0);
        sum += cur * uPrice;
      }
    }
    return {
      nextTotal: Number(sum.toFixed(2)),
      hasDiff: changed
    };
  }, [activeDaySnapshot.origQtyMap, editQuantities, catalog, dailyLaunches]);

  const handleSave = async () => {
    if (!selectedDateYmd || !hasDiff) return;
    setSaving(true);
    try {
      const itemsPayload = Object.entries(editQuantities)
        .filter(([, q]) => Number(q) > 0)
        .map(([productId, quantity]) => ({ productId, quantity: Number(quantity) }));

      const res = await fetch("/api/minibar/inspections/consumption-correction", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          flatNumber,
          reservationCode,
          orderId: target?.orderId || undefined,
          launchDate: selectedDateYmd,
          items: itemsPayload,
          reason: reason.trim() || undefined,
          sendCorrectionWhatsApp: sendCorrectionWa
        })
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) {
        toast({
          title: "Não foi possível ajustar o consumo",
          description: data?.error || "Verifique os dados e tente novamente.",
          variant: "destructive"
        });
        return;
      }

      const newTot = Number(data.correction?.newDayTotal ?? nextTotal);
      const autoConv = Number(data.autoConvertedWaterCupsToCourtesy) || 0;
      toast({
        title:
          newTot <= 0.01
            ? `Consumo do dia ${activeDaySnapshot.dateBr} zerado! ✅`
            : `Consumo do dia ${activeDaySnapshot.dateBr} corrigido! ✅`,
        description:
          (autoConv > 0
            ? `🎁 ${autoConv} copo(s) d'água absorvido(s) automaticamente como cortesia (R$ 0,00). `
            : "") +
          (data.whatsappCorrectionSent
            ? `Flat ${flatNumber} (${guestName}) • Novo total do dia: R$ ${newTot.toFixed(2)}. Mensagem de retificação enviada no WhatsApp!`
            : `Flat ${flatNumber} (${guestName}) • Novo total do dia: R$ ${newTot.toFixed(2)} atualizado no sistema.`)
      });

      onCorrected?.();
      onClose();
    } catch (err: any) {
      toast({
        title: "Erro de conexão",
        description: err?.message || "Falha ao comunicar com o servidor.",
        variant: "destructive"
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={Boolean(target)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg max-h-[92dvh] overflow-y-auto overscroll-contain rounded-3xl p-4 sm:p-6">
        <DialogHeader>
          <DialogTitle className="text-base font-black flex items-center gap-2">
            <Pencil className="w-4 h-4 text-sky-600 shrink-0" />
            <span>
              Ajustar Consumo de Frigobar {flatNumber ? `— Flat ${flatNumber}` : ""}
            </span>
          </DialogTitle>
          <DialogDescription className="text-xs">
            {reservationCode
              ? `Hóspede: ${guestName} (${reservationCode}) • Corrija quantidades, troque produtos ou zere lançamentos indevidos.`
              : "Carregando dados do lançamento..."}
          </DialogDescription>
        </DialogHeader>

        {loading ? (
          <div className="py-10 text-center space-y-2 text-xs text-muted-foreground">
            <RefreshCw className="w-6 h-6 animate-spin text-primary mx-auto" />
            <p>Carregando extrato de consumo por dia...</p>
          </div>
        ) : loadError ? (
          <div className="p-4 rounded-2xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-700 dark:text-rose-300">
            {loadError}
          </div>
        ) : (
          <div className="space-y-3.5 py-1 text-xs">
            {/* Seletor de Dia quando a reserva possui mais de 1 dia com lançamento */}
            {paidDayGroups.length > 1 && (
              <div className="space-y-1.5">
                <Label className="text-[11px] font-black text-muted-foreground">
                  Selecione qual dia de lançamento deseja corrigir:
                </Label>
                <div className="flex flex-wrap gap-1.5">
                  {paidDayGroups.map((dg) => {
                    const isSelected = dg.dateYmd === selectedDateYmd;
                    return (
                      <button
                        key={dg.dateYmd}
                        type="button"
                        onClick={() => setSelectedDateYmd(dg.dateYmd)}
                        className={`px-2.5 py-1.5 rounded-xl border text-[11px] font-bold flex items-center gap-1.5 transition-all ${
                          isSelected
                            ? "bg-sky-600 text-white border-sky-600 shadow-xs"
                            : "bg-card text-foreground border-border hover:bg-muted"
                        }`}
                      >
                        <Calendar className="w-3 h-3 shrink-0" />
                        <span>Dia {dg.dateBr}</span>
                        <span className="font-mono opacity-90">
                          (R$ {Number(dg.totalDayAmount || 0).toFixed(2)})
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="p-3 rounded-2xl bg-muted/35 border border-border space-y-2.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="font-black text-xs text-foreground flex items-center gap-1.5">
                  <Calendar className="w-3.5 h-3.5 text-sky-500" />
                  <span>Itens do Dia {activeDaySnapshot.dateBr || "-"}</span>
                </span>

                <div className="flex items-center gap-1.5">
                  {hasDiff && (
                    <button
                      type="button"
                      onClick={() => setEditQuantities({ ...activeDaySnapshot.origQtyMap })}
                      className="px-2 py-0.5 rounded-lg bg-card border border-border text-[10px] font-bold flex items-center gap-1 hover:bg-muted"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>Restaurar</span>
                    </button>
                  )}
                  {activeDaySnapshot.totalLockedPaid === 0 &&
                    Object.values(editQuantities).some((v) => Number(v) > 0) && (
                      <button
                        type="button"
                        onClick={() => {
                          const zeroed: Record<string, number> = {};
                          for (const pid of visibleProductIds) zeroed[pid] = 0;
                          setEditQuantities(zeroed);
                        }}
                        className="px-2 py-0.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/30 text-rose-700 dark:text-rose-300 text-[10px] font-black"
                      >
                        Zerar tudo do dia
                      </button>
                    )}
                </div>
              </div>

              {courtesyWaterUsed < 2 &&
                Number(editQuantities["prod_agua_mineral_copo"] || 0) >
                  Math.max(0, Number(activeDaySnapshot.lockedPaidMap["prod_agua_mineral_copo"] || 0)) && (
                  <div className="p-2.5 rounded-xl bg-[#0F3D4C]/[0.07] dark:bg-[#091E26] border border-[#C5A059]/45 text-[11px] font-semibold text-[#091E26] dark:text-[#E5C98B]">
                    🎁 <strong>Proteção de Cortesia:</strong> Esta reserva ainda tem{" "}
                    <strong>{2 - courtesyWaterUsed}/2</strong> copo(s) d'água gratuito(s) no Kit de Boas-Vindas. Ao salvar, até{" "}
                    {2 - courtesyWaterUsed} unidade(s) em aberto de <strong>Água Mineral Copo</strong> serão convertidas automaticamente em cortesia (R$ 0,00).
                  </div>
                )}

              {activeDaySnapshot.isFullyPaidLocked && (
                <div className="p-2.5 rounded-xl bg-amber-500/15 border border-amber-500/40 text-[11px] font-semibold text-amber-900 dark:text-amber-200">
                  ⚠ Todos os itens lançados neste dia já constam como pagos. Para reduzir itens já pagos, utilize primeiro a opção <strong>Reabrir como Pendente</strong>.
                </div>
              )}

              {visibleProductIds.length === 0 ? (
                <div className="p-4 rounded-xl bg-card border border-dashed border-border text-center text-muted-foreground">
                  Nenhum item pago neste dia. Selecione um produto abaixo para incluir.
                </div>
              ) : (
                <div className="space-y-1.5">
                  {visibleProductIds.map((pid) => {
                    const prod = catalog.find((p) => p.id === pid);
                    const fallbackItem = dailyLaunches
                      .flatMap((g) => g.items || [])
                      .find((x) => x.productId === pid && !x.isCourtesy);
                    const pName = prod?.name || fallbackItem?.productName || pid;
                    const uPrice = Number(prod?.price ?? fallbackItem?.unitPrice ?? 0);
                    const curQty = Math.max(0, Number(editQuantities[pid] || 0));
                    const minLocked = Math.max(0, Number(activeDaySnapshot.lockedPaidMap[pid] || 0));
                    const origQty = Math.max(0, Number(activeDaySnapshot.origQtyMap[pid] || 0));

                    return (
                      <div
                        key={pid}
                        className={`p-2.5 rounded-xl border flex items-center justify-between gap-2 ${
                          curQty === 0
                            ? "bg-rose-500/5 border-rose-500/30 opacity-85"
                            : curQty !== origQty
                            ? "bg-amber-500/10 border-amber-500/40"
                            : "bg-card border-border"
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="font-bold text-xs text-foreground flex items-center gap-1.5 flex-wrap">
                            <span className={curQty === 0 ? "line-through text-muted-foreground" : ""}>
                              {pName}
                            </span>
                            {minLocked > 0 && (
                              <Badge className="bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30 text-[9px] px-1.5 py-0 h-4">
                                ✓ {minLocked} pago
                              </Badge>
                            )}
                          </div>
                          <span className="text-[10px] text-muted-foreground block">
                            R$ {uPrice.toFixed(2)} un.
                            {origQty !== curQty ? ` • Antes: ${origQty}x` : ""}
                          </span>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <span className="font-mono font-black text-xs text-sky-600 dark:text-sky-400 mr-1">
                            R$ {(curQty * uPrice).toFixed(2)}
                          </span>
                          <button
                            type="button"
                            aria-label={`Diminuir ${pName}`}
                            disabled={curQty <= minLocked}
                            onClick={() =>
                              setEditQuantities((prev) => ({
                                ...prev,
                                [pid]: Math.max(minLocked, curQty - 1)
                              }))
                            }
                            className="w-7 h-7 rounded-lg bg-muted/70 hover:bg-muted disabled:opacity-30 flex items-center justify-center border border-border"
                          >
                            <Minus className="w-3.5 h-3.5" />
                          </button>
                          <span className="font-black text-xs min-w-[22px] text-center">{curQty}</span>
                          <button
                            type="button"
                            aria-label={`Aumentar ${pName}`}
                            onClick={() =>
                              setEditQuantities((prev) => ({
                                ...prev,
                                [pid]: curQty + 1
                              }))
                            }
                            className="w-7 h-7 rounded-lg bg-sky-600 hover:bg-sky-500 text-white flex items-center justify-center font-bold"
                          >
                            <Plus className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {availableProductsToAdd.length > 0 && (
                <div className="pt-1">
                  <select
                    aria-label="Incluir outro produto na correção"
                    value={addProductId}
                    onChange={(e) => {
                      const sel = e.target.value;
                      if (!sel) return;
                      setEditQuantities((prev) => ({
                        ...prev,
                        [sel]: (Number(prev[sel]) || 0) + 1
                      }));
                      setAddProductId("");
                    }}
                    className="w-full h-9 rounded-xl border border-border bg-card px-3 text-xs font-bold text-foreground outline-none"
                  >
                    <option value="">+ Incluir / trocar por outro produto do catálogo...</option>
                    {availableProductsToAdd.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} — R$ {Number(p.price).toFixed(2)}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="admin-mb-corr-reason" className="text-xs font-bold">
                Motivo do Ajuste (Opcional)
              </Label>
              <Input
                id="admin-mb-corr-reason"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Ex: Repositora informou item trocado / lançamento duplicado"
                className="h-9 text-xs rounded-xl"
              />
            </div>

            {/* Aviso Inteligente de WhatsApp (Q4 & Q5) */}
            {hadPriorWhatsapp ? (
              <label className="p-3 rounded-2xl bg-sky-500/10 border border-sky-500/30 flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={sendCorrectionWa}
                  onChange={(e) => setSendCorrectionWa(e.target.checked)}
                  className="mt-0.5 rounded accent-sky-600"
                />
                <div className="space-y-0.5">
                  <span className="text-xs font-black text-foreground block">
                    📲 Enviar mensagem de WhatsApp informando a correção ao hóspede
                  </span>
                  <span className="text-[11px] text-muted-foreground block leading-snug">
                    O hóspede já recebeu aviso anterior de consumo. A mensagem mostrará claramente{" "}
                    <strong>Antes → Corrigido</strong> e o novo saldo atualizado (ou aviso de R$ 0,00 se zerado).
                  </span>
                </div>
              </label>
            ) : (
              <div className="p-3 rounded-2xl bg-muted/50 border border-border text-[11px] text-muted-foreground leading-snug">
                🔕 <strong>Sem disparo de WhatsApp:</strong> o hóspede ainda não recebeu nenhuma mensagem anterior de consumo nesta reserva, portanto o ajuste atualizará apenas o sistema.
              </div>
            )}

            <div className="p-3 rounded-2xl bg-card border border-border flex items-center justify-between text-xs">
              <span className="text-muted-foreground font-semibold">
                Antes: <strong className="font-mono text-foreground">R$ {activeDaySnapshot.origTotal.toFixed(2)}</strong>
              </span>
              <span className="font-black text-sky-600 dark:text-sky-400">
                Novo Total do Dia: <strong className="font-mono text-sm">R$ {nextTotal.toFixed(2)}</strong>
              </span>
            </div>
          </div>
        )}

        <DialogFooter className="pt-2 flex flex-col sm:flex-row gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={onClose}
            className="rounded-xl text-xs font-bold"
          >
            Cancelar
          </Button>
          {!loading && !loadError && (
            <Button
              type="button"
              disabled={saving || !hasDiff}
              onClick={handleSave}
              className="rounded-xl text-xs font-black bg-emerald-600 hover:bg-emerald-700 text-white"
            >
              {saving
                ? "Salvando Correção..."
                : nextTotal <= 0.01
                ? "Zerar Consumo do Dia (R$ 0,00)"
                : `Salvar Correção (R$ ${nextTotal.toFixed(2)})`}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
