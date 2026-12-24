import React, { useState, useEffect, useCallback } from "react";
import {
  Sliders,
  CheckCircle,
  Save,
  Plus,
  Trash2,
  Copy,
  Terminal,
  Layers,
  Send,
  RotateCcw,
  AlertCircle,
  Lock,
  Unlock,
  Coffee,
  BedDouble,
  Ban,
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { RestrictionConfig } from "./types";
import type { ActiveStopSellRange } from "./AvailabilityBlocksPanel";

type DeltaFieldKey =
  | "rate"
  | "minStay"
  | "maxStay"
  | "stopSell"
  | "closedToArrival"
  | "closedToDeparture"
  | "advance";

type SelectedFieldsMap = Record<DeltaFieldKey, boolean>;

const EMPTY_SELECTED_FIELDS: SelectedFieldsMap = {
  rate: false,
  minStay: false,
  maxStay: false,
  stopSell: false,
  closedToArrival: false,
  closedToDeparture: false,
  advance: false,
};

interface QueuedRestrictionRule extends RestrictionConfig {
  id: string;
  selectedFields: SelectedFieldsMap;
  independentMinStay: boolean;
}

interface ChannexTaskPreview {
  id: string;
  timestamp: string;
  endpoint: string;
  taskIds: string[];
  valuesCount: number;
  dateFrom: string;
  dateTo: string;
  trigger: string;
  status: string;
}

const PLAN_LABELS: Record<RestrictionConfig["planId"], string> = {
  all: "Todos os Planos",
  sem_cafe: "Sem Café",
  com_cafe: "Com Café",
};

interface RestrictionsTabProps {
  onUpdated?: () => void | Promise<void>;
}

function formatBrDateCompact(iso: string): string {
  if (!iso || iso.length < 10) return iso || "";
  const [y, m, d] = iso.slice(0, 10).split("-");
  return `${d}/${m}/${y}`;
}

export const RestrictionsTab: React.FC<RestrictionsTabProps> = ({ onUpdated }) => {
  const [restrictions, setRestrictions] = useState<RestrictionConfig>({
    dateStart: new Date().toISOString().substring(0, 10),
    dateEnd: new Date(Date.now() + 7 * 86400000).toISOString().substring(0, 10),
    planId: "all",
    minStay: 1,
    minStayArrival: 1,
    minStayThrough: 1,
    maxStay: 30,
    stopSell: false,
    closedToArrival: false,
    closedToDeparture: false,
    minAdvanceDays: 0,
    maxAdvanceDays: 365,
    rate: "",
    applyAsDefault: false,
  });

  const [selectedFields, setSelectedFields] = useState<SelectedFieldsMap>({ ...EMPTY_SELECTED_FIELDS });
  const [independentMinStay, setIndependentMinStay] = useState(false);
  const [queuedRules, setQueuedRules] = useState<QueuedRestrictionRule[]>([]);
  const [activeStopSellRanges, setActiveStopSellRanges] = useState<ActiveStopSellRange[]>([]);
  const [unlockingRangeId, setUnlockingRangeId] = useState<string | null>(null);
  const [recentTasks, setRecentTasks] = useState<ChannexTaskPreview[]>([]);
  const [savedSuccess, setSavedSuccess] = useState<string | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [rawInputs, setRawInputs] = useState<Record<string, string>>({});

  const loadRecentChannexTasks = useCallback(async () => {
    try {
      const r = await fetch("/api/wbp/channex/task-logs");
      if (r.ok) {
        const d = await r.json();
        if (Array.isArray(d?.logs)) {
          setRecentTasks(d.logs.filter((l: ChannexTaskPreview) => l.endpoint === "restrictions").slice(0, 6));
        }
      }
    } catch {
      // silent
    }
  }, []);

  const markField = (field: DeltaFieldKey, active = true) => {
    setValidationError(null);
    setSelectedFields((prev) => (prev[field] === active ? prev : { ...prev, [field]: active }));
  };

  const toggleField = (field: DeltaFieldKey) => {
    setValidationError(null);
    setSelectedFields((prev) => ({ ...prev, [field]: !prev[field] }));
  };

  const resetSelectedFields = () => {
    setSelectedFields({ ...EMPTY_SELECTED_FIELDS });
    setValidationError(null);
    setRestrictions((prev) => ({
      ...prev,
      rate: "",
      minStay: 1,
      minStayArrival: 1,
      minStayThrough: 1,
      maxStay: 30,
      stopSell: false,
      closedToArrival: false,
      closedToDeparture: false,
      applyAsDefault: false,
    }));
    setRawInputs({});
  };

  const updateRestrictionNumber = (
    field: "minStay" | "minStayArrival" | "minStayThrough" | "maxStay" | "minAdvanceDays" | "maxAdvanceDays",
    raw: string,
    min: number,
    max: number
  ) => {
    setRawInputs((prev) => ({ ...prev, [field]: raw }));
    if (field === "minStay" || field === "minStayArrival" || field === "minStayThrough") {
      markField("minStay", true);
    } else if (field === "maxStay") {
      markField("maxStay", true);
    } else {
      markField("advance", true);
    }
    if (raw.trim() === "") return;
    const parsed = Number(raw);
    if (!Number.isNaN(parsed)) {
      const clamped = Math.min(max, Math.max(min, Math.round(parsed)));
      setRestrictions((prev) => {
        if (field === "minStay" && !independentMinStay) {
          return { ...prev, minStay: clamped, minStayArrival: clamped, minStayThrough: clamped };
        }
        return { ...prev, [field]: clamped };
      });
    }
  };

  const normalizeRestrictionOnBlur = (
    field: "minStay" | "minStayArrival" | "minStayThrough" | "maxStay" | "minAdvanceDays" | "maxAdvanceDays",
    min: number,
    max: number,
    fallback: number
  ) => {
    const raw = rawInputs[field];
    if (raw !== undefined) {
      const parsed = raw.trim() === "" ? fallback : Number(raw);
      const clamped = Number.isNaN(parsed) ? fallback : Math.min(max, Math.max(min, Math.round(parsed)));
      setRestrictions((prev) => {
        if (field === "minStay" && !independentMinStay) {
          return { ...prev, minStay: clamped, minStayArrival: clamped, minStayThrough: clamped };
        }
        return { ...prev, [field]: clamped };
      });
      setRawInputs((prev) => {
        const next = { ...prev };
        delete next[field];
        return next;
      });
    }
  };

  useEffect(() => {
    fetch("/api/wbp/restrictions")
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (Array.isArray(data?.activeStopSellRanges)) {
          setActiveStopSellRanges(data.activeStopSellRanges);
        }
        if (data?.restrictions?.defaults) {
          const def = data.restrictions.defaults;
          setRawInputs({});
          const baseMin = Number(def.minStay ?? def.minNights ?? def.min_los_weekday ?? 1);
          setRestrictions((prev) => ({
            ...prev,
            minStay: baseMin,
            minStayArrival: Number(def.minStayArrival ?? def.min_stay_arrival ?? baseMin),
            minStayThrough: Number(def.minStayThrough ?? def.min_stay_through ?? baseMin),
            maxStay: Number(def.maxStay ?? def.maxNights ?? def.max_los ?? prev.maxStay),
            stopSell: Boolean(def.stopSell ?? def.close ?? prev.stopSell),
            closedToArrival: Boolean(def.closedToArrival ?? def.closearr ?? prev.closedToArrival),
            closedToDeparture: Boolean(def.closedToDeparture ?? def.closedep ?? prev.closedToDeparture),
            minAdvanceDays: Number(def.minAdvanceDays ?? def.min_advanced_offset ?? prev.minAdvanceDays),
            maxAdvanceDays: Number(def.maxAdvanceDays ?? def.max_advanced_offset ?? prev.maxAdvanceDays),
          }));
        }
      })
      .catch(() => {});
    loadRecentChannexTasks();
  }, [loadRecentChannexTasks]);

  const computeEffectiveFields = (cfg: RestrictionConfig, sel: SelectedFieldsMap): string[] => {
    const fields: string[] = [];
    const hasValidRate = Boolean(cfg.rate && Number(cfg.rate) > 0);
    if (sel.rate && hasValidRate) {
      fields.push("rate");
    }
    if (sel.minStay) {
      fields.push("min_stay_arrival", "min_stay_through");
    }
    if (sel.maxStay) {
      fields.push("max_stay");
    }
    if (sel.stopSell) {
      fields.push("stop_sell");
    }
    if (sel.closedToArrival) {
      fields.push("closed_to_arrival");
    }
    if (sel.closedToDeparture) {
      fields.push("closed_to_departure");
    }
    return fields;
  };

  const buildPayloadFromConfig = (
    cfg: RestrictionConfig,
    sel: SelectedFieldsMap,
    indepMin: boolean
  ) => {
    const fields = computeEffectiveFields(cfg, sel);
    const payload: Record<string, any> = {
      dateStart: cfg.dateStart,
      dateEnd: cfg.dateEnd,
      planId: cfg.planId,
      applyAsDefault: Boolean(cfg.applyAsDefault),
      fields,
    };

    if (sel.rate && cfg.rate && Number(cfg.rate) > 0) {
      payload.rate = Number(cfg.rate);
    }
    if (sel.minStay) {
      payload.minStay = cfg.minStay;
      payload.minStayArrival = indepMin ? (cfg.minStayArrival ?? cfg.minStay) : cfg.minStay;
      payload.minStayThrough = indepMin ? (cfg.minStayThrough ?? cfg.minStay) : cfg.minStay;
    }
    if (sel.maxStay) {
      payload.maxStay = cfg.maxStay;
    }
    if (sel.stopSell) {
      payload.stopSell = Boolean(cfg.stopSell);
    }
    if (sel.closedToArrival) {
      payload.closedToArrival = Boolean(cfg.closedToArrival);
    }
    if (sel.closedToDeparture) {
      payload.closedToDeparture = Boolean(cfg.closedToDeparture);
    }
    if (sel.advance) {
      payload.minAdvanceDays = cfg.minAdvanceDays;
      payload.maxAdvanceDays = cfg.maxAdvanceDays;
    }

    return payload;
  };

  const activeFieldCount =
    computeEffectiveFields(restrictions, selectedFields).length + (selectedFields.advance ? 1 : 0);

  const handleAddToBatch = () => {
    if (!restrictions.dateStart || !restrictions.dateEnd) return;
    if (activeFieldCount === 0) {
      setValidationError("Marque ou altere ao menos 1 campo (Tarifa ou Restrição) para adicionar um delta limpo à fila.");
      return;
    }
    setValidationError(null);
    setQueuedRules((prev) => [
      ...prev,
      {
        ...restrictions,
        minStayArrival: independentMinStay ? (restrictions.minStayArrival ?? restrictions.minStay) : restrictions.minStay,
        minStayThrough: independentMinStay ? (restrictions.minStayThrough ?? restrictions.minStay) : restrictions.minStay,
        selectedFields: { ...selectedFields },
        independentMinStay,
        fields: computeEffectiveFields(restrictions, selectedFields),
        id: `rule_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      },
    ]);
  };

  const handleRemoveFromBatch = (id: string) => {
    setQueuedRules((prev) => prev.filter((r) => r.id !== id));
  };

  const handleSave = async (useBatch = false) => {
    if (!useBatch && activeFieldCount === 0) {
      setValidationError("Marque ou altere ao menos 1 campo (Tarifa ou Restrição) antes de salvar.");
      return;
    }
    setValidationError(null);
    setIsSaving(true);
    try {
      const payload =
        useBatch && queuedRules.length > 0
          ? {
              rules: queuedRules.map((r) =>
                buildPayloadFromConfig(r, r.selectedFields, r.independentMinStay)
              ),
            }
          : buildPayloadFromConfig(restrictions, selectedFields, independentMinStay);

      const res = await fetch("/api/wbp/restrictions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (res.ok) {
        const resData = await res.json().catch(() => null);
        if (Array.isArray(resData?.activeStopSellRanges)) {
          setActiveStopSellRanges(resData.activeStopSellRanges);
        }
        if (useBatch) {
          setQueuedRules([]);
          setSavedSuccess(`Lote com ${queuedRules.length} deltas salvo e enfileirado em 1 chamada ARI (Site, WhatsApp e Channex.io)!`);
        } else {
          const fieldSummary = computeEffectiveFields(restrictions, selectedFields).join(", ") || "antecedência";
          setSavedSuccess(
            restrictions.applyAsDefault
              ? `Padrão global atualizado (${fieldSummary}) e sincronizado em Site, WhatsApp e Channex.io!`
              : `Delta limpo (${fieldSummary}) aplicado de ${restrictions.dateStart} a ${restrictions.dateEnd} (${PLAN_LABELS[restrictions.planId]}) em Site, WhatsApp e Channex.io!`
          );
        }
        onUpdated?.();
        setTimeout(() => {
          loadRecentChannexTasks();
        }, 2800);
        setTimeout(() => setSavedSuccess(null), 6000);
      }
    } catch {
      setSavedSuccess("Erro ao comunicar com o servidor de restrições.");
      setTimeout(() => setSavedSuccess(null), 4000);
    } finally {
      setIsSaving(false);
    }
  };

  const handleQuickUnlockRange = async (range: ActiveStopSellRange) => {
    setUnlockingRangeId(range.id);
    setValidationError(null);
    try {
      const res = await fetch("/api/wbp/restrictions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          dateStart: range.startDate,
          dateEnd: range.endDate,
          planId: range.planId,
          stopSell: false,
          fields: ["stop_sell"],
        }),
      });
      if (res.ok) {
        const data = await res.json().catch(() => null);
        if (Array.isArray(data?.activeStopSellRanges)) {
          setActiveStopSellRanges(data.activeStopSellRanges);
        }
        setSavedSuccess(
          `Bloqueio liberado (${range.label} • ${formatBrDateCompact(range.startDate)} → ${formatBrDateCompact(range.endDate)}) no Site, WhatsApp e Channex.io!`
        );
        onUpdated?.();
        setTimeout(() => loadRecentChannexTasks(), 2500);
        setTimeout(() => setSavedSuccess(null), 6000);
      }
    } catch {
      setValidationError("Erro ao liberar bloqueio Stop-Sell.");
    } finally {
      setUnlockingRangeId(null);
    }
  };

  const handleCopyTaskId = (taskId: string) => {
    navigator.clipboard?.writeText(taskId);
    setCopiedId(taskId);
    setTimeout(() => setCopiedId(null), 2000);
  };

  const renderFieldTogglePill = (key: DeltaFieldKey) => {
    const active = selectedFields[key];
    return (
      <button
        type="button"
        onClick={() => toggleField(key)}
        className={`text-[10px] font-bold px-2 py-0.5 rounded-full border transition-colors ${
          active
            ? "bg-[#0F3D4C] text-[#E5C98B] border-[#C5A059]/70"
            : "bg-muted/40 text-muted-foreground border-border hover:border-[#C5A059]/50"
        }`}
      >
        {active ? "✓ No Delta" : "+ Incluir"}
      </button>
    );
  };

  return (
    <div className="space-y-6">
      <Card className="border-border shadow-xs overflow-hidden">
        <CardHeader className="pb-3 border-b border-border/60 bg-gradient-to-r from-[#091E26]/[0.04] via-[#0F3D4C]/[0.04] to-transparent">
          <div className="flex flex-wrap justify-between items-center gap-2">
            <div className="flex items-center gap-2">
              <Sliders className="w-5 h-5 text-[#0F3D4C] dark:text-[#E5C98B]" />
              <CardTitle className="text-base font-bold text-foreground">
                Regras, Restrições e Tarifas por Período (Delta ARI • Channex.io)
              </CardTitle>
            </div>
            <Badge className="bg-[#091E26] text-[#E5C98B] border border-[#C5A059]/40 text-[11px] font-bold">
              Channex API v1 • Delta por Campo
            </Badge>
          </div>
          <CardDescription className="text-xs">
            Somente os campos marcados como <strong className="text-foreground">✓ No Delta</strong> são alterados no PMS e enviados à Channex.io — campos desmarcados permanecem intactos nas datas escolhidas.
          </CardDescription>
        </CardHeader>
        <CardContent className="pt-4 space-y-5">
          {/* Lista Viva de Bloqueios Stop-Sell Ativos (Unificado: Site Direto + WhatsApp + Channex) */}
          {activeStopSellRanges.length > 0 && (
            <div className="rounded-xl border border-rose-200 dark:border-rose-800/70 bg-rose-50/70 dark:bg-rose-950/25 p-3 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-extrabold text-rose-800 dark:text-rose-200">
                  <Lock className="w-3.5 h-3.5 text-rose-600" aria-hidden="true" />
                  <span>Bloqueios Stop-Sell Ativos ({activeStopSellRanges.length} período{activeStopSellRanges.length > 1 ? "s" : ""})</span>
                </div>
                <span className="text-[11px] font-semibold text-rose-700/80 dark:text-rose-300/80">
                  Aplicados em Site Direto, WhatsApp/Sofia e Channex
                </span>
              </div>
              <div className="space-y-1.5">
                {activeStopSellRanges.map((range) => {
                  const isUnlocking = unlockingRangeId === range.id;
                  return (
                    <div
                      key={range.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-white dark:bg-slate-900 border border-rose-200/80 dark:border-rose-800/60 px-3 py-2 text-xs"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge className="bg-rose-600 text-white text-[10px] font-bold gap-1">
                          {range.scope === "com_cafe" ? (
                            <Coffee className="w-3 h-3" aria-hidden="true" />
                          ) : range.scope === "sem_cafe" ? (
                            <BedDouble className="w-3 h-3" aria-hidden="true" />
                          ) : (
                            <Ban className="w-3 h-3" aria-hidden="true" />
                          )}
                          {range.label}
                        </Badge>
                        <span className="font-mono font-bold text-[#091E26] dark:text-white">
                          {formatBrDateCompact(range.startDate)}
                          {range.startDate !== range.endDate ? ` → ${formatBrDateCompact(range.endDate)}` : ""}
                        </span>
                        <span className="text-[11px] text-muted-foreground">
                          ({range.daysCount} {range.daysCount === 1 ? "dia" : "dias"})
                        </span>
                      </div>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={isUnlocking}
                        onClick={() => handleQuickUnlockRange(range)}
                        className="h-8 px-2.5 text-[11px] font-bold border-emerald-500/60 text-emerald-700 hover:bg-emerald-50 hover:text-emerald-800 dark:text-emerald-300 dark:hover:bg-emerald-950/40 gap-1 rounded-lg"
                      >
                        <Unlock className="w-3 h-3" aria-hidden="true" />
                        {isUnlocking ? "Liberando..." : "Desbloquear"}
                      </Button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Date range, Plan selector & optional Rate */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 p-3.5 bg-muted/20 rounded-xl border border-border/60">
            <div>
              <Label className="text-xs font-semibold text-muted-foreground">Data Início</Label>
              <Input
                type="date"
                value={restrictions.dateStart}
                onChange={(e) => setRestrictions((prev) => ({ ...prev, dateStart: e.target.value }))}
                className="h-9 text-xs mt-1"
              />
            </div>
            <div>
              <Label className="text-xs font-semibold text-muted-foreground">Data Fim</Label>
              <Input
                type="date"
                value={restrictions.dateEnd}
                onChange={(e) => setRestrictions((prev) => ({ ...prev, dateEnd: e.target.value }))}
                className="h-9 text-xs mt-1"
              />
            </div>
            <div>
              <Label className="text-xs font-semibold text-muted-foreground">Plano Alvo</Label>
              <Select
                value={restrictions.planId}
                onValueChange={(val: RestrictionConfig["planId"]) =>
                  setRestrictions((prev) => ({ ...prev, planId: val }))
                }
              >
                <SelectTrigger className="h-9 text-xs mt-1">
                  <SelectValue placeholder="Selecione o plano" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Todos os Planos (Sem + Com Café)</SelectItem>
                  <SelectItem value="sem_cafe">Apenas Sem Café</SelectItem>
                  <SelectItem value="com_cafe">Apenas Com Café</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div>
              <div className="flex items-center justify-between gap-1">
                <Label className="text-xs font-semibold text-muted-foreground">
                  Tarifa (R$)
                </Label>
                {renderFieldTogglePill("rate")}
              </div>
              <Input
                type="number"
                step="0.01"
                min="0"
                placeholder="Manter atual"
                value={restrictions.rate ?? ""}
                onChange={(e) => {
                  const v = e.target.value;
                  setRestrictions((prev) => ({ ...prev, rate: v }));
                  markField("rate", v.trim() !== "" && Number(v) > 0);
                }}
                className={`h-9 text-xs mt-1 font-bold ${
                  selectedFields.rate ? "border-[#C5A059] ring-1 ring-[#C5A059]/30" : ""
                }`}
              />
            </div>
          </div>

          {/* 7 Restrictions Grid — cada card tem toggle explícito de inclusão no delta */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {/* 1. Min Stay (Arrival & Through) */}
            <div
              className={`p-3 bg-card border rounded-xl space-y-2.5 transition-colors ${
                selectedFields.minStay ? "border-[#C5A059] bg-[#C5A059]/[0.03]" : "border-border"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <Label className="text-xs font-bold text-foreground block">
                      1. Estadia Mínima (Min Stay)
                    </Label>
                    {renderFieldTogglePill("minStay")}
                  </div>
                  <span className="text-[11px] text-muted-foreground">
                    {independentMinStay
                      ? "Arrival (chegada) e Through (estadia) independentes"
                      : "Aplica o mesmo mínimo em Arrival e Through"}
                  </span>
                </div>
                {!independentMinStay && (
                  <div className="flex items-center gap-1.5 w-24">
                    <Input
                      type="number"
                      min="1"
                      max="30"
                      value={rawInputs.minStay ?? restrictions.minStay}
                      onChange={(e) => updateRestrictionNumber("minStay", e.target.value, 1, 30)}
                      onBlur={() => normalizeRestrictionOnBlur("minStay", 1, 30, 1)}
                      className="h-8 text-xs font-bold text-right"
                    />
                    <span className="text-xs text-muted-foreground">noites</span>
                  </div>
                )}
              </div>

              <div className="flex items-center justify-between pt-1 border-t border-border/50">
                <span className="text-[11px] text-muted-foreground">
                  Separar Min Stay Arrival / Through
                </span>
                <Switch
                  checked={independentMinStay}
                  onCheckedChange={(val) => {
                    setIndependentMinStay(val);
                    markField("minStay", true);
                  }}
                />
              </div>

              {independentMinStay && (
                <div className="grid grid-cols-2 gap-2 pt-1">
                  <div>
                    <Label className="text-[10px] font-semibold text-muted-foreground">Min Stay Arrival</Label>
                    <Input
                      type="number"
                      min="1"
                      max="30"
                      value={rawInputs.minStayArrival ?? restrictions.minStayArrival ?? restrictions.minStay}
                      onChange={(e) => updateRestrictionNumber("minStayArrival", e.target.value, 1, 30)}
                      onBlur={() => normalizeRestrictionOnBlur("minStayArrival", 1, 30, 1)}
                      className="h-8 text-xs font-bold text-right mt-0.5"
                    />
                  </div>
                  <div>
                    <Label className="text-[10px] font-semibold text-muted-foreground">Min Stay Through</Label>
                    <Input
                      type="number"
                      min="1"
                      max="30"
                      value={rawInputs.minStayThrough ?? restrictions.minStayThrough ?? restrictions.minStay}
                      onChange={(e) => updateRestrictionNumber("minStayThrough", e.target.value, 1, 30)}
                      onBlur={() => normalizeRestrictionOnBlur("minStayThrough", 1, 30, 1)}
                      className="h-8 text-xs font-bold text-right mt-0.5"
                    />
                  </div>
                </div>
              )}
            </div>

            {/* 2. Max Stay */}
            <div
              className={`p-3 bg-card border rounded-xl flex items-center justify-between gap-2 transition-colors ${
                selectedFields.maxStay ? "border-[#C5A059] bg-[#C5A059]/[0.03]" : "border-border"
              }`}
            >
              <div>
                <div className="flex items-center gap-2">
                  <Label className="text-xs font-bold text-foreground block">
                    2. Estadia Máxima (Max Stay)
                  </Label>
                  {renderFieldTogglePill("maxStay")}
                </div>
                <span className="text-[11px] text-muted-foreground">
                  Limite contínuo por reserva (0 = sem limite)
                </span>
              </div>
              <div className="flex items-center gap-1.5 w-24 shrink-0">
                <Input
                  type="number"
                  min="0"
                  max="365"
                  value={rawInputs.maxStay ?? restrictions.maxStay}
                  onChange={(e) => updateRestrictionNumber("maxStay", e.target.value, 0, 365)}
                  onBlur={() => normalizeRestrictionOnBlur("maxStay", 0, 365, 30)}
                  className="h-8 text-xs font-bold text-right"
                />
                <span className="text-xs text-muted-foreground">noites</span>
              </div>
            </div>

            {/* 3. Stop Sell */}
            <div
              className={`p-3 bg-card border rounded-xl flex items-center justify-between gap-2 transition-colors ${
                selectedFields.stopSell ? "border-[#C5A059] bg-[#C5A059]/[0.03]" : "border-border"
              }`}
            >
              <div>
                <div className="flex items-center gap-2">
                  <Label className="text-xs font-bold text-foreground block">
                    3. Stop-Sell (Bloqueio de Vendas)
                  </Label>
                  {renderFieldTogglePill("stopSell")}
                </div>
                <span className="text-[11px] text-muted-foreground">
                  Envia somente <code className="text-[10px]">stop_sell</code> sem sobrescrever tarifa/min-stay
                </span>
              </div>
              <Switch
                checked={restrictions.stopSell}
                onCheckedChange={(val) => {
                  setRestrictions((prev) => ({ ...prev, stopSell: val }));
                  markField("stopSell", true);
                }}
              />
            </div>

            {/* 4. Closed to Arrival (CTA) */}
            <div
              className={`p-3 bg-card border rounded-xl flex items-center justify-between gap-2 transition-colors ${
                selectedFields.closedToArrival ? "border-[#C5A059] bg-[#C5A059]/[0.03]" : "border-border"
              }`}
            >
              <div>
                <div className="flex items-center gap-2">
                  <Label className="text-xs font-bold text-foreground block">
                    4. Fechado para Chegada (CTA)
                  </Label>
                  {renderFieldTogglePill("closedToArrival")}
                </div>
                <span className="text-[11px] text-muted-foreground">
                  Impede check-in nas datas selecionadas
                </span>
              </div>
              <Switch
                checked={restrictions.closedToArrival}
                onCheckedChange={(val) => {
                  setRestrictions((prev) => ({ ...prev, closedToArrival: val }));
                  markField("closedToArrival", true);
                }}
              />
            </div>

            {/* 5. Closed to Departure (CTD) */}
            <div
              className={`p-3 bg-card border rounded-xl flex items-center justify-between gap-2 transition-colors ${
                selectedFields.closedToDeparture ? "border-[#C5A059] bg-[#C5A059]/[0.03]" : "border-border"
              }`}
            >
              <div>
                <div className="flex items-center gap-2">
                  <Label className="text-xs font-bold text-foreground block">
                    5. Fechado para Saída (CTD)
                  </Label>
                  {renderFieldTogglePill("closedToDeparture")}
                </div>
                <span className="text-[11px] text-muted-foreground">
                  Impede check-out nas datas selecionadas
                </span>
              </div>
              <Switch
                checked={restrictions.closedToDeparture}
                onCheckedChange={(val) => {
                  setRestrictions((prev) => ({ ...prev, closedToDeparture: val }));
                  markField("closedToDeparture", true);
                }}
              />
            </div>

            {/* 6 & 7. Min and Max Advance Days */}
            <div
              className={`p-3 bg-card border rounded-xl flex items-center justify-between gap-2 transition-colors ${
                selectedFields.advance ? "border-[#C5A059] bg-[#C5A059]/[0.03]" : "border-border"
              }`}
            >
              <div>
                <div className="flex items-center gap-2">
                  <Label className="text-xs font-bold text-foreground block">
                    6 e 7. Janela de Antecedência
                  </Label>
                  {renderFieldTogglePill("advance")}
                </div>
                <span className="text-[11px] text-muted-foreground">
                  Mín / Máx dias antes do check-in (regra interna PMS)
                </span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <Input
                  type="number"
                  min="0"
                  max="30"
                  value={rawInputs.minAdvanceDays ?? restrictions.minAdvanceDays}
                  onChange={(e) => updateRestrictionNumber("minAdvanceDays", e.target.value, 0, 30)}
                  onBlur={() => normalizeRestrictionOnBlur("minAdvanceDays", 0, 30, 0)}
                  className="w-16 h-8 text-xs font-bold text-right"
                  title="Antecedência Mínima (dias)"
                />
                <span className="text-xs text-muted-foreground">a</span>
                <Input
                  type="number"
                  min="1"
                  max="365"
                  value={rawInputs.maxAdvanceDays ?? restrictions.maxAdvanceDays}
                  onChange={(e) => updateRestrictionNumber("maxAdvanceDays", e.target.value, 1, 365)}
                  onBlur={() => normalizeRestrictionOnBlur("maxAdvanceDays", 1, 365, 365)}
                  className="w-16 h-8 text-xs font-bold text-right"
                  title="Antecedência Máxima (dias)"
                />
                <span className="text-xs text-muted-foreground">dias</span>
              </div>
            </div>
          </div>

          {validationError && (
            <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-800 dark:text-amber-300 text-xs font-medium">
              <AlertCircle className="w-4 h-4 shrink-0" />
              {validationError}
            </div>
          )}

          {/* Escopo de aplicação e controles de lote */}
          <div className="flex flex-wrap items-center justify-between gap-3 px-3 py-2 rounded-xl bg-muted/25 border border-border/50 text-xs">
            <div className="flex items-center gap-2">
              <Switch
                id="apply-global-default"
                checked={Boolean(restrictions.applyAsDefault)}
                onCheckedChange={(val) => setRestrictions((prev) => ({ ...prev, applyAsDefault: val }))}
              />
              <Label htmlFor="apply-global-default" className="text-xs cursor-pointer font-medium">
                Também atualizar o padrão global (desmarcado = altera somente o período)
              </Label>
            </div>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={resetSelectedFields}
                className="h-8 text-xs text-muted-foreground hover:text-foreground gap-1"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Limpar Campos
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleAddToBatch}
                className="h-8 text-xs font-bold border-[#C5A059]/60 text-[#0F3D4C] dark:text-[#E5C98B] hover:bg-[#0F3D4C]/5 gap-1.5"
              >
                <Plus className="w-3.5 h-3.5" />
                Adicionar à Fila de Lote ({queuedRules.length})
              </Button>
            </div>
          </div>

          {/* Fila de Lote Multi-Data / Multi-Plano (envio em 1 chamada batched) */}
          {queuedRules.length > 0 && (
            <div className="rounded-xl border border-[#C5A059]/45 bg-[#091E26]/[0.03] dark:bg-[#091E26]/60 p-3.5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-bold text-foreground">
                  <Layers className="w-4 h-4 text-[#C5A059]" />
                  <span>Fila de Lote Delta ARI ({queuedRules.length} regras — enviadas em 1 única chamada Channex)</span>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setQueuedRules([])}
                    className="h-7 text-[11px] text-rose-600 hover:text-rose-700"
                  >
                    Limpar Fila
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    disabled={isSaving}
                    onClick={() => handleSave(true)}
                    className="h-8 text-xs font-bold bg-[#0F3D4C] hover:bg-[#091E26] text-white border border-[#C5A059]/40 gap-1.5 rounded-xl"
                  >
                    <Send className="w-3.5 h-3.5 text-[#E5C98B]" />
                    {isSaving ? "Enviando Lote..." : `Aplicar Lote (${queuedRules.length}) em 1 Chamada`}
                  </Button>
                </div>
              </div>
              <div className="space-y-1.5">
                {queuedRules.map((rule) => (
                  <div
                    key={rule.id}
                    className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 rounded-lg bg-card border border-border text-[11px]"
                  >
                    <div className="flex flex-wrap items-center gap-2 font-mono">
                      <Badge variant="outline" className="text-[10px] font-sans font-bold">
                        {PLAN_LABELS[rule.planId]}
                      </Badge>
                      <span>{rule.dateStart} → {rule.dateEnd}</span>
                      {rule.selectedFields.rate && rule.rate && Number(rule.rate) > 0 && (
                        <Badge className="bg-emerald-600/15 text-emerald-700 dark:text-emerald-300 border-emerald-600/30 text-[10px]">
                          R$ {Number(rule.rate).toFixed(2)}
                        </Badge>
                      )}
                      {rule.selectedFields.minStay && (
                        <Badge variant="secondary" className="text-[10px]">
                          Min: {rule.minStayArrival ?? rule.minStay}/{rule.minStayThrough ?? rule.minStay}
                        </Badge>
                      )}
                      {rule.selectedFields.maxStay && (
                        <Badge variant="secondary" className="text-[10px]">
                          Max: {rule.maxStay}
                        </Badge>
                      )}
                      {rule.selectedFields.stopSell && (
                        <Badge className="bg-rose-600/15 text-rose-700 dark:text-rose-300 border-rose-600/30 text-[10px]">
                          Stop-Sell: {rule.stopSell ? "ON" : "OFF"}
                        </Badge>
                      )}
                      {rule.selectedFields.closedToArrival && (
                        <Badge variant="secondary" className="text-[10px]">
                          CTA: {rule.closedToArrival ? "ON" : "OFF"}
                        </Badge>
                      )}
                      {rule.selectedFields.closedToDeparture && (
                        <Badge variant="secondary" className="text-[10px]">
                          CTD: {rule.closedToDeparture ? "ON" : "OFF"}
                        </Badge>
                      )}
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => handleRemoveFromBatch(rule.id)}
                      className="h-6 w-6 p-0 text-muted-foreground hover:text-rose-600"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </Button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Barra de salvamento individual */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-border/60">
            {savedSuccess ? (
              <span className="text-xs font-semibold text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5">
                <CheckCircle className="w-4 h-4 shrink-0" />
                {savedSuccess}
              </span>
            ) : (
              <span className="text-xs text-muted-foreground">
                {activeFieldCount > 0
                  ? `Pronto para enviar delta com ${activeFieldCount} campo(s) selecionado(s) para a Channex.io.`
                  : "Edite ou clique em '+ Incluir' apenas nos campos que deseja atualizar nesta chamada."}
              </span>
            )}

            <Button
              onClick={() => handleSave(false)}
              disabled={isSaving}
              size="sm"
              className="bg-[#0F3D4C] hover:bg-[#091E26] text-white font-bold text-xs h-9 px-4 gap-1.5 rounded-xl border border-[#C5A059]/40 shadow-xs"
            >
              <Save className="w-3.5 h-3.5 text-[#E5C98B]" />
              {isSaving ? "Gravando..." : "Salvar e Sincronizar Delta"}
            </Button>
          </div>

          {/* Últimos Task IDs de /restrictions (facilita auditoria & certificação) */}
          {recentTasks.length > 0 && (
            <div className="pt-3 border-t border-border/60 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                  <Terminal className="w-3.5 h-3.5 text-[#C5A059]" />
                  Últimos Task IDs Channex (/restrictions)
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={loadRecentChannexTasks}
                  className="h-6 text-[11px] text-muted-foreground"
                >
                  Atualizar
                </Button>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                {recentTasks.map((t) => {
                  const tid = t.taskIds?.[0] || "";
                  return (
                    <div
                      key={t.id}
                      className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-muted/30 border border-border/60 text-[11px]"
                    >
                      <div className="truncate font-mono">
                        <span className="font-bold text-[#0F3D4C] dark:text-[#E5C98B]">{tid || "sem-id"}</span>
                        <span className="text-muted-foreground ml-1.5 font-sans">
                          ({t.dateFrom} → {t.dateTo} • {t.valuesCount} blocos)
                        </span>
                      </div>
                      {tid && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => handleCopyTaskId(tid)}
                          className="h-6 px-2 text-[10px] shrink-0"
                        >
                          <Copy className="w-3 h-3 mr-1" />
                          {copiedId === tid ? "Copiado" : "Copiar"}
                        </Button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
};
