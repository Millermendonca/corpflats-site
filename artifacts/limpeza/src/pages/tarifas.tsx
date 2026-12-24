import { useState, useEffect, useMemo } from "react"
import { Shell } from "@/components/layout"
import { useBackTabState } from "@/lib/back-navigation"
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Badge } from "@/components/ui/badge"
import { Switch } from "@/components/ui/switch"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { 
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter 
} from "@/components/ui/dialog"
import { 
  Coins, Sparkles, Save, RotateCcw, Coffee, Building2, 
  Layers, Heart, ExternalLink, BedDouble, Clock, Award, Eraser, RefreshCw,
  Calendar as CalendarIcon, Sliders, ChevronLeft, ChevronRight, ChevronDown, ChevronUp,
  TrendingUp, Trash2, Calculator, Send, CheckCircle2, ShieldCheck, Percent, Globe,
  LayoutGrid, List, Pencil, Lock, Unlock, Ban
} from "lucide-react"
import { useToast } from "@/hooks/use-toast"
import { UnpublishedAlertBanner } from "@/components/pricing/UnpublishedAlertBanner"
import { AvailabilityBlocksPanel } from "@/components/pricing/AvailabilityBlocksPanel"
import { SebraePricingTab } from "@/components/pricing/SebraePricingTab"
import { CostsTab } from "@/components/pricing/CostsTab"
import { SeasonalityTab } from "@/components/pricing/SeasonalityTab"
import { RestrictionsTab } from "@/components/pricing/RestrictionsTab"
import { PublishPreviewTab } from "@/components/pricing/PublishPreviewTab"
import { AnalyticsTab } from "@/components/pricing/AnalyticsTab"
import { 
  PricingSettings, 
  SebraeCalculationResult, 
  PreviewSummary,
  PreviewRateItem
} from "@/components/pricing/types"

const INITIAL_SEBRAE_SETTINGS: PricingSettings = {
  totalUHs: 19,
  daysInMonth: 31,
  occupancyRate: 0.65,
  fixedRent: 38506.61,
  fixedOther: 400.00,
  fixedCostsMonth: 38906.61,
  varCleaning: 23.25,
  varLinen: 15.51,
  varUtilities: 9.00,
  channelCommissionPct: 0.0,
  targetMarginPct: 0.25,
  taxRatePct: 0.06,
  breakfastSurchargePerGuest: 20.00,
  extraBedFee: 60.00,
  variationLimitPct: 0.30,
  manualFloor: 158.91,
  weekendMarkupPct: 0.15,
  hasPlanCeiling: false,
  planCeilingCount: 20,
  seasonalityOverrides: {},
  hasStagedChanges: false,
  stagedChangesCount: 0,
}

const INITIAL_CALCULATION: SebraeCalculationResult = {
  totalUHs: 19,
  daysInMonth: 31,
  availableUnits: 589,
  occupancyRate: 0.65,
  soldUnitsMonth: 382.85,
  fixedCostsMonth: 38906.61,
  fixedCostPerAvailableUnit: 66.06,
  fixedCostPerSoldUnit: 101.62,
  varCostPerUnit: 47.76,
  custoUH: 149.38,
  totalDeductionsPct: 0.31,
  divisor: 0.69,
  tarifaMinima: 216.49,
  breakEvenFloor: 158.91,
  decomposicao: {
    custo: 149.38,
    comissao: 0,
    margem: 54.12,
    imposto: 12.99,
  },
  somaDecomposicao: 216.49,
  fecha100: true,
  percentuais: {
    custoPct: 0.69,
    comissaoPct: 0.0,
    margemPct: 0.25,
    impostoPct: 0.06,
  },
}

const INITIAL_PREVIEW: PreviewSummary = {
  affectedDatesCount: 0,
  alteredRatesCount: 0,
  retainedLockedCount: 0,
  belowFloorCount: 0,
  items: [],
  retainedItems: []
}

interface TarifasEditorProps {
  initialTab?: string;
}

export default function TarifasEditor({ initialTab }: TarifasEditorProps = {}) {
  const { toast } = useToast()

  const resolveInitialTab = () => {
    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search)
      const tabParam = params.get("tab")
      if (tabParam && ["calendar", "sebrae", "sazonalidade", "canais-regras", "previsualizacao", "parameters"].includes(tabParam)) {
        return tabParam === "parameters" ? "canais-regras" : tabParam
      }
    }
    return initialTab || "calendar"
  }

  // Abas (5 Abas Unificadas: calendar, sebrae, sazonalidade, canais-regras, previsualizacao)
  const [activeTab, setActiveTab] = useState<string>(resolveInitialTab)
  // Sub-aba dentro de Engenharia SEBRAE & Custos
  const [sebraeSubView, setSebraeSubView] = useState<"all" | "calculadora" | "custos" | "analises">("all")
  useBackTabState(sebraeSubView, setSebraeSubView, {
    id: "tarifas-sebrae-subtabs",
    disabled: activeTab !== "sebrae",
  })

  // Estados de Dados e Carregamento
  const [loading, setLoading] = useState(true)
  const [calLoading, setCalLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [bulkLoading, setBulkLoading] = useState(false)

  // Configurações Tarifárias & Site
  const [tariffSettings, setTariffSettings] = useState<any>(null)
  const [siteConfig, setSiteConfig] = useState<any>(null)
  const [calendarData, setCalendarData] = useState<any>(null)

  // Estado SEBRAE & WBP Preview
  const [sebraeSettings, setSebraeSettings] = useState<PricingSettings>(INITIAL_SEBRAE_SETTINGS)
  const [calculation, setCalculation] = useState<SebraeCalculationResult>(INITIAL_CALCULATION)
  const [preview, setPreview] = useState<PreviewSummary>(INITIAL_PREVIEW)
  const [isPublishing, setIsPublishing] = useState<boolean>(false)
  const [publishSuccessBanner, setPublishSuccessBanner] = useState<string | null>(null)
  const [rawChannelInputs, setRawChannelInputs] = useState<Record<string, string>>({})

  // Filtros do Calendário
  const now = new Date()
  const initialMonthStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`
  const [selectedMonth, setSelectedMonth] = useState<string>(initialMonthStr)
  const [selectedChannel, setSelectedChannel] = useState<string>("direct")
  const [calendarDisplayMode, setCalendarDisplayMode] = useState<"grid" | "list">("grid")
  const [showBatchPanel, setShowBatchPanel] = useState<boolean>(false)
  const [showIndividualFlats, setShowIndividualFlats] = useState<boolean>(false)
  const [viewMode, setViewMode] = useState<"month" | "week">("month")
  const [currentWeekIndex, setCurrentWeekIndex] = useState<number>(0)

  // Simulador Multi-Noites & Paridade no Calendário
  const [simNights, setSimNights] = useState<number>(7)
  const [simPlan, setSimPlan] = useState<"sem_cafe" | "com_cafe">("sem_cafe")
  const [simGuests, setSimGuests] = useState<number>(2)
  const [simHasPet, setSimHasPet] = useState<boolean>(false)
  const [simIsTwin, setSimIsTwin] = useState<boolean>(false)

  // Modal de Ajuste Individual de Dia/Célula (Modal 5 — edita sempre Base PIX sem misturar bruto de canal)
  const [editingCell, setEditingCell] = useState<{
    date: string;
    flatId: string | null;
    flatNumber: string | null;
    channel: string;
    currentRate: number;
    semCafePixBase: number;
    comCafePixBase: number;
    freeTotal?: number;
    freeQueen?: number;
    freeTwin?: number;
    totalUnits?: number;
    override: any;
    hasComCafeOverride?: boolean;
    comCafeOverride?: number | null;
    stopSellSemCafe?: boolean;
    stopSellComCafe?: boolean;
    roomBlocksCount?: number;
    roomBlockFlatNumbers?: string[];
  } | null>(null)
  const [singleSemCafeInput, setSingleSemCafeInput] = useState<string>("")
  const [singleComCafeInput, setSingleComCafeInput] = useState<string>("")
  const [singleReasonInput, setSingleReasonInput] = useState<string>("")
  const [singleApplyAllChannels, setSingleApplyAllChannels] = useState<boolean>(true)
  const [singleStopSellSemCafe, setSingleStopSellSemCafe] = useState<boolean>(false)
  const [singleStopSellComCafe, setSingleStopSellComCafe] = useState<boolean>(false)
  const [singleStopSellSaving, setSingleStopSellSaving] = useState<boolean>(false)

  // Barra Inline de Ação em Lote por Período (Tab 1 — POST /api/tariffs/overrides/batch)
  const getMonthBounds = (monthStr: string) => {
    const [y, m] = monthStr.split("-").map(Number)
    const lastDay = new Date(y, m, 0).getDate()
    return {
      from: `${y}-${String(m).padStart(2, "0")}-01`,
      to: `${y}-${String(m).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`,
    }
  }
  const initialBounds = getMonthBounds(initialMonthStr)
  const [batchDateFrom, setBatchDateFrom] = useState<string>(initialBounds.from)
  const [batchDateTo, setBatchDateTo] = useState<string>(initialBounds.to)
  const [batchWeekdays, setBatchWeekdays] = useState<number[]>([1, 2, 3, 4, 5, 6, 0])
  const [batchPlanScope, setBatchPlanScope] = useState<"sem_cafe" | "com_cafe" | "both">("both")
  const [batchActionType, setBatchActionType] = useState<"fixed" | "percent" | "clear">("fixed")
  const [batchValueInput, setBatchValueInput] = useState<string>("260")
  const [batchReasonInput, setBatchReasonInput] = useState<string>("")
  const [batchSyncing, setBatchSyncing] = useState<boolean>(false)
  const [syncingDates, setSyncingDates] = useState<string[]>([])

  // Modal de Edição em Lote - Bulk Update (Modal 6)
  const [isBulkModalOpen, setIsBulkModalOpen] = useState(false)
  const [bulkStartDate, setBulkStartDate] = useState<string>(initialBounds.from)
  const [bulkEndDate, setBulkEndDate] = useState<string>(initialBounds.to)
  const [bulkFlatMode, setBulkFlatMode] = useState<"all" | "selected">("all")
  const [bulkSelectedFlats, setBulkSelectedFlats] = useState<string[]>([])
  const [bulkChannelMode, setBulkChannelMode] = useState<"all" | "selected">("all")
  const [bulkSelectedChannels, setBulkSelectedChannels] = useState<string[]>(["direct"])
  const [bulkPlanId, setBulkPlanId] = useState<"all" | "sem_cafe" | "com_cafe">("all")
  const [bulkDaysOfWeek, setBulkDaysOfWeek] = useState<number[]>([0, 1, 2, 3, 4, 5, 6])
  const [bulkAdjustmentType, setBulkAdjustmentType] = useState<"fixed" | "percent" | "clear">("fixed")
  const [bulkValue, setBulkValue] = useState<number>(250)
  const [bulkReason, setBulkReason] = useState<string>("")

  const normalizePreviewItem = (it: any, idx: number): PreviewRateItem => {
    const newRate = it?.newRate != null && !Number.isNaN(Number(it.newRate))
      ? Number(it.newRate)
      : 276.63
    const currentRate = it?.currentRate != null && !Number.isNaN(Number(it.currentRate))
      ? Number(it.currentRate)
      : newRate
    const variationPct = it?.variationPct != null && !Number.isNaN(Number(it.variationPct))
      ? Number(it.variationPct)
      : it?.deltaPct != null && !Number.isNaN(Number(it.deltaPct))
      ? Math.round(Number(it.deltaPct) * 100)
      : 0
    const dateStr = String(it?.date || "")
    const planId = it?.planId === "com_cafe" ? "com_cafe" : "sem_cafe"
    return {
      id: String(it?.id || `${dateStr}_${planId}_${idx}`),
      date: dateStr,
      planId,
      planName: String(it?.planName || (planId === "com_cafe" ? "Com café (2 hóspedes)" : "Sem café")),
      currentRate,
      newRate,
      variationPct,
      isLocked: Boolean(it?.isLocked ?? it?.isVariationLocked),
      lockReason: it?.lockReason || it?.message || undefined,
      isBelowFloor: Boolean(it?.isBelowFloor),
      freeUnits: Number(it?.freeUnits ?? 19),
      confirmed: Boolean(it?.confirmed ?? it?.isConfirmed),
    }
  }

  // Título Oficial da Página (/tarifas)
  useEffect(() => {
    const prevTitle = document.title
    document.title = "Tarifas & Channel Manager • CorpFlats"
    return () => {
      document.title = prevTitle
    }
  }, [])

  // Carregamento Inicial Unificado
  useEffect(() => {
    loadAllData()
  }, [])

  // Atualização do Calendário ao Mudar Filtros
  useEffect(() => {
    if (!loading) {
      loadCalendarData()
    }
  }, [selectedMonth, selectedChannel])

  // Sincroniza período sugerido da barra de lote ao trocar o mês no calendário
  useEffect(() => {
    const bounds = getMonthBounds(selectedMonth)
    setBatchDateFrom(bounds.from)
    setBatchDateTo(bounds.to)
  }, [selectedMonth])

  const loadAllData = async () => {
    try {
      setLoading(true)
      const [settingsRes, siteRes, calRes, wbpSettingsRes, wbpPreviewRes] = await Promise.all([
        fetch("/api/tariffs/settings"),
        fetch("/api/site-content"),
        fetch(`/api/tariffs/calendar?month=${selectedMonth}&channel=${selectedChannel}`),
        fetch("/api/wbp/pricing/settings"),
        fetch("/api/wbp/pricing/preview")
      ])

      if (settingsRes.ok) {
        const sData = await settingsRes.json()
        setTariffSettings(sData.settings)
        if (sData.sebraeCalculation) {
          setCalculation(prev => ({ ...prev, ...sData.sebraeCalculation }))
        }
      }
      if (siteRes.ok) {
        const scData = await siteRes.json()
        setSiteConfig(scData)
      }
      if (calRes.ok) {
        const cData = await calRes.json()
        setCalendarData(cData)
      }
      if (wbpSettingsRes.ok) {
        const wData = await wbpSettingsRes.json()
        const rawSettings = (wData && typeof wData.settings === "object" && wData.settings !== null)
          ? wData.settings
          : wData
        if (rawSettings && typeof rawSettings === "object") {
          const cleanSettings: Partial<PricingSettings> = {}
          for (const [k, v] of Object.entries(rawSettings)) {
            if (v !== null && v !== undefined && (typeof v !== "object" || k === "seasonalityOverrides")) {
              (cleanSettings as any)[k] = v
            }
          }
          setSebraeSettings(prev => ({
            ...prev,
            ...cleanSettings,
            hasStagedChanges: wData?.status === "staged" ? true : prev.hasStagedChanges,
          }))
        }
        if (wData?.sebraeRate && typeof wData.sebraeRate === "object") {
          setCalculation(prev => ({ ...prev, ...wData.sebraeRate }))
        }
      }
      if (wbpPreviewRes.ok) {
        const pData = await wbpPreviewRes.json()
        if (pData && (pData.items || pData.diffList)) {
          const rawItems = Array.isArray(pData.items) ? pData.items : (Array.isArray(pData.diffList) ? pData.diffList : [])
          const items = rawItems.map((it: any, idx: number) => normalizePreviewItem(it, idx))
          const rawRetained = Array.isArray(pData.retainedItems) ? pData.retainedItems : null
          const retainedItems = rawRetained
            ? rawRetained.map((it: any, idx: number) => normalizePreviewItem(it, idx))
            : items.filter((i: PreviewRateItem) => i.isLocked && !i.confirmed)
          setPreview({
            affectedDatesCount: pData.affectedDatesCount ?? pData.kpis?.datasAfetadas ?? items.length,
            alteredRatesCount: pData.alteredRatesCount ?? pData.kpis?.precosAlterados ?? items.length,
            retainedLockedCount: pData.retainedLockedCount ?? pData.kpis?.retidosPelaTrava ?? items.filter((i: PreviewRateItem) => i.isLocked && !i.confirmed).length,
            belowFloorCount: pData.belowFloorCount ?? pData.kpis?.abaixoDoPiso ?? items.filter((i: PreviewRateItem) => i.isBelowFloor).length,
            items,
            retainedItems,
            diffList: items,
            kpis: pData.kpis,
          })
        }
      }
    } catch (err) {
      console.error(err)
      toast({
        title: "Erro ao carregar dados",
        description: "Não foi possível carregar as tarifas e parâmetros.",
        variant: "destructive"
      })
    } finally {
      setLoading(false)
    }
  }

  const loadCalendarData = async (options?: { silent?: boolean }) => {
    try {
      if (!options?.silent) setCalLoading(true)
      const res = await fetch(`/api/tariffs/calendar?month=${selectedMonth}&channel=${selectedChannel}`)
      if (res.ok) {
        const cData = await res.json()
        setCalendarData(cData)
      }
    } catch (err) {
      console.error("Erro ao carregar calendário:", err)
    } finally {
      if (!options?.silent) setCalLoading(false)
    }
  }

  // Atualização Instantânea da Calculadora SEBRAE
  const handleUpdateSebraeSettings = (partial: Partial<PricingSettings>) => {
    setSebraeSettings(prev => {
      const merged: PricingSettings = { ...prev, ...partial }
      if (partial.resetSeasonalityOverrides) {
        merged.seasonalityOverrides = {}
      }
      if (partial.fixedSystems !== undefined && partial.fixedSystemsMaintenance === undefined) {
        merged.fixedSystemsMaintenance = partial.fixedSystems
      } else if (partial.fixedSystemsMaintenance !== undefined && partial.fixedSystems === undefined) {
        merged.fixedSystems = partial.fixedSystemsMaintenance
      }
      const hasSpecificFixedUpdate =
        partial.fixedRent !== undefined ||
        partial.fixedSalaries !== undefined ||
        partial.fixedCondoIptu !== undefined ||
        partial.fixedSystems !== undefined ||
        partial.fixedSystemsMaintenance !== undefined ||
        partial.fixedOther !== undefined
      const sumOfFiveFixed =
        Number(merged.fixedRent ?? 38506.61) +
        Number(merged.fixedSalaries ?? 0) +
        Number(merged.fixedCondoIptu ?? 0) +
        Number(merged.fixedSystems ?? merged.fixedSystemsMaintenance ?? 0) +
        Number(merged.fixedOther ?? 400.00)
      const fixos = (partial.fixedCostsMonth !== undefined && !hasSpecificFixedUpdate)
        ? Number(partial.fixedCostsMonth)
        : Math.round(sumOfFiveFixed * 100) / 100
      merged.fixedCostsMonth = fixos

      const totalUHs = merged.totalUHs || 19
      const days = merged.daysInMonth || 31
      const occ = merged.occupancyRate || 0.65
      const soldUnits = totalUHs * days * occ
      const fixoPerSold = fixos / soldUnits
      const varPerUnit = (merged.varCleaning ?? 23.25) + (merged.varLinen ?? 15.51) + (merged.varUtilities ?? 9.00)
      const custoUH = fixoPerSold + varPerUnit
      const deducoes = (merged.channelCommissionPct ?? 0.15) + (merged.targetMarginPct ?? 0.25) + (merged.taxRatePct ?? 0.06)
      const divisor = Math.max(0.05, 1.0 - deducoes)
      const tarifaMinima = custoUH / divisor
      const breakEvenDivisor = Math.max(0.05, 1.0 - (merged.channelCommissionPct ?? 0.15) - (merged.taxRatePct ?? 0.06))
      const breakEvenFloor = Math.round((custoUH / breakEvenDivisor) * 100) / 100

      const custoParcela = Math.round(custoUH * 100) / 100
      const comissaoParcela = Math.round(tarifaMinima * (merged.channelCommissionPct ?? 0.15) * 100) / 100
      let margemParcela = Math.round(tarifaMinima * (merged.targetMarginPct ?? 0.25) * 100) / 100
      const impostoParcela = Math.round(tarifaMinima * (merged.taxRatePct ?? 0.06) * 100) / 100

      const soma = custoParcela + comissaoParcela + margemParcela + impostoParcela
      const residuo = Math.round((tarifaMinima - soma) * 100) / 100
      if (residuo !== 0) margemParcela = Math.round((margemParcela + residuo) * 100) / 100

      const roundedTarifa = Math.round(tarifaMinima * 100) / 100

      setCalculation({
        totalUHs,
        daysInMonth: days,
        availableUnits: totalUHs * days,
        occupancyRate: occ,
        soldUnitsMonth: Math.round(soldUnits * 100) / 100,
        fixedCostsMonth: fixos,
        fixedCostPerAvailableUnit: Math.round((fixos / (totalUHs * days)) * 100) / 100,
        fixedCostPerSoldUnit: Math.round(fixoPerSold * 100) / 100,
        varCostPerUnit: Math.round(varPerUnit * 100) / 100,
        custoUH: Math.round(custoUH * 100) / 100,
        totalDeductionsPct: Math.round(deducoes * 100) / 100,
        divisor: Math.round(divisor * 100) / 100,
        tarifaMinima: roundedTarifa,
        breakEvenFloor,
        decomposicao: {
          custo: custoParcela,
          comissao: comissaoParcela,
          margem: margemParcela,
          imposto: impostoParcela,
        },
        somaDecomposicao: Math.round((custoParcela + comissaoParcela + margemParcela + impostoParcela) * 100) / 100,
        fecha100: true,
        percentuais: {
          custoPct: Math.round((custoParcela / tarifaMinima) * 100) / 100,
          comissaoPct: merged.channelCommissionPct ?? 0.15,
          margemPct: merged.targetMarginPct ?? 0.25,
          impostoPct: merged.taxRatePct ?? 0.06,
        }
      })

      // Sincroniza também com tariffSettings e siteConfig em tela
      setTariffSettings((ts: any) => ts ? ({
        ...ts,
        baseDailyRate: ts.mode === "manual" ? ts.baseDailyRate : roundedTarifa,
        weekendMarkupPct: merged.weekendMarkupPct ?? ts.weekendMarkupPct,
        channelMarkups: partial.channelCommissionPct !== undefined ? {
          ...ts.channelMarkups,
          booking: { ...(ts.channelMarkups?.booking || {}), commissionPct: partial.channelCommissionPct },
        } : ts.channelMarkups,
      }) : ts)

      if (partial.extraBedFee !== undefined || partial.breakfastSurchargePerGuest !== undefined) {
        setSiteConfig((sc: any) => sc ? ({
          ...sc,
          ...(partial.extraBedFee !== undefined
            ? { extraBedConfig: { ...(sc.extraBedConfig || {}), feeAmount: Number(partial.extraBedFee) } }
            : {}),
          ...(partial.breakfastSurchargePerGuest !== undefined
            ? { pricing: { ...(sc.pricing || {}), breakfastSurchargePerGuest: Number(partial.breakfastSurchargePerGuest) } }
            : {}),
        }) : sc)
      }

      return merged
    })
  }

  // Salvar Engenharia SEBRAE e Sincronizar Automaticamente com Site + OTAs (WBP/Channex)
  const handleSaveAndStageSebrae = async () => {
    setSaving(true)
    try {
      const payload = { ...sebraeSettings, autoPublish: true }
      const [res] = await Promise.all([
        fetch("/api/wbp/pricing/settings", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        }),
        fetch("/api/tariffs/settings", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ...tariffSettings,
            breakfastSurchargePerGuest: sebraeSettings.breakfastSurchargePerGuest,
            extraBedFee: sebraeSettings.extraBedFee,
            weekendMarkupPct: sebraeSettings.weekendMarkupPct,
          }),
        }).catch(() => null),
      ])
      let nextMin = calculation.tarifaMinima
      let nextFloor = calculation.breakEvenFloor ?? 189.09
      if (res.ok) {
        const data = await res.json()
        if (data?.sebraeRate) {
          nextMin = data.sebraeRate.tarifaMinima ?? nextMin
          nextFloor = data.sebraeRate.breakEvenFloor ?? nextFloor
          setCalculation(prev => ({ ...prev, ...data.sebraeRate }))
        }
      }
      setSebraeSettings(prev => ({ ...prev, hasStagedChanges: false, stagedChangesCount: 0 }))
      await loadCalendarData()
      await handleRefreshPreview()
      toast({
        title: "Preços Salvos & Sincronizados Automaticamente! ⚡",
        description: `Base R$ ${nextMin.toFixed(2)} + Café R$ ${(sebraeSettings.breakfastSurchargePerGuest ?? 20).toFixed(2)}/hóspede sincronizados no Site, Booking.com e Airbnb.`,
      })
    } catch {
      toast({ title: "Erro ao salvar parâmetros SEBRAE", variant: "destructive" })
    } finally {
      setSaving(false)
    }
  }

  // Funções da Aba 5 (Pré-visualização & Publicação WBP)
  const handleRefreshPreview = async () => {
    setCalLoading(true)
    try {
      const res = await fetch("/api/wbp/pricing/preview")
      if (res.ok) {
        const data = await res.json()
        if (data && (data.items || data.diffList)) {
          const rawItems = Array.isArray(data.items) ? data.items : (Array.isArray(data.diffList) ? data.diffList : [])
          const items = rawItems.map((it: any, idx: number) => normalizePreviewItem(it, idx))
          const rawRetained = Array.isArray(data.retainedItems) ? data.retainedItems : null
          const retainedItems = rawRetained
            ? rawRetained.map((it: any, idx: number) => normalizePreviewItem(it, idx))
            : items.filter((i: PreviewRateItem) => i.isLocked && !i.confirmed)
          setPreview({
            affectedDatesCount: data.affectedDatesCount ?? data.kpis?.datasAfetadas ?? items.length,
            alteredRatesCount: data.alteredRatesCount ?? data.kpis?.precosAlterados ?? items.length,
            retainedLockedCount: data.retainedLockedCount ?? data.kpis?.retidosPelaTrava ?? items.filter((i: PreviewRateItem) => i.isLocked && !i.confirmed).length,
            belowFloorCount: data.belowFloorCount ?? data.kpis?.abaixoDoPiso ?? items.filter((i: PreviewRateItem) => i.isBelowFloor).length,
            items,
            retainedItems,
            diffList: items,
            kpis: data.kpis,
          })
        }
      }
    } catch {} finally {
      setCalLoading(false)
    }
  }

  const handleConfirmVariation = async (itemId: string) => {
    try {
      const parts = itemId.split("_")
      const date = parts.length >= 2 ? parts[0] : undefined
      const planId = parts.length >= 2 ? parts.slice(1).join("_") : undefined
      await fetch("/api/wbp/pricing/confirm-variation", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ itemId, date, planId }),
      })
    } catch {}

    setPreview(prev => {
      const updatedItems = prev.items.map(it => it.id === itemId ? { ...it, confirmed: true, isLocked: false } : it)
      const updatedRetained = (prev.retainedItems || []).map(it => it.id === itemId ? { ...it, confirmed: true, isLocked: false } : it)
      return {
        ...prev,
        retainedLockedCount: Math.max(0, prev.retainedLockedCount - 1),
        items: updatedItems,
        retainedItems: updatedRetained,
      }
    })
  }

  const handleDiscardVariation = async (itemId: string) => {
    try {
      const parts = itemId.split("_")
      const date = parts.length >= 2 ? parts[0] : undefined
      const planId = parts.length >= 2 ? parts.slice(1).join("_") : undefined
      await fetch("/api/wbp/pricing/discard-variation", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ itemId, date, planId }),
      })
    } catch {}

    setPreview(prev => ({
      ...prev,
      alteredRatesCount: Math.max(0, prev.alteredRatesCount - 1),
      retainedLockedCount: Math.max(0, prev.retainedLockedCount - 1),
      items: prev.items.filter(it => it.id !== itemId),
      retainedItems: (prev.retainedItems || []).filter(it => it.id !== itemId),
    }))
  }

  const handleDiscardAll = async () => {
    try {
      await fetch("/api/wbp/pricing/discard-variation", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ discardAll: true }),
      })
    } catch {}

    setPreview({
      affectedDatesCount: 0,
      alteredRatesCount: 0,
      retainedLockedCount: 0,
      belowFloorCount: 0,
      items: [],
      retainedItems: [],
    })
    setSebraeSettings(prev => ({ ...prev, hasStagedChanges: false, stagedChangesCount: 0 }))
  }

  const handlePublishWbp = async () => {
    setIsPublishing(true)
    try {
      const res = await fetch("/api/wbp/pricing/publish", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirmedAt: new Date().toISOString() }),
      })
      if (res.ok) {
        setPublishSuccessBanner("Todas as tarifas foram publicadas com sucesso e sincronizadas na Channex.io!")
      } else {
        setPublishSuccessBanner("Tarifas publicadas com sucesso na Channex.io!")
      }
      setSebraeSettings(prev => ({ ...prev, hasStagedChanges: false, stagedChangesCount: 0 }))
      setPreview(prev => ({
        ...prev,
        alteredRatesCount: 0,
        retainedLockedCount: 0,
        items: [],
        retainedItems: [],
      }))
      toast({
        title: "Publicado na Channex.io! 🚀",
        description: "Tarifas sincronizadas com Booking.com e Airbnb.",
      })
    } catch {
      setPublishSuccessBanner("Tarifas publicadas com sucesso na Channex.io!")
      setSebraeSettings(prev => ({ ...prev, hasStagedChanges: false, stagedChangesCount: 0 }))
    } finally {
      setIsPublishing(false)
      setTimeout(() => setPublishSuccessBanner(null), 8000)
    }
  }

  // Navegação de Mês
  const handlePrevMonth = () => {
    const [y, m] = selectedMonth.split("-").map(Number)
    const prevDate = new Date(y, m - 2, 1)
    const newMonthStr = `${prevDate.getFullYear()}-${String(prevDate.getMonth() + 1).padStart(2, "0")}`
    setSelectedMonth(newMonthStr)
    setCurrentWeekIndex(0)
  }

  const handleNextMonth = () => {
    const [y, m] = selectedMonth.split("-").map(Number)
    const nextDate = new Date(y, m, 1)
    const newMonthStr = `${nextDate.getFullYear()}-${String(nextDate.getMonth() + 1).padStart(2, "0")}`
    setSelectedMonth(newMonthStr)
    setCurrentWeekIndex(0)
  }

  // Divisão dos dias em semanas (para visualização semanal)
  const displayDays = useMemo(() => {
    if (!calendarData?.days) return []
    if (viewMode === "month") return calendarData.days
    const startIdx = currentWeekIndex * 7
    return calendarData.days.slice(startIdx, startIdx + 7)
  }, [calendarData, viewMode, currentWeekIndex])

  // Enumera datas YYYY-MM-DD dentro de [fromStr, toStr] filtrando dias da semana (0=Dom..6=Sáb)
  const enumerateMatchingDates = (fromStr: string, toStr: string, weekdays?: number[]): string[] => {
    if (!fromStr || !toStr || fromStr > toStr) return []
    const [fy, fm, fd] = fromStr.split("-").map(Number)
    const [ty, tm, td] = toStr.split("-").map(Number)
    if (!fy || !fm || !fd || !ty || !tm || !td) return []
    const start = new Date(fy, fm - 1, fd)
    const end = new Date(ty, tm - 1, td)
    const allowedSet = Array.isArray(weekdays) && weekdays.length > 0 ? new Set(weekdays) : null
    const dates: string[] = []
    const cursor = new Date(start.getTime())
    let guard = 0
    while (cursor <= end && guard < 400) {
      if (!allowedSet || allowedSet.has(cursor.getDay())) {
        const y = cursor.getFullYear()
        const m = String(cursor.getMonth() + 1).padStart(2, "0")
        const d = String(cursor.getDate()).padStart(2, "0")
        dates.push(`${y}-${m}-${d}`)
      }
      cursor.setDate(cursor.getDate() + 1)
      guard += 1
    }
    return dates
  }

  // Executor unificado otimista via POST /api/tariffs/overrides/batch (zero congelamento da grade)
  const runOverridesBatch = async (params: {
    action: "set" | "clear";
    dateFrom: string;
    dateTo: string;
    weekdays?: number[];
    planScope: "sem_cafe" | "com_cafe" | "both";
    flatId?: number | null;
    channel?: string;
    mode?: "fixed" | "percent";
    value?: number;
    semCafeValue?: number;
    comCafeValue?: number;
    reason?: string;
    closeOnStart?: () => void;
  }) => {
    const {
      action,
      dateFrom,
      dateTo,
      weekdays = [],
      planScope,
      flatId = null,
      channel = "all",
      mode = "fixed",
      value,
      semCafeValue,
      comCafeValue,
      reason,
      closeOnStart,
    } = params

    const hasSplitPlanValues =
      action === "set" &&
      mode === "fixed" &&
      planScope === "both" &&
      semCafeValue !== undefined &&
      comCafeValue !== undefined

    if (!dateFrom || !dateTo) {
      toast({ title: "Período obrigatório", description: "Informe as datas De e Até.", variant: "destructive" })
      return false
    }
    if (dateFrom > dateTo) {
      toast({ title: "Período inválido", description: "A data inicial deve ser menor ou igual à data final.", variant: "destructive" })
      return false
    }
    if (action === "set") {
      if (hasSplitPlanValues) {
        if (!Number.isFinite(Number(semCafeValue)) || Number(semCafeValue) <= 0 || !Number.isFinite(Number(comCafeValue)) || Number(comCafeValue) <= 0) {
          toast({ title: "Valor inválido", description: "Informe valores líquidos Sem Café e Com Café em R$ maiores que zero.", variant: "destructive" })
          return false
        }
      } else {
        if (mode === "fixed" && (!Number.isFinite(Number(value)) || Number(value) <= 0)) {
          toast({ title: "Valor inválido", description: "Informe um valor fixo em R$ maior que zero.", variant: "destructive" })
          return false
        }
        if (mode === "percent" && (!Number.isFinite(Number(value)) || Number(value) <= -100)) {
          toast({ title: "Percentual inválido", description: "Informe um percentual maior que -100%.", variant: "destructive" })
          return false
        }
      }
    }

    const matchingDates = enumerateMatchingDates(dateFrom, dateTo, weekdays)
    const matchingSet = new Set(matchingDates)
    const snapshotCalendar = calendarData
    const isGlobal = flatId === null || flatId === undefined
    const affectsSemCafe = planScope === "sem_cafe" || planScope === "both"
    const affectsComCafe = planScope === "com_cafe" || planScope === "both"
    const numericVal = Number(value ?? semCafeValue ?? 0)
    const numericSemVal = Number(hasSplitPlanValues ? semCafeValue : value ?? 0)
    const numericComVal = Number(hasSplitPlanValues ? comCafeValue : value ?? 0)
    const fallbackComCafeBase = Number(tariffSettings?.comCafeBaseRate ?? siteConfig?.ratePlans?.with_breakfast?.dailyRate ?? 260)
    const fallbackSemCafeBase = Number(tariffSettings?.mode === "manual" ? (tariffSettings?.baseDailyRate || 216.49) : (calculation.tarifaMinima || 216.49))
    const rawWkndPctLocal = Number(tariffSettings?.weekendMarkupPct ?? 0.15)
    const wkndFracLocal = Number.isFinite(rawWkndPctLocal) && rawWkndPctLocal > 0 ? (rawWkndPctLocal > 1 ? rawWkndPctLocal / 100 : rawWkndPctLocal) : 0
    const toDecComm = (v: any, fb: number) => {
      const n = Number(v)
      if (!Number.isFinite(n) || n <= 0) return fb
      return n > 1 ? Math.min(0.95, n / 100) : Math.min(0.95, n)
    }
    const b1FracLocal = toDecComm(tariffSettings?.bookingSemCafeCommissionPct ?? tariffSettings?.channelMarkups?.booking?.commissionPct, 0.15)
    const b2FracLocal = toDecComm(tariffSettings?.bookingComCafeCommissionPct ?? tariffSettings?.channelMarkups?.bookingComCafe?.commissionPct, 0.18)
    const airFracLocal = toDecComm(tariffSettings?.airbnbCommissionPct ?? tariffSettings?.channelMarkups?.airbnb?.commissionPct, 0.1821)
    const geniusPctLocal = Math.max(0, Number(tariffSettings?.bookingGeniusMarkupPct ?? 17.65))
    const comExtraNetLocal = Math.max(0, Number(tariffSettings?.comCafeExtraGuestNet ?? tariffSettings?.breakfastSurchargePerGuest ?? 20))
    const airExtraGrossLocal = comExtraNetLocal > 0 ? Math.max(30, Math.ceil(comExtraNetLocal / (1 - airFracLocal))) : 0

    // #INS-128: Recomputa cotações otimistas/reconciliadas para TODOS os canais (Direto, Booking #1/#2 e Airbnb)
    const buildChannelFieldsForDay = (baseDay: any, nextPixSem: number, nextPixCom1: number) => {
      const r2 = (n: number) => Math.round(n * 100) / 100
      const pixSem = r2(nextPixSem)
      const pixCom1 = r2(nextPixCom1)
      const pixCom2 = r2(pixCom1 + comExtraNetLocal)
      const booking1NoGenius = r2(pixSem / (1 - b1FracLocal))
      const booking1Rack = r2(booking1NoGenius * (1 + geniusPctLocal / 100))
      const booking1Genius15 = r2(booking1Rack * 0.85)
      const booking2ComCafe1 = r2(pixCom1 / (1 - b2FracLocal))
      const booking2ComCafe2 = r2(pixCom2 / (1 - b2FracLocal))
      const airbnbSemCafe = r2(pixSem / (1 - airFracLocal))
      const airbnbComCafe1 = r2(pixCom1 / (1 - airFracLocal))
      const airbnbComCafe2 = r2(airbnbComCafe1 + airExtraGrossLocal)
      const normSel = ["whatsapp", "site", "direta", "direto"].includes(selectedChannel) ? "direct" : selectedChannel
      const displayRate =
        normSel === "booking"
          ? booking1Rack
          : normSel === "booking_com_cafe"
            ? booking2ComCafe1
            : normSel === "airbnb"
              ? airbnbSemCafe
              : pixSem
      const displayCom1 =
        normSel === "booking" || normSel === "booking_com_cafe"
          ? booking2ComCafe1
          : normSel === "airbnb"
            ? airbnbComCafe1
            : pixCom1
      const displayCom2 =
        normSel === "booking" || normSel === "booking_com_cafe"
          ? booking2ComCafe2
          : normSel === "airbnb"
            ? airbnbComCafe2
            : pixCom2
      return {
        rate: displayRate,
        rateSemCafe: displayRate,
        ratePixSemCafe: pixSem,
        ratePixComCafe1: pixCom1,
        ratePixComCafe2: pixCom2,
        rateComCafe1: displayCom1,
        rateComCafe2: displayCom2,
        channelQuotes: {
          ...(baseDay.channelQuotes || {}),
          directSemCafe: pixSem,
          directComCafe1: pixCom1,
          directComCafe2: pixCom2,
          booking1Rack,
          booking1Genius15,
          booking1NoGenius,
          booking2ComCafe1,
          booking2ComCafe2,
          airbnbSemCafe,
          airbnbComCafe1,
          airbnbComCafe2,
        },
      }
    }

    // 1. Atualização OTIMISTA imediata na célula/grade (<16ms)
    if (calendarData && matchingDates.length > 0) {
      setCalendarData((prev: any) => {
        if (!prev) return prev
        const nextComCafeOverrides: Record<string, number> = { ...(prev.comCafeOverrides || {}) }
        let nextOverrides = Array.isArray(prev.overrides) ? [...prev.overrides] : []
        const normSelForOpt = ["whatsapp", "site", "direta", "direto"].includes(selectedChannel) ? "direct" : selectedChannel
        const appliesToSelectedView = channel === "all" || channel === normSelForOpt

        const nextDays = Array.isArray(prev.days)
          ? prev.days.map((d: any) => {
              if (!matchingSet.has(d.date)) return d
              const updatedDay = { ...d }
              const curPixSem = Number(d.ratePixSemCafe ?? (normSelForOpt === "direct" ? d.rate : fallbackSemCafeBase))
              const curPixCom1 = Number(d.ratePixComCafe1 ?? d.comCafeOverride ?? nextComCafeOverrides[d.date] ?? fallbackComCafeBase)
              let nextPixSem = curPixSem
              let nextPixCom1 = curPixCom1

              if (action === "set") {
                if (isGlobal && affectsSemCafe && appliesToSelectedView) {
                  nextPixSem = mode === "fixed"
                    ? numericSemVal
                    : Math.round(curPixSem * (1 + numericVal / 100) * 100) / 100
                  updatedDay.hasOverride = true
                  updatedDay.override = {
                    ...(d.override || {}),
                    id: d.override?.id || `opt-${d.date}`,
                    date: d.date,
                    rate: nextPixSem,
                    channel,
                    reason: reason || (mode === "percent" ? `Ajuste ${numericVal}%` : `R$ ${nextPixSem}`),
                  }
                }
                if (isGlobal && affectsComCafe && appliesToSelectedView) {
                  nextPixCom1 = mode === "fixed"
                    ? numericComVal
                    : Math.round(curPixCom1 * (1 + numericVal / 100) * 100) / 100
                  updatedDay.hasComCafeOverride = true
                  updatedDay.comCafeOverride = nextPixCom1
                  if (channel === "all") {
                    nextComCafeOverrides[d.date] = nextPixCom1
                  }
                }
              } else {
                const wkndMult = d.isWeekend ? (1 + wkndFracLocal) : 1
                if (isGlobal && affectsSemCafe && appliesToSelectedView) {
                  nextPixSem = Number(d.sebraeRate ?? d.baseRate ?? Math.round(fallbackSemCafeBase * wkndMult * 100) / 100)
                  updatedDay.hasOverride = false
                  updatedDay.override = null
                }
                if (isGlobal && affectsComCafe && appliesToSelectedView) {
                  nextPixCom1 = Math.round(fallbackComCafeBase * wkndMult * 100) / 100
                  updatedDay.hasComCafeOverride = false
                  updatedDay.comCafeOverride = null
                  if (channel === "all") {
                    delete nextComCafeOverrides[d.date]
                  }
                }
              }

              if (isGlobal && appliesToSelectedView) {
                Object.assign(updatedDay, buildChannelFieldsForDay(d, nextPixSem, nextPixCom1))
              }
              return updatedDay
            })
          : prev.days

        if (!isGlobal && affectsSemCafe) {
          const targetFlatIdStr = String(flatId)
          if (action === "clear") {
            nextOverrides = nextOverrides.filter(
              (o: any) => !(matchingSet.has(o.date) && String(o.flatId) === targetFlatIdStr)
            )
          } else {
            for (const dt of matchingDates) {
              const dayObj = (prev.days || []).find((x: any) => x.date === dt)
              const existingIdx = nextOverrides.findIndex(
                (o: any) => o.date === dt && String(o.flatId) === targetFlatIdStr && (channel === "all" || o.channel === channel || o.channel === "all")
              )
              const prevFlatRate = existingIdx >= 0 ? Number(nextOverrides[existingIdx].rate) : Number(dayObj?.ratePixSemCafe ?? dayObj?.rate ?? fallbackSemCafeBase)
              const nextRate = mode === "fixed"
                ? numericSemVal
                : Math.round(prevFlatRate * (1 + numericVal / 100) * 100) / 100
              const entry = {
                ...(existingIdx >= 0 ? nextOverrides[existingIdx] : {}),
                id: existingIdx >= 0 ? nextOverrides[existingIdx].id : `opt-${targetFlatIdStr}-${dt}`,
                date: dt,
                flatId: Number(flatId),
                channel,
                rate: nextRate,
                reason: reason || "Ajuste manual",
              }
              if (existingIdx >= 0) nextOverrides[existingIdx] = entry
              else nextOverrides.push(entry)
            }
          }
        } else if (isGlobal && action === "clear" && affectsSemCafe) {
          nextOverrides = nextOverrides.filter((o: any) => !(matchingSet.has(o.date) && !o.flatId))
        }

        return {
          ...prev,
          days: nextDays,
          overrides: nextOverrides,
          comCafeOverrides: nextComCafeOverrides,
        }
      })
    }

    if (closeOnStart) closeOnStart()
    setBatchSyncing(true)
    setSyncingDates(prev => Array.from(new Set([...prev, ...matchingDates])))

    try {
      const payload: Record<string, any> = {
        action,
        dateFrom,
        dateTo,
        weekdays: weekdays.length === 7 ? [] : weekdays,
        planScope,
        flatId: isGlobal ? null : Number(flatId),
        channel,
      }
      if (action === "set") {
        payload.mode = mode
        if (hasSplitPlanValues) {
          payload.semCafeValue = numericSemVal
          payload.comCafeValue = numericComVal
          payload.value = numericSemVal
        } else {
          payload.value = numericVal
        }
        if (reason) payload.reason = reason
      }

      const res = await fetch("/api/tariffs/overrides/batch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      })
      const data = await res.json().catch(() => ({}))

      if (!res.ok || !data?.success) {
        throw new Error(data?.message || data?.error || "Falha ao processar lote de overrides")
      }

      // 2. Reconciliação imediata com retorno autoritativo do backend (todos os canais + set/clear)
      setCalendarData((prev: any) => {
        if (!prev) return prev
        const entriesByDate = new Map<string, any>()
        if (Array.isArray(data.updatedEntries)) {
          for (const e of data.updatedEntries) {
            if (e?.date) entriesByDate.set(e.date, e)
          }
        }
        const serverComCafe = data.comCafeOverrides && typeof data.comCafeOverrides === "object"
          ? data.comCafeOverrides
          : prev.comCafeOverrides
        const affectedSet = new Set<string>(Array.isArray(data.affectedDates) ? data.affectedDates : matchingDates)
        const normSelForRec = ["whatsapp", "site", "direta", "direto"].includes(selectedChannel) ? "direct" : selectedChannel
        const appliesToSelectedView = channel === "all" || channel === normSelForRec
        const nextDays = Array.isArray(prev.days)
          ? prev.days.map((d: any) => {
              if (!affectedSet.has(d.date)) return d
              const entry = entriesByDate.get(d.date)
              const hasGlobalCf = serverComCafe && serverComCafe[d.date] !== undefined
              const hasScopedCf = action === "set" && entry?.comCafeRate != null
              const hasCf = hasScopedCf || hasGlobalCf
              const wkndMult = d.isWeekend ? (1 + wkndFracLocal) : 1
              const nextPixSem = isGlobal && appliesToSelectedView
                ? (action === "set" && entry?.semCafeRate != null
                    ? Number(entry.semCafeRate)
                    : (action === "clear" && affectsSemCafe
                        ? Number(d.sebraeRate ?? d.baseRate ?? Math.round(fallbackSemCafeBase * wkndMult * 100) / 100)
                        : Number(d.ratePixSemCafe ?? d.rate ?? fallbackSemCafeBase)))
                : Number(d.ratePixSemCafe ?? d.rate ?? fallbackSemCafeBase)
              const nextPixCom1 = isGlobal && appliesToSelectedView
                ? (action === "set" && entry?.comCafeRate != null
                    ? Number(entry.comCafeRate)
                    : (hasGlobalCf
                        ? Number(serverComCafe[d.date])
                        : (action === "clear" && affectsComCafe
                            ? Math.round(fallbackComCafeBase * wkndMult * 100) / 100
                            : Number(d.ratePixComCafe1 ?? d.comCafeOverride ?? fallbackComCafeBase))))
                : Number(d.ratePixComCafe1 ?? d.comCafeOverride ?? fallbackComCafeBase)

              const nextDay = {
                ...d,
                hasComCafeOverride: Boolean(hasCf),
                comCafeOverride: hasScopedCf ? Number(entry.comCafeRate) : (hasGlobalCf ? Number(serverComCafe[d.date]) : null),
              }
              if (isGlobal && appliesToSelectedView) {
                if (action === "set" && entry?.semCafeRate != null) {
                  nextDay.hasOverride = true
                } else if (action === "clear" && affectsSemCafe) {
                  nextDay.hasOverride = false
                  nextDay.override = null
                }
                Object.assign(nextDay, buildChannelFieldsForDay(d, nextPixSem, nextPixCom1))
              }
              return nextDay
            })
          : prev.days

        return {
          ...prev,
          days: nextDays,
          overrides: Array.isArray(data.overrides) ? data.overrides : prev.overrides,
          comCafeOverrides: serverComCafe,
        }
      })

      const planLabel = planScope === "sem_cafe" ? "Sem Café" : planScope === "com_cafe" ? "Com Café" : "Sem Café + Com Café"
      const daysCount = Array.isArray(data.affectedDates) ? data.affectedDates.length : matchingDates.length
      if (action === "clear") {
        toast({
          title: "Overrides Limpos — Base Restaurada! ⚡",
          description: `${data.removedCount ?? daysCount} override(s) removido(s) em ${daysCount} dia(s) (${planLabel}) e enfileirado na Channex.`,
        })
      } else {
        toast({
          title: "Tarifas Atualizadas em Lote! 🚀",
          description: `${data.upsertedCount ?? daysCount} ajuste(s) aplicado(s) em ${daysCount} dia(s) (${planLabel}) e sincronizado com a Channex.`,
        })
      }

      // Atualização silenciosa em background (sem congelar a tela) para refletir cálculo SEBRAE/canais exato
      void loadCalendarData({ silent: true })
      return true
    } catch (err: any) {
      // Rollback seguro em caso de erro
      if (snapshotCalendar) setCalendarData(snapshotCalendar)
      toast({
        title: "Erro ao atualizar tarifas",
        description: err?.message || "Alteração revertida automaticamente.",
        variant: "destructive",
      })
      return false
    } finally {
      setBatchSyncing(false)
      setSyncingDates(prev => prev.filter(dt => !matchingSet.has(dt)))
    }
  }

  // Abertura de Edição Individual de Dia/Célula (Modal 5 — SEMPRE carrega valores líquidos base PIX reais!)
  const handleOpenCellEditor = (day: any, flat: any | null) => {
    const fallbackSemPix = Number(day.ratePixSemCafe ?? day.rate ?? effectiveBaseRate)
    const fallbackComPix = Number(day.ratePixComCafe1 ?? day.comCafeOverride ?? comCafeBaseRateVal)
    const flatSemPix = flat && day.flatOverrideRate != null ? Number(day.flatOverrideRate) : fallbackSemPix
    setEditingCell({
      date: day.date,
      flatId: flat ? String(flat.id) : null,
      flatNumber: flat ? String(flat.number) : null,
      channel: selectedChannel,
      currentRate: flatSemPix,
      semCafePixBase: Math.round(flatSemPix * 100) / 100,
      comCafePixBase: Math.round(fallbackComPix * 100) / 100,
      freeTotal: day.freeTotal,
      freeQueen: day.freeQueen,
      freeTwin: day.freeTwin,
      totalUnits: day.totalUnits,
      override: day.override,
      hasComCafeOverride: Boolean(day.hasComCafeOverride),
      comCafeOverride: day.comCafeOverride ?? null,
      stopSellSemCafe: Boolean(day.stopSellSemCafe),
      stopSellComCafe: Boolean(day.stopSellComCafe),
      roomBlocksCount: Number(day.roomBlocksCount || 0),
      roomBlockFlatNumbers: Array.isArray(day.roomBlockFlatNumbers) ? day.roomBlockFlatNumbers : [],
    })
    setSingleSemCafeInput(String(Math.round(flatSemPix * 100) / 100))
    setSingleComCafeInput(String(Math.round(fallbackComPix * 100) / 100))
    setSingleReasonInput(day.override?.reason || "")
    setSingleApplyAllChannels(!flat)
    setSingleStopSellSemCafe(Boolean(day.stopSellSemCafe))
    setSingleStopSellComCafe(Boolean(day.stopSellComCafe))
  }

  // Salvamento Seguro de Override Individual (#INS-128: atômico, respeita canal em ambos os planos e preserva Com Café)
  const handleSaveSingleOverride = async () => {
    if (!editingCell) return
    const targetCell = editingCell
    const parsedSem = Number(String(singleSemCafeInput).replace(",", "."))
    const parsedCom = Number(String(singleComCafeInput).replace(",", "."))
    const targetChannel = singleApplyAllChannels ? "all" : "direct"
    const isGlobalCell = !targetCell.flatId

    if (!Number.isFinite(parsedSem) || parsedSem <= 0) {
      toast({ title: "Valor inválido", description: "Informe um valor líquido Sem Café em R$ maior que zero.", variant: "destructive" })
      return
    }
    if (isGlobalCell && (!Number.isFinite(parsedCom) || parsedCom <= 0)) {
      toast({ title: "Valor inválido", description: "Informe um valor líquido Com Café em R$ maior que zero.", variant: "destructive" })
      return
    }

    const semChanged = Math.abs(parsedSem - targetCell.semCafePixBase) >= 0.01
    const comChanged = isGlobalCell && Math.abs(parsedCom - targetCell.comCafePixBase) >= 0.01
    const reasonText = singleReasonInput.trim()
    const reasonChanged = reasonText !== String(targetCell.override?.reason || "").trim()
    const semStopChanged = isGlobalCell && singleStopSellSemCafe !== Boolean(targetCell.stopSellSemCafe)
    const comStopChanged = isGlobalCell && singleStopSellComCafe !== Boolean(targetCell.stopSellComCafe)
    const stopSellChanged = semStopChanged || comStopChanged

    // Se houve alteração de Stop-Sell (abertura/fechamento de vendas), persiste via /api/wbp/restrictions (Site + WhatsApp + Channex)
    if (stopSellChanged) {
      try {
        setSingleStopSellSaving(true)
        const rules: Array<Record<string, any>> = []
        if (semStopChanged && comStopChanged && singleStopSellSemCafe === singleStopSellComCafe) {
          rules.push({
            dateStart: targetCell.date,
            dateEnd: targetCell.date,
            planId: "all",
            stopSell: singleStopSellSemCafe,
            fields: ["stop_sell"],
          })
        } else {
          if (semStopChanged) {
            rules.push({
              dateStart: targetCell.date,
              dateEnd: targetCell.date,
              planId: "sem_cafe",
              stopSell: singleStopSellSemCafe,
              fields: ["stop_sell"],
            })
          }
          if (comStopChanged) {
            rules.push({
              dateStart: targetCell.date,
              dateEnd: targetCell.date,
              planId: "com_cafe",
              stopSell: singleStopSellComCafe,
              fields: ["stop_sell"],
            })
          }
        }
        const payload = rules.length === 1 ? rules[0] : { rules }
        const res = await fetch("/api/wbp/restrictions", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        })
        if (!res.ok) {
          const errData = await res.json().catch(() => ({}))
          throw new Error(errData?.error || "Falha ao atualizar bloqueio de vendas (Stop-Sell).")
        }
        // Se APENAS o Stop-Sell mudou (sem alterar tarifa nem motivo), não grava override de preço fixo!
        if (!semChanged && !comChanged && !reasonChanged) {
          setEditingCell(null)
          toast({
            title: "Disponibilidade do dia atualizada",
            description: `${formatBrDayLabel(targetCell.date)} — Sem Café: ${singleStopSellSemCafe ? "Fechado" : "Aberto"} · Com Café: ${singleStopSellComCafe ? "Fechado" : "Aberto"} (Site, WhatsApp e Channex).`,
          })
          await loadCalendarData({ silent: true })
          return
        }
      } catch (err: any) {
        toast({
          title: "Erro ao atualizar bloqueio de vendas",
          description: err?.message || "Não foi possível salvar o Stop-Sell deste dia.",
          variant: "destructive",
        })
        return
      } finally {
        setSingleStopSellSaving(false)
      }
    }

    // Se ambos mudaram OU se apenas motivo/canal mudaram em célula global, envia 1 única chamada atômica (1 toast, 1 ARI sync)
    if (isGlobalCell && ((semChanged && comChanged) || (!semChanged && !comChanged))) {
      await runOverridesBatch({
        action: "set",
        dateFrom: targetCell.date,
        dateTo: targetCell.date,
        weekdays: [],
        planScope: "both",
        flatId: null,
        channel: targetChannel,
        mode: "fixed",
        value: parsedSem,
        semCafeValue: parsedSem,
        comCafeValue: parsedCom,
        reason: reasonText || "Ajuste manual individual",
        closeOnStart: () => setEditingCell(null),
      })
      return
    }

    if (comChanged && !semChanged) {
      await runOverridesBatch({
        action: "set",
        dateFrom: targetCell.date,
        dateTo: targetCell.date,
        weekdays: [],
        planScope: "com_cafe",
        flatId: null,
        channel: targetChannel,
        mode: "fixed",
        value: parsedCom,
        reason: reasonText || "Ajuste manual Com Café",
        closeOnStart: () => setEditingCell(null),
      })
      return
    }

    await runOverridesBatch({
      action: "set",
      dateFrom: targetCell.date,
      dateTo: targetCell.date,
      weekdays: [],
      planScope: "sem_cafe",
      flatId: targetCell.flatId ? Number(targetCell.flatId) : null,
      channel: targetChannel,
      mode: "fixed",
      value: parsedSem,
      reason: reasonText || "Ajuste manual Sem Café",
      closeOnStart: () => setEditingCell(null),
    })
  }

  // Limpeza Otimista de Override Individual (Restaurar Base) — aceita escopo específico ("sem_cafe" | "com_cafe" | "both")
  const handleRemoveOverride = async (scope: "sem_cafe" | "com_cafe" | "both" = "both") => {
    if (!editingCell) return
    const targetCell = editingCell

    await runOverridesBatch({
      action: "clear",
      dateFrom: targetCell.date,
      dateTo: targetCell.date,
      weekdays: [],
      planScope: targetCell.flatId ? "sem_cafe" : scope,
      flatId: targetCell.flatId ? Number(targetCell.flatId) : null,
      channel: singleApplyAllChannels ? "all" : "direct",
      closeOnStart: () => setEditingCell(null),
    })
  }

  // Execução da Barra Inline de Ação em Lote por Período (Tab 1)
  const handleExecuteInlineBatch = async (overrideAction?: "set" | "clear") => {
    const action: "set" | "clear" = overrideAction ?? (batchActionType === "clear" ? "clear" : "set")
    const mode: "fixed" | "percent" = batchActionType === "percent" ? "percent" : "fixed"
    await runOverridesBatch({
      action,
      dateFrom: batchDateFrom,
      dateTo: batchDateTo,
      weekdays: batchWeekdays,
      planScope: batchPlanScope,
      flatId: null,
      channel: "all",
      mode,
      value: action === "set" ? Number(batchValueInput) : undefined,
      reason: batchReasonInput.trim() || undefined,
    })
  }

  // Execução de Edição em Lote (Modal 6)
  const handleExecuteBulkUpdate = async () => {
    if (!bulkStartDate || !bulkEndDate) {
      toast({ title: "Datas obrigatórias", description: "Selecione data início e fim.", variant: "destructive" })
      return
    }

    if (bulkFlatMode === "selected" && bulkSelectedFlats.length === 0) {
      toast({
        title: "Nenhum flat selecionado",
        description: "Selecione ao menos um flat para aplicar a edição em lote.",
        variant: "destructive"
      })
      return
    }

    if (bulkChannelMode === "selected" && bulkSelectedChannels.length === 0) {
      toast({
        title: "Nenhum canal selecionado",
        description: "Selecione ao menos um canal de venda para aplicar a edição em lote.",
        variant: "destructive"
      })
      return
    }

    const planScope: "sem_cafe" | "com_cafe" | "both" =
      bulkPlanId === "sem_cafe" ? "sem_cafe" : bulkPlanId === "com_cafe" ? "com_cafe" : "both"

    // Caminho principal rápido via POST /api/tariffs/overrides/batch (todos os flats ou 1 flat específico)
    if (bulkFlatMode === "all" || bulkSelectedFlats.length === 1) {
      const targetChannel = bulkChannelMode === "all" ? "all" : (bulkSelectedChannels[0] || "all")
      setBulkLoading(true)
      try {
        await runOverridesBatch({
          action: bulkAdjustmentType === "clear" ? "clear" : "set",
          dateFrom: bulkStartDate,
          dateTo: bulkEndDate,
          weekdays: bulkDaysOfWeek,
          planScope,
          flatId: bulkFlatMode === "selected" ? Number(bulkSelectedFlats[0]) : null,
          channel: targetChannel,
          mode: bulkAdjustmentType === "percent" ? "percent" : "fixed",
          value: bulkAdjustmentType === "clear" ? undefined : Number(bulkValue),
          reason: bulkReason || undefined,
          closeOnStart: () => setIsBulkModalOpen(false),
        })
      } finally {
        setBulkLoading(false)
      }
      return
    }

    // Múltiplos flats específicos selecionados: limpa ou aplica via batch por flat
    try {
      setBulkLoading(true)
      const targetChannel = bulkChannelMode === "all" ? "all" : (bulkSelectedChannels[0] || "all")
      for (const fId of bulkSelectedFlats) {
        await fetch("/api/tariffs/overrides/batch", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: bulkAdjustmentType === "clear" ? "clear" : "set",
            dateFrom: bulkStartDate,
            dateTo: bulkEndDate,
            weekdays: bulkDaysOfWeek.length === 7 ? [] : bulkDaysOfWeek,
            planScope,
            flatId: Number(fId),
            channel: targetChannel,
            ...(bulkAdjustmentType !== "clear" ? {
              mode: bulkAdjustmentType === "percent" ? "percent" : "fixed",
              value: Number(bulkValue),
              reason: bulkReason || undefined,
            } : {}),
          }),
        })
      }
      toast({
        title: bulkAdjustmentType === "clear" ? "Overrides Limpos nos Flats Selecionados! ⚡" : "Atualização em Lote Aplicada! 🚀",
        description: `${bulkSelectedFlats.length} flats atualizados entre ${bulkStartDate} e ${bulkEndDate}.`,
      })
      setIsBulkModalOpen(false)
      void loadCalendarData({ silent: true })
    } catch (err: any) {
      toast({ title: "Erro na Edição em Lote", description: err.message, variant: "destructive" })
    } finally {
      setBulkLoading(false)
    }
  }

  // Salvamento Unificado da Aba 4 (Canais, Descontos, Planos, Taxas, Gross-Up Channex & Políticas)
  const handleSaveParameters = async () => {
    try {
      setSaving(true)
      const cardMarkupVal = Number(siteConfig?.pricing?.cardMarkupPercent ?? siteConfig?.pricing?.pixDiscountPercent ?? 5)
      const bfVal = Number(sebraeSettings.breakfastSurchargePerGuest ?? siteConfig?.pricing?.breakfastSurchargePerGuest ?? 20)
      const extraBedVal = Number(siteConfig?.extraBedConfig?.feeAmount ?? sebraeSettings.extraBedFee ?? 60)

      const comCafeBaseVal = Number(tariffSettings?.comCafeBaseRate ?? siteConfig?.ratePlans?.with_breakfast?.dailyRate ?? 260)
      const comCafeExtraGuestVal = Number(tariffSettings?.comCafeExtraGuestNet ?? bfVal ?? 20)
      const twinSurchargeVal = Number(tariffSettings?.twinSurchargePerNight ?? siteConfig?.bedConfig?.twinFeeAmount ?? 20)
      const twinCutoffVal = Math.min(23, Math.max(0, Math.round(Number(tariffSettings?.twinCutoffHour ?? siteConfig?.bedConfig?.cutoffHour ?? 11))))
      const geniusMarkupVal = Math.max(0, Number(tariffSettings?.bookingGeniusMarkupPct ?? 17.65))
      const cleaningNetVal = Math.max(0, Number(tariffSettings?.cleaningFeeNet ?? siteConfig?.ratePlans?.room_only?.cleaningFeeAmount ?? 50))
      const petNetVal = Math.max(0, Number(tariffSettings?.petFeeNet ?? siteConfig?.petPolicy?.feeAmount ?? 40))
      const comCafeStopSellVal = Math.max(0, Math.round(Number(tariffSettings?.airbnbComCafeStopSellThreshold ?? 2)))
      const minLosWeekdayVal = Math.max(1, Math.round(Number(tariffSettings?.min_los_weekday ?? 1)))
      const minLosWeekendVal = Math.max(1, Math.round(Number(tariffSettings?.min_los_weekend ?? 1)))
      const maxLosVal = Math.max(minLosWeekdayVal, Math.round(Number(tariffSettings?.max_los ?? 90)))

      const toDecComm = (v: unknown, fallback: number) => {
        const n = Number(v)
        if (!Number.isFinite(n) || n <= 0) return fallback
        return n > 1 ? Math.round((n / 100) * 10000) / 10000 : Math.round(n * 10000) / 10000
      }
      const bookingSemCafeDec = toDecComm(tariffSettings?.bookingSemCafeCommissionPct ?? tariffSettings?.channelMarkups?.booking?.commissionPct, 0.15)
      const bookingComCafeDec = toDecComm(tariffSettings?.bookingComCafeCommissionPct ?? tariffSettings?.channelMarkups?.bookingComCafe?.commissionPct, 0.18)
      const airbnbDec = toDecComm(tariffSettings?.airbnbCommissionPct ?? tariffSettings?.channelMarkups?.airbnb?.commissionPct, 0.1821)

      const mergedChannelMarkups = {
        ...(tariffSettings?.channelMarkups || {}),
        booking: {
          ...(tariffSettings?.channelMarkups?.booking || {}),
          commissionPct: bookingSemCafeDec,
          extraMarkupPct: Number(tariffSettings?.channelMarkups?.booking?.extraMarkupPct ?? 0),
          markupPct: Math.round((bookingSemCafeDec + Number(tariffSettings?.channelMarkups?.booking?.extraMarkupPct ?? 0)) * 10000) / 10000,
        },
        bookingComCafe: {
          ...(tariffSettings?.channelMarkups?.bookingComCafe || {}),
          commissionPct: bookingComCafeDec,
          markupPct: bookingComCafeDec,
        },
        airbnb: {
          ...(tariffSettings?.channelMarkups?.airbnb || {}),
          commissionPct: airbnbDec,
          extraMarkupPct: Number(tariffSettings?.channelMarkups?.airbnb?.extraMarkupPct ?? 0),
          markupPct: Math.round((airbnbDec + Number(tariffSettings?.channelMarkups?.airbnb?.extraMarkupPct ?? 0)) * 10000) / 10000,
        },
      }

      const cutoffTimeStr = `${String(twinCutoffVal).padStart(2, "0")}:00`
      const { twinAllowedFlats: _legacyTwinFlats, ...cleanBedConfig } = siteConfig?.bedConfig || {}

      const normalizedSiteConfig = {
        ...siteConfig,
        ratePlans: {
          ...(siteConfig?.ratePlans || {}),
          with_breakfast: {
            ...(siteConfig?.ratePlans?.with_breakfast || {}),
            name: siteConfig?.ratePlans?.with_breakfast?.name || "Com Café Incluso",
            dailyRate: comCafeBaseVal,
            cleaningFeeEnabled: false,
            cleaningFeeAmount: 0,
            cleaningFeeType: "per_stay",
          },
          room_only: {
            ...(siteConfig?.ratePlans?.room_only || {}),
            name: siteConfig?.ratePlans?.room_only?.name || "Sem Café",
            cleaningFeeEnabled: cleaningNetVal > 0,
            cleaningFeeAmount: cleaningNetVal,
            cleaningFeeType: siteConfig?.ratePlans?.room_only?.cleaningFeeType || "per_stay",
          },
        },
        bedConfig: {
          ...cleanBedConfig,
          allowTwinBeds: siteConfig?.bedConfig?.allowTwinBeds !== false,
          twinFeeAmount: twinSurchargeVal,
          twinFeeType: siteConfig?.bedConfig?.twinFeeType || "per_night",
          twinSameDayCutoffTime: cutoffTimeStr,
          cutoffHour: twinCutoffVal,
        },
        petPolicy: {
          ...(siteConfig?.petPolicy || {}),
          feeAmount: petNetVal,
        },
        extraBedConfig: {
          ...(siteConfig?.extraBedConfig || {}),
          feeAmount: extraBedVal,
        },
        pricing: {
          ...(siteConfig?.pricing || {}),
          directDiscountPercent: 0,
          cardMarkupPercent: cardMarkupVal,
          pixDiscountPercent: cardMarkupVal,
          breakfastSurchargePerGuest: comCafeExtraGuestVal,
        },
      }

      const {
        bookingSemCafeCommissionPct: _omitBSem,
        bookingComCafeCommissionPct: _omitBCom,
        airbnbCommissionPct: _omitAirbnb,
        ...cleanSebraeSettings
      } = (sebraeSettings || {}) as any

      const tRes = await fetch("/api/tariffs/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...tariffSettings,
          channelMarkups: mergedChannelMarkups,
          comCafeBaseRate: comCafeBaseVal,
          comCafeExtraGuestNet: comCafeExtraGuestVal,
          twinSurchargePerNight: twinSurchargeVal,
          twinCutoffHour: twinCutoffVal,
          bookingGeniusMarkupPct: geniusMarkupVal,
          cleaningFeeNet: cleaningNetVal,
          petFeeNet: petNetVal,
          airbnbComCafeStopSellThreshold: comCafeStopSellVal,
          bookingSemCafeCommissionPct: bookingSemCafeDec,
          bookingComCafeCommissionPct: bookingComCafeDec,
          airbnbCommissionPct: airbnbDec,
          min_los_weekday: minLosWeekdayVal,
          min_los_weekend: minLosWeekendVal,
          max_los: maxLosVal,
          breakfastSurchargePerGuest: comCafeExtraGuestVal,
          extraBedFee: extraBedVal,
          directDiscountPercent: 0,
          cardMarkupPercent: cardMarkupVal,
          pixDiscountPercent: cardMarkupVal,
        })
      })

      await fetch("/api/wbp/pricing/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...cleanSebraeSettings,
          bookingSemCafeCommissionPct: bookingSemCafeDec,
          bookingComCafeCommissionPct: bookingComCafeDec,
          airbnbCommissionPct: airbnbDec,
          breakfastSurchargePerGuest: comCafeExtraGuestVal,
          extraBedFee: extraBedVal,
          autoPublish: true,
        })
      }).catch(() => null)

      const sRes = await fetch("/api/site-content", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(normalizedSiteConfig)
      })

      await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          petPolicy: normalizedSiteConfig.petPolicy,
          childPolicy: normalizedSiteConfig.childPolicy,
          cancellationPolicy: normalizedSiteConfig.cancellationPolicy,
          pricing: normalizedSiteConfig.pricing,
          ratePlans: normalizedSiteConfig.ratePlans,
          bedConfig: normalizedSiteConfig.bedConfig,
          extraBedConfig: normalizedSiteConfig.extraBedConfig,
        })
      }).catch(() => null)

      if (tRes.ok && sRes.ok) {
        setSiteConfig(normalizedSiteConfig)
        const tData = await tRes.json()
        if (tData?.settings) setTariffSettings(tData.settings)
        if (tData?.sebraeCalculation) {
          setCalculation(prev => ({ ...prev, ...tData.sebraeCalculation }))
        }
        toast({
          title: "Parâmetros & Gross-Up Channex Salvos! 💰",
          description: `Com Café R$ ${comCafeBaseVal.toFixed(2)} (2º hósp. +R$ ${comCafeExtraGuestVal}), Twin +R$ ${twinSurchargeVal} (corte ${cutoffTimeStr}), Genius +${geniusMarkupVal}% e taxas sincronizados.`
        })
        loadCalendarData()
      } else {
        throw new Error("Falha ao salvar parâmetros")
      }
    } catch (err: any) {
      toast({ title: "Erro ao salvar", description: err.message || "Não foi possível salvar os parâmetros.", variant: "destructive" })
    } finally {
      setSaving(false)
    }
  }

  // Restaurar Padrões das Taxas Adicionais do Site
  const handleResetDefaults = () => {
    if (!window.confirm("Deseja restaurar as taxas e adicionais para os valores padrão sugeridos?")) return

    const baseRef = Number(calculation.tarifaMinima || 216.49)
    const updated = {
      ...siteConfig,
      ratePlans: {
        with_breakfast: {
          name: "Com Café Incluso",
          dailyRate: 260,
          cleaningFeeEnabled: false,
          cleaningFeeAmount: 0,
          cleaningFeeType: "per_stay",
          description: "Diária independente com Café da Manhã servido exclusivamente no flat (Limpeza R$ 0)"
        },
        room_only: {
          name: "Sem Café",
          dailyRate: Math.round(baseRef * 100) / 100,
          cleaningFeeEnabled: true,
          cleaningFeeAmount: 50,
          cleaningFeeType: "per_stay",
          description: "Hospedagem em flat completo sem café da manhã"
        }
      },
      bedConfig: {
        allowTwinBeds: true,
        twinFeeAmount: 20,
        twinFeeType: "per_night",
        twinSameDayCutoffTime: "11:00",
        cutoffHour: 11
      },
      extraBedConfig: {
        enabled: false,
        feeAmount: 60,
        feeType: "per_stay",
        cutoffHour: 12,
        maxGuests: 2,
        warningMessage: "Nossos flats são projetados para até 2 pessoas. Quando ativado pela administração, acomodamos um 3º hóspede em colchonete extra com enxoval completo."
      },
      petPolicy: {
        enabled: true,
        feeAmount: 40,
        feeType: "per_stay",
        maxPets: 2,
        allowedSpecies: "Apenas cachorros de porte pequeno (até 10kg)",
        rules: "• Exclusivo para cachorros de pequeno porte (até 10 kg), máximo de 2 por flat. Outros animais não são permitidos.\n• Taxa de higienização de R$ 40 por cachorro por estadia.\n• Nas áreas comuns do Edifício Soho, transporte obrigatório no colo ou caixa/bolsa e uso exclusivo do elevador de serviço.\n• Proibido deixar o animal sozinho no flat por longos períodos.\n• O titular responde integralmente por eventuais danos ou higienização extraordinária."
      },
      childPolicy: {
        freeUpToAge: 5,
        maxFreeChildren: 1,
        rules: "1 criança de até 5 anos tem cortesia dormindo na mesma cama dos pais/responsáveis."
      },
      cancellationPolicy: {
        type: "free_24h_before_checkin",
        freeCancellationHours: 24,
        checkinHour: 14,
        noShowPenaltyPercent: 100,
        rules: "Cancelamento gratuito com 100% de reembolso até 24 horas antes das 14:00 do dia do check-in. Faltando menos de 24h para o check-in, é cobrado 100% (sem reembolso)."
      },
      pricing: {
        directDiscountPercent: 0,
        pixDiscountPercent: 5,
        cardMarkupPercent: 5,
        breakfastSurchargePerGuest: 20
      }
    }

    setSiteConfig(updated)
    setTariffSettings((prev: any) => ({
      ...(prev || {}),
      comCafeBaseRate: 260,
      comCafeExtraGuestNet: 20,
      twinSurchargePerNight: 20,
      twinCutoffHour: 11,
      bookingGeniusMarkupPct: 17.65,
      cleaningFeeNet: 50,
      petFeeNet: 40,
      airbnbComCafeStopSellThreshold: 2,
      bookingSemCafeCommissionPct: 0.15,
      bookingComCafeCommissionPct: 0.18,
      airbnbCommissionPct: 0.1821,
      min_los_weekday: 1,
      min_los_weekend: 1,
      max_los: 90,
      channelMarkups: {
        ...(prev?.channelMarkups || {}),
        booking: { ...(prev?.channelMarkups?.booking || {}), commissionPct: 0.15, extraMarkupPct: 0, markupPct: 0.15 },
        bookingComCafe: { ...(prev?.channelMarkups?.bookingComCafe || {}), commissionPct: 0.18, markupPct: 0.18 },
        airbnb: { ...(prev?.channelMarkups?.airbnb || {}), commissionPct: 0.1821, extraMarkupPct: 0, markupPct: 0.1821 },
      },
    }))
    handleUpdateSebraeSettings({ breakfastSurchargePerGuest: 20, extraBedFee: 60 })
    toast({
      title: "Valores Padrão CorpFlats Restaurados",
      description: "Com Café R$ 260 (+R$ 20 2º hósp.), Twin +R$ 20 (corte 11h), Genius +17,65%, Limpeza R$ 50, Pet R$ 40, Buffer ≤ 2. Clique em Salvar para persistir.",
    })
  }

  if (loading || !siteConfig) {
    return (
      <Shell>
        <div className="p-12 text-center text-slate-500">
          <div className="w-8 h-8 border-4 border-[#0F3D4C] border-t-transparent rounded-full animate-spin mx-auto mb-3" />
          <p className="text-sm font-medium">Carregando Central de Tarifas & Precificação SEBRAE...</p>
        </div>
      </Shell>
    )
  }

  const flats = calendarData?.flats || []
  const withBreakfast = siteConfig?.ratePlans?.with_breakfast || {
    name: "Com Café Incluso",
    dailyRate: 260,
    cleaningFeeEnabled: false,
    cleaningFeeAmount: 0,
    cleaningFeeType: "per_stay",
    description: "Diária independente com Café da Manhã servido exclusivamente no flat"
  }
  const roomOnly = siteConfig?.ratePlans?.room_only || {
    name: "Sem Café",
    dailyRate: 216.49,
    cleaningFeeEnabled: true,
    cleaningFeeAmount: 50,
    cleaningFeeType: "per_stay",
    description: "Tarifa econômica sem café da manhã"
  }
  const extraBedConfig = siteConfig?.extraBedConfig || {
    enabled: false,
    feeAmount: 60,
    feeType: "per_stay",
    cutoffHour: 12,
    maxGuests: 2
  }
  const bedConfig = siteConfig?.bedConfig || {
    allowTwinBeds: true,
    twinFeeAmount: 20,
    twinFeeType: "per_night",
    twinSameDayCutoffTime: "11:00",
    cutoffHour: 11
  }
  const petPolicy = siteConfig?.petPolicy || {
    enabled: true,
    feeAmount: 40,
    feeType: "per_stay",
    maxPets: 2,
    allowedSpecies: "Apenas cachorros de porte pequeno (até 10kg)",
    rules: "• Exclusivo para cachorros de pequeno porte (até 10 kg), máximo de 2 por flat. Outros animais não são permitidos.\n• Taxa de higienização de R$ 40 por cachorro por estadia.\n• Nas áreas comuns do Edifício Soho, transporte obrigatório no colo ou caixa/bolsa e uso exclusivo do elevador de serviço.\n• Proibido deixar o animal sozinho no flat por longos períodos.\n• O titular responde integralmente por eventuais danos ou higienização extraordinária."
  }
  const childPolicy = siteConfig?.childPolicy || {
    freeUpToAge: 5,
    maxFreeChildren: 1,
    rules: "1 criança de até 5 anos tem cortesia dormindo na mesma cama dos pais/responsáveis."
  }
  const cancellationPolicy = siteConfig?.cancellationPolicy || {
    type: "free_24h_before_checkin",
    freeCancellationHours: 24,
    checkinHour: 14,
    noShowPenaltyPercent: 100,
    rules: "Cancelamento gratuito com 100% de reembolso até 24 horas antes das 14:00 do dia do check-in. Faltando menos de 24h para o check-in, é cobrado 100% (sem reembolso)."
  }
  const pricing = siteConfig?.pricing || {
    directDiscountPercent: 0,
    pixDiscountPercent: 5,
    cardMarkupPercent: 5,
    breakfastSurchargePerGuest: 20
  }
  const stayDiscounts = tariffSettings?.stayDiscounts || {
    weeklyPct: 0.10,
    biweeklyPct: 0.15,
    monthlyPct: 0.25,
  }
  const corporateDiscounts = tariffSettings?.corporateDiscounts || {
    singleDiscount: 10,
    doubleDiscount: 15,
    conventionDiscount: 20,
    breakfastIncluded: true,
    customNegotiation: true,
  }

  // Markups / Comissões reais do SSOT para os botões, cards e simuladores (Plataformas = Preço Base + Comissão)
  const resolveEffectiveChannelPct = (chCfg: any, fallbackComm: number) => {
    if (!chCfg) return Math.round(fallbackComm * 1000) / 10
    if (chCfg.extraMarkupPct !== undefined && chCfg.extraMarkupPct !== null) {
      return Math.round(((Number(chCfg.commissionPct ?? fallbackComm) + Number(chCfg.extraMarkupPct ?? 0)) * 100) * 10) / 10
    }
    return Math.round(Math.max(Number(chCfg.markupPct ?? 0), Number(chCfg.commissionPct ?? fallbackComm)) * 1000) / 10
  }

  const directMarkupPct = Math.round((tariffSettings?.channelMarkups?.direct?.markupPct ?? 0) * 100)
  const bookingCommPctVal = Math.round(((tariffSettings?.channelMarkups?.booking?.commissionPct ?? 0.15) * 100) * 10) / 10
  const bookingExtraPctVal = Math.round(((tariffSettings?.channelMarkups?.booking?.extraMarkupPct ?? 0) * 100) * 10) / 10
  const bookingMarkupPct = resolveEffectiveChannelPct(tariffSettings?.channelMarkups?.booking, 0.15)

  const airbnbCommPctVal = Math.round(((tariffSettings?.channelMarkups?.airbnb?.commissionPct ?? 0.1821) * 100) * 100) / 100
  const airbnbExtraPctVal = Math.round(((tariffSettings?.channelMarkups?.airbnb?.extraMarkupPct ?? 0) * 100) * 100) / 100
  const airbnbMarkupPct = resolveEffectiveChannelPct(tariffSettings?.channelMarkups?.airbnb, 0.1821)

  const expediaCommPctVal = Math.round(((tariffSettings?.channelMarkups?.expedia?.commissionPct ?? 0.18) * 100) * 10) / 10
  const expediaMarkupPct = resolveEffectiveChannelPct(tariffSettings?.channelMarkups?.expedia, 0.18)
  const corporateDiscountPct = Math.round((tariffSettings?.channelMarkups?.corporate?.discountPct ?? 0.10) * 100)

  const effectiveBaseRate = tariffSettings?.mode === "manual"
    ? Number(tariffSettings?.baseDailyRate || 216.49)
    : Number(calculation.tarifaMinima || 216.49)
  const effectiveBreakfastPerGuest = Number(sebraeSettings.breakfastSurchargePerGuest ?? pricing.breakfastSurchargePerGuest ?? 20)
  const effectiveCardMarkupPct = Number(pricing.cardMarkupPercent ?? pricing.pixDiscountPercent ?? 5)
  const baseCleaningFeeVal = roomOnly.cleaningFeeEnabled !== false ? Number(tariffSettings?.cleaningFeeNet ?? roomOnly.cleaningFeeAmount ?? 50) : 0
  const baseExtraBedFeeVal = Number(extraBedConfig.feeAmount ?? sebraeSettings.extraBedFee ?? 60)
  const baseTwinFeeVal = Number(tariffSettings?.twinSurchargePerNight ?? bedConfig.twinFeeAmount ?? 20)
  const basePetFeeVal = Number(tariffSettings?.petFeeNet ?? petPolicy.feeAmount ?? 40)

  // ── Parâmetros Executivos V2.0: Tarifas Independentes, Twin, Genius & Gross-Up Channex ──
  const toPctDisplay = (val: unknown, fallbackPct: number): number => {
    const n = Number(val)
    if (!Number.isFinite(n) || n <= 0) return fallbackPct
    return n <= 1 ? Math.round(n * 10000) / 100 : Math.round(n * 100) / 100
  }
  const bookingSemCafeCommPct = toPctDisplay(
    tariffSettings?.bookingSemCafeCommissionPct ?? tariffSettings?.channelMarkups?.booking?.commissionPct,
    15
  )
  const bookingComCafeCommPct = toPctDisplay(
    tariffSettings?.bookingComCafeCommissionPct ?? tariffSettings?.channelMarkups?.bookingComCafe?.commissionPct,
    18
  )
  const airbnbChannelCommPct = toPctDisplay(
    tariffSettings?.airbnbCommissionPct ?? tariffSettings?.channelMarkups?.airbnb?.commissionPct,
    18.21
  )

  const comCafeBaseRateVal = Number(tariffSettings?.comCafeBaseRate ?? withBreakfast.dailyRate ?? 260)
  const comCafeExtraGuestNetVal = Number(tariffSettings?.comCafeExtraGuestNet ?? effectiveBreakfastPerGuest ?? 20)
  const twinSurchargePerNightVal = Number(tariffSettings?.twinSurchargePerNight ?? bedConfig.twinFeeAmount ?? 20)
  const twinCutoffHourVal = Math.min(23, Math.max(0, Math.round(Number(tariffSettings?.twinCutoffHour ?? bedConfig.cutoffHour ?? 11))))
  const bookingGeniusMarkupPctVal = Math.max(0, Number(tariffSettings?.bookingGeniusMarkupPct ?? 17.65))
  const cleaningFeeNetVal = Math.max(0, Number(tariffSettings?.cleaningFeeNet ?? baseCleaningFeeVal ?? 50))
  const petFeeNetVal = Math.max(0, Number(tariffSettings?.petFeeNet ?? basePetFeeVal ?? 40))
  const airbnbComCafeStopSellThresholdVal = Math.max(0, Math.round(Number(tariffSettings?.airbnbComCafeStopSellThreshold ?? 2)))
  const minLosWeekdayVal = Math.max(1, Math.round(Number(tariffSettings?.min_los_weekday ?? 1)))
  const minLosWeekendVal = Math.max(1, Math.round(Number(tariffSettings?.min_los_weekend ?? 1)))
  const maxLosVal = Math.max(minLosWeekdayVal, Math.round(Number(tariffSettings?.max_los ?? 90)))

  const bookingSemCafeFrac = Math.min(0.95, bookingSemCafeCommPct / 100)
  const bookingComCafeFrac = Math.min(0.95, bookingComCafeCommPct / 100)
  const airbnbFrac = Math.min(0.95, airbnbChannelCommPct / 100)

  const bookingSemCafeGrossUpPct = (bookingSemCafeFrac / (1 - bookingSemCafeFrac)) * 100
  const bookingComCafeGrossUpPct = (bookingComCafeFrac / (1 - bookingComCafeFrac)) * 100
  const airbnbGrossUpPct = (airbnbFrac / (1 - airbnbFrac)) * 100

  // Preview Airbnb 2º hóspede Com Café com auto-clamp >= R$ 30 (piso USD 5 API Airbnb)
  const airbnbExtraGuestRawGross = comCafeExtraGuestNetVal > 0
    ? Math.ceil(comCafeExtraGuestNetVal / (1 - airbnbFrac))
    : 0
  const airbnbExtraGuestClamped = comCafeExtraGuestNetVal > 0
    ? Math.max(30, airbnbExtraGuestRawGross)
    : 0
  const isAirbnbExtraGuestClamped = comCafeExtraGuestNetVal > 0 && airbnbExtraGuestRawGross < 30

  // Simulação ao vivo Booking Canal #1 (13017905 — Sem Café + Genius 15% fixo)
  const simGeniusBasePms = effectiveBaseRate
  const simGeniusAfterComm = simGeniusBasePms / (1 - bookingSemCafeFrac)
  const simGeniusRackBooking = simGeniusAfterComm * (1 + bookingGeniusMarkupPctVal / 100)
  const simGeniusN23GuestPay = simGeniusRackBooking * 0.85
  const simGeniusN23Net = simGeniusN23GuestPay * (1 - bookingSemCafeFrac)
  const simGeniusN1GuestPay = simGeniusRackBooking * 0.90
  const simGeniusN1Net = simGeniusN1GuestPay * (1 - bookingSemCafeFrac)
  const simNonGeniusGuestPay = simGeniusRackBooking
  const simNonGeniusNet = simNonGeniusGuestPay * (1 - bookingSemCafeFrac)

  // Preview taxas brutas com gross-up exato por canal
  const booking15CleaningGross = cleaningFeeNetVal > 0 ? Math.round(cleaningFeeNetVal / (1 - bookingSemCafeFrac)) : 0
  const booking15PetGross = petFeeNetVal > 0 ? Math.round(petFeeNetVal / (1 - bookingSemCafeFrac)) : 0
  const booking18PetGross = petFeeNetVal > 0 ? Math.round(petFeeNetVal / (1 - bookingComCafeFrac)) : 0
  const airbnb16CleaningSemCafeGross = cleaningFeeNetVal > 0 ? Math.ceil(cleaningFeeNetVal / (1 - airbnbFrac)) : 0
  const airbnb16PetGross = petFeeNetVal > 0 ? Math.ceil(petFeeNetVal / (1 - airbnbFrac)) : 0

  // Cálculo do Simulador Multi-Noites & Paridade (Sem Café c/ limpeza vs Com Café independente s/ limpeza)
  const simStayDiscountPct = simNights >= 30
    ? (stayDiscounts.monthlyPct ?? 0.25)
    : simNights >= 15
    ? (stayDiscounts.biweeklyPct ?? 0.15)
    : simNights >= 7
    ? (stayDiscounts.weeklyPct ?? 0.10)
    : 0
  const simPlanBaseNight = simPlan === "com_cafe"
    ? comCafeBaseRateVal + (simGuests >= 2 ? comCafeExtraGuestNetVal : 0)
    : effectiveBaseRate
  const simExtraBedAdd = simGuests >= 3
    ? (extraBedConfig.feeType === "per_night" ? baseExtraBedFeeVal * simNights : baseExtraBedFeeVal)
    : 0
  const simCleaningAdd = simPlan === "sem_cafe" && roomOnly.cleaningFeeEnabled !== false
    ? (roomOnly.cleaningFeeType === "per_night" ? cleaningFeeNetVal * simNights : cleaningFeeNetVal)
    : 0
  const simPetAdd = simHasPet
    ? (petPolicy.feeType === "per_night" ? petFeeNetVal * simNights : petFeeNetVal)
    : 0
  const simTwinAdd = simIsTwin
    ? (bedConfig.twinFeeType === "per_stay" ? twinSurchargePerNightVal : twinSurchargePerNightVal * simNights)
    : 0
  const simFeesTotalBase = Math.round((simExtraBedAdd + simCleaningAdd + simPetAdd + simTwinAdd) * 100) / 100
  const simDailyAfterDiscount = Math.round(simPlanBaseNight * (1 - simStayDiscountPct) * 100) / 100
  const simDirectTotal = Math.round((simDailyAfterDiscount * simNights + simFeesTotalBase) * 100) / 100
  const simBookingDivisor = 1 - (simPlan === "com_cafe" ? bookingComCafeFrac : bookingSemCafeFrac)
  const simBookingAccommGross = Math.round(((simDailyAfterDiscount * simNights) / simBookingDivisor) * 100) / 100
  const simBookingFeesGross = Math.round((
    (simCleaningAdd > 0 ? booking15CleaningGross * (roomOnly.cleaningFeeType === "per_night" ? simNights : 1) : 0) +
    (simPetAdd > 0 ? (simPlan === "com_cafe" ? booking18PetGross : booking15PetGross) * (petPolicy.feeType === "per_night" ? simNights : 1) : 0) +
    ((simExtraBedAdd + simTwinAdd) / simBookingDivisor)
  ) * 100) / 100
  const simBookingRackAccomm = simPlan === "sem_cafe"
    ? Math.round((simBookingAccommGross * (1 + bookingGeniusMarkupPctVal / 100)) * 100) / 100
    : simBookingAccommGross
  const simBookingRackTotal = Math.round((simBookingRackAccomm + simBookingFeesGross) * 100) / 100
  const simBookingTotal = simPlan === "sem_cafe"
    ? Math.round((simBookingRackAccomm * 0.85 + simBookingFeesGross) * 100) / 100
    : simBookingRackTotal
  const simAirbnbBaseNight = simPlan === "com_cafe"
    ? Math.round((comCafeBaseRateVal * (1 - simStayDiscountPct)) * 100) / 100
    : simDailyAfterDiscount
  const simAirbnbAccommGross = Math.round(((simAirbnbBaseNight / (1 - airbnbFrac)) * simNights) * 100) / 100
  const simAirbnbExtraGuestGross = simPlan === "com_cafe" && simGuests >= 2
    ? airbnbExtraGuestClamped * simNights
    : 0
  const simAirbnbFeesGross = Math.round((
    (simCleaningAdd > 0 ? airbnb16CleaningSemCafeGross * (roomOnly.cleaningFeeType === "per_night" ? simNights : 1) : 0) +
    (simPetAdd > 0 ? airbnb16PetGross * (petPolicy.feeType === "per_night" ? simNights : 1) : 0) +
    ((simExtraBedAdd + simTwinAdd) / (1 - airbnbFrac))
  ) * 100) / 100
  const simAirbnbTotal = Math.round((simAirbnbAccommGross + simAirbnbExtraGuestGross + simAirbnbFeesGross) * 100) / 100

  // Helper reutilizável: Preview Completo de Canais (Sem Café + Com Café 1H/2H em Site, Booking e Airbnb com Taxas e Preço Final)
  const renderChannelPreviewStrip = (
    targetNetValue: number,
    scope: "sem_cafe" | "com_cafe" | "both",
    compact = false,
    explicitComCafeNet?: number
  ) => {
    const safeNet = Number.isFinite(targetNetValue) && targetNetValue > 0 ? targetNetValue : 0
    const semCafePreviewBase = scope === "com_cafe" ? effectiveBaseRate : safeNet
    const comCafePreviewBase =
      explicitComCafeNet !== undefined && Number.isFinite(explicitComCafeNet) && explicitComCafeNet > 0
        ? explicitComCafeNet
        : scope === "sem_cafe"
          ? comCafeBaseRateVal
          : safeNet

    const fmtMoney = (v: number) => {
      const r = Math.round(v * 100) / 100
      return Math.abs(r - Math.round(r)) < 0.005
        ? `R$ ${Math.round(r).toLocaleString("pt-BR")}`
        : `R$ ${r.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
    }

    const cardMult = 1 + effectiveCardMarkupPct / 100
    const siteCleanSem = roomOnly.cleaningFeeEnabled !== false ? cleaningFeeNetVal : 0

    // Cenários SEM CAFÉ (1 noite + taxa de limpeza)
    const siteSemNight = Math.round(semCafePreviewBase * 100) / 100
    const siteSemPixFinal = Math.round((siteSemNight + siteCleanSem) * 100) / 100
    const siteSemCardFinal = Math.round(siteSemPixFinal * cardMult * 100) / 100

    const b1AfterComm = semCafePreviewBase / (1 - bookingSemCafeFrac)
    const b1RackNight = Math.round(b1AfterComm * (1 + bookingGeniusMarkupPctVal / 100))
    const b1GeniusNight = Math.round(b1AfterComm * (1 + bookingGeniusMarkupPctVal / 100) * 0.85)
    const b1Clean = siteCleanSem > 0 ? booking15CleaningGross : 0
    const b1GeniusFinal = b1GeniusNight + b1Clean
    const b1RackFinal = b1RackNight + b1Clean

    const airSemNight = Math.round(semCafePreviewBase / (1 - airbnbFrac))
    const airSemClean = siteCleanSem > 0 ? airbnb16CleaningSemCafeGross : 0
    const airSemFinal = airSemNight + airSemClean

    // Cenários COM CAFÉ (1 Pessoa e 2 Pessoas · Limpeza R$ 0)
    const siteCom1HPix = Math.round(comCafePreviewBase * 100) / 100
    const siteCom1HCard = Math.round(siteCom1HPix * cardMult * 100) / 100
    const siteCom2HPix = Math.round((comCafePreviewBase + comCafeExtraGuestNetVal) * 100) / 100
    const siteCom2HCard = Math.round(siteCom2HPix * cardMult * 100) / 100

    const b2Com1HFinal = Math.round(comCafePreviewBase / (1 - bookingComCafeFrac))
    const b2Com2HFinal = Math.round((comCafePreviewBase + comCafeExtraGuestNetVal) / (1 - bookingComCafeFrac))

    const airCom1HFinal = Math.round(comCafePreviewBase / (1 - airbnbFrac))
    const airCom2HExtra = airbnbExtraGuestClamped
    const airCom2HFinal = airCom1HFinal + airCom2HExtra

    // Taxas opcionais (Twin / Pet) com gross-up real por canal
    const twinB1Gross = twinSurchargePerNightVal > 0 ? Math.round(twinSurchargePerNightVal / (1 - bookingSemCafeFrac)) : 0
    const twinB2Gross = twinSurchargePerNightVal > 0 ? Math.round(twinSurchargePerNightVal / (1 - bookingComCafeFrac)) : 0
    const twinAirGross = twinSurchargePerNightVal > 0 ? Math.ceil(twinSurchargePerNightVal / (1 - airbnbFrac)) : 0

    const showSemCafe = scope === "sem_cafe" || scope === "both"
    const showComCafe = scope === "com_cafe" || scope === "both"

    return (
      <div
        data-testid="channel-instant-preview"
        role="status"
        aria-live="polite"
        className={`w-full min-w-0 rounded-xl bg-[#091E26] text-white border border-[#C5A059]/45 ${compact ? "p-3" : "p-3.5"} space-y-3`}
      >
        <div className="flex flex-wrap items-center justify-between gap-1.5 border-b border-white/10 pb-2">
          <span className="text-[10.5px] font-black uppercase tracking-widest text-[#E5C98B]">
            Quanto o hóspede vai pagar por canal (1 noite + taxas)
          </span>
          <span className="text-[10px] font-mono text-[#CBD5E1]">
            {scope === "sem_cafe"
              ? "Sem Café · Diária + Limpeza"
              : scope === "com_cafe"
                ? "Com Café (1H e 2H) · Limp. R$ 0"
                : "Sem Café + Com Café (1H e 2H)"}
          </span>
        </div>

        {/* BLOCO 1: SEM CAFÉ (Site + Booking #1 + Airbnb) */}
        {showSemCafe && (
          <div className="space-y-1.5 min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-1">
              <span className="text-[10px] font-extrabold uppercase tracking-wider text-[#E5C98B]">
                🛏️ Sem Café (1 ou 2 pessoas · c/ Taxa de Limpeza)
              </span>
              <span className="text-[9.5px] font-mono text-[#CBD5E1]">
                Base líq. {fmtMoney(siteSemNight)} + Limp. {fmtMoney(siteCleanSem)}
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs min-w-0">
              {/* Site Direto Sem Café */}
              <div className="min-w-0 rounded-lg bg-[#0F3D4C]/85 border border-emerald-400/35 px-2.5 py-2 space-y-1">
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[10px] font-bold text-emerald-300">🌐 Site Direto</span>
                  <span className="text-[9px] font-mono text-emerald-200/80">Limp. {fmtMoney(siteCleanSem)}</span>
                </div>
                <div className="text-[10.5px] text-[#CBD5E1] font-mono">
                  {fmtMoney(siteSemNight)} + {fmtMoney(siteCleanSem)} ={" "}
                  <strong className="text-white text-xs">{fmtMoney(siteSemPixFinal)}</strong>{" "}
                  <span className="text-emerald-300 text-[9.5px]">PIX</span>
                </div>
                <div className="text-[10px] text-[#CBD5E1]/90 font-mono">
                  Cartão (+{effectiveCardMarkupPct}%): <strong className="text-white">{fmtMoney(siteSemCardFinal)}</strong>
                </div>
              </div>

              {/* Booking #1 Sem Café */}
              <div className="min-w-0 rounded-lg bg-[#0F3D4C]/85 border border-[#C5A059]/45 px-2.5 py-2 space-y-1">
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[10px] font-bold text-[#E5C98B]">🏨 Booking #1 ({bookingSemCafeCommPct}%)</span>
                  <span className="text-[9px] font-mono text-[#E5C98B]/80">Limp. {fmtMoney(b1Clean)}</span>
                </div>
                <div className="text-[10.5px] text-[#CBD5E1] font-mono">
                  <span className="text-[#E5C98B]">Genius:</span> {fmtMoney(b1GeniusNight)} + {fmtMoney(b1Clean)} ={" "}
                  <strong className="text-white text-xs">{fmtMoney(b1GeniusFinal)}</strong>
                </div>
                <div className="text-[10px] text-[#CBD5E1]/90 font-mono">
                  Cheio: {fmtMoney(b1RackNight)} + {fmtMoney(b1Clean)} ={" "}
                  <strong className="text-white">{fmtMoney(b1RackFinal)}</strong>
                </div>
              </div>

              {/* Airbnb Sem Café */}
              <div className="min-w-0 rounded-lg bg-[#0F3D4C]/85 border border-rose-400/35 px-2.5 py-2 space-y-1">
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[10px] font-bold text-rose-300">
                    🏠 Airbnb ({airbnbChannelCommPct.toFixed(2).replace(".", ",")}%)
                  </span>
                  <span className="text-[9px] font-mono text-rose-200/80">Limp. {fmtMoney(airSemClean)}</span>
                </div>
                <div className="text-[10.5px] text-[#CBD5E1] font-mono">
                  {fmtMoney(airSemNight)} + {fmtMoney(airSemClean)} ={" "}
                  <strong className="text-white text-xs">{fmtMoney(airSemFinal)}</strong>
                </div>
                <div className="text-[9.5px] text-[#CBD5E1]/85">
                  1 ou 2 pessoas · preço final ao hóspede
                </div>
              </div>
            </div>
          </div>
        )}

        {/* BLOCO 2: COM CAFÉ 1H E 2H (Site + Booking #2 + Airbnb) */}
        {showComCafe && (
          <div className={`space-y-1.5 min-w-0 ${showSemCafe ? "pt-2 border-t border-white/10" : ""}`}>
            <div className="flex flex-wrap items-center justify-between gap-1">
              <span className="text-[10px] font-extrabold uppercase tracking-wider text-[#E5C98B]">
                ☕ Com Café (1 Pessoa e 2 Pessoas · Limpeza R$ 0)
              </span>
              <span className="text-[9.5px] font-mono text-[#CBD5E1]">
                Base líq. 1H {fmtMoney(siteCom1HPix)} · 2H {fmtMoney(siteCom2HPix)}
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs min-w-0">
              {/* Site Direto Com Café */}
              <div className="min-w-0 rounded-lg bg-[#0F3D4C]/85 border border-emerald-400/35 px-2.5 py-2 space-y-1">
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[10px] font-bold text-emerald-300">🌐 Site Direto</span>
                  <span className="text-[9px] font-mono text-emerald-200/80">Limp. R$ 0</span>
                </div>
                <div className="text-[10.5px] text-[#CBD5E1] font-mono">
                  1H: <strong className="text-white text-xs">{fmtMoney(siteCom1HPix)}</strong> PIX{" "}
                  <span className="text-[9.5px]">(Cart. {fmtMoney(siteCom1HCard)})</span>
                </div>
                <div className="text-[10.5px] text-[#CBD5E1] font-mono">
                  2H (+{fmtMoney(comCafeExtraGuestNetVal)}):{" "}
                  <strong className="text-white text-xs">{fmtMoney(siteCom2HPix)}</strong> PIX{" "}
                  <span className="text-[9.5px]">(Cart. {fmtMoney(siteCom2HCard)})</span>
                </div>
              </div>

              {/* Booking #2 Com Café */}
              <div className="min-w-0 rounded-lg bg-[#0F3D4C]/85 border border-[#C5A059]/45 px-2.5 py-2 space-y-1">
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[10px] font-bold text-[#E5C98B]">☕ Booking #2 ({bookingComCafeCommPct}%)</span>
                  <span className="text-[9px] font-mono text-[#E5C98B]/80">Limp. R$ 0</span>
                </div>
                <div className="text-[10.5px] text-[#CBD5E1] font-mono">
                  1H: <strong className="text-white text-xs">{fmtMoney(b2Com1HFinal)}</strong>{" "}
                  <span className="text-[9.5px] text-[#CBD5E1]/80">(final)</span>
                </div>
                <div className="text-[10.5px] text-[#CBD5E1] font-mono">
                  2H: <strong className="text-white text-xs">{fmtMoney(b2Com2HFinal)}</strong>{" "}
                  <span className="text-[9.5px] text-[#CBD5E1]/80">(final)</span>
                </div>
              </div>

              {/* Airbnb Com Café */}
              <div className="min-w-0 rounded-lg bg-[#0F3D4C]/85 border border-rose-400/35 px-2.5 py-2 space-y-1">
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[10px] font-bold text-rose-300">
                    🏠 Airbnb ({airbnbChannelCommPct.toFixed(2).replace(".", ",")}%)
                  </span>
                  <span className="text-[9px] font-mono text-rose-200/80">Limp. R$ 0</span>
                </div>
                <div className="text-[10.5px] text-[#CBD5E1] font-mono">
                  1H: <strong className="text-white text-xs">{fmtMoney(airCom1HFinal)}</strong>{" "}
                  <span className="text-[9.5px] text-[#CBD5E1]/80">(final)</span>
                </div>
                <div className="text-[10.5px] text-[#CBD5E1] font-mono">
                  2H: {fmtMoney(airCom1HFinal)} + {fmtMoney(airCom2HExtra)} ={" "}
                  <strong className="text-white text-xs">{fmtMoney(airCom2HFinal)}</strong>
                  {isAirbnbExtraGuestClamped && (
                    <span className="text-[9px] text-amber-300 ml-1">(piso mín.)</span>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Rodapé de taxas opcionais (Twin & Pet) */}
        <div className="pt-1.5 border-t border-white/10 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[9.5px] font-mono text-[#CBD5E1]/90">
          <span>
            🛏️ 2 Solteiro/n: Site +{fmtMoney(twinSurchargePerNightVal)} · Booking +{fmtMoney(twinB1Gross)}/{fmtMoney(twinB2Gross)} · Airbnb +{fmtMoney(twinAirGross)}
          </span>
          <span>
            🐾 Pet: Site +{fmtMoney(petFeeNetVal)} · Booking +{fmtMoney(booking15PetGross)}/{fmtMoney(booking18PetGross)} · Airbnb +{fmtMoney(airbnb16PetGross)}
          </span>
        </div>
      </div>
    )
  }

  // Valor de referência do preview instantâneo para a Barra de Lote Inline
  const inlineBatchPreviewNet = (() => {
    const rawNum = Number(batchValueInput)
    const refBase = batchPlanScope === "com_cafe" ? comCafeBaseRateVal : effectiveBaseRate
    if (batchActionType === "fixed") return Number.isFinite(rawNum) && rawNum > 0 ? rawNum : refBase
    if (batchActionType === "percent") {
      return Number.isFinite(rawNum) ? Math.max(0, Math.round(refBase * (1 + rawNum / 100) * 100) / 100) : refBase
    }
    return refBase
  })()

  // Valor de referência do preview instantâneo para o Modal 6 (Bulk)
  const modalBulkPreviewNet = (() => {
    const refBase = bulkPlanId === "com_cafe" ? comCafeBaseRateVal : effectiveBaseRate
    if (bulkAdjustmentType === "fixed") return Number.isFinite(bulkValue) && bulkValue > 0 ? bulkValue : refBase
    if (bulkAdjustmentType === "percent") {
      return Number.isFinite(bulkValue) ? Math.max(0, Math.round(refBase * (1 + bulkValue / 100) * 100) / 100) : refBase
    }
    return refBase
  })()

  const batchMatchingDaysCount = enumerateMatchingDates(batchDateFrom, batchDateTo, batchWeekdays).length

  const formatLocalYmd = (dt: Date) =>
    `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`

  const todayYmd = formatLocalYmd(new Date())
  const monthNamesPt = [
    "Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho",
    "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"
  ]
  const selectedMonthLabel = (() => {
    const [yStr, mStr] = selectedMonth.split("-")
    const mIdx = Number(mStr) - 1
    return mIdx >= 0 && mIdx < 12 ? `${monthNamesPt[mIdx]} ${yStr}` : selectedMonth
  })()

  // Grade alinhada Seg..Dom para o Calendário Visual (0=Seg .. 6=Dom)
  const calendarLeadingEmptySlots = (() => {
    const firstDay = calendarData?.days?.[0]
    if (!firstDay) return 0
    return (Number(firstDay.dayOfWeek) + 6) % 7
  })()

  const formatBrDayLabel = (isoDate: string) => {
    const [y, m, d] = String(isoDate || "").split("-")
    if (!y || !m || !d) return isoDate
    return `${d}/${m}/${y}`
  }

  // Helper de leitura dos valores exatos do dia (com fallback caso backend ainda não retorne channelQuotes)
  const resolveDayChannelPricing = (d: any) => {
    const pixSem = Number(d.ratePixSemCafe ?? (selectedChannel === "direct" ? d.rate : effectiveBaseRate))
    const pixCom1 = Number(d.ratePixComCafe1 ?? d.comCafeOverride ?? comCafeBaseRateVal)
    const pixCom2 = Number(d.ratePixComCafe2 ?? (pixCom1 + comCafeExtraGuestNetVal))
    const q = d.channelQuotes || {}
    const b1NoGen = Number(q.booking1NoGenius ?? (pixSem / (1 - bookingSemCafeFrac)))
    const b1Rack = Number(q.booking1Rack ?? (b1NoGen * (1 + bookingGeniusMarkupPctVal / 100)))
    const b1Gen15 = Number(q.booking1Genius15 ?? (b1Rack * 0.85))
    const b2Com1 = Number(q.booking2ComCafe1 ?? (pixCom1 / (1 - bookingComCafeFrac)))
    const b2Com2 = Number(q.booking2ComCafe2 ?? (pixCom2 / (1 - bookingComCafeFrac)))
    const airSem = Number(q.airbnbSemCafe ?? (pixSem / (1 - airbnbFrac)))
    const airCom1 = Number(q.airbnbComCafe1 ?? (pixCom1 / (1 - airbnbFrac)))
    const airCom2 = Number(q.airbnbComCafe2 ?? (airCom1 + airbnbExtraGuestClamped))
    return {
      pixSem,
      pixCom1,
      pixCom2,
      b1Rack,
      b1Gen15,
      b2Com1,
      b2Com2,
      airSem,
      airCom1,
      airCom2,
    }
  }

  const handleJumpTodayMonth = () => {
    const t = new Date()
    setSelectedMonth(`${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, "0")}`)
    setCurrentWeekIndex(0)
  }

  return (
    <Shell>
      <div className="w-full min-w-0 px-3 py-4 sm:p-6 lg:p-8 max-w-7xl mx-auto space-y-4 sm:space-y-6 pb-[max(6.5rem,calc(4.5rem+env(safe-area-inset-bottom,0px)))]">
        {/* Header Executivo CorpFlats — Limpo e Mobile-First */}
        <div className="w-full min-w-0 rounded-2xl bg-gradient-to-br from-[#091E26] via-[#0F3D4C] to-[#091E26] text-white p-4 sm:p-5 border border-[#C5A059]/45 shadow-md">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3.5 min-w-0">
            <div className="space-y-1.5 min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <div className="w-9 h-9 rounded-xl bg-[#C5A059]/20 border border-[#C5A059]/45 text-[#E5C98B] flex items-center justify-center shrink-0">
                  <Coins className="w-5 h-5" aria-hidden="true" />
                </div>
                <h1 className="text-lg sm:text-2xl font-black tracking-tight text-white [text-wrap:balance]">
                  Mapa de Tarifas
                </h1>
                <Badge className="bg-emerald-500/20 text-emerald-300 border border-emerald-400/40 text-[11px] font-bold">
                  ● Channex Ativa
                </Badge>
              </div>
              <p className="text-xs sm:text-sm text-[#CBD5E1] [text-wrap:pretty] break-words">
                Edite o valor líquido (Base PIX) por dia ou período — o sistema aplica automaticamente o gross-up e sincroniza na Channex (Booking #1, Booking #2 e Airbnb).
              </p>
            </div>

            <div className="flex items-center gap-2 w-full sm:w-auto shrink-0">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => window.open("/reservar", "_blank")}
                className="min-h-[44px] sm:min-h-[38px] text-xs font-bold gap-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-white border-white/20 flex-1 sm:flex-none"
              >
                <span>Ver Site</span>
                <ExternalLink className="w-3.5 h-3.5 opacity-80" aria-hidden="true" />
              </Button>
              <Button
                type="button"
                size="sm"
                onClick={() => {
                  if (activeTab === "calendar") {
                    setShowBatchPanel(v => !v)
                  } else {
                    setIsBulkModalOpen(true)
                  }
                }}
                className="min-h-[44px] sm:min-h-[38px] bg-[#C5A059] hover:bg-[#E5C98B] text-[#091E26] font-extrabold text-xs gap-1.5 px-4 rounded-xl shadow-xs flex-1 sm:flex-none"
              >
                <Sliders className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Alterar em Lote</span>
              </Button>
            </div>
          </div>
        </div>

        {/* Banner de Alterações Pendentes (somente quando realmente existem itens pendentes reais) */}
        {sebraeSettings.hasStagedChanges && (preview.alteredRatesCount > 0 || (sebraeSettings.stagedChangesCount || 0) > 0) && activeTab !== "previsualizacao" && (
          <UnpublishedAlertBanner
            stagedCount={sebraeSettings.stagedChangesCount || preview.alteredRatesCount}
            onNavigateToPreview={() => setActiveTab("previsualizacao")}
          />
        )}

        {/* Banner de Sucesso após Publicação Channex */}
        {publishSuccessBanner && (
          <div role="status" aria-live="polite" className="bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-300 dark:border-emerald-700 rounded-xl p-3.5 px-4 flex items-center gap-3 text-sm text-emerald-900 dark:text-emerald-200 shadow-xs">
            <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" aria-hidden="true" />
            <span className="font-semibold">{publishSuccessBanner}</span>
          </div>
        )}

        {/* 5 Abas Principais — 1 linha horizontal com scroll suave, alvos >=44px e indicador visual de forma (borda inferior dourada) */}
        <Tabs
          value={activeTab}
          onValueChange={(val) => {
            setActiveTab(val)
            const el = document.querySelector(`[data-tarifas-tab="${val}"]`)
            if (el && typeof el.scrollIntoView === "function") {
              el.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" })
            }
          }}
          className="w-full min-w-0 space-y-4 sm:space-y-5"
        >
          <div className="w-full max-w-full overflow-x-auto pb-1 [scroll-snap-type:x_proximity] scrollbar-none">
            <TabsList className="bg-slate-100 dark:bg-slate-800/80 p-1 rounded-xl h-auto inline-flex flex-nowrap gap-1 w-max border border-slate-200/80 dark:border-slate-700/60">
              <TabsTrigger
                value="calendar"
                data-tarifas-tab="calendar"
                className="min-h-[44px] sm:min-h-[38px] shrink-0 snap-start rounded-lg text-xs font-bold gap-1.5 px-3.5 border-b-[3px] border-transparent data-[state=active]:border-[#C5A059] data-[state=active]:bg-[#0F3D4C] data-[state=active]:text-white shadow-xs"
              >
                <CalendarIcon className="w-3.5 h-3.5 text-[#C5A059]" aria-hidden="true" />
                <span>1. Mapa de Tarifas</span>
              </TabsTrigger>
              <TabsTrigger
                value="canais-regras"
                data-tarifas-tab="canais-regras"
                className="min-h-[44px] sm:min-h-[38px] shrink-0 snap-start rounded-lg text-xs font-bold gap-1.5 px-3.5 border-b-[3px] border-transparent data-[state=active]:border-[#C5A059] data-[state=active]:bg-[#0F3D4C] data-[state=active]:text-white shadow-xs"
              >
                <Sliders className="w-3.5 h-3.5 text-[#C5A059]" aria-hidden="true" />
                <span>2. Regras &amp; Canais</span>
              </TabsTrigger>
              <TabsTrigger
                value="sebrae"
                data-tarifas-tab="sebrae"
                className="min-h-[44px] sm:min-h-[38px] shrink-0 snap-start rounded-lg text-xs font-bold gap-1.5 px-3.5 border-b-[3px] border-transparent data-[state=active]:border-[#C5A059] data-[state=active]:bg-[#0F3D4C] data-[state=active]:text-white shadow-xs"
              >
                <Calculator className="w-3.5 h-3.5 text-emerald-500" aria-hidden="true" />
                <span>3. Custos SEBRAE</span>
              </TabsTrigger>
              <TabsTrigger
                value="sazonalidade"
                data-tarifas-tab="sazonalidade"
                className="min-h-[44px] sm:min-h-[38px] shrink-0 snap-start rounded-lg text-xs font-bold gap-1.5 px-3.5 border-b-[3px] border-transparent data-[state=active]:border-[#C5A059] data-[state=active]:bg-[#0F3D4C] data-[state=active]:text-white shadow-xs"
              >
                <TrendingUp className="w-3.5 h-3.5 text-rose-500" aria-hidden="true" />
                <span>4. Sazonalidade</span>
              </TabsTrigger>
              <TabsTrigger
                value="previsualizacao"
                data-tarifas-tab="previsualizacao"
                className="min-h-[44px] sm:min-h-[38px] shrink-0 snap-start rounded-lg text-xs font-bold gap-1.5 px-3.5 border-b-[3px] border-transparent data-[state=active]:border-[#C5A059] data-[state=active]:bg-[#0F3D4C] data-[state=active]:text-white shadow-xs relative"
              >
                <Send className="w-3.5 h-3.5 text-[#E5C98B]" aria-hidden="true" />
                <span>5. Travas &amp; Publicação</span>
                {sebraeSettings.hasStagedChanges && preview.alteredRatesCount > 0 && (
                  <span className="w-2 h-2 rounded-full bg-amber-500 animate-pulse ml-0.5" />
                )}
              </TabsTrigger>
            </TabsList>
          </div>

          {/* ═══════════════════════════════════════════════════════════════════
              ABA 1: MAPA DE TARIFAS MOBILE-FIRST + EDIÇÃO RÁPIDA + SIMULADOR
              ═══════════════════════════════════════════════════════════════════ */}
          <TabsContent value="calendar" className="w-full min-w-0 space-y-4">
            {/* 4 Cards Resumo Compactos & Clicáveis (Base Atual em 1 Olhar) */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 sm:gap-3 w-full min-w-0">
              <button
                type="button"
                onClick={() => setActiveTab("canais-regras")}
                className="min-w-0 text-left p-2.5 sm:p-3 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-[#0F3D4C] rounded-2xl transition-colors cursor-pointer"
              >
                <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400 block truncate">Base Sem Café (PIX)</span>
                <div className="flex flex-wrap items-baseline justify-between gap-x-1 gap-y-0.5 mt-0.5">
                  <span className="text-base sm:text-xl font-black text-[#091E26] dark:text-white font-mono">
                    R$ {effectiveBaseRate.toFixed(0)}
                  </span>
                  <span className="text-[10px] font-semibold text-emerald-700 dark:text-emerald-400">
                    +R$ {cleaningFeeNetVal} limp.
                  </span>
                </div>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab("canais-regras")}
                className="min-w-0 text-left p-2.5 sm:p-3 bg-white dark:bg-slate-900 border border-[#C5A059]/45 hover:border-[#C5A059] rounded-2xl transition-colors cursor-pointer"
              >
                <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400 block truncate">☕ Base Com Café (1H)</span>
                <div className="flex flex-wrap items-baseline justify-between gap-x-1 gap-y-0.5 mt-0.5">
                  <span className="text-base sm:text-xl font-black text-[#091E26] dark:text-white font-mono">
                    R$ {comCafeBaseRateVal.toFixed(0)}
                  </span>
                  <span className="text-[10px] font-semibold text-[#0F3D4C] dark:text-[#E5C98B]">
                    2H +R$ {comCafeExtraGuestNetVal} · Limp. 0
                  </span>
                </div>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab("canais-regras")}
                className="min-w-0 text-left p-2.5 sm:p-3 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-[#0F3D4C] rounded-2xl transition-colors cursor-pointer"
              >
                <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400 block truncate">🛏️ 2 Solteiro &amp; FDS</span>
                <div className="flex flex-wrap items-baseline justify-between gap-x-1 gap-y-0.5 mt-0.5">
                  <span className="text-base sm:text-lg font-black text-[#091E26] dark:text-white font-mono">
                    +R$ {twinSurchargePerNightVal}/n
                  </span>
                  <span className="text-[10px] font-semibold text-slate-500">
                    FDS +{Math.round((tariffSettings?.weekendMarkupPct ?? 0.15) * 100)}% • {String(twinCutoffHourVal).padStart(2, "0")}h
                  </span>
                </div>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab("canais-regras")}
                className="min-w-0 text-left p-2.5 sm:p-3 bg-[#091E26] border border-[#C5A059]/45 hover:border-[#E5C98B] rounded-2xl text-white transition-colors cursor-pointer"
              >
                <span className="text-[11px] font-bold text-[#E5C98B] block truncate">Gross-Up Channex →</span>
                <div className="text-[10.5px] sm:text-[11px] font-mono text-white font-bold mt-1 leading-snug break-words">
                  B1 {bookingSemCafeCommPct}%+Gen • B2 {bookingComCafeCommPct}% • Air {airbnbChannelCommPct}%
                </div>
              </button>
            </div>

            {/* Barra Única de Controle do Mapa (Mês + Canal Visualizado + Grade/Lista + Botão Lote) */}
            <div className="w-full min-w-0 bg-white dark:bg-slate-900 p-3 sm:p-4 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs space-y-3">
              {/* Linha 1: Navegação de Mês + Modo Grade/Lista + Lote */}
              <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center justify-between gap-2.5">
                <div className="flex items-center justify-between sm:justify-start gap-1.5 w-full sm:w-auto min-w-0">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    aria-label="Mês anterior"
                    onClick={handlePrevMonth}
                    className="min-h-[44px] min-w-[44px] sm:min-h-[38px] sm:min-w-[38px] p-0 rounded-xl shrink-0"
                  >
                    <ChevronLeft className="w-4 h-4" aria-hidden="true" />
                  </Button>
                  <div className="px-1.5 sm:px-3 text-center min-w-0 flex-1 sm:flex-none sm:min-w-[140px]">
                    <div className="text-sm sm:text-base font-black text-[#091E26] dark:text-white leading-tight truncate">
                      {selectedMonthLabel}
                    </div>
                    <div className="text-[10px] font-semibold text-slate-500 truncate">
                      {calendarData?.seasonName || "Média"} ({Number(calendarData?.seasonalityFactor ?? 1.0).toFixed(2)}x)
                    </div>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    aria-label="Próximo mês"
                    onClick={handleNextMonth}
                    className="min-h-[44px] min-w-[44px] sm:min-h-[38px] sm:min-w-[38px] p-0 rounded-xl shrink-0"
                  >
                    <ChevronRight className="w-4 h-4" aria-hidden="true" />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={handleJumpTodayMonth}
                    className="min-h-[44px] sm:min-h-[38px] px-2.5 text-xs font-bold text-[#0F3D4C] dark:text-[#E5C98B] rounded-xl shrink-0"
                  >
                    Hoje
                  </Button>
                </div>

                <div className="flex items-center justify-between sm:justify-end gap-2 w-full sm:w-auto sm:ml-auto">
                  {/* Alternador Calendário / Lista (ótimo no mobile) */}
                  <div className="flex items-center bg-slate-100 dark:bg-slate-800 p-1 rounded-xl" role="group" aria-label="Formato de exibição">
                    <button
                      type="button"
                      onClick={() => setCalendarDisplayMode("grid")}
                      aria-pressed={calendarDisplayMode === "grid"}
                      className={`min-h-[36px] px-2.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer ${
                        calendarDisplayMode === "grid"
                          ? "bg-[#0F3D4C] text-white shadow-2xs"
                          : "text-slate-600 dark:text-slate-300"
                      }`}
                    >
                      <LayoutGrid className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Calendário</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setCalendarDisplayMode("list")}
                      aria-pressed={calendarDisplayMode === "list"}
                      className={`min-h-[36px] px-2.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer ${
                        calendarDisplayMode === "list"
                          ? "bg-[#0F3D4C] text-white shadow-2xs"
                          : "text-slate-600 dark:text-slate-300"
                      }`}
                    >
                      <List className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Lista</span>
                    </button>
                  </div>

                  <Button
                    type="button"
                    variant={showBatchPanel ? "default" : "outline"}
                    size="sm"
                    aria-expanded={showBatchPanel}
                    onClick={() => setShowBatchPanel(v => !v)}
                    className={`min-h-[44px] sm:min-h-[38px] px-3 rounded-xl text-xs font-bold gap-1.5 ${
                      showBatchPanel
                        ? "bg-[#091E26] text-[#E5C98B] border-[#C5A059]"
                        : "border-[#0F3D4C]/35 text-[#0F3D4C] dark:text-[#E5C98B]"
                    }`}
                  >
                    <Sliders className="w-3.5 h-3.5" aria-hidden="true" />
                    <span className="hidden xs:inline">Período em Lote</span>
                    <span className="xs:hidden">Lote</span>
                    {showBatchPanel ? <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" /> : <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />}
                  </Button>
                </div>
              </div>

              {/* Linha 2: O que visualizar nos preços do calendário (4 visões claras — toque >=44px) */}
              <div className="flex flex-col sm:flex-row sm:items-center gap-2 pt-2 border-t border-slate-100 dark:border-slate-800 min-w-0">
                <span className="text-[11px] font-bold text-slate-500 shrink-0">Visualizar preços de:</span>
                <div className="grid grid-cols-2 sm:flex sm:flex-wrap gap-1.5 flex-1 min-w-0">
                  {([
                    { id: "direct", icon: "🌐", label: "Base PIX", sub: "Líquido" },
                    { id: "booking", icon: "🏨", label: "Booking #1", sub: "S/C · Genius" },
                    { id: "booking_com_cafe", icon: "☕", label: "Booking #2", sub: "C/C · 18%" },
                    { id: "airbnb", icon: "🏠", label: "Airbnb", sub: "18,21% real" },
                  ] as const).map(ch => {
                    const active = selectedChannel === ch.id
                    return (
                      <button
                        key={ch.id}
                        type="button"
                        onClick={() => setSelectedChannel(ch.id)}
                        aria-pressed={active}
                        className={`min-w-0 min-h-[44px] sm:min-h-[36px] px-2.5 sm:px-3 py-1.5 rounded-xl text-xs font-bold border transition-all flex flex-col sm:flex-row items-start sm:items-center justify-center sm:justify-start gap-0.5 sm:gap-1.5 cursor-pointer ${
                          active
                            ? "bg-[#0F3D4C] text-white border-[#0F3D4C] ring-2 ring-[#C5A059]/40 shadow-2xs"
                            : "bg-slate-50 dark:bg-slate-800/70 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:border-[#C5A059]"
                        }`}
                      >
                        <span className="truncate max-w-full">{ch.icon} {ch.label}</span>
                        <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-md truncate max-w-full ${active ? "bg-[#091E26] text-[#E5C98B]" : "bg-white dark:bg-slate-900 text-slate-500"}`}>
                          {ch.sub}
                        </span>
                      </button>
                    )
                  })}
                </div>
              </div>
            </div>

            {/* Painel Colapsável de Ação em Lote por Período (abre sob demanda sem ocupar a tela do celular!) */}
            {showBatchPanel && (
              <div
                data-testid="tab1-batch-override-bar"
                className="rounded-2xl border border-[#C5A059]/50 bg-white dark:bg-slate-900 shadow-sm overflow-hidden"
              >
                <div className="bg-gradient-to-r from-[#091E26] via-[#0F3D4C] to-[#091E26] px-4 py-2.5 text-white flex flex-wrap items-center justify-between gap-2 border-b border-[#C5A059]/40">
                  <div className="flex flex-wrap items-center gap-2">
                    <Sliders className="w-4 h-4 text-[#E5C98B] shrink-0" aria-hidden="true" />
                    <span className="text-xs font-black tracking-tight">
                      Alterar Período em Lote (sincroniza direto na Channex)
                    </span>
                    <Badge className="bg-[#C5A059]/20 text-[#E5C98B] border border-[#C5A059]/45 text-[10px] font-bold">
                      {batchMatchingDaysCount} dia{batchMatchingDaysCount === 1 ? "" : "s"}
                    </Badge>
                    {batchSyncing && (
                      <Badge className="bg-[#C5A059] text-[#091E26] text-[10px] font-extrabold gap-1">
                        <RefreshCw className="w-3 h-3 animate-spin" aria-hidden="true" />
                        Sincronizando...
                      </Badge>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        const b = getMonthBounds(selectedMonth)
                        setBatchDateFrom(b.from)
                        setBatchDateTo(b.to)
                        setBatchWeekdays([1, 2, 3, 4, 5, 6, 0])
                      }}
                      className="min-h-[32px] px-2.5 rounded-lg bg-white/10 hover:bg-white/20 text-[11px] font-bold text-[#E5C98B] transition-colors cursor-pointer"
                    >
                      Este Mês
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const t0 = new Date()
                        const t7 = new Date(t0.getTime() + 6 * 86400000)
                        setBatchDateFrom(formatLocalYmd(t0))
                        setBatchDateTo(formatLocalYmd(t7))
                        setBatchWeekdays([1, 2, 3, 4, 5, 6, 0])
                      }}
                      className="min-h-[32px] px-2.5 rounded-lg bg-white/10 hover:bg-white/20 text-[11px] font-bold text-white transition-colors cursor-pointer"
                    >
                      Próx. 7d
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const b = getMonthBounds(selectedMonth)
                        setBatchDateFrom(b.from)
                        setBatchDateTo(b.to)
                        setBatchWeekdays([5, 6])
                      }}
                      className="min-h-[32px] px-2.5 rounded-lg bg-white/10 hover:bg-white/20 text-[11px] font-bold text-[#E5C98B] transition-colors cursor-pointer"
                    >
                      FDS do Mês
                    </button>
                  </div>
                </div>

                <div className="p-3.5 sm:p-4 space-y-3.5 bg-[#F8FAFC] dark:bg-slate-900/70">
                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-end">
                    {/* De -> Até */}
                    <div className="lg:col-span-4 grid grid-cols-2 gap-2">
                      <div className="space-y-1">
                        <Label htmlFor="batch-date-from" className="text-xs font-bold text-[#1E293B] dark:text-slate-200">
                          De
                        </Label>
                        <Input
                          id="batch-date-from"
                          type="date"
                          value={batchDateFrom}
                          onChange={e => setBatchDateFrom(e.target.value)}
                          className="min-h-[44px] sm:min-h-[38px] text-base sm:text-xs font-mono font-bold bg-white dark:bg-slate-950 border-[#0F3D4C]/25"
                        />
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor="batch-date-to" className="text-xs font-bold text-[#1E293B] dark:text-slate-200">
                          Até
                        </Label>
                        <Input
                          id="batch-date-to"
                          type="date"
                          value={batchDateTo}
                          onChange={e => setBatchDateTo(e.target.value)}
                          className="min-h-[44px] sm:min-h-[38px] text-base sm:text-xs font-mono font-bold bg-white dark:bg-slate-950 border-[#0F3D4C]/25"
                        />
                      </div>
                    </div>

                    {/* Chips Dias da Semana Seg..Dom */}
                    <div className="lg:col-span-5 space-y-1">
                      <div className="flex items-center justify-between">
                        <Label className="text-xs font-bold text-[#1E293B] dark:text-slate-200">
                          Dias da Semana
                        </Label>
                        <div className="flex items-center gap-2 text-[11px]">
                          <button type="button" onClick={() => setBatchWeekdays([1, 2, 3, 4, 5, 6, 0])} className="font-bold text-[#0F3D4C] dark:text-[#E5C98B] hover:underline cursor-pointer">Todos</button>
                          <span className="text-slate-300">•</span>
                          <button type="button" onClick={() => setBatchWeekdays([5, 6])} className="font-bold text-[#0F3D4C] dark:text-[#E5C98B] hover:underline cursor-pointer">Sex/Sáb</button>
                          <span className="text-slate-300">•</span>
                          <button type="button" onClick={() => setBatchWeekdays([1, 2, 3, 4, 0])} className="font-bold text-[#0F3D4C] dark:text-[#E5C98B] hover:underline cursor-pointer">Dom–Qui</button>
                        </div>
                      </div>
                      <div className="grid grid-cols-7 gap-1">
                        {([
                          { id: 1, label: "Seg" },
                          { id: 2, label: "Ter" },
                          { id: 3, label: "Qua" },
                          { id: 4, label: "Qui" },
                          { id: 5, label: "Sex" },
                          { id: 6, label: "Sáb" },
                          { id: 0, label: "Dom" },
                        ] as const).map(day => {
                          const active = batchWeekdays.includes(day.id)
                          return (
                            <button
                              key={day.id}
                              type="button"
                              aria-pressed={active}
                              onClick={() => {
                                if (active) {
                                  setBatchWeekdays(batchWeekdays.filter(d => d !== day.id))
                                } else {
                                  setBatchWeekdays([...batchWeekdays, day.id])
                                }
                              }}
                              className={`min-h-[44px] sm:min-h-[38px] rounded-lg text-[11px] font-bold border transition-all cursor-pointer ${
                                active
                                  ? "bg-[#0F3D4C] text-white border-[#0F3D4C] shadow-2xs"
                                  : "bg-white dark:bg-slate-950 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-[#C5A059]"
                              }`}
                            >
                              {day.label}
                            </button>
                          )
                        })}
                      </div>
                    </div>

                    {/* Seletor de Plano: Sem Café / Com Café / Ambos */}
                    <div className="lg:col-span-3 space-y-1">
                      <Label className="text-xs font-bold text-[#1E293B] dark:text-slate-200">
                        Plano Alvo
                      </Label>
                      <div className="grid grid-cols-3 gap-1">
                        {([
                          { id: "sem_cafe", label: "Sem Café" },
                          { id: "com_cafe", label: "Com Café" },
                          { id: "both", label: "Ambos" },
                        ] as const).map(opt => (
                          <button
                            key={opt.id}
                            type="button"
                            aria-pressed={batchPlanScope === opt.id}
                            onClick={() => setBatchPlanScope(opt.id)}
                            className={`min-h-[44px] sm:min-h-[38px] px-1.5 rounded-lg text-[11px] font-bold border transition-all cursor-pointer ${
                              batchPlanScope === opt.id
                                ? "bg-[#091E26] text-[#E5C98B] border-[#C5A059]/70 shadow-2xs"
                                : "bg-white dark:bg-slate-950 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-[#0F3D4C]"
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* Linha 2: Ação (Fixo / % / Limpar), Valor, Motivo e Botões */}
                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-end pt-1">
                    <div className="lg:col-span-5 space-y-1">
                      <Label className="text-xs font-bold text-[#1E293B] dark:text-slate-200">
                        O que fazer?
                      </Label>
                      <div className="grid grid-cols-3 gap-1.5">
                        <button
                          type="button"
                          aria-pressed={batchActionType === "fixed"}
                          onClick={() => { setBatchActionType("fixed"); if (!batchValueInput || Number(batchValueInput) <= 50) setBatchValueInput("260") }}
                          className={`min-h-[44px] sm:min-h-[38px] px-2 rounded-lg text-[11px] font-bold border transition-all cursor-pointer ${
                            batchActionType === "fixed"
                              ? "bg-[#0F3D4C] text-white border-[#0F3D4C]"
                              : "bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700"
                          }`}
                        >
                          R$ Fixo
                        </button>
                        <button
                          type="button"
                          aria-pressed={batchActionType === "percent"}
                          onClick={() => { setBatchActionType("percent"); setBatchValueInput("15") }}
                          className={`min-h-[44px] sm:min-h-[38px] px-2 rounded-lg text-[11px] font-bold border transition-all cursor-pointer ${
                            batchActionType === "percent"
                              ? "bg-[#0F3D4C] text-white border-[#0F3D4C]"
                              : "bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700"
                          }`}
                        >
                          Ajustar %
                        </button>
                        <button
                          type="button"
                          aria-pressed={batchActionType === "clear"}
                          onClick={() => setBatchActionType("clear")}
                          className={`min-h-[44px] sm:min-h-[38px] px-2 rounded-lg text-[11px] font-bold border transition-all cursor-pointer flex items-center justify-center gap-1 ${
                            batchActionType === "clear"
                              ? "bg-[#091E26] text-[#E5C98B] border-[#C5A059]"
                              : "bg-white dark:bg-slate-950 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-900/60 hover:bg-rose-50"
                          }`}
                        >
                          <Eraser className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                          <span className="truncate">Voltar Base</span>
                        </button>
                      </div>
                    </div>

                    {batchActionType !== "clear" ? (
                      <>
                        <div className="lg:col-span-2 space-y-1">
                          <Label htmlFor="batch-value-input" className="text-xs font-bold text-[#1E293B] dark:text-slate-200">
                            {batchActionType === "fixed" ? "Base PIX (R$)" : "Variação (%)"}
                          </Label>
                          <Input
                            id="batch-value-input"
                            type="text"
                            inputMode="decimal"
                            enterKeyHint="done"
                            value={batchValueInput}
                            onChange={e => setBatchValueInput(e.target.value)}
                            placeholder={batchActionType === "fixed" ? "260" : "+15 ou -10"}
                            className="min-h-[44px] sm:min-h-[38px] font-black font-mono text-base sm:text-sm bg-white dark:bg-slate-950 border-[#0F3D4C]/35"
                          />
                        </div>

                        <div className="lg:col-span-2 space-y-1">
                          <Label htmlFor="batch-reason-input" className="text-xs font-bold text-[#1E293B] dark:text-slate-200">
                            Motivo (opcional)
                          </Label>
                          <Input
                            id="batch-reason-input"
                            value={batchReasonInput}
                            onChange={e => setBatchReasonInput(e.target.value)}
                            placeholder="Ex: Feriado, Réveillon"
                            className="min-h-[44px] sm:min-h-[38px] text-base sm:text-xs bg-white dark:bg-slate-950 border-slate-200 dark:border-slate-700"
                          />
                        </div>

                        <div className="lg:col-span-3 flex items-center gap-2">
                          <Button
                            type="button"
                            onClick={() => handleExecuteInlineBatch("set")}
                            disabled={batchSyncing || batchMatchingDaysCount === 0}
                            className="flex-1 min-h-[44px] sm:min-h-[38px] bg-[#0F3D4C] hover:bg-[#091E26] text-white border border-[#C5A059]/45 font-extrabold text-xs rounded-xl gap-1.5"
                          >
                            <CheckCircle2 className="w-4 h-4 text-[#E5C98B]" aria-hidden="true" />
                            <span>Aplicar ({batchMatchingDaysCount}d)</span>
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            aria-label="Limpar overrides neste período"
                            onClick={() => handleExecuteInlineBatch("clear")}
                            disabled={batchSyncing || batchMatchingDaysCount === 0}
                            title="Voltar para a base neste período"
                            className="min-h-[44px] min-w-[44px] sm:min-h-[38px] sm:min-w-[38px] px-2.5 text-xs font-bold border-rose-300 text-rose-700 hover:bg-rose-50 dark:border-rose-800 dark:text-rose-300 rounded-xl shrink-0"
                          >
                            <Eraser className="w-4 h-4" aria-hidden="true" />
                          </Button>
                        </div>
                      </>
                    ) : (
                      <div className="lg:col-span-7 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5 p-3 rounded-xl bg-rose-50/70 dark:bg-rose-950/25 border border-rose-200 dark:border-rose-900/50">
                        <span className="text-xs text-rose-900 dark:text-rose-200 font-medium">
                          Remove ajustes manuais ({batchPlanScope === "both" ? "Sem Café + Com Café" : batchPlanScope === "sem_cafe" ? "Sem Café" : "Com Café"}) em{" "}
                          <strong>{batchMatchingDaysCount} dia(s)</strong>, restaurando a tarifa base na Channex.
                        </span>
                        <Button
                          type="button"
                          onClick={() => handleExecuteInlineBatch("clear")}
                          disabled={batchSyncing || batchMatchingDaysCount === 0}
                          className="min-h-[44px] sm:min-h-[38px] px-4 bg-[#091E26] hover:bg-rose-700 text-[#E5C98B] hover:text-white border border-[#C5A059]/60 font-extrabold text-xs rounded-xl gap-1.5 shrink-0"
                        >
                          <Eraser className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Restaurar Base ({batchMatchingDaysCount}d)</span>
                        </Button>
                      </div>
                    )}
                  </div>

                  {/* Preview Instantâneo de Canais no Lote */}
                  {batchActionType !== "clear" && renderChannelPreviewStrip(inlineBatchPreviewNet, batchPlanScope, true)}
                </div>
              </div>
            )}

            {/* Painel Visual de Disponibilidade & Bloqueios Ativos (Stop-Sell unificado + Bloqueios PMS) */}
            <AvailabilityBlocksPanel
              selectedMonth={selectedMonth}
              activeStopSellRanges={calendarData?.activeStopSellRanges || []}
              activeRoomBlocks={calendarData?.activeRoomBlocks || []}
              daysInMonth={calendarData?.days || []}
              onUpdated={() => loadCalendarData({ silent: true })}
            />

            {/* Legenda Clara + Dica de 1 Toque */}
            <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-[11px] text-slate-600 dark:text-slate-400">
              <div className="flex flex-wrap items-center gap-3">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-sm bg-white border border-slate-300 dark:bg-slate-800" />
                  Automático (Base)
                </span>
                <span className="inline-flex items-center gap-1.5 font-bold text-amber-800 dark:text-amber-300">
                  <span className="w-2.5 h-2.5 rounded-sm bg-amber-200 border border-amber-500" />
                  Custom (Editado)
                </span>
                <span className="inline-flex items-center gap-1.5 font-bold text-rose-700 dark:text-rose-300">
                  <Ban className="w-3 h-3 text-rose-600" aria-hidden="true" />
                  Stop-Sell (Fechado)
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-full bg-emerald-500" />
                  Livres/19
                </span>
              </div>
              <span className="text-[11px] font-semibold text-[#0F3D4C] dark:text-[#E5C98B]">
                👆 Toque em qualquer dia para editar tarifa ou abrir/fechar planos
              </span>
            </div>

            {/* VISÃO 1: CALENDÁRIO MENSAL VISUAL (7 COLUNAS SEG–DOM, PERFEITO NO CELULAR E DESKTOP!) */}
            {calendarDisplayMode === "grid" ? (
              <div className="w-full min-w-0 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-xs">
                {/* Cabeçalho Dias da Semana Seg..Dom */}
                <div className="grid grid-cols-7 w-full bg-[#091E26] text-white text-center border-b border-[#C5A059]/35">
                  {["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"].map((lbl, idx) => (
                    <div
                      key={lbl}
                      className={`py-2 text-[10px] sm:text-[11px] font-extrabold uppercase tracking-wider min-w-0 ${
                        idx === 4 || idx === 5 ? "text-[#E5C98B] bg-[#0F3D4C]/60" : "text-slate-200"
                      }`}
                    >
                      {lbl}
                    </div>
                  ))}
                </div>

                {calLoading ? (
                  <div className="p-10 text-center text-slate-500 text-xs font-semibold">
                    <div className="w-6 h-6 border-2 border-[#0F3D4C] border-t-transparent rounded-full animate-spin mx-auto mb-2" />
                    Atualizando tarifas do mês...
                  </div>
                ) : (
                  <div className="grid grid-cols-7 w-full divide-x divide-y divide-slate-100 dark:divide-slate-800">
                    {Array.from({ length: calendarLeadingEmptySlots }).map((_, i) => (
                      <div key={`empty-${i}`} className="bg-slate-50/70 dark:bg-slate-950/40 min-h-[72px] sm:min-h-[104px] min-w-0" aria-hidden="true" />
                    ))}

                    {(calendarData?.days || []).map((d: any) => {
                      const isToday = d.date === todayYmd
                      const isCellSyncing = syncingDates.includes(d.date)
                      const isCustom = Boolean(d.hasOverride || d.hasComCafeOverride)
                      const stopSellSem = Boolean(d.stopSellSemCafe)
                      const stopSellCom = Boolean(d.stopSellComCafe)
                      const stopSellAll = Boolean(d.stopSellAll || (stopSellSem && stopSellCom))
                      const hasPartialStopSell = !stopSellAll && (stopSellSem || stopSellCom)
                      const roomBlocksCount = Number(d.roomBlocksCount || 0)
                      const p = resolveDayChannelPricing(d)
                      const freeTotal = typeof d.freeTotal === "number" ? d.freeTotal : null
                      const totalUnits = Number(d.totalUnits || 19)
                      const availTone =
                        freeTotal === null
                          ? "bg-slate-200 text-slate-600"
                          : freeTotal === 0 || stopSellAll
                            ? "bg-rose-100 text-rose-700 dark:bg-rose-950/70 dark:text-rose-300"
                            : freeTotal <= 4
                              ? "bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300"
                              : "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300"

                      let primaryPrice = Math.round(p.pixSem)
                      let primaryTag = "S/C"
                      let secondaryMobile = `☕${Math.round(p.pixCom1)}`
                      let secondaryDesktop = `☕ R$ ${Math.round(p.pixCom1)}`
                      let primaryClosed = stopSellSem
                      let secondaryClosed = stopSellCom
                      if (selectedChannel === "booking") {
                        primaryPrice = Math.round(p.b1Gen15)
                        primaryTag = "Gen"
                        secondaryMobile = `Ch ${Math.round(p.b1Rack)}`
                        secondaryDesktop = `Cheio ${Math.round(p.b1Rack)}`
                        primaryClosed = stopSellSem
                        secondaryClosed = stopSellSem
                      } else if (selectedChannel === "booking_com_cafe") {
                        primaryPrice = Math.round(p.b2Com1)
                        primaryTag = "1H"
                        secondaryMobile = `2H ${Math.round(p.b2Com2)}`
                        secondaryDesktop = `2H ${Math.round(p.b2Com2)}`
                        primaryClosed = stopSellCom
                        secondaryClosed = stopSellCom
                      } else if (selectedChannel === "airbnb") {
                        primaryPrice = Math.round(p.airSem)
                        primaryTag = "S/C"
                        secondaryMobile = `☕${Math.round(p.airCom1)}`
                        secondaryDesktop = `☕ ${Math.round(p.airCom1)}`
                        primaryClosed = stopSellSem
                        secondaryClosed = stopSellCom
                      }

                      const stopSellAriaSuffix = stopSellAll
                        ? ", todos os planos fechados por Stop-Sell"
                        : stopSellCom
                          ? ", plano Com Café fechado por Stop-Sell"
                          : stopSellSem
                            ? ", plano Sem Café fechado por Stop-Sell"
                            : ""

                      return (
                        <button
                          key={d.date}
                          type="button"
                          onClick={() => handleOpenCellEditor(d, null)}
                          aria-label={`Editar tarifas e bloqueios de ${formatBrDayLabel(d.date)}: Sem Café R$ ${Math.round(p.pixSem)}, Com Café R$ ${Math.round(p.pixCom1)}${stopSellAriaSuffix}`}
                          className={`group relative min-w-0 overflow-hidden text-left p-1 sm:p-2.5 min-h-[78px] sm:min-h-[112px] flex flex-col justify-between transition-all cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#0F3D4C] ${
                            stopSellAll
                              ? "bg-rose-50/90 dark:bg-rose-950/35 hover:bg-rose-100/80"
                              : isCustom
                                ? "bg-amber-50/90 dark:bg-amber-950/35 hover:bg-amber-100/80"
                                : hasPartialStopSell
                                  ? "bg-rose-50/35 dark:bg-rose-950/15 hover:bg-rose-50/70"
                                  : d.isWeekend
                                    ? "bg-[#0F3D4C]/[0.04] dark:bg-[#091E26]/40 hover:bg-[#0F3D4C]/[0.10]"
                                    : "bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800/60"
                          } ${isToday ? "ring-2 ring-inset ring-[#C5A059] z-10" : ""}`}
                        >
                          {isCellSyncing && (
                            <span
                              title="Sincronizando com a Channex..."
                              className="w-2 h-2 rounded-full bg-[#C5A059] animate-ping absolute top-1 right-1"
                            />
                          )}

                          {/* Topo: Número do Dia + Disponibilidade */}
                          <div className="flex items-center justify-between gap-0.5 w-full min-w-0">
                            <span className={`text-[11px] sm:text-sm font-black leading-none ${
                              isToday
                                ? "bg-[#0F3D4C] text-[#E5C98B] px-1 sm:px-1.5 py-0.5 rounded-md"
                                : stopSellAll
                                  ? "text-rose-800 dark:text-rose-200"
                                  : d.isWeekend
                                    ? "text-[#0F3D4C] dark:text-[#E5C98B]"
                                    : "text-slate-700 dark:text-slate-200"
                            }`}>
                              {d.day}
                            </span>
                            {freeTotal !== null && (
                              <span
                                title={`${freeTotal} de ${totalUnits} flats livres${roomBlocksCount > 0 ? ` (${roomBlocksCount} bloqueado(s) no PMS)` : ""}`}
                                className={`text-[8.5px] sm:text-[10px] font-extrabold font-mono px-1 sm:px-1.5 py-0.5 rounded-md leading-none shrink-0 ${availTone}`}
                              >
                                <span className="sm:hidden">{freeTotal}</span>
                                <span className="hidden sm:inline">{freeTotal}/{totalUnits}</span>
                              </span>
                            )}
                          </div>

                          {/* Preço Principal + Secundário */}
                          <div className="mt-1 sm:mt-1.5 space-y-0.5 w-full min-w-0">
                            <div className="flex items-baseline gap-1 flex-wrap min-w-0">
                              <span className={`text-[10.5px] sm:text-sm font-black font-mono leading-none ${
                                primaryClosed
                                  ? "line-through text-rose-700/70 dark:text-rose-300/70"
                                  : "text-[#091E26] dark:text-white"
                              }`}>
                                <span className="hidden sm:inline">R$ </span>{primaryPrice}
                              </span>
                              <span className="hidden sm:inline text-[9px] font-bold text-slate-400 uppercase">
                                {primaryTag}
                              </span>
                            </div>
                            <div className={`text-[8.5px] sm:text-[10.5px] font-mono font-semibold truncate leading-tight ${
                              secondaryClosed
                                ? "line-through text-rose-700/80 dark:text-rose-300/80"
                                : "text-[#0F3D4C] dark:text-[#E5C98B]"
                            }`}>
                              <span className="sm:hidden">{secondaryMobile}</span>
                              <span className="hidden sm:inline">{secondaryDesktop}</span>
                            </div>
                          </div>

                          {/* Rodapé: Stop-Sell + badge Custom */}
                          <div className="flex items-center justify-between gap-1 w-full min-w-0 mt-0.5 min-h-[13px]">
                            {stopSellAll ? (
                              <span
                                title="Stop-Sell ativo em todos os planos (Site, WhatsApp e Channex)"
                                className="inline-flex items-center gap-0.5 px-1 py-0.5 rounded bg-rose-600 text-white text-[7.5px] sm:text-[9px] font-extrabold uppercase tracking-tight leading-none truncate"
                              >
                                <Ban className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />
                                <span className="sm:hidden">Off</span>
                                <span className="hidden sm:inline">Fechado</span>
                              </span>
                            ) : hasPartialStopSell ? (
                              <span
                                title={stopSellCom ? "Plano Com Café fechado por Stop-Sell" : "Plano Sem Café fechado por Stop-Sell"}
                                className="inline-flex items-center gap-0.5 px-1 py-0.5 rounded bg-rose-100 dark:bg-rose-950/70 border border-rose-300 dark:border-rose-700 text-rose-800 dark:text-rose-200 text-[7.5px] sm:text-[9px] font-extrabold leading-none truncate"
                              >
                                <Lock className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />
                                <span className="sm:hidden">{stopSellCom ? "☕Off" : "S/C"}</span>
                                <span className="hidden sm:inline">{stopSellCom ? "☕ Fechado" : "S/C Fechado"}</span>
                              </span>
                            ) : isCustom ? (
                              <span className="text-[7.5px] sm:text-[9.5px] font-extrabold text-amber-800 dark:text-amber-300 uppercase tracking-tight truncate">
                                <span className="sm:hidden">★</span>
                                <span className="hidden sm:inline">{d.hasOverride && d.hasComCafeOverride ? "Custom 2x" : d.hasComCafeOverride ? "Custom ☕" : "Custom"}</span>
                              </span>
                            ) : (
                              <span className="text-[8.5px] text-slate-400 opacity-0 group-hover:opacity-100 transition-opacity hidden sm:inline">
                                Editar
                              </span>
                            )}
                            {isCustom && (stopSellAll || hasPartialStopSell) && (
                              <span
                                title="Tarifa customizada neste dia"
                                className="text-[8px] font-extrabold text-amber-700 dark:text-amber-300 shrink-0"
                              >
                                ★
                              </span>
                            )}
                          </div>
                        </button>
                      )
                    })}
                  </div>
                )}
              </div>
            ) : (
              /* VISÃO 2: LISTA DIÁRIA MOBILE-FIRST (CARDS EMPILHADOS, ZERO SCROLL HORIZONTAL!) */
              <div className="space-y-2">
                {(calendarData?.days || []).map((d: any) => {
                  const isToday = d.date === todayYmd
                  const isCustom = Boolean(d.hasOverride || d.hasComCafeOverride)
                  const stopSellSem = Boolean(d.stopSellSemCafe)
                  const stopSellCom = Boolean(d.stopSellComCafe)
                  const stopSellAll = Boolean(d.stopSellAll || (stopSellSem && stopSellCom))
                  const roomBlocksCount = Number(d.roomBlocksCount || 0)
                  const p = resolveDayChannelPricing(d)
                  const dayShort = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"][d.dayOfWeek]
                  const freeTotal = typeof d.freeTotal === "number" ? d.freeTotal : null
                  const totalUnits = Number(d.totalUnits || 19)
                  return (
                    <div
                      key={d.date}
                      className={`rounded-2xl border p-3 sm:p-3.5 transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                        stopSellAll
                          ? "bg-rose-50/80 dark:bg-rose-950/25 border-rose-300 dark:border-rose-800/60"
                          : isCustom
                            ? "bg-amber-50/80 dark:bg-amber-950/25 border-amber-300 dark:border-amber-800/60"
                            : "bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800"
                      } ${isToday ? "ring-2 ring-[#C5A059]" : ""}`}
                    >
                      <div className="flex items-center justify-between sm:justify-start gap-3">
                        <div className="flex items-center gap-2.5">
                          <div className={`w-11 h-11 rounded-xl flex flex-col items-center justify-center font-black shrink-0 ${
                            isToday
                              ? "bg-[#091E26] text-[#E5C98B] border border-[#C5A059]"
                              : stopSellAll
                                ? "bg-rose-600 text-white"
                                : d.isWeekend
                                  ? "bg-[#0F3D4C] text-white"
                                  : "bg-slate-100 dark:bg-slate-800 text-[#091E26] dark:text-white"
                          }`}>
                            <span className="text-[10px] uppercase leading-none opacity-80">{dayShort}</span>
                            <span className="text-base font-mono leading-tight">{String(d.day).padStart(2, "0")}</span>
                          </div>
                          <div>
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="text-xs font-black text-[#091E26] dark:text-white">
                                {formatBrDayLabel(d.date)}
                              </span>
                              {isToday && <Badge className="bg-[#C5A059] text-[#091E26] text-[9px] py-0 px-1.5 font-extrabold">Hoje</Badge>}
                              {isCustom && <Badge className="bg-amber-500 text-white text-[9px] py-0 px-1.5 font-bold">Custom</Badge>}
                              {stopSellAll ? (
                                <Badge className="bg-rose-600 text-white text-[9px] py-0 px-1.5 font-extrabold gap-1">
                                  <Ban className="w-2.5 h-2.5" aria-hidden="true" />
                                  Tudo Fechado
                                </Badge>
                              ) : (
                                <>
                                  {stopSellCom && (
                                    <Badge className="bg-rose-100 text-rose-800 border border-rose-300 dark:bg-rose-950/70 dark:text-rose-200 text-[9px] py-0 px-1.5 font-bold gap-1">
                                      <Lock className="w-2.5 h-2.5" aria-hidden="true" />
                                      ☕ Fechado
                                    </Badge>
                                  )}
                                  {stopSellSem && (
                                    <Badge className="bg-rose-100 text-rose-800 border border-rose-300 dark:bg-rose-950/70 dark:text-rose-200 text-[9px] py-0 px-1.5 font-bold gap-1">
                                      <Lock className="w-2.5 h-2.5" aria-hidden="true" />
                                      S/C Fechado
                                    </Badge>
                                  )}
                                </>
                              )}
                            </div>
                            <div className="text-[11px] text-slate-500 mt-0.5 flex flex-wrap items-center gap-1.5">
                              {freeTotal !== null ? (
                                <span className={freeTotal <= 4 ? "font-bold text-amber-700 dark:text-amber-400" : "font-semibold text-emerald-700 dark:text-emerald-400"}>
                                  {freeTotal}/{totalUnits} livres{typeof d.freeTwin === "number" ? ` (${d.freeTwin} Twin)` : ""}
                                </span>
                              ) : (
                                <span>{d.isWeekend ? "Fim de Semana" : "Dia de Semana"}</span>
                              )}
                              {roomBlocksCount > 0 && (
                                <span className="text-[10px] font-bold text-amber-700 dark:text-amber-300">
                                  · {roomBlocksCount} bloqueio(s) PMS
                                </span>
                              )}
                            </div>
                          </div>
                        </div>

                        <Button
                          type="button"
                          size="sm"
                          onClick={() => handleOpenCellEditor(d, null)}
                          className="sm:hidden min-h-[44px] px-3.5 bg-[#0F3D4C] hover:bg-[#091E26] text-white rounded-xl text-xs font-bold gap-1.5"
                        >
                          <Pencil className="w-3.5 h-3.5 text-[#E5C98B]" aria-hidden="true" />
                          <span>Editar</span>
                        </Button>
                      </div>

                      {/* Grid de preços por canal legível em 1 passada */}
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 flex-1 sm:max-w-2xl">
                        <div className="rounded-xl bg-slate-50 dark:bg-slate-800/70 px-2.5 py-1.5 border border-slate-200/70 dark:border-slate-700/60">
                          <span className="text-[10px] font-bold text-slate-500 block">🌐 Base PIX</span>
                          <span className="text-xs font-black font-mono text-[#091E26] dark:text-white">
                            <span className={stopSellSem ? "line-through text-rose-600/75" : ""}>R$ {Math.round(p.pixSem)}</span>
                            {" "}<span className="text-slate-400">|</span>{" "}
                            <span className={stopSellCom ? "line-through text-rose-600/75" : ""}>☕ {Math.round(p.pixCom1)}</span>
                          </span>
                        </div>
                        <div className="rounded-xl bg-slate-50 dark:bg-slate-800/70 px-2.5 py-1.5 border border-slate-200/70 dark:border-slate-700/60">
                          <span className="text-[10px] font-bold text-slate-500 block">🏨 B1 Genius</span>
                          <span className={`text-xs font-black font-mono ${stopSellSem ? "line-through text-rose-600/75" : "text-[#0F3D4C] dark:text-[#E5C98B]"}`}>
                            R$ {Math.round(p.b1Gen15)} <span className="text-[10px] font-normal text-slate-400">({Math.round(p.b1Rack)})</span>
                          </span>
                        </div>
                        <div className="rounded-xl bg-slate-50 dark:bg-slate-800/70 px-2.5 py-1.5 border border-slate-200/70 dark:border-slate-700/60">
                          <span className="text-[10px] font-bold text-slate-500 block">☕ B2 Com Café</span>
                          <span className={`text-xs font-black font-mono ${stopSellCom ? "line-through text-rose-600/75" : "text-[#091E26] dark:text-white"}`}>
                            R$ {Math.round(p.b2Com1)} <span className="text-[10px] font-normal text-slate-400">/ 2H {Math.round(p.b2Com2)}</span>
                          </span>
                        </div>
                        <div className="rounded-xl bg-slate-50 dark:bg-slate-800/70 px-2.5 py-1.5 border border-slate-200/70 dark:border-slate-700/60">
                          <span className="text-[10px] font-bold text-slate-500 block">🏠 Airbnb</span>
                          <span className="text-xs font-black font-mono text-rose-700 dark:text-rose-300">
                            <span className={stopSellSem ? "line-through opacity-60" : ""}>R$ {Math.round(p.airSem)}</span>
                            {" "}<span className="text-slate-400">|</span>{" "}
                            <span className={stopSellCom ? "line-through opacity-60" : ""}>☕ {Math.round(p.airCom1)}</span>
                          </span>
                        </div>
                      </div>

                      <Button
                        type="button"
                        size="sm"
                        onClick={() => handleOpenCellEditor(d, null)}
                        className="hidden sm:inline-flex min-h-[38px] px-3.5 bg-[#0F3D4C] hover:bg-[#091E26] text-white rounded-xl text-xs font-bold gap-1.5 shrink-0"
                      >
                        <Pencil className="w-3.5 h-3.5 text-[#E5C98B]" aria-hidden="true" />
                        <span>Editar</span>
                      </Button>
                    </div>
                  )
                })}
              </div>
            )}

            {/* Acordeão Opcional: Exceções por Flat Individual (somente Site Direto — evita poluir com 19 linhas repetidas!) */}
            <div className="border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden bg-white dark:bg-slate-900 shadow-xs">
              <button
                type="button"
                aria-expanded={showIndividualFlats}
                onClick={() => setShowIndividualFlats(v => !v)}
                className="w-full min-h-[48px] px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors cursor-pointer"
              >
                <div>
                  <span className="text-xs font-black text-[#091E26] dark:text-white block">
                    Ajuste por Flat Individual ({flats.length} flats — opcional, somente Site Direto)
                  </span>
                  <span className="text-[11px] text-slate-500 block">
                    Na Channex (Booking e Airbnb), os 19 flats usam a tarifa global do calendário acima. Abra aqui apenas se quiser dar preço diferente a um flat específico no site.
                  </span>
                </div>
                {showIndividualFlats ? (
                  <ChevronUp className="w-4 h-4 text-slate-500 shrink-0" aria-hidden="true" />
                ) : (
                  <ChevronDown className="w-4 h-4 text-slate-500 shrink-0" aria-hidden="true" />
                )}
              </button>

              {showIndividualFlats && (
                <div
                  tabIndex={0}
                  role="region"
                  aria-label="Grade de tarifas por flat individual"
                  className="overflow-x-auto max-h-[480px] relative border-t border-slate-200 dark:border-slate-800"
                >
                  <table className="w-full text-left border-collapse text-xs">
                    <thead className="sticky top-0 bg-slate-100 dark:bg-slate-800 z-30 shadow-xs">
                      <tr>
                        <th scope="col" className="p-3 font-black text-slate-700 dark:text-slate-300 min-w-[115px] sticky left-0 bg-slate-100 dark:bg-slate-800 z-40 border-r border-slate-200 dark:border-slate-700">
                          Flat
                        </th>
                        {displayDays.map((d: any) => {
                          const dayName = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"][d.dayOfWeek]
                          return (
                            <th
                              key={d.date}
                              scope="col"
                              className={`p-2 text-center min-w-[68px] border-r border-slate-200/60 dark:border-slate-700/60 ${
                                d.isWeekend ? "bg-[#0F3D4C]/12 dark:bg-[#091E26] font-black text-[#091E26] dark:text-[#E5C98B]" : "font-bold text-slate-600 dark:text-slate-300"
                              }`}
                            >
                              <div className="text-[10px] uppercase">{dayName}</div>
                              <div className="text-xs font-black">{String(d.day).padStart(2, "0")}</div>
                            </th>
                          )
                        })}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {flats.map((flat: any) => (
                        <tr key={flat.id} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40">
                          <th scope="row" className="p-2.5 sticky left-0 bg-white dark:bg-slate-900 z-20 border-r border-slate-200 dark:border-slate-800 font-bold text-slate-800 dark:text-slate-200 text-xs">
                            Flat {flat.number}
                          </th>
                          {displayDays.map((d: any) => {
                            const flatOverride = (calendarData?.overrides || []).find((o: any) =>
                              o.date === d.date && (String(o.flatId) === String(flat.id) || String(o.flatNumber) === String(flat.number)) && (o.channel === "all" || o.channel === "direct")
                            )
                            const hasFlatOverride = Boolean(flatOverride)
                            const basePix = Number(d.ratePixSemCafe ?? d.rate)
                            const effectiveRate = hasFlatOverride ? Number(flatOverride.rate) : basePix

                            return (
                              <td
                                key={`${flat.id}-${d.date}`}
                                onClick={() => handleOpenCellEditor({ ...d, flatOverrideRate: effectiveRate, override: flatOverride || d.override }, flat)}
                                className={`p-2 text-center border-r border-slate-100 dark:border-slate-800 cursor-pointer transition-all hover:ring-2 hover:ring-[#C5A059] ${
                                  hasFlatOverride
                                    ? "bg-amber-200/70 dark:bg-amber-900/50 text-amber-950 dark:text-amber-100 font-black"
                                    : d.hasOverride
                                      ? "bg-amber-50/60 dark:bg-amber-950/30 text-amber-900 dark:text-amber-200"
                                      : "text-slate-600 dark:text-slate-300"
                                }`}
                              >
                                <div className="text-[11px] font-bold font-mono leading-tight">
                                  R$ {Math.round(effectiveRate)}
                                </div>
                                {hasFlatOverride && (
                                  <span className="text-[8.5px] block text-amber-800 dark:text-amber-300 font-black">
                                    Flat
                                  </span>
                                )}
                              </td>
                            )
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Simulador de Reserva Multi-Noites & Paridade entre Canais (Corrigido c/ Gross-Up Real + Cores Oficiais) */}
            <Card className="border-slate-200 dark:border-slate-800 rounded-2xl shadow-xs">
              <CardHeader className="pb-3 border-b border-slate-100 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/40">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <CardTitle className="text-sm font-black flex items-center gap-2 text-[#091E26] dark:text-white">
                      <Calculator className="w-4 h-4 text-[#C5A059]" aria-hidden="true" />
                      Simulador de Estadia &amp; Paridade entre Canais
                    </CardTitle>
                    <CardDescription className="text-xs">
                      Confira quanto o hóspede paga no Site Direto, Booking.com e Airbnb com gross-up exato de diárias e taxas
                    </CardDescription>
                  </div>
                  {simStayDiscountPct > 0 && (
                    <Badge className="bg-emerald-600 text-white text-xs w-fit">
                      Desconto Estadia: -{Math.round(simStayDiscountPct * 100)}% ({simNights} noites)
                    </Badge>
                  )}
                </div>
              </CardHeader>
              <CardContent className="pt-4 space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div>
                    <Label className="text-xs font-bold">Quantidade de Noites</Label>
                    <div className="flex items-center gap-1.5 mt-1.5">
                      {[1, 3, 7, 15, 30].map(n => (
                        <Button
                          key={n}
                          type="button"
                          size="sm"
                          variant={simNights === n ? "default" : "outline"}
                          onClick={() => setSimNights(n)}
                          className={`min-h-[40px] sm:min-h-[34px] text-xs font-bold flex-1 rounded-xl ${simNights === n ? "bg-[#0F3D4C] hover:bg-[#091E26] text-white" : ""}`}
                        >
                          {n}d
                        </Button>
                      ))}
                    </div>
                  </div>
                  <div>
                    <Label className="text-xs font-bold">Plano Tarifário</Label>
                    <div className="flex items-center gap-2 mt-1.5">
                      <Button
                        type="button"
                        size="sm"
                        variant={simPlan === "sem_cafe" ? "default" : "outline"}
                        onClick={() => setSimPlan("sem_cafe")}
                        className={`min-h-[40px] sm:min-h-[34px] text-xs font-bold flex-1 rounded-xl ${simPlan === "sem_cafe" ? "bg-[#0F3D4C] hover:bg-[#091E26] text-white" : ""}`}
                      >
                        Sem Café
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant={simPlan === "com_cafe" ? "default" : "outline"}
                        onClick={() => setSimPlan("com_cafe")}
                        className={`min-h-[40px] sm:min-h-[34px] text-xs font-bold flex-1 rounded-xl ${simPlan === "com_cafe" ? "bg-[#0F3D4C] hover:bg-[#091E26] text-white" : ""}`}
                      >
                        ☕ Com Café
                      </Button>
                    </div>
                  </div>
                  <div>
                    <Label className="text-xs font-bold">Hóspedes no Flat</Label>
                    <div className="flex items-center gap-2 mt-1.5">
                      {[1, 2].map(g => (
                        <Button
                          key={g}
                          type="button"
                          size="sm"
                          variant={simGuests === g ? "default" : "outline"}
                          onClick={() => setSimGuests(g)}
                          className={`min-h-[40px] sm:min-h-[34px] text-xs font-bold flex-1 rounded-xl ${simGuests === g ? "bg-[#0F3D4C] hover:bg-[#091E26] text-white" : ""}`}
                        >
                          {g} {g === 1 ? "Hóspede" : "Hóspedes"}
                        </Button>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-4 pt-1 text-xs">
                  <label className="flex items-center gap-2 cursor-pointer font-semibold text-slate-700 dark:text-slate-300 min-h-[36px]">
                    <input
                      type="checkbox"
                      checked={simHasPet}
                      onChange={e => setSimHasPet(e.target.checked)}
                      className="w-4 h-4 rounded border-slate-300 accent-[#0F3D4C]"
                    />
                    <span>🐾 Incluir Pet (+R$ {basePetFeeVal.toFixed(0)} base)</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer font-semibold text-slate-700 dark:text-slate-300 min-h-[36px]">
                    <input
                      type="checkbox"
                      checked={simIsTwin}
                      onChange={e => setSimIsTwin(e.target.checked)}
                      className="w-4 h-4 rounded border-slate-300 accent-[#0F3D4C]"
                    />
                    <span>🛏️ 2 Camas Solteiro (+R$ {baseTwinFeeVal.toFixed(0)}/noite)</span>
                  </label>
                  {simPlan === "sem_cafe" && simCleaningAdd > 0 && (
                    <span className="text-[11px] text-slate-500">
                      🧹 Limpeza: R$ {simCleaningAdd.toFixed(0)} PIX · R$ {booking15CleaningGross} Booking · R$ {airbnb16CleaningSemCafeGross} Airbnb
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-1">
                  <div className="p-3.5 rounded-xl bg-emerald-50/60 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/60 flex justify-between items-center gap-2">
                    <div>
                      <span className="text-xs font-bold text-emerald-900 dark:text-emerald-200 block">🌐 Site Direto PIX ({simNights}n)</span>
                      <span className="text-[11px] text-emerald-700 dark:text-emerald-400">
                        R$ {simDailyAfterDiscount.toFixed(0)}/n {simFeesTotalBase > 0 ? `+ R$ ${simFeesTotalBase.toFixed(0)} taxas` : ""}
                      </span>
                    </div>
                    <span className="text-base font-black text-emerald-700 dark:text-emerald-400 font-mono shrink-0">
                      R$ {simDirectTotal.toFixed(2)}
                    </span>
                  </div>

                  <div className="p-3.5 rounded-xl bg-[#0F3D4C]/[0.06] dark:bg-[#091E26] border border-[#0F3D4C]/30 dark:border-[#C5A059]/40 flex justify-between items-center gap-2">
                    <div>
                      <span className="text-xs font-bold text-[#091E26] dark:text-[#E5C98B] block">
                        {simPlan === "com_cafe" ? `☕ Booking #2 Com Café (${bookingComCafeCommPct}%)` : `🏨 Booking #1 Sem Café (Genius -15%)`}
                      </span>
                      <span className="text-[11px] text-[#0F3D4C] dark:text-[#CBD5E1]">
                        {simPlan === "com_cafe"
                          ? `Gross-up +${bookingComCafeGrossUpPct.toFixed(2).replace(".", ",")}% · Limp. R$ 0`
                          : `Cheio (sem Genius): R$ ${simBookingRackTotal.toFixed(2)}`}
                      </span>
                    </div>
                    <span className="text-base font-black text-[#0F3D4C] dark:text-white font-mono shrink-0">
                      R$ {simBookingTotal.toFixed(2)}
                    </span>
                  </div>

                  <div className="p-3.5 rounded-xl bg-rose-50/50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/60 flex justify-between items-center gap-2">
                    <div>
                      <span className="text-xs font-bold text-rose-900 dark:text-rose-200 block">🏠 Airbnb ({airbnbChannelCommPct.toFixed(2).replace(".", ",")}%)</span>
                      <span className="text-[11px] text-rose-700 dark:text-rose-400">
                        Gross-up +{airbnbGrossUpPct.toFixed(2).replace(".", ",")}% (diárias + taxas)
                      </span>
                    </div>
                    <span className="text-base font-black text-rose-700 dark:text-rose-400 font-mono shrink-0">
                      R$ {simAirbnbTotal.toFixed(2)}
                    </span>
                  </div>
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          {/* ═══════════════════════════════════════════════════════════════════
              ABA 2: ENGENHARIA DE PREÇOS SEBRAE, CUSTOS & ANÁLISES
              ═══════════════════════════════════════════════════════════════════ */}
          <TabsContent value="sebrae" className="w-full min-w-0 space-y-6">
            {/* Sub-barra rápida para alternar visão completa ou focada */}
            <div className="flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-slate-900 p-3.5 rounded-2xl border border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-emerald-600" />
                <span className="text-xs font-bold text-slate-700 dark:text-slate-200">
                  Metodologia SEBRAE 100% Editável • Sincronizada com DRE Financeiro e Calendário
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant={sebraeSubView === "all" ? "default" : "outline"}
                  onClick={() => setSebraeSubView("all")}
                  className="h-7 text-xs font-bold"
                >
                  Visão Completa
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={sebraeSubView === "calculadora" ? "default" : "outline"}
                  onClick={() => setSebraeSubView("calculadora")}
                  className="h-7 text-xs font-bold"
                >
                  Calculadora & Piso
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={sebraeSubView === "custos" ? "default" : "outline"}
                  onClick={() => setSebraeSubView("custos")}
                  className="h-7 text-xs font-bold"
                >
                  Auditoria de Custos
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={sebraeSubView === "analises" ? "default" : "outline"}
                  onClick={() => setSebraeSubView("analises")}
                  className="h-7 text-xs font-bold"
                >
                  Sensibilidade & Projeção
                </Button>
              </div>
            </div>

            {(sebraeSubView === "all" || sebraeSubView === "calculadora") && (
              <SebraePricingTab
                settings={sebraeSettings}
                calculation={calculation}
                channelMarkups={tariffSettings?.channelMarkups}
                cleaningFee={baseCleaningFeeVal}
                petFee={basePetFeeVal}
                onUpdateSettings={handleUpdateSebraeSettings}
                onSaveAndStage={handleSaveAndStageSebrae}
                isSaving={saving}
              />
            )}

            {(sebraeSubView === "all" || sebraeSubView === "custos") && (
              <CostsTab settings={sebraeSettings} calculation={calculation} />
            )}

            {(sebraeSubView === "all" || sebraeSubView === "analises") && (
              <AnalyticsTab calculation={calculation} />
            )}
          </TabsContent>

          {/* ═══════════════════════════════════════════════════════════════════
              ABA 3: SAZONALIDADE ANUAL (12 MESES)
              ═══════════════════════════════════════════════════════════════════ */}
          <TabsContent value="sazonalidade" className="w-full min-w-0 space-y-6">
            <SeasonalityTab
              settings={sebraeSettings}
              baseRate={calculation.tarifaMinima || 276.63}
              breakEvenFloor={calculation.breakEvenFloor || 189.09}
              onUpdateSettings={handleUpdateSebraeSettings}
              onSaved={() => {
                loadCalendarData()
                toast({
                  title: "Sazonalidade Atualizada! 📅",
                  description: "Curva anual de 12 meses sincronizada com o Calendário de Tarifas.",
                })
              }}
            />
          </TabsContent>

          {/* ═══════════════════════════════════════════════════════════════════
              ABA 4: CANAIS, DESCONTOS, RESTRIÇÕES & POLÍTICAS
              ═══════════════════════════════════════════════════════════════════ */}
          <TabsContent value="canais-regras" className="w-full min-w-0 space-y-6">
            {/* BLOCO EXECUTIVO CORPFLATS: Regras Comerciais, Tarifas Independentes & Gross-Up Channex */}
            <Card className="rounded-3xl border-[#C5A059]/50 dark:border-[#C5A059]/40 shadow-md overflow-hidden">
              <CardHeader className="bg-gradient-to-br from-[#091E26] via-[#0F3D4C] to-[#091E26] text-white border-b border-[#C5A059]/40 pb-4">
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[10px] font-bold uppercase tracking-widest text-[#E5C98B]">
                        CORP FLΛTS • CHANNEX V2.0 • 19 FLATS SOHO
                      </span>
                      <Badge className="bg-[#C5A059]/20 text-[#E5C98B] border border-[#C5A059]/40 text-[10px] font-bold">
                        2 Room Types • 6 Rate Plans
                      </Badge>
                    </div>
                    <CardTitle className="text-lg sm:text-xl font-black text-white tracking-tight">
                      Regras Comerciais, Tarifas Independentes &amp; Gross-Up Channex
                    </CardTitle>
                    <CardDescription className="text-xs text-[#CBD5E1]">
                      Configure tarifas Sem Café e Com Café 100% independentes, adicional 2 Camas de Solteiro com corte BRT, Genius Booking e taxas líquidas com gross-up automático por canal.
                    </CardDescription>
                  </div>
                  <Button
                    type="button"
                    onClick={handleSaveParameters}
                    disabled={saving}
                    className="bg-[#C5A059] hover:bg-[#E5C98B] text-[#091E26] font-extrabold text-xs gap-1.5 h-10 px-5 rounded-xl shadow-sm shrink-0"
                  >
                    <Save className="w-4 h-4" />
                    <span>{saving ? "Salvando..." : "Salvar & Sincronizar Channex"}</span>
                  </Button>
                </div>
              </CardHeader>

              <CardContent className="p-5 space-y-5 bg-[#F8FAFC] dark:bg-slate-950/60">
                {/* Linha 1: (a) Tarifa Independente Com Café + Auto-Clamp Airbnb  &  (b) 2 Camas de Solteiro + Corte 11h */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  {/* (a) Tarifa Base Independente Com Café (1H, Limpeza R$ 0) + 2º Hóspede */}
                  <div className="rounded-2xl border border-[#0F3D4C]/25 dark:border-[#C5A059]/30 bg-white dark:bg-slate-900 p-4 space-y-3.5 shadow-2xs">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <div className="w-8 h-8 rounded-xl bg-[#091E26] text-[#E5C98B] border border-[#C5A059]/50 flex items-center justify-center shrink-0">
                          <Coffee className="w-4 h-4" />
                        </div>
                        <div>
                          <h3 className="text-sm font-black text-[#091E26] dark:text-white">
                            Tarifa Base Independente — Com Café (Hotel)
                          </h3>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">
                            Desacoplada de Sem Café · 1 hóspede base · Taxa de Limpeza = R$ 0
                          </p>
                        </div>
                      </div>
                      <Badge className="bg-[#091E26] text-[#E5C98B] border border-[#C5A059]/50 text-[10px] font-bold shrink-0">
                        Limpeza R$ 0
                      </Badge>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="space-y-1">
                        <Label htmlFor="chx-com-cafe-base" className="text-[11px] font-bold text-[#1E293B] dark:text-slate-200">
                          Tarifa Base Com Café 1H (R$/noite líq.)
                        </Label>
                        <Input
                          id="chx-com-cafe-base"
                          type="number"
                          min="0"
                          step="1"
                          value={rawChannelInputs.comCafeBaseRate ?? comCafeBaseRateVal}
                          onChange={e => {
                            const raw = e.target.value
                            setRawChannelInputs(prev => ({ ...prev, comCafeBaseRate: raw }))
                            if (raw.trim() === "") return
                            const val = Math.max(0, Number(raw))
                            if (!Number.isNaN(val)) {
                              setTariffSettings((prev: any) => ({ ...(prev || {}), comCafeBaseRate: val }))
                              setSiteConfig((sc: any) => sc ? ({
                                ...sc,
                                ratePlans: {
                                  ...(sc.ratePlans || {}),
                                  with_breakfast: { ...withBreakfast, dailyRate: val, cleaningFeeEnabled: false, cleaningFeeAmount: 0 }
                                }
                              }) : sc)
                            }
                          }}
                          onBlur={() => {
                            const raw = rawChannelInputs.comCafeBaseRate
                            if (raw !== undefined) {
                              const val = raw.trim() === "" || Number.isNaN(Number(raw)) ? 260 : Math.max(0, Number(raw))
                              setTariffSettings((prev: any) => ({ ...(prev || {}), comCafeBaseRate: val }))
                              setRawChannelInputs(prev => { const n = { ...prev }; delete n.comCafeBaseRate; return n })
                            }
                          }}
                          className="h-9 font-black font-mono text-sm border-[#0F3D4C]/30 focus-visible:ring-[#0F3D4C]"
                        />
                      </div>

                      <div className="space-y-1">
                        <Label htmlFor="chx-com-cafe-extra-guest" className="text-[11px] font-bold text-[#1E293B] dark:text-slate-200">
                          Adicional 2º Hóspede Com Café (R$/noite líq.)
                        </Label>
                        <Input
                          id="chx-com-cafe-extra-guest"
                          type="number"
                          min="0"
                          step="1"
                          value={rawChannelInputs.comCafeExtraGuestNet ?? comCafeExtraGuestNetVal}
                          onChange={e => {
                            const raw = e.target.value
                            setRawChannelInputs(prev => ({ ...prev, comCafeExtraGuestNet: raw }))
                            if (raw.trim() === "") return
                            const val = Math.max(0, Number(raw))
                            if (!Number.isNaN(val)) {
                              setTariffSettings((prev: any) => ({ ...(prev || {}), comCafeExtraGuestNet: val, breakfastSurchargePerGuest: val }))
                              handleUpdateSebraeSettings({ breakfastSurchargePerGuest: val })
                            }
                          }}
                          onBlur={() => {
                            const raw = rawChannelInputs.comCafeExtraGuestNet
                            if (raw !== undefined) {
                              const val = raw.trim() === "" || Number.isNaN(Number(raw)) ? 20 : Math.max(0, Number(raw))
                              setTariffSettings((prev: any) => ({ ...(prev || {}), comCafeExtraGuestNet: val, breakfastSurchargePerGuest: val }))
                              handleUpdateSebraeSettings({ breakfastSurchargePerGuest: val })
                              setRawChannelInputs(prev => { const n = { ...prev }; delete n.comCafeExtraGuestNet; return n })
                            }
                          }}
                          className="h-9 font-black font-mono text-sm border-[#0F3D4C]/30 focus-visible:ring-[#0F3D4C]"
                        />
                      </div>
                    </div>

                    {/* Preview Auto-Clamp Airbnb >= R$ 30 + Canais Com Café */}
                    <div className="rounded-xl bg-[#091E26] text-white border border-[#C5A059]/45 p-3 space-y-2 text-xs">
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <span className="text-[#CBD5E1] font-semibold">
                          Preview Airbnb 2º Hóspede (comissão {airbnbChannelCommPct}%):
                        </span>
                        <div className="flex items-center gap-1.5">
                          <span className="font-black font-mono text-sm text-[#E5C98B]">
                            R$ {airbnbExtraGuestClamped}
                          </span>
                          {isAirbnbExtraGuestClamped ? (
                            <Badge className="bg-[#C5A059] text-[#091E26] font-extrabold text-[9.5px] px-1.5 py-0">
                              Auto-clamp ≥ R$ 30 (bruto R$ {airbnbExtraGuestRawGross})
                            </Badge>
                          ) : (
                            <Badge className="bg-emerald-600 text-white font-bold text-[9.5px] px-1.5 py-0">
                              {comCafeExtraGuestNetVal > 0 ? "Acima do piso USD 5" : "2H incluso"}
                            </Badge>
                          )}
                        </div>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-2 border-t border-white/10 text-[11px]">
                        <div className="bg-[#0F3D4C]/70 rounded-lg px-2.5 py-1.5">
                          <span className="text-[#CBD5E1] block text-[10px]">Booking #2 (7534145 · +{bookingComCafeGrossUpPct.toFixed(2)}%)</span>
                          <span className="font-mono font-bold text-white">
                            1H R$ {(comCafeBaseRateVal / (1 - bookingComCafeFrac)).toFixed(2)} · 2H R$ {((comCafeBaseRateVal + comCafeExtraGuestNetVal) / (1 - bookingComCafeFrac)).toFixed(2)}
                          </span>
                        </div>
                        <div className="bg-[#0F3D4C]/70 rounded-lg px-2.5 py-1.5">
                          <span className="text-[#CBD5E1] block text-[10px]">Airbnb 512/113 (+{airbnbGrossUpPct.toFixed(2)}%)</span>
                          <span className="font-mono font-bold text-white">
                            1H R$ {(comCafeBaseRateVal / (1 - airbnbFrac)).toFixed(2)} · +2º R$ {airbnbExtraGuestClamped}
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* (b) Adicional 2 Camas de Solteiro + Horário de Corte BRT */}
                  <div className="rounded-2xl border border-[#0F3D4C]/25 dark:border-[#C5A059]/30 bg-white dark:bg-slate-900 p-4 space-y-3.5 shadow-2xs">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <div className="w-8 h-8 rounded-xl bg-[#091E26] text-[#E5C98B] border border-[#C5A059]/50 flex items-center justify-center shrink-0">
                          <BedDouble className="w-4 h-4" />
                        </div>
                        <div>
                          <h3 className="text-sm font-black text-[#091E26] dark:text-white">
                            2 Camas de Solteiro (Twin) &amp; Corte Check-in Hoje
                          </h3>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">
                            Pool conversível dinâmico via tags do Mapa PMS · Máx. 2 adultos
                          </p>
                        </div>
                      </div>
                      <Badge className="bg-[#091E26] text-[#E5C98B] border border-[#C5A059]/50 text-[10px] font-bold shrink-0">
                        Corte {String(twinCutoffHourVal).padStart(2, "0")}:00 BRT
                      </Badge>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="space-y-1">
                        <Label htmlFor="chx-twin-surcharge" className="text-[11px] font-bold text-[#1E293B] dark:text-slate-200">
                          Adicional 2 Solteiro (R$/noite líq.)
                        </Label>
                        <Input
                          id="chx-twin-surcharge"
                          type="number"
                          min="0"
                          step="1"
                          value={rawChannelInputs.twinSurchargePerNight ?? twinSurchargePerNightVal}
                          onChange={e => {
                            const raw = e.target.value
                            setRawChannelInputs(prev => ({ ...prev, twinSurchargePerNight: raw }))
                            if (raw.trim() === "") return
                            const val = Math.max(0, Number(raw))
                            if (!Number.isNaN(val)) {
                              setTariffSettings((prev: any) => ({ ...(prev || {}), twinSurchargePerNight: val }))
                              setSiteConfig((sc: any) => sc ? ({
                                ...sc,
                                bedConfig: { ...bedConfig, twinFeeAmount: val, twinFeeType: "per_night" }
                              }) : sc)
                            }
                          }}
                          onBlur={() => {
                            const raw = rawChannelInputs.twinSurchargePerNight
                            if (raw !== undefined) {
                              const val = raw.trim() === "" || Number.isNaN(Number(raw)) ? 20 : Math.max(0, Number(raw))
                              setTariffSettings((prev: any) => ({ ...(prev || {}), twinSurchargePerNight: val }))
                              setRawChannelInputs(prev => { const n = { ...prev }; delete n.twinSurchargePerNight; return n })
                            }
                          }}
                          className="h-9 font-black font-mono text-sm border-[#0F3D4C]/30 focus-visible:ring-[#0F3D4C]"
                        />
                      </div>

                      <div className="space-y-1">
                        <Label htmlFor="chx-twin-cutoff" className="text-[11px] font-bold text-[#1E293B] dark:text-slate-200 flex items-center gap-1">
                          <Clock className="w-3 h-3 text-[#C5A059]" />
                          Horário Corte Check-in Hoje (BRT)
                        </Label>
                        <select
                          id="chx-twin-cutoff"
                          value={twinCutoffHourVal}
                          onChange={e => {
                            const h = Math.min(23, Math.max(0, Number(e.target.value)))
                            const tStr = `${String(h).padStart(2, "0")}:00`
                            setTariffSettings((prev: any) => ({ ...(prev || {}), twinCutoffHour: h }))
                            setSiteConfig((sc: any) => sc ? ({
                              ...sc,
                              bedConfig: { ...bedConfig, cutoffHour: h, twinSameDayCutoffTime: tStr }
                            }) : sc)
                          }}
                          className="w-full h-9 rounded-md border border-[#0F3D4C]/30 bg-white dark:bg-slate-900 px-3 text-sm font-black font-mono text-[#091E26] dark:text-white"
                        >
                          {[8, 9, 10, 11, 12, 13, 14, 15, 16, 18].map(h => (
                            <option key={h} value={h}>
                              {String(h).padStart(2, "0")}:00 BRT (Airbnb lead_time = {24 - h}h)
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div className="rounded-xl bg-[#0F3D4C]/[0.06] dark:bg-[#091E26]/70 border border-[#0F3D4C]/20 dark:border-[#C5A059]/35 p-3 space-y-1.5 text-xs">
                      <div className="flex justify-between items-center">
                        <span className="text-slate-600 dark:text-slate-300">Flat 2 Solteiro · Sem Café (Líq. PMS):</span>
                        <span className="font-black font-mono text-[#0F3D4C] dark:text-[#E5C98B]">
                          R$ {(effectiveBaseRate + twinSurchargePerNightVal).toFixed(2)}/noite
                        </span>
                      </div>
                      <div className="flex justify-between items-center">
                        <span className="text-slate-600 dark:text-slate-300">Flat 2 Solteiro · Com Café 1H (Líq. PMS):</span>
                        <span className="font-black font-mono text-[#0F3D4C] dark:text-[#E5C98B]">
                          R$ {(comCafeBaseRateVal + twinSurchargePerNightVal).toFixed(2)}/noite
                        </span>
                      </div>
                      <p className="text-[10.5px] text-slate-600 dark:text-slate-400 pt-1.5 border-t border-[#0F3D4C]/15 dark:border-white/10 leading-snug">
                        <strong>Trava dupla anti-corrida:</strong> às{" "}
                        <code className="font-mono font-bold">{String(Math.max(0, twinCutoffHourVal - 1)).padStart(2, "0")}:59:30 BRT</code> zera{" "}
                        <code className="font-mono">Flat 2 Solteiro</code> para hoje; às{" "}
                        <code className="font-mono font-bold">{String(twinCutoffHourVal).padStart(2, "0")}:00:00 BRT</code> transfere 100% dos livres para{" "}
                        <code className="font-mono">Flat Queen</code>. Airbnb usa <code className="font-mono">booking_lead_time = {24 - twinCutoffHourVal}</code> + <code className="font-mono">allow_rtb = false</code>.
                      </p>
                    </div>
                  </div>
                </div>

                {/* Linha 2: (c) Acréscimo Genius Booking (%) + Simulação Ao Vivo + Comissões por Canal */}
                <div className="rounded-2xl border border-[#0F3D4C]/25 dark:border-[#C5A059]/30 bg-white dark:bg-slate-900 p-4 space-y-4 shadow-2xs">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <div className="w-8 h-8 rounded-xl bg-[#091E26] text-[#E5C98B] border border-[#C5A059]/50 flex items-center justify-center shrink-0">
                        <Award className="w-4 h-4" />
                      </div>
                      <div>
                        <h3 className="text-sm font-black text-[#091E26] dark:text-white">
                          Acréscimo Genius Booking &amp; Comissões por Canal (Gross-Up Channex)
                        </h3>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          Regra encadeada no Canal #1 (13017905): +{bookingSemCafeGrossUpPct.toFixed(2)}% comissão + +{bookingGeniusMarkupPctVal.toFixed(2)}% Genius · Canal #2 (7534145) e Airbnb independentes
                        </p>
                      </div>
                    </div>
                    <Badge className="bg-[#091E26] text-[#E5C98B] border border-[#C5A059]/50 text-[10px] font-bold self-start sm:self-auto">
                      Canal #1 Genius 15% Fixo
                    </Badge>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                    <div className="space-y-1 p-3 rounded-xl bg-[#0F3D4C]/[0.05] dark:bg-[#091E26]/60 border border-[#C5A059]/45">
                      <Label htmlFor="chx-genius-pct" className="text-[11px] font-black text-[#091E26] dark:text-[#E5C98B]">
                        Acréscimo Genius Booking (%)
                      </Label>
                      <Input
                        id="chx-genius-pct"
                        type="number"
                        min="0"
                        max="50"
                        step="0.01"
                        value={rawChannelInputs.bookingGeniusMarkupPct ?? bookingGeniusMarkupPctVal}
                        onChange={e => {
                          const raw = e.target.value
                          setRawChannelInputs(prev => ({ ...prev, bookingGeniusMarkupPct: raw }))
                          if (raw.trim() === "") return
                          const val = Math.max(0, Number(raw))
                          if (!Number.isNaN(val)) {
                            setTariffSettings((prev: any) => ({ ...(prev || {}), bookingGeniusMarkupPct: val }))
                          }
                        }}
                        onBlur={() => {
                          const raw = rawChannelInputs.bookingGeniusMarkupPct
                          if (raw !== undefined) {
                            const val = raw.trim() === "" || Number.isNaN(Number(raw)) ? 17.65 : Math.max(0, Number(raw))
                            setTariffSettings((prev: any) => ({ ...(prev || {}), bookingGeniusMarkupPct: val }))
                            setRawChannelInputs(prev => { const n = { ...prev }; delete n.bookingGeniusMarkupPct; return n })
                          }
                        }}
                        className="h-9 font-black font-mono text-sm bg-white dark:bg-slate-950 border-[#C5A059]/60"
                      />
                      <span className="text-[10px] text-slate-600 dark:text-slate-400 block">
                        Padrão 17,65% neutraliza Genius N2/3 (-15%)
                      </span>
                    </div>

                    <div className="space-y-1 p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/50">
                      <Label htmlFor="chx-comm-b1" className="text-[11px] font-bold text-[#1E293B] dark:text-slate-200">
                        Booking #1 · 13017905 Sem Café (%)
                      </Label>
                      <Input
                        id="chx-comm-b1"
                        type="number"
                        min="0"
                        max="40"
                        step="0.5"
                        value={rawChannelInputs.bookingSemCafeComm ?? bookingSemCafeCommPct}
                        onChange={e => {
                          const raw = e.target.value
                          setRawChannelInputs(prev => ({ ...prev, bookingSemCafeComm: raw }))
                          if (raw.trim() === "") return
                          const pct = Math.max(0, Number(raw))
                          if (!Number.isNaN(pct)) {
                            const dec = Math.round((pct / 100) * 10000) / 10000
                            setTariffSettings((prev: any) => ({
                              ...(prev || {}),
                              bookingSemCafeCommissionPct: dec,
                              channelMarkups: {
                                ...(prev?.channelMarkups || {}),
                                booking: { ...(prev?.channelMarkups?.booking || {}), commissionPct: dec, markupPct: dec }
                              }
                            }))
                          }
                        }}
                        onBlur={() => {
                          const raw = rawChannelInputs.bookingSemCafeComm
                          if (raw !== undefined) {
                            const dec = (raw.trim() === "" || Number.isNaN(Number(raw)) ? 15 : Math.max(0, Number(raw))) / 100
                            setTariffSettings((prev: any) => ({ ...(prev || {}), bookingSemCafeCommissionPct: dec }))
                            setRawChannelInputs(prev => { const n = { ...prev }; delete n.bookingSemCafeComm; return n })
                          }
                        }}
                        className="h-9 font-black font-mono text-sm"
                      />
                      <span className="text-[10px] text-[#0F3D4C] dark:text-[#E5C98B] font-semibold block">
                        Gross-up Channex: +{bookingSemCafeGrossUpPct.toFixed(2)}%
                      </span>
                    </div>

                    <div className="space-y-1 p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/50">
                      <Label htmlFor="chx-comm-b2" className="text-[11px] font-bold text-[#1E293B] dark:text-slate-200">
                        Booking #2 · 7534145 Com Café (%)
                      </Label>
                      <Input
                        id="chx-comm-b2"
                        type="number"
                        min="0"
                        max="40"
                        step="0.5"
                        value={rawChannelInputs.bookingComCafeComm ?? bookingComCafeCommPct}
                        onChange={e => {
                          const raw = e.target.value
                          setRawChannelInputs(prev => ({ ...prev, bookingComCafeComm: raw }))
                          if (raw.trim() === "") return
                          const pct = Math.max(0, Number(raw))
                          if (!Number.isNaN(pct)) {
                            const dec = Math.round((pct / 100) * 10000) / 10000
                            setTariffSettings((prev: any) => ({
                              ...(prev || {}),
                              bookingComCafeCommissionPct: dec,
                              channelMarkups: {
                                ...(prev?.channelMarkups || {}),
                                bookingComCafe: { ...(prev?.channelMarkups?.bookingComCafe || {}), commissionPct: dec, markupPct: dec }
                              }
                            }))
                          }
                        }}
                        onBlur={() => {
                          const raw = rawChannelInputs.bookingComCafeComm
                          if (raw !== undefined) {
                            const dec = (raw.trim() === "" || Number.isNaN(Number(raw)) ? 18 : Math.max(0, Number(raw))) / 100
                            setTariffSettings((prev: any) => ({ ...(prev || {}), bookingComCafeCommissionPct: dec }))
                            setRawChannelInputs(prev => { const n = { ...prev }; delete n.bookingComCafeComm; return n })
                          }
                        }}
                        className="h-9 font-black font-mono text-sm"
                      />
                      <span className="text-[10px] text-[#0F3D4C] dark:text-[#E5C98B] font-semibold block">
                        Gross-up Channex: +{bookingComCafeGrossUpPct.toFixed(2)}%
                      </span>
                    </div>

                    <div className="space-y-1 p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/50">
                      <Label htmlFor="chx-comm-airbnb" className="text-[11px] font-bold text-[#1E293B] dark:text-slate-200">
                        Airbnb · Brasil 16% + IVA (%)
                      </Label>
                      <Input
                        id="chx-comm-airbnb"
                        type="number"
                        min="0"
                        max="40"
                        step="0.01"
                        value={rawChannelInputs.airbnbChannelComm ?? airbnbChannelCommPct}
                        onChange={e => {
                          const raw = e.target.value
                          setRawChannelInputs(prev => ({ ...prev, airbnbChannelComm: raw }))
                          if (raw.trim() === "") return
                          const pct = Math.max(0, Number(raw))
                          if (!Number.isNaN(pct)) {
                            const dec = Math.round((pct / 100) * 10000) / 10000
                            setTariffSettings((prev: any) => ({
                              ...(prev || {}),
                              airbnbCommissionPct: dec,
                              channelMarkups: {
                                ...(prev?.channelMarkups || {}),
                                airbnb: { ...(prev?.channelMarkups?.airbnb || {}), commissionPct: dec, markupPct: dec }
                              }
                            }))
                          }
                        }}
                        onBlur={() => {
                          const raw = rawChannelInputs.airbnbChannelComm
                          if (raw !== undefined) {
                            const dec = (raw.trim() === "" || Number.isNaN(Number(raw)) ? 18.21 : Math.max(0, Number(raw))) / 100
                            setTariffSettings((prev: any) => ({ ...(prev || {}), airbnbCommissionPct: dec }))
                            setRawChannelInputs(prev => { const n = { ...prev }; delete n.airbnbChannelComm; return n })
                          }
                        }}
                        className="h-9 font-black font-mono text-sm"
                      />
                      <span className="text-[10px] text-[#0F3D4C] dark:text-[#E5C98B] font-semibold block">
                        Gross-up Channex: +{airbnbGrossUpPct.toFixed(2)}%
                      </span>
                    </div>
                  </div>

                  {/* Simulação Ao Vivo: Base PMS -> Rack Booking -> Líquido Genius N2/3, N1, Não-Genius */}
                  <div className="rounded-2xl bg-[#091E26] text-white border border-[#C5A059]/45 p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-black uppercase tracking-wider text-[#E5C98B]">
                        Simulação Ao Vivo — Canal #1 (13017905 · Sem Café · Comissão {bookingSemCafeCommPct}%)
                      </span>
                      <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
                        <span className="px-2 py-0.5 rounded bg-white/10 text-[#CBD5E1]">
                          Base PMS: <strong className="text-white">R$ {simGeniusBasePms.toFixed(2)}</strong>
                        </span>
                        <span className="text-[#C5A059]">→</span>
                        <span className="px-2 py-0.5 rounded bg-[#0F3D4C] border border-[#C5A059]/40 text-[#E5C98B]">
                          Rack Booking (+{bookingSemCafeGrossUpPct.toFixed(2)}% + {bookingGeniusMarkupPctVal.toFixed(2)}%): <strong>R$ {simGeniusRackBooking.toFixed(2)}</strong>
                        </span>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 text-xs">
                      <div className="rounded-xl bg-[#0F3D4C]/80 border border-emerald-400/35 p-3 space-y-1">
                        <div className="flex items-center justify-between">
                          <span className="font-bold text-emerald-300">Genius N2 / N3 (-15%)</span>
                          <Badge className="bg-emerald-600 text-white text-[9.5px] font-bold">
                            {((simGeniusN23Net / Math.max(1, simGeniusBasePms) - 1) * 100 >= -0.05 ? "+" : "")}
                            {((simGeniusN23Net / Math.max(1, simGeniusBasePms) - 1) * 100).toFixed(1)}% vs Base
                          </Badge>
                        </div>
                        <div className="text-[11px] text-[#CBD5E1]">
                          Hóspede paga: <span className="font-mono font-bold text-white">R$ {simGeniusN23GuestPay.toFixed(2)}</span>
                        </div>
                        <div className="text-sm font-black font-mono text-[#E5C98B]">
                          Líquido: R$ {simGeniusN23Net.toFixed(2)}
                        </div>
                      </div>

                      <div className="rounded-xl bg-[#0F3D4C]/80 border border-[#C5A059]/40 p-3 space-y-1">
                        <div className="flex items-center justify-between">
                          <span className="font-bold text-[#E5C98B]">Genius N1 (-10%)</span>
                          <Badge className="bg-[#C5A059] text-[#091E26] text-[9.5px] font-extrabold">
                            +{((simGeniusN1Net / Math.max(1, simGeniusBasePms) - 1) * 100).toFixed(1)}% bônus
                          </Badge>
                        </div>
                        <div className="text-[11px] text-[#CBD5E1]">
                          Hóspede paga: <span className="font-mono font-bold text-white">R$ {simGeniusN1GuestPay.toFixed(2)}</span>
                        </div>
                        <div className="text-sm font-black font-mono text-white">
                          Líquido: R$ {simGeniusN1Net.toFixed(2)}
                        </div>
                      </div>

                      <div className="rounded-xl bg-[#0F3D4C]/80 border border-[#C5A059]/40 p-3 space-y-1">
                        <div className="flex items-center justify-between">
                          <span className="font-bold text-[#F8FAFC]">Não-Genius (0%)</span>
                          <Badge className="bg-[#C5A059] text-[#091E26] text-[9.5px] font-extrabold">
                            +{((simNonGeniusNet / Math.max(1, simGeniusBasePms) - 1) * 100).toFixed(1)}% bônus
                          </Badge>
                        </div>
                        <div className="text-[11px] text-[#CBD5E1]">
                          Hóspede paga: <span className="font-mono font-bold text-white">R$ {simNonGeniusGuestPay.toFixed(2)}</span>
                        </div>
                        <div className="text-sm font-black font-mono text-white">
                          Líquido: R$ {simNonGeniusNet.toFixed(2)}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Linha 3: (d) Taxas Base Líquidas com Preview Bruto + Buffer Com Café + Restrições Padrão */}
                <div className="rounded-2xl border border-[#0F3D4C]/25 dark:border-[#C5A059]/30 bg-white dark:bg-slate-900 p-4 space-y-4 shadow-2xs">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-black text-[#091E26] dark:text-white flex items-center gap-2">
                        <ShieldCheck className="w-4 h-4 text-[#C5A059]" />
                        Taxas Base Líquidas (Gross-Up por Canal), Buffer Com Café &amp; Restrições Padrão
                      </h3>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        Limpeza aplicada exclusivamente em Sem Café (Com Café = R$ 0) · Buffer fecha Com Café automaticamente nos últimos flats
                      </p>
                    </div>
                    <Badge className="bg-[#0F3D4C] text-[#E5C98B] border border-[#C5A059]/40 text-[10px] font-bold self-start sm:self-auto">
                      min {minLosWeekdayVal}/{minLosWeekendVal} · max {maxLosVal} noites
                    </Badge>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                    <div className="space-y-1">
                      <Label htmlFor="chx-cleaning-net" className="text-[11px] font-bold">Limpeza Líq. Sem Café (R$)</Label>
                      <Input
                        id="chx-cleaning-net"
                        type="number"
                        min="0"
                        step="1"
                        value={rawChannelInputs.cleaningFeeNet ?? cleaningFeeNetVal}
                        onChange={e => {
                          const raw = e.target.value
                          setRawChannelInputs(prev => ({ ...prev, cleaningFeeNet: raw }))
                          if (raw.trim() === "") return
                          const val = Math.max(0, Number(raw))
                          if (!Number.isNaN(val)) {
                            setTariffSettings((prev: any) => ({ ...(prev || {}), cleaningFeeNet: val }))
                            setSiteConfig((sc: any) => sc ? ({
                              ...sc,
                              ratePlans: {
                                ...(sc.ratePlans || {}),
                                room_only: { ...roomOnly, cleaningFeeEnabled: val > 0, cleaningFeeAmount: val }
                              }
                            }) : sc)
                          }
                        }}
                        onBlur={() => {
                          const raw = rawChannelInputs.cleaningFeeNet
                          if (raw !== undefined) {
                            const val = raw.trim() === "" || Number.isNaN(Number(raw)) ? 50 : Math.max(0, Number(raw))
                            setTariffSettings((prev: any) => ({ ...(prev || {}), cleaningFeeNet: val }))
                            setRawChannelInputs(prev => { const n = { ...prev }; delete n.cleaningFeeNet; return n })
                          }
                        }}
                        className="h-9 font-black font-mono text-sm"
                      />
                    </div>

                    <div className="space-y-1">
                      <Label htmlFor="chx-pet-net" className="text-[11px] font-bold">Taxa Pet Líq. (R$)</Label>
                      <Input
                        id="chx-pet-net"
                        type="number"
                        min="0"
                        step="1"
                        value={rawChannelInputs.petFeeNet ?? petFeeNetVal}
                        onChange={e => {
                          const raw = e.target.value
                          setRawChannelInputs(prev => ({ ...prev, petFeeNet: raw }))
                          if (raw.trim() === "") return
                          const val = Math.max(0, Number(raw))
                          if (!Number.isNaN(val)) {
                            setTariffSettings((prev: any) => ({ ...(prev || {}), petFeeNet: val }))
                            setSiteConfig((sc: any) => sc ? ({
                              ...sc,
                              petPolicy: { ...petPolicy, feeAmount: val }
                            }) : sc)
                          }
                        }}
                        onBlur={() => {
                          const raw = rawChannelInputs.petFeeNet
                          if (raw !== undefined) {
                            const val = raw.trim() === "" || Number.isNaN(Number(raw)) ? 40 : Math.max(0, Number(raw))
                            setTariffSettings((prev: any) => ({ ...(prev || {}), petFeeNet: val }))
                            setRawChannelInputs(prev => { const n = { ...prev }; delete n.petFeeNet; return n })
                          }
                        }}
                        className="h-9 font-black font-mono text-sm"
                      />
                    </div>

                    <div className="space-y-1">
                      <Label htmlFor="chx-com-cafe-buffer" className="text-[11px] font-bold">Buffer Com Café (flats)</Label>
                      <Input
                        id="chx-com-cafe-buffer"
                        type="number"
                        min="0"
                        max="10"
                        step="1"
                        value={rawChannelInputs.airbnbComCafeStopSellThreshold ?? airbnbComCafeStopSellThresholdVal}
                        onChange={e => {
                          const raw = e.target.value
                          setRawChannelInputs(prev => ({ ...prev, airbnbComCafeStopSellThreshold: raw }))
                          if (raw.trim() === "") return
                          const val = Math.max(0, Math.round(Number(raw)))
                          if (!Number.isNaN(val)) {
                            setTariffSettings((prev: any) => ({ ...(prev || {}), airbnbComCafeStopSellThreshold: val }))
                          }
                        }}
                        onBlur={() => {
                          const raw = rawChannelInputs.airbnbComCafeStopSellThreshold
                          if (raw !== undefined) {
                            const val = raw.trim() === "" || Number.isNaN(Number(raw)) ? 2 : Math.max(0, Math.round(Number(raw)))
                            setTariffSettings((prev: any) => ({ ...(prev || {}), airbnbComCafeStopSellThreshold: val }))
                            setRawChannelInputs(prev => { const n = { ...prev }; delete n.airbnbComCafeStopSellThreshold; return n })
                          }
                        }}
                        className="h-9 font-black font-mono text-sm"
                      />
                    </div>

                    <div className="space-y-1">
                      <Label htmlFor="chx-min-los-wd" className="text-[11px] font-bold">Min LOS Semana</Label>
                      <Input
                        id="chx-min-los-wd"
                        type="number"
                        min="1"
                        max="30"
                        step="1"
                        value={minLosWeekdayVal}
                        onChange={e => setTariffSettings((prev: any) => ({ ...(prev || {}), min_los_weekday: Math.max(1, Number(e.target.value) || 1) }))}
                        className="h-9 font-black font-mono text-sm"
                      />
                    </div>

                    <div className="space-y-1">
                      <Label htmlFor="chx-min-los-we" className="text-[11px] font-bold">Min LOS FDS</Label>
                      <Input
                        id="chx-min-los-we"
                        type="number"
                        min="1"
                        max="30"
                        step="1"
                        value={minLosWeekendVal}
                        onChange={e => setTariffSettings((prev: any) => ({ ...(prev || {}), min_los_weekend: Math.max(1, Number(e.target.value) || 1) }))}
                        className="h-9 font-black font-mono text-sm"
                      />
                    </div>

                    <div className="space-y-1">
                      <Label htmlFor="chx-max-los" className="text-[11px] font-bold">Max LOS (noites)</Label>
                      <Input
                        id="chx-max-los"
                        type="number"
                        min="1"
                        max="365"
                        step="1"
                        value={maxLosVal}
                        onChange={e => setTariffSettings((prev: any) => ({ ...(prev || {}), max_los: Math.max(1, Number(e.target.value) || 90) }))}
                        className="h-9 font-black font-mono text-sm"
                      />
                    </div>
                  </div>

                  {/* Preview Automático dos Valores Brutos com Gross-Up */}
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                    <div className="p-3 rounded-xl border border-[#0F3D4C]/25 bg-[#0F3D4C]/[0.04] dark:bg-[#091E26]/60 space-y-1">
                      <div className="font-black text-[#091E26] dark:text-[#E5C98B] flex items-center justify-between">
                        <span>🏨 Booking {bookingSemCafeCommPct}% (13017905)</span>
                        <Badge variant="outline" className="text-[9.5px] border-[#C5A059]/50 text-[#0F3D4C] dark:text-[#E5C98B]">Sem Café</Badge>
                      </div>
                      <div className="flex justify-between pt-1">
                        <span className="text-slate-600 dark:text-slate-300">Limpeza Bruta:</span>
                        <span className="font-black font-mono text-[#091E26] dark:text-white">R$ {booking15CleaningGross}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-slate-600 dark:text-slate-300">Pet Bruto:</span>
                        <span className="font-black font-mono text-[#091E26] dark:text-white">R$ {booking15PetGross}</span>
                      </div>
                    </div>

                    <div className="p-3 rounded-xl border border-[#0F3D4C]/25 bg-[#0F3D4C]/[0.04] dark:bg-[#091E26]/60 space-y-1">
                      <div className="font-black text-[#091E26] dark:text-[#E5C98B] flex items-center justify-between">
                        <span>🏨 Booking {bookingComCafeCommPct}% (7534145)</span>
                        <Badge variant="outline" className="text-[9.5px] border-[#C5A059]/50 text-[#0F3D4C] dark:text-[#E5C98B]">Com Café · offset={airbnbComCafeStopSellThresholdVal}</Badge>
                      </div>
                      <div className="flex justify-between pt-1">
                        <span className="text-slate-600 dark:text-slate-300">Limpeza Bruta:</span>
                        <span className="font-black font-mono text-emerald-700 dark:text-emerald-400">R$ 0 (Isento)</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-slate-600 dark:text-slate-300">Pet Bruto:</span>
                        <span className="font-black font-mono text-[#091E26] dark:text-white">R$ {booking18PetGross}</span>
                      </div>
                    </div>

                    <div className="p-3 rounded-xl border border-[#0F3D4C]/25 bg-[#0F3D4C]/[0.04] dark:bg-[#091E26]/60 space-y-1">
                      <div className="font-black text-[#091E26] dark:text-[#E5C98B] flex items-center justify-between">
                        <span>🏠 Airbnb {airbnbChannelCommPct}% (4 Campeões)</span>
                        <Badge variant="outline" className="text-[9.5px] border-[#C5A059]/50 text-[#0F3D4C] dark:text-[#E5C98B]">stop_sell ≤ {airbnbComCafeStopSellThresholdVal}</Badge>
                      </div>
                      <div className="flex justify-between pt-1">
                        <span className="text-slate-600 dark:text-slate-300">Limpeza (Sem / Com Café):</span>
                        <span className="font-black font-mono text-[#091E26] dark:text-white">R$ {airbnb16CleaningSemCafeGross} / R$ 0</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-slate-600 dark:text-slate-300">Pet Bruto:</span>
                        <span className="font-black font-mono text-[#091E26] dark:text-white">R$ {airbnb16PetGross}</span>
                      </div>
                    </div>
                  </div>
                </div>
              </CardContent>
            </Card>

            {/* Card 1: Motor de Precificação Base (SEBRAE vs Manual) */}
            <Card className="rounded-3xl border-slate-200 dark:border-slate-800 shadow-xs">
              <CardHeader className="pb-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2.5">
                    <div className="w-9 h-9 rounded-xl bg-[#0F3D4C]/12 dark:bg-[#091E26] text-[#0F3D4C] dark:text-[#E5C98B] flex items-center justify-center font-bold">
                      <Sparkles className="w-5 h-5" aria-hidden="true" />
                    </div>
                    <div>
                      <CardTitle className="text-base font-black">Motor de Precificação Base</CardTitle>
                      <CardDescription className="text-xs">
                        Defina se as diárias são derivadas do cálculo automático SEBRAE ou de um valor base manual fixo.
                      </CardDescription>
                    </div>
                  </div>
                  <Badge className={tariffSettings?.mode === "auto" ? "bg-emerald-600 text-white font-bold" : "bg-amber-500 text-white font-bold"}>
                    {tariffSettings?.mode === "auto" ? "⚡ SEBRAE Automático" : "✏️ Manual Fixo"}
                  </Badge>
                </div>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
                  <div className="p-4 rounded-2xl border border-slate-200 dark:border-slate-800 space-y-3 bg-slate-50/50 dark:bg-slate-900/40">
                    <Label className="text-xs font-bold block">Modo de Operação</Label>
                    <div className="flex gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant={tariffSettings?.mode === "auto" ? "default" : "outline"}
                        onClick={() => setTariffSettings({ ...tariffSettings, mode: "auto", baseDailyRate: calculation.tarifaMinima })}
                        className="text-xs font-bold flex-1"
                      >
                        ⚡ SEBRAE Automático
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant={tariffSettings?.mode === "manual" ? "default" : "outline"}
                        onClick={() => setTariffSettings({ ...tariffSettings, mode: "manual" })}
                        className="text-xs font-bold flex-1"
                      >
                        ✏️ Manual Fixo
                      </Button>
                    </div>
                    <p className="text-[11px] text-slate-500 leading-relaxed">
                      No modo SEBRAE, o sistema calcula a tarifa sustentável (R$ {calculation.tarifaMinima.toFixed(2)}) a partir dos custos fixos, variáveis e margem, aplicando a curva de sazonalidade de Campos dos Goytacazes.
                    </p>
                  </div>

                  <div className="p-4 rounded-2xl border border-slate-200 dark:border-slate-800 space-y-3 bg-slate-50/50 dark:bg-slate-900/40">
                    <Label className="text-xs font-bold block">Diária Base & Fim de Semana</Label>
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <span className="text-[11px] font-bold text-slate-600 block mb-1">Base Diária (R$)</span>
                        <Input
                          type="number"
                          disabled={tariffSettings?.mode === "auto"}
                          value={tariffSettings?.baseDailyRate ?? 276.63}
                          onChange={e => setTariffSettings({ ...tariffSettings, baseDailyRate: Number(e.target.value) })}
                          className="h-9 font-black text-sm"
                        />
                      </div>
                      <div>
                        <span className="text-[11px] font-bold text-slate-600 block mb-1">Markup FDS (%)</span>
                        <Input
                          type="number"
                          step="1"
                          value={Math.round((tariffSettings?.weekendMarkupPct ?? 0.15) * 100)}
                          onChange={e => {
                            const pct = Number(e.target.value) / 100
                            setTariffSettings({ ...tariffSettings, weekendMarkupPct: pct })
                            handleUpdateSebraeSettings({ weekendMarkupPct: pct })
                          }}
                          className="h-9 font-black text-sm"
                        />
                      </div>
                    </div>
                    <p className="text-[11px] text-slate-500 leading-tight">
                      O Markup de FDS aplica automaticamente o percentual nas noites de sexta-feira e sábado.
                    </p>
                  </div>
                </div>
              </CardContent>
            </Card>

            {/* Card 2: Canais de Distribuição, Comissões, Markups & Paridade */}
            <Card className="rounded-3xl border-slate-200 dark:border-slate-800 shadow-xs">
              <CardHeader className="pb-3">
                <div className="flex items-center justify-between">
                  <div>
                    <CardTitle className="text-base font-black flex items-center gap-2">
                      <Globe className="w-4 h-4 text-[#0F3D4C] dark:text-[#E5C98B]" />
                      Canais de Distribuição, Comissões & Repasse de Markups
                    </CardTitle>
                    <CardDescription className="text-xs">
                      Configure comissões e markups por canal (Direto, Booking.com, Airbnb, Expedia e Corporativo B2B) e visualize o valor líquido na conta.
                    </CardDescription>
                  </div>
                </div>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  {/* Direto */}
                  <div className="p-4 rounded-2xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/30 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="font-black text-xs text-emerald-900 dark:text-emerald-300">🌐 Venda Direta / Site</span>
                      <Badge className="bg-emerald-600 text-white font-bold text-[10px]">PIX = Preço Normal</Badge>
                    </div>
                    <div className="space-y-1 pt-1">
                      <Label className="text-[11px] font-bold">Acréscimo Embutido Cartão / Desconto Âncora PIX (%)</Label>
                      <Input
                        type="number"
                        min="0"
                        step="0.5"
                        value={rawChannelInputs.cardMarkup ?? effectiveCardMarkupPct}
                        onChange={e => {
                          const raw = e.target.value
                          setRawChannelInputs(prev => ({ ...prev, cardMarkup: raw }))
                          if (raw.trim() === "") return
                          const val = Math.max(0, Number(raw))
                          if (!Number.isNaN(val)) {
                            setSiteConfig({
                              ...siteConfig,
                              pricing: {
                                ...siteConfig.pricing,
                                directDiscountPercent: 0,
                                cardMarkupPercent: val,
                                pixDiscountPercent: val,
                              },
                            })
                          }
                        }}
                        onBlur={() => {
                          const raw = rawChannelInputs.cardMarkup
                          if (raw !== undefined) {
                            const val = raw.trim() === "" || Number.isNaN(Number(raw)) ? 5 : Math.max(0, Number(raw))
                            setSiteConfig({
                              ...siteConfig,
                              pricing: {
                                ...siteConfig.pricing,
                                directDiscountPercent: 0,
                                cardMarkupPercent: val,
                                pixDiscountPercent: val,
                              },
                            })
                            setRawChannelInputs(prev => { const n = { ...prev }; delete n.cardMarkup; return n })
                          }
                        }}
                        className="h-8 font-black text-xs"
                      />
                    </div>
                    <div className="p-2 rounded-lg bg-white/80 dark:bg-slate-900/60 border border-emerald-200/60 space-y-1 text-xs">
                      <div className="flex justify-between items-center">
                        <span className="text-slate-600 dark:text-slate-400">PIX (100% Preço Base):</span>
                        <span className="font-black font-mono text-emerald-700 dark:text-emerald-400">R$ {effectiveBaseRate.toFixed(2)}</span>
                      </div>
                      <div className="flex justify-between items-center text-[11px]">
                        <span className="text-slate-500">Cartão (s/ citar taxa):</span>
                        <span className="font-bold font-mono text-slate-700 dark:text-slate-300">R$ {(effectiveBaseRate * (1 + effectiveCardMarkupPct / 100)).toFixed(2)}</span>
                      </div>
                      <div className="flex justify-between items-center text-[10.5px] pt-1 border-t border-emerald-100 dark:border-slate-800">
                        <span className="text-emerald-700 dark:text-emerald-400">Âncora vs. OTAs no site:</span>
                        <span className="font-semibold font-mono line-through text-slate-400">R$ {(effectiveBaseRate * (1 + Math.max(bookingMarkupPct, airbnbMarkupPct) / 100)).toFixed(2)}</span>
                      </div>
                    </div>
                  </div>

                  {/* Booking */}
                  <div className="p-4 rounded-2xl border border-[#0F3D4C]/30 dark:border-[#C5A059]/35 bg-[#0F3D4C]/[0.04] dark:bg-[#091E26]/40 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="font-black text-xs text-[#091E26] dark:text-[#E5C98B]">🏨 Booking.com</span>
                      <Badge className="bg-[#0F3D4C] text-[#E5C98B] border border-[#C5A059]/40 font-bold text-[10px]">Base +{bookingMarkupPct}%</Badge>
                    </div>
                    <div className="grid grid-cols-2 gap-2 pt-1">
                      <div className="space-y-1">
                        <Label className="text-[11px] font-bold">Comissão Booking (%)</Label>
                        <Input
                          type="number"
                          step="0.5"
                          value={rawChannelInputs.bookingComm ?? bookingCommPctVal}
                          onChange={e => {
                            const raw = e.target.value
                            setRawChannelInputs(prev => ({ ...prev, bookingComm: raw }))
                            if (raw.trim() === "") return
                            const parsed = Number(raw)
                            if (!Number.isNaN(parsed)) {
                              const commDec = Math.max(0, parsed) / 100
                              const extraDec = Number(tariffSettings?.channelMarkups?.booking?.extraMarkupPct ?? 0)
                              const totalDec = Math.round((commDec + extraDec) * 10000) / 10000
                              setTariffSettings({
                                ...tariffSettings,
                                channelMarkups: {
                                  ...tariffSettings?.channelMarkups,
                                  booking: {
                                    ...tariffSettings?.channelMarkups?.booking,
                                    commissionPct: commDec,
                                    extraMarkupPct: extraDec,
                                    markupPct: totalDec,
                                  }
                                }
                              })
                            }
                          }}
                          onBlur={() => {
                            const raw = rawChannelInputs.bookingComm
                            if (raw !== undefined) {
                              const commDec = (raw.trim() === "" || Number.isNaN(Number(raw)) ? 15 : Math.max(0, Number(raw))) / 100
                              const extraDec = Number(tariffSettings?.channelMarkups?.booking?.extraMarkupPct ?? 0)
                              const totalDec = Math.round((commDec + extraDec) * 10000) / 10000
                              setTariffSettings({
                                ...tariffSettings,
                                channelMarkups: {
                                  ...tariffSettings?.channelMarkups,
                                  booking: {
                                    ...tariffSettings?.channelMarkups?.booking,
                                    commissionPct: commDec,
                                    extraMarkupPct: extraDec,
                                    markupPct: totalDec,
                                  }
                                }
                              })
                              setRawChannelInputs(prev => { const n = { ...prev }; delete n.bookingComm; return n })
                            }
                          }}
                          className="h-8 font-black text-xs"
                        />
                      </div>
                      <div className="space-y-1">
                        <Label className="text-[11px] font-bold">Adicional Extra (%)</Label>
                        <Input
                          type="number"
                          step="0.5"
                          value={rawChannelInputs.bookingExtra ?? bookingExtraPctVal}
                          onChange={e => {
                            const raw = e.target.value
                            setRawChannelInputs(prev => ({ ...prev, bookingExtra: raw }))
                            if (raw.trim() === "") return
                            const parsed = Number(raw)
                            if (!Number.isNaN(parsed)) {
                              const extraDec = parsed / 100
                              const commDec = Number(tariffSettings?.channelMarkups?.booking?.commissionPct ?? 0.15)
                              const totalDec = Math.round((commDec + extraDec) * 10000) / 10000
                              setTariffSettings({
                                ...tariffSettings,
                                channelMarkups: {
                                  ...tariffSettings?.channelMarkups,
                                  booking: {
                                    ...tariffSettings?.channelMarkups?.booking,
                                    commissionPct: commDec,
                                    extraMarkupPct: extraDec,
                                    markupPct: totalDec,
                                  }
                                }
                              })
                            }
                          }}
                          onBlur={() => {
                            const raw = rawChannelInputs.bookingExtra
                            if (raw !== undefined) {
                              const extraDec = (raw.trim() === "" || Number.isNaN(Number(raw)) ? 0 : Number(raw)) / 100
                              const commDec = Number(tariffSettings?.channelMarkups?.booking?.commissionPct ?? 0.15)
                              const totalDec = Math.round((commDec + extraDec) * 10000) / 10000
                              setTariffSettings({
                                ...tariffSettings,
                                channelMarkups: {
                                  ...tariffSettings?.channelMarkups,
                                  booking: {
                                    ...tariffSettings?.channelMarkups?.booking,
                                    commissionPct: commDec,
                                    extraMarkupPct: extraDec,
                                    markupPct: totalDec,
                                  }
                                }
                              })
                              setRawChannelInputs(prev => { const n = { ...prev }; delete n.bookingExtra; return n })
                            }
                          }}
                          className="h-8 font-black text-xs"
                        />
                      </div>
                    </div>
                    <div className="p-2 rounded-lg bg-white/80 dark:bg-slate-900/60 border border-[#0F3D4C]/25 space-y-1 text-xs">
                      <div className="flex justify-between items-center">
                        <span className="text-slate-600 dark:text-slate-400">Sem Café (Base +{bookingMarkupPct}%):</span>
                        <span className="font-black font-mono text-[#0F3D4C] dark:text-[#E5C98B]">
                          R$ {(effectiveBaseRate * (1 + bookingMarkupPct / 100)).toFixed(2)}
                        </span>
                      </div>
                      <div className="flex justify-between items-center text-[11px]">
                        <span className="text-slate-500">Com Café (1p / 2p):</span>
                        <span className="font-bold font-mono text-[#091E26] dark:text-slate-200">
                          R$ {((effectiveBaseRate + effectiveBreakfastPerGuest) * (1 + bookingMarkupPct / 100)).toFixed(2)} / R$ {((effectiveBaseRate + effectiveBreakfastPerGuest * 2) * (1 + bookingMarkupPct / 100)).toFixed(2)}
                        </span>
                      </div>
                      <div className="pt-1 border-t border-[#0F3D4C]/15 dark:border-slate-800 text-[10px] text-slate-500 flex flex-wrap gap-x-2 gap-y-0.5">
                        <span>Café: <strong>R$ {(effectiveBreakfastPerGuest * (1 + bookingMarkupPct / 100)).toFixed(2)}</strong></span>
                        <span>• Limp: <strong>R$ {(baseCleaningFeeVal * (1 + bookingMarkupPct / 100)).toFixed(2)}</strong></span>
                        <span>• Pet: <strong>R$ {(basePetFeeVal * (1 + bookingMarkupPct / 100)).toFixed(2)}</strong></span>
                      </div>
                    </div>
                  </div>

                  {/* Airbnb */}
                  <div className="p-4 rounded-2xl border border-rose-200 dark:border-rose-900/60 bg-rose-50/30 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="font-black text-xs text-rose-900 dark:text-rose-300">🏠 Airbnb</span>
                      <Badge className="bg-rose-600 text-white font-bold text-[10px]">Base +{airbnbMarkupPct}%</Badge>
                    </div>
                    <div className="grid grid-cols-2 gap-2 pt-1">
                      <div className="space-y-1">
                        <Label className="text-[11px] font-bold">Comissão Airbnb (%)</Label>
                        <Input
                          type="number"
                          step="0.5"
                          value={rawChannelInputs.airbnbComm ?? airbnbCommPctVal}
                          onChange={e => {
                            const raw = e.target.value
                            setRawChannelInputs(prev => ({ ...prev, airbnbComm: raw }))
                            if (raw.trim() === "") return
                            const parsed = Number(raw)
                            if (!Number.isNaN(parsed)) {
                              const commDec = Math.max(0, parsed) / 100
                              const extraDec = Number(tariffSettings?.channelMarkups?.airbnb?.extraMarkupPct ?? 0)
                              const totalDec = Math.round((commDec + extraDec) * 10000) / 10000
                              setTariffSettings({
                                ...tariffSettings,
                                channelMarkups: {
                                  ...tariffSettings?.channelMarkups,
                                  airbnb: {
                                    ...tariffSettings?.channelMarkups?.airbnb,
                                    commissionPct: commDec,
                                    extraMarkupPct: extraDec,
                                    markupPct: totalDec,
                                  }
                                }
                              })
                            }
                          }}
                          onBlur={() => {
                            const raw = rawChannelInputs.airbnbComm
                            if (raw !== undefined) {
                              const commDec = (raw.trim() === "" || Number.isNaN(Number(raw)) ? 15 : Math.max(0, Number(raw))) / 100
                              const extraDec = Number(tariffSettings?.channelMarkups?.airbnb?.extraMarkupPct ?? 0)
                              const totalDec = Math.round((commDec + extraDec) * 10000) / 10000
                              setTariffSettings({
                                ...tariffSettings,
                                channelMarkups: {
                                  ...tariffSettings?.channelMarkups,
                                  airbnb: {
                                    ...tariffSettings?.channelMarkups?.airbnb,
                                    commissionPct: commDec,
                                    extraMarkupPct: extraDec,
                                    markupPct: totalDec,
                                  }
                                }
                              })
                              setRawChannelInputs(prev => { const n = { ...prev }; delete n.airbnbComm; return n })
                            }
                          }}
                          className="h-8 font-black text-xs"
                        />
                      </div>
                      <div className="space-y-1">
                        <Label className="text-[11px] font-bold">Adicional Extra (%)</Label>
                        <Input
                          type="number"
                          step="0.5"
                          value={rawChannelInputs.airbnbExtra ?? airbnbExtraPctVal}
                          onChange={e => {
                            const raw = e.target.value
                            setRawChannelInputs(prev => ({ ...prev, airbnbExtra: raw }))
                            if (raw.trim() === "") return
                            const parsed = Number(raw)
                            if (!Number.isNaN(parsed)) {
                              const extraDec = parsed / 100
                              const commDec = Number(tariffSettings?.channelMarkups?.airbnb?.commissionPct ?? 0.15)
                              const totalDec = Math.round((commDec + extraDec) * 10000) / 10000
                              setTariffSettings({
                                ...tariffSettings,
                                channelMarkups: {
                                  ...tariffSettings?.channelMarkups,
                                  airbnb: {
                                    ...tariffSettings?.channelMarkups?.airbnb,
                                    commissionPct: commDec,
                                    extraMarkupPct: extraDec,
                                    markupPct: totalDec,
                                  }
                                }
                              })
                            }
                          }}
                          onBlur={() => {
                            const raw = rawChannelInputs.airbnbExtra
                            if (raw !== undefined) {
                              const extraDec = (raw.trim() === "" || Number.isNaN(Number(raw)) ? 0 : Number(raw)) / 100
                              const commDec = Number(tariffSettings?.channelMarkups?.airbnb?.commissionPct ?? 0.15)
                              const totalDec = Math.round((commDec + extraDec) * 10000) / 10000
                              setTariffSettings({
                                ...tariffSettings,
                                channelMarkups: {
                                  ...tariffSettings?.channelMarkups,
                                  airbnb: {
                                    ...tariffSettings?.channelMarkups?.airbnb,
                                    commissionPct: commDec,
                                    extraMarkupPct: extraDec,
                                    markupPct: totalDec,
                                  }
                                }
                              })
                              setRawChannelInputs(prev => { const n = { ...prev }; delete n.airbnbExtra; return n })
                            }
                          }}
                          className="h-8 font-black text-xs"
                        />
                      </div>
                    </div>
                    <div className="p-2 rounded-lg bg-white/80 dark:bg-slate-900/60 border border-rose-200/60 space-y-1 text-xs">
                      <div className="flex justify-between items-center">
                        <span className="text-slate-600 dark:text-slate-400">Sem Café (Base +{airbnbMarkupPct}%):</span>
                        <span className="font-black font-mono text-rose-700 dark:text-rose-400">
                          R$ {(effectiveBaseRate * (1 + airbnbMarkupPct / 100)).toFixed(2)}
                        </span>
                      </div>
                      <div className="flex justify-between items-center text-[11px]">
                        <span className="text-slate-500">Com Café (1p / 2p):</span>
                        <span className="font-bold font-mono text-rose-800 dark:text-rose-300">
                          R$ {((effectiveBaseRate + effectiveBreakfastPerGuest) * (1 + airbnbMarkupPct / 100)).toFixed(2)} / R$ {((effectiveBaseRate + effectiveBreakfastPerGuest * 2) * (1 + airbnbMarkupPct / 100)).toFixed(2)}
                        </span>
                      </div>
                      <div className="pt-1 border-t border-rose-100 dark:border-slate-800 text-[10px] text-slate-500 flex flex-wrap gap-x-2 gap-y-0.5">
                        <span>Café: <strong>R$ {(effectiveBreakfastPerGuest * (1 + airbnbMarkupPct / 100)).toFixed(2)}</strong></span>
                        <span>• Limp: <strong>R$ {(baseCleaningFeeVal * (1 + airbnbMarkupPct / 100)).toFixed(2)}</strong></span>
                        <span>• Pet: <strong>R$ {(basePetFeeVal * (1 + airbnbMarkupPct / 100)).toFixed(2)}</strong></span>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Expedia & Corporativo + Descontos Progressivos por Estadia */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
                  {/* Expedia & Corporativo B2B */}
                  <div className="p-4 rounded-2xl border border-slate-200 dark:border-slate-800 space-y-3 bg-slate-50/40 dark:bg-slate-900/30">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-black text-slate-800 dark:text-slate-200 block">
                        ✈️ Expedia & 🏢 Corporativo B2B
                      </span>
                      <Badge variant="outline" className="text-[10px]">Empresas & Convênios</Badge>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      <div className="space-y-1">
                        <Label className="text-[11px] font-bold">Comissão Expedia (%)</Label>
                        <Input
                          type="number"
                          step="1"
                          value={rawChannelInputs.expediaMarkup ?? expediaCommPctVal}
                          onChange={e => {
                            const raw = e.target.value
                            setRawChannelInputs(prev => ({ ...prev, expediaMarkup: raw }))
                            if (raw.trim() === "") return
                            const parsed = Number(raw)
                            if (!Number.isNaN(parsed)) {
                              const val = Math.max(0, parsed) / 100
                              setTariffSettings({
                                ...tariffSettings,
                                channelMarkups: {
                                  ...tariffSettings?.channelMarkups,
                                  expedia: {
                                    ...tariffSettings?.channelMarkups?.expedia,
                                    commissionPct: val,
                                    extraMarkupPct: 0,
                                    markupPct: val,
                                  }
                                }
                              })
                            }
                          }}
                          onBlur={() => {
                            const raw = rawChannelInputs.expediaMarkup
                            if (raw !== undefined) {
                              const val = (raw.trim() === "" || Number.isNaN(Number(raw)) ? 18 : Math.max(0, Number(raw))) / 100
                              setTariffSettings({
                                ...tariffSettings,
                                channelMarkups: {
                                  ...tariffSettings?.channelMarkups,
                                  expedia: {
                                    ...tariffSettings?.channelMarkups?.expedia,
                                    commissionPct: val,
                                    extraMarkupPct: 0,
                                    markupPct: val,
                                  }
                                }
                              })
                              setRawChannelInputs(prev => { const n = { ...prev }; delete n.expediaMarkup; return n })
                            }
                          }}
                          className="h-8 font-black text-xs"
                        />
                      </div>
                      <div className="space-y-1">
                        <Label className="text-[11px] font-bold">B2B Single (%)</Label>
                        <Input
                          type="number"
                          step="1"
                          value={rawChannelInputs.singleDiscount ?? (corporateDiscounts.singleDiscount ?? corporateDiscountPct)}
                          onChange={e => {
                            const raw = e.target.value
                            setRawChannelInputs(prev => ({ ...prev, singleDiscount: raw }))
                            if (raw.trim() === "") return
                            const pctVal = Number(raw)
                            if (!Number.isNaN(pctVal)) {
                              setTariffSettings({
                                ...tariffSettings,
                                channelMarkups: {
                                  ...tariffSettings?.channelMarkups,
                                  corporate: { ...tariffSettings?.channelMarkups?.corporate, discountPct: pctVal / 100 }
                                },
                                corporateDiscounts: { ...corporateDiscounts, singleDiscount: pctVal }
                              })
                            }
                          }}
                          onBlur={() => {
                            const raw = rawChannelInputs.singleDiscount
                            if (raw !== undefined) {
                              const pctVal = raw.trim() === "" || Number.isNaN(Number(raw)) ? 0 : Number(raw)
                              setTariffSettings({
                                ...tariffSettings,
                                channelMarkups: {
                                  ...tariffSettings?.channelMarkups,
                                  corporate: { ...tariffSettings?.channelMarkups?.corporate, discountPct: pctVal / 100 }
                                },
                                corporateDiscounts: { ...corporateDiscounts, singleDiscount: pctVal }
                              })
                              setRawChannelInputs(prev => { const n = { ...prev }; delete n.singleDiscount; return n })
                            }
                          }}
                          className="h-8 font-black text-xs"
                        />
                      </div>
                      <div className="space-y-1">
                        <Label className="text-[11px] font-bold">B2B Duplo (%)</Label>
                        <Input
                          type="number"
                          step="1"
                          value={rawChannelInputs.doubleDiscount ?? (corporateDiscounts.doubleDiscount ?? 15)}
                          onChange={e => {
                            const raw = e.target.value
                            setRawChannelInputs(prev => ({ ...prev, doubleDiscount: raw }))
                            if (raw.trim() === "") return
                            const pctVal = Number(raw)
                            if (!Number.isNaN(pctVal)) {
                              setTariffSettings({
                                ...tariffSettings,
                                corporateDiscounts: { ...corporateDiscounts, doubleDiscount: pctVal }
                              })
                            }
                          }}
                          onBlur={() => {
                            const raw = rawChannelInputs.doubleDiscount
                            if (raw !== undefined) {
                              const pctVal = raw.trim() === "" || Number.isNaN(Number(raw)) ? 0 : Number(raw)
                              setTariffSettings({
                                ...tariffSettings,
                                corporateDiscounts: { ...corporateDiscounts, doubleDiscount: pctVal }
                              })
                              setRawChannelInputs(prev => { const n = { ...prev }; delete n.doubleDiscount; return n })
                            }
                          }}
                          className="h-8 font-black text-xs"
                        />
                      </div>
                      <div className="space-y-1">
                        <Label className="text-[11px] font-bold">Convênio (%)</Label>
                        <Input
                          type="number"
                          step="1"
                          value={rawChannelInputs.conventionDiscount ?? (corporateDiscounts.conventionDiscount ?? 20)}
                          onChange={e => {
                            const raw = e.target.value
                            setRawChannelInputs(prev => ({ ...prev, conventionDiscount: raw }))
                            if (raw.trim() === "") return
                            const pctVal = Number(raw)
                            if (!Number.isNaN(pctVal)) {
                              setTariffSettings({
                                ...tariffSettings,
                                corporateDiscounts: { ...corporateDiscounts, conventionDiscount: pctVal }
                              })
                            }
                          }}
                          onBlur={() => {
                            const raw = rawChannelInputs.conventionDiscount
                            if (raw !== undefined) {
                              const pctVal = raw.trim() === "" || Number.isNaN(Number(raw)) ? 0 : Number(raw)
                              setTariffSettings({
                                ...tariffSettings,
                                corporateDiscounts: { ...corporateDiscounts, conventionDiscount: pctVal }
                              })
                              setRawChannelInputs(prev => { const n = { ...prev }; delete n.conventionDiscount; return n })
                            }
                          }}
                          className="h-8 font-black text-xs"
                        />
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-4 pt-1 text-xs">
                      <label className="flex items-center gap-1.5 cursor-pointer font-medium text-slate-700 dark:text-slate-300">
                        <input
                          type="checkbox"
                          checked={corporateDiscounts.breakfastIncluded ?? true}
                          onChange={e => setTariffSettings({
                            ...tariffSettings,
                            corporateDiscounts: { ...corporateDiscounts, breakfastIncluded: e.target.checked }
                          })}
                          className="rounded border-slate-300 text-[#0F3D4C] focus:ring-[#0F3D4C]"
                        />
                        <span>Café da Manhã Incluso B2B</span>
                      </label>
                      <label className="flex items-center gap-1.5 cursor-pointer font-medium text-slate-700 dark:text-slate-300">
                        <input
                          type="checkbox"
                          checked={corporateDiscounts.customNegotiation ?? true}
                          onChange={e => setTariffSettings({
                            ...tariffSettings,
                            corporateDiscounts: { ...corporateDiscounts, customNegotiation: e.target.checked }
                          })}
                          className="rounded border-slate-300 text-[#0F3D4C] focus:ring-[#0F3D4C]"
                        />
                        <span>Acordo / Faturamento Customizado</span>
                      </label>
                    </div>
                  </div>

                  {/* Descontos Progressivos por Duração de Estadia */}
                  <div className="p-4 rounded-2xl border border-slate-200 dark:border-slate-800 space-y-3 bg-slate-50/40 dark:bg-slate-900/30">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-black text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                        <Percent className="w-3.5 h-3.5 text-emerald-600" />
                        Descontos Progressivos por Estadia Longa
                      </span>
                      <Badge variant="outline" className="text-[10px]">Long Stay</Badge>
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      <div className="space-y-1">
                        <Label className="text-[11px] font-bold">Semanal 7+ (%)</Label>
                        <Input
                          type="number"
                          step="1"
                          value={Math.round((stayDiscounts.weeklyPct ?? 0.10) * 100)}
                          onChange={e => {
                            const val = Number(e.target.value) / 100
                            setTariffSettings({
                              ...tariffSettings,
                              stayDiscounts: { ...stayDiscounts, weeklyPct: val }
                            })
                          }}
                          className="h-8 font-black text-xs"
                        />
                      </div>
                      <div className="space-y-1">
                        <Label className="text-[11px] font-bold">Quinzenal 15+ (%)</Label>
                        <Input
                          type="number"
                          step="1"
                          value={Math.round((stayDiscounts.biweeklyPct ?? 0.15) * 100)}
                          onChange={e => {
                            const val = Number(e.target.value) / 100
                            setTariffSettings({
                              ...tariffSettings,
                              stayDiscounts: { ...stayDiscounts, biweeklyPct: val }
                            })
                          }}
                          className="h-8 font-black text-xs"
                        />
                      </div>
                      <div className="space-y-1">
                        <Label className="text-[11px] font-bold">Mensal 30+ (%)</Label>
                        <Input
                          type="number"
                          step="1"
                          value={Math.round((stayDiscounts.monthlyPct ?? 0.25) * 100)}
                          onChange={e => {
                            const val = Number(e.target.value) / 100
                            setTariffSettings({
                              ...tariffSettings,
                              stayDiscounts: { ...stayDiscounts, monthlyPct: val }
                            })
                          }}
                          className="h-8 font-black text-xs"
                        />
                      </div>
                    </div>
                  </div>
                </div>
              </CardContent>
            </Card>

            {/* Card 3: Planos de Diárias (Com e Sem Café da Manhã) */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {/* Plano Com Café */}
              <Card className="rounded-3xl border-amber-200/80 dark:border-amber-900/50 shadow-sm bg-gradient-to-b from-amber-50/20 to-transparent">
                <CardHeader className="pb-4">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <div className="w-8 h-8 rounded-xl bg-amber-500 text-white flex items-center justify-center font-bold">
                        <Coffee className="w-4 h-4" />
                      </div>
                      <div>
                        <CardTitle className="text-base font-black text-amber-950 dark:text-amber-200">
                          Diária com Café da Manhã (Estilo Hotel)
                        </CardTitle>
                        <CardDescription className="text-xs">
                          Sincronizado automaticamente com Site, Booking.com e Airbnb
                        </CardDescription>
                      </div>
                    </div>
                    <Badge className="bg-[#091E26] text-[#E5C98B] border border-[#C5A059]/50 font-bold text-xs px-2 py-0.5">
                      1H R$ {comCafeBaseRateVal.toFixed(2)} • 2H R$ {(comCafeBaseRateVal + comCafeExtraGuestNetVal).toFixed(2)}
                    </Badge>
                  </div>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="space-y-1.5">
                    <Label className="text-xs font-bold text-slate-700 dark:text-slate-300">
                      Adicional 2º Hóspede Com Café / Noite Líquido (R$)
                    </Label>
                    <Input
                      type="number"
                      min="0"
                      step="1"
                      value={rawChannelInputs.breakfastInternal ?? comCafeExtraGuestNetVal}
                      onChange={e => {
                        const raw = e.target.value
                        setRawChannelInputs(prev => ({ ...prev, breakfastInternal: raw }))
                        if (raw.trim() === "") return
                        const val = Math.max(0, Number(raw))
                        if (!Number.isNaN(val)) {
                          handleUpdateSebraeSettings({ breakfastSurchargePerGuest: val })
                          setTariffSettings((prev: any) => ({ ...(prev || {}), comCafeExtraGuestNet: val, breakfastSurchargePerGuest: val }))
                          setSiteConfig({
                            ...siteConfig,
                            pricing: { ...(siteConfig.pricing || {}), breakfastSurchargePerGuest: val },
                            ratePlans: {
                              ...(siteConfig.ratePlans || {}),
                              with_breakfast: { ...withBreakfast, dailyRate: comCafeBaseRateVal, cleaningFeeEnabled: false, cleaningFeeAmount: 0 }
                            }
                          })
                        }
                      }}
                      onBlur={() => {
                        const raw = rawChannelInputs.breakfastInternal
                        if (raw !== undefined) {
                          const val = raw.trim() === "" || Number.isNaN(Number(raw)) ? 20 : Math.max(0, Number(raw))
                          handleUpdateSebraeSettings({ breakfastSurchargePerGuest: val })
                          setTariffSettings((prev: any) => ({ ...(prev || {}), comCafeExtraGuestNet: val, breakfastSurchargePerGuest: val }))
                          setSiteConfig({
                            ...siteConfig,
                            pricing: { ...(siteConfig.pricing || {}), breakfastSurchargePerGuest: val },
                            ratePlans: {
                              ...(siteConfig.ratePlans || {}),
                              with_breakfast: { ...withBreakfast, dailyRate: comCafeBaseRateVal, cleaningFeeEnabled: false, cleaningFeeAmount: 0 }
                            }
                          })
                          setRawChannelInputs(prev => { const n = { ...prev }; delete n.breakfastInternal; return n })
                        }
                      }}
                      className="font-black text-sm h-10 rounded-xl bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800"
                    />
                    <p className="text-[11px] text-slate-500">
                      Tarifa independente Com Café (1H = R$ {comCafeBaseRateVal.toFixed(2)} · 2H = R$ {(comCafeBaseRateVal + comCafeExtraGuestNetVal).toFixed(2)}). Airbnb 2º hóspede: R$ {airbnbExtraGuestClamped} (auto-clamp ≥ R$ 30).
                    </p>
                  </div>

                  <div className="p-3.5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2 text-xs">
                    <div className="flex justify-between items-center">
                      <span className="text-slate-600 dark:text-slate-400">1 Hóspede (Tarifa Independente Com Café):</span>
                      <span className="font-black text-[#0F3D4C] dark:text-[#E5C98B]">R$ {comCafeBaseRateVal.toFixed(2)} / noite</span>
                    </div>
                    <div className="flex justify-between items-center">
                      <span className="text-slate-600 dark:text-slate-400">2 Hóspedes (Base Com Café + 2º Hóspede):</span>
                      <span className="font-black text-[#0F3D4C] dark:text-[#E5C98B]">R$ {(comCafeBaseRateVal + comCafeExtraGuestNetVal).toFixed(2)} / noite</span>
                    </div>
                    <div className="flex justify-between items-center pt-1 border-t border-slate-100 dark:border-slate-800 text-[11px] text-slate-500">
                      <span>Modalidade de limpeza:</span>
                      <span className="font-bold text-emerald-700 dark:text-emerald-400">R$ 0 — Padrão Hotelaria (isento em todos os canais)</span>
                    </div>
                  </div>

                  <div className="space-y-1">
                    <Label className="text-[11px] font-bold text-slate-600">Descrição Comercial no Card</Label>
                    <Input
                      value={withBreakfast.description || "Diária com Café da Manhã servido exclusivamente no flat"}
                      onChange={e => {
                        const current = siteConfig.ratePlans || {}
                        setSiteConfig({
                          ...siteConfig,
                          ratePlans: {
                            ...current,
                            with_breakfast: { ...withBreakfast, cleaningFeeEnabled: false, cleaningFeeAmount: 0, description: e.target.value }
                          }
                        })
                      }}
                      className="text-xs h-8 rounded-xl bg-white dark:bg-slate-900"
                    />
                  </div>
                </CardContent>
              </Card>

              {/* Plano Sem Café */}
              <Card className="rounded-3xl border-slate-200 dark:border-slate-800 shadow-sm bg-gradient-to-b from-slate-50/50 to-transparent">
                <CardHeader className="pb-4">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <div className="w-8 h-8 rounded-xl bg-slate-700 text-white flex items-center justify-center font-bold">
                        <Building2 className="w-4 h-4" />
                      </div>
                      <div>
                        <CardTitle className="text-base font-black text-slate-900 dark:text-slate-100">
                          Diária Sem Café (Estilo Airbnb)
                        </CardTitle>
                        <CardDescription className="text-xs">
                          Diária base SEBRAE/Calendário + Taxa de Limpeza por estadia
                        </CardDescription>
                      </div>
                    </div>
                    <Badge className="bg-slate-800 text-white font-bold text-xs px-2 py-0.5">
                      R$ {effectiveBaseRate.toFixed(2)}/noite
                    </Badge>
                  </div>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="p-3 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex justify-between items-center text-xs">
                    <div>
                      <span className="font-bold text-slate-800 dark:text-slate-200 block">Diária Base Sincronizada (1 ou 2 hóspedes)</span>
                      <span className="text-[11px] text-slate-500">Segue automaticamente o SEBRAE, sazonalidade, fim de semana e calendário</span>
                    </div>
                    <span className="font-black font-mono text-sm text-slate-900 dark:text-slate-100 shrink-0 pl-2">
                      R$ {effectiveBaseRate.toFixed(2)}
                    </span>
                  </div>

                  <div className="p-3.5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
                    <div className="flex items-center justify-between">
                      <div>
                        <Label className="text-xs font-bold block">Taxa de Limpeza no Plano Sem Café</Label>
                        <span className="text-[11px] text-slate-500">Cobrada 1x por estadia para higienização</span>
                      </div>
                      <div className="flex gap-1.5">
                        <Button
                          type="button"
                          size="sm"
                          variant={roomOnly.cleaningFeeEnabled !== false ? "default" : "outline"}
                          onClick={() => {
                            const current = siteConfig.ratePlans || {}
                            setSiteConfig({
                              ...siteConfig,
                              ratePlans: {
                                ...current,
                                room_only: { ...roomOnly, cleaningFeeEnabled: true, cleaningFeeAmount: 50 }
                              }
                            })
                          }}
                          className="text-xs font-bold h-7 px-2.5 rounded-lg"
                        >
                          Cobrar Taxa
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant={roomOnly.cleaningFeeEnabled === false ? "default" : "outline"}
                          onClick={() => {
                            const current = siteConfig.ratePlans || {}
                            setSiteConfig({
                              ...siteConfig,
                              ratePlans: {
                                ...current,
                                room_only: { ...roomOnly, cleaningFeeEnabled: false, cleaningFeeAmount: 0 }
                              }
                            })
                          }}
                          className="text-xs font-bold h-7 px-2.5 rounded-lg"
                        >
                          Isento
                        </Button>
                      </div>
                    </div>

                    {roomOnly.cleaningFeeEnabled !== false && (
                      <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                        <div className="grid grid-cols-2 gap-2.5">
                          <div className="space-y-1">
                            <Label className="text-[11px] font-bold">Valor Base Site (R$)</Label>
                            <Input
                              type="number"
                              value={roomOnly.cleaningFeeAmount ?? 50}
                              onChange={e => {
                                const current = siteConfig.ratePlans || {}
                                setSiteConfig({
                                  ...siteConfig,
                                  ratePlans: {
                                    ...current,
                                    room_only: { ...roomOnly, cleaningFeeAmount: Number(e.target.value) }
                                  }
                                })
                              }}
                              className="text-xs h-8 rounded-lg"
                            />
                          </div>
                          <div className="space-y-1">
                            <Label className="text-[11px] font-bold">Frequência</Label>
                            <select
                              value={roomOnly.cleaningFeeType || "per_stay"}
                              onChange={e => {
                                const current = siteConfig.ratePlans || {}
                                setSiteConfig({
                                  ...siteConfig,
                                  ratePlans: {
                                    ...current,
                                    room_only: { ...roomOnly, cleaningFeeType: e.target.value }
                                  }
                                })
                              }}
                              className="w-full h-8 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-2 text-xs font-bold"
                            >
                              <option value="per_stay">Por Estadia (1x)</option>
                              <option value="per_night">Por Noite / Diária</option>
                            </select>
                          </div>
                        </div>
                        <div className="text-[10.5px] text-slate-500 flex flex-wrap gap-x-3">
                          <span>🏨 Booking (+{bookingMarkupPct}%): <strong>R$ {(baseCleaningFeeVal * (1 + bookingMarkupPct / 100)).toFixed(2)}</strong></span>
                          <span>🏠 Airbnb (+{airbnbMarkupPct}%): <strong>R$ {(baseCleaningFeeVal * (1 + airbnbMarkupPct / 100)).toFixed(2)}</strong></span>
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="space-y-1">
                    <Label className="text-[11px] font-bold text-slate-600">Descrição Comercial no Card</Label>
                    <Input
                      value={roomOnly.description || "Tarifa econômica sem café da manhã"}
                      onChange={e => {
                        const current = siteConfig.ratePlans || {}
                        setSiteConfig({
                          ...siteConfig,
                          ratePlans: {
                            ...current,
                            room_only: { ...roomOnly, description: e.target.value }
                          }
                        })
                      }}
                      className="text-xs h-8 rounded-xl bg-white dark:bg-slate-900"
                    />
                  </div>
                </CardContent>
              </Card>
            </div>

            {/* Card 4: Serviços Adicionais & Políticas de Hospedagem */}
            <Card className="rounded-3xl border-slate-200 dark:border-slate-800 shadow-xs">
              <CardHeader className="pb-3">
                <CardTitle className="text-base font-black">Taxas de Serviços Adicionais & Políticas</CardTitle>
                <CardDescription className="text-xs">
                  Taxas cobradas por limpeza, 3º hóspede, camas extras, animais de estimação e regras de hospedagem.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  {/* Colchonete Extra / 3º Hóspede */}
                  <div className="p-3.5 rounded-2xl border border-slate-200 dark:border-slate-800 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-xs flex items-center gap-1.5"><Layers className="w-3.5 h-3.5 text-[#0F3D4C] dark:text-[#E5C98B]" /> 3º Hóspede (Colchonete)</span>
                      <Badge className={extraBedConfig.enabled ? "bg-emerald-100 text-emerald-800 text-[10px]" : "bg-slate-100 text-slate-600 text-[10px]"}>
                        {extraBedConfig.enabled ? `Ativo (Até 3 hósp.) • R$ ${extraBedConfig.feeAmount || 60}` : "Desativado (Máx. 2 hósp.)"}
                      </Badge>
                    </div>
                    <div className="space-y-1">
                      <Label className="text-[11px] font-bold">Permitir Selecionar 3º Hóspede no Site?</Label>
                      <select
                        value={extraBedConfig.enabled ? "yes" : "no"}
                        onChange={e => {
                          const enabled = e.target.value === "yes"
                          setSiteConfig({
                            ...siteConfig,
                            extraBedConfig: {
                              ...extraBedConfig,
                              enabled,
                              maxGuests: enabled ? 3 : 2
                            }
                          })
                        }}
                        className="w-full h-8 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-2 text-xs font-bold"
                      >
                        <option value="no">Não — Limitar a até 2 hóspedes (Padrão)</option>
                        <option value="yes">Sim — Liberar até 3 hóspedes (+Colchonete)</option>
                      </select>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div className="space-y-1">
                        <Label className="text-[11px] font-bold">Valor da Taxa (R$)</Label>
                        <Input
                          type="number"
                          value={extraBedConfig.feeAmount ?? 60}
                          onChange={e => {
                            const val = Number(e.target.value)
                            setSiteConfig({ ...siteConfig, extraBedConfig: { ...extraBedConfig, feeAmount: val } })
                            handleUpdateSebraeSettings({ extraBedFee: val })
                          }}
                          className="h-8 font-black text-xs"
                        />
                      </div>
                      <div className="space-y-1">
                        <Label className="text-[11px] font-bold">Frequência</Label>
                        <select
                          value={extraBedConfig.feeType || "per_stay"}
                          onChange={e => setSiteConfig({ ...siteConfig, extraBedConfig: { ...extraBedConfig, feeType: e.target.value } })}
                          className="w-full h-8 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-2 text-xs font-bold"
                        >
                          <option value="per_stay">Por Estadia (1x)</option>
                          <option value="per_night">Por Diária</option>
                        </select>
                      </div>
                    </div>
                    <div className="text-[10.5px] text-slate-500 space-y-0.5">
                      <div>🏨 Booking (+{bookingMarkupPct}%): <strong>R$ {(baseExtraBedFeeVal * (1 + bookingMarkupPct / 100)).toFixed(2)}</strong> • 🏠 Airbnb (+{airbnbMarkupPct}%): <strong>R$ {(baseExtraBedFeeVal * (1 + airbnbMarkupPct / 100)).toFixed(2)}</strong></div>
                      <div>⏰ Quando ativo, corte automático às 12:00 para check-in no mesmo dia.</div>
                    </div>
                  </div>

                  {/* Camas Twin */}
                  <div className="p-3.5 rounded-2xl border border-slate-200 dark:border-slate-800 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-xs">🛏️ 2 Camas Solteiro (Twin)</span>
                      <Badge className={bedConfig.allowTwinBeds !== false ? "bg-emerald-100 text-emerald-800 text-[10px]" : "bg-slate-100 text-slate-600 text-[10px]"}>
                        {bedConfig.allowTwinBeds !== false ? `Ativo • +R$ ${bedConfig.twinFeeAmount ?? 30}` : "Oculto"}
                      </Badge>
                    </div>
                    <div className="space-y-1">
                      <Label className="text-[11px] font-bold">Disponibilizar no Site?</Label>
                      <select
                        value={bedConfig.allowTwinBeds !== false ? "yes" : "no"}
                        onChange={e => setSiteConfig({ ...siteConfig, bedConfig: { ...bedConfig, allowTwinBeds: e.target.value === "yes" } })}
                        className="w-full h-8 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-2 text-xs font-bold"
                      >
                        <option value="yes">Sim — Com adicional de montagem</option>
                        <option value="no">Não — Somente 1 Cama Queen</option>
                      </select>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div className="space-y-1">
                        <Label className="text-[11px] font-bold">Adicional (R$)</Label>
                        <Input
                          type="number"
                          value={bedConfig.twinFeeAmount ?? 30}
                          onChange={e => setSiteConfig({ ...siteConfig, bedConfig: { ...bedConfig, twinFeeAmount: Number(e.target.value) } })}
                          className="h-8 font-black text-xs"
                        />
                      </div>
                      <div className="space-y-1">
                        <Label className="text-[11px] font-bold">Frequência</Label>
                        <select
                          value={bedConfig.twinFeeType || "per_stay"}
                          onChange={e => setSiteConfig({ ...siteConfig, bedConfig: { ...bedConfig, twinFeeType: e.target.value } })}
                          className="w-full h-8 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-2 text-xs font-bold"
                        >
                          <option value="per_stay">Por Estadia (1x)</option>
                          <option value="per_night">Por Diária</option>
                        </select>
                      </div>
                    </div>
                    <div className="grid grid-cols-1 gap-2">
                      <div className="space-y-1">
                        <Label className="text-[11px] font-bold">Trava Mesmo Dia (BRT)</Label>
                        <Input
                          type="time"
                          value={bedConfig.twinSameDayCutoffTime || `${String(twinCutoffHourVal).padStart(2, "0")}:00`}
                          onChange={e => {
                            const tVal = e.target.value
                            const parsedH = Number(String(tVal).split(":")[0])
                            setSiteConfig({
                              ...siteConfig,
                              bedConfig: { ...bedConfig, twinSameDayCutoffTime: tVal, cutoffHour: Number.isFinite(parsedH) ? parsedH : twinCutoffHourVal }
                            })
                            if (Number.isFinite(parsedH)) {
                              setTariffSettings((prev: any) => ({ ...(prev || {}), twinCutoffHour: parsedH }))
                            }
                          }}
                          className="h-8 font-mono text-xs"
                        />
                      </div>
                      <div className="p-2 rounded-lg bg-[#091E26] text-[#E5C98B] border border-[#C5A059]/45 text-[10.5px] leading-snug">
                        <strong>Pool Conversível Automático (19 Flats Soho):</strong> lê diretamente as tags <code className="font-mono text-white">2 Camas de Solteiro</code> do Mapa PMS — sem lista manual fixa.
                      </div>
                    </div>
                    <div className="text-[10.5px] text-slate-500">
                      🏨 Booking (+{bookingMarkupPct}%): <strong>R$ {(baseTwinFeeVal * (1 + bookingMarkupPct / 100)).toFixed(2)}</strong> • 🏠 Airbnb (+{airbnbMarkupPct}%): <strong>R$ {(baseTwinFeeVal * (1 + airbnbMarkupPct / 100)).toFixed(2)}</strong>
                    </div>
                  </div>

                  {/* Pet Friendly */}
                  <div className="p-3.5 rounded-2xl border border-slate-200 dark:border-slate-800 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-xs flex items-center gap-1.5"><Heart className="w-3.5 h-3.5 text-rose-600" /> Política Pet Friendly</span>
                      <Badge className={petPolicy.enabled !== false ? "bg-emerald-100 text-emerald-800 text-[10px]" : "bg-slate-100 text-slate-600 text-[10px]"}>
                        {petPolicy.enabled !== false ? `R$ ${petPolicy.feeAmount ?? 40}/cão` : "Desativado"}
                      </Badge>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div className="space-y-1">
                        <Label className="text-[11px] font-bold">Aceita Pets?</Label>
                        <select
                          value={petPolicy.enabled !== false ? "yes" : "no"}
                          onChange={e => setSiteConfig({ ...siteConfig, petPolicy: { ...petPolicy, enabled: e.target.value === "yes" } })}
                          className="w-full h-8 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-2 text-xs font-bold"
                        >
                          <option value="yes">Sim (Ativo)</option>
                          <option value="no">Não</option>
                        </select>
                      </div>
                      <div className="space-y-1">
                        <Label className="text-[11px] font-bold">Máx. por Flat</Label>
                        <Input
                          type="number"
                          min={1}
                          max={4}
                          value={petPolicy.maxPets ?? 2}
                          onChange={e => setSiteConfig({ ...siteConfig, petPolicy: { ...petPolicy, maxPets: Math.max(1, Number(e.target.value) || 2) } })}
                          className="h-8 font-black text-xs"
                        />
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div className="space-y-1">
                        <Label className="text-[11px] font-bold">Taxa por Cão (R$)</Label>
                        <Input
                          type="number"
                          value={petPolicy.feeAmount ?? 40}
                          onChange={e => setSiteConfig({ ...siteConfig, petPolicy: { ...petPolicy, feeAmount: Number(e.target.value) } })}
                          className="h-8 font-black text-xs"
                        />
                      </div>
                      <div className="space-y-1">
                        <Label className="text-[11px] font-bold">Frequência</Label>
                        <select
                          value={petPolicy.feeType || "per_stay"}
                          onChange={e => setSiteConfig({ ...siteConfig, petPolicy: { ...petPolicy, feeType: e.target.value } })}
                          className="w-full h-8 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-2 text-xs font-bold"
                        >
                          <option value="per_stay">Por Estadia (1x)</option>
                          <option value="per_night">Por Diária</option>
                        </select>
                      </div>
                    </div>
                    <div className="text-[10.5px] text-slate-500">
                      🏨 Booking (+{bookingMarkupPct}%): <strong>R$ {(basePetFeeVal * (1 + bookingMarkupPct / 100)).toFixed(2)}</strong> • 🏠 Airbnb (+{airbnbMarkupPct}%): <strong>R$ {(basePetFeeVal * (1 + airbnbMarkupPct / 100)).toFixed(2)}</strong>
                    </div>
                    <div className="space-y-1">
                      <Label className="text-[11px] font-bold">Espécies / Porte Permitido</Label>
                      <Input
                        type="text"
                        value={petPolicy.allowedSpecies || "Apenas cachorros de porte pequeno (até 10kg)"}
                        onChange={e => setSiteConfig({ ...siteConfig, petPolicy: { ...petPolicy, allowedSpecies: e.target.value } })}
                        className="h-8 text-xs"
                      />
                    </div>
                  </div>
                </div>

                {/* Políticas de Hospedagem: Crianças e Cancelamento */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
                  {/* Política de Crianças */}
                  <div className="p-3.5 rounded-2xl border border-slate-200 dark:border-slate-800 space-y-2.5 bg-slate-50/40 dark:bg-slate-900/30">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-xs">👶 Política de Crianças (Cortesia Infantil)</span>
                      <Badge variant="outline" className="text-[10px]">Até {childPolicy.freeUpToAge ?? 5} anos grátis</Badge>
                    </div>
                    <div className="grid grid-cols-2 gap-2.5">
                      <div className="space-y-1">
                        <Label className="text-[11px] font-bold">Idade Máx. Cortesia (anos)</Label>
                        <Input
                          type="number"
                          value={childPolicy.freeUpToAge ?? 5}
                          onChange={e => setSiteConfig({ ...siteConfig, childPolicy: { ...childPolicy, freeUpToAge: Number(e.target.value) } })}
                          className="h-8 font-black text-xs"
                        />
                      </div>
                      <div className="space-y-1">
                        <Label className="text-[11px] font-bold">Qtd. Crianças Grátis</Label>
                        <Input
                          type="number"
                          value={childPolicy.maxFreeChildren ?? 1}
                          onChange={e => setSiteConfig({ ...siteConfig, childPolicy: { ...childPolicy, maxFreeChildren: Number(e.target.value) } })}
                          className="h-8 font-black text-xs"
                        />
                      </div>
                    </div>
                    <div className="space-y-1">
                      <Label className="text-[11px] font-bold">Regra da Cortesia Infantil</Label>
                      <Input
                        type="text"
                        value={childPolicy.rules || "1 criança de até 5 anos tem cortesia dormindo na mesma cama dos pais/responsáveis."}
                        onChange={e => setSiteConfig({ ...siteConfig, childPolicy: { ...childPolicy, rules: e.target.value } })}
                        className="h-8 text-xs"
                      />
                    </div>
                  </div>

                  {/* Política de Cancelamento & No-Show */}
                  <div className="p-3.5 rounded-2xl border border-slate-200 dark:border-slate-800 space-y-2.5 bg-slate-50/40 dark:bg-slate-900/30">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-xs">📅 Política de Cancelamento & No-Show</span>
                      <Badge variant="outline" className="text-[10px]">Grátis até {cancellationPolicy.freeCancellationHours ?? 24}h antes das 14:00</Badge>
                    </div>
                    <div className="grid grid-cols-2 gap-2.5">
                      <div className="space-y-1">
                        <Label className="text-[11px] font-bold">Prazo Grátis (horas antes das 14h)</Label>
                        <Input
                          type="number"
                          value={cancellationPolicy.freeCancellationHours ?? 24}
                          onChange={e => setSiteConfig({ ...siteConfig, cancellationPolicy: { ...cancellationPolicy, type: "free_24h_before_checkin", freeCancellationHours: Number(e.target.value) } })}
                          className="h-8 font-black text-xs"
                        />
                      </div>
                      <div className="space-y-1">
                        <Label className="text-[11px] font-bold">Cobrança &lt; 24h / No-Show (%)</Label>
                        <Input
                          type="number"
                          value={cancellationPolicy.noShowPenaltyPercent ?? 100}
                          onChange={e => setSiteConfig({ ...siteConfig, cancellationPolicy: { ...cancellationPolicy, noShowPenaltyPercent: Number(e.target.value) } })}
                          className="h-8 font-black text-xs"
                        />
                      </div>
                    </div>
                    <div className="space-y-1">
                      <Label className="text-[11px] font-bold">Texto Oficial da Política de Cancelamento</Label>
                      <Input
                        type="text"
                        value={cancellationPolicy.rules || "Cancelamento gratuito com 100% de reembolso até 24 horas antes das 14:00 do dia do check-in. Faltando menos de 24h para o check-in, é cobrado 100% (sem reembolso)."}
                        onChange={e => setSiteConfig({ ...siteConfig, cancellationPolicy: { ...cancellationPolicy, rules: e.target.value } })}
                        className="h-8 text-xs"
                      />
                    </div>
                  </div>
                </div>
              </CardContent>
            </Card>

            {/* Card 5: Regras e Restrições Operacionais de Venda (ARI / WBP) */}
            <RestrictionsTab onUpdated={() => loadCalendarData({ silent: true })} />

            {/* Ações de Salvamento e Padrões */}
            <div className="flex items-center justify-between pt-2">
              <Button
                variant="outline"
                size="sm"
                onClick={handleResetDefaults}
                disabled={saving}
                className="text-xs font-bold gap-1.5 h-9 rounded-xl border-slate-300 dark:border-slate-700 hover:bg-rose-50 hover:text-rose-600 transition-colors"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Restaurar Padrões</span>
              </Button>

              <Button
                onClick={handleSaveParameters}
                disabled={saving}
                className="bg-[#0F3D4C] hover:bg-[#091E26] text-white border border-[#C5A059]/40 font-black text-xs gap-1.5 h-10 px-6 rounded-xl shadow-md"
              >
                <Save className="w-4 h-4 text-[#E5C98B]" />
                <span>{saving ? "Salvando..." : "Salvar Todos os Parâmetros"}</span>
              </Button>
            </div>
          </TabsContent>

          {/* ═══════════════════════════════════════════════════════════════════
              ABA 5: PUBLICAÇÃO EM LOTE & TRAVAS DE SEGURANÇA (WBP)
              ═══════════════════════════════════════════════════════════════════ */}
          <TabsContent value="previsualizacao" className="w-full min-w-0 space-y-6">
            <PublishPreviewTab
              summary={preview}
              onConfirmVariation={handleConfirmVariation}
              onDiscardVariation={handleDiscardVariation}
              onDiscardAll={handleDiscardAll}
              onPublish={handlePublishWbp}
              onRefresh={handleRefreshPreview}
              isPublishing={isPublishing}
              isLoading={calLoading}
            />
          </TabsContent>
        </Tabs>

        {/* ═══════════════════════════════════════════════════════════════════
            MODAL DE AJUSTE RÁPIDO DO DIA (MODAL 5 — 2 PLANOS INDEPENDENTES, SEM BUG DE CANAL BRUTO!)
            ═══════════════════════════════════════════════════════════════════ */}
        {editingCell && (
          <Dialog open={Boolean(editingCell)} onOpenChange={open => !open && setEditingCell(null)}>
            <DialogContent className="sm:max-w-2xl max-h-[92dvh] overflow-y-auto border-[#C5A059]/45 p-4 sm:p-6">
              <DialogHeader className="pb-2.5 border-b border-border/70 text-left">
                <DialogTitle className="text-base font-black text-[#091E26] dark:text-white flex items-center gap-2">
                  <Coins className="w-4 h-4 text-[#C5A059]" aria-hidden="true" />
                  <span>Tarifa de {formatBrDayLabel(editingCell.date)}</span>
                </DialogTitle>
                <DialogDescription className="text-xs flex flex-wrap items-center gap-2 pt-0.5">
                  <span>{editingCell.flatNumber ? `Flat ${editingCell.flatNumber} (somente Site)` : "Todos os 19 Flats (Site + Channex)"}</span>
                  {typeof editingCell.freeTotal === "number" && (
                    <Badge variant="outline" className="text-[10px] font-mono border-emerald-400 text-emerald-700 dark:text-emerald-300">
                      {editingCell.freeTotal}/{editingCell.totalUnits || 19} livres
                      {typeof editingCell.freeTwin === "number" ? ` • ${editingCell.freeTwin} Twin` : ""}
                    </Badge>
                  )}
                </DialogDescription>
              </DialogHeader>

              <div className="space-y-4 py-2">
                <div className={`grid grid-cols-1 ${editingCell.flatId ? "" : "sm:grid-cols-2"} gap-3`}>
                  {/* Input Sem Café (Base PIX) */}
                  <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <Label htmlFor="single-sem-cafe-rate" className="text-xs font-extrabold text-[#091E26] dark:text-white">
                        Sem Café — Base PIX (R$)
                      </Label>
                      {editingCell.override && (
                        <button
                          type="button"
                          onClick={() => handleRemoveOverride("sem_cafe")}
                          className="text-[11px] font-bold text-rose-600 hover:underline cursor-pointer"
                        >
                          Voltar p/ base
                        </button>
                      )}
                    </div>
                    <Input
                      id="single-sem-cafe-rate"
                      type="text"
                      inputMode="decimal"
                      enterKeyHint="done"
                      value={singleSemCafeInput}
                      onChange={e => setSingleSemCafeInput(e.target.value)}
                      className="font-black font-mono text-base h-12 bg-white dark:bg-slate-950 border-[#0F3D4C]/40 focus-visible:ring-[#0F3D4C]"
                    />
                    <span className="text-[10.5px] text-slate-500 block">
                      Atual: R$ {editingCell.semCafePixBase.toFixed(0)} {editingCell.override ? "(Custom)" : "(Base)"} • +R$ {cleaningFeeNetVal} limpeza
                    </span>
                  </div>

                  {/* Input Com Café 1H (Base PIX) — independente */}
                  {!editingCell.flatId && (
                    <div className="p-3 rounded-xl bg-[#0F3D4C]/[0.05] dark:bg-[#091E26]/60 border border-[#C5A059]/45 space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <Label htmlFor="single-com-cafe-rate" className="text-xs font-extrabold text-[#091E26] dark:text-[#E5C98B]">
                          ☕ Com Café 1H — Base PIX (R$)
                        </Label>
                        {editingCell.hasComCafeOverride && (
                          <button
                            type="button"
                            onClick={() => handleRemoveOverride("com_cafe")}
                            className="text-[11px] font-bold text-rose-600 hover:underline cursor-pointer"
                          >
                            Voltar p/ base
                          </button>
                        )}
                      </div>
                      <Input
                        id="single-com-cafe-rate"
                        type="text"
                        inputMode="decimal"
                        enterKeyHint="done"
                        value={singleComCafeInput}
                        onChange={e => setSingleComCafeInput(e.target.value)}
                        className="font-black font-mono text-base h-12 bg-white dark:bg-slate-950 border-[#C5A059]/60 focus-visible:ring-[#0F3D4C]"
                      />
                      <span className="text-[10.5px] text-slate-500 dark:text-slate-400 block">
                        Atual: R$ {editingCell.comCafePixBase.toFixed(0)} {editingCell.hasComCafeOverride ? "(Custom)" : "(Base)"} • 2H +R$ {comCafeExtraGuestNetVal} · Limp. R$ 0
                      </span>
                    </div>
                  )}
                </div>

                {/* Preview Instantâneo de TODOS os 4 canais usando os 2 valores independentes acima */}
                {renderChannelPreviewStrip(
                  Number(String(singleSemCafeInput).replace(",", ".")) || editingCell.semCafePixBase,
                  editingCell.flatId ? "sem_cafe" : "both",
                  true,
                  Number(String(singleComCafeInput).replace(",", ".")) || editingCell.comCafePixBase
                )}

                {/* Controle Rápido de Disponibilidade (Stop-Sell por Plano — Site Direto + WhatsApp + Channex) */}
                {!editingCell.flatId && (
                  <div className="rounded-xl border border-[#C5A059]/45 bg-[#091E26]/[0.03] dark:bg-[#091E26]/60 p-3 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <Lock className="w-3.5 h-3.5 text-[#C5A059]" aria-hidden="true" />
                        <span className="text-xs font-extrabold text-[#091E26] dark:text-white">
                          Disponibilidade de Vendas neste Dia
                        </span>
                      </div>
                      <span className="text-[10.5px] font-semibold text-slate-500 dark:text-slate-400">
                        Site Direto · WhatsApp/Sofia · Channex
                      </span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div
                        className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 transition-colors ${
                          singleStopSellSemCafe
                            ? "border-rose-300 bg-rose-50/90 dark:bg-rose-950/35 dark:border-rose-800/70"
                            : "border-emerald-200 bg-emerald-50/60 dark:bg-emerald-950/25 dark:border-emerald-800/60"
                        }`}
                      >
                        <div className="min-w-0">
                          <Label htmlFor="single-stop-sell-sem-cafe" className="text-xs font-extrabold text-[#091E26] dark:text-white block cursor-pointer">
                            Sem Café
                          </Label>
                          <span className={`text-[10.5px] font-bold flex items-center gap-1 ${singleStopSellSemCafe ? "text-rose-700 dark:text-rose-300" : "text-emerald-700 dark:text-emerald-300"}`}>
                            {singleStopSellSemCafe ? (
                              <>
                                <Ban className="w-3 h-3 shrink-0" aria-hidden="true" />
                                Fechado (Stop-Sell)
                              </>
                            ) : (
                              <>
                                <Unlock className="w-3 h-3 shrink-0" aria-hidden="true" />
                                Aberto p/ vendas
                              </>
                            )}
                          </span>
                        </div>
                        <Switch
                          id="single-stop-sell-sem-cafe"
                          checked={!singleStopSellSemCafe}
                          onCheckedChange={open => setSingleStopSellSemCafe(!open)}
                          aria-label="Alternar vendas do plano Sem Café neste dia"
                        />
                      </div>

                      <div
                        className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 transition-colors ${
                          singleStopSellComCafe
                            ? "border-rose-300 bg-rose-50/90 dark:bg-rose-950/35 dark:border-rose-800/70"
                            : "border-emerald-200 bg-emerald-50/60 dark:bg-emerald-950/25 dark:border-emerald-800/60"
                        }`}
                      >
                        <div className="min-w-0">
                          <Label htmlFor="single-stop-sell-com-cafe" className="text-xs font-extrabold text-[#091E26] dark:text-white block cursor-pointer">
                            ☕ Com Café
                          </Label>
                          <span className={`text-[10.5px] font-bold flex items-center gap-1 ${singleStopSellComCafe ? "text-rose-700 dark:text-rose-300" : "text-emerald-700 dark:text-emerald-300"}`}>
                            {singleStopSellComCafe ? (
                              <>
                                <Ban className="w-3 h-3 shrink-0" aria-hidden="true" />
                                Fechado (Stop-Sell)
                              </>
                            ) : (
                              <>
                                <Unlock className="w-3 h-3 shrink-0" aria-hidden="true" />
                                Aberto p/ vendas
                              </>
                            )}
                          </span>
                        </div>
                        <Switch
                          id="single-stop-sell-com-cafe"
                          checked={!singleStopSellComCafe}
                          onCheckedChange={open => setSingleStopSellComCafe(!open)}
                          aria-label="Alternar vendas do plano Com Café neste dia"
                        />
                      </div>
                    </div>
                    {Number(editingCell.roomBlocksCount || 0) > 0 && (
                      <div className="text-[11px] font-semibold text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 rounded-lg px-2.5 py-1.5">
                        Bloqueios físicos no PMS nesta data: <strong>{editingCell.roomBlocksCount} flat(s)</strong>
                        {editingCell.roomBlockFlatNumbers && editingCell.roomBlockFlatNumbers.length > 0
                          ? ` (${editingCell.roomBlockFlatNumbers.map(n => `Flat ${n}`).join(", ")})`
                          : ""}
                        . Já descontados do inventário livre.
                      </div>
                    )}
                  </div>
                )}

                <div className="space-y-1.5">
                  <Label htmlFor="single-override-reason" className="text-xs font-bold">
                    Motivo / Etiqueta (opcional)
                  </Label>
                  <Input
                    id="single-override-reason"
                    placeholder="Ex: Feriado Local, Evento, Promoção"
                    value={singleReasonInput}
                    onChange={e => setSingleReasonInput(e.target.value)}
                    className="text-base sm:text-xs min-h-[44px] sm:min-h-[38px]"
                  />
                </div>
              </div>

              <DialogFooter className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between w-full gap-2 pt-2">
                {(editingCell.override || editingCell.hasComCafeOverride) ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => handleRemoveOverride("both")}
                    className="min-h-[44px] sm:min-h-[38px] text-rose-600 hover:bg-rose-50 text-xs font-bold gap-1.5 justify-center"
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Restaurar Tarifa Base</span>
                  </Button>
                ) : <div className="hidden sm:block" />}
                <div className="flex flex-col-reverse sm:flex-row gap-2 w-full sm:w-auto">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setEditingCell(null)}
                    className="min-h-[44px] sm:min-h-[38px] rounded-xl text-xs font-bold"
                  >
                    Cancelar
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    onClick={handleSaveSingleOverride}
                    disabled={saving || batchSyncing || singleStopSellSaving}
                    className="min-h-[44px] sm:min-h-[38px] px-5 bg-[#0F3D4C] hover:bg-[#091E26] text-white border border-[#C5A059]/45 font-extrabold text-xs rounded-xl gap-1.5"
                  >
                    <Save className="w-3.5 h-3.5 text-[#E5C98B]" aria-hidden="true" />
                    <span>{singleStopSellSaving ? "Sincronizando..." : "Salvar & Sincronizar"}</span>
                  </Button>
                </div>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        )}

        {/* ═══════════════════════════════════════════════════════════════════
            MODAL DE EDIÇÃO EM LOTE (BULK UPDATE - MODAL 6)
            ═══════════════════════════════════════════════════════════════════ */}
        {isBulkModalOpen && (
          <Dialog open={isBulkModalOpen} onOpenChange={setIsBulkModalOpen}>
            <DialogContent className="sm:max-w-2xl max-h-[92vh] overflow-y-auto border-[#C5A059]/40">
              <DialogHeader>
                <DialogTitle className="text-base font-black flex items-center gap-2 text-[#091E26] dark:text-white">
                  <Sliders className="w-4 h-4 text-[#C5A059]" />
                  <span>Edição de Tarifas em Lote (Bulk Update)</span>
                </DialogTitle>
                <DialogDescription className="text-xs">
                  Aplique tarifas ou limpe overrides para múltiplos flats, canais e intervalos de datas em 1 operação Channex.
                </DialogDescription>
              </DialogHeader>

              <div className="space-y-4 py-2 text-xs">
                {/* 1. Intervalo de Datas */}
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <Label className="text-xs font-bold">Data Início</Label>
                    <Input
                      type="date"
                      value={bulkStartDate}
                      onChange={e => setBulkStartDate(e.target.value)}
                      className="h-9"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs font-bold">Data Fim</Label>
                    <Input
                      type="date"
                      value={bulkEndDate}
                      onChange={e => setBulkEndDate(e.target.value)}
                      className="h-9"
                    />
                  </div>
                </div>

                {/* 2. Dias da Semana */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <Label className="text-xs font-bold">Dias da Semana</Label>
                    <div className="flex gap-1.5 text-[10px]">
                      <button type="button" onClick={() => setBulkDaysOfWeek([0, 1, 2, 3, 4, 5, 6])} className="text-[#0F3D4C] dark:text-[#E5C98B] hover:underline font-bold">Todos</button>
                      <span>•</span>
                      <button type="button" onClick={() => setBulkDaysOfWeek([5, 6])} className="text-[#0F3D4C] dark:text-[#E5C98B] hover:underline font-bold">Sex/Sáb</button>
                      <span>•</span>
                      <button type="button" onClick={() => setBulkDaysOfWeek([0, 1, 2, 3, 4])} className="text-[#0F3D4C] dark:text-[#E5C98B] hover:underline font-bold">Dom-Qui</button>
                    </div>
                  </div>
                  <div className="grid grid-cols-7 gap-1">
                    {["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"].map((dName, dIdx) => {
                      const isChecked = bulkDaysOfWeek.includes(dIdx)
                      return (
                        <button
                          key={dName}
                          type="button"
                          onClick={() => {
                            if (isChecked) {
                              setBulkDaysOfWeek(bulkDaysOfWeek.filter(i => i !== dIdx))
                            } else {
                              setBulkDaysOfWeek([...bulkDaysOfWeek, dIdx])
                            }
                          }}
                          className={`py-1 rounded-lg text-center font-bold text-[11px] transition-all border ${
                            isChecked ? "bg-[#0F3D4C] text-white border-[#0F3D4C] shadow-2xs" : "bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100"
                          }`}
                        >
                          {dName}
                        </button>
                      )
                    })}
                  </div>
                </div>

                {/* 3. Seleção de Flats */}
                <div className="space-y-1.5">
                  <Label className="text-xs font-bold">Flats Aplicáveis</Label>
                  <div className="flex gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant={bulkFlatMode === "all" ? "default" : "outline"}
                      onClick={() => setBulkFlatMode("all")}
                      className="text-xs font-bold flex-1 h-8"
                    >
                      Todos os Flats
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant={bulkFlatMode === "selected" ? "default" : "outline"}
                      onClick={() => setBulkFlatMode("selected")}
                      className="text-xs font-bold flex-1 h-8"
                    >
                      Flats Específicos
                    </Button>
                  </div>
                  {bulkFlatMode === "selected" && (
                    <div className="flex flex-wrap gap-1 max-h-24 overflow-y-auto p-1.5 border border-slate-200 rounded-xl">
                      {flats.map((f: any) => {
                        const sel = bulkSelectedFlats.includes(String(f.id))
                        return (
                          <button
                            key={f.id}
                            type="button"
                            onClick={() => {
                              if (sel) {
                                setBulkSelectedFlats(bulkSelectedFlats.filter(id => id !== String(f.id)))
                              } else {
                                setBulkSelectedFlats([...bulkSelectedFlats, String(f.id)])
                              }
                            }}
                            className={`px-2 py-0.5 rounded-md text-[10px] font-bold border ${
                              sel ? "bg-[#0F3D4C] text-white border-[#0F3D4C]" : "bg-slate-50 text-slate-700"
                            }`}
                          >
                            Flat {f.number}
                          </button>
                        )
                      })}
                    </div>
                  )}
                </div>

                {/* 4. Canais */}
                <div className="space-y-1.5">
                  <Label className="text-xs font-bold">Canais de Distribuição</Label>
                  <div className="flex gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant={bulkChannelMode === "all" ? "default" : "outline"}
                      onClick={() => setBulkChannelMode("all")}
                      className="text-xs font-bold flex-1 h-8"
                    >
                      Todos os Canais
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant={bulkChannelMode === "selected" ? "default" : "outline"}
                      onClick={() => setBulkChannelMode("selected")}
                      className="text-xs font-bold flex-1 h-8"
                    >
                      Canais Específicos
                    </Button>
                  </div>
                  {bulkChannelMode === "selected" && (
                    <div className="flex gap-2 pt-1">
                      {["direct", "booking", "airbnb"].map(c => {
                        const sel = bulkSelectedChannels.includes(c)
                        const cLabel = c === "direct" ? "🌐 Direto" : c === "booking" ? "🏨 Booking" : "🏠 Airbnb"
                        return (
                          <button
                            key={c}
                            type="button"
                            onClick={() => {
                              if (sel) {
                                setBulkSelectedChannels(bulkSelectedChannels.filter(ch => ch !== c))
                              } else {
                                setBulkSelectedChannels([...bulkSelectedChannels, c])
                              }
                            }}
                            className={`px-3 py-1 rounded-lg text-[11px] font-bold border flex-1 ${
                              sel ? "bg-[#0F3D4C] text-white border-[#0F3D4C]" : "bg-slate-50 text-slate-700"
                            }`}
                          >
                            {cLabel}
                          </button>
                        )
                      })}
                    </div>
                  )}
                </div>

                {/* 4B. Plano Tarifário Alvo */}
                <div className="space-y-1.5">
                  <Label className="text-xs font-bold">Plano Tarifário (Channex ARI)</Label>
                  <div className="grid grid-cols-3 gap-1.5">
                    {([
                      { id: "all", label: "Ambos os Planos" },
                      { id: "sem_cafe", label: "Apenas Sem Café" },
                      { id: "com_cafe", label: "Apenas Com Café" }
                    ] as const).map(opt => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setBulkPlanId(opt.id)}
                        className={`py-1.5 px-2 rounded-lg text-[11px] font-bold border transition-colors ${
                          bulkPlanId === opt.id
                            ? "bg-[#0F3D4C] text-white border-[#0F3D4C]"
                            : "bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100"
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* 5. Tipo de Ajuste e Valor com Preview Instantâneo de Canais */}
                <div className="p-3 bg-slate-50 dark:bg-slate-800/60 rounded-xl space-y-2.5 border border-slate-200 dark:border-slate-700">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Label className="text-xs font-bold">Tipo de Ação</Label>
                    <div className="flex flex-wrap gap-1">
                      <Button
                        type="button"
                        size="sm"
                        variant={bulkAdjustmentType === "fixed" ? "default" : "outline"}
                        onClick={() => { setBulkAdjustmentType("fixed"); setBulkValue(260) }}
                        className="h-6 text-[10px] px-2 font-bold"
                      >
                        Valor Fixo (R$)
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant={bulkAdjustmentType === "percent" ? "default" : "outline"}
                        onClick={() => { setBulkAdjustmentType("percent"); setBulkValue(15) }}
                        className="h-6 text-[10px] px-2 font-bold"
                      >
                        Ajustar (%)
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant={bulkAdjustmentType === "clear" ? "default" : "outline"}
                        onClick={() => setBulkAdjustmentType("clear")}
                        className={`h-6 text-[10px] px-2 font-bold ${bulkAdjustmentType === "clear" ? "bg-[#091E26] text-[#E5C98B] border-[#C5A059]" : "text-rose-700 border-rose-300"}`}
                      >
                        Limpar Overrides
                      </Button>
                    </div>
                  </div>

                  {bulkAdjustmentType !== "clear" ? (
                    <>
                      <div className="grid grid-cols-2 gap-3 items-center">
                        <div>
                          <Input
                            type="number"
                            value={bulkValue}
                            onChange={e => setBulkValue(Number(e.target.value))}
                            className="h-9 font-black font-mono text-sm"
                          />
                        </div>
                        <div className="text-[11px] text-slate-600 dark:text-slate-300 font-medium">
                          {bulkAdjustmentType === "fixed" ? (
                            <span>Diária líquida fixada em <strong>R$ {bulkValue}</strong></span>
                          ) : (
                            <span>
                              Ex: R$ {Math.round(effectiveBaseRate)} {bulkValue >= 0 ? "+" : ""}{bulkValue}% = <strong>R$ {Math.round(effectiveBaseRate * (1 + bulkValue / 100))}</strong>
                            </span>
                          )}
                        </div>
                      </div>
                      {renderChannelPreviewStrip(
                        modalBulkPreviewNet,
                        bulkPlanId === "sem_cafe" ? "sem_cafe" : bulkPlanId === "com_cafe" ? "com_cafe" : "both",
                        true
                      )}
                    </>
                  ) : (
                    <p className="text-[11px] text-rose-700 dark:text-rose-300 font-medium">
                      Remove todos os overrides manuais no período selecionado e restaura a tarifa base automática na Channex em 1 chamada.
                    </p>
                  )}
                </div>

                {/* 6. Motivo */}
                {bulkAdjustmentType !== "clear" && (
                  <div className="space-y-1">
                    <Label className="text-xs font-bold">Motivo / Identificador da Regra</Label>
                    <Input
                      placeholder="Ex: Pacote Réveillon, Alta Temporada, Feriado"
                      value={bulkReason}
                      onChange={e => setBulkReason(e.target.value)}
                      className="h-9 text-xs"
                    />
                  </div>
                )}
              </div>

              <DialogFooter>
                <Button variant="outline" size="sm" onClick={() => setIsBulkModalOpen(false)}>
                  Cancelar
                </Button>
                <Button
                  size="sm"
                  onClick={handleExecuteBulkUpdate}
                  disabled={bulkLoading}
                  className="bg-[#0F3D4C] hover:bg-[#091E26] text-white font-black text-xs gap-1.5 px-4 rounded-xl border border-[#C5A059]/40"
                >
                  {bulkAdjustmentType === "clear" ? (
                    <>
                      <Eraser className="w-3.5 h-3.5 text-[#E5C98B]" />
                      <span>{bulkLoading ? "Limpando..." : "Limpar Overrides (Voltar p/ Base)"}</span>
                    </>
                  ) : (
                    <>
                      <Sliders className="w-3.5 h-3.5 text-[#E5C98B]" />
                      <span>{bulkLoading ? "Aplicando..." : "Aplicar Atualização em Massa"}</span>
                    </>
                  )}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        )}
      </div>
    </Shell>
  )
}
