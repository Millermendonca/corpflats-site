import { useState, useEffect, useRef, useMemo } from "react"
import { useLocation } from "wouter"
import { FrozenSlot } from "@/lib/render-freeze"
import { useBackTabState } from "@/lib/back-navigation"
import { Shell } from "@/components/layout"
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Badge } from "@/components/ui/badge"
import { Label } from "@/components/ui/label"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Switch } from "@/components/ui/switch"
import { 
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter 
} from "@/components/ui/dialog"
import { 
  FileText, PlusCircle, CheckCircle2, AlertCircle, RefreshCw, Download, 
  Search, ShieldCheck, QrCode, Building2, User, Phone, Mail, 
  Send, Bot, Sparkles, Globe, ArrowRight, ExternalLink, Calendar, MapPin,
  Settings, Sliders, Check, Copy, HelpCircle, Code, ListFilter, MessageSquare,
  Trash2, Zap, Filter, Clock, CheckSquare, Layers, FileSpreadsheet, Eye, X,
  ChevronRight, UploadCloud, AlertTriangle, PlayCircle, KeyRound, Lock, CreditCard
} from "lucide-react"

import { useToast } from "@/hooks/use-toast"
import { sendDirectZapiWithFallback, bindZapiClickOrHoldWaWeb, buildDirectWaWebUrl } from "@/hooks/use-quick-messages"
import { formatSmartPhone } from "@/lib/phone-mask"
import { parseEmailList, validateEmailList, formatEmailList, getPrimaryEmail } from "@/lib/email-utils"
import "@/components/fiscal/fiscal-mobile.css"
import { FiscalTabsBar } from "@/components/fiscal/fiscal-tabs-bar"

interface ChatMessage {
  role: "user" | "assistant"
  content: string
}

interface ExtractedData {
  tomadorNome?: string
  tomadorCpfCnpj?: string
  tomadorEmail?: string
  tomadorTelefone?: string
  tomadorEndereco?: string
  tomadorNumero?: string
  tomadorComplemento?: string
  tomadorBairro?: string
  tomadorCodigoMunicipio?: string
  tomadorCidade?: string
  tomadorUf?: string
  tomadorCep?: string
  valorServico?: string | number
  checkIn?: string
  checkOut?: string
  quantidadeDiarias?: number
  flatNumber?: string
  descricaoServico?: string
  aliquotaIss?: string | number
}

interface CrmSearchItem {
  id: string
  type: "company" | "agency" | "guest" | "reservation"
  title: string
  subtitle: string
  badge: string
  raw: any
}

function resolveReservationFiscalAmountFrontend(r: any, diarias = 1): number {
  if (!r || typeof r !== "object") return 0
  const round2 = (v: number) => Math.round((Number(v) || 0) * 100) / 100
  if (r.confirmedFiscalData?.managerApprovedValue && Number(r.confirmedFiscalData?.valorServico) > 0) {
    return round2(Number(r.confirmedFiscalData.valorServico))
  }
  const rawCharges = Array.isArray(r.charges) ? r.charges : []
  const chargesConsumption = rawCharges
    .filter((c: any) =>
      c && (
        c.type === "damage" ||
        c.type === "consumo" ||
        /minibar|frigobar|consumo|consumption|anserve|bebida|lanche/i.test(String(c.type || c.category || c.title || c.description || ""))
      )
    )
    .reduce((acc: number, c: any) => acc + Number(c.amount || 0), 0)
  const explicitAcc = Number(r.accommodationAmount || 0)
  const baseGross = Number(r.totalAmount || r.totalPrice || r.price || (Number(r.dailyRate || 0) * diarias) || 0)
  const baseAccomm = explicitAcc > 0
    ? round2(explicitAcc)
    : round2(Math.max(0, baseGross > 0 ? baseGross - chargesConsumption : Number(r.dailyRate || 0) * diarias))

  const pm = String(r.paymentMethod || "").trim().toLowerCase()
  const isFat = Boolean(
    r.isFaturadoBoleto ||
    pm === "faturado" ||
    pm === "boleto" ||
    pm === "boleto_faturado" ||
    pm === "faturado_boleto" ||
    pm === "faturado_pj" ||
    pm === "faturado_b2b" ||
    r.billingMode === "faturado" ||
    r.paymentStatus === "faturado" ||
    String(r.b2bPaymentType || "").trim().toUpperCase() === "FATURADO"
  )
  const rawPayments = Array.isArray(r.payments) ? r.payments : []
  const validPayments = rawPayments.filter((p: any) => {
    if (!p || !(Number(p.amount) > 0)) return false
    if (isFat && !r.pixEndToEndId && !r.mpPaymentId) {
      const isSynth =
        !p.endToEndId &&
        !p.mpPaymentId &&
        !String(p.id || "").startsWith("pay_bol_") &&
        /^(pagamento integral|pagamento inicial|complemento de quita[cç][aã]o)$/i.test(String(p.notes || "").trim())
      if (isSynth) return false
    }
    return true
  })
  const paymentsSum = round2(validPayments.reduce((s: number, p: any) => s + Math.max(0, Number(p.amount) || 0), 0))
  const hasRealPay = Boolean(r.pixEndToEndId || r.mpPaymentId || validPayments.length > 0)
  const rawPaidField = round2(Math.max(0, Number(r.paidAmount ?? r.amountPaid) || 0))
  const safePaidField = isFat && !hasRealPay ? 0 : rawPaidField
  const rawPaid = round2(Math.max(safePaidField, paymentsSum))

  if (rawPaid > 0) {
    const consumoEmbutido = chargesConsumption > 0 && rawPaid >= baseAccomm + chargesConsumption - 0.05 ? chargesConsumption : 0
    const paidForAccomm = Math.max(0, round2(rawPaid - consumoEmbutido))
    if (paidForAccomm > 0) {
      if (paidForAccomm > baseAccomm + 0.01) {
        return paidForAccomm
      }
      const paySt = String(r.paymentStatus || "").trim().toLowerCase()
      const isSettled = ["pago_total", "pago", "paid", "pago_integralmente"].includes(paySt)
      const hasPendingExt = Boolean(r.pendingStayExtension && r.pendingStayExtension.status === "pending_payment")
      if (isSettled && !hasPendingExt) {
        return paidForAccomm
      }
    }
  }
  return baseAccomm > 0 ? baseAccomm : round2(baseGross)
}

export default function FiscalInvoicesPage() {
  const { toast } = useToast()
  const [, setLocation] = useLocation()

  // ── Espaçamento seguro para o botão flutuante Menu quando a barra lateral está recolhida ──
  const [isSidebarPinned, setIsSidebarPinned] = useState<boolean>(() => {
    try {
      return localStorage.getItem("gfm_sidebar_pinned") === "true"
    } catch {
      return false
    }
  })

  useEffect(() => {
    const syncPin = (e?: Event) => {
      try {
        const detail = (e as CustomEvent)?.detail
        if (detail && typeof detail.pinned === "boolean") {
          setIsSidebarPinned(detail.pinned)
        } else {
          setIsSidebarPinned(localStorage.getItem("gfm_sidebar_pinned") === "true")
        }
      } catch {}
    }
    window.addEventListener("gfm-sidebar-pin-changed", syncPin)
    window.addEventListener("storage", syncPin)
    return () => {
      window.removeEventListener("gfm-sidebar-pin-changed", syncPin)
      window.removeEventListener("storage", syncPin)
    }
  }, [])

  // ── Navegação do Hub Fiscal (4 Abas Focadas em NFS-e) ───────────────────────
  const [activeTab, setActiveTab] = useState<"studio" | "batch" | "history" | "settings">(() => {
    try {
      const p = new URLSearchParams(window.location.search)
      const t = p.get("tab")
      if (t === "batch" || t === "history" || t === "settings") return t
      if (t === "contingency") return "history"
    } catch {}
    return "studio"
  })

  // Redireciona links legados /notas?tab=boletos direto para a carteira centralizada em /pagamentos
  useEffect(() => {
    try {
      const p = new URLSearchParams(window.location.search)
      if (p.get("tab") === "boletos") {
        setLocation("/pagamentos?tab=boletos")
      }
    } catch {}
  }, [setLocation])

  // ── Motor Emissor Ativo (Emissor Nacional Gov.br / ADN) ───────────────────
  const [sistemaEmissor] = useState<"padrao_nacional">("padrao_nacional")

  // ── Filtro Global de Competência (YYYY-MM ou "all") ────────────────────────
  const [selectedCompetencia, setSelectedCompetencia] = useState<string>("all")

  // ── Dados Fiscais Principais ───────────────────────────────────────────────
  const [invoices, setInvoices] = useState<any[]>([])
  const [loadingInvoices, setLoadingInvoices] = useState(true)
  const [certStatus, setCertStatus] = useState<{
    daysRemaining: number
    expiringSoon: boolean
    titular?: string
    validade?: string
    cnpj?: string
    emissor?: string
  } | null>({
    daysRemaining: 142,
    expiringSoon: false,
    titular: "RENTAL MILLER'S LTDA ME",
    validade: "2027-03-12",
    cnpj: "47.964.813/0001-65",
    emissor: "AC SERASA ICP-Brasil"
  })

  // ── Fila de Retentativa / Contingência ──────────────────────────────────────
  const [retryQueue, setRetryQueue] = useState<any[]>([])
  const [loadingRetryQueue, setLoadingRetryQueue] = useState(false)
  const [reprocessingId, setReprocessingId] = useState<string | null>(null)

  // ── Regras de Canal & Automação ────────────────────────────────────────────
  const [channelRules, setChannelRules] = useState<any>({
    direct: true,
    whatsapp: true,
    booking: true,
    b2b: true,
    airbnb: true,
    autoCheckout: true
  })
  const [savingChannelRules, setSavingChannelRules] = useState(false)

  // ── CRM Multi-Entidade (Hóspedes PF, Empresas PJ, Agências B2B e Reservas) ──
  const [guests, setGuests] = useState<any[]>([])
  const [companies, setCompanies] = useState<any[]>([])
  const [agencies, setAgencies] = useState<any[]>([])
  const [reservations, setReservations] = useState<any[]>([])
  const [loadingReservations, setLoadingReservations] = useState(true)
  const [reservationsLoadError, setReservationsLoadError] = useState<string | null>(null)
  const [guestSearchQuery, setGuestSearchQuery] = useState("")
  const [guestDropdownOpen, setGuestDropdownOpen] = useState(false)
  const [selectedEntity, setSelectedEntity] = useState<any | null>(null)
  const [selectedGuest, setSelectedGuest] = useState<any | null>(null)
  const [linkedCompany, setLinkedCompany] = useState<any | null>(null)
  const [linkedAgency, setLinkedAgency] = useState<any | null>(null)
  const [linkedGuest, setLinkedGuest] = useState<any | null>(null)
  const [linkedRequester, setLinkedRequester] = useState<any | null>(null)
  const [linkedReservation, setLinkedReservation] = useState<any | null>(null)
  const [tomadorMode, setTomadorMode] = useState<"pj" | "pf" | "agency" | "requester">("pf")
  const [formNfHideFromGuest, setFormNfHideFromGuest] = useState(false)
  const [formNfDeliveryEmails, setFormNfDeliveryEmails] = useState("")
  const [replaceDraftMeta, setReplaceDraftMeta] = useState<any | null>(null)
  const guestComboboxRef = useRef<HTMLDivElement>(null)

  // ── Configurações Fiscais e Template de Tags ────────────────────────────────
  const [fiscalSettings, setFiscalSettings] = useState<any>({
    descriptionTemplate: "Nota relativa à hospedagem {artigo} {nome_hospede}{flat_info}.\nLocal: {local_nome}.\n{local_endereco}\nQuantidade de diárias: {diarias}\n{checkin_info}\n{checkout_info}",
    aliquotaPadrao: 2.00,
    codigoServico: "09.01",
    codigoTributacaoNacional: "09.01.04",
    codigoTributacaoMunicipal: "001",
    codigoTributacaoMunicipio: "551080200",
    cnae: "5510802",
    cNBS: "103031100",
    cIndOp: "030101",
    cstIbsCbs: "200",
    cClassTrib: "200048",
    cAtvSN: "07",
    optanteSimplesNacional: true
  })
  const [savingSettings, setSavingSettings] = useState(false)
  const [settingsSuccess, setSettingsSuccess] = useState(false)

  // ── Emissor Studio: Chat IA vs Formulário Estruturado ───────────────────────
  const [studioInputMode, setStudioInputMode] = useState<"chat" | "form">("chat")
  useBackTabState(studioInputMode, setStudioInputMode, {
    id: "nfse-studio-mode-tabs",
    disabled: activeTab !== "studio",
  })
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      role: "assistant",
      content: "Olá! 👋 Sou o assistente de emissão de NFS-e da CorpFlats.\n\nDigite os dados do cliente e da hospedagem de forma livre (nome, CPF/CNPJ, flat, datas e valor). Os dados são sincronizados em tempo real com o formulário e o espelho DANFSE ao lado!"
    }
  ])
  const [chatInput, setChatInput] = useState("")
  const [chatLoading, setChatLoading] = useState(false)
  const [extractedData, setExtractedData] = useState<ExtractedData>({})
  const [isReadyToEmit, setIsReadyToEmit] = useState(false)
  const [isEmitting, setIsEmitting] = useState(false)
  const [emissionSuccessData, setEmissionSuccessData] = useState<any | null>(null)
  const [lastEmittedInvoice, setLastEmittedInvoice] = useState<any | null>(null)
  const [emissionErrorData, setEmissionErrorData] = useState<any | null>(null)
  const chatContainerRef = useRef<HTMLDivElement>(null)

  // ── Campos Estruturados do Formulário ──────────────────────────────────────
  const [formTomadorNome, setFormTomadorNome] = useState("")
  const [formTomadorDoc, setFormTomadorDoc] = useState("")
  const [formTomadorEmail, setFormTomadorEmail] = useState("")
  const [formTomadorTelefone, setFormTomadorTelefone] = useState("")
  const [formTomadorCep, setFormTomadorCep] = useState("")
  const [formTomadorEndereco, setFormTomadorEndereco] = useState("")
  const [formTomadorNumero, setFormTomadorNumero] = useState("")
  const [formTomadorComplemento, setFormTomadorComplemento] = useState("")
  const [formTomadorBairro, setFormTomadorBairro] = useState("")
  const [formTomadorCidade, setFormTomadorCidade] = useState("Campos dos Goytacazes")
  const [formTomadorUf, setFormTomadorUf] = useState("RJ")
  const [formTomadorIbge, setFormTomadorIbge] = useState("3301009")
  const [formFlatNumber, setFormFlatNumber] = useState("")
  const [formCheckin, setFormCheckin] = useState(new Date().toISOString().substring(0, 10))
  const [formCheckout, setFormCheckout] = useState(new Date(Date.now() + 86400000).toISOString().substring(0, 10))
  const [formDiarias, setFormDiarias] = useState(1)
  const [rawFormDiarias, setRawFormDiarias] = useState<string | undefined>(undefined)
  const [formValor, setFormValor] = useState("")
  const [formDescricao, setFormDescricao] = useState("")
  const [formAliquota, setFormAliquota] = useState("2.00")
  const [isLookingUpDoc, setIsLookingUpDoc] = useState(false)
  const [isLookingUpCep, setIsLookingUpCep] = useState(false)
  const tomadorFormDirtyRef = useRef(false)
  const lastSavedTomadorPayloadRef = useRef("")

  // ── Faturamento & Lote State ────────────────────────────────────────────────
  const [pendingScopeFilter, setPendingScopeFilter] = useState<"priority" | "in_stay" | "future" | "all">("priority")
  const [pendingSearch, setPendingSearch] = useState("")
  const [pendingTypeFilter, setPendingTypeFilter] = useState<"all" | "pf" | "pj" | "agency">("all")
  const [pendingCompanyFilter, setPendingCompanyFilter] = useState<string>("all")
  const [pendingAgencyFilter, setPendingAgencyFilter] = useState<string>("all")
  const [pendingCadastralFilter, setPendingCadastralFilter] = useState<"all" | "ready" | "pending_doc">("all")
  const [pendingTomadorOverrides, setPendingTomadorOverrides] = useState<Record<string, "guest" | "company" | "agency">>({})
  const [selectedPendingIds, setSelectedPendingIds] = useState<string[]>([])
  const [batchModalOpen, setBatchModalOpen] = useState(false)
  const [batchEmitting, setBatchEmitting] = useState(false)
  const [batchResults, setBatchResults] = useState<any | null>(null)

  // ── Modal Rápido de Envio / Reenvio Manual de NFS-e via WhatsApp ────────────
  const [waModalOpen, setWaModalOpen] = useState(false)
  const [waModalInvoice, setWaModalInvoice] = useState<any | null>(null)
  const [waModalLoading, setWaModalLoading] = useState(false)
  const [waModalPlan, setWaModalPlan] = useState<any | null>(null)
  const [waModalSelectedPhones, setWaModalSelectedPhones] = useState<string[]>([])
  const [waModalCustomPhone, setWaModalCustomPhone] = useState("")
  const [waModalCustomName, setWaModalCustomName] = useState("")
  const [waModalContactQuery, setWaModalContactQuery] = useState("")
  const [waModalContactHits, setWaModalContactHits] = useState<Array<{ name: string; phone: string; sourceLabel: string; companyName?: string }>>([])
  const [waModalSaveAsRequester, setWaModalSaveAsRequester] = useState(true)
  const [waModalSending, setWaModalSending] = useState(false)

  // ── Faturamento B2B Consolidado State ───────────────────────────────────────
  const [consolidatedModalOpen, setConsolidatedModalOpen] = useState(false)
  const [consolidatedTargetType, setConsolidatedTargetType] = useState<"company" | "agency">("company")
  const [consolidatedCompanyId, setConsolidatedCompanyId] = useState<string>("")
  const [consolidatedAgencyId, setConsolidatedAgencyId] = useState<string>("")
  const [consolidatedEmitting, setConsolidatedEmitting] = useState(false)
  const [consolidatedResults, setConsolidatedResults] = useState<any | null>(null)

  // ── Livro Fiscal Avançado State & Modais ────────────────────────────────────
  const [searchFilter, setSearchFilter] = useState("")
  const [livroStatusFilter, setLivroStatusFilter] = useState<string>("all")
  const [livroTomadorFilter, setLivroTomadorFilter] = useState<string>("all")
  const [livroSistemaFilter, setLivroSistemaFilter] = useState<string>("all")
  const [cancelModalOpen, setCancelModalOpen] = useState(false)
  const [invoiceToCancel, setInvoiceToCancel] = useState<any | null>(null)
  const [cancelReason, setCancelReason] = useState("")
  const [isCancelling, setIsCancelling] = useState(false)
  const [replaceModalOpen, setReplaceModalOpen] = useState(false)
  const [invoiceToReplace, setInvoiceToReplace] = useState<any | null>(null)
  const [isReplacing, setIsReplacing] = useState(false)

  // ── Cofre do Certificado A1 State ───────────────────────────────────────────
  const [certModalOpen, setCertModalOpen] = useState(false)
  const [certFile, setCertFile] = useState<File | null>(null)
  const [certPassphrase, setCertPassphrase] = useState("")
  const [certUploading, setCertUploading] = useState(false)

  // ── Carregamento de Dados ──────────────────────────────────────────────────
  const fetchInvoices = async () => {
    setLoadingInvoices(true)
    try {
      const res = await fetch("/api/nfse/invoices", { credentials: "include" })
      const data = await res.json()
      if (data.invoices && Array.isArray(data.invoices)) {
        setInvoices(data.invoices)
      }
      if (data.certStatus) {
        setCertStatus(data.certStatus)
      }
      if (data.channelRules) {
        const cr = data.channelRules
        setChannelRules({
          ...cr,
          direct: cr.direct !== undefined ? Boolean(cr.direct) : (cr.site !== undefined ? Boolean(cr.site) : true),
          whatsapp: cr.whatsapp !== undefined ? Boolean(cr.whatsapp) : true,
          b2b: cr.b2b !== undefined ? Boolean(cr.b2b) : true,
          booking: cr.booking !== undefined ? Boolean(cr.booking) : false,
          airbnb: cr.airbnb !== undefined ? Boolean(cr.airbnb) : false,
          autoCheckout: cr.autoCheckout !== undefined ? Boolean(cr.autoCheckout) : true
        })
      }
    } catch (e) {
      console.error(e)
    } finally {
      setLoadingInvoices(false)
    }
  }

  const fetchGuests = async () => {
    try {
      const res = await fetch("/api/pms/guests", { credentials: "include" })
      const data = await res.json()
      if (Array.isArray(data)) setGuests(data)
    } catch (e) {
      console.error(e)
    }
  }

  const fetchCompanies = async () => {
    try {
      const res = await fetch("/api/companies", { credentials: "include" })
      const data = await res.json()
      if (Array.isArray(data)) setCompanies(data)
    } catch (e) {
      console.error(e)
    }
  }

  const fetchAgencies = async () => {
    try {
      const res = await fetch("/api/agencies", { credentials: "include" })
      const data = await res.json()
      if (Array.isArray(data)) setAgencies(data)
    } catch (e) {
      console.error(e)
    }
  }

  const fetchReservations = async () => {
    setLoadingReservations(true)
    setReservationsLoadError(null)
    const maxEndYear = Math.max(2027, new Date().getFullYear() + 2)
    const calendarUrl = () =>
      `/api/pms/calendar?startDate=2025-01-01&endDate=${maxEndYear}-12-31&lite=1&_t=${Date.now()}`

    const tryFetchCalendar = async () => {
      const res = await fetch(calendarUrl(), { cache: "no-store", credentials: "include" })
      let data: any = null
      try {
        data = await res.json()
      } catch {
        data = null
      }
      if (res.ok && data && Array.isArray(data.reservations)) {
        return { ok: true as const, reservations: data.reservations }
      }
      const errMsg = data?.error || `HTTP ${res.status}`
      return { ok: false as const, error: errMsg }
    }

    try {
      let attempt = await tryFetchCalendar()
      if (!attempt.ok) {
        // Retry curto para absorver reinício/deploy momentâneo do servidor
        await new Promise(resolve => setTimeout(resolve, 600))
        attempt = await tryFetchCalendar()
      }
      if (attempt.ok) {
        setReservations(attempt.reservations)
        return
      }

      // Fallback para o endpoint dedicado de fila pendente de NFS-e
      try {
        const fbRes = await fetch(`/api/nfse/pending-reservations?_t=${Date.now()}`, {
          cache: "no-store",
          credentials: "include"
        })
        const fbData = await fbRes.json().catch(() => null)
        const fbList = Array.isArray(fbData?.pendingReservations)
          ? fbData.pendingReservations
          : Array.isArray(fbData?.reservations)
            ? fbData.reservations
            : null
        if (fbRes.ok && fbList) {
          setReservations(fbList)
          return
        }
      } catch (fbErr) {
        console.error("[NFS-e] Fallback /api/nfse/pending-reservations falhou:", fbErr)
      }

      console.error("[NFS-e] Falha ao carregar reservas:", attempt.error)
      setReservationsLoadError(
        `Não foi possível carregar as reservas (${attempt.error}). Clique em Atualizar para tentar novamente.`
      )
    } catch (e: any) {
      console.error("[NFS-e] Erro de rede ao carregar reservas:", e)
      setReservationsLoadError(
        `Erro de conexão ao carregar reservas (${e?.message || "falha de rede"}). Clique em Atualizar para tentar novamente.`
      )
    } finally {
      setLoadingReservations(false)
    }
  }

  const fetchRetryQueue = async () => {
    setLoadingRetryQueue(true)
    try {
      const res = await fetch("/api/nfse/retry-queue", { credentials: "include" })
      const data = await res.json()
      if (data && Array.isArray(data.items)) {
        setRetryQueue(data.items)
      } else if (Array.isArray(data)) {
        setRetryQueue(data)
      }
    } catch (e) {
      console.error(e)
    } finally {
      setLoadingRetryQueue(false)
    }
  }

  const fetchFiscalSettings = async () => {
    try {
      const res = await fetch("/api/nfse/settings", { credentials: "include" })
      const data = await res.json()
      if (data) setFiscalSettings(data)
    } catch (e) {
      console.error(e)
    }
  }

  // ── Modal de Emissão Conjunta: NFS-e + Boleto(s) Inter para Reserva ────────
  const [emitBoletoModalOpen, setEmitBoletoModalOpen] = useState(false)
  const [emitBoletoTargetRes, setEmitBoletoTargetRes] = useState<any | null>(null)
  const [emittingBoletoPackage, setEmittingBoletoPackage] = useState(false)
  const [ebEmitNfseToo, setEbEmitNfseToo] = useState(true)
  const [ebConsumptionMode, setEbConsumptionMode] = useState<"not_billed" | "single" | "separate">("not_billed")
  const [ebTermDays, setEbTermDays] = useState("15")
  const [ebCustomDueDate, setEbCustomDueDate] = useState("")
  const [ebConsumptionDueDate, setEbConsumptionDueDate] = useState("")
  const [ebConsumptionPayerSame, setEbConsumptionPayerSame] = useState(true)
  const [ebConsumptionPayerType, setEbConsumptionPayerType] = useState<"guest" | "company" | "agency" | "financial_responsible">("guest")
  const [ebConsumptionPayerName, setEbConsumptionPayerName] = useState("")
  const [ebConsumptionPayerDoc, setEbConsumptionPayerDoc] = useState("")
  const [ebFinRespName, setEbFinRespName] = useState("")
  const [ebFinRespEmail, setEbFinRespEmail] = useState("")
  const [ebFinRespPhone, setEbFinRespPhone] = useState("")
  const [ebFinRespDoc, setEbFinRespDoc] = useState("")
  const [ebRecGuest, setEbRecGuest] = useState(false)
  const [ebRecRequester, setEbRecRequester] = useState(false)
  const [ebRecCompany, setEbRecCompany] = useState(true)
  const [ebRecFinResp, setEbRecFinResp] = useState(true)
  const [ebRecSendEmail, setEbRecSendEmail] = useState(true)
  const [ebRecSendWhatsApp, setEbRecSendWhatsApp] = useState(true)
  const [ebMultaPct, setEbMultaPct] = useState("2")
  const [ebJurosMonthlyPct, setEbJurosMonthlyPct] = useState("1")

  const handleOpenEmitBoletoModal = (res: any) => {
    setEmitBoletoTargetRes(res)
    setEbEmitNfseToo(!res.invoiceIssued)
    setEbConsumptionMode(
      res.isConsumptionFaturado === false || res.boletoConsumptionMode === "not_billed"
        ? "not_billed"
        : res.boletoConsumptionMode === "separate" || res.boletoConsumptionMode === "separate_boletos"
        ? "separate"
        : "single"
    )
    const term = String(res.boletoTermDays ?? res.company?.defaultBoletoTermDays ?? res.agency?.defaultBoletoTermDays ?? res.guest?.defaultBoletoTermDays ?? 15)
    setEbTermDays(term)
    setEbCustomDueDate(res.boletoCustomDueDate || "")
    setEbConsumptionDueDate(res.boletoConsumptionDueDate || "")
    setEbConsumptionPayerSame(res.boletoConsumptionPayerSame !== false)
    setEbConsumptionPayerType(res.boletoConsumptionPayerType || "guest")
    setEbConsumptionPayerName(res.boletoConsumptionPayerName || res.guestName || "")
    setEbConsumptionPayerDoc(res.boletoConsumptionPayerDoc || res.guestDocument || "")
    const fr = res.financialResponsible || res.company?.financialResponsible || res.agency?.financialResponsible || res.guest?.financialResponsible || {}
    setEbFinRespName(fr.name || res.financialResponsibleName || "")
    const rawEbEmail = fr.email || res.financialResponsibleEmail || ""
    setEbFinRespEmail(formatEmailList(rawEbEmail) || rawEbEmail)
    setEbFinRespPhone(fr.phone || res.financialResponsiblePhone || "")
    setEbFinRespDoc(fr.document || res.financialResponsibleDoc || "")
    const dr = res.billingDeliveryRecipients || res.company?.defaultBillingRecipients || res.agency?.defaultBillingRecipients || res.guest?.defaultBillingRecipients || {}
    setEbRecGuest(Boolean(dr.guest ?? (!res.company && !res.agency)))
    setEbRecRequester(Boolean(dr.requester ?? false))
    setEbRecCompany(Boolean(dr.company ?? Boolean(res.company || res.agency)))
    setEbRecFinResp(Boolean(dr.financialResponsible ?? true))
    setEbRecSendEmail(dr.sendEmail !== false)
    setEbRecSendWhatsApp(dr.sendWhatsApp !== false)
    setEbMultaPct(String(res.boletoMultaPct ?? 2))
    setEbJurosMonthlyPct(String(res.boletoJurosMonthlyPct ?? 1))
    setEmitBoletoModalOpen(true)
  }

  const handleConfirmEmitBoletoPackage = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!emitBoletoTargetRes) return
    const finEmailCheck = validateEmailList(ebFinRespEmail)
    if (!finEmailCheck.valid) {
      toast({
        title: "E-mail do Responsável Financeiro inválido",
        description: `Corrija: ${finEmailCheck.invalidTokens.join(", ")}. Separe múltiplos e-mails por ";".`,
        variant: "destructive"
      })
      return
    }
    setEmittingBoletoPackage(true)
    try {
      const resp = await fetch("/api/boletos/emit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          reservationId: emitBoletoTargetRes.id,
          reservationCode: emitBoletoTargetRes.code,
          emitNfseToo: ebEmitNfseToo,
          consumptionMode: ebConsumptionMode,
          termDays: Number(ebTermDays) || 15,
          customDueDate: ebCustomDueDate || null,
          consumptionDueDate: ebConsumptionDueDate || null,
          consumptionPayerSame: ebConsumptionPayerSame,
          consumptionPayerType: ebConsumptionPayerType,
          consumptionPayerName: ebConsumptionPayerName,
          consumptionPayerDoc: ebConsumptionPayerDoc,
          multaPct: Number(ebMultaPct) || 2,
          jurosMonthlyPct: Number(ebJurosMonthlyPct) || 1,
          financialResponsible: {
            name: ebFinRespName.trim(),
            email: formatEmailList(ebFinRespEmail),
            phone: ebFinRespPhone.trim(),
            document: ebFinRespDoc.trim()
          },
          billingDeliveryRecipients: {
            guest: ebRecGuest,
            requester: ebRecRequester,
            company: ebRecCompany,
            financialResponsible: ebRecFinResp,
            sendEmail: ebRecSendEmail,
            sendWhatsApp: ebRecSendWhatsApp
          }
        })
      })
      const data = await resp.json()
      if (!resp.ok || data.error) {
        toast({ title: "Falha ao emitir pacote faturado", description: data.error || "Verifique os dados.", variant: "destructive" })
      } else {
        const count = Array.isArray(data.boletos) ? data.boletos.length : 1
        toast({
          title: "Pacote Faturado Emitido e Enviado!",
          description: `${ebEmitNfseToo ? "NFS-e (Hospedagem) + " : ""}${count} Boleto(s) Banco Inter gerado(s). Acompanhe em Pagamentos → Boletos & Faturado.`
        })
        setEmitBoletoModalOpen(false)
        fetchInvoices()
        fetchReservations()
      }
    } catch (err: any) {
      toast({ title: "Erro de comunicação", description: err.message, variant: "destructive" })
    } finally {
      setEmittingBoletoPackage(false)
    }
  }

  useEffect(() => {
    fetchInvoices()
    fetchGuests()
    fetchCompanies()
    fetchAgencies()
    fetchReservations()
    fetchRetryQueue()
    fetchFiscalSettings()
  }, [])

  const KNOWN_PJ_DIRECTORY_FRONTEND: Record<string, {
    razaoSocial: string
    logradouro: string
    numero: string
    complemento: string
    bairro: string
    cep: string
    cidade: string
    uf: string
    ibge: string
  }> = {
    "75315333000109": {
      razaoSocial: "ATACADAO DISTR COM E IND MATRIZ",
      logradouro: "Avenida Morvan Dias de Figueiredo",
      numero: "6169",
      complemento: "",
      bairro: "Vila Maria",
      cep: "02170901",
      cidade: "São Paulo",
      uf: "SP",
      ibge: "3550308"
    },
    "14049467000130": {
      razaoSocial: "Lactalis do Brasil",
      logradouro: "Avenida Doutora Ruth Cardoso",
      numero: "7221",
      complemento: "",
      bairro: "Pinheiros",
      cep: "05425902",
      cidade: "São Paulo",
      uf: "SP",
      ibge: "3550308"
    },
    "34274233000102": {
      razaoSocial: "Vibra Energia S.A.",
      logradouro: "Rua Correia Vasques",
      numero: "250",
      complemento: "",
      bairro: "Cidade Nova",
      cep: "20211140",
      cidade: "Rio de Janeiro",
      uf: "RJ",
      ibge: "3304557"
    },
    "33054115000622": {
      razaoSocial: "Cristália Produtos Químicos Farmacêuticos Ltda",
      logradouro: "Avenida Paulista",
      numero: "2313",
      complemento: "",
      bairro: "Bela Vista",
      cep: "01311300",
      cidade: "São Paulo",
      uf: "SP",
      ibge: "3550308"
    },
    "45543915000181": {
      razaoSocial: "Carrefour Comércio e Indústria Ltda",
      logradouro: "Rua George Eastman",
      numero: "213",
      complemento: "",
      bairro: "Vila Tramontano",
      cep: "05690000",
      cidade: "São Paulo",
      uf: "SP",
      ibge: "3550308"
    },
    "02373229000109": {
      razaoSocial: "CBO - Companhia Brasileira de Offshore",
      logradouro: "Avenida Rio Branco",
      numero: "108",
      complemento: "",
      bairro: "Centro",
      cep: "20040001",
      cidade: "Rio de Janeiro",
      uf: "RJ",
      ibge: "3304557"
    },
    "60665981000118": {
      razaoSocial: "União Química Farmacêutica Nacional S.A.",
      logradouro: "Avenida Magalhães de Castro",
      numero: "4800",
      complemento: "Torre 2",
      bairro: "Cidade Jardim",
      cep: "05676120",
      cidade: "São Paulo",
      uf: "SP",
      ibge: "3550308"
    },
    "35402759000185": {
      razaoSocial: "Bimbo do Brasil Ltda",
      logradouro: "Rua Engenheiro Luís Carlos Berrini",
      numero: "105",
      complemento: "",
      bairro: "Cidade Monções",
      cep: "04571010",
      cidade: "São Paulo",
      uf: "SP",
      ibge: "3550308"
    },
    "34061157000156": {
      razaoSocial: "Trident Energy do Brasil Ltda",
      logradouro: "Praia de Botafogo",
      numero: "370",
      complemento: "11º Andar",
      bairro: "Botafogo",
      cep: "22250040",
      cidade: "Rio de Janeiro",
      uf: "RJ",
      ibge: "3304557"
    },
    "73506453000168": {
      razaoSocial: "DPR Turismo Ltda",
      logradouro: "Rua Comendador Araújo",
      numero: "143",
      complemento: "Conjunto 92",
      bairro: "Centro",
      cep: "80420000",
      cidade: "Curitiba",
      uf: "PR",
      ibge: "4106902"
    },
    "03600858000123": {
      razaoSocial: "Opus Viagens e Eventos Ltda",
      logradouro: "Rua Estados Unidos",
      numero: "1456",
      complemento: "",
      bairro: "Jardim América",
      cep: "01427001",
      cidade: "São Paulo",
      uf: "SP",
      ibge: "3550308"
    },
    "43637214000186": {
      razaoSocial: "Copastur Viagens e Turismo Ltda",
      logradouro: "Rua da Consolação",
      numero: "1601",
      complemento: "15º Andar",
      bairro: "Consolação",
      cep: "01415003",
      cidade: "São Paulo",
      uf: "SP",
      ibge: "3550308"
    },
    "60422177000159": {
      razaoSocial: "Avipam Turismo e Tecnologia Ltda",
      logradouro: "Rua Líbero Badaró",
      numero: "377",
      complemento: "17º Andar",
      bairro: "Centro",
      cep: "01009000",
      cidade: "São Paulo",
      uf: "SP",
      ibge: "3550308"
    },
    "01261714000116": {
      razaoSocial: "Tripservice Agência de Viagens e Turismo Ltda",
      logradouro: "Rua Camboriú",
      numero: "79",
      complemento: "",
      bairro: "Fazenda",
      cep: "88301450",
      cidade: "Itajaí",
      uf: "SC",
      ibge: "4208203"
    },
    "23098636000142": {
      razaoSocial: "Paytrack Tecnologia em Viagens e Despesas Corporativas Ltda",
      logradouro: "Rua Antônio da Veiga",
      numero: "419",
      complemento: "Sala 10",
      bairro: "Victor Konder",
      cep: "89012500",
      cidade: "Blumenau",
      uf: "SC",
      ibge: "4202404"
    },
    "19933930000175": {
      razaoSocial: "Globalis Brasil Viagens Corporativas Ltda",
      logradouro: "Avenida Paulista",
      numero: "2073",
      complemento: "Horsa II",
      bairro: "Consolação",
      cep: "01311940",
      cidade: "São Paulo",
      uf: "SP",
      ibge: "3550308"
    },
    "31370836000101": {
      razaoSocial: "Turicenter Turismo Ltda - Flytour Serviços de Viagens",
      logradouro: "Avenida Salvador Allende",
      numero: "6555",
      complemento: "",
      bairro: "Barra da Tijuca",
      cep: "22783127",
      cidade: "Rio de Janeiro",
      uf: "RJ",
      ibge: "3304557"
    },
    "33000167000101": {
      razaoSocial: "PETRÓLEO BRASILEIRO S.A. - PETROBRAS",
      logradouro: "Avenida República do Chile",
      numero: "65",
      complemento: "",
      bairro: "Centro",
      cep: "20031912",
      cidade: "Rio de Janeiro",
      uf: "RJ",
      ibge: "3304557"
    },
    "02421421000111": {
      razaoSocial: "PORTO DO AÇU OPERAÇÕES S.A.",
      logradouro: "Rua da Passagem",
      numero: "123",
      complemento: "Andar 10",
      bairro: "Botafogo",
      cep: "22290030",
      cidade: "Rio de Janeiro",
      uf: "RJ",
      ibge: "3304557"
    },
    "33611500000119": {
      razaoSocial: "VALE S.A.",
      logradouro: "Praia de Botafogo",
      numero: "186",
      complemento: "Salas 1101 a 1901",
      bairro: "Botafogo",
      cep: "22250145",
      cidade: "Rio de Janeiro",
      uf: "RJ",
      ibge: "3304557"
    },
    "60872504000123": {
      razaoSocial: "ITAÚ UNIBANCO S.A.",
      logradouro: "Praça Alfredo Egydio de Souza Aranha",
      numero: "100",
      complemento: "Torre Olavo Setubal",
      bairro: "Parque Jabaquara",
      cep: "04344902",
      cidade: "São Paulo",
      uf: "SP",
      ibge: "3550308"
    },
    "02709449000159": {
      razaoSocial: "Petrobras Transporte S.A. - Transpetro",
      logradouro: "Avenida Presidente Vargas",
      numero: "328",
      complemento: "Mezanino 1 a 11 Andares",
      bairro: "Centro",
      cep: "20091060",
      cidade: "Rio de Janeiro",
      uf: "RJ",
      ibge: "3304557"
    },
    "05476104000192": {
      razaoSocial: "Modec Serviços de Petróleo do Brasil Ltda",
      logradouro: "Praia de Botafogo",
      numero: "501",
      complemento: "Bloco II - 3º Andar",
      bairro: "Botafogo",
      cep: "22250040",
      cidade: "Rio de Janeiro",
      uf: "RJ",
      ibge: "3304557"
    }
  }

  const isGenericPelincaCompanyAddr = (addr?: string, cep?: string, _bairro?: string, _cidade?: string, numero?: string) => {
    const cleanAddr = String(addr || "").trim()
    if (!cleanAddr) return true

    const explicitNum = String(numero || "").trim()
    const explicitCep = String(cep || "").replace(/\D/g, "")

    const inlineNumMatch = cleanAddr.match(/^(?:av\.?\s*pelinca|avenida\s*pelinca)\s*,\s*(\d+[A-Za-z0-9\/-]*|s\/?n)\b/i)
    const inlineCepMatch = cleanAddr.match(/\b(\d{5})-?(\d{3})\b/)
    const effectiveNum = explicitNum || (inlineNumMatch ? inlineNumMatch[1].trim() : "")
    const effectiveCep = explicitCep || (inlineCepMatch ? `${inlineCepMatch[1]}${inlineCepMatch[2]}` : "")

    const isPelincaStreet = /^(av\.?\s*pelinca|avenida\s*pelinca)\b/i.test(cleanAddr)
    if (!isPelincaStreet) return false

    const hasSpecificNonGenericNum = Boolean(effectiveNum && !/^(100|s\/?n|0)$/i.test(effectiveNum))
    const hasSpecificNonGenericCep = Boolean(effectiveCep && effectiveCep.length === 8 && effectiveCep !== "28035000")
    if (hasSpecificNonGenericNum || hasSpecificNonGenericCep) {
      return false
    }
    return true
  }

  // ── Helper de Normalização de Endereço do Check-in Digital ──────────────────
  const extractNormalizedGuestAddress = (src: any, fallbackDoc?: string) => {
    const docDigits = String(src?.documentNumber || src?.document || src?.cpf || src?.guestDocument || src?.cnpj || fallbackDoc || "").replace(/\D/g, "")
    let rawEnd = String(src?.street || src?.logradouro || src?.guestStreet || src?.address || src?.guestAddress || src?.endereco || src?.tomadorEndereco || "").trim()
    let rawNum = String(src?.streetNumber || src?.number || src?.numero || src?.guestStreetNumber || src?.tomadorNumero || "").trim()
    let rawComp = String(src?.complement || src?.complemento || src?.guestComplement || src?.tomadorComplemento || "").trim()
    let rawBairro = String(src?.neighborhood || src?.bairro || src?.guestNeighborhood || src?.tomadorBairro || "").trim()
    let rawCidade = String(src?.city || src?.cidade || src?.guestCity || src?.tomadorCidade || "").trim()
    let rawUf = String(src?.state || src?.uf || src?.guestState || src?.tomadorUf || "").trim().toUpperCase()
    let rawCep = String(src?.cep || src?.guestCep || src?.tomadorCep || "").replace(/\D/g, "")
    let rawIbge = String(src?.ibgeCode || src?.codigoMunicipio || src?.tomadorCodigoMunicipio || "").replace(/\D/g, "")

    if (rawCidade.includes("/")) {
      const parts = rawCidade.split("/").map(s => s.trim()).filter(Boolean)
      if (parts.length >= 2 && parts[parts.length - 1].length === 2) {
        rawUf = parts[parts.length - 1].toUpperCase()
        rawCidade = parts.slice(0, -1).join(" / ")
      }
    }
    if (rawEnd.includes(" - ")) {
      const dashParts = rawEnd.split(" - ").map(s => s.trim()).filter(Boolean)
      if (dashParts.length >= 2) {
        if (!rawBairro || rawBairro.toLowerCase() === "pelinca") {
          rawBairro = dashParts[dashParts.length - 1]
        }
        rawEnd = dashParts.slice(0, -1).join(" - ")
      }
    }
    const commaMatch = rawEnd.match(/^(.+?),\s*(\d+[A-Za-z0-9\/-]*|S\/?N)$/i)
    if (commaMatch) {
      rawEnd = commaMatch[1].trim()
      if (!rawNum || rawNum === "100") rawNum = commaMatch[2].trim()
    }

    const isGenericPelinca = isGenericPelincaCompanyAddr(rawEnd, rawCep, rawBairro, rawCidade, rawNum)
    if (isGenericPelinca && docDigits === "12585736792") {
      return {
        logradouro: "Rua Sebastião Rangel",
        numero: "26",
        complemento: rawComp,
        bairro: "Parque Turf Club",
        cidade: "Campos dos Goytacazes",
        uf: "RJ",
        cep: "28024030",
        ibge: "3301009"
      }
    }
    if (isGenericPelinca && docDigits.length === 14 && KNOWN_PJ_DIRECTORY_FRONTEND[docDigits]) {
      const known = KNOWN_PJ_DIRECTORY_FRONTEND[docDigits]
      return {
        logradouro: known.logradouro,
        numero: known.numero,
        complemento: rawComp || known.complemento,
        bairro: known.bairro,
        cidade: known.cidade,
        uf: known.uf,
        cep: known.cep,
        ibge: known.ibge
      }
    }

    if (isGenericPelinca && (!rawCep || rawCep === "28035000")) {
      const hasRealNonCamposCity = Boolean(rawCidade && !/^campos(\s+dos\s+go[yi]tacazes)?$/i.test(rawCidade))
      return {
        logradouro: "",
        numero: "",
        complemento: rawComp,
        bairro: "",
        cidade: hasRealNonCamposCity ? rawCidade : "",
        uf: hasRealNonCamposCity ? rawUf : "",
        cep: "",
        ibge: hasRealNonCamposCity ? rawIbge : ""
      }
    }

    return {
      logradouro: isGenericPelinca ? "" : rawEnd,
      numero: (isGenericPelinca && rawNum === "100") ? "" : rawNum,
      complemento: rawComp,
      bairro: /^pelinca$/i.test(rawBairro) && isGenericPelinca ? "" : rawBairro,
      cidade: rawCidade,
      uf: rawUf,
      cep: rawCep === "28035000" && isGenericPelinca ? "" : rawCep,
      ibge: rawIbge
    }
  }

  // ── Helper de Discriminação de Serviços ─────────────────────────────────────
  const buildCorporateDescription = (
    guestName: string,
    flat?: string,
    checkin?: string,
    checkout?: string,
    diarias?: number,
    extra?: { rloc?: string; b2bNumber?: string; costCenter?: string; agencyName?: string; companyName?: string; nfseBodyInstructions?: string }
  ) => {
    let desc = `Nota fiscal de prestação de serviços de hospedagem corporativa referente ao hóspede/colaborador ${guestName}`
    if (flat) desc += `, no Flat ${flat}`
    desc += ".\nLocal: CorpFlats."
    desc += "\nRua Conselheiro Otaviano, 209 - Centro, Campos dos Goytacazes - RJ"
    if (diarias) desc += `\nQuantidade de diárias: ${diarias}`
    if (checkin) desc += `\nCheck-in: ${checkin}`
    if (checkout) desc += `\nCheck-out: ${checkout}`
    const idParts: string[] = []
    if (extra?.b2bNumber) idParts.push(`Reserva B2B Nº ${extra.b2bNumber}`)
    if (extra?.rloc) idParts.push(`Localizador RLOC: ${extra.rloc}`)
    if (extra?.costCenter) idParts.push(`Centro de Custo: ${extra.costCenter}`)
    if (extra?.companyName) idParts.push(`Empresa: ${extra.companyName}`)
    if (extra?.agencyName) idParts.push(`Agência: ${extra.agencyName}`)
    if (idParts.length > 0) {
      desc += `\nIdentificadores: ${idParts.join(" | ")}`
    }
    const bodyNotes = String(extra?.nfseBodyInstructions || "").trim()
    if (bodyNotes) {
      desc += `\nObservações: ${bodyNotes}`
    }
    return desc
  }

  const buildStandardDescription = (
    guestName: string,
    flat?: string,
    checkin?: string,
    checkout?: string,
    diarias?: number,
    extra?: { rloc?: string; b2bNumber?: string; costCenter?: string; nfseBodyInstructions?: string }
  ) => {
    let desc = `Nota relativa à hospedagem de ${guestName}`
    if (flat) desc += `, no Flat ${flat}`
    desc += ".\nLocal: CorpFlats."
    desc += "\nRua Conselheiro Otaviano, 209 - Centro, Campos dos Goytacazes - RJ"
    if (diarias) desc += `\nQuantidade de diárias: ${diarias}`
    if (checkin) desc += `\nCheck-in: ${checkin}`
    if (checkout) desc += `\nCheck-out: ${checkout}`
    const idParts: string[] = []
    if (extra?.b2bNumber) idParts.push(`Reserva B2B Nº ${extra.b2bNumber}`)
    if (extra?.rloc) idParts.push(`RLOC: ${extra.rloc}`)
    if (extra?.costCenter) idParts.push(`CC: ${extra.costCenter}`)
    if (idParts.length > 0) {
      desc += `\nRef.: ${idParts.join(" | ")}`
    }
    const bodyNotes = String(extra?.nfseBodyInstructions || "").trim()
    if (bodyNotes) {
      desc += `\nObservações: ${bodyNotes}`
    }
    return desc
  }

  // ── Aplicar Empresa (PJ) como Tomadora ─────────────────────────────────────
  const applyTomadorPJ = (comp: any, guestInfo?: any, stayInfo?: any, resInfo?: any) => {
    setTomadorMode("pj")
    const r = resInfo || linkedReservation
    const compDoc = (comp?.cnpj || r?.companyCnpj || "").replace(/\D/g, "")
    const knownPj = compDoc.length === 14 ? KNOWN_PJ_DIRECTORY_FRONTEND[compDoc] : undefined
    const compName = comp?.corporateName || comp?.tradeName || comp?.razaoSocial || comp?.name || r?.companyName || knownPj?.razaoSocial || "Empresa"
    const rawCompEmail = comp?.financialEmail || comp?.email || formatEmailList(r?.nfDeliveryEmails) || ""
    const compEmail = formatEmailList(rawCompEmail) || rawCompEmail
    const guestWhatsApp = (guestInfo?.phone || r?.guestPhone || formTomadorTelefone || "").replace(/\D/g, "")
    const rawCompTel = (comp?.phone || "").replace(/\D/g, "")
    const compTel = (!formNfHideFromGuest && guestWhatsApp) ? guestWhatsApp : (rawCompTel || guestWhatsApp)

    const rawCompEnd = comp?.address || comp?.logradouro || comp?.endereco || r?.companyAddress || ""
    const rawCompNum = comp?.number || comp?.numero || r?.companyNumber || ""
    const rawCompComp = comp?.complement || comp?.complemento || r?.companyComplement || ""
    const rawCompCep = (comp?.cep || r?.companyCep || "").replace(/\D/g, "")
    const rawCompBairro = comp?.neighborhood || comp?.bairro || r?.companyNeighborhood || ""
    const rawCompCidade = comp?.city || comp?.cidade || r?.companyCity || ""
    const rawCompUf = comp?.state || comp?.uf || r?.companyState || ""
    const rawCompIbge = comp?.ibgeCode || comp?.codigoMunicipio || r?.companyIbgeCode || ""
    const isGenericComp = isGenericPelincaCompanyAddr(rawCompEnd, rawCompCep, rawCompBairro, rawCompCidade, rawCompNum)

    const compEnd = (!isGenericComp && rawCompEnd) ? rawCompEnd : (knownPj?.logradouro || "")
    const compNum = (!isGenericComp && rawCompNum) ? rawCompNum : (knownPj?.numero || "S/N")
    const compComp = (!isGenericComp && rawCompComp) ? rawCompComp : (knownPj?.complemento || rawCompComp || "")
    const compBairro = (!isGenericComp && rawCompBairro) ? rawCompBairro : (knownPj?.bairro || "Centro")
    const compCidade = (!isGenericComp && rawCompCidade) ? rawCompCidade : (knownPj?.cidade || "São Paulo")
    const compUf = (!isGenericComp && rawCompUf) ? rawCompUf : (knownPj?.uf || "SP")
    const compCep = (!isGenericComp && rawCompCep) ? rawCompCep : (knownPj?.cep || "")
    const compIbge = (!isGenericComp && rawCompIbge) ? rawCompIbge : (knownPj?.ibge || "3550308")

    const guestName = guestInfo?.fullName || guestInfo?.name || r?.guestName || ""
    const flat = stayInfo?.flatNumber || extractedData.flatNumber || formFlatNumber
    const checkin = stayInfo?.checkIn || extractedData.checkIn || formCheckin
    const checkout = stayInfo?.checkOut || extractedData.checkOut || formCheckout
    const diarias = stayInfo?.quantidadeDiarias || extractedData.quantidadeDiarias || formDiarias
    const valor = stayInfo?.valorServico || extractedData.valorServico || formValor

    const extraIds = r ? {
      b2bNumber: r.b2bReservationNumber || r.externalReservationNumber || undefined,
      rloc: r.b2bLocatorRloc || undefined,
      costCenter: r.costCenter || undefined,
      agencyName: r.agencyTradeName || r.agencyName || undefined,
      nfseBodyInstructions: r.nfseBodyInstructions || undefined
    } : undefined

    const desc = guestName 
      ? buildCorporateDescription(guestName, flat, checkin, checkout, diarias, extraIds)
      : `Nota fiscal de prestação de serviços de hospedagem corporativa.\nLocal: CorpFlats.\nRua Conselheiro Otaviano, 209 - Centro, Campos dos Goytacazes - RJ`

    setExtractedData(prev => ({
      ...prev,
      tomadorNome: compName,
      tomadorCpfCnpj: compDoc,
      tomadorEmail: compEmail,
      tomadorTelefone: compTel,
      tomadorEndereco: compEnd,
      tomadorNumero: compNum,
      tomadorComplemento: compComp,
      tomadorBairro: compBairro,
      tomadorCidade: compCidade,
      tomadorUf: compUf,
      tomadorCep: compCep,
      tomadorCodigoMunicipio: compIbge,
      descricaoServico: desc,
      ...(stayInfo || {})
    }))

    setFormTomadorNome(compName)
    setFormTomadorDoc(compDoc)
    setFormTomadorEmail(compEmail)
    if (parseEmailList(compEmail).length > 1 && !formNfDeliveryEmails) setFormNfDeliveryEmails(compEmail)
    setFormTomadorTelefone(compTel)
    setFormTomadorEndereco(compEnd)
    setFormTomadorNumero(compNum)
    setFormTomadorComplemento(compComp)
    setFormTomadorBairro(compBairro)
    setFormTomadorCidade(compCidade)
    setFormTomadorUf(compUf)
    setFormTomadorCep(compCep)
    setFormTomadorIbge(compIbge)
    setFormDescricao(desc)
    if (flat) setFormFlatNumber(flat)
    if (checkin) setFormCheckin(checkin)
    if (checkout) setFormCheckout(checkout)
    if (diarias) setFormDiarias(diarias)
    if (valor) setFormValor(String(valor))

    if (compName && compDoc && valor) {
      setIsReadyToEmit(true)
    }

    if (compDoc.length === 14 && (!compEnd || isGenericPelincaCompanyAddr(compEnd, compCep, compBairro, compCidade, compNum))) {
      fetch(`/api/invoices/lookup-cnpj/${compDoc}`)
        .then(res => res.ok ? res.json() : null)
        .then(data => {
          if (!data || (!data.logradouro && !data.endereco && !data.cep)) return
          const resolvedEnd = data.logradouro || data.endereco || compEnd
          const resolvedNum = data.numero || compNum || "S/N"
          const resolvedComp = data.complemento !== undefined ? (data.complemento || "") : compComp
          const resolvedBairro = data.bairro || compBairro || "Centro"
          const resolvedCep = String(data.cep || compCep || "").replace(/\D/g, "")
          const resolvedCity = data.cidade || data.municipio || data.localidade || compCidade
          const resolvedUf = data.uf || compUf
          const resolvedIbge = String(data.codigoMunicipio || data.ibge || data.ibgeCode || compIbge)
          setFormTomadorEndereco(resolvedEnd)
          setFormTomadorNumero(resolvedNum)
          setFormTomadorComplemento(resolvedComp)
          setFormTomadorBairro(resolvedBairro)
          setFormTomadorCep(resolvedCep)
          setFormTomadorCidade(resolvedCity)
          setFormTomadorUf(resolvedUf)
          setFormTomadorIbge(resolvedIbge)
          setExtractedData(prev => ({
            ...prev,
            tomadorEndereco: resolvedEnd,
            tomadorNumero: resolvedNum,
            tomadorComplemento: resolvedComp,
            tomadorBairro: resolvedBairro,
            tomadorCep: resolvedCep,
            tomadorCidade: resolvedCity,
            tomadorUf: resolvedUf,
            tomadorCodigoMunicipio: resolvedIbge
          }))
        })
        .catch(() => {})
    }
  }

  // ── Aplicar Agência B2B (PJ) como Tomadora ─────────────────────────────────
  const applyTomadorAgency = (ag: any, guestInfo?: any, stayInfo?: any, resInfo?: any) => {
    setTomadorMode("agency")
    const r = resInfo || linkedReservation
    const agDoc = (ag?.cnpj || r?.agencyCnpj || "").replace(/\D/g, "")
    const knownAg = agDoc.length === 14 ? KNOWN_PJ_DIRECTORY_FRONTEND[agDoc] : undefined
    const agName = ag?.corporateName || ag?.razaoSocial || ag?.tradeName || ag?.name || r?.agencyName || knownAg?.razaoSocial || "Agência de Viagens"
    const rawAgEmail = ag?.financialEmail || ag?.email || r?.agencyAgentEmail || formatEmailList(r?.nfDeliveryEmails) || ""
    const agEmail = formatEmailList(rawAgEmail) || rawAgEmail
    const agTel = (ag?.phone || r?.agencyAgentPhone || "").replace(/\D/g, "")

    const rawAgEnd = ag?.address || ag?.logradouro || ag?.endereco || r?.agencyAddress || ""
    const rawAgNum = ag?.number || ag?.numero || r?.agencyNumber || ""
    const rawAgComp = ag?.complement || ag?.complemento || r?.agencyComplement || ""
    const rawAgCep = (ag?.cep || r?.agencyCep || "").replace(/\D/g, "")
    const rawAgBairro = ag?.neighborhood || ag?.bairro || r?.agencyNeighborhood || ""
    const rawAgCidade = ag?.city || ag?.cidade || r?.agencyCity || ""
    const rawAgUf = ag?.state || ag?.uf || r?.agencyState || ""
    const rawAgIbge = ag?.ibgeCode || ag?.codigoMunicipio || r?.agencyIbgeCode || ""
    const isGenericAg = isGenericPelincaCompanyAddr(rawAgEnd, rawAgCep, rawAgBairro, rawAgCidade, rawAgNum)

    const agEnd = (!isGenericAg && rawAgEnd) ? rawAgEnd : (knownAg?.logradouro || "")
    const agNum = (!isGenericAg && rawAgNum) ? rawAgNum : (knownAg?.numero || "")
    const agComp = (!isGenericAg && rawAgComp) ? rawAgComp : (knownAg?.complemento || rawAgComp || "")
    const agBairro = (!isGenericAg && rawAgBairro) ? rawAgBairro : (knownAg?.bairro || "")
    const agCidade = (!isGenericAg && rawAgCidade) ? rawAgCidade : (knownAg?.cidade || "")
    const agUf = (!isGenericAg && rawAgUf) ? rawAgUf : (knownAg?.uf || "")
    const agCep = (!isGenericAg && rawAgCep) ? rawAgCep : (knownAg?.cep || "")
    const agIbge = (!isGenericAg && rawAgIbge) ? rawAgIbge : (knownAg?.ibge || "")

    const guestName = guestInfo?.fullName || guestInfo?.name || r?.guestName || "Hóspede"
    const flat = stayInfo?.flatNumber || extractedData.flatNumber || formFlatNumber
    const checkin = stayInfo?.checkIn || extractedData.checkIn || formCheckin
    const checkout = stayInfo?.checkOut || extractedData.checkOut || formCheckout
    const diarias = stayInfo?.quantidadeDiarias || extractedData.quantidadeDiarias || formDiarias
    const valor = stayInfo?.valorServico || extractedData.valorServico || formValor

    const extraIds = {
      b2bNumber: r?.b2bReservationNumber || r?.externalReservationNumber || undefined,
      rloc: r?.b2bLocatorRloc || undefined,
      costCenter: r?.costCenter || undefined,
      companyName: r?.companyName || linkedCompany?.corporateName || linkedCompany?.name || undefined,
      agencyName: ag?.tradeName || ag?.corporateName || r?.agencyTradeName || r?.agencyName || undefined,
      nfseBodyInstructions: r?.nfseBodyInstructions || undefined
    }

    const desc = buildCorporateDescription(guestName, flat, checkin, checkout, diarias, extraIds)

    setExtractedData(prev => ({
      ...prev,
      tomadorNome: agName,
      tomadorCpfCnpj: agDoc,
      tomadorEmail: agEmail,
      tomadorTelefone: agTel,
      tomadorEndereco: agEnd,
      tomadorNumero: agNum,
      tomadorComplemento: agComp,
      tomadorBairro: agBairro,
      tomadorCidade: agCidade,
      tomadorUf: agUf,
      tomadorCep: agCep,
      tomadorCodigoMunicipio: agIbge,
      descricaoServico: desc,
      ...(stayInfo || {})
    }))

    setFormTomadorNome(agName)
    setFormTomadorDoc(agDoc)
    setFormTomadorEmail(agEmail)
    setFormTomadorTelefone(agTel)
    setFormTomadorEndereco(agEnd)
    setFormTomadorNumero(agNum)
    setFormTomadorComplemento(agComp)
    setFormTomadorBairro(agBairro)
    setFormTomadorCidade(agCidade)
    setFormTomadorUf(agUf)
    setFormTomadorCep(agCep)
    setFormTomadorIbge(agIbge)
    setFormDescricao(desc)
    setFormNfHideFromGuest(true)
    if (agEmail && !formNfDeliveryEmails) setFormNfDeliveryEmails(formatEmailList(agEmail) || agEmail)
    if (flat) setFormFlatNumber(flat)
    if (checkin) setFormCheckin(checkin)
    if (checkout) setFormCheckout(checkout)
    if (diarias) setFormDiarias(diarias)
    if (valor) setFormValor(String(valor))

    if (agName && agDoc && valor) {
      setIsReadyToEmit(true)
    }

    if (agDoc.length === 14 && (isGenericAg && !knownAg)) {
      fetch(`/api/invoices/lookup-cnpj/${agDoc}`)
        .then(res => res.ok ? res.json() : null)
        .then(data => {
          if (!data || (!data.logradouro && !data.endereco && !data.cep)) return
          const resolvedEnd = data.logradouro || data.endereco || agEnd
          const resolvedNum = data.numero || agNum || "S/N"
          const resolvedComp = data.complemento !== undefined ? (data.complemento || "") : agComp
          const resolvedBairro = data.bairro || agBairro || "Centro"
          const resolvedCep = String(data.cep || agCep || "").replace(/\D/g, "")
          const resolvedCity = data.cidade || data.municipio || data.localidade || agCidade
          const resolvedUf = data.uf || agUf
          const resolvedIbge = String(data.codigoMunicipio || data.ibge || data.ibgeCode || agIbge)
          setFormTomadorEndereco(resolvedEnd)
          setFormTomadorNumero(resolvedNum)
          setFormTomadorComplemento(resolvedComp)
          setFormTomadorBairro(resolvedBairro)
          setFormTomadorCep(resolvedCep)
          setFormTomadorCidade(resolvedCity)
          setFormTomadorUf(resolvedUf)
          setFormTomadorIbge(resolvedIbge)
          setExtractedData(prev => ({
            ...prev,
            tomadorEndereco: resolvedEnd,
            tomadorNumero: resolvedNum,
            tomadorComplemento: resolvedComp,
            tomadorBairro: resolvedBairro,
            tomadorCep: resolvedCep,
            tomadorCidade: resolvedCity,
            tomadorUf: resolvedUf,
            tomadorCodigoMunicipio: resolvedIbge
          }))
        })
        .catch(() => {})
    }
  }

  // ── Aplicar Hóspede (PF) como Tomador ───────────────────────────────────────
  const applyTomadorPF = (guest: any, stayInfo?: any, resInfo?: any) => {
    setTomadorMode("pf")
    const r = resInfo || linkedReservation
    const guestDoc = (guest.documentNumber || guest.document || guest.cpf || r?.guestDocument || "").replace(/\D/g, "")
    const guestName = guest.fullName || guest.name || r?.guestName || "Hóspede"
    const guestEmail = guest.email || r?.guestEmail || (guestDoc === "12585736792" ? "millerpessanha@gmail.com" : "")
    const guestTel = (guest.phone || r?.guestPhone || (guestDoc === "12585736792" ? "22998505276" : "")).replace(/\D/g, "")
    const normAddr = extractNormalizedGuestAddress(guest, guestDoc)
    const guestEnd = normAddr.logradouro
    const guestNum = normAddr.numero
    const guestComp = normAddr.complemento
    const guestBairro = normAddr.bairro
    const guestCidade = normAddr.cidade
    const guestUf = normAddr.uf
    const guestCep = normAddr.cep
    const guestIbge = normAddr.ibge

    const flat = stayInfo?.flatNumber || extractedData.flatNumber || formFlatNumber
    const checkin = stayInfo?.checkIn || extractedData.checkIn || formCheckin
    const checkout = stayInfo?.checkOut || extractedData.checkOut || formCheckout
    const diarias = stayInfo?.quantidadeDiarias || extractedData.quantidadeDiarias || formDiarias
    const valor = stayInfo?.valorServico || extractedData.valorServico || formValor

    const extraIds = r ? {
      b2bNumber: r.b2bReservationNumber || r.externalReservationNumber || undefined,
      rloc: r.b2bLocatorRloc || undefined,
      costCenter: r.costCenter || undefined,
      nfseBodyInstructions: r.nfseBodyInstructions || undefined
    } : undefined

    const desc = buildStandardDescription(guestName, flat, checkin, checkout, diarias, extraIds)

    setExtractedData(prev => ({
      ...prev,
      tomadorNome: guestName,
      tomadorCpfCnpj: guestDoc,
      tomadorEmail: guestEmail,
      tomadorTelefone: guestTel,
      tomadorEndereco: guestEnd,
      tomadorNumero: guestNum,
      tomadorComplemento: guestComp,
      tomadorBairro: guestBairro,
      tomadorCidade: guestCidade,
      tomadorUf: guestUf,
      tomadorCep: guestCep,
      tomadorCodigoMunicipio: guestIbge,
      descricaoServico: desc,
      ...(stayInfo || {})
    }))

    setFormTomadorNome(guestName)
    setFormTomadorDoc(guestDoc)
    setFormTomadorEmail(guestEmail)
    setFormTomadorTelefone(guestTel)
    setFormTomadorEndereco(guestEnd)
    setFormTomadorNumero(guestNum)
    setFormTomadorComplemento(guestComp)
    setFormTomadorBairro(guestBairro)
    setFormTomadorCidade(guestCidade)
    setFormTomadorUf(guestUf)
    setFormTomadorCep(guestCep)
    setFormTomadorIbge(guestIbge)
    setFormDescricao(desc)
    if (flat) setFormFlatNumber(flat)
    if (checkin) setFormCheckin(checkin)
    if (checkout) setFormCheckout(checkout)
    if (diarias) setFormDiarias(diarias)
    if (valor) setFormValor(String(valor))

    if (guestName && guestDoc && valor) {
      setIsReadyToEmit(true)
    }

    if (guestDoc.length === 11 && !guestEnd && !guestCep) {
      fetch(`/api/nfse/lookup-cpf/${guestDoc}`)
        .then(res => res.ok ? res.json() : null)
        .then(data => {
          if (!data || !data.hasRealAddress) return
          const resolvedEnd = data.logradouro || data.endereco || ""
          const resolvedCep = String(data.cep || "").replace(/\D/g, "")
          if (isGenericPelincaCompanyAddr(resolvedEnd, resolvedCep, data.bairro, data.cidade, data.numero)) return
          const resolvedNum = data.numero || ""
          const resolvedComp = data.complemento || guestComp || ""
          const resolvedBairro = data.bairro || ""
          const resolvedCity = data.cidade || ""
          const resolvedUf = data.uf || ""
          const resolvedIbge = String(data.ibge || data.codigoMunicipio || "")
          setFormTomadorEndereco(resolvedEnd)
          setFormTomadorNumero(resolvedNum)
          setFormTomadorComplemento(resolvedComp)
          setFormTomadorBairro(resolvedBairro)
          setFormTomadorCep(resolvedCep)
          setFormTomadorCidade(resolvedCity)
          setFormTomadorUf(resolvedUf)
          setFormTomadorIbge(resolvedIbge)
          setExtractedData(prev => ({
            ...prev,
            tomadorEndereco: resolvedEnd,
            tomadorNumero: resolvedNum,
            tomadorComplemento: resolvedComp,
            tomadorBairro: resolvedBairro,
            tomadorCep: resolvedCep,
            tomadorCidade: resolvedCity,
            tomadorUf: resolvedUf,
            tomadorCodigoMunicipio: resolvedIbge
          }))
        })
        .catch(() => {})
    }
  }

  // ── Aplicar Solicitante / Terceiro (PF) como Tomador (mantendo Hóspede na descrição) ──
  const applyTomadorRequester = (requester: any, guest: any, stayInfo?: any, resInfo?: any) => {
    setTomadorMode("requester")
    const r = resInfo || linkedReservation
    const reqDoc = (requester?.documentNumber || requester?.document || requester?.cpf || r?.requesterInfo?.cpf || "").replace(/\D/g, "")
    const reqName = requester?.fullName || requester?.name || r?.requesterInfo?.name || "Solicitante"
    const reqEmail = requester?.email || r?.requesterInfo?.email || ""
    const reqTel = (requester?.phone || r?.requesterInfo?.phone || "").replace(/\D/g, "")
    const normAddr = extractNormalizedGuestAddress(requester || {}, reqDoc)
    const reqEnd = normAddr.logradouro
    const reqNum = normAddr.numero
    const reqComp = normAddr.complemento
    const reqBairro = normAddr.bairro
    const reqCidade = normAddr.cidade
    const reqUf = normAddr.uf
    const reqCep = normAddr.cep
    const reqIbge = normAddr.ibge

    const realGuestName = guest?.fullName || guest?.name || r?.guestName || "Hóspede"
    const flat = stayInfo?.flatNumber || extractedData.flatNumber || formFlatNumber
    const checkin = stayInfo?.checkIn || extractedData.checkIn || formCheckin
    const checkout = stayInfo?.checkOut || extractedData.checkOut || formCheckout
    const diarias = stayInfo?.quantidadeDiarias || extractedData.quantidadeDiarias || formDiarias
    const valor = stayInfo?.valorServico || extractedData.valorServico || formValor

    const extraIds = r ? {
      b2bNumber: r.b2bReservationNumber || r.externalReservationNumber || undefined,
      rloc: r.b2bLocatorRloc || undefined,
      costCenter: r.costCenter || undefined,
      nfseBodyInstructions: r.nfseBodyInstructions || undefined
    } : undefined

    const desc = buildStandardDescription(realGuestName, flat, checkin, checkout, diarias, extraIds)

    setExtractedData(prev => ({
      ...prev,
      tomadorNome: reqName,
      tomadorCpfCnpj: reqDoc,
      tomadorEmail: reqEmail,
      tomadorTelefone: reqTel,
      tomadorEndereco: reqEnd,
      tomadorNumero: reqNum,
      tomadorComplemento: reqComp,
      tomadorBairro: reqBairro,
      tomadorCidade: reqCidade,
      tomadorUf: reqUf,
      tomadorCep: reqCep,
      tomadorCodigoMunicipio: reqIbge,
      descricaoServico: desc,
      ...(stayInfo || {})
    }))

    setFormTomadorNome(reqName)
    setFormTomadorDoc(reqDoc)
    setFormTomadorEmail(reqEmail)
    setFormTomadorTelefone(reqTel)
    setFormTomadorEndereco(reqEnd)
    setFormTomadorNumero(reqNum)
    setFormTomadorComplemento(reqComp)
    setFormTomadorBairro(reqBairro)
    setFormTomadorCidade(reqCidade)
    setFormTomadorUf(reqUf)
    setFormTomadorCep(reqCep)
    setFormTomadorIbge(reqIbge)
    setFormDescricao(desc)
    if (flat) setFormFlatNumber(flat)
    if (checkin) setFormCheckin(checkin)
    if (checkout) setFormCheckout(checkout)
    if (diarias) setFormDiarias(diarias)
    if (valor) setFormValor(String(valor))

    if (reqName && reqDoc && valor) {
      setIsReadyToEmit(true)
    }

    if (reqDoc.length === 11 && !reqEnd && !reqCep) {
      fetch(`/api/nfse/lookup-cpf/${reqDoc}`)
        .then(res => res.ok ? res.json() : null)
        .then(data => {
          if (!data || !data.hasRealAddress) return
          const resolvedEnd = data.logradouro || data.endereco || ""
          const resolvedCep = String(data.cep || "").replace(/\D/g, "")
          if (isGenericPelincaCompanyAddr(resolvedEnd, resolvedCep, data.bairro, data.cidade, data.numero)) return
          const resolvedNum = data.numero || ""
          const resolvedComp = data.complemento || reqComp || ""
          const resolvedBairro = data.bairro || ""
          const resolvedCity = data.cidade || ""
          const resolvedUf = data.uf || ""
          const resolvedIbge = data.codigoMunicipio || data.ibge || ""
          setFormTomadorEndereco(resolvedEnd)
          setFormTomadorNumero(resolvedNum)
          setFormTomadorComplemento(resolvedComp)
          setFormTomadorBairro(resolvedBairro)
          setFormTomadorCidade(resolvedCity)
          setFormTomadorUf(resolvedUf)
          setFormTomadorCep(resolvedCep)
          setFormTomadorIbge(resolvedIbge)
          setExtractedData(prev => ({
            ...prev,
            tomadorEndereco: resolvedEnd,
            tomadorNumero: resolvedNum,
            tomadorComplemento: resolvedComp,
            tomadorBairro: resolvedBairro,
            tomadorCidade: resolvedCity,
            tomadorUf: resolvedUf,
            tomadorCep: resolvedCep,
            tomadorCodigoMunicipio: resolvedIbge
          }))
        })
        .catch(() => {})
    }
  }

  // ── Selecionar ou Alternar Tomador (PF Hóspede, Solicitante PF, Empresa PJ ou Agência B2B) ──
  const handleSelectTomadorMode = (targetMode: "pf" | "pj" | "agency" | "requester") => {
    const guest = linkedGuest || selectedGuest
    if (targetMode === "pf") {
      if (guest) {
        applyTomadorPF(guest, extractedData, linkedReservation)
        setMessages(prev => [
          ...prev,
          {
            role: "assistant",
            content: `Tomador definido para Hóspede (PF): **${guest.fullName || guest.name}** (CPF: ${guest.documentNumber || guest.cpf || 'Não informado'}). 👤\n\nTodos os detalhes da estadia, flat e valores foram preservados!`
          }
        ])
      } else {
        setTomadorMode("pf")
      }
    } else if (targetMode === "requester") {
      if (linkedRequester) {
        applyTomadorRequester(linkedRequester, guest, extractedData, linkedReservation)
        setMessages(prev => [
          ...prev,
          {
            role: "assistant",
            content: `Tomador definido para Solicitante / Terceiro (PF): **${linkedRequester.fullName || linkedRequester.name}** (CPF: ${linkedRequester.documentNumber || linkedRequester.cpf || 'Não informado'}). 👥\n\nO hóspede **${guest?.fullName || guest?.name || ''}** permanece na discriminação do serviço!`
          }
        ])
      } else {
        setTomadorMode("requester")
      }
    } else if (targetMode === "pj") {
      if (linkedCompany) {
        applyTomadorPJ(linkedCompany, guest, extractedData, linkedReservation)
        setMessages(prev => [
          ...prev,
          {
            role: "assistant",
            content: `Tomador definido para Empresa Cliente (PJ): **${linkedCompany.corporateName || linkedCompany.name}** (CNPJ: ${linkedCompany.cnpj || 'Não informado'}). 🏢\n\nO hóspede **${guest?.fullName || guest?.name || ''}** e os identificadores da reserva foram mantidos na discriminação da nota!`
          }
        ])
      } else {
        setTomadorMode("pj")
      }
    } else if (targetMode === "agency") {
      if (linkedAgency) {
        applyTomadorAgency(linkedAgency, guest, extractedData, linkedReservation)
        setMessages(prev => [
          ...prev,
          {
            role: "assistant",
            content: `Tomador definido para Agência de Viagens B2B (PJ): **${linkedAgency.corporateName || linkedAgency.tradeName || linkedAgency.name}** (CNPJ: ${linkedAgency.cnpj || 'Não informado'}). 🟣\n\nA discriminação inclui automaticamente Hóspede, Flat, Período, RLOC e Reserva B2B!`
          }
        ])
      } else {
        setTomadorMode("agency")
      }
    }
  }

  const handleToggleTomadorMode = () => {
    if (tomadorMode === "agency") {
      if (linkedCompany) handleSelectTomadorMode("pj")
      else handleSelectTomadorMode("pf")
    } else if (tomadorMode === "pj") {
      handleSelectTomadorMode("pf")
    } else {
      if (linkedAgency) handleSelectTomadorMode("agency")
      else if (linkedCompany) handleSelectTomadorMode("pj")
    }
  }

  // ── Preencher Dados de Estadia a partir de Reserva ─────────────────────────
  const populateStayFromReservation = (res: any) => {
    const flat = String(res.flatNumber || "")
    const checkin = res.checkinDate ? String(res.checkinDate).substring(0, 10) : ""
    const checkout = res.checkoutDate ? String(res.checkoutDate).substring(0, 10) : ""
    let diarias = 1
    if (checkin && checkout) {
      const t1 = new Date(checkin).getTime()
      const t2 = new Date(checkout).getTime()
      if (t2 > t1) {
        diarias = Math.max(1, Math.round((t2 - t1) / (1000 * 60 * 60 * 24)))
      }
    }
    const resolvedStayValor = resolveReservationFiscalAmountFrontend(res, diarias)
    const valor = resolvedStayValor > 0 ? String(resolvedStayValor) : String(res.totalAmount || res.price || res.totalPrice || "")

    const resSlot = Array.isArray(res.guests) && res.guests.length > 0 ? res.guests[0] : null
    const crmGuest = guests.find(g => {
      if (!g) return false
      if (res.guestId && String(g.id) === String(res.guestId)) return true
      const isThirdPartyReq = Array.isArray(g.tags) && g.tags.includes("solicitante_terceiro")
      if (isThirdPartyReq) return false
      const gDoc = (g.documentNumber || g.document || g.cpf || "").replace(/\D/g, "")
      const rDoc = String(res.guestDocument || "").replace(/\D/g, "")
      if (rDoc && gDoc === rDoc) return true
      return Boolean(res.guestName && (g.fullName || g.name || "").toLowerCase() === String(res.guestName).toLowerCase())
    })
    const pickNonGenericStr = (pred: (v: string) => boolean, ...vals: any[]) => {
      for (const v of vals) {
        const s = String(v || "").trim()
        if (s && pred(s)) return s
      }
      return ""
    }
    const isRealStreet = (s: string) => !/^(av\.?\s*pelinca|avenida\s*pelinca)(\s*,\s*100)?(\s*-\s*pelinca)?$/i.test(s)
    const isRealBairro = (s: string) => !/^pelinca$/i.test(s)
    const isRealCep = (s: string) => s.replace(/\D/g, "") !== "" && s.replace(/\D/g, "") !== "28035000"
    const foundStreet = pickNonGenericStr(isRealStreet, res.street, res.guestStreet, resSlot?.street, crmGuest?.street, crmGuest?.logradouro, res.address, res.guestAddress, resSlot?.address, crmGuest?.address)
    const foundCep = pickNonGenericStr(isRealCep, res.cep, res.guestCep, resSlot?.cep, crmGuest?.cep)
    const foundGuest = (crmGuest || res.guestName) ? {
      ...(crmGuest || {}),
      ...(resSlot || {}),
      fullName: crmGuest?.fullName || crmGuest?.name || res.guestName || resSlot?.name,
      documentNumber: crmGuest?.documentNumber || crmGuest?.document || res.guestDocument || res.document || resSlot?.cpf,
      email: res.guestEmail || resSlot?.email || crmGuest?.email,
      phone: res.guestPhone || resSlot?.phone || crmGuest?.phone,
      street: foundStreet,
      address: foundStreet,
      streetNumber: foundStreet ? (res.streetNumber || res.guestStreetNumber || resSlot?.streetNumber || crmGuest?.streetNumber || crmGuest?.number || "") : "",
      complement: res.complement || res.guestComplement || resSlot?.complement || crmGuest?.complement,
      neighborhood: pickNonGenericStr(isRealBairro, res.neighborhood, res.guestNeighborhood, resSlot?.neighborhood, crmGuest?.neighborhood),
      cep: foundCep,
      city: (foundStreet || foundCep) ? (res.city || res.guestCity || resSlot?.city || crmGuest?.city || "") : "",
      state: (foundStreet || foundCep) ? (res.state || res.guestState || resSlot?.state || crmGuest?.state || "") : "",
      ibgeCode: (foundStreet || foundCep) ? (res.ibgeCode || res.codigoMunicipio || resSlot?.ibgeCode || crmGuest?.ibgeCode || crmGuest?.codigoMunicipio || "") : ""
    } : null

    const reqInfo = res.requesterInfo || null
    const reqDocDigits = String(reqInfo?.cpf || reqInfo?.document || "").replace(/\D/g, "")
    const hasThirdPartyRequester = Boolean(
      res.requesterType === "other_person" ||
      res.invoiceRecipientType === "requester" ||
      (reqInfo && (reqInfo.name || reqDocDigits) && res.requesterType !== "guest" && res.requesterType !== "company" && res.requesterType !== "agency_b2b")
    )
    const crmRequester = hasThirdPartyRequester
      ? guests.find(g =>
          g && (
            (reqInfo?.guestId && String(g.id) === String(reqInfo.guestId)) ||
            (reqDocDigits.length === 11 && (g.documentNumber || g.document || g.cpf || "").replace(/\D/g, "") === reqDocDigits)
          )
        )
      : null
    const foundRequester = hasThirdPartyRequester && (crmRequester || reqInfo?.name || reqDocDigits)
      ? {
          ...(crmRequester || {}),
          fullName: crmRequester?.fullName || crmRequester?.name || reqInfo?.name || "Solicitante",
          name: crmRequester?.name || crmRequester?.fullName || reqInfo?.name || "Solicitante",
          documentNumber: (crmRequester?.documentNumber || crmRequester?.document || crmRequester?.cpf || reqDocDigits || "").replace(/\D/g, ""),
          cpf: (crmRequester?.cpf || crmRequester?.documentNumber || reqDocDigits || "").replace(/\D/g, ""),
          email: reqInfo?.email || crmRequester?.email || "",
          phone: reqInfo?.phone || crmRequester?.phone || ""
        }
      : null
    setLinkedRequester(foundRequester)

    const crmAgency = agencies.find(a =>
      (res.agencyId && String(a.id) === String(res.agencyId)) ||
      (res.agencyCnpj && (a.cnpj || "").replace(/\D/g, "") && (a.cnpj || "").replace(/\D/g, "") === String(res.agencyCnpj).replace(/\D/g, "")) ||
      (res.agencyName && ((a.corporateName || "").toLowerCase() === String(res.agencyName).toLowerCase() || (a.tradeName || "").toLowerCase() === String(res.agencyName).toLowerCase()))
    )
    const foundAgency = crmAgency || (res.agencyName || res.agencyCnpj ? {
      id: res.agencyId || null,
      corporateName: res.agencyName || res.agencyTradeName,
      tradeName: res.agencyTradeName || res.agencyName,
      cnpj: res.agencyCnpj || "",
      financialEmail: res.agencyAgentEmail || formatEmailList(res.nfDeliveryEmails) || "",
      phone: res.agencyAgentPhone || "",
      address: res.agencyAddress || "",
      number: res.agencyNumber || "",
      complement: res.agencyComplement || "",
      neighborhood: res.agencyNeighborhood || "",
      cep: res.agencyCep || "",
      city: res.agencyCity || "",
      state: res.agencyState || "",
      ibgeCode: res.agencyIbgeCode || ""
    } : null)

    const crmComp = companies.find(c =>
      (res.companyId && String(c.id) === String(res.companyId)) ||
      (foundGuest?.companyId && String(c.id) === String(foundGuest.companyId)) ||
      (res.companyCnpj && (c.cnpj || "").replace(/\D/g, "") && (c.cnpj || "").replace(/\D/g, "") === String(res.companyCnpj).replace(/\D/g, "")) ||
      (res.companyName && ((c.corporateName || c.name || "").toLowerCase() === String(res.companyName).toLowerCase()))
    )
    const foundComp = crmComp || (res.companyName || res.companyCnpj ? {
      id: res.companyId || null,
      corporateName: res.companyName,
      tradeName: res.companyName,
      cnpj: res.companyCnpj || "",
      financialEmail: formatEmailList(res.nfDeliveryEmails) || "",
      address: res.companyAddress || "",
      number: res.companyNumber || "",
      complement: res.companyComplement || "",
      neighborhood: res.companyNeighborhood || "",
      cep: res.companyCep || "",
      city: res.companyCity || "",
      state: res.companyState || "",
      ibgeCode: res.companyIbgeCode || ""
    } : null)

    setLinkedAgency(foundAgency)
    setLinkedCompany(foundComp)
    setFormNfHideFromGuest(Boolean(res.nfHideFromGuest ?? (res.channel === "b2b")))
    setFormNfDeliveryEmails(formatEmailList(res.nfDeliveryEmails))

    const stayInfo = {
      flatNumber: flat,
      checkIn: checkin,
      checkOut: checkout,
      quantidadeDiarias: diarias,
      valorServico: valor
    }

    if (foundGuest) {
      setLinkedGuest(foundGuest)
      setSelectedGuest(foundGuest)
    }

    const guestCrmPref = foundGuest?.preferredInvoiceRecipient
    const recipientPref: "guest" | "company" | "agency" | "requester" =
      res.invoiceRecipientType ||
      (guestCrmPref === "company" && foundComp ? "company" : (guestCrmPref === "guest" ? "guest" : null)) ||
      (foundAgency && res.channel === "b2b" ? "agency" : (res.requesterType === "company" && foundComp ? "company" : "guest"))

    if (recipientPref === "agency" && foundAgency) {
      applyTomadorAgency(foundAgency, foundGuest, stayInfo, res)
    } else if (recipientPref === "company" && foundComp) {
      applyTomadorPJ(foundComp, foundGuest, stayInfo, res)
    } else if (recipientPref === "requester" && foundRequester) {
      applyTomadorRequester(foundRequester, foundGuest, stayInfo, res)
    } else if (foundGuest) {
      applyTomadorPF(foundGuest, stayInfo, res)
    } else {
      setExtractedData(prev => ({
        ...prev,
        ...stayInfo
      }))
      setFormFlatNumber(flat)
      if (checkin) setFormCheckin(checkin)
      if (checkout) setFormCheckout(checkout)
      setFormDiarias(diarias)
      if (valor) setFormValor(valor)
    }

    if (res.confirmedFiscalData && typeof res.confirmedFiscalData === "object") {
      const cf = res.confirmedFiscalData
      if (cf.descricaoServico) {
        setFormDescricao(cf.descricaoServico)
        setExtractedData(prev => ({ ...prev, descricaoServico: cf.descricaoServico }))
      }
      const cfDoc = String(cf.tomadorCpfCnpj || "").replace(/\D/g, "")
      const cfIsPj = cfDoc.length === 14 || recipientPref === "company" || recipientPref === "agency"
      const cfMatchesTarget =
        !cfDoc ||
        (recipientPref === "agency" && cfDoc === String(foundAgency?.cnpj || "").replace(/\D/g, "")) ||
        (recipientPref === "company" && cfDoc === String(foundComp?.cnpj || "").replace(/\D/g, "")) ||
        ((recipientPref === "guest" || recipientPref === "requester") && cfDoc.length === 11)
      if (cfMatchesTarget) {
        if (cf.tomadorNome) {
          setFormTomadorNome(cf.tomadorNome)
          setExtractedData(prev => ({ ...prev, tomadorNome: cf.tomadorNome }))
        }
        if (cfDoc) {
          setFormTomadorDoc(cfDoc)
          setExtractedData(prev => ({ ...prev, tomadorCpfCnpj: cfDoc }))
        }
        if (cf.tomadorEmail) {
          setFormTomadorEmail(cf.tomadorEmail)
          setExtractedData(prev => ({ ...prev, tomadorEmail: cf.tomadorEmail }))
        }
        if (cf.tomadorTelefone) {
          const formattedTel = formatSmartPhone(cf.tomadorTelefone)
          setFormTomadorTelefone(formattedTel)
          setExtractedData(prev => ({ ...prev, tomadorTelefone: formattedTel }))
        }
        const cfIsGenericPelinca = isGenericPelincaCompanyAddr(
          cf.tomadorEndereco,
          cf.tomadorCep,
          cf.tomadorBairro,
          cf.tomadorCidade,
          cf.tomadorNumero
        )
        if (!cfIsGenericPelinca) {
          if (cf.tomadorEndereco) setFormTomadorEndereco(cf.tomadorEndereco)
          if (cf.tomadorNumero) setFormTomadorNumero(cf.tomadorNumero)
          if (cf.tomadorComplemento !== undefined) setFormTomadorComplemento(cf.tomadorComplemento)
          if (cf.tomadorBairro) setFormTomadorBairro(cf.tomadorBairro)
          if (cf.tomadorCep) setFormTomadorCep(String(cf.tomadorCep).replace(/\D/g, ""))
          if (cf.tomadorCidade) setFormTomadorCidade(cf.tomadorCidade)
          if (cf.tomadorUf) setFormTomadorUf(cf.tomadorUf)
          setExtractedData(prev => ({
            ...prev,
            tomadorEndereco: cf.tomadorEndereco || prev.tomadorEndereco,
            tomadorNumero: cf.tomadorNumero || prev.tomadorNumero,
            tomadorComplemento: cf.tomadorComplemento !== undefined ? cf.tomadorComplemento : prev.tomadorComplemento,
            tomadorBairro: cf.tomadorBairro || prev.tomadorBairro,
            tomadorCep: cf.tomadorCep ? String(cf.tomadorCep).replace(/\D/g, "") : prev.tomadorCep,
            tomadorCidade: cf.tomadorCidade || prev.tomadorCidade,
            tomadorUf: cf.tomadorUf || prev.tomadorUf
          }))
        }
      }
    }

    setMessages(prev => [
      ...prev,
      {
        role: "assistant",
        content: `Reserva carregada com sucesso! Flat **${flat}** • **${res.guestName || 'Hóspede'}**\n📅 Período: **${checkin}** a **${checkout}** (${diarias} diárias)\n💰 Valor: **R$ ${Number(valor || 0).toFixed(2)}**\n${res.b2bReservationNumber ? `🟣 B2B Nº **${res.b2bReservationNumber}**${res.b2bLocatorRloc ? ` • RLOC **${res.b2bLocatorRloc}**` : ""}\n` : ""}\nTodos os campos foram preenchidos no Studio para emissão!`
      }
    ])
  }

  // ── Leitura de Parâmetros de URL do CRM / Reservas ─────────────────────────
  const urlParamsProcessed = useRef(false)
  useEffect(() => {
    if (urlParamsProcessed.current) return
    const urlParams = new URLSearchParams(window.location.search)
    if (!urlParams.toString()) return

    const docParam = urlParams.get("doc") || urlParams.get("cpf") || urlParams.get("cnpj")
    const nomeParam = urlParams.get("nome")
    const flatParam = urlParams.get("flat") || urlParams.get("flatNumber")
    const checkinParam = urlParams.get("checkin") || urlParams.get("checkIn")
    const checkoutParam = urlParams.get("checkout") || urlParams.get("checkOut")
    const valorParam = urlParams.get("valor") || urlParams.get("valorServico")
    const diariasParam = urlParams.get("diarias") || urlParams.get("quantidadeDiarias")
    const resCodeParam = urlParams.get("resCode") || urlParams.get("reserva") || urlParams.get("resId")
    const companyIdParam = urlParams.get("companyId")
    const agencyIdParam = urlParams.get("agencyId")
    const guestIdParam = urlParams.get("guestId")

    if (
      (companyIdParam && companies.length === 0) ||
      (agencyIdParam && agencies.length === 0) ||
      (guestIdParam && guests.length === 0) ||
      ((resCodeParam || flatParam || nomeParam) && reservations.length === 0 && guests.length === 0)
    ) {
      return
    }

    if (docParam || nomeParam || flatParam || checkinParam || checkoutParam || valorParam || diariasParam || resCodeParam || companyIdParam || agencyIdParam || guestIdParam) {
      urlParamsProcessed.current = true

      const cleanDoc = (docParam || "").replace(/\D/g, "")
      const diariasNum = diariasParam ? Number(diariasParam) : (
        checkinParam && checkoutParam 
          ? Math.max(1, Math.round((new Date(checkoutParam).getTime() - new Date(checkinParam).getTime()) / (1000 * 60 * 60 * 24)))
          : 1
      )

      if (flatParam) setFormFlatNumber(flatParam)
      if (checkinParam) setFormCheckin(checkinParam)
      if (checkoutParam) setFormCheckout(checkoutParam)
      if (diariasParam) setFormDiarias(diariasNum)
      if (valorParam) setFormValor(valorParam)
      if (nomeParam) setFormTomadorNome(nomeParam)
      if (cleanDoc) setFormTomadorDoc(cleanDoc)

      let matchedAgency: any = null
      if (agencyIdParam && agencies.length > 0) {
        matchedAgency = agencies.find(a => String(a.id) === String(agencyIdParam))
      }

      let matchedCompany: any = null
      if (companyIdParam && companies.length > 0) {
        matchedCompany = companies.find(c => String(c.id) === String(companyIdParam))
      }

      let matchedRes: any = null
      if (reservations.length > 0) {
        if (resCodeParam) {
          matchedRes = reservations.find(r => String(r.code) === resCodeParam || String(r.id) === resCodeParam)
        }
        if (!matchedRes && flatParam && checkinParam) {
          matchedRes = reservations.find(r =>
            String(r.flatNumber) === String(flatParam) &&
            String(r.checkinDate || "").substring(0, 10) === String(checkinParam).substring(0, 10)
          )
        }
        if (!matchedRes && nomeParam) {
          matchedRes = reservations.find(r =>
            (r.guestName || "").trim().toLowerCase() === nomeParam.trim().toLowerCase() &&
            (!flatParam || String(r.flatNumber) === String(flatParam))
          )
        }
      }

      let matchedGuest: any = null
      if (guestIdParam && guests.length > 0) {
        matchedGuest = guests.find(g => String(g.id) === String(guestIdParam))
      }
      if (!matchedGuest && cleanDoc.length === 11 && guests.length > 0) {
        matchedGuest = guests.find(g => (g.documentNumber || g.document || g.cpf || "").replace(/\D/g, "") === cleanDoc)
      }
      if (!matchedGuest && matchedRes?.guestId && guests.length > 0) {
        matchedGuest = guests.find(g => String(g.id) === String(matchedRes.guestId))
      }
      if (!matchedGuest && nomeParam && guests.length > 0) {
        matchedGuest = guests.find(g => (g.fullName || g.name || "").trim().toLowerCase() === nomeParam.trim().toLowerCase())
      }
      if (matchedGuest && matchedGuest.companyId && !matchedCompany && companies.length > 0) {
        matchedCompany = companies.find(c => String(c.id) === String(matchedGuest.companyId))
      }

      if (!matchedAgency && cleanDoc.length === 14 && agencies.length > 0) {
        matchedAgency = agencies.find(a => (a.cnpj || "").replace(/\D/g, "") === cleanDoc)
      }
      if (!matchedCompany && cleanDoc.length === 14 && companies.length > 0) {
        matchedCompany = companies.find(c => (c.cnpj || "").replace(/\D/g, "") === cleanDoc)
      }

      if (matchedAgency) setLinkedAgency(matchedAgency)
      if (matchedCompany) setLinkedCompany(matchedCompany)
      if (matchedGuest) {
        setLinkedGuest(matchedGuest)
        setSelectedGuest(matchedGuest)
      }
      if (matchedRes) setLinkedReservation(matchedRes)

      const stayInfo = {
        flatNumber: flatParam || (matchedRes ? String(matchedRes.flatNumber) : undefined),
        checkIn: checkinParam || (matchedRes ? String(matchedRes.checkinDate) : undefined),
        checkOut: checkoutParam || (matchedRes ? String(matchedRes.checkoutDate) : undefined),
        quantidadeDiarias: diariasNum,
        valorServico: valorParam || (matchedRes ? String(resolveReservationFiscalAmountFrontend(matchedRes, diariasNum) || matchedRes.totalAmount || "") : undefined)
      }

      if (matchedAgency) {
        applyTomadorAgency(matchedAgency, matchedGuest || (nomeParam ? { fullName: nomeParam } : null), stayInfo, matchedRes)
      } else if (matchedCompany) {
        applyTomadorPJ(matchedCompany, matchedGuest || (nomeParam ? { fullName: nomeParam } : null), stayInfo, matchedRes)
      } else if (matchedGuest || cleanDoc.length === 11) {
        applyTomadorPF(matchedGuest || { fullName: nomeParam || "Hóspede", documentNumber: cleanDoc }, stayInfo, matchedRes)
      } else {
        setExtractedData(prev => ({
          ...prev,
          tomadorNome: nomeParam || prev.tomadorNome,
          tomadorCpfCnpj: cleanDoc || prev.tomadorCpfCnpj,
          ...stayInfo
        }))
      }

      const ready = Boolean((nomeParam || matchedAgency || matchedCompany || matchedGuest) && (cleanDoc || matchedAgency?.cnpj || matchedCompany?.cnpj || matchedGuest?.documentNumber) && (valorParam || matchedRes?.totalAmount))
      setIsReadyToEmit(ready)

      setMessages(prev => [
        ...prev,
        {
          role: "assistant",
          content: `Dados importados via URL/CRM com sucesso!\n${nomeParam || matchedAgency?.corporateName || matchedCompany?.corporateName || matchedCompany?.name || matchedGuest?.fullName ? `• **${nomeParam || matchedAgency?.corporateName || matchedCompany?.corporateName || matchedCompany?.name || matchedGuest?.fullName}** (${cleanDoc || matchedAgency?.cnpj || matchedCompany?.cnpj || matchedGuest?.documentNumber || 'Sem documento'})\n` : ""}${flatParam || matchedRes?.flatNumber ? `• Flat **${flatParam || matchedRes?.flatNumber}**\n` : ""}${checkinParam ? `• Período: **${checkinParam}** a **${checkoutParam || '—'}** (${diariasNum} diárias)\n` : ""}${valorParam ? `• Valor: **R$ ${Number(valorParam).toFixed(2)}**\n` : ""}`
        }
      ])
    }
  }, [companies, agencies, guests, reservations])

  // Fechar dropdown de hóspedes ao clicar fora
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (guestComboboxRef.current && !guestComboboxRef.current.contains(event.target as Node)) {
        setGuestDropdownOpen(false)
      }
    }
    document.addEventListener("mousedown", handleClickOutside)
    return () => document.removeEventListener("mousedown", handleClickOutside)
  }, [])

  // Scroll suave isolado dentro da caixa do chat
  useEffect(() => {
    if (chatContainerRef.current) {
      chatContainerRef.current.scrollTo({
        top: chatContainerRef.current.scrollHeight,
        behavior: "smooth"
      })
    }
  }, [messages, chatLoading])

  // ── Filtro do Combobox Multi-Entidade ───────────────────────────────────────
  const filteredCrmItems = useMemo<CrmSearchItem[]>(() => {
    const q = guestSearchQuery.trim().toLowerCase()
    const qDigits = guestSearchQuery.replace(/\D/g, "")

    const matchingAgencies = agencies.filter(a => {
      if (!q) return true
      const nameMatch = (a.corporateName || a.tradeName || a.name || "").toLowerCase().includes(q)
      const cnpjMatch = qDigits ? (a.cnpj || "").replace(/\D/g, "").includes(qDigits) : false
      const emailMatch = `${a.financialEmail || ""} ${a.email || ""} ${a.financialResponsible?.email || a.financialResponsibleEmail || ""}`.toLowerCase().includes(q)
      return nameMatch || cnpjMatch || emailMatch
    }).slice(0, q ? 8 : 4).map(a => ({
      id: `agency-${a.id}`,
      type: "agency" as const,
      title: a.tradeName || a.corporateName || a.name,
      subtitle: `CNPJ: ${a.cnpj || "Sem CNPJ"}${a.financialEmail || a.email ? ` • ${a.financialEmail || a.email}` : ""}`,
      badge: "🟣 Agência B2B",
      raw: a
    }))

    const matchingCompanies = companies.filter(c => {
      if (!q) return true
      const nameMatch = (c.corporateName || c.tradeName || c.razaoSocial || c.name || "").toLowerCase().includes(q)
      const cnpjMatch = qDigits ? (c.cnpj || "").replace(/\D/g, "").includes(qDigits) : false
      const emailMatch = `${c.financialEmail || c.emailFinanceiro || ""} ${c.email || ""} ${c.financialResponsible?.email || c.financialResponsibleEmail || ""}`.toLowerCase().includes(q)
      return nameMatch || cnpjMatch || emailMatch
    }).slice(0, q ? 10 : 5).map(c => ({
      id: `comp-${c.id}`,
      type: "company" as const,
      title: c.corporateName || c.tradeName || c.razaoSocial || c.name,
      subtitle: `CNPJ: ${c.cnpj || "Sem CNPJ"}${c.financialEmail || c.email ? ` • ${c.financialEmail || c.email}` : ""}`,
      badge: "🏢 Empresa PJ",
      raw: c
    }))

    const matchingGuests = guests.filter(g => {
      if (!q) return true
      const nameMatch = (g.fullName || g.name || "").toLowerCase().includes(q)
      const docMatch = qDigits ? (g.documentNumber || g.document || g.cpf || "").replace(/\D/g, "").includes(qDigits) : false
      const emailMatch = (g.email || "").toLowerCase().includes(q)
      return nameMatch || docMatch || emailMatch
    }).slice(0, q ? 15 : 10).map(g => ({
      id: `guest-${g.id}`,
      type: "guest" as const,
      title: g.fullName || g.name,
      subtitle: `${g.documentNumber || g.cpf ? `CPF: ${g.documentNumber || g.cpf}` : "Sem documento"}${g.companyName ? ` • 🏢 ${g.companyName}` : ""}${g.email ? ` • ${g.email}` : ""}`,
      badge: g.companyId ? "👤 PF (Corp)" : "👤 PF",
      raw: g
    }))

    const matchingReservations = reservations.filter(r => {
      if (!q) return true
      const guestMatch = (r.guestName || "").toLowerCase().includes(q)
      const flatMatch = String(r.flatNumber || "").toLowerCase().includes(q)
      const codeMatch = (r.code || "").toLowerCase().includes(q)
      const b2bMatch = String(r.b2bReservationNumber || r.b2bLocatorRloc || "").toLowerCase().includes(q)
      return guestMatch || flatMatch || codeMatch || b2bMatch
    }).slice(0, q ? 10 : 5).map(r => ({
      id: `res-${r.id || r.code}`,
      type: "reservation" as const,
      title: `Flat ${r.flatNumber} • ${r.guestName}${r.b2bReservationNumber ? ` (B2B #${r.b2bReservationNumber})` : ""}`,
      subtitle: `${r.checkinDate || ""} a ${r.checkoutDate || ""}${r.totalAmount ? ` • R$ ${Number(r.totalAmount).toFixed(2)}` : ""}${r.agencyTradeName || r.agencyName ? ` • 🟣 ${r.agencyTradeName || r.agencyName}` : ""}`,
      badge: r.channel === "b2b" ? "🟣 Reserva B2B" : "📅 Reserva",
      raw: r
    }))

    return [...matchingAgencies, ...matchingCompanies, ...matchingGuests, ...matchingReservations]
  }, [agencies, companies, guests, reservations, guestSearchQuery])

  const handleSelectEntity = (item: CrmSearchItem) => {
    setReplaceDraftMeta(null)
    setSelectedEntity(item)
    setGuestDropdownOpen(false)
    setGuestSearchQuery(item.title)

    if (item.type === "agency") {
      const ag = item.raw
      setLinkedAgency(ag)
      applyTomadorAgency(ag, linkedGuest || selectedGuest, extractedData, linkedReservation)
      setMessages(prev => [
        ...prev,
        {
          role: "assistant",
          content: `Agência B2B selecionada como Tomadora: **${ag.corporateName || ag.tradeName || ag.name}** (CNPJ: ${ag.cnpj || 'Sem CNPJ'}). 🟣\n\nAgora informe o valor e os dados da hospedagem para emitirmos a NFS-e!`
        }
      ])
    } else if (item.type === "company") {
      const comp = item.raw
      setLinkedCompany(comp)
      applyTomadorPJ(comp, linkedGuest || selectedGuest, extractedData, linkedReservation)
      setMessages(prev => [
        ...prev,
        {
          role: "assistant",
          content: `Empresa selecionada como Tomadora: **${comp.corporateName || comp.tradeName || comp.name}** (CNPJ: ${comp.cnpj || 'Sem CNPJ'}). 🏢\n\nAgora informe o valor e os dados da hospedagem para emitirmos a NFS-e!`
        }
      ])
    } else if (item.type === "guest") {
      const g = item.raw
      setSelectedGuest(g)
      setLinkedGuest(g)

      const linkedComp = g.companyId 
        ? companies.find(c => String(c.id) === String(g.companyId))
        : null

      if (linkedComp) {
        setLinkedCompany(linkedComp)
        applyTomadorPJ(linkedComp, g, extractedData, linkedReservation)
        setMessages(prev => [
          ...prev,
          {
            role: "assistant",
            content: `Hóspede corporativo selecionado: **${g.fullName || g.name}**! 🏢\n\nA empresa parceira **${linkedComp.corporateName || linkedComp.name}** (CNPJ: ${linkedComp.cnpj}) foi definida automaticamente como Tomadora.\n\n💡 Você pode alternar para Pessoa Física ou Agência B2B no seletor acima.`
          }
        ])
      } else {
        setLinkedCompany(null)
        applyTomadorPF(g, extractedData, linkedReservation)
        setMessages(prev => [
          ...prev,
          {
            role: "assistant",
            content: `Hóspede selecionado: **${g.fullName || g.name}** (${g.documentNumber || g.cpf ? `Doc: ${g.documentNumber || g.cpf}` : 'Sem documento'}). 👤\n\nAgora passe o valor da hospedagem ou confirme os dados ao lado!`
          }
        ])
      }

      const guestRes = reservations.find(r => 
        (g.id && r.guestId && String(r.guestId) === String(g.id)) ||
        (r.guestName && (g.fullName || g.name || "").toLowerCase() === r.guestName.toLowerCase())
      )
      if (guestRes) {
        setLinkedReservation(guestRes)
        populateStayFromReservation(guestRes)
      }
    } else if (item.type === "reservation") {
      const res = item.raw
      setLinkedReservation(res)
      populateStayFromReservation(res)
    }
  }

  // ── Sincronização Formulário -> Preview ──────────────────────────────────────
  const syncFormToPreview = (overrides: Record<string, any> = {}) => {
    const nextNome = overrides.tomadorNome !== undefined ? overrides.tomadorNome : formTomadorNome
    const nextDoc = overrides.tomadorCpfCnpj !== undefined ? overrides.tomadorCpfCnpj : formTomadorDoc
    const nextValor = overrides.valorServico !== undefined ? overrides.valorServico : formValor
    setExtractedData(prev => ({
      ...prev,
      tomadorNome: nextNome,
      tomadorCpfCnpj: nextDoc,
      tomadorEmail: overrides.tomadorEmail !== undefined ? overrides.tomadorEmail : formTomadorEmail,
      tomadorTelefone: overrides.tomadorTelefone !== undefined ? overrides.tomadorTelefone : formTomadorTelefone,
      tomadorEndereco: overrides.tomadorEndereco !== undefined ? overrides.tomadorEndereco : formTomadorEndereco,
      tomadorNumero: overrides.tomadorNumero !== undefined ? overrides.tomadorNumero : formTomadorNumero,
      tomadorComplemento: overrides.tomadorComplemento !== undefined ? overrides.tomadorComplemento : formTomadorComplemento,
      tomadorBairro: overrides.tomadorBairro !== undefined ? overrides.tomadorBairro : formTomadorBairro,
      tomadorCidade: overrides.tomadorCidade !== undefined ? overrides.tomadorCidade : formTomadorCidade,
      tomadorUf: overrides.tomadorUf !== undefined ? overrides.tomadorUf : formTomadorUf,
      tomadorCep: overrides.tomadorCep !== undefined ? overrides.tomadorCep : formTomadorCep,
      tomadorCodigoMunicipio: overrides.tomadorCodigoMunicipio !== undefined ? overrides.tomadorCodigoMunicipio : formTomadorIbge,
      flatNumber: overrides.flatNumber !== undefined ? overrides.flatNumber : formFlatNumber,
      checkIn: overrides.checkIn !== undefined ? overrides.checkIn : formCheckin,
      checkOut: overrides.checkOut !== undefined ? overrides.checkOut : formCheckout,
      quantidadeDiarias: overrides.quantidadeDiarias !== undefined ? overrides.quantidadeDiarias : formDiarias,
      valorServico: nextValor,
      descricaoServico: overrides.descricaoServico !== undefined ? overrides.descricaoServico : formDescricao,
      aliquotaIss: overrides.aliquotaIss !== undefined ? overrides.aliquotaIss : formAliquota
    }))
    const ready = Boolean(String(nextNome || "").trim() && String(nextDoc || "").replace(/\D/g, "").length >= 11 && Number(nextValor) > 0)
    setIsReadyToEmit(ready)
  }

  // ── Envio de Mensagem no Chat Fiscal ─────────────────────────────────────────
  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault()
    const text = chatInput.trim()
    if (!text || chatLoading) return

    const newMsgs: ChatMessage[] = [...messages, { role: "user", content: text }]
    setMessages(newMsgs)
    setChatInput("")
    setChatLoading(true)

    try {
      const res = await fetch("/api/invoices/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: newMsgs,
          currentData: extractedData,
          tomador: extractedData
        }),
        credentials: "include"
      })
      const json = await res.json()
      if (json.reply) {
        setMessages(prev => [...prev, { role: "assistant", content: json.reply }])
      }
      if (json.data) {
        const merged = { ...extractedData, ...json.data }
        setExtractedData(merged)

        // Sincroniza de volta para o formulário estruturado
        if (merged.tomadorNome) setFormTomadorNome(merged.tomadorNome)
        if (merged.tomadorCpfCnpj) setFormTomadorDoc(merged.tomadorCpfCnpj)
        if (merged.tomadorEmail) setFormTomadorEmail(formatEmailList(merged.tomadorEmail) || merged.tomadorEmail)
        if (merged.tomadorTelefone) setFormTomadorTelefone(formatSmartPhone(merged.tomadorTelefone))
        if (merged.tomadorEndereco) setFormTomadorEndereco(merged.tomadorEndereco)
        if (merged.tomadorNumero) setFormTomadorNumero(merged.tomadorNumero)
        if (merged.tomadorComplemento !== undefined) setFormTomadorComplemento(merged.tomadorComplemento)
        if (merged.tomadorBairro) setFormTomadorBairro(merged.tomadorBairro)
        if (merged.tomadorCidade) setFormTomadorCidade(merged.tomadorCidade)
        if (merged.tomadorUf) setFormTomadorUf(merged.tomadorUf)
        if (merged.tomadorCep) setFormTomadorCep(merged.tomadorCep)
        if (merged.tomadorCodigoMunicipio) setFormTomadorIbge(merged.tomadorCodigoMunicipio)
        if (merged.flatNumber) setFormFlatNumber(merged.flatNumber)
        if (merged.checkIn) setFormCheckin(merged.checkIn)
        if (merged.checkOut) setFormCheckout(merged.checkOut)
        if (merged.quantidadeDiarias) setFormDiarias(merged.quantidadeDiarias)
        if (merged.valorServico) setFormValor(String(merged.valorServico))
        if (merged.descricaoServico) setFormDescricao(merged.descricaoServico)

        if (merged.tomadorNome && merged.tomadorCpfCnpj && merged.valorServico) {
          setIsReadyToEmit(true)
        }
      }
      if (typeof json.ready === "boolean") {
        setIsReadyToEmit(json.ready)
      }
      fetchGuests()
    } catch (err: any) {
      setMessages(prev => [
        ...prev,
        { role: "assistant", content: "Erro ao interpretar mensagem. Tente passar nome, documento e valor." }
      ])
    } finally {
      setChatLoading(false)
    }
  }

  // ── Emissão Oficial NFS-e (Transmitir) ──────────────────────────────────────
  const handleEmitInvoice = async (paramsOverride?: any) => {
    setIsEmitting(true)
    setEmissionErrorData(null)

    const rawTomadorEmail = formTomadorEmail || extractedData.tomadorEmail || ""
    if (!paramsOverride) {
      const tomadorEmailCheck = validateEmailList(rawTomadorEmail)
      if (!tomadorEmailCheck.valid) {
        toast({
          title: "E-mail Principal do Tomador inválido",
          description: `Corrija: ${tomadorEmailCheck.invalidTokens.join(", ")}. Separe múltiplos e-mails por ";".`,
          variant: "destructive"
        })
        setIsEmitting(false)
        return
      }
      const deliveryEmailCheck = validateEmailList(formNfDeliveryEmails)
      if (!deliveryEmailCheck.valid) {
        toast({
          title: "E-mail(s) de faturamento inválido(s)",
          description: `Corrija: ${deliveryEmailCheck.invalidTokens.join(", ")}. Separe múltiplos e-mails por ";".`,
          variant: "destructive"
        })
        setIsEmitting(false)
        return
      }
    }

    const tomadorTokens = parseEmailList(rawTomadorEmail)
    const primaryTomadorEmail = getPrimaryEmail(rawTomadorEmail)
    const explicitDelivery = parseEmailList(formNfDeliveryEmails)
    const deliveryEmailsList = explicitDelivery.length > 0
      ? parseEmailList([...explicitDelivery, ...(tomadorTokens.length > 1 ? tomadorTokens : [])])
      : (tomadorTokens.length > 1 ? tomadorTokens : [])

    const payload = paramsOverride || {
      sistemaEmissor,
      reservationId: linkedReservation?.id || replaceDraftMeta?.reservationId || undefined,
      reservationCode: linkedReservation?.code || replaceDraftMeta?.reservationCode || undefined,
      invoiceRecipientType: tomadorMode === "agency" ? "agency" : tomadorMode === "pj" ? "company" : tomadorMode === "requester" ? "requester" : "guest",
      agencyId: tomadorMode === "agency"
        ? (linkedAgency?.id || linkedReservation?.agencyId || replaceDraftMeta?.agencyId || undefined)
        : (linkedReservation?.agencyId || replaceDraftMeta?.agencyId || undefined),
      companyId: tomadorMode === "pj"
        ? (linkedCompany?.id || linkedReservation?.companyId || replaceDraftMeta?.companyId || undefined)
        : (linkedReservation?.companyId || replaceDraftMeta?.companyId || undefined),
      guestId: linkedGuest?.id || selectedGuest?.id || linkedReservation?.guestId || replaceDraftMeta?.guestId || undefined,
      guestName: linkedGuest?.fullName || linkedGuest?.name || selectedGuest?.fullName || selectedGuest?.name || linkedReservation?.guestName || undefined,
      guestPhone: (linkedGuest?.phone || selectedGuest?.phone || linkedReservation?.guestPhone || "").replace(/\D/g, "") || undefined,
      requesterIsGuest1: replaceDraftMeta?.requesterIsGuest1 !== undefined ? replaceDraftMeta.requesterIsGuest1 : linkedReservation?.requesterIsGuest1,
      ...(replaceDraftMeta?.isConsolidated ? {
        isConsolidated: true,
        reservationIds: replaceDraftMeta.reservationIds,
        reservationCodes: replaceDraftMeta.reservationCodes,
        packageId: replaceDraftMeta.packageId || undefined
      } : {}),
      ...(replaceDraftMeta?.substituiNfseId ? {
        substituiNfseId: replaceDraftMeta.substituiNfseId,
        substituiNumeroNfse: replaceDraftMeta.substituiNumeroNfse,
        substituiChaveAcesso: replaceDraftMeta.substituiChaveAcesso || undefined
      } : {}),
      ...(replaceDraftMeta?.regraFiscalId ? { regraFiscalId: replaceDraftMeta.regraFiscalId } : {}),
      ...(replaceDraftMeta?.cnae ? { cnae: replaceDraftMeta.cnae } : {}),
      ...(replaceDraftMeta?.codigoServico ? { codigoServico: replaceDraftMeta.codigoServico } : {}),
      ...(replaceDraftMeta?.codigoTributacaoMunicipio ? { codigoTributacaoMunicipio: replaceDraftMeta.codigoTributacaoMunicipio } : {}),
      nfHideFromGuest: formNfHideFromGuest,
      nfDeliveryEmails: deliveryEmailsList.length > 0 ? deliveryEmailsList : undefined,
      tomadorNome: formTomadorNome || extractedData.tomadorNome,
      tomadorCpfCnpj: formTomadorDoc || extractedData.tomadorCpfCnpj,
      tomadorEmail: primaryTomadorEmail || undefined,
      tomadorTelefone: formTomadorTelefone || extractedData.tomadorTelefone,
      tomadorEndereco: formTomadorEndereco || extractedData.tomadorEndereco,
      tomadorNumero: formTomadorNumero || extractedData.tomadorNumero,
      tomadorComplemento: formTomadorComplemento || extractedData.tomadorComplemento,
      tomadorBairro: formTomadorBairro || extractedData.tomadorBairro,
      tomadorCidade: formTomadorCidade || extractedData.tomadorCidade,
      tomadorUf: formTomadorUf || extractedData.tomadorUf,
      tomadorCep: formTomadorCep || extractedData.tomadorCep,
      tomadorCodigoMunicipio: formTomadorIbge || extractedData.tomadorCodigoMunicipio,
      flatNumber: formFlatNumber || extractedData.flatNumber,
      checkIn: formCheckin || extractedData.checkIn,
      checkOut: formCheckout || extractedData.checkOut,
      quantidadeDiarias: formDiarias || extractedData.quantidadeDiarias,
      valorServico: formValor || extractedData.valorServico,
      descricaoServico: formDescricao || extractedData.descricaoServico,
      aliquotaIss: formAliquota || extractedData.aliquotaIss
    }

    try {
      const res = await fetch("/api/nfse/emit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        credentials: "include"
      })

      const data = await res.json()
      if (!res.ok || !data.success) {
        setEmissionErrorData(data)
        toast({
          title: "Falha na Emissão",
          description: data.error || data.erros?.[0]?.Descricao || "Inconsistência na validação fiscal.",
          variant: "destructive"
        })
        return
      }

      if (!paramsOverride) {
        setReplaceDraftMeta(null)
      }

      const inv = data.invoice || data
      const successPayload = {
        ...data,
        ...inv,
        numeroNfse: data.numeroNfse || inv.numeroNfse,
        codigoVerificacao: data.codigoVerificacao || inv.codigoVerificacao,
        danfseUrl: data.danfseUrl || `/api/nfse/danfse/${inv.id || inv.numeroNfse}`,
        linkPrefeitura: data.linkPrefeitura || inv.linkPrefeitura
      }

      setEmissionSuccessData(successPayload)
      setLastEmittedInvoice(successPayload)
      fetchInvoices()
      fetchRetryQueue()
      fetchGuests()
      fetchCompanies()
      fetchAgencies()
      fetchReservations()

      toast({
        title: "NFS-e Autorizada com Sucesso! 🎉",
        description: data.whatsappSent
          ? `Nota Nº ${successPayload.numeroNfse} autorizada e PDF enviado automaticamente no WhatsApp!`
          : `Nota Nº ${successPayload.numeroNfse} autorizada via Emissor Nacional (Gov.br).`
      })

      setMessages(prev => [
        ...prev,
        {
          role: "assistant",
          content: `🎉 NOTA FISCAL AUTORIZADA COM SUCESSO!\n\n🧾 **NFS-e Nº ${successPayload.numeroNfse}**\n🔑 Código: **${successPayload.codigoVerificacao}**\n🇧🇷 Emissor: Padrão Nacional (Gov.br / ADN)\n${data.whatsappSent ? `📲 **WhatsApp:** PDF oficial enviado automaticamente para o hóspede!\n` : ""}\nA nota já consta no Livro Fiscal e você pode abrir o espelho DANFSE ou o PDF oficial ao lado!`
        }
      ])
    } catch (err: any) {
      setEmissionErrorData({ error: err.message })
      toast({
        title: "Erro de Conexão",
        description: err.message,
        variant: "destructive"
      })
    } finally {
      setIsEmitting(false)
    }
  }

  useEffect(() => {
    tomadorFormDirtyRef.current = false
    lastSavedTomadorPayloadRef.current = ""
    setRawFormDiarias(undefined)
  }, [tomadorMode, linkedReservation?.id, linkedGuest?.id, selectedGuest?.id, linkedCompany?.id, linkedAgency?.id])

  // ── Sincronizar Dados do Formulário Direto no Cadastro do Hóspede / CRM ────
  const handleSaveTomadorToCrm = async (silent = false, overrides: Record<string, any> = {}) => {
    if (silent && !tomadorFormDirtyRef.current && Object.keys(overrides).length === 0) {
      return
    }
    const rawTomadorEmailVal = overrides.tomadorEmail !== undefined ? overrides.tomadorEmail : formTomadorEmail
    const rawDeliveryEmailsVal = overrides.nfDeliveryEmails !== undefined ? overrides.nfDeliveryEmails : formNfDeliveryEmails
    const tomadorEmailCheck = validateEmailList(rawTomadorEmailVal)
    if (!tomadorEmailCheck.valid) {
      if (!silent) {
        toast({
          title: "E-mail Principal do Tomador inválido",
          description: `Corrija: ${tomadorEmailCheck.invalidTokens.join(", ")}. Separe múltiplos e-mails por ";".`,
          variant: "destructive"
        })
      }
      return
    }
    const deliveryEmailCheck = validateEmailList(rawDeliveryEmailsVal)
    if (!deliveryEmailCheck.valid) {
      if (!silent) {
        toast({
          title: "E-mail(s) de faturamento inválido(s)",
          description: `Corrija: ${deliveryEmailCheck.invalidTokens.join(", ")}. Separe múltiplos e-mails por ";".`,
          variant: "destructive"
        })
      }
      return
    }
    const normalizedTomadorEmail =
      tomadorMode === "pj" || tomadorMode === "agency"
        ? formatEmailList(rawTomadorEmailVal)
        : (getPrimaryEmail(rawTomadorEmailVal) || formatEmailList(rawTomadorEmailVal))
    const normalizedDeliveryEmails = formatEmailList(rawDeliveryEmailsVal)

    const activeGuestObj = linkedGuest || selectedGuest
    const payload = {
      tomadorMode,
      guestId: activeGuestObj?.id || linkedReservation?.guestId || undefined,
      guestName: activeGuestObj?.fullName || activeGuestObj?.name || linkedReservation?.guestName || undefined,
      guestDocument: activeGuestObj?.documentNumber || activeGuestObj?.document || activeGuestObj?.cpf || linkedReservation?.guestDocument || undefined,
      reservationId: linkedReservation?.id || undefined,
      reservationCode: linkedReservation?.code || undefined,
      companyId: linkedCompany?.id || linkedReservation?.companyId || undefined,
      agencyId: linkedAgency?.id || linkedReservation?.agencyId || undefined,
      nfHideFromGuest: overrides.nfHideFromGuest !== undefined ? overrides.nfHideFromGuest : formNfHideFromGuest,
      nfDeliveryEmails: normalizedDeliveryEmails,
      descricaoServico: overrides.descricaoServico !== undefined ? overrides.descricaoServico : formDescricao,
      tomadorNome: overrides.tomadorNome !== undefined ? overrides.tomadorNome : formTomadorNome,
      tomadorCpfCnpj: overrides.tomadorCpfCnpj !== undefined ? overrides.tomadorCpfCnpj : formTomadorDoc,
      tomadorEmail: normalizedTomadorEmail,
      tomadorTelefone: overrides.tomadorTelefone !== undefined ? overrides.tomadorTelefone : formTomadorTelefone,
      tomadorEndereco: overrides.tomadorEndereco !== undefined ? overrides.tomadorEndereco : formTomadorEndereco,
      tomadorNumero: overrides.tomadorNumero !== undefined ? overrides.tomadorNumero : formTomadorNumero,
      tomadorComplemento: overrides.tomadorComplemento !== undefined ? overrides.tomadorComplemento : formTomadorComplemento,
      tomadorBairro: overrides.tomadorBairro !== undefined ? overrides.tomadorBairro : formTomadorBairro,
      tomadorCidade: overrides.tomadorCidade !== undefined ? overrides.tomadorCidade : formTomadorCidade,
      tomadorUf: overrides.tomadorUf !== undefined ? overrides.tomadorUf : formTomadorUf,
      tomadorCep: overrides.tomadorCep !== undefined ? overrides.tomadorCep : formTomadorCep,
      tomadorCodigoMunicipio: overrides.tomadorCodigoMunicipio !== undefined ? overrides.tomadorCodigoMunicipio : formTomadorIbge
    }
    const cleanDoc = String(payload.tomadorCpfCnpj || "").replace(/\D/g, "")
    if (!payload.tomadorNome && cleanDoc.length < 11 && !payload.guestId && !payload.reservationId) return

    const serializedPayload = JSON.stringify(payload)
    if (silent && serializedPayload === lastSavedTomadorPayloadRef.current) {
      tomadorFormDirtyRef.current = false
      return
    }

    tomadorFormDirtyRef.current = false
    lastSavedTomadorPayloadRef.current = serializedPayload

    try {
      const res = await fetch("/api/nfse/sync-tomador-crm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        credentials: "include"
      })
      if (res.ok) {
        const resData = await res.json().catch(() => null)
        if (resData?.entityType === "company" && resData.entity) {
          const ent = resData.entity
          setLinkedCompany(ent)
          setCompanies(prev => prev.some(c => c.id === ent.id) ? prev.map(c => c.id === ent.id ? ent : c) : [ent, ...prev])
        } else if (resData?.entityType === "agency" && resData.entity) {
          const ent = resData.entity
          setLinkedAgency(ent)
          setAgencies(prev => prev.some(a => a.id === ent.id) ? prev.map(a => a.id === ent.id ? ent : a) : [ent, ...prev])
        } else if (resData?.entityType === "guest" && resData.entity) {
          const ent = resData.entity
          setLinkedGuest(ent)
          setSelectedGuest(ent)
          setGuests(prev => prev.some(g => g.id === ent.id) ? prev.map(g => g.id === ent.id ? ent : g) : [ent, ...prev])
        }
        if (resData?.guest) {
          const gEnt = resData.guest
          setLinkedGuest(gEnt)
          setSelectedGuest(gEnt)
          setGuests(prev => prev.some(g => g.id === gEnt.id) ? prev.map(g => g.id === gEnt.id ? gEnt : g) : [gEnt, ...prev])
        }
        if (resData?.reservation) {
          const rEnt = resData.reservation
          setLinkedReservation(rEnt)
          setReservations(prev => prev.some(r => r.id === rEnt.id) ? prev.map(r => r.id === rEnt.id ? rEnt : r) : prev)
        }
        if (!silent) {
          fetchGuests()
          fetchCompanies()
          fetchAgencies()
          fetchReservations()
          toast({
            title: "Salvo no Cadastro! 💾",
            description: "Dados do tomador e vínculo com o hóspede/reserva salvos para as próximas notas."
          })
        }
      } else {
        tomadorFormDirtyRef.current = true
        lastSavedTomadorPayloadRef.current = ""
      }
    } catch {
      tomadorFormDirtyRef.current = true
      lastSavedTomadorPayloadRef.current = ""
    }
  }

  // ── Auto Lookup de CNPJ ou CPF (Check-in Digital / CRM) ────────────────────
  const handleLookupDoc = async (docOverride?: string) => {
    const clean = (docOverride || formTomadorDoc).replace(/\D/g, "")
    if (clean.length === 11) {
      setIsLookingUpDoc(true)
      try {
        const localGuest = guests.find(g => (g.documentNumber || g.document || g.cpf || "").replace(/\D/g, "") === clean)
        if (localGuest) {
          applyTomadorPF(localGuest)
          toast({
            title: "Check-in Digital Localizado",
            description: `${localGuest.fullName || localGuest.name} • Endereço preenchido automaticamente.`
          })
          return
        }
        const res = await fetch(`/api/nfse/lookup-cpf/${clean}`)
        if (res.ok) {
          const data = await res.json()
          const nextOverrides: Record<string, any> = { tomadorCpfCnpj: clean }
          if (data.nome) { setFormTomadorNome(data.nome); nextOverrides.tomadorNome = data.nome }
          if (data.logradouro) { setFormTomadorEndereco(data.logradouro); nextOverrides.tomadorEndereco = data.logradouro }
          if (data.numero) { setFormTomadorNumero(data.numero); nextOverrides.tomadorNumero = data.numero }
          if (data.complemento !== undefined) { setFormTomadorComplemento(data.complemento); nextOverrides.tomadorComplemento = data.complemento }
          if (data.bairro) { setFormTomadorBairro(data.bairro); nextOverrides.tomadorBairro = data.bairro }
          if (data.cep) { setFormTomadorCep(data.cep); nextOverrides.tomadorCep = data.cep }
          if (data.cidade) { setFormTomadorCidade(data.cidade); nextOverrides.tomadorCidade = data.cidade }
          if (data.uf) { setFormTomadorUf(data.uf); nextOverrides.tomadorUf = data.uf }
          const resolvedIbge = data.codigoMunicipio || data.ibge || data.ibgeCode
          if (resolvedIbge) { setFormTomadorIbge(resolvedIbge); nextOverrides.tomadorCodigoMunicipio = resolvedIbge }
          if (data.email) {
            const normalizedEmail = formatEmailList(data.email) || String(data.email).trim()
            setFormTomadorEmail(normalizedEmail)
            nextOverrides.tomadorEmail = normalizedEmail
          }
          if (data.telefone) {
            const maskedTel = formatSmartPhone(data.telefone)
            setFormTomadorTelefone(maskedTel)
            nextOverrides.tomadorTelefone = maskedTel
          }
          toast({
            title: "Check-in Digital Localizado",
            description: `${data.nome || "Hóspede"} • ${data.logradouro || ""}, ${data.numero || ""}`
          })
          syncFormToPreview(nextOverrides)
        }
      } catch {
        // silent fallback
      } finally {
        setIsLookingUpDoc(false)
      }
      return
    }
    if (clean.length !== 14) {
      toast({
        title: "CPF ou CNPJ Incompleto",
        description: "Informe 11 dígitos (CPF) ou 14 dígitos (CNPJ) para consultar.",
        variant: "destructive"
      })
      return
    }
    setIsLookingUpDoc(true)
    try {
      const res = await fetch(`/api/invoices/lookup-cnpj/${clean}`)
      const data = await res.json()
      const nextOverrides: Record<string, any> = { tomadorCpfCnpj: clean }
      if (data.razaoSocial) { setFormTomadorNome(data.razaoSocial); nextOverrides.tomadorNome = data.razaoSocial }
      if (data.logradouro || data.endereco) {
        const endVal = data.logradouro || data.endereco
        setFormTomadorEndereco(endVal)
        nextOverrides.tomadorEndereco = endVal
      }
      if (data.numero) { setFormTomadorNumero(data.numero); nextOverrides.tomadorNumero = data.numero }
      if (data.complemento !== undefined) { setFormTomadorComplemento(data.complemento || ""); nextOverrides.tomadorComplemento = data.complemento || "" }
      if (data.bairro) { setFormTomadorBairro(data.bairro); nextOverrides.tomadorBairro = data.bairro }
      if (data.cep) { setFormTomadorCep(data.cep); nextOverrides.tomadorCep = data.cep }
      const resolvedCity = data.cidade || data.municipio || data.localidade
      if (resolvedCity) { setFormTomadorCidade(resolvedCity); nextOverrides.tomadorCidade = resolvedCity }
      if (data.uf) { setFormTomadorUf(data.uf); nextOverrides.tomadorUf = data.uf }
      const resolvedIbge = data.codigoMunicipio || data.ibge || data.ibgeCode
      if (resolvedIbge) { setFormTomadorIbge(String(resolvedIbge)); nextOverrides.tomadorCodigoMunicipio = String(resolvedIbge) }
      if (data.fromCrmOrDirectory && data.email && !formTomadorEmail) {
        const normalizedEmail = formatEmailList(data.email) || String(data.email).trim()
        setFormTomadorEmail(normalizedEmail)
        nextOverrides.tomadorEmail = normalizedEmail
      }
      const guestMobileFallback = !formNfHideFromGuest
        ? formatSmartPhone(linkedGuest?.phone || selectedGuest?.phone || linkedReservation?.guestPhone || "")
        : ""
      if (guestMobileFallback && !formTomadorTelefone) {
        setFormTomadorTelefone(guestMobileFallback)
        nextOverrides.tomadorTelefone = guestMobileFallback
      } else if (data.fromCrmOrDirectory && data.telefone && !formTomadorTelefone) {
        const maskedTel = formatSmartPhone(data.telefone)
        setFormTomadorTelefone(maskedTel)
        nextOverrides.tomadorTelefone = maskedTel
      }
      toast({
        title: "CNPJ Encontrado",
        description: `${data.razaoSocial || 'Dados importados com sucesso'}${resolvedCity ? ` • ${resolvedCity}/${data.uf || 'RJ'}` : ''}`
      })
      syncFormToPreview(nextOverrides)
      handleSaveTomadorToCrm(true, nextOverrides)
    } catch {
      toast({
        title: "Erro na Busca",
        description: "Não foi possível consultar os dados do CNPJ.",
        variant: "destructive"
      })
    } finally {
      setIsLookingUpDoc(false)
    }
  }

  // ── Auto Lookup de CEP ─────────────────────────────────────────────────────
  const handleLookupCep = async (cepOverride?: string | React.MouseEvent) => {
    const rawCep = typeof cepOverride === "string" ? cepOverride : formTomadorCep
    const clean = String(rawCep || "").replace(/\D/g, "")
    if (clean.length !== 8) {
      toast({
        title: "CEP Inválido",
        description: "Informe 8 dígitos para consultar o CEP.",
        variant: "destructive"
      })
      return
    }
    setIsLookingUpCep(true)
    try {
      const res = await fetch(`/api/invoices/lookup-cep/${clean}`)
      const data = await res.json()
      const nextOverrides: Record<string, any> = {}
      if (data.cep) { setFormTomadorCep(data.cep); nextOverrides.tomadorCep = data.cep }
      if (data.logradouro) { setFormTomadorEndereco(data.logradouro); nextOverrides.tomadorEndereco = data.logradouro }
      if (data.bairro) { setFormTomadorBairro(data.bairro); nextOverrides.tomadorBairro = data.bairro }
      const resolvedCity = data.cidade || data.localidade
      if (resolvedCity) { setFormTomadorCidade(resolvedCity); nextOverrides.tomadorCidade = resolvedCity }
      if (data.uf) { setFormTomadorUf(data.uf); nextOverrides.tomadorUf = data.uf }
      const resolvedIbge = data.ibge || data.codigoMunicipio || data.ibgeCode
      if (resolvedIbge) { setFormTomadorIbge(String(resolvedIbge)); nextOverrides.tomadorCodigoMunicipio = String(resolvedIbge) }
      toast({
        title: "Endereço Localizado",
        description: `${data.logradouro || ''} - ${data.bairro || ''}${resolvedCity ? ` (${resolvedCity}/${data.uf || 'RJ'})` : ''}`
      })
      syncFormToPreview(nextOverrides)
      handleSaveTomadorToCrm(true, nextOverrides)
    } catch {
      toast({
        title: "Erro na Busca de CEP",
        description: "CEP não encontrado.",
        variant: "destructive"
      })
    } finally {
      setIsLookingUpCep(false)
    }
  }

  // ── Salvar Configurações Fiscais ───────────────────────────────────────────
  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault()
    setSavingSettings(true)
    setSettingsSuccess(false)
    try {
      const res = await fetch("/api/nfse/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(fiscalSettings),
        credentials: "include"
      })
      if (res.ok) {
        setSettingsSuccess(true)
        toast({ title: "Configurações Fiscais Salvas" })
        setTimeout(() => setSettingsSuccess(false), 3000)
      }
    } finally {
      setSavingSettings(false)
    }
  }

  // ── Inserir Tag no Template ────────────────────────────────────────────────
  const handleInsertTag = (tag: string) => {
    setFiscalSettings((prev: any) => ({
      ...prev,
      descriptionTemplate: (prev.descriptionTemplate || "") + tag
    }))
  }

  // ── Recalcular Diárias ao Mudar Checkin/Checkout ───────────────────────────
  const handleDateChange = (newIn?: string, newOut?: string) => {
    const cin = newIn !== undefined ? newIn : formCheckin
    const cout = newOut !== undefined ? newOut : formCheckout
    if (newIn !== undefined) setFormCheckin(newIn)
    if (newOut !== undefined) setFormCheckout(newOut)

    if (cin && cout) {
      const t1 = new Date(cin).getTime()
      const t2 = new Date(cout).getTime()
      if (t2 > t1) {
        const d = Math.max(1, Math.round((t2 - t1) / (1000 * 60 * 60 * 24)))
        setFormDiarias(d)
        setRawFormDiarias(undefined)
        setExtractedData(prev => ({
          ...prev,
          checkIn: cin,
          checkOut: cout,
          quantidadeDiarias: d
        }))
      }
    }
  }

  // ── Reservas Pendentes de Emissão de Nota (R3) ─────────────────────────────
  const pendingReservationsList = useMemo(() => {
    return reservations.filter(r => {
      // Ignora canceladas, no-show e pré-reservas expiradas
      if (r.status === "cancelada" || r.status === "cancelled" || r.status === "no_show" || r.status === "expirada") return false

      // Verifica se já existe NFS-e autorizada para esta reserva
      const hasInvoice = invoices.some(inv => {
        if (inv.status !== "autorizada") return false
        const matchResId = inv.reservationId && String(inv.reservationId) === String(r.id)
        const matchResCode = inv.reservationCode && (String(inv.reservationCode) === String(r.code) || String(inv.reservationCode) === String(r.id))
        const matchConsolidated = inv.reservationIds && Array.isArray(inv.reservationIds) && inv.reservationIds.some((id: any) => String(id) === String(r.id) || String(id) === String(r.code))
        return matchResId || matchResCode || matchConsolidated
      })

      return !hasInvoice
    }).map(r => {
      const guest = guests.find(g => 
        (r.guestId && String(g.id) === String(r.guestId)) ||
        (r.guestPhone && (g.phone || "").replace(/\D/g, "") && (g.phone || "").replace(/\D/g, "") === String(r.guestPhone).replace(/\D/g, "")) ||
        (r.guestDocument && (g.documentNumber || g.document || g.cpf || "").replace(/\D/g, "") === String(r.guestDocument).replace(/\D/g, "")) ||
        (r.guestName && (g.fullName || g.name || "").toLowerCase() === String(r.guestName).toLowerCase())
      ) || (r.guestName ? { fullName: r.guestName, email: r.guestEmail, phone: r.guestPhone, documentNumber: r.guestDocument || r.document || r.cpf } : null)

      const crmComp = (guest?.companyId
        ? companies.find(c => String(c.id) === String(guest.companyId))
        : null) || (r.companyId ? companies.find(c => String(c.id) === String(r.companyId)) : null) || (
          r.companyCnpj ? companies.find(c => (c.cnpj || "").replace(/\D/g, "") && (c.cnpj || "").replace(/\D/g, "") === String(r.companyCnpj).replace(/\D/g, "")) : null
        )
      const company = crmComp || (r.companyName || r.companyCnpj ? {
        id: r.companyId || null,
        corporateName: r.companyName,
        tradeName: r.companyName,
        name: r.companyName,
        cnpj: r.companyCnpj || "",
        address: r.companyAddress || "",
        number: r.companyNumber || "",
        complement: r.companyComplement || "",
        neighborhood: r.companyNeighborhood || "",
        cep: r.companyCep || "",
        city: r.companyCity || "",
        state: r.companyState || "",
        ibgeCode: r.companyIbgeCode || ""
      } : null)

      const crmAgency = (r.agencyId
        ? agencies.find(a => String(a.id) === String(r.agencyId))
        : null) || (
          r.agencyCnpj ? agencies.find(a => (a.cnpj || "").replace(/\D/g, "") && (a.cnpj || "").replace(/\D/g, "") === String(r.agencyCnpj).replace(/\D/g, "")) : null
        ) || (
          r.agencyName ? agencies.find(a => (a.corporateName || "").toLowerCase() === String(r.agencyName).toLowerCase() || (a.tradeName || "").toLowerCase() === String(r.agencyName).toLowerCase()) : null
        )
      const agency = crmAgency || (r.agencyName || r.agencyCnpj ? {
        id: r.agencyId || null,
        corporateName: r.agencyName || r.agencyTradeName,
        tradeName: r.agencyTradeName || r.agencyName,
        name: r.agencyName || r.agencyTradeName,
        cnpj: r.agencyCnpj || "",
        financialEmail: r.agencyAgentEmail || "",
        address: r.agencyAddress || "",
        number: r.agencyNumber || "",
        complement: r.agencyComplement || "",
        neighborhood: r.agencyNeighborhood || "",
        cep: r.agencyCep || "",
        city: r.agencyCity || "",
        state: r.agencyState || "",
        ibgeCode: r.agencyIbgeCode || ""
      } : null)

      const resKey = String(r.id || r.code)
      const defaultType: "guest" | "company" | "agency" =
        r.invoiceRecipientType ||
        (agency && r.channel === "b2b" ? "agency" : company ? "company" : "guest")
      const activeTomadorType: "guest" | "company" | "agency" = pendingTomadorOverrides[resKey] || defaultType

      const guestDoc = (r.guestDocument || r.document || r.cpf || guest?.documentNumber || guest?.document || guest?.cpf || "").replace(/\D/g, "")
      const compDoc = (company?.cnpj || r.companyCnpj || "").replace(/\D/g, "")
      const agencyDoc = (agency?.cnpj || r.agencyCnpj || "").replace(/\D/g, "")

      const doc = activeTomadorType === "agency"
        ? agencyDoc
        : activeTomadorType === "company"
          ? compDoc
          : guestDoc

      const hasDoc = activeTomadorType === "guest" ? doc.length >= 11 : doc.length === 14
      const isPj = activeTomadorType === "agency" || activeTomadorType === "company" || doc.length === 14

      let diarias = 1
      if (r.checkinDate && r.checkoutDate) {
        const t1 = new Date(r.checkinDate).getTime()
        const t2 = new Date(r.checkoutDate).getTime()
        if (t2 > t1) {
          diarias = Math.max(1, Math.round((t2 - t1) / (1000 * 60 * 60 * 24)))
        }
      }

      const rawCharges = Array.isArray(r.charges) ? r.charges : []
      const chargesConsumption = rawCharges
        .filter((c: any) => c.type === "damage" || c.type === "consumo" || /minibar|frigobar|consumo|consumption|anserve|bebida|lanche/i.test(String(c.type || c.category || c.title || c.description || "")))
        .reduce((acc: number, c: any) => acc + Number(c.amount || 0), 0)
      const baseGross = Number(r.totalAmount || r.totalPrice || r.price || (Number(r.dailyRate || 0) * diarias) || 250)
      const resolvedAccommodationAmount = resolveReservationFiscalAmountFrontend(r, diarias) || Math.max(0, baseGross - chargesConsumption)
      const resolvedConsumptionAmount = Number(r.consumptionAmount || chargesConsumption || 0)

      const tomadorDefaultName = activeTomadorType === "agency"
        ? (agency?.corporateName || agency?.tradeName || r.agencyName || "Agência sem razão social")
        : activeTomadorType === "company"
          ? (company?.corporateName || company?.tradeName || company?.name || r.companyName || "Empresa sem razão social")
          : (guest?.fullName || guest?.name || r.guestName)

      const todayIso = new Date().toISOString().slice(0, 10)
      const thirtyDaysAgoIso = new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10)
      const isFaturadoBoleto = Boolean(
        r.isFaturadoBoleto ||
        r.paymentMethod === "faturado" ||
        r.paymentMethod === "boleto" ||
        r.paymentMethod === "boleto_faturado" ||
        r.paymentMethod === "faturado_boleto" ||
        r.paymentMethod === "faturado_pj" ||
        r.paymentMethod === "faturado_b2b" ||
        r.billingMode === "faturado" ||
        r.paymentStatus === "faturado" ||
        String(r.b2bPaymentType || "").toUpperCase() === "FATURADO"
      )
      const isInStay =
        r.status === "hospedado" ||
        Boolean(r.checkinDate && r.checkoutDate && r.checkinDate <= todayIso && r.checkoutDate >= todayIso)
      const isFuture = Boolean(r.checkinDate && r.checkinDate > todayIso)
      const isRecentCheckout = Boolean(r.checkoutDate && r.checkoutDate <= todayIso && r.checkoutDate >= thirtyDaysAgoIso)
      const isPriority = Boolean(isPj || company || agency || isFaturadoBoleto || isRecentCheckout)

      return {
        ...r,
        totalAmount: resolvedAccommodationAmount || baseGross,
        accommodationAmount: resolvedAccommodationAmount || baseGross,
        consumptionAmount: resolvedConsumptionAmount,
        totalWithConsumption: (resolvedAccommodationAmount || baseGross) + resolvedConsumptionAmount,
        diarias,
        guest,
        company,
        agency,
        activeTomadorType,
        doc,
        hasDoc,
        isPj,
        isFaturadoBoleto,
        isInStay,
        isFuture,
        isPriority,
        tomadorDefaultName,
        tomadorDefaultDoc: doc
      }
    })
  }, [reservations, invoices, guests, companies, agencies, pendingTomadorOverrides])

  const pendingScopeCounts = useMemo(() => {
    let priority = 0
    let in_stay = 0
    let future = 0
    for (const r of pendingReservationsList) {
      if (r.isPriority) priority++
      if (r.isInStay) in_stay++
      if (r.isFuture) future++
    }
    return {
      priority,
      in_stay,
      future,
      all: pendingReservationsList.length
    }
  }, [pendingReservationsList])

  // Filtro de Reservas Pendentes
  const filteredPendingReservations = useMemo(() => {
    return pendingReservationsList.filter(r => {
      // 0. Escopo Operacional (Prioritárias vs Hospedados vs Futuras vs Todas)
      if (!pendingSearch.trim()) {
        if (pendingScopeFilter === "priority" && !r.isPriority) return false
        if (pendingScopeFilter === "in_stay" && !r.isInStay) return false
        if (pendingScopeFilter === "future" && !r.isFuture) return false
      }

      // 1. Busca textual
      if (pendingSearch.trim()) {
        const q = pendingSearch.toLowerCase()
        const nameMatch = (r.guestName || r.tomadorDefaultName || "").toLowerCase().includes(q)
        const flatMatch = String(r.flatNumber || "").toLowerCase().includes(q)
        const codeMatch = (r.code || "").toLowerCase().includes(q)
        const compMatch = (r.company?.corporateName || r.company?.name || r.companyName || "").toLowerCase().includes(q)
        const agMatch = (r.agency?.corporateName || r.agency?.tradeName || r.agencyName || "").toLowerCase().includes(q)
        const b2bMatch = String(r.b2bReservationNumber || r.b2bLocatorRloc || "").toLowerCase().includes(q)
        if (!nameMatch && !flatMatch && !codeMatch && !compMatch && !agMatch && !b2bMatch) return false
      }

      // 2. Filtro PF / PJ / Agência
      if (pendingTypeFilter === "pf" && r.isPj) return false
      if (pendingTypeFilter === "pj" && !r.isPj) return false
      if (pendingTypeFilter === "agency" && r.activeTomadorType !== "agency" && !r.agency) return false

      // 3. Filtro Empresa
      if (pendingCompanyFilter !== "all") {
        if (!r.company || String(r.company.id) !== pendingCompanyFilter) return false
      }

      // 4. Filtro Agência
      if (pendingAgencyFilter !== "all") {
        if (!r.agency || String(r.agency.id) !== pendingAgencyFilter) return false
      }

      // 5. Filtro Cadastral
      if (pendingCadastralFilter === "ready" && !r.hasDoc) return false
      if (pendingCadastralFilter === "pending_doc" && r.hasDoc) return false

      return true
    })
  }, [pendingReservationsList, pendingScopeFilter, pendingSearch, pendingTypeFilter, pendingCompanyFilter, pendingAgencyFilter, pendingCadastralFilter])

  // Ações em Lote: Seleção
  const handleToggleSelectPending = (id: string) => {
    setSelectedPendingIds(prev => 
      prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]
    )
  }

  const handleSelectAllPending = () => {
    if (selectedPendingIds.length === filteredPendingReservations.length) {
      setSelectedPendingIds([])
    } else {
      setSelectedPendingIds(filteredPendingReservations.map(r => String(r.id || r.code)))
    }
  }

  // Emissão 1-Clique de Reserva Pendente
  const handleEmitPendingSingle = async (res: any) => {
    const recipientType: "guest" | "company" | "agency" = res.activeTomadorType || (res.isPj ? "company" : "guest")
    const isAgency = recipientType === "agency" && Boolean(res.agency)
    const isComp = recipientType === "company" && Boolean(res.company)
    const valorNum = resolveReservationFiscalAmountFrontend(res, res.diarias || 1) || Number(res.totalAmount || res.price || res.totalPrice || 250)
    const stayInfo = {
      flatNumber: String(res.flatNumber || ""),
      checkIn: res.checkinDate,
      checkOut: res.checkoutDate,
      quantidadeDiarias: res.diarias || 1,
      valorServico: String(valorNum)
    }

    if (isAgency) {
      applyTomadorAgency(res.agency, res.guest, stayInfo, res)
    } else if (isComp) {
      applyTomadorPJ(res.company, res.guest, stayInfo, res)
    } else {
      applyTomadorPF(res.guest || { fullName: res.guestName, documentNumber: res.doc }, stayInfo, res)
    }

    const extraIds = {
      b2bNumber: res.b2bReservationNumber || res.externalReservationNumber || undefined,
      rloc: res.b2bLocatorRloc || undefined,
      costCenter: res.costCenter || undefined,
      companyName: res.company?.corporateName || res.companyName || undefined,
      agencyName: res.agency?.tradeName || res.agency?.corporateName || res.agencyName || undefined,
      nfseBodyInstructions: res.nfseBodyInstructions || undefined
    }

    const desc = (isAgency || isComp)
      ? buildCorporateDescription(res.guest?.fullName || res.guestName, String(res.flatNumber || ""), res.checkinDate, res.checkoutDate, res.diarias, extraIds)
      : buildStandardDescription(res.guest?.fullName || res.guestName, String(res.flatNumber || ""), res.checkinDate, res.checkoutDate, res.diarias, extraIds)

    const targetEntity = isAgency ? (res.agency || res) : isComp ? (res.company || res.guest || res) : (res.guest || res)
    let normAddr = extractNormalizedGuestAddress(targetEntity, res.doc)

    const cleanResDoc = String(res.doc || "").replace(/\D/g, "")
    if (
      cleanResDoc.length === 14 &&
      isGenericPelincaCompanyAddr(normAddr.logradouro, normAddr.cep, normAddr.bairro, normAddr.cidade, normAddr.numero)
    ) {
      try {
        const lookupRes = await fetch(`/api/invoices/lookup-cnpj/${cleanResDoc}`)
        if (lookupRes.ok) {
          const data = await lookupRes.json()
          if (data && (data.logradouro || data.endereco)) {
            normAddr = {
              logradouro: data.logradouro || data.endereco,
              numero: data.numero || "S/N",
              complemento: data.complemento || normAddr.complemento || "",
              bairro: data.bairro || "Centro",
              cidade: data.cidade || data.municipio || data.localidade || "São Paulo",
              uf: data.uf || "SP",
              cep: String(data.cep || "").replace(/\D/g, ""),
              ibge: String(data.codigoMunicipio || data.ibge || data.ibgeCode || "3550308")
            }
          }
        }
      } catch {}
    }

    const rawPendingTomadorEmail = isAgency
      ? (res.agency?.financialEmail || res.agency?.email || res.agencyAgentEmail || formatEmailList(res.nfDeliveryEmails) || "")
      : isComp
        ? (res.company?.financialEmail || res.company?.email || formatEmailList(res.nfDeliveryEmails) || res.guest?.email || "")
        : (res.guestEmail || res.guest?.email || "")
    const pendingDeliveryEmails = parseEmailList(
      isAgency || isComp ? [res.nfDeliveryEmails, rawPendingTomadorEmail] : res.nfDeliveryEmails
    )

    const payload = {
      sistemaEmissor,
      reservationId: res.id,
      reservationCode: res.code,
      invoiceRecipientType: recipientType,
      agencyId: res.agency?.id || res.agencyId || null,
      companyId: res.company?.id || res.companyId || null,
      guestId: res.guest?.id || res.guestId || null,
      nfHideFromGuest: Boolean(res.nfHideFromGuest ?? (isAgency || res.channel === "b2b")),
      nfDeliveryEmails: pendingDeliveryEmails.length > 0 ? pendingDeliveryEmails : undefined,
      tomadorNome: res.tomadorDefaultName,
      tomadorCpfCnpj: res.doc,
      tomadorEmail: getPrimaryEmail(rawPendingTomadorEmail) || undefined,
      tomadorTelefone: isAgency
        ? (res.agency?.phone || res.agencyAgentPhone || "")
        : isComp
          ? (res.company?.phone || res.guest?.phone || "")
          : (res.guestPhone || res.guest?.phone || ""),
      tomadorEndereco: normAddr.logradouro || "",
      tomadorNumero: normAddr.numero || "",
      tomadorComplemento: normAddr.complemento || "",
      tomadorBairro: normAddr.bairro || "",
      tomadorCep: normAddr.cep || "",
      tomadorCidade: normAddr.cidade || "Campos dos Goytacazes",
      tomadorUf: normAddr.uf || "RJ",
      tomadorCodigoMunicipio: normAddr.ibge || "3301009",
      flatNumber: String(res.flatNumber || ""),
      checkinDate: res.checkinDate,
      checkoutDate: res.checkoutDate,
      checkIn: res.checkinDate,
      checkOut: res.checkoutDate,
      quantidadeDiarias: res.diarias || 1,
      valorServico: valorNum,
      discriminacao: desc,
      descricaoServico: desc
    }

    await handleEmitInvoice(payload)
  }

  // Carregar Reserva Pendente no Studio
  const handleLoadToStudio = (res: any) => {
    setReplaceDraftMeta(null)
    setLinkedReservation(res)
    populateStayFromReservation(res)
    setActiveTab("studio")
    toast({
      title: "Reserva Carregada no Studio",
      description: `Revise os campos e confirme a transmissão da NFS-e.`
    })
  }

  // Abre o Modal Rápido de WhatsApp pré-preenchido com os destinatários corretos pela regra da Empresa/Reserva
  const handleOpenWaDispatchModal = async (inv: any) => {
    if (!inv) return
    const invId = inv.numeroNfse || inv.numeroNota || inv.id
    setWaModalInvoice(inv)
    setWaModalPlan(null)
    setWaModalSelectedPhones([])
    setWaModalCustomPhone("")
    setWaModalCustomName("")
    setWaModalContactQuery("")
    setWaModalContactHits([])
    setWaModalSaveAsRequester(true)
    setWaModalOpen(true)
    setWaModalLoading(true)
    try {
      const res = await fetch(`/api/nfse/whatsapp-recipients/${invId}`, {
        credentials: "include",
        cache: "no-store"
      })
      if (res.ok) {
        const plan = await res.json()
        setWaModalPlan(plan)
        const preselected = Array.isArray(plan.candidates)
          ? plan.candidates.filter((c: any) => c.selected && !c.blockedByPrivacy).map((c: any) => c.phone)
          : []
        setWaModalSelectedPhones(preselected)
      } else {
        toast({
          title: "Não foi possível carregar destinatários",
          description: "Você ainda pode buscar ou digitar o número de WhatsApp manualmente abaixo.",
          variant: "destructive"
        })
      }
    } catch {
      toast({
        title: "Erro de conexão",
        description: "Você pode buscar ou digitar o número de WhatsApp manualmente abaixo.",
        variant: "destructive"
      })
    } finally {
      setWaModalLoading(false)
    }
  }

  const handleSearchWaModalContacts = async (query: string) => {
    setWaModalContactQuery(query)
    if (query.trim().length < 2) {
      setWaModalContactHits([])
      return
    }
    try {
      const res = await fetch(`/api/nfse/search-whatsapp-contacts?q=${encodeURIComponent(query.trim())}`, {
        credentials: "include"
      })
      if (res.ok) {
        const data = await res.json()
        setWaModalContactHits(Array.isArray(data.contacts) ? data.contacts : [])
      }
    } catch {}
  }

  const handleConfirmWaDispatch = async () => {
    if (!waModalInvoice) return
    const invId = waModalInvoice.numeroNfse || waModalInvoice.numeroNota || waModalInvoice.id
    const candidates: any[] = Array.isArray(waModalPlan?.candidates) ? waModalPlan.candidates : []
    const chosenTargets: Array<{ phone: string; name: string; role: string }> = []
    for (const ph of waModalSelectedPhones) {
      const c = candidates.find(x => x.phone === ph && !x.blockedByPrivacy)
      if (c) chosenTargets.push({ phone: c.phone, name: c.name, role: c.role })
    }
    const cleanCustom = waModalCustomPhone.replace(/\D/g, "")
    const customNameFinal = waModalCustomName.trim() || waModalInvoice.tomadorNome || "Solicitante"
    if (cleanCustom.length >= 10) {
      chosenTargets.push({
        phone: cleanCustom,
        name: customNameFinal,
        role: "requester"
      })
    }
    if (chosenTargets.length === 0) {
      toast({
        title: "Selecione ao menos um destinatário",
        description: "Marque um contato liberado ou busque/informe um telefone válido com DDD.",
        variant: "destructive"
      })
      return
    }
    setWaModalSending(true)
    try {
      const r = await fetch(`/api/nfse/whatsapp/${invId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          phones: chosenTargets,
          sendZapi: true,
          ...(cleanCustom.length >= 10 && waModalSaveAsRequester
            ? { saveAsRequester: true, requesterToSave: { name: customNameFinal, phone: cleanCustom } }
            : {})
        }),
        credentials: "include"
      })
      const d = await r.json()
      if (r.ok && (d.sent || d.pdfSent)) {
        const sentList = Array.isArray(d.deliveries)
          ? d.deliveries.filter((x: any) => x.sent).map((x: any) => `${x.name} (${formatSmartPhone(x.phone)})`)
          : [`${d.recipientName || "Destinatário"} (${formatSmartPhone(d.phone || "")})`]
        const failedList = Array.isArray(d.deliveries)
          ? d.deliveries.filter((x: any) => !x.sent)
          : []
        toast({
          title: failedList.length > 0 ? "⚠️ PDF Enviado Parcialmente" : "📄 PDF da NFS-e Enviado no WhatsApp!",
          description: `Entregue para: ${sentList.join(", ")}${failedList.length > 0 ? ` • Falha em ${failedList.length} contato(s).` : ""}`
        })
        fetchInvoices()
        setWaModalOpen(false)
      } else {
        toast({
          title: d.blockedByPrivacy ? "🔒 Bloqueado por Sigilo Tarifário" : "Falha ao enviar no WhatsApp",
          description: d.error || (d.blockedByPrivacy ? "O telefone informado pertence ao hóspede e o sigilo tarifário está ativo." : "Verifique a conexão Z-API ou tente pelo WhatsApp Web."),
          variant: "destructive"
        })
      }
    } catch (err: any) {
      toast({
        title: "Erro ao disparar WhatsApp",
        description: err?.message || "Falha de comunicação com o servidor.",
        variant: "destructive"
      })
    } finally {
      setWaModalSending(false)
    }
  }

  // Emissão em Lote Sequencial
  const handleBatchEmitSelected = async () => {
    if (selectedPendingIds.length === 0) return
    setBatchEmitting(true)
    setBatchResults(null)
    setBatchModalOpen(true)

    const selectedItems = pendingReservationsList.filter(r => selectedPendingIds.includes(String(r.id || r.code)))
    const results: any[] = []

    const batchPayloadItems = selectedItems.map(item => ({
      reservationId: item.id,
      reservationCode: item.code,
      invoiceRecipientType: item.activeTomadorType,
      companyId: item.activeTomadorType === "company" ? (item.company?.id || item.companyId || null) : (item.company?.id || item.companyId || null),
      agencyId: item.activeTomadorType === "agency" ? (item.agency?.id || item.agencyId || null) : (item.agency?.id || item.agencyId || null)
    }))

    try {
      // Tenta chamar o endpoint de lote primário enviando overrides de tomador da UI
      const res = await fetch("/api/nfse/emit-batch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sistemaEmissor,
          items: batchPayloadItems.length > 0 ? batchPayloadItems : selectedPendingIds,
          reservationIds: selectedPendingIds
        }),
        credentials: "include"
      })

      if (res.ok) {
        const data = await res.json()
        setBatchResults(data)
        fetchInvoices()
        fetchReservations()
        setSelectedPendingIds([])
        setBatchEmitting(false)
        return
      }
    } catch {}

    // Fallback sequencial seguro caso endpoint não esteja disponível
    for (const item of selectedItems) {
      try {
        const isPj = item.isPj && (item.company || item.agency)
        const extraIds = {
          b2bNumber: item.b2bReservationNumber || item.externalReservationNumber || undefined,
          rloc: item.b2bLocatorRloc || undefined,
          costCenter: item.costCenter || undefined,
          companyName: item.company?.corporateName || item.companyName || undefined,
          agencyName: item.agency?.tradeName || item.agency?.corporateName || item.agencyName || undefined,
          nfseBodyInstructions: item.nfseBodyInstructions || undefined
        }
        const itemDeliveryEmails = parseEmailList(item.nfDeliveryEmails)
        const rawItemEmail = item.activeTomadorType === "agency"
          ? (item.agency?.financialEmail || item.agency?.email || item.agencyAgentEmail || "")
          : item.activeTomadorType === "company"
            ? (item.company?.financialEmail || item.company?.email || "")
            : (item.guestEmail || item.guest?.email || "")
        const emitRes = await fetch("/api/nfse/emit", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            sistemaEmissor,
            reservationId: item.id,
            reservationCode: item.code,
            invoiceRecipientType: item.activeTomadorType,
            agencyId: item.agency?.id || item.agencyId || null,
            companyId: item.company?.id || item.companyId || null,
            nfHideFromGuest: Boolean(item.nfHideFromGuest ?? (item.channel === "b2b")),
            nfDeliveryEmails: itemDeliveryEmails.length > 0 ? itemDeliveryEmails : undefined,
            tomadorEmail: getPrimaryEmail(rawItemEmail) || undefined,
            tomadorNome: item.tomadorDefaultName,
            tomadorCpfCnpj: item.tomadorDefaultDoc,
            flatNumber: String(item.flatNumber),
            checkIn: item.checkinDate,
            checkOut: item.checkoutDate,
            quantidadeDiarias: item.diarias,
            valorServico: resolveReservationFiscalAmountFrontend(item, item.diarias || 1) || item.totalAmount || "0",
            descricaoServico: isPj 
              ? buildCorporateDescription(item.guestName, String(item.flatNumber), item.checkinDate, item.checkoutDate, item.diarias, extraIds)
              : buildStandardDescription(item.guestName, String(item.flatNumber), item.checkinDate, item.checkoutDate, item.diarias, extraIds)
          }),
          credentials: "include"
        })
        const data = await emitRes.json()
        results.push({ item, success: emitRes.ok && data.success, data })
      } catch (err: any) {
        results.push({ item, success: false, error: err.message })
      }
    }

    const successCount = results.filter(r => r.success).length
    setBatchResults({
      success: true,
      totalCount: selectedItems.length,
      authorizedCount: successCount,
      errorCount: selectedItems.length - successCount,
      results
    })
    fetchInvoices()
    setSelectedPendingIds([])
    setBatchEmitting(false)
  }

  // Faturamento B2B Consolidado
  const selectedB2BItems = useMemo(() => {
    return pendingReservationsList.filter(r => selectedPendingIds.includes(String(r.id || r.code)))
  }, [pendingReservationsList, selectedPendingIds])

  const handleOpenConsolidatedModal = () => {
    if (selectedPendingIds.length === 0) {
      toast({
        title: "Selecione Reservas",
        description: "Selecione pelo menos 2 estadias corporativas para consolidar.",
        variant: "destructive"
      })
      return
    }

    // Auto-detecta agência ou empresa se todos forem da mesma
    const ags = Array.from(new Set(selectedB2BItems.map(i => i.agency?.id).filter(Boolean)))
    const comps = Array.from(new Set(selectedB2BItems.map(i => i.company?.id).filter(Boolean)))
    if (ags.length === 1) {
      setConsolidatedTargetType("agency")
      setConsolidatedAgencyId(String(ags[0]))
    } else if (comps.length === 1) {
      setConsolidatedTargetType("company")
      setConsolidatedCompanyId(String(comps[0]))
    }
    setConsolidatedModalOpen(true)
  }

  const handleEmitConsolidatedB2B = async () => {
    const isAgencyTarget = consolidatedTargetType === "agency"
    const targetEntity = isAgencyTarget
      ? agencies.find(a => String(a.id) === consolidatedAgencyId)
      : companies.find(c => String(c.id) === consolidatedCompanyId)

    if (!targetEntity) {
      toast({
        title: isAgencyTarget ? "Agência Não Selecionada" : "Empresa Não Selecionada",
        description: `Selecione a ${isAgencyTarget ? "agência B2B" : "empresa"} tomadora da NFS-e consolidada.`,
        variant: "destructive"
      })
      return
    }

    const rawEntityEmails = [
      targetEntity.financialEmail,
      targetEntity.emailFinanceiro,
      targetEntity.email,
      targetEntity.financialResponsible?.email,
      targetEntity.financialResponsibleEmail
    ].filter(Boolean)
    const entityEmailCheck = validateEmailList(rawEntityEmails)
    const tomadorEmail = getPrimaryEmail(rawEntityEmails)
    const consolidatedDeliveryEmails = parseEmailList(rawEntityEmails)
    if (!entityEmailCheck.valid && consolidatedDeliveryEmails.length === 0) {
      toast({
        title: "E-mail do tomador B2B inválido",
        description: `Corrija os e-mails cadastrados (${entityEmailCheck.invalidTokens.join(", ")}) antes de emitir a nota consolidada.`,
        variant: "destructive"
      })
      return
    }
    if (!entityEmailCheck.valid) {
      toast({
        title: "Atenção: e-mail(s) ignorado(s)",
        description: `Alguns tokens inválidos foram ignorados (${entityEmailCheck.invalidTokens.join(", ")}); enviando para: ${consolidatedDeliveryEmails.join("; ")}.`,
        variant: "destructive"
      })
    }

    setConsolidatedEmitting(true)
    const totalVal = selectedB2BItems.reduce((acc, i) => acc + Number(i.totalAmount || 0), 0)

    const fmtBrl = (v: number) => Number(v || 0).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    let corporateDesc = `Faturamento consolidado referente aos serviços de hospedagem corporativa para os seguintes hóspedes/colaboradores:\n`
    const bodyNotesSet = new Set<string>()
    selectedB2BItems.forEach(i => {
      const idTags = [
        i.b2bReservationNumber ? `B2B #${i.b2bReservationNumber}` : "",
        i.b2bLocatorRloc ? `RLOC ${i.b2bLocatorRloc}` : "",
        i.costCenter ? `CC ${i.costCenter}` : ""
      ].filter(Boolean).join(" | ")
      const dCount = Number(i.diarias || 1)
      corporateDesc += `• ${i.guestName || 'Colaborador'} (Flat ${i.flatNumber}, ${i.checkinDate} a ${i.checkoutDate} - ${dCount} ${dCount === 1 ? "diária" : "diárias"}${idTags ? ` [${idTags}]` : ""}): R$ ${fmtBrl(Number(i.totalAmount || 0))}\n`
      const bn = String(i.nfseBodyInstructions || "").trim()
      if (bn) bodyNotesSet.add(bn)
    })
    corporateDesc += `Valor Total: R$ ${fmtBrl(totalVal)}.\nLocal: CorpFlats.\nRua Conselheiro Otaviano, 209 - Centro, Campos dos Goytacazes - RJ`
    if (bodyNotesSet.size > 0) {
      corporateDesc += `\nObservações: ${Array.from(bodyNotesSet).join(" | ")}`
    }

    const tomadorNome = targetEntity.corporateName || targetEntity.tradeName || targetEntity.name
    const tomadorCpfCnpj = (targetEntity.cnpj || "").replace(/\D/g, "")

    try {
      const res = await fetch("/api/nfse/emit-consolidated", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sistemaEmissor,
          invoiceRecipientType: isAgencyTarget ? "agency" : "company",
          agencyId: isAgencyTarget ? targetEntity.id : undefined,
          companyId: !isAgencyTarget ? targetEntity.id : undefined,
          reservationIds: selectedPendingIds,
          tomadorNome,
          tomadorCpfCnpj,
          tomadorEmail: tomadorEmail || undefined,
          nfDeliveryEmails: consolidatedDeliveryEmails.length > 0 ? consolidatedDeliveryEmails : undefined,
          tomadorTelefone: targetEntity.phone,
          valorServico: totalVal,
          descricaoServico: corporateDesc
        }),
        credentials: "include"
      })

      const data = await res.json()
      if (res.ok && data.success) {
        setConsolidatedResults(data)
        fetchInvoices()
        setSelectedPendingIds([])
        setConsolidatedModalOpen(false)
        toast({
          title: `NFS-e Consolidada Emitida! ${isAgencyTarget ? "🟣" : "🏢"}`,
          description: `Nota autorizada para ${tomadorNome} no valor de R$ ${totalVal.toFixed(2)}.`
        })
      } else {
        // Fallback para endpoint /api/nfse/emit comum com metadados consolidados
        const fallbackRes = await fetch("/api/nfse/emit", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            sistemaEmissor,
            isConsolidated: true,
            invoiceRecipientType: isAgencyTarget ? "agency" : "company",
            agencyId: isAgencyTarget ? targetEntity.id : undefined,
            companyId: !isAgencyTarget ? targetEntity.id : undefined,
            reservationIds: selectedPendingIds,
            tomadorNome,
            tomadorCpfCnpj,
            tomadorEmail: tomadorEmail || undefined,
            nfDeliveryEmails: consolidatedDeliveryEmails.length > 0 ? consolidatedDeliveryEmails : undefined,
            tomadorTelefone: targetEntity.phone,
            valorServico: totalVal,
            descricaoServico: corporateDesc
          }),
          credentials: "include"
        })
        const fbData = await fallbackRes.json()
        if (fallbackRes.ok && fbData.success) {
          setConsolidatedResults(fbData)
          fetchInvoices()
          setSelectedPendingIds([])
          setConsolidatedModalOpen(false)
          toast({
            title: "NFS-e Consolidada Emitida!",
            description: `Nota emitida com sucesso.`
          })
        } else {
          toast({
            title: "Erro na Emissão Consolidada",
            description: fbData.error || "Inconsistência nos parâmetros.",
            variant: "destructive"
          })
        }
      }
    } catch (e: any) {
      toast({
        title: "Erro de Conexão",
        description: e.message,
        variant: "destructive"
      })
    } finally {
      setConsolidatedEmitting(false)
    }
  }

  // ── Competências Únicas Encontradas nas Notas ──────────────────────────────
  const uniqueCompetencias = useMemo(() => {
    const set = new Set<string>()
    invoices.forEach(inv => {
      if (inv.competencia) set.add(inv.competencia)
      else if (inv.dataEmissao) set.add(String(inv.dataEmissao).substring(0, 7))
    })
    return Array.from(set).sort().reverse()
  }, [invoices])

  // ── Livro Fiscal: Filtros Multi-Critério ────────────────────────────────────
  const filteredInvoices = useMemo(() => {
    return invoices.filter(inv => {
      // 1. Competência
      if (selectedCompetencia !== "all") {
        const comp = inv.competencia || (inv.dataEmissao ? String(inv.dataEmissao).substring(0, 7) : "")
        if (comp !== selectedCompetencia) return false
      }

      // 2. Status
      if (livroStatusFilter !== "all") {
        if ((inv.status || "autorizada") !== livroStatusFilter) return false
      }

      // 3. Tomador PF / PJ
      if (livroTomadorFilter !== "all") {
        const cleanDoc = (inv.tomadorCpfCnpj || "").replace(/\D/g, "")
        const isPj = cleanDoc.length === 14 || Boolean(inv.companyId)
        if (livroTomadorFilter === "pf" && isPj) return false
        if (livroTomadorFilter === "pj" && !isPj) return false
      }

      // 4. Sistema Emissor
      if (livroSistemaFilter !== "all") {
        if (inv.sistemaEmissor !== livroSistemaFilter) return false
      }

      // 5. Busca Textual
      if (searchFilter.trim()) {
        const term = searchFilter.toLowerCase()
        const matchNome = (inv.tomadorNome || "").toLowerCase().includes(term)
        const matchDoc = (inv.tomadorCpfCnpj || "").includes(term)
        const matchNum = String(inv.numeroNfse || inv.numeroNota || "").includes(term)
        const matchFlat = String(inv.flatNumber || "").includes(term)
        const matchVerif = String(inv.codigoVerificacao || "").toLowerCase().includes(term)
        if (!matchNome && !matchDoc && !matchNum && !matchFlat && !matchVerif) return false
      }

      return true
    })
  }, [invoices, selectedCompetencia, livroStatusFilter, livroTomadorFilter, livroSistemaFilter, searchFilter])

  // ── Subtotais do Período Filtrado ──────────────────────────────────────────
  const livroSubtotais = useMemo(() => {
    let faturamentoTotal = 0
    let issTotal = 0
    let autorizadasCount = 0
    let canceladasCount = 0
    let substituidasCount = 0
    let pfCount = 0
    let pjCount = 0

    filteredInvoices.forEach(inv => {
      const val = Number(inv.valorServico || 0)
      const st = inv.status || "autorizada"

      if (st === "autorizada") {
        autorizadasCount++
        faturamentoTotal += val
        const aliq = Number(inv.aliquotaIss || 2)
        issTotal += (val * aliq) / 100
      } else if (st === "cancelada") {
        canceladasCount++
      } else if (st === "substituida") {
        substituidasCount++
      }

      const docClean = (inv.tomadorCpfCnpj || "").replace(/\D/g, "")
      if (docClean.length === 14 || inv.companyId) {
        pjCount++
      } else {
        pfCount++
      }
    })

    return {
      faturamentoTotal,
      issTotal,
      autorizadasCount,
      canceladasCount,
      substituidasCount,
      pfCount,
      pjCount,
      totalCount: filteredInvoices.length
    }
  }, [filteredInvoices])

  // ── Cancelamento de NFS-e (R4) ──────────────────────────────────────────────
  const handleConfirmCancel = async () => {
    if (!invoiceToCancel || !cancelReason.trim()) {
      toast({
        title: "Motivo Obrigatório",
        description: "Informe a justificativa do cancelamento.",
        variant: "destructive"
      })
      return
    }

    setIsCancelling(true)
    try {
      const res = await fetch(`/api/nfse/cancel/${invoiceToCancel.id || invoiceToCancel.numeroNfse}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ motivo: cancelReason }),
        credentials: "include"
      })

      const data = await res.json()
      if (res.ok && data.success) {
        toast({
          title: "NFS-e Cancelada",
          description: `A nota Nº ${invoiceToCancel.numeroNfse} foi marcada como cancelada.`
        })
        setCancelModalOpen(false)
        setInvoiceToCancel(null)
        setCancelReason("")
        fetchInvoices()
      } else {
        toast({
          title: "Erro ao Cancelar",
          description: data.error || "A prefeitura rejeitou o pedido de cancelamento.",
          variant: "destructive"
        })
      }
    } catch (e: any) {
      toast({
        title: "Erro de Conexão",
        description: e.message,
        variant: "destructive"
      })
    } finally {
      setIsCancelling(false)
    }
  }

  // ── Substituição de NFS-e (R4) ──────────────────────────────────────────────
  const handleConfirmReplace = async (inv: any) => {
    setInvoiceToReplace(inv)
    setIsReplacing(true)

    try {
      const res = await fetch(`/api/nfse/replace/${inv.id || inv.numeroNfse}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ motivo: "Correção de dados da NFS-e" }),
        credentials: "include"
      })

      const data = await res.json()
      if (res.ok && data.success) {
        toast({
          title: "Substituição Iniciada",
          description: `Nota original substituída. Rascunho carregado no Studio!`
        })

        const draft = data.draft || inv
        const rawRecipientType = String(draft.invoiceRecipientType || "").toLowerCase()
        const cleanReplaceDoc = String(draft.tomadorCpfCnpj || "").replace(/\D/g, "")
        const resolvedMode: "pf" | "pj" | "agency" | "requester" =
          rawRecipientType === "agency"
            ? "agency"
            : rawRecipientType === "company"
              ? "pj"
              : rawRecipientType === "requester"
                ? "requester"
                : (rawRecipientType === "guest" || rawRecipientType === "requester_pf")
                  ? "pf"
                  : draft.agencyId
                    ? "agency"
                    : (draft.companyId || cleanReplaceDoc.length === 14)
                      ? "pj"
                      : "pf"
        setTomadorMode(resolvedMode)

        const matchedRes = reservations.find(r =>
          (draft.reservationId && String(r.id) === String(draft.reservationId)) ||
          (draft.reservationCode && String(r.code) === String(draft.reservationCode))
        ) || null
        setLinkedReservation(matchedRes)

        const matchedComp = companies.find(c =>
          (draft.companyId && String(c.id) === String(draft.companyId)) ||
          (cleanReplaceDoc.length === 14 && resolvedMode === "pj" && String(c.cnpj || "").replace(/\D/g, "") === cleanReplaceDoc)
        ) || null
        setLinkedCompany(matchedComp)

        const matchedAgency = agencies.find(a =>
          (draft.agencyId && String(a.id) === String(draft.agencyId)) ||
          (cleanReplaceDoc.length === 14 && resolvedMode === "agency" && String(a.cnpj || "").replace(/\D/g, "") === cleanReplaceDoc)
        ) || null
        setLinkedAgency(matchedAgency)

        const matchedGuest = guests.find(g =>
          (draft.guestId && String(g.id) === String(draft.guestId)) ||
          (cleanReplaceDoc.length === 11 && resolvedMode === "pf" && String(g.documentNumber || g.document || g.cpf || "").replace(/\D/g, "") === cleanReplaceDoc)
        ) || null
        setLinkedGuest(matchedGuest)
        setSelectedGuest(matchedGuest || null)
        setLinkedRequester(
          resolvedMode === "requester"
            ? (guests.find(g => cleanReplaceDoc.length === 11 && String(g.documentNumber || g.document || g.cpf || "").replace(/\D/g, "") === cleanReplaceDoc) || matchedRes?.requesterInfo || null)
            : null
        )

        const checkinRaw = draft.checkinDate || draft.checkIn || ""
        const checkoutRaw = draft.checkoutDate || draft.checkOut || ""
        const checkin = checkinRaw ? String(checkinRaw).substring(0, 10) : ""
        const checkout = checkoutRaw ? String(checkoutRaw).substring(0, 10) : ""
        const desc = draft.discriminacao || draft.descricaoServico || ""
        const aliq = String(draft.aliquota ?? draft.aliquotaIss ?? "2.00")
        let diarias = Number(draft.quantidadeDiarias || 0)
        if (!diarias && checkin && checkout) {
          const t1 = new Date(checkin).getTime()
          const t2 = new Date(checkout).getTime()
          if (t2 > t1) {
            diarias = Math.max(1, Math.round((t2 - t1) / (1000 * 60 * 60 * 24)))
          }
        }
        if (!diarias) diarias = 1

        const replaceTomadorNome = draft.tomadorNome || ""
        const replaceTomadorDoc = draft.tomadorCpfCnpj || ""
        const replaceTomadorEmail = getPrimaryEmail(draft.tomadorEmail) || draft.tomadorEmail || ""
        const replaceTomadorTel = draft.tomadorTelefone ? formatSmartPhone(draft.tomadorTelefone) : ""
        const replaceEnd = draft.tomadorEndereco || draft.tomadorLogradouro || ""
        const replaceNum = draft.tomadorNumero || ""
        const replaceComp = draft.tomadorComplemento || ""
        const replaceBairro = draft.tomadorBairro || ""
        const replaceCep = draft.tomadorCep || ""
        const replaceCidade = draft.tomadorCidade || "Campos dos Goytacazes"
        const replaceUf = draft.tomadorUf || "RJ"
        const replaceIbge = draft.tomadorCodigoMunicipio || "3301009"
        const replaceDeliveryEmails = formatEmailList(draft.nfDeliveryEmails)
        const replaceHideFromGuest = Boolean(draft.nfHideFromGuest)

        setFormTomadorNome(replaceTomadorNome)
        setFormTomadorDoc(replaceTomadorDoc)
        setFormTomadorEmail(replaceTomadorEmail)
        setFormTomadorTelefone(replaceTomadorTel)
        setFormTomadorEndereco(replaceEnd)
        setFormTomadorNumero(replaceNum)
        setFormTomadorComplemento(replaceComp)
        setFormTomadorBairro(replaceBairro)
        setFormTomadorCep(replaceCep)
        setFormTomadorCidade(replaceCidade)
        setFormTomadorUf(replaceUf)
        setFormTomadorIbge(replaceIbge)
        setFormNfHideFromGuest(replaceHideFromGuest)
        setFormNfDeliveryEmails(replaceDeliveryEmails)
        setFormFlatNumber(draft.flatNumber || "")
        setFormCheckin(checkin)
        setFormCheckout(checkout)
        setFormDiarias(diarias)
        setRawFormDiarias(undefined)
        setFormValor(String(draft.valorServico || ""))
        setFormDescricao(desc)
        setFormAliquota(aliq)
        setExtractedData({
          ...draft,
          tomadorNome: replaceTomadorNome,
          tomadorCpfCnpj: replaceTomadorDoc,
          tomadorEmail: replaceTomadorEmail,
          tomadorTelefone: replaceTomadorTel,
          tomadorEndereco: replaceEnd,
          tomadorNumero: replaceNum,
          tomadorComplemento: replaceComp,
          tomadorBairro: replaceBairro,
          tomadorCep: replaceCep,
          tomadorCidade: replaceCidade,
          tomadorUf: replaceUf,
          tomadorCodigoMunicipio: replaceIbge,
          checkIn: checkin,
          checkOut: checkout,
          quantidadeDiarias: diarias,
          descricaoServico: desc,
          aliquotaIss: aliq,
        })
        setReplaceDraftMeta({
          isConsolidated: Boolean(draft.isConsolidated),
          reservationIds: Array.isArray(draft.reservationIds) ? draft.reservationIds : [],
          reservationCodes: Array.isArray(draft.reservationCodes) ? draft.reservationCodes : [],
          packageId: draft.packageId || null,
          requesterIsGuest1: draft.requesterIsGuest1,
          companyId: draft.companyId || null,
          agencyId: draft.agencyId || null,
          guestId: draft.guestId || null,
          reservationId: draft.reservationId || null,
          reservationCode: draft.reservationCode || null,
          substituiNfseId: draft.substituiNfseId || inv.id || null,
          substituiNumeroNfse: draft.substituiNumeroNfse || inv.numeroNfse || null,
          substituiChaveAcesso: draft.substituiChaveAcesso || inv.chaveAcesso || null,
          regraFiscalId: draft.regraFiscalId || undefined,
          cnae: draft.cnae || undefined,
          codigoServico: draft.codigoServico || undefined,
          codigoTributacaoMunicipio: draft.codigoTributacaoMunicipio || undefined,
        })
        setIsReadyToEmit(
          Boolean(
            String(replaceTomadorNome).trim() &&
            cleanReplaceDoc.length >= 11 &&
            Number(draft.valorServico) > 0
          )
        )

        setMessages(prev => [
          ...prev,
          {
            role: "assistant",
            content: `🔄 **Substituição de NFS-e Carregada!**\n\nOs dados da nota **Nº ${inv.numeroNfse}** foram clonados para este rascunho de substituição. Ajuste os campos necessários e transmita a nova nota autorizada!`
          }
        ])

        setStudioInputMode("form")
        setActiveTab("studio")
        fetchInvoices()
      } else {
        toast({
          title: "Erro na Substituição",
          description: data.error || "Não foi possível iniciar a substituição.",
          variant: "destructive"
        })
      }
    } catch (e: any) {
      toast({
        title: "Erro de Conexão",
        description: e.message,
        variant: "destructive"
      })
    } finally {
      setIsReplacing(false)
    }
  }

  // ── Exportação Kit Contador (CSV UTF-8 BOM e JSON) ──────────────────────────
  const handleExportAccountingCsv = () => {
    // 1. Tenta baixar via endpoint oficial se disponível
    const compParam = selectedCompetencia !== "all" ? selectedCompetencia : ""
    const url = `/api/nfse/export-accounting?format=csv&competencia=${compParam}`

    // 2. Geração direta no client com UTF-8 BOM (\uFEFF) para garantia 100% no Excel
    const headers = [
      "Número NFS-e",
      "RPS",
      "Data Emissão",
      "Competência",
      "Status",
      "Sistema",
      "Cód. Verificação/Chave",
      "CPF/CNPJ Tomador",
      "Nome/Razão Social",
      "Tipo Tomador",
      "Endereço",
      "Flat",
      "Check-in",
      "Check-out",
      "Valor Bruto (R$)",
      "Alíquota ISS (%)",
      "Valor ISS (R$)",
      "Discriminação"
    ]

    const rows = filteredInvoices.map(inv => {
      const docClean = (inv.tomadorCpfCnpj || "").replace(/\D/g, "")
      const isPj = docClean.length === 14 || Boolean(inv.companyId)
      const val = Number(inv.valorServico || 0)
      const aliq = Number(inv.aliquotaIss || 2)
      const iss = (val * aliq) / 100
      const comp = inv.competencia || (inv.dataEmissao ? String(inv.dataEmissao).substring(0, 7) : "")
      const desc = (inv.descricaoServico || "").replace(/"/g, '""').replace(/\n/g, " ")

      return [
        inv.numeroNfse || inv.numeroNota || "",
        inv.rpsNumero || "",
        inv.dataEmissao ? new Date(inv.dataEmissao).toLocaleDateString("pt-BR") : "",
        comp,
        inv.status || "autorizada",
        "Padrão Nacional (Gov.br)",
        inv.codigoVerificacao || inv.chaveAcesso || "",
        inv.tomadorCpfCnpj || "",
        `"${(inv.tomadorNome || "").replace(/"/g, '""')}"`,
        isPj ? "PJ" : "PF",
        `"${(inv.tomadorEndereco || "").replace(/"/g, '""')}"`,
        inv.flatNumber || "",
        inv.checkIn || "",
        inv.checkOut || "",
        val.toFixed(2),
        aliq.toFixed(2),
        iss.toFixed(2),
        `"${desc}"`
      ].join(";")
    })

    const csvContent = "\uFEFF" + [headers.join(";"), ...rows].join("\r\n")
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" })
    const link = document.createElement("a")
    link.href = URL.createObjectURL(blob)
    link.download = `kit-contador-nfse-${selectedCompetencia !== 'all' ? selectedCompetencia : 'completo'}.csv`
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)

    toast({
      title: "Kit Contador CSV Gerado",
      description: "Arquivo exportado em formato Excel UTF-8 com sucesso!"
    })
  }

  const handleExportAccountingJson = () => {
    const jsonContent = JSON.stringify(filteredInvoices, null, 2)
    const blob = new Blob([jsonContent], { type: "application/json;charset=utf-8;" })
    const link = document.createElement("a")
    link.href = URL.createObjectURL(blob)
    link.download = `kit-contador-nfse-${selectedCompetencia !== 'all' ? selectedCompetencia : 'completo'}.json`
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)

    toast({
      title: "Kit Contador JSON Exportado",
      description: `${filteredInvoices.length} notas exportadas em arquivo JSON.`
    })
  }

  // ── Reprocessar Fila de Contingência ────────────────────────────────────────
  const handleRetryItem = async (itemId: string) => {
    setReprocessingId(itemId)
    try {
      const res = await fetch(`/api/nfse/retry-queue/${itemId}/retry`, {
        method: "POST",
        credentials: "include"
      })
      const data = await res.json()
      if (res.ok && data.success) {
        if (data.invoice) {
          setLastEmittedInvoice({
            ...data.invoice,
            danfseUrl: data.invoice.danfseUrl || `/api/nfse/danfse/${data.invoice.numeroNfse || data.invoice.id}`,
            pdfUrl: `/api/nfse/pdf/${data.invoice.numeroNfse || data.invoice.id}`
          })
        }
        toast({
          title: `NFS-e Nº ${data.invoice?.numeroNfse || ""} Autorizada! 🎉`,
          description: `Nota fiscal autorizada pela Prefeitura (Cód: ${data.invoice?.codigoVerificacao || "OK"}).`
        })
        fetchRetryQueue()
        fetchInvoices()
      } else {
        toast({
          title: "Falha na Retentativa",
          description: data.error || "O servidor da prefeitura retornou nova instabilidade.",
          variant: "destructive"
        })
      }
    } catch (e: any) {
      toast({
        title: "Erro de Conexão",
        description: e.message,
        variant: "destructive"
      })
    } finally {
      setReprocessingId(null)
    }
  }

  const handleRemoveRetryItem = async (itemId: string) => {
    try {
      const res = await fetch(`/api/nfse/retry-queue/${itemId}`, {
        method: "DELETE",
        credentials: "include"
      })
      if (res.ok) {
        toast({ title: "Item Removido da Fila de Contingência" })
        fetchRetryQueue()
      }
    } catch (e) {
      console.error(e)
    }
  }

  // ── Salvar Regras de Canal ──────────────────────────────────────────────────
  const handleToggleChannelRule = async (channelKey: string, currentVal: boolean) => {
    const updated = { ...channelRules, [channelKey]: !currentVal }
    setChannelRules(updated)
    setSavingChannelRules(true)
    try {
      const resp = await fetch("/api/nfse/channel-rules", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ channel: channelKey, enabled: !currentVal, rules: updated }),
        credentials: "include"
      })
      if (resp.ok) {
        const payload = await resp.json().catch(() => null)
        if (payload?.channelRules) {
          setChannelRules(payload.channelRules)
        }
      }
      toast({
        title: "Regra Atualizada",
        description: `Canal ${channelKey} configurado para ${!currentVal ? 'emissão automática' : 'manual'}.`
      })
    } catch {
      toast({
        title: "Erro ao Salvar Regra",
        variant: "destructive"
      })
    } finally {
      setSavingChannelRules(false)
    }
  }

  // ── Upload de Certificado A1 ────────────────────────────────────────────────
  const handleUploadCertificate = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!certFile) {
      toast({
        title: "Arquivo Obrigatório",
        description: "Selecione um arquivo .pfx ou .p12.",
        variant: "destructive"
      })
      return
    }

    setCertUploading(true)
    try {
      const reader = new FileReader()
      reader.onload = async () => {
        const base64 = (reader.result as string).split(",")[1]
        const res = await fetch("/api/nfse/certificate/upload", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            fileName: certFile.name,
            fileBase64: base64,
            passphrase: certPassphrase
          }),
          credentials: "include"
        })

        const data = await res.json()
        if (res.ok && data.success) {
          toast({
            title: "Certificado A1 Atualizado com Sucesso!",
            description: "Chaves criptográficas instaladas no cofre seguro."
          })
          setCertModalOpen(false)
          setCertFile(null)
          setCertPassphrase("")
          fetchInvoices()
        } else {
          toast({
            title: "Erro no Certificado",
            description: data.error || "Senha incorreta ou arquivo inválido.",
            variant: "destructive"
          })
        }
        setCertUploading(false)
      }
      reader.readAsDataURL(certFile)
    } catch (e: any) {
      toast({
        title: "Erro no Upload",
        description: e.message,
        variant: "destructive"
      })
      setCertUploading(false)
    }
  }

  // ── Derivação dos Valores do Live Preview DANFSE ────────────────────────────
  const previewTomadorNome = formTomadorNome || extractedData.tomadorNome || "Nome do Tomador / Hóspede"
  const previewTomadorDoc = formTomadorDoc || extractedData.tomadorCpfCnpj || "000.000.000-00"
  const previewTomadorEmail = formTomadorEmail || extractedData.tomadorEmail || "email@exemplo.com"
  const previewTomadorTelefone = formTomadorTelefone || extractedData.tomadorTelefone || "(22) 99999-9999"
  const previewEndStr = formTomadorEndereco || extractedData.tomadorEndereco || ""
  const previewNumStr = formTomadorNumero || extractedData.tomadorNumero || ""
  const previewBairroStr = formTomadorBairro || extractedData.tomadorBairro || ""
  const previewCepStr = formTomadorCep || extractedData.tomadorCep || ""
  const previewTomadorEndereco = previewEndStr
    ? `${previewEndStr}${previewNumStr ? `, ${previewNumStr}` : ""}${formTomadorComplemento ? ` - ${formTomadorComplemento}` : ""}${previewBairroStr ? ` - ${previewBairroStr}` : ""}, ${formTomadorCidade || "Campos dos Goytacazes"} - ${formTomadorUf || "RJ"}${previewCepStr ? `, CEP ${previewCepStr}` : ""}`
    : "Endereço do Check-in Digital / Tomador (preenchido automaticamente pelo CPF/CNPJ)"
  const previewValorServico = Number(formValor || extractedData.valorServico || 0)
  const previewAliquotaIss = Number(formAliquota || 2)
  const previewValorIss = (previewValorServico * previewAliquotaIss) / 100
  const previewDescricao = formDescricao || extractedData.descricaoServico || (
    formTomadorNome ? buildStandardDescription(formTomadorNome, formFlatNumber, formCheckin, formCheckout, formDiarias) : "Discriminação dos serviços de hospedagem..."
  )

  const selectedB2BTotal = useMemo(
    () => selectedB2BItems.reduce((acc, i) => acc + Number(i.totalAmount || 0), 0),
    [selectedB2BItems]
  )
  const selectedConsolidatedAgencyHasCnpj = useMemo(
    () =>
      Boolean(consolidatedAgencyId) &&
      String(agencies.find(a => String(a.id) === String(consolidatedAgencyId))?.cnpj || "").replace(/\D/g, "").length === 14,
    [agencies, consolidatedAgencyId]
  )
  const selectedConsolidatedCompanyHasCnpj = useMemo(
    () =>
      Boolean(consolidatedCompanyId) &&
      String(companies.find(c => String(c.id) === String(consolidatedCompanyId))?.cnpj || "").replace(/\D/g, "").length === 14,
    [companies, consolidatedCompanyId]
  )

  const isFiscalModalOpen =
    emitBoletoModalOpen ||
    cancelModalOpen ||
    consolidatedModalOpen ||
    certModalOpen ||
    Boolean(emissionSuccessData) ||
    Boolean(emissionErrorData)

  return (
    <Shell>
      <div className="fiscal-page-root w-full min-w-0 px-3 py-3 sm:p-4 md:p-6 max-w-[1600px] mx-auto space-y-4 md:space-y-6 pb-28 md:pb-20">
        <FrozenSlot
          freeze={isFiscalModalOpen}
          deps={[
            isSidebarPinned,
            activeTab,
            invoices,
            filteredInvoices,
            livroSubtotais,
            retryQueue,
            pendingReservationsList,
            filteredPendingReservations,
            pendingScopeCounts,
            loadingReservations,
            reservationsLoadError,
            selectedCompetencia,
            uniqueCompetencias,
            certStatus,
            lastEmittedInvoice,
            fiscalSettings,
            savingSettings,
            channelRules,
            savingChannelRules,
          ]}
          render={() => (
            <>
        {/* ══════════════════════════════════════════════════════════════════════
            R1: COCKPIT EXECUTIVO DE KPIS & MONITORAMENTO NO TOPO
           ══════════════════════════════════════════════════════════════════════ */}
        <FrozenSlot
          freeze={true}
          deps={[
            isSidebarPinned,
            selectedCompetencia,
            uniqueCompetencias,
            certStatus,
            livroSubtotais,
            pendingScopeCounts,
            retryQueue,
          ]}
          render={() => (
        <div className="bg-card border border-border p-3.5 sm:p-5 rounded-2xl sm:rounded-3xl shadow-sm space-y-3.5 sm:space-y-4">
          <div className={`flex flex-col lg:flex-row lg:items-center justify-between gap-3 sm:gap-4 transition-all ${!isSidebarPinned ? "md:pl-20" : ""}`}>
            <div className="space-y-1 min-w-0">
              <div className="flex items-start sm:items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-2xl bg-primary/10 flex items-center justify-center text-primary shrink-0">
                  <FileText className="w-5 h-5" aria-hidden="true" />
                </div>
                <div className="min-w-0 flex-1">
                  <h1 className="fiscal-heading-balance text-lg sm:text-xl font-black tracking-tight text-foreground flex items-center gap-1.5 sm:gap-2 flex-wrap leading-tight">
                    <span>Notas Fiscais de Serviço (NFS-e)</span>
                    <Badge className="bg-emerald-600 text-white text-[10px] h-5 shrink-0">Emissor Nacional Gov.br</Badge>
                  </h1>
                  <p className="fiscal-text-pretty text-[11px] sm:text-xs text-muted-foreground mt-0.5 break-words">
                    Rental Miller's LTDA • CNPJ: <strong>47.964.813/0001-65</strong> • IM: <strong>142591</strong> • Campos dos Goytacazes/RJ
                  </p>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-stretch sm:items-center gap-2 sm:gap-2.5 w-full lg:w-auto">
              {/* Filtro de Competência Mensal */}
              <div className="col-span-2 sm:col-span-1 flex items-center gap-1.5 bg-muted/60 px-3 min-h-[44px] sm:min-h-0 sm:py-1.5 rounded-2xl border border-border text-xs min-w-0">
                <Calendar className="w-3.5 h-3.5 text-muted-foreground shrink-0" aria-hidden="true" />
                <label htmlFor="fiscal-competencia-select" className="font-bold text-muted-foreground shrink-0">
                  <span className="sm:hidden">Comp.:</span>
                  <span className="hidden sm:inline">Competência:</span>
                </label>
                <select
                  id="fiscal-competencia-select"
                  value={selectedCompetencia}
                  onChange={e => setSelectedCompetencia(e.target.value)}
                  className="bg-transparent font-black text-foreground text-base md:text-xs cursor-pointer focus:outline-hidden flex-1 min-w-0"
                >
                  <option value="all">Todas as Competências</option>
                  {uniqueCompetencias.map(c => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
              </div>

              {/* Atalho Direto para Carteira de Boletos & Pagamentos */}
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setLocation("/pagamentos?tab=boletos")}
                className="min-h-[44px] sm:min-h-0 sm:h-8.5 px-2.5 sm:px-3 rounded-2xl text-xs font-bold gap-1.5 border-indigo-500/30 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-500/10 w-full sm:w-auto justify-center min-w-0"
                title="Abrir carteira centralizada de Boletos & Faturado a Prazo"
              >
                <CreditCard className="w-3.5 h-3.5 text-indigo-600 shrink-0" aria-hidden="true" />
                <span className="sm:hidden truncate">Boletos</span>
                <span className="hidden sm:inline truncate">Boletos &amp; Pagamentos</span>
                <ArrowRight className="w-3 h-3 opacity-70 shrink-0" aria-hidden="true" />
              </Button>

              {/* Status do Certificado Digital A1 */}
              <button
                type="button"
                onClick={() => setCertModalOpen(true)}
                className={`flex items-center justify-center gap-1.5 px-2.5 sm:px-3 min-h-[44px] sm:min-h-0 sm:py-1.5 rounded-2xl border text-xs font-bold transition-all shadow-2xs w-full sm:w-auto min-w-0 ${
                  certStatus && certStatus.daysRemaining < 30
                    ? "bg-rose-500/10 border-rose-500/30 text-rose-600 animate-pulse"
                    : "bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20"
                }`}
                title="Clique para abrir o Cofre do Certificado A1"
                aria-label={`Abrir cofre do Certificado Digital A1 (${certStatus ? `${certStatus.daysRemaining} dias restantes` : "Válido"})`}
              >
                <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" aria-hidden="true" />
                <span className="truncate">
                  <span className="sm:hidden">A1: </span>
                  <span className="hidden sm:inline">Certificado A1: </span>
                  <strong>{certStatus ? `${certStatus.daysRemaining}d` : "Válido"}</strong>
                </span>
                <KeyRound className="w-3 h-3 opacity-60 ml-0.5 shrink-0" aria-hidden="true" />
              </button>
            </div>
          </div>

          {/* 4 KPI Cards em Tempo Real (100% focados em NFS-e) */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 sm:gap-3 pt-2.5 border-t border-border/60">
            {/* Card 1: Faturamento Emitido & ISS */}
            <div className="p-2.5 sm:p-3.5 rounded-2xl bg-muted/30 border border-border/80 flex items-start sm:items-center justify-between gap-2 min-w-0">
              <div className="min-w-0 flex-1">
                <span className="text-[10px] sm:text-[11px] font-bold text-muted-foreground uppercase tracking-wider block leading-tight">
                  Faturamento c/ Nota
                </span>
                <div className="text-sm sm:text-lg font-black text-emerald-600 mt-1 tabular-nums leading-tight break-words">
                  R$ {livroSubtotais.faturamentoTotal.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </div>
                <div className="text-[10px] text-muted-foreground mt-0.5 leading-tight">
                  ISS (2%): <strong className="text-foreground tabular-nums">R$ {livroSubtotais.issTotal.toFixed(2)}</strong>
                </div>
              </div>
              <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl bg-emerald-500/10 text-emerald-600 flex items-center justify-center shrink-0">
                <FileSpreadsheet className="w-4 h-4" aria-hidden="true" />
              </div>
            </div>

            {/* Card 2: Notas Autorizadas no Livro Fiscal */}
            <button
              type="button"
              onClick={() => setActiveTab("history")}
              className="p-2.5 sm:p-3.5 rounded-2xl bg-muted/30 hover:bg-muted/50 border border-border/80 transition-all text-left flex items-start sm:items-center justify-between gap-2 group cursor-pointer min-w-0"
            >
              <div className="min-w-0 flex-1">
                <span className="text-[10px] sm:text-[11px] font-bold text-muted-foreground uppercase tracking-wider block leading-tight">
                  Notas Emitidas
                </span>
                <div className="text-sm sm:text-lg font-black text-foreground mt-1 flex items-baseline gap-1 flex-wrap tabular-nums leading-tight">
                  <span className="text-emerald-600">{livroSubtotais.autorizadasCount}</span>
                  <span className="text-[10px] sm:text-xs text-muted-foreground font-normal">aut.</span>
                  {livroSubtotais.canceladasCount > 0 && (
                    <span className="text-[10px] sm:text-xs text-rose-500 font-bold">({livroSubtotais.canceladasCount} canc.)</span>
                  )}
                </div>
                <div className="text-[10px] text-muted-foreground mt-0.5 leading-tight">
                  <strong>{livroSubtotais.pfCount} PF</strong> • <strong>{livroSubtotais.pjCount} PJ</strong>
                </div>
              </div>
              <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl bg-blue-500/10 text-blue-600 flex items-center justify-center shrink-0">
                <Layers className="w-4 h-4" aria-hidden="true" />
              </div>
            </button>

            {/* Card 3: Fila Prioritária sem Nota (Clicável para aba Reservas sem Nota) */}
            <button
              type="button"
              onClick={() => {
                setPendingScopeFilter("priority")
                setActiveTab("batch")
              }}
              className="p-2.5 sm:p-3.5 rounded-2xl bg-amber-500/5 hover:bg-amber-500/10 border border-amber-500/20 transition-all text-left flex items-start sm:items-center justify-between gap-2 group cursor-pointer min-w-0"
            >
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="text-[10px] sm:text-[11px] font-bold text-amber-600 dark:text-amber-400 uppercase tracking-wider leading-tight">
                    Fila Prioritária
                  </span>
                  <Badge className="hidden sm:inline-flex bg-amber-500 text-white text-[9px] h-4 px-1">PJ &amp; Recentes</Badge>
                </div>
                <div className="text-sm sm:text-lg font-black text-amber-700 dark:text-amber-300 mt-1 tabular-nums leading-tight">
                  {pendingScopeCounts.priority} {pendingScopeCounts.priority === 1 ? "estadia" : "estadias"}
                </div>
                <div className="text-[10px] text-muted-foreground mt-0.5 flex items-center gap-0.5 leading-tight">
                  <span className="truncate">{pendingScopeCounts.all} no total</span>
                  <ChevronRight className="w-3 h-3 shrink-0 group-hover:translate-x-0.5 transition-transform" aria-hidden="true" />
                </div>
              </div>
              <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl bg-amber-500/15 text-amber-600 flex items-center justify-center shrink-0">
                <Zap className="w-4 h-4" aria-hidden="true" />
              </div>
            </button>

            {/* Card 4: Transmissão Gov.br & Contingência */}
            <button
              type="button"
              onClick={() => setActiveTab(retryQueue.length > 0 ? "history" : "settings")}
              className={`p-2.5 sm:p-3.5 rounded-2xl border transition-all text-left flex items-start sm:items-center justify-between gap-2 group cursor-pointer min-w-0 ${
                retryQueue.length > 0 
                  ? "bg-rose-500/5 hover:bg-rose-500/10 border-rose-500/30" 
                  : "bg-muted/30 hover:bg-muted/50 border-border/80"
              }`}
            >
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="text-[10px] sm:text-[11px] font-bold text-muted-foreground uppercase tracking-wider leading-tight">
                    Transmissão
                  </span>
                  {retryQueue.length > 0 && (
                    <Badge className="bg-rose-600 text-white text-[9px] h-4 px-1 animate-pulse">Atenção</Badge>
                  )}
                </div>
                <div className={`text-sm sm:text-lg font-black mt-1 leading-tight ${retryQueue.length > 0 ? 'text-rose-600' : 'text-emerald-600'}`}>
                  {retryQueue.length > 0 ? `${retryQueue.length} pendente${retryQueue.length > 1 ? "s" : ""}` : "Operacional"}
                </div>
                <div className="text-[10px] text-muted-foreground mt-0.5 flex items-center gap-0.5 leading-tight">
                  <span className="truncate">{retryQueue.length > 0 ? "Ver contingência" : "Regras & A1"}</span>
                  <ChevronRight className="w-3 h-3 shrink-0 group-hover:translate-x-0.5 transition-transform" aria-hidden="true" />
                </div>
              </div>
              <div className={`w-8 h-8 sm:w-9 sm:h-9 rounded-xl flex items-center justify-center shrink-0 ${retryQueue.length > 0 ? 'bg-rose-500/15 text-rose-600' : 'bg-emerald-500/10 text-emerald-600'}`}>
                {retryQueue.length > 0 ? <Clock className="w-4 h-4" aria-hidden="true" /> : <ShieldCheck className="w-4 h-4" aria-hidden="true" />}
              </div>
            </button>
          </div>
        </div>
          )}
        />

        {/* ── NAVEGAÇÃO DO HUB FISCAL (4 ABAS EM LINHA ÚNICA COM SCROLL SNAP + INDICADOR NÃO-COR) ── */}
        <Tabs value={activeTab} onValueChange={(v: any) => setActiveTab(v)} className="space-y-4 sm:space-y-5 min-w-0">
          <FiscalTabsBar
            activeTab={activeTab}
            pendingPriorityCount={pendingScopeCounts.priority}
            invoicesCount={invoices.length}
            retryQueueCount={retryQueue.length}
          />

          {/* ══════════════════════════════════════════════════════════════════════
              R2: EMISSOR STUDIO UNIFICADO (CHAT IA + FORMULÁRIO + LIVE PREVIEW)
             ══════════════════════════════════════════════════════════════════════ */}
          <TabsContent value="studio" className="space-y-4 m-0 min-w-0">
            {/* Banner da Última Nota Emitida com Ações Pós-Emissão */}
            {lastEmittedInvoice && (
              <div className="bg-emerald-500/10 border border-emerald-500/30 rounded-2xl sm:rounded-3xl p-3.5 sm:p-4 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 shadow-xs min-w-0">
                <div className="flex items-start sm:items-center gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-2xl bg-emerald-600 text-white flex items-center justify-center font-black shrink-0">
                    <CheckCircle2 className="w-5 h-5" aria-hidden="true" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <h4 className="font-black text-xs text-foreground flex items-center gap-2 flex-wrap">
                      <span>NFS-e Nº {lastEmittedInvoice.numeroNfse} Autorizada!</span>
                      <Badge className="bg-emerald-600 text-white text-[10px] shrink-0">
                        🇧🇷 Padrão Nacional (Gov.br)
                      </Badge>
                    </h4>
                    <p className="text-[11px] text-muted-foreground mt-0.5 break-words">
                      Tomador: <strong>{lastEmittedInvoice.tomadorNome}</strong> • Valor: <strong className="tabular-nums">R$ {Number(lastEmittedInvoice.valorServico || 0).toFixed(2)}</strong> • Cód: <span className="font-mono fiscal-break-anywhere">{lastEmittedInvoice.codigoVerificacao}</span>
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:flex sm:items-center gap-2 w-full sm:w-auto sm:flex-wrap">
                  {lastEmittedInvoice.danfseUrl && (
                    <Button 
                      size="sm"
                      onClick={() => window.open(lastEmittedInvoice.danfseUrl, "_blank")}
                      className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded-xl min-h-[44px] sm:min-h-0 sm:h-8.5 gap-1.5"
                    >
                      <ExternalLink className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span>Ver DANFSE</span>
                    </Button>
                  )}
                  <Button 
                    size="sm"
                    onClick={() => window.open(`/api/nfse/pdf/${lastEmittedInvoice.numeroNfse || lastEmittedInvoice.id}`, "_blank")}
                    className="bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs rounded-xl min-h-[44px] sm:min-h-0 sm:h-8.5 gap-1.5"
                  >
                    <FileText className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>Abrir PDF</span>
                  </Button>
                  {lastEmittedInvoice.linkPrefeitura && (
                    <Button 
                      size="sm"
                      variant="outline"
                      onClick={() => window.open(lastEmittedInvoice.linkPrefeitura, "_blank")}
                      className="font-bold text-xs rounded-xl min-h-[44px] sm:min-h-0 sm:h-8.5 gap-1.5 border-emerald-600/30 text-emerald-700 dark:text-emerald-300"
                    >
                      <ExternalLink className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span>Portal Gov.br</span>
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => handleOpenWaDispatchModal(lastEmittedInvoice)}
                    className="font-bold text-xs rounded-xl min-h-[44px] sm:min-h-0 sm:h-8.5 gap-1.5 text-emerald-600 border-emerald-500/30 hover:bg-emerald-500/10"
                    title="Escolher destinatário e enviar PDF via WhatsApp"
                    aria-label={`Enviar NFS-e Nº ${lastEmittedInvoice.numeroNfse} pelo WhatsApp`}
                  >
                    <MessageSquare className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>WhatsApp</span>
                  </Button>
                  <Button 
                    size="sm"
                    variant="ghost"
                    onClick={() => setLastEmittedInvoice(null)}
                    className="col-span-2 sm:col-span-1 font-bold text-xs rounded-xl min-h-[40px] sm:min-h-0 sm:h-8.5 text-muted-foreground"
                  >
                    Fechar
                  </Button>
                </div>
              </div>
            )}

            {/* Topo do Studio: CRM 360° Combobox & Seletor de 3 Tomadores (PF / Empresa PJ / Agência B2B) */}
            <div className="bg-card border border-border p-3.5 sm:p-4 rounded-2xl sm:rounded-3xl shadow-xs flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3 min-w-0">
              {/* Combobox Pesquisável Multi-Entidade */}
              <search aria-label="Pesquisar entidade ou reserva no CRM" className="relative flex-1 min-w-0" ref={guestComboboxRef}>
                <div className="relative">
                  <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none" aria-hidden="true" />
                  <Input 
                    type="search"
                    inputMode="search"
                    autoCorrect="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    aria-label="Pesquisar Hóspede (PF), Empresa (PJ), Agência B2B ou Reserva"
                    placeholder="Pesquisar Hóspede, Empresa, Agência ou Reserva..."
                    value={guestSearchQuery}
                    onChange={e => {
                      setGuestSearchQuery(e.target.value)
                      setGuestDropdownOpen(true)
                    }}
                    onFocus={() => setGuestDropdownOpen(true)}
                    className="h-11 md:h-10 text-base md:text-xs pl-9 pr-11 rounded-2xl bg-background font-medium border-border"
                  />
                  {guestSearchQuery && (
                    <button
                      type="button"
                      aria-label="Limpar busca"
                      onClick={() => {
                        setGuestSearchQuery("")
                        setReplaceDraftMeta(null)
                        setSelectedGuest(null)
                        setSelectedEntity(null)
                        setLinkedCompany(null)
                        setLinkedAgency(null)
                        setLinkedGuest(null)
                        setLinkedRequester(null)
                        setLinkedReservation(null)
                        setExtractedData({})
                        setIsReadyToEmit(false)
                      }}
                      className="absolute right-0.5 top-1/2 -translate-y-1/2 w-10 h-10 flex items-center justify-center rounded-xl text-muted-foreground hover:text-foreground hover:bg-muted/60"
                    >
                      <X className="w-4 h-4" aria-hidden="true" />
                    </button>
                  )}
                </div>

                {guestDropdownOpen && (
                  <div className="absolute top-12 md:top-11 left-0 right-0 z-50 bg-popover border border-border rounded-2xl shadow-xl max-h-[55dvh] sm:max-h-72 overflow-y-auto overscroll-contain p-1.5 text-xs space-y-1">
                    {filteredCrmItems.length === 0 ? (
                      <div className="p-3 text-center text-muted-foreground">Nenhuma entidade ou reserva encontrada</div>
                    ) : (
                      filteredCrmItems.map(item => (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => handleSelectEntity(item)}
                          className="w-full min-h-[44px] text-left p-2.5 rounded-xl hover:bg-muted/80 transition-colors flex items-start justify-between gap-2 border border-transparent hover:border-border/50"
                        >
                          <div className="flex flex-col min-w-0">
                            <span className="font-bold text-foreground truncate">{item.title}</span>
                            <span className="text-[10px] text-muted-foreground font-mono truncate">
                              {item.subtitle}
                            </span>
                          </div>
                          <Badge 
                            variant="outline" 
                            className={`text-[10px] shrink-0 ${
                              item.type === "agency" ? "border-fuchsia-500/40 text-fuchsia-700 dark:text-fuchsia-300" :
                              item.type === "company" ? "border-indigo-500/40 text-indigo-700 dark:text-indigo-300" :
                              item.type === "guest" ? "border-emerald-500/40 text-emerald-700 dark:text-emerald-300" :
                              "border-amber-500/40 text-amber-700 dark:text-amber-300"
                            }`}
                          >
                            {item.badge}
                          </Badge>
                        </button>
                      ))
                    )}
                  </div>
                )}
              </search>

              {/* Seletores Rápidos dos Tomadores: Hóspede (PF) | Solicitante (PF) | Empresa (PJ) | Agência B2B (PJ) */}
              <div className="grid grid-cols-2 sm:flex sm:items-center gap-1.5 bg-muted/50 p-1.5 sm:p-1 rounded-2xl border border-border shrink-0 sm:flex-wrap">
                <button
                  type="button"
                  onClick={() => handleSelectTomadorMode("pf")}
                  aria-pressed={tomadorMode === "pf"}
                  className={`min-h-[42px] sm:min-h-0 px-3 py-2 sm:py-1.5 rounded-xl text-xs sm:text-[11px] font-bold transition-all flex items-center justify-center gap-1.5 ${
                    tomadorMode === "pf"
                      ? "bg-emerald-600 text-white shadow-xs"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  <span>👤 Hóspede (PF)</span>
                </button>
                {(linkedRequester || tomadorMode === "requester" || linkedReservation?.requesterType === "other_person") && (
                  <button
                    type="button"
                    onClick={() => handleSelectTomadorMode("requester")}
                    aria-pressed={tomadorMode === "requester"}
                    className={`min-h-[42px] sm:min-h-0 px-3 py-2 sm:py-1.5 rounded-xl text-xs sm:text-[11px] font-bold transition-all flex items-center justify-center gap-1.5 ${
                      tomadorMode === "requester"
                        ? "bg-amber-600 text-white shadow-xs"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    <span>👥 Solicitante (PF)</span>
                    {linkedRequester && <span className="w-1.5 h-1.5 rounded-full bg-amber-300 shrink-0" />}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => handleSelectTomadorMode("pj")}
                  aria-pressed={tomadorMode === "pj"}
                  className={`min-h-[42px] sm:min-h-0 px-3 py-2 sm:py-1.5 rounded-xl text-xs sm:text-[11px] font-bold transition-all flex items-center justify-center gap-1.5 ${
                    tomadorMode === "pj"
                      ? "bg-indigo-600 text-white shadow-xs"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  <span>🏢 Empresa (PJ)</span>
                  {linkedCompany && <span className="w-1.5 h-1.5 rounded-full bg-indigo-300 shrink-0" />}
                </button>
                <button
                  type="button"
                  onClick={() => handleSelectTomadorMode("agency")}
                  aria-pressed={tomadorMode === "agency"}
                  className={`min-h-[42px] sm:min-h-0 px-3 py-2 sm:py-1.5 rounded-xl text-xs sm:text-[11px] font-bold transition-all flex items-center justify-center gap-1.5 ${
                    tomadorMode === "agency"
                      ? "bg-fuchsia-600 text-white shadow-xs"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  <span>🟣 Agência B2B</span>
                  {linkedAgency && <span className="w-1.5 h-1.5 rounded-full bg-fuchsia-300 shrink-0" />}
                </button>
              </div>
            </div>

            {/* Grid de Duas Colunas Integradas: Studio de Emissão */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-5 items-start">
              {/* ── COLUNA 1 (ESQUERDA): ENTRADA (CHAT IA OU FORMULÁRIO ESTRUTURADO) ── */}
              <div className="lg:col-span-7 space-y-4 min-w-0">
                <Card className="rounded-2xl sm:rounded-3xl border border-border shadow-sm min-w-0">
                  <CardHeader className="p-3.5 sm:p-4 border-b border-border flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="w-8 h-8 rounded-xl bg-primary/10 flex items-center justify-center text-primary shrink-0">
                        {studioInputMode === "chat" ? <Bot className="w-4 h-4" aria-hidden="true" /> : <PlusCircle className="w-4 h-4" aria-hidden="true" />}
                      </div>
                      <div className="min-w-0">
                        <CardTitle className="fiscal-heading-balance text-sm font-black text-foreground">
                          {studioInputMode === "chat" ? "Assistente Fiscal IA" : "Formulário Estruturado de Emissão"}
                        </CardTitle>
                        <CardDescription className="fiscal-text-pretty text-[11px]">
                          {studioInputMode === "chat" ? "Extração livre e sincronização instantânea" : "Edição direta dos campos fiscais e cadastrais"}
                        </CardDescription>
                      </div>
                    </div>

                    {/* Alternador de Modo: Chat vs Formulário */}
                    <div className="grid grid-cols-2 sm:flex items-center gap-1 bg-muted/60 p-1 rounded-xl border border-border w-full sm:w-auto shrink-0">
                      <button
                        type="button"
                        onClick={() => setStudioInputMode("chat")}
                        aria-pressed={studioInputMode === "chat"}
                        className={`min-h-[40px] sm:min-h-0 px-3 sm:px-2.5 py-1.5 sm:py-1 rounded-lg text-xs font-bold transition-all flex items-center justify-center gap-1.5 ${
                          studioInputMode === "chat" ? "bg-background text-foreground shadow-2xs" : "text-muted-foreground hover:text-foreground"
                        }`}
                      >
                        <Bot className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        <span>Chat IA</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setStudioInputMode("form")
                          syncFormToPreview()
                        }}
                        aria-pressed={studioInputMode === "form"}
                        className={`min-h-[40px] sm:min-h-0 px-3 sm:px-2.5 py-1.5 sm:py-1 rounded-lg text-xs font-bold transition-all flex items-center justify-center gap-1.5 ${
                          studioInputMode === "form" ? "bg-background text-foreground shadow-2xs" : "text-muted-foreground hover:text-foreground"
                        }`}
                      >
                        <Sliders className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        <span>Formulário</span>
                      </button>
                    </div>
                  </CardHeader>

                  <CardContent className="p-3.5 sm:p-4">
                    {/* Modo 1: Chat Inteligente */}
                    {studioInputMode === "chat" ? (
                      <div className="space-y-3">
                        <div 
                          ref={chatContainerRef}
                          className="h-[48dvh] min-h-[260px] max-h-[430px] overflow-y-auto overscroll-contain space-y-3 p-3 rounded-2xl bg-muted/20 border border-border/60 text-sm sm:text-xs"
                        >
                          {messages.map((m, idx) => (
                            <div 
                              key={idx}
                              className={`flex gap-2.5 ${m.role === "user" ? "justify-end" : "justify-start"}`}
                            >
                              {m.role === "assistant" && (
                                <div className="w-6 h-6 rounded-lg bg-primary/20 flex items-center justify-center text-primary shrink-0 mt-0.5">
                                  <Bot className="w-3.5 h-3.5" aria-hidden="true" />
                                </div>
                              )}
                              <div className={`p-3 rounded-2xl max-w-[90%] sm:max-w-[85%] whitespace-pre-wrap break-words leading-relaxed ${
                                m.role === "user"
                                  ? "bg-primary text-primary-foreground font-medium rounded-tr-xs"
                                  : "bg-card border border-border text-foreground font-normal rounded-tl-xs shadow-2xs"
                              }`}>
                                {m.content}
                              </div>
                            </div>
                          ))}
                          {chatLoading && (
                            <div className="flex items-center gap-2 text-muted-foreground text-xs italic p-2">
                              <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" aria-hidden="true" />
                              <span>Interpretando mensagem e dados fiscais...</span>
                            </div>
                          )}
                        </div>

                        {/* Input do Chat */}
                        <form onSubmit={handleSendMessage} className="flex gap-2">
                          <Input 
                            placeholder="Ex: Emitir nota para Dr. Carlos, CPF 12345678900, flat 102, 3 diárias, R$ 750..."
                            aria-label="Mensagem para o assistente fiscal IA"
                            value={chatInput}
                            onChange={e => setChatInput(e.target.value)}
                            onKeyDown={e => {
                              if (e.key === "Enter" && e.nativeEvent.isComposing) {
                                e.preventDefault()
                              }
                            }}
                            disabled={chatLoading}
                            className="text-base md:text-xs h-11 md:h-10 rounded-2xl bg-background flex-1 min-w-0"
                          />
                          <Button 
                            type="submit"
                            disabled={chatLoading || !chatInput.trim()}
                            className="h-11 md:h-10 px-4 rounded-2xl bg-primary text-primary-foreground font-bold text-xs gap-1.5 shrink-0"
                          >
                            <Send className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                            <span>Enviar</span>
                          </Button>
                        </form>

                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs sm:text-[11px] text-muted-foreground pt-1">
                          <span className="fiscal-text-pretty">💡 Dica: Você pode digitar livremente ou abrir o formulário para editar campo por campo.</span>
                          <button
                            type="button"
                            onClick={() => {
                              setStudioInputMode("form")
                              syncFormToPreview()
                            }}
                            className="font-bold text-primary hover:underline min-h-[36px] sm:min-h-0 inline-flex items-center self-start sm:self-auto shrink-0"
                          >
                            Editar no formulário →
                          </button>
                        </div>
                      </div>
                    ) : (
                      /* Modo 2: Formulário Estruturado Editável */
                      <div className="space-y-4">
                        {/* Seção Tomador */}
                        <div className="space-y-2.5">
                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                            <span className="text-xs font-black uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                              <User className="w-3.5 h-3.5 text-primary shrink-0" aria-hidden="true" /> Dados do Tomador (Cliente)
                            </span>
                            <div className="fiscal-wrap-balance items-center gap-1.5 text-xs sm:text-[11px]">
                              <button
                                type="button"
                                onClick={() => handleSelectTomadorMode("pf")}
                                aria-pressed={tomadorMode === "pf"}
                                className={`min-h-[36px] sm:min-h-0 font-bold px-2.5 sm:px-2 py-1.5 sm:py-0.5 rounded-lg transition-colors ${tomadorMode === "pf" ? "bg-emerald-600 text-white" : "text-muted-foreground hover:text-foreground bg-muted/40 sm:bg-transparent"}`}
                              >
                                👤 Hóspede (PF)
                              </button>
                              {(linkedRequester || tomadorMode === "requester" || linkedReservation?.requesterType === "other_person") && (
                                <button
                                  type="button"
                                  onClick={() => handleSelectTomadorMode("requester")}
                                  aria-pressed={tomadorMode === "requester"}
                                  className={`min-h-[36px] sm:min-h-0 font-bold px-2.5 sm:px-2 py-1.5 sm:py-0.5 rounded-lg transition-colors ${tomadorMode === "requester" ? "bg-amber-600 text-white" : "text-muted-foreground hover:text-foreground bg-muted/40 sm:bg-transparent"}`}
                                >
                                  👥 Solicitante (PF)
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => handleSelectTomadorMode("pj")}
                                aria-pressed={tomadorMode === "pj"}
                                className={`min-h-[36px] sm:min-h-0 font-bold px-2.5 sm:px-2 py-1.5 sm:py-0.5 rounded-lg transition-colors ${tomadorMode === "pj" ? "bg-indigo-600 text-white" : "text-muted-foreground hover:text-foreground bg-muted/40 sm:bg-transparent"}`}
                              >
                                🏢 Empresa (PJ)
                              </button>
                              <button
                                type="button"
                                onClick={() => handleSelectTomadorMode("agency")}
                                aria-pressed={tomadorMode === "agency"}
                                className={`min-h-[36px] sm:min-h-0 font-bold px-2.5 sm:px-2 py-1.5 sm:py-0.5 rounded-lg transition-colors ${tomadorMode === "agency" ? "bg-fuchsia-600 text-white" : "text-muted-foreground hover:text-foreground bg-muted/40 sm:bg-transparent"}`}
                              >
                                🟣 Agência B2B (PJ)
                              </button>
                            </div>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                            {/* Documento com Botão Buscar CPF/CNPJ */}
                            <div className="sm:col-span-5 space-y-1 min-w-0">
                              <Label className="text-[11px] font-bold">
                                {tomadorMode === "agency"
                                  ? "CNPJ da Agência B2B"
                                  : tomadorMode === "pj"
                                    ? "CNPJ da Empresa"
                                    : tomadorMode === "requester"
                                      ? "CPF do Solicitante"
                                      : "CPF do Hóspede"}
                              </Label>
                              <div className="flex gap-1.5">
                                <Input 
                                  inputMode="numeric"
                                  autoCorrect="off"
                                  autoCapitalize="none"
                                  spellCheck={false}
                                  placeholder={tomadorMode === "pf" || tomadorMode === "requester" ? "000.000.000-00" : "00.000.000/0000-00"}
                                  value={formTomadorDoc}
                                  onChange={e => {
                                    const val = e.target.value
                                    tomadorFormDirtyRef.current = true
                                    setFormTomadorDoc(val)
                                    syncFormToPreview({ tomadorCpfCnpj: val })
                                    const cleanVal = val.replace(/\D/g, "")
                                    if ((cleanVal.length === 11 && (tomadorMode === "pf" || tomadorMode === "requester")) || cleanVal.length === 14) {
                                      handleLookupDoc(cleanVal)
                                    }
                                  }}
                                  onBlur={() => handleSaveTomadorToCrm(true)}
                                  className="h-11 md:h-9 text-base md:text-xs rounded-xl flex-1 min-w-0"
                                />
                                <Button 
                                  type="button" 
                                  size="sm"
                                  onClick={() => handleLookupDoc()}
                                  disabled={isLookingUpDoc}
                                  className="h-11 w-11 md:h-9 md:w-auto md:px-2.5 rounded-xl text-xs font-bold bg-muted hover:bg-muted/80 text-foreground border border-border shrink-0"
                                  title={tomadorMode !== "pf" && tomadorMode !== "requester" ? "Buscar Razão Social e Endereço pelo CNPJ" : "Buscar Cadastro e Endereço do Check-in Digital pelo CPF"}
                                  aria-label={tomadorMode !== "pf" && tomadorMode !== "requester" ? "Buscar Razão Social e Endereço pelo CNPJ" : "Buscar Cadastro e Endereço pelo CPF"}
                                >
                                  <Search className={`w-4 h-4 md:w-3.5 md:h-3.5 ${isLookingUpDoc ? 'animate-spin' : ''}`} aria-hidden="true" />
                                </Button>
                              </div>
                            </div>

                            {/* Nome / Razão Social */}
                            <div className="sm:col-span-7 space-y-1 min-w-0">
                              <Label className="text-[11px] font-bold">
                                {tomadorMode === "agency"
                                  ? "Razão Social da Agência"
                                  : tomadorMode === "pj"
                                    ? "Razão Social da Empresa"
                                    : tomadorMode === "requester"
                                      ? "Nome Completo do Solicitante"
                                      : "Nome Completo do Hóspede"}
                              </Label>
                              <Input 
                                placeholder="Nome completo ou Razão Social..."
                                value={formTomadorNome}
                                onChange={e => {
                                  const val = e.target.value
                                  tomadorFormDirtyRef.current = true
                                  setFormTomadorNome(val)
                                  syncFormToPreview({ tomadorNome: val })
                                }}
                                onBlur={() => handleSaveTomadorToCrm(true)}
                                className="h-11 md:h-9 text-base md:text-xs rounded-xl font-bold"
                              />
                            </div>

                            {/* E-mail e Telefone */}
                            <div className="sm:col-span-6 space-y-1 min-w-0">
                              <Label className="text-[11px] font-bold">E-mail Principal do Tomador</Label>
                              <Input 
                                type="text"
                                inputMode="email"
                                autoCorrect="off"
                                autoCapitalize="none"
                                spellCheck={false}
                                placeholder="financeiro@empresa.com; fiscal@empresa.com"
                                value={formTomadorEmail}
                                onChange={e => {
                                  const val = e.target.value
                                  tomadorFormDirtyRef.current = true
                                  setFormTomadorEmail(val)
                                  syncFormToPreview({ tomadorEmail: val })
                                }}
                                onBlur={() => handleSaveTomadorToCrm(true)}
                                className="h-11 md:h-9 text-base md:text-xs rounded-xl"
                              />
                              <p className="text-[10px] text-muted-foreground">
                                Aceita múltiplos e-mails separados por <code className="font-mono">;</code> (o 1º vai na DPS/XML).
                              </p>
                            </div>

                            <div className="sm:col-span-6 space-y-1 min-w-0">
                              <Label className="text-[11px] font-bold">Telefone (com DDD)</Label>
                              <Input 
                                type="tel"
                                inputMode="tel"
                                autoCorrect="off"
                                autoCapitalize="none"
                                spellCheck={false}
                                placeholder="(22) 99999-9999"
                                value={formTomadorTelefone}
                                onChange={e => {
                                  const val = formatSmartPhone(e.target.value)
                                  tomadorFormDirtyRef.current = true
                                  setFormTomadorTelefone(val)
                                  syncFormToPreview({ tomadorTelefone: val })
                                }}
                                onBlur={() => handleSaveTomadorToCrm(true)}
                                className="h-11 md:h-9 text-base md:text-xs rounded-xl"
                              />
                            </div>

                            {/* Controle de Envio de NFS-e B2B & Privacidade do Hóspede */}
                            <div className="sm:col-span-12 p-3 sm:p-2.5 rounded-xl bg-fuchsia-500/5 border border-fuchsia-500/20 space-y-2">
                              <div className="flex items-center justify-between gap-2 flex-wrap">
                                <label className="flex items-start sm:items-center gap-2.5 min-h-[44px] sm:min-h-0 py-1 sm:py-0 text-xs sm:text-[11px] font-bold text-foreground cursor-pointer">
                                  <input
                                    type="checkbox"
                                    checked={formNfHideFromGuest}
                                    onChange={e => {
                                      const val = e.target.checked
                                      setFormNfHideFromGuest(val)
                                      handleSaveTomadorToCrm(true, { nfHideFromGuest: val })
                                    }}
                                    className="w-4 h-4 mt-0.5 sm:mt-0 shrink-0 rounded border-fuchsia-500 text-fuchsia-600"
                                  />
                                  <span>🔒 Ocultar NFS-e e valores do Hóspede (Enviar apenas para Agência / Empresa)</span>
                                </label>
                                {tomadorMode === "agency" && (
                                  <Badge className="bg-fuchsia-600 text-white text-[9px] h-4 px-1.5">
                                    Cadastro no CRM de Agências
                                  </Badge>
                                )}
                              </div>
                              <div className="space-y-1">
                                <Label className="text-[10px] font-semibold text-muted-foreground">
                                  E-mails de Faturamento / Conciliação B2B (separados por ; ou vírgula)
                                </Label>
                                <Input
                                  type="text"
                                  inputMode="email"
                                  autoCorrect="off"
                                  autoCapitalize="none"
                                  spellCheck={false}
                                  placeholder="Ex: faturamento@agencia.com.br; conciliacao@empresa.com.br"
                                  value={formNfDeliveryEmails}
                                  onChange={e => {
                                    tomadorFormDirtyRef.current = true
                                    setFormNfDeliveryEmails(e.target.value)
                                  }}
                                  onBlur={() => handleSaveTomadorToCrm(true)}
                                  className="h-11 md:h-8 text-base md:text-[11px] rounded-xl md:rounded-lg bg-background"
                                />
                              </div>
                            </div>
                          </div>
                        </div>

                        {/* Seção Endereço com Busca Automática de CEP */}
                        <div className="space-y-2.5 pt-2 border-t border-border">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-xs font-black uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                              <MapPin className="w-3.5 h-3.5 text-primary shrink-0" aria-hidden="true" /> Endereço do Tomador
                            </span>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => handleSaveTomadorToCrm(false)}
                              className="min-h-[40px] sm:min-h-0 sm:h-7 px-3 sm:px-2.5 rounded-xl sm:rounded-lg text-xs sm:text-[11px] font-bold border-emerald-500/40 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/10"
                              title="Gravar CPF, contato e endereço no cadastro do hóspede/empresa para as próximas notas"
                            >
                              💾 Salvar no Cadastro
                            </Button>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                            <div className="sm:col-span-4 space-y-1 min-w-0">
                              <Label className="text-[11px] font-bold">CEP</Label>
                              <div className="flex gap-1.5">
                                <Input 
                                  inputMode="numeric"
                                  autoCorrect="off"
                                  autoCapitalize="none"
                                  spellCheck={false}
                                  placeholder="28035-000"
                                  value={formTomadorCep}
                                  onChange={e => {
                                    const val = e.target.value
                                    tomadorFormDirtyRef.current = true
                                    setFormTomadorCep(val)
                                    syncFormToPreview({ tomadorCep: val })
                                    const cleanVal = val.replace(/\D/g, "")
                                    if (cleanVal.length === 8) {
                                      handleLookupCep(cleanVal)
                                    }
                                  }}
                                  onBlur={() => handleSaveTomadorToCrm(true)}
                                  className="h-11 md:h-9 text-base md:text-xs rounded-xl flex-1 min-w-0"
                                />
                                <Button 
                                  type="button" 
                                  size="sm"
                                  onClick={handleLookupCep}
                                  disabled={isLookingUpCep}
                                  className="h-11 w-11 md:h-9 md:w-auto md:px-2.5 rounded-xl text-xs font-bold bg-muted hover:bg-muted/80 text-foreground border border-border shrink-0"
                                  title="Buscar endereço pelo CEP"
                                  aria-label="Buscar endereço pelo CEP"
                                >
                                  <Search className={`w-4 h-4 md:w-3.5 md:h-3.5 ${isLookingUpCep ? 'animate-spin' : ''}`} aria-hidden="true" />
                                </Button>
                              </div>
                            </div>

                            <div className="sm:col-span-6 space-y-1 min-w-0">
                              <Label className="text-[11px] font-bold">Logradouro / Rua</Label>
                              <Input 
                                placeholder="Ex: Rua Sebastião Rangel"
                                value={formTomadorEndereco}
                                onChange={e => {
                                  const val = e.target.value
                                  tomadorFormDirtyRef.current = true
                                  setFormTomadorEndereco(val)
                                  syncFormToPreview({ tomadorEndereco: val })
                                }}
                                onBlur={() => handleSaveTomadorToCrm(true)}
                                className="h-11 md:h-9 text-base md:text-xs rounded-xl"
                              />
                            </div>

                            <div className="sm:col-span-2 space-y-1 min-w-0">
                              <Label className="text-[11px] font-bold">Número</Label>
                              <Input 
                                inputMode="numeric"
                                placeholder="Ex: 26"
                                value={formTomadorNumero}
                                onChange={e => {
                                  const val = e.target.value
                                  tomadorFormDirtyRef.current = true
                                  setFormTomadorNumero(val)
                                  syncFormToPreview({ tomadorNumero: val })
                                }}
                                onBlur={() => handleSaveTomadorToCrm(true)}
                                className="h-11 md:h-9 text-base md:text-xs rounded-xl"
                              />
                            </div>

                            <div className="sm:col-span-3 space-y-1 min-w-0">
                              <Label className="text-[11px] font-bold">Complemento</Label>
                              <Input 
                                placeholder="Apto, Sala, Bloco..."
                                value={formTomadorComplemento}
                                onChange={e => {
                                  const val = e.target.value
                                  tomadorFormDirtyRef.current = true
                                  setFormTomadorComplemento(val)
                                  syncFormToPreview({ tomadorComplemento: val })
                                }}
                                onBlur={() => handleSaveTomadorToCrm(true)}
                                className="h-11 md:h-9 text-base md:text-xs rounded-xl"
                              />
                            </div>

                            <div className="sm:col-span-3 space-y-1 min-w-0">
                              <Label className="text-[11px] font-bold">Bairro</Label>
                              <Input 
                                placeholder="Ex: Centro"
                                value={formTomadorBairro}
                                onChange={e => {
                                  const val = e.target.value
                                  tomadorFormDirtyRef.current = true
                                  setFormTomadorBairro(val)
                                  syncFormToPreview({ tomadorBairro: val })
                                }}
                                onBlur={() => handleSaveTomadorToCrm(true)}
                                className="h-11 md:h-9 text-base md:text-xs rounded-xl"
                              />
                            </div>

                            <div className="sm:col-span-4 space-y-1 min-w-0">
                              <Label className="text-[11px] font-bold">Município</Label>
                              <Input 
                                placeholder="Ex: Campos dos Goytacazes"
                                value={formTomadorCidade}
                                onChange={e => {
                                  const val = e.target.value
                                  tomadorFormDirtyRef.current = true
                                  setFormTomadorCidade(val)
                                  syncFormToPreview({ tomadorCidade: val })
                                }}
                                onBlur={() => handleSaveTomadorToCrm(true)}
                                className="h-11 md:h-9 text-base md:text-xs rounded-xl"
                              />
                            </div>

                            <div className="sm:col-span-2 space-y-1 min-w-0">
                              <Label className="text-[11px] font-bold">UF / Estado</Label>
                              <Input 
                                autoCorrect="off"
                                autoCapitalize="characters"
                                spellCheck={false}
                                placeholder="RJ"
                                value={formTomadorUf}
                                onChange={e => {
                                  const val = e.target.value
                                  tomadorFormDirtyRef.current = true
                                  setFormTomadorUf(val)
                                  syncFormToPreview({ tomadorUf: val })
                                }}
                                onBlur={() => handleSaveTomadorToCrm(true)}
                                className="h-11 md:h-9 text-base md:text-xs rounded-xl"
                              />
                            </div>
                          </div>
                        </div>

                        {/* Seção Estadia & Valores */}
                        <div className="space-y-2.5 pt-2 border-t border-border">
                          <span className="text-xs font-black uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                            <Calendar className="w-3.5 h-3.5 text-primary shrink-0" aria-hidden="true" /> Estadia &amp; Valores
                          </span>

                          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                            <div className="space-y-1 min-w-0">
                              <Label className="text-[11px] font-bold">Flat Nº</Label>
                              <Input 
                                inputMode="numeric"
                                autoCorrect="off"
                                autoCapitalize="none"
                                spellCheck={false}
                                placeholder="Ex: 102"
                                value={formFlatNumber}
                                onChange={e => {
                                  const val = e.target.value
                                  setFormFlatNumber(val)
                                  syncFormToPreview({ flatNumber: val })
                                }}
                                className="h-11 md:h-9 text-base md:text-xs rounded-xl"
                              />
                            </div>

                            <div className="space-y-1 min-w-0 sm:order-4">
                              <Label className="text-[11px] font-bold">Diárias</Label>
                              <Input 
                                type="number"
                                inputMode="numeric"
                                min={1}
                                value={rawFormDiarias ?? formDiarias}
                                onChange={e => {
                                  const raw = e.target.value
                                  setRawFormDiarias(raw)
                                  if (raw.trim() === "") return
                                  const parsed = Number(raw)
                                  if (!Number.isNaN(parsed) && parsed >= 1) {
                                    const d = Math.round(parsed)
                                    setFormDiarias(d)
                                    syncFormToPreview({ quantidadeDiarias: d })
                                  }
                                }}
                                onBlur={() => {
                                  if (rawFormDiarias !== undefined) {
                                    const parsed = rawFormDiarias.trim() === "" ? 1 : Number(rawFormDiarias)
                                    const clamped = Number.isNaN(parsed) || parsed < 1 ? 1 : Math.round(parsed)
                                    setFormDiarias(clamped)
                                    setRawFormDiarias(undefined)
                                    syncFormToPreview({ quantidadeDiarias: clamped })
                                  }
                                }}
                                className="h-11 md:h-9 text-base md:text-xs rounded-xl"
                              />
                            </div>

                            <div className="col-span-2 sm:col-span-1 space-y-1 min-w-0 sm:order-2">
                              <Label className="text-[11px] font-bold">Check-in</Label>
                              <Input 
                                type="date"
                                value={formCheckin}
                                onChange={e => handleDateChange(e.target.value, undefined)}
                                className="h-11 md:h-9 text-base md:text-xs rounded-xl"
                              />
                            </div>

                            <div className="col-span-2 sm:col-span-1 space-y-1 min-w-0 sm:order-3">
                              <Label className="text-[11px] font-bold">Check-out</Label>
                              <Input 
                                type="date"
                                value={formCheckout}
                                onChange={e => handleDateChange(undefined, e.target.value)}
                                className="h-11 md:h-9 text-base md:text-xs rounded-xl"
                              />
                            </div>

                            <div className="col-span-2 space-y-1 min-w-0 sm:order-5">
                              <Label className="text-[11px] font-bold">Valor Total do Serviço (R$)</Label>
                              <Input 
                                type="number"
                                inputMode="decimal"
                                step="0.01"
                                placeholder="0.00"
                                value={formValor}
                                onChange={e => {
                                  const val = e.target.value
                                  setFormValor(val)
                                  syncFormToPreview({ valorServico: val })
                                }}
                                className="h-11 md:h-9 text-base md:text-xs rounded-xl font-black text-emerald-600"
                              />
                            </div>

                            <div className="col-span-2 space-y-1 min-w-0 sm:order-6">
                              <Label className="text-[11px] font-bold">Alíquota ISS (%)</Label>
                              <Input 
                                type="number"
                                inputMode="decimal"
                                step="0.01"
                                value={formAliquota}
                                onChange={e => {
                                  const val = e.target.value
                                  setFormAliquota(val)
                                  syncFormToPreview({ aliquotaIss: val })
                                }}
                                className="h-11 md:h-9 text-base md:text-xs rounded-xl"
                              />
                            </div>
                          </div>
                        </div>

                        {/* Seção Discriminação do Serviço com Tags Rápidas */}
                        <div className="space-y-2 pt-2 border-t border-border">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <Label className="text-[11px] font-bold">Discriminação dos Serviços (Hóspede, Flat, IN/OUT, RLOC/B2B)</Label>
                            <button
                              type="button"
                              onClick={() => {
                                const guest = (linkedGuest || selectedGuest)?.fullName || (linkedGuest || selectedGuest)?.name || linkedReservation?.guestName || formTomadorNome || "Hóspede"
                                const extraIds = linkedReservation ? {
                                  b2bNumber: linkedReservation.b2bReservationNumber || linkedReservation.externalReservationNumber || undefined,
                                  rloc: linkedReservation.b2bLocatorRloc || undefined,
                                  costCenter: linkedReservation.costCenter || undefined,
                                  companyName: linkedCompany?.corporateName || linkedReservation.companyName || undefined,
                                  agencyName: linkedAgency?.tradeName || linkedAgency?.corporateName || linkedReservation.agencyName || undefined,
                                  nfseBodyInstructions: linkedReservation.nfseBodyInstructions || undefined
                                } : undefined
                                const desc = (tomadorMode === "pj" || tomadorMode === "agency")
                                  ? buildCorporateDescription(guest, formFlatNumber, formCheckin, formCheckout, formDiarias, extraIds)
                                  : buildStandardDescription(guest, formFlatNumber, formCheckin, formCheckout, formDiarias, extraIds)
                                tomadorFormDirtyRef.current = true
                                setFormDescricao(desc)
                                syncFormToPreview({ descricaoServico: desc })
                              }}
                              className="min-h-[36px] sm:min-h-0 px-2 py-1 text-xs sm:text-[10px] text-primary font-bold hover:underline"
                            >
                              ↺ Gerar automático
                            </button>
                          </div>

                          <Textarea 
                            rows={4}
                            value={formDescricao}
                            onChange={e => {
                              const val = e.target.value
                              tomadorFormDirtyRef.current = true
                              setFormDescricao(val)
                              syncFormToPreview({ descricaoServico: val })
                            }}
                            onBlur={() => handleSaveTomadorToCrm(true)}
                            className="text-base md:text-xs font-mono rounded-xl p-3 md:p-2.5 bg-background leading-relaxed"
                          />
                        </div>
                      </div>
                    )}
                  </CardContent>
                </Card>
              </div>

              {/* ── COLUNA 2 (DIREITA): LIVE DANFSE VISUAL PREVIEW & TRANSMISSÃO ── */}
              <div className="lg:col-span-5 space-y-4 min-w-0">
                <Card className="rounded-2xl sm:rounded-3xl border border-border shadow-md overflow-hidden bg-white dark:bg-card min-w-0">
                  <CardHeader className="p-3.5 bg-muted/40 border-b border-border flex flex-row flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <FileText className="w-4 h-4 text-primary shrink-0" aria-hidden="true" />
                      <span className="text-xs font-black text-foreground">Espelho DANFSE ao Vivo</span>
                    </div>
                    <Badge variant="outline" className="text-[10px] font-mono border-emerald-500/40 text-emerald-700 dark:text-emerald-300 shrink-0">
                      ● Prévia em Tempo Real
                    </Badge>
                  </CardHeader>

                  <CardContent className="p-3.5 sm:p-4 space-y-3 sm:space-y-3.5 text-xs sm:text-[11px]">
                    {/* Cabeçalho Oficial do DANFSE */}
                    <div className="border border-border/80 rounded-2xl p-3 bg-muted/10 space-y-2 text-center">
                      <div className="font-black text-xs uppercase tracking-wide text-foreground fiscal-heading-balance">
                        República Federativa do Brasil • Gov.br
                      </div>
                      <div className="text-[10px] text-muted-foreground font-semibold">
                        Ambiente de Dados Nacional (ADN / SEFIN) • Município: Campos dos Goytacazes/RJ
                      </div>
                      <div className="inline-block bg-primary/10 text-primary font-black px-2.5 py-0.5 rounded-md text-[10px] leading-snug">
                        DOCUMENTO AUXILIAR DA NOTA FISCAL DE SERVIÇOS ELETRÔNICA (DANFSE)
                      </div>
                      <div className="flex flex-wrap justify-between gap-x-3 gap-y-1 text-[10px] font-mono text-muted-foreground pt-1.5 border-t border-border/40">
                        <span>Nº: <strong>{lastEmittedInvoice?.numeroNfse || "PRÉVIA"}</strong></span>
                        <span>Emissão: <strong>{new Date().toLocaleDateString("pt-BR")}</strong></span>
                        <span>Comp: <strong>{new Date().toISOString().substring(0, 7)}</strong></span>
                      </div>
                    </div>

                    {/* Prestador */}
                    <div className="border border-border/80 rounded-2xl p-2.5 bg-muted/5 space-y-1">
                      <span className="font-black text-[10px] uppercase text-muted-foreground tracking-wider">Emitente da NFS-e (Prestador de Serviços)</span>
                      <div className="font-bold text-foreground break-words">RENTAL MILLER&apos;S LTDA (CORPFLATS HOTELARIA)</div>
                      <div className="text-muted-foreground text-[10px]">
                        CNPJ: <span className="font-mono font-bold">47.964.813/0001-65</span> • IM: <span className="font-mono">142591</span>
                      </div>
                      <div className="text-muted-foreground text-[10px] break-words">
                        Rua Conselheiro Otaviano, 209, Centro • Campos dos Goytacazes/RJ • CEP 28010-140
                      </div>
                    </div>

                    {/* Tomador */}
                    <div className="border border-border/80 rounded-2xl p-2.5 bg-muted/5 space-y-1 min-w-0">
                      <div className="flex justify-between items-center gap-2">
                        <span className="font-black text-[10px] uppercase text-muted-foreground tracking-wider">Tomador do Serviço</span>
                        <Badge className="text-[9px] h-4 px-1.5 shrink-0" variant="outline">
                          {previewTomadorDoc.replace(/\D/g, "").length === 14 ? "🏢 PJ" : "👤 PF"}
                        </Badge>
                      </div>
                      <div className="font-bold text-foreground break-words">{previewTomadorNome}</div>
                      <div className="text-muted-foreground text-[10px] font-mono fiscal-break-anywhere">
                        CPF/CNPJ: <strong>{previewTomadorDoc}</strong>
                      </div>
                      <div className="text-muted-foreground text-[10px] break-words">
                        {previewTomadorEndereco}
                      </div>
                    </div>

                    {/* Discriminação do Serviço */}
                    <div className="border border-border/80 rounded-2xl p-2.5 bg-muted/5 space-y-1">
                      <span className="font-black text-[10px] uppercase text-muted-foreground tracking-wider">Discriminação dos Serviços</span>
                      <div className="text-[11px] sm:text-[10px] font-mono whitespace-pre-wrap break-words text-foreground/90 leading-relaxed bg-background/50 p-2 rounded-xl border border-border/50 max-h-36 overflow-y-auto overscroll-contain">
                        {previewDescricao}
                      </div>
                    </div>

                    {/* Valores e Tributação */}
                    <div className="border border-border/80 rounded-2xl p-2.5 bg-muted/10 space-y-2">
                      <span className="font-black text-[10px] uppercase text-muted-foreground tracking-wider">Valores &amp; Tributos</span>
                      <div className="px-2.5 py-1.5 rounded-xl border border-[#C5A059]/35 bg-[#0F3D4C]/[0.06] dark:bg-[#091E26] text-[10px] font-mono text-[#0F3D4C] dark:text-[#E5C98B] flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
                        <span><strong>cTribNac:</strong> {fiscalSettings.codigoTributacaoNacional || "09.01.04"} / {fiscalSettings.codigoTributacaoMunicipal || "001"}</span>
                        <span><strong>NBS:</strong> {fiscalSettings.cNBS || "103031100"}</span>
                        <span><strong>IBS/CBS:</strong> CST {fiscalSettings.cstIbsCbs || "200"} • ClassTrib {fiscalSettings.cClassTrib || "200048"}</span>
                        <span><strong>cAtvSN:</strong> {fiscalSettings.cAtvSN || "07"}</span>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 sm:gap-2 text-[11px] sm:text-[10px]">
                        <div className="flex justify-between gap-2"><span className="text-muted-foreground">Valor dos Serviços:</span> <strong className="font-mono tabular-nums">R$ {previewValorServico.toFixed(2)}</strong></div>
                        <div className="flex justify-between gap-2"><span className="text-muted-foreground">Deduções Legais:</span> <span className="font-mono tabular-nums">R$ 0,00</span></div>
                        <div className="flex justify-between gap-2"><span className="text-muted-foreground">Base de Cálculo:</span> <span className="font-mono tabular-nums">R$ {previewValorServico.toFixed(2)}</span></div>
                        <div className="flex justify-between gap-2"><span className="text-muted-foreground">Alíquota ISS:</span> <span className="font-mono tabular-nums">{previewAliquotaIss.toFixed(2)}%</span></div>
                      </div>

                      <div className="pt-2 border-t border-border/60 flex justify-between items-center text-xs">
                        <span className="font-bold text-muted-foreground">Valor do ISS:</span>
                        <strong className="font-mono text-foreground font-black tabular-nums">R$ {previewValorIss.toFixed(2)}</strong>
                      </div>

                      <div className="flex justify-between items-center text-sm pt-1 border-t border-border/40">
                        <span className="font-black text-foreground">Valor Líquido:</span>
                        <strong className="font-mono text-emerald-600 font-black tabular-nums">R$ {previewValorServico.toFixed(2)}</strong>
                      </div>
                    </div>

                    {/* Botão Principal de Transmissão */}
                    <Button 
                      onClick={() => handleEmitInvoice()}
                      disabled={isEmitting || !previewTomadorNome || previewValorServico <= 0}
                      className="w-full min-h-[48px] sm:min-h-0 sm:h-11 h-auto py-2.5 px-4 rounded-2xl font-black text-xs gap-2 shadow-md bg-emerald-600 hover:bg-emerald-700 text-white whitespace-normal text-center leading-snug"
                    >
                      {isEmitting ? (
                        <>
                          <RefreshCw className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
                          <span>Transmitindo ao Emissor Nacional (Gov.br)...</span>
                        </>
                      ) : (
                        <>
                          <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                          <span>Transmitir NFS-e Oficial (Gov.br / Padrão Nacional)</span>
                        </>
                      )}
                    </Button>
                  </CardContent>
                </Card>
              </div>
            </div>
          </TabsContent>

          {/* ══════════════════════════════════════════════════════════════════════
              R3: ABA FATURAMENTO & LOTE (RESERVAS PENDENTES & B2B CONSOLIDADO)
             ══════════════════════════════════════════════════════════════════════ */}
          <TabsContent value="batch" className="space-y-4 m-0 min-w-0">
            {channelRules.autoCheckout === false && (
              <div className="p-3.5 rounded-2xl border border-amber-500/40 bg-amber-500/10 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                <div className="flex items-start gap-2.5 min-w-0">
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" aria-hidden="true" />
                  <div className="text-xs text-amber-900 dark:text-amber-200 leading-relaxed">
                    <strong>Chave Mestra Global de Auto-Emissão está desligada:</strong> nenhuma reserva (mesmo com emissão automática marcada) será emitida automaticamente no check-out até reativá-la em Configurações.
                  </div>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setActiveTab("settings")}
                  className="shrink-0 h-8 rounded-xl text-[11px] font-bold border-amber-500/40 text-amber-800 dark:text-amber-200 hover:bg-amber-500/15"
                >
                  Abrir Configurações
                </Button>
              </div>
            )}
            <Card className="rounded-2xl sm:rounded-3xl border border-border shadow-sm overflow-hidden min-w-0">
              <CardHeader className="p-3.5 sm:p-5 border-b border-border flex flex-col md:flex-row md:items-center justify-between gap-3">
                <div className="min-w-0">
                  <CardTitle className="fiscal-heading-balance text-base font-black text-foreground flex items-center gap-2">
                    <Zap className="w-4 h-4 text-amber-500 shrink-0" aria-hidden="true" />
                    <span>Fila de Reservas Pendentes de NFS-e</span>
                  </CardTitle>
                  <CardDescription className="fiscal-text-pretty text-xs mt-0.5">
                    Estadias finalizadas ou ativas que ainda não possuem nota fiscal autorizada vinculada
                  </CardDescription>
                </div>

                {/* Botões de Ação em Lote */}
                <div className="grid grid-cols-2 sm:flex sm:items-center gap-2 sm:flex-wrap w-full md:w-auto">
                  <Button 
                    variant="outline" 
                    size="sm"
                    onClick={fetchReservations}
                    disabled={loadingReservations}
                    className="min-h-[44px] sm:min-h-0 sm:h-9 px-3 rounded-xl text-xs font-bold gap-1.5"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 shrink-0 ${loadingReservations ? "animate-spin" : ""}`} aria-hidden="true" />
                    <span>{loadingReservations ? "Atualizando..." : "Atualizar"}</span>
                  </Button>

                  <Button 
                    size="sm"
                    onClick={handleBatchEmitSelected}
                    disabled={selectedPendingIds.length === 0 || batchEmitting}
                    className="min-h-[44px] sm:min-h-0 sm:h-9 px-3 sm:px-3.5 rounded-xl text-xs font-bold gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white"
                  >
                    <Zap className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span className="truncate">Emitir ({selectedPendingIds.length})</span>
                  </Button>

                  <Button 
                    size="sm"
                    variant="outline"
                    onClick={handleOpenConsolidatedModal}
                    disabled={selectedPendingIds.length < 2}
                    className="col-span-2 sm:col-span-1 min-h-[44px] sm:min-h-0 sm:h-9 px-3.5 rounded-xl text-xs font-bold gap-1.5 border-indigo-500/40 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-500/10"
                  >
                    <Building2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>Faturamento B2B Consolidado</span>
                  </Button>
                </div>
              </CardHeader>

              {/* Escopo Inteligente: Prioritárias vs Hospedados vs Futuras vs Histórico Completo */}
              <div className="px-3.5 sm:px-4 pt-3 pb-2.5 bg-muted/10 border-b border-border/60 flex flex-col sm:flex-row sm:flex-wrap sm:items-center justify-between gap-2 text-xs">
                <div className="flex sm:flex-wrap items-center gap-1.5 overflow-x-auto overscroll-x-contain fiscal-no-scrollbar pb-0.5 sm:pb-0">
                  {([
                    {
                      id: "priority",
                      shortLabel: `Prioritárias (PJ/30d) (${pendingScopeCounts.priority})`,
                      fullLabel: `Prioritárias: PJ, Faturado & Check-outs 30d (${pendingScopeCounts.priority})`
                    },
                    {
                      id: "in_stay",
                      shortLabel: `Hospedados (${pendingScopeCounts.in_stay})`,
                      fullLabel: `Hospedados Agora (${pendingScopeCounts.in_stay})`
                    },
                    {
                      id: "future",
                      shortLabel: `Futuras (${pendingScopeCounts.future})`,
                      fullLabel: `Reservas Futuras (${pendingScopeCounts.future})`
                    },
                    {
                      id: "all",
                      shortLabel: `Todas (${pendingScopeCounts.all})`,
                      fullLabel: `Histórico Completo (${pendingScopeCounts.all})`
                    }
                  ] as const).map(sc => (
                    <button
                      key={sc.id}
                      type="button"
                      onClick={() => {
                        setPendingScopeFilter(sc.id)
                        setSelectedPendingIds([])
                      }}
                      aria-pressed={pendingScopeFilter === sc.id && !pendingSearch.trim()}
                      className={`shrink-0 min-h-[40px] sm:min-h-0 px-3 py-2 sm:py-1.5 rounded-xl font-bold border transition-all whitespace-nowrap text-xs ${
                        pendingScopeFilter === sc.id && !pendingSearch.trim()
                          ? "bg-primary text-primary-foreground border-primary shadow-2xs"
                          : "bg-background text-muted-foreground border-border hover:border-primary/40 hover:text-foreground"
                      }`}
                    >
                      <span className="sm:hidden">{sc.shortLabel}</span>
                      <span className="hidden sm:inline">{sc.fullLabel}</span>
                    </button>
                  ))}
                </div>
                {pendingSearch.trim() && (
                  <span className="text-[11px] font-semibold text-primary">
                    Busca ativa em todo o histórico ({pendingScopeCounts.all} estadias)
                  </span>
                )}
              </div>

              {/* Barra de Filtros das Pendências */}
              <search
                aria-label="Filtrar reservas pendentes de NFS-e"
                className="p-3.5 sm:p-4 bg-muted/20 border-b border-border flex flex-col md:flex-row md:flex-wrap md:items-center gap-2.5 md:gap-3 text-xs"
              >
                <div className="relative w-full md:w-64">
                  <Search className="w-4 h-4 md:w-3.5 md:h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none" aria-hidden="true" />
                  <Input 
                    type="search"
                    inputMode="search"
                    autoCorrect="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    aria-label="Buscar hóspede, flat, RLOC ou código da reserva"
                    placeholder="Buscar hóspede, flat, RLOC, código..."
                    value={pendingSearch}
                    onChange={e => setPendingSearch(e.target.value)}
                    className="pl-9 md:pl-8 pr-10 text-base md:text-xs h-11 md:h-8.5 rounded-xl bg-background"
                  />
                  {pendingSearch && (
                    <button
                      type="button"
                      aria-label="Limpar busca de reservas pendentes"
                      onClick={() => setPendingSearch("")}
                      className="absolute right-0.5 top-1/2 -translate-y-1/2 w-10 h-10 md:w-7 md:h-7 flex items-center justify-center rounded-lg text-muted-foreground hover:text-foreground"
                    >
                      <X className="w-4 h-4 md:w-3.5 md:h-3.5" aria-hidden="true" />
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-2 md:flex md:flex-wrap items-stretch md:items-center gap-2 w-full md:w-auto">
                  <div className="flex flex-col md:flex-row md:items-center gap-0.5 md:gap-1.5 bg-muted/60 px-2.5 py-1.5 md:py-1 rounded-xl border border-border min-w-0">
                    <label htmlFor="batch-type-filter" className="text-[10px] md:text-xs text-muted-foreground font-bold shrink-0">
                      Tomador:
                    </label>
                    <select
                      id="batch-type-filter"
                      value={pendingTypeFilter}
                      onChange={(e: any) => setPendingTypeFilter(e.target.value)}
                      className="bg-transparent font-bold text-foreground text-base md:text-xs cursor-pointer focus:outline-hidden w-full md:w-auto min-w-0"
                    >
                      <option value="all">Todos</option>
                      <option value="pf">Pessoa Física (PF)</option>
                      <option value="pj">Empresa (PJ)</option>
                      <option value="agency">Agência B2B (PJ)</option>
                    </select>
                  </div>

                  <div className="flex flex-col md:flex-row md:items-center gap-0.5 md:gap-1.5 bg-muted/60 px-2.5 py-1.5 md:py-1 rounded-xl border border-border min-w-0">
                    <label htmlFor="batch-company-filter" className="text-[10px] md:text-xs text-muted-foreground font-bold shrink-0">
                      Empresa:
                    </label>
                    <select
                      id="batch-company-filter"
                      value={pendingCompanyFilter}
                      onChange={e => setPendingCompanyFilter(e.target.value)}
                      className="bg-transparent font-bold text-foreground text-base md:text-xs cursor-pointer focus:outline-hidden w-full md:w-auto md:max-w-[160px] truncate min-w-0"
                    >
                      <option value="all">Todas as Empresas</option>
                      {companies.map(c => (
                        <option key={c.id} value={String(c.id)}>{c.corporateName || c.name}</option>
                      ))}
                    </select>
                  </div>

                  <div className="flex flex-col md:flex-row md:items-center gap-0.5 md:gap-1.5 bg-violet-500/10 px-2.5 py-1.5 md:py-1 rounded-xl border border-violet-500/30 min-w-0">
                    <label htmlFor="batch-agency-filter" className="text-[10px] md:text-xs text-violet-700 dark:text-violet-300 font-bold shrink-0">
                      Agência B2B:
                    </label>
                    <select
                      id="batch-agency-filter"
                      value={pendingAgencyFilter}
                      onChange={e => setPendingAgencyFilter(e.target.value)}
                      className="bg-transparent font-bold text-foreground text-base md:text-xs cursor-pointer focus:outline-hidden w-full md:w-auto md:max-w-[160px] truncate min-w-0"
                    >
                      <option value="all">Todas as Agências</option>
                      {agencies.map(a => (
                        <option key={a.id} value={String(a.id)}>{a.tradeName || a.corporateName}</option>
                      ))}
                    </select>
                  </div>

                  <div className="flex flex-col md:flex-row md:items-center gap-0.5 md:gap-1.5 bg-muted/60 px-2.5 py-1.5 md:py-1 rounded-xl border border-border min-w-0">
                    <label htmlFor="batch-cadastral-filter" className="text-[10px] md:text-xs text-muted-foreground font-bold shrink-0">
                      Cadastro:
                    </label>
                    <select
                      id="batch-cadastral-filter"
                      value={pendingCadastralFilter}
                      onChange={(e: any) => setPendingCadastralFilter(e.target.value)}
                      className="bg-transparent font-bold text-foreground text-base md:text-xs cursor-pointer focus:outline-hidden w-full md:w-auto min-w-0"
                    >
                      <option value="all">Todos</option>
                      <option value="ready">Prontos c/ Doc</option>
                      <option value="pending_doc">Falta CPF/CNPJ</option>
                    </select>
                  </div>
                </div>

                <div className="flex items-center justify-end gap-2 md:ml-auto pt-1 md:pt-0 border-t border-border/50 md:border-0">
                  <div className="text-muted-foreground font-mono text-[11px] sm:text-xs whitespace-nowrap">
                    <span className="sm:hidden">{filteredPendingReservations.length} pend. • {selectedPendingIds.length} sel.</span>
                    <span className="hidden sm:inline">{filteredPendingReservations.length} encontradas • {selectedPendingIds.length} selecionadas</span>
                  </div>
                </div>
              </search>

              {/* Lista Responsiva de Reservas Pendentes (Cards < 720px via @container | Tabela >= 720px) */}
              <CardContent className="p-0">
                {loadingReservations && reservations.length === 0 ? (
                  <div className="p-10 sm:p-12 text-center text-xs text-muted-foreground space-y-2">
                    <RefreshCw className="w-7 h-7 text-[#0F3D4C] dark:text-[#E5C98B] mx-auto animate-spin" aria-hidden="true" />
                    <p className="font-bold text-foreground">Carregando fila de reservas pendentes de NFS-e...</p>
                    <p className="text-[11px] fiscal-text-pretty">Buscando estadias no servidor.</p>
                  </div>
                ) : reservationsLoadError && reservations.length === 0 ? (
                  <div className="p-10 sm:p-12 text-center text-xs text-muted-foreground space-y-3">
                    <AlertTriangle className="w-8 h-8 text-amber-500 mx-auto" aria-hidden="true" />
                    <p className="font-bold text-foreground">Erro ao carregar a fila de reservas</p>
                    <p className="text-[11px] fiscal-text-pretty max-w-md mx-auto">{reservationsLoadError}</p>
                    <Button
                      type="button"
                      size="sm"
                      onClick={fetchReservations}
                      className="min-h-[44px] sm:min-h-0 sm:h-9 px-4 rounded-xl text-xs font-bold gap-1.5 bg-[#0F3D4C] hover:bg-[#091E26] text-white"
                    >
                      <RefreshCw className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span>Tentar novamente</span>
                    </Button>
                  </div>
                ) : filteredPendingReservations.length === 0 ? (
                  <div className="p-10 sm:p-12 text-center text-xs text-muted-foreground space-y-2">
                    <CheckCircle2 className="w-8 h-8 text-emerald-500 mx-auto opacity-70" aria-hidden="true" />
                    <p className="font-bold">Nenhuma reserva pendente de NFS-e encontrada.</p>
                    <p className="text-[11px] fiscal-text-pretty">Todas as estadias elegíveis já foram faturadas ou filtradas.</p>
                  </div>
                ) : (
                  <div className="fiscal-list-container">
                    {/* ── MOBILE / NARROW CONTAINER: CARDS TOUCH-FRIENDLY ── */}
                    <div className="fiscal-list-cards gap-3 p-3 bg-muted/10">
                      {/* Barra "Selecionar todas" sincronizada com o breakpoint @container fiscal-list (< 720px) */}
                      <div className="flex items-center justify-between gap-2 px-1 border-b border-border/50 pb-1">
                        <label className="inline-flex items-center gap-2 min-h-[44px] pr-2 cursor-pointer text-xs font-bold text-foreground select-none whitespace-nowrap shrink-0">
                          <input
                            type="checkbox"
                            checked={selectedPendingIds.length > 0 && selectedPendingIds.length === filteredPendingReservations.length}
                            onChange={handleSelectAllPending}
                            className="w-4 h-4 rounded cursor-pointer"
                          />
                          <span>Selecionar todas ({filteredPendingReservations.length})</span>
                        </label>
                        {selectedPendingIds.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setSelectedPendingIds([])}
                            className="min-h-[44px] px-2 text-xs font-bold text-primary hover:underline whitespace-nowrap shrink-0"
                          >
                            Limpar ({selectedPendingIds.length})
                          </button>
                        )}
                      </div>
                      {filteredPendingReservations.map(res => {
                        const rowKey = String(res.id || res.code)
                        const isSelected = selectedPendingIds.includes(rowKey)
                        const activeType: "guest" | "company" | "agency" = res.activeTomadorType || pendingTomadorOverrides[rowKey] || (res.invoiceRecipientType === "agency" ? "agency" : res.invoiceRecipientType === "company" ? "company" : res.isAgency ? "agency" : res.isPj ? "company" : "guest")
                        const activeOpt = res.tomadorOptions?.[activeType]
                        const displayTomadorName = activeOpt?.name || activeOpt?.tomadorNome || res.tomadorDefaultName
                        const displayTomadorDoc = activeOpt ? (activeOpt.doc ?? activeOpt.tomadorCpfCnpj ?? "") : res.tomadorDefaultDoc
                        const cleanDisplayDoc = String(displayTomadorDoc || "").replace(/\D/g, "")
                        const displayHasDoc = activeType === "guest" ? cleanDisplayDoc.length >= 11 : cleanDisplayDoc.length === 14
                        const hasCompanyOption = Boolean(res.company || res.tomadorOptions?.company)
                        const hasAgencyOption = Boolean(res.agency || res.tomadorOptions?.agency)
                        const hasMultipleTomadores = hasCompanyOption || hasAgencyOption
                        const showSecondaryAgency = Boolean(res.agency && activeType !== "agency")
                        const showSecondaryCompany = Boolean(res.company && activeType !== "company")
                        const showDistinctGuest = Boolean(
                          res.guestName &&
                          String(res.guestName).trim().toLowerCase() !== String(displayTomadorName || "").trim().toLowerCase()
                        )

                        return (
                          <article
                            key={rowKey}
                            className={`rounded-2xl border bg-card p-3.5 shadow-2xs space-y-3 transition-colors min-w-0 ${
                              isSelected ? "border-primary bg-primary/5 ring-1 ring-primary/25" : "border-border"
                            }`}
                          >
                            {/* Cabeçalho do Card: Checkbox 44×44 + Flat/Código/Canal | Valor + Status Cadastral */}
                            <div className="flex items-start justify-between gap-2 min-w-0">
                              <div className="flex items-start gap-1 min-w-0 flex-1">
                                <label className="w-11 h-11 -ml-2 -mt-2 flex items-center justify-center shrink-0 cursor-pointer">
                                  <input
                                    type="checkbox"
                                    checked={isSelected}
                                    onChange={() => handleToggleSelectPending(rowKey)}
                                    aria-label={`Selecionar reserva Flat ${res.flatNumber} (${res.code || `#${res.id}`})`}
                                    className="w-4.5 h-4.5 rounded cursor-pointer"
                                  />
                                </label>
                                <div className="min-w-0 space-y-0.5">
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <span className="font-black text-sm text-foreground whitespace-nowrap">
                                      Flat {res.flatNumber}
                                    </span>
                                    <Badge
                                      variant="outline"
                                      className={`text-[10px] h-5 px-1.5 font-mono uppercase shrink-0 ${
                                        res.channel === "b2b"
                                          ? "border-violet-500/40 text-violet-600 bg-violet-500/10 font-bold"
                                          : "text-muted-foreground"
                                      }`}
                                    >
                                      {res.channel || "direto"}
                                    </Badge>
                                  </div>
                                  <div className="text-[11px] text-muted-foreground font-mono whitespace-nowrap">
                                    {res.code || `#${res.id}`}
                                  </div>
                                  {(res.b2bReservationNumber || res.b2bLocatorRloc) && (
                                    <div className="text-[10px] text-violet-600 dark:text-violet-400 font-bold font-mono fiscal-break-anywhere">
                                      {res.b2bReservationNumber ? `B2B #${res.b2bReservationNumber}` : ""}{" "}
                                      {res.b2bLocatorRloc ? `• RLOC ${res.b2bLocatorRloc}` : ""}
                                    </div>
                                  )}
                                </div>
                              </div>

                              <div className="text-right shrink-0 space-y-1">
                                <div className="text-base font-black text-emerald-600 font-mono tabular-nums leading-none">
                                  R$ {Number(res.accommodationAmount || res.totalAmount || res.price || 0).toFixed(2)}
                                </div>
                                <div className="text-[10px] text-muted-foreground font-semibold leading-none">
                                  Só Hospedagem
                                </div>
                                {Number(res.consumptionAmount || 0) > 0 && (
                                  <div>
                                    <Badge variant="outline" className="text-[9px] h-4.5 px-1.5 border-amber-500/40 text-amber-600 bg-amber-500/10 font-mono tabular-nums">
                                      +R$ {Number(res.consumptionAmount).toFixed(2)} Consumo
                                    </Badge>
                                  </div>
                                )}
                                <div className="flex justify-end">
                                  {displayHasDoc ? (
                                    <Badge className="bg-emerald-600 text-white text-[10px] h-5 px-1.5 gap-1">
                                      <Check className="w-2.5 h-2.5" aria-hidden="true" /> Pronto
                                    </Badge>
                                  ) : (
                                    <Badge variant="outline" className="border-amber-500/50 text-amber-700 dark:text-amber-300 bg-amber-500/10 text-[10px] h-5 px-1.5 gap-1">
                                      <AlertTriangle className="w-2.5 h-2.5" aria-hidden="true" /> Falta Doc
                                    </Badge>
                                  )}
                                </div>
                              </div>
                            </div>

                            {/* Bloco Tomador, Hóspede, Documento & Switcher */}
                            <div className="rounded-xl bg-muted/30 border border-border/60 p-2.5 space-y-1.5 min-w-0">
                              {showDistinctGuest && (
                                <div className="text-[11px] text-muted-foreground break-words">
                                  Hóspede: <strong className="text-foreground">{res.guestName}</strong>
                                </div>
                              )}
                              <div className="flex items-start justify-between gap-2 min-w-0">
                                <div className="font-bold text-xs text-foreground break-words min-w-0 flex-1">
                                  {displayTomadorName}
                                </div>
                                <div className="flex items-center gap-1 shrink-0 flex-wrap justify-end">
                                  <Badge
                                    variant="outline"
                                    className={`text-[10px] h-5 px-1.5 shrink-0 ${
                                      activeType === "agency"
                                        ? "border-violet-500/40 text-violet-600 bg-violet-500/10"
                                        : activeType === "company"
                                          ? "border-indigo-500/40 text-indigo-600 bg-indigo-500/10"
                                          : ""
                                    }`}
                                  >
                                    {activeType === "agency" ? "🟣 Agência" : activeType === "company" ? "🏢 Empresa" : "👤 PF"}
                                  </Badge>
                                  {res.nfHideFromGuest && (
                                    <Badge variant="outline" className="text-[9px] h-5 px-1.5 border-amber-500/40 text-amber-600 bg-amber-500/10 shrink-0">
                                      🔒 Sigilo
                                    </Badge>
                                  )}
                                </div>
                              </div>

                              <div className={`text-[11px] font-mono fiscal-break-anywhere ${displayHasDoc ? "text-muted-foreground" : "text-amber-600 dark:text-amber-400 font-semibold"}`}>
                                {displayTomadorDoc || "Sem CPF/CNPJ informado"}
                              </div>

                              {res.autoInvoiceStatus && res.autoInvoiceStatus !== "emitted" && res.autoInvoiceStatus !== "skipped_rule_off" && (
                                <div className="pt-0.5">
                                  <Badge
                                    variant="outline"
                                    title={res.autoInvoiceLastError || res.autoInvoiceStatus}
                                    className={`text-[10px] h-auto py-0.5 px-2 whitespace-normal leading-tight ${
                                      res.autoInvoiceStatus === "awaiting_document_whatsapp"
                                        ? "border-[#0F3D4C]/40 text-[#0F3D4C] dark:text-[#E5C98B] bg-[#0F3D4C]/10"
                                        : res.autoInvoiceStatus === "waiting_package_last_checkout"
                                          ? "border-violet-500/40 text-violet-700 dark:text-violet-300 bg-violet-500/10"
                                          : res.autoInvoiceStatus === "queued_retry" || res.autoInvoiceStatus === "skipped_disabled_global"
                                            ? "border-amber-500/40 text-amber-700 dark:text-amber-300 bg-amber-500/10"
                                            : "border-rose-500/40 text-rose-700 dark:text-rose-300 bg-rose-500/10"
                                    }`}
                                  >
                                    {res.autoInvoiceStatus === "awaiting_document_whatsapp"
                                      ? "💬 Aguardando CPF/CNPJ no WhatsApp"
                                      : res.autoInvoiceStatus === "waiting_package_last_checkout"
                                        ? "📦 Aguardando último flat do pacote"
                                        : res.autoInvoiceStatus === "skipped_disabled_global"
                                          ? "⏸ Auto-NFS-e pausada (Chave Mestra Global)"
                                          : res.autoInvoiceStatus === "blocked_unpaid"
                                            ? "⛔ Bloqueada: pagamento pendente"
                                            : res.autoInvoiceStatus === "queued_retry"
                                              ? "⏳ Na fila automática SEFIN"
                                              : "⚠️ Erro na auto-emissão"}
                                  </Badge>
                                </div>
                              )}

                              {/* Switcher de Tomador exibido APENAS quando há mais de 1 opção (sem duplicar PF solitário) */}
                              {hasMultipleTomadores && (
                                <div className="flex items-center gap-1.5 pt-1.5 border-t border-border/50 flex-wrap">
                                  <span className="text-[10px] font-bold text-muted-foreground uppercase mr-0.5">Tomador:</span>
                                  <button
                                    type="button"
                                    onClick={() => setPendingTomadorOverrides(prev => ({ ...prev, [rowKey]: "guest" }))}
                                    aria-pressed={activeType === "guest"}
                                    className={`min-h-[36px] px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-all ${
                                      activeType === "guest"
                                        ? "bg-primary text-primary-foreground border-primary"
                                        : "bg-background text-muted-foreground border-border hover:border-primary/40"
                                    }`}
                                  >
                                    👤 PF
                                  </button>
                                  {hasCompanyOption && (
                                    <button
                                      type="button"
                                      onClick={() => setPendingTomadorOverrides(prev => ({ ...prev, [rowKey]: "company" }))}
                                      aria-pressed={activeType === "company"}
                                      className={`min-h-[36px] px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-all ${
                                        activeType === "company"
                                          ? "bg-indigo-600 text-white border-indigo-600"
                                          : "bg-background text-muted-foreground border-border hover:border-indigo-500/40"
                                      }`}
                                    >
                                      🏢 Empresa
                                    </button>
                                  )}
                                  {hasAgencyOption && (
                                    <button
                                      type="button"
                                      onClick={() => setPendingTomadorOverrides(prev => ({ ...prev, [rowKey]: "agency" }))}
                                      aria-pressed={activeType === "agency"}
                                      className={`min-h-[36px] px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-all ${
                                        activeType === "agency"
                                          ? "bg-violet-600 text-white border-violet-600"
                                          : "bg-background text-muted-foreground border-border hover:border-violet-500/40"
                                      }`}
                                    >
                                      🟣 Agência
                                    </button>
                                  )}
                                </div>
                              )}

                              {/* Referência compacta 4-Pontas (exibe apenas entidade secundária distinta do Tomador ativo) */}
                              {(showSecondaryAgency || showSecondaryCompany) && (
                                <div className="pt-1 border-t border-border/40 text-[10px] text-muted-foreground space-y-0.5 break-words">
                                  {showSecondaryAgency && (
                                    <div>
                                      <span className="font-bold text-violet-700 dark:text-violet-300">
                                        🟣 {res.agency.tradeName || res.agency.corporateName || res.agency.name}
                                      </span>
                                      {res.agency.cnpj && <span className="font-mono ml-1">({res.agency.cnpj})</span>}
                                    </div>
                                  )}
                                  {showSecondaryCompany && (
                                    <div>
                                      <span className="font-bold text-foreground">
                                        🏢 {res.company.corporateName || res.company.name}
                                      </span>
                                      {res.company.cnpj && <span className="font-mono ml-1">({res.company.cnpj})</span>}
                                    </div>
                                  )}
                                </div>
                              )}
                            </div>

                            {/* Período & Diárias */}
                            <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground px-0.5">
                              <div className="flex items-center gap-1.5 font-medium text-foreground min-w-0">
                                <Calendar className="w-3.5 h-3.5 text-muted-foreground shrink-0" aria-hidden="true" />
                                <span className="truncate">{res.checkinDate} → {res.checkoutDate}</span>
                              </div>
                              <span className="font-bold text-foreground shrink-0">
                                {res.diarias} {res.diarias === 1 ? "diária" : "diárias"}
                              </span>
                            </div>

                            {/* Barra Inferior Full-Width de Ações (3 botões confortáveis sem corte em 360px) */}
                            <div className="grid grid-cols-3 gap-1 min-[375px]:gap-1.5 pt-0.5">
                              <Button
                                size="sm"
                                onClick={() => handleEmitPendingSingle(res)}
                                disabled={!displayHasDoc || isEmitting}
                                className="min-h-[44px] h-auto py-2 px-1 min-[375px]:px-1.5 text-[10px] min-[375px]:text-[11px] font-bold rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white gap-0.5 min-[375px]:gap-1 shadow-2xs justify-center"
                                aria-label={`Emitir NFS-e com 1 clique para Flat ${res.flatNumber}`}
                              >
                                <Zap className="w-3 h-3 min-[375px]:w-3.5 min-[375px]:h-3.5 shrink-0" aria-hidden="true" />
                                <span className="whitespace-nowrap">1-Clique NF</span>
                              </Button>

                              <Button
                                size="sm"
                                onClick={() => handleOpenEmitBoletoModal(res)}
                                className="min-h-[44px] h-auto py-2 px-1 min-[375px]:px-1.5 text-[10px] min-[375px]:text-[11px] font-bold rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white gap-0.5 min-[375px]:gap-1 shadow-2xs justify-center"
                                aria-label={`Emitir NFS-e e Boleto para Flat ${res.flatNumber}`}
                              >
                                <Building2 className="w-3 h-3 min-[375px]:w-3.5 min-[375px]:h-3.5 shrink-0" aria-hidden="true" />
                                <span className="whitespace-nowrap">NF + Boleto</span>
                              </Button>

                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => handleLoadToStudio(res)}
                                className="min-h-[44px] h-auto py-2 px-1 min-[375px]:px-1.5 text-[10px] min-[375px]:text-[11px] font-bold rounded-xl text-primary border-primary/30 hover:bg-primary/10 gap-0.5 min-[375px]:gap-1 justify-center"
                                aria-label={`Abrir Flat ${res.flatNumber} no Studio`}
                              >
                                <Sparkles className="w-3 h-3 min-[375px]:w-3.5 min-[375px]:h-3.5 shrink-0" aria-hidden="true" />
                                <span className="whitespace-nowrap">Studio</span>
                              </Button>
                            </div>
                          </article>
                        )
                      })}
                    </div>

                    {/* ── DESKTOP (>= 720px CONTAINER): TABELA COMPLETA INTACTA ── */}
                    <div
                      tabIndex={0}
                      role="region"
                      aria-label="Tabela de reservas pendentes de NFS-e"
                      className="fiscal-list-table overflow-x-auto overscroll-x-contain focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                    >
                      <table className="w-full text-xs text-left">
                        <thead className="sticky top-0 z-10 bg-muted/95 backdrop-blur-xs text-muted-foreground border-b border-border font-bold">
                          <tr>
                            <th scope="col" className="p-3 w-10 text-center">
                              <input 
                                type="checkbox" 
                                checked={selectedPendingIds.length > 0 && selectedPendingIds.length === filteredPendingReservations.length}
                                onChange={handleSelectAllPending}
                                aria-label="Selecionar todas as reservas pendentes"
                                className="rounded cursor-pointer"
                              />
                            </th>
                            <th scope="col" className="p-3">Código / Flat</th>
                            <th scope="col" className="p-3">Hóspede &amp; Tomador Selecionado</th>
                            <th scope="col" className="p-3">Agência / Empresa (4-Pontas)</th>
                            <th scope="col" className="p-3">Período / Diárias</th>
                            <th scope="col" className="p-3">Valor (R$)</th>
                            <th scope="col" className="p-3">Cadastro</th>
                            <th scope="col" className="p-3 text-right">Ações Rápidas</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border">
                          {filteredPendingReservations.map(res => {
                            const rowKey = String(res.id || res.code)
                            const isSelected = selectedPendingIds.includes(rowKey)
                            const activeType: "guest" | "company" | "agency" = res.activeTomadorType || pendingTomadorOverrides[rowKey] || (res.invoiceRecipientType === "agency" ? "agency" : res.invoiceRecipientType === "company" ? "company" : res.isAgency ? "agency" : res.isPj ? "company" : "guest")
                            const activeOpt = res.tomadorOptions?.[activeType]
                            const displayTomadorName = activeOpt?.name || activeOpt?.tomadorNome || res.tomadorDefaultName
                            const displayTomadorDoc = activeOpt ? (activeOpt.doc ?? activeOpt.tomadorCpfCnpj ?? "") : res.tomadorDefaultDoc
                            const cleanDisplayDoc = String(displayTomadorDoc || "").replace(/\D/g, "")
                            const displayHasDoc = activeType === "guest" ? cleanDisplayDoc.length >= 11 : cleanDisplayDoc.length === 14
                            return (
                              <tr key={rowKey} className={`hover:bg-muted/20 transition-colors ${isSelected ? 'bg-primary/5' : ''}`}>
                                <td className="p-3 text-center">
                                  <input 
                                    type="checkbox"
                                    checked={isSelected}
                                    onChange={() => handleToggleSelectPending(rowKey)}
                                    aria-label={`Selecionar reserva Flat ${res.flatNumber} (${res.code || `#${res.id}`})`}
                                    className="rounded cursor-pointer"
                                  />
                                </td>

                                <td className="p-3 font-mono">
                                  <div className="font-bold text-foreground whitespace-nowrap">Flat {res.flatNumber}</div>
                                  <div className="text-[10px] text-muted-foreground flex flex-wrap items-center gap-1">
                                    <span className="whitespace-nowrap">{res.code || `#${res.id}`}</span>
                                    <span>•</span>
                                    <span className={res.channel === "b2b" ? "text-violet-600 font-bold uppercase" : ""}>{res.channel || 'direto'}</span>
                                  </div>
                                  {(res.b2bReservationNumber || res.b2bLocatorRloc) && (
                                    <div className="text-[9px] text-violet-600 dark:text-violet-400 font-bold mt-0.5">
                                      {res.b2bReservationNumber ? `B2B #${res.b2bReservationNumber}` : ""} {res.b2bLocatorRloc ? `• RLOC ${res.b2bLocatorRloc}` : ""}
                                    </div>
                                  )}
                                </td>

                                <td className="p-3">
                                  <div className="text-[10px] text-muted-foreground mb-0.5">
                                    Hóspede: <strong className="text-foreground">{res.guestName}</strong>
                                  </div>
                                  <div className="font-bold text-foreground flex items-center gap-1.5 flex-wrap">
                                    <span>{displayTomadorName}</span>
                                    <Badge variant="outline" className={`text-[9px] h-4 px-1 ${activeType === "agency" ? "border-violet-500/40 text-violet-600 bg-violet-500/10" : activeType === "company" ? "border-indigo-500/40 text-indigo-600 bg-indigo-500/10" : ""}`}>
                                      {activeType === "agency" ? "🟣 Agência" : activeType === "company" ? "🏢 Empresa" : "👤 PF"}
                                    </Badge>
                                    {res.nfHideFromGuest && (
                                      <Badge variant="outline" className="text-[8px] h-4 px-1 border-amber-500/40 text-amber-600 bg-amber-500/10" title="Ocultar NF do hóspede">
                                        🔒 Sigilo
                                      </Badge>
                                    )}
                                  </div>
                                  <div className="text-[10px] text-muted-foreground font-mono">
                                    {displayTomadorDoc || "Sem documento informado"}
                                  </div>
                                  {res.autoInvoiceStatus && res.autoInvoiceStatus !== "emitted" && res.autoInvoiceStatus !== "skipped_rule_off" && res.autoInvoiceStatus !== "skipped_disabled_global" && (
                                    <div className="mt-1">
                                      <Badge
                                        variant="outline"
                                        title={res.autoInvoiceLastError || res.autoInvoiceStatus}
                                        className={`text-[9px] h-4 px-1.5 ${
                                          res.autoInvoiceStatus === "awaiting_document_whatsapp"
                                            ? "border-sky-500/40 text-sky-700 dark:text-sky-300 bg-sky-500/10"
                                            : res.autoInvoiceStatus === "waiting_package_last_checkout"
                                            ? "border-violet-500/40 text-violet-700 dark:text-violet-300 bg-violet-500/10"
                                            : res.autoInvoiceStatus === "queued_retry"
                                            ? "border-amber-500/40 text-amber-700 dark:text-amber-300 bg-amber-500/10"
                                            : "border-rose-500/40 text-rose-700 dark:text-rose-300 bg-rose-500/10"
                                        }`}
                                      >
                                        {res.autoInvoiceStatus === "awaiting_document_whatsapp"
                                          ? "💬 Aguardando CPF/CNPJ no WhatsApp"
                                          : res.autoInvoiceStatus === "waiting_package_last_checkout"
                                          ? "📦 Aguardando último flat do pacote"
                                          : res.autoInvoiceStatus === "blocked_unpaid"
                                          ? "⛔ Bloqueada: pagamento pendente"
                                          : res.autoInvoiceStatus === "queued_retry"
                                          ? "⏳ Na fila automática SEFIN"
                                          : "⚠️ Erro na auto-emissão"}
                                      </Badge>
                                    </div>
                                  )}
                                  {/* 3-Tomador Switcher Rápido */}
                                  <div className="flex items-center gap-1 mt-1.5">
                                    <button
                                      type="button"
                                      onClick={() => setPendingTomadorOverrides(prev => ({ ...prev, [rowKey]: "guest" }))}
                                      className={`px-1.5 py-0.5 rounded text-[9px] font-bold border transition-all ${
                                        activeType === "guest"
                                          ? "bg-primary text-primary-foreground border-primary"
                                          : "bg-background text-muted-foreground border-border hover:border-primary/40"
                                      }`}
                                    >
                                      👤 PF
                                    </button>
                                    {(res.company || res.tomadorOptions?.company) && (
                                      <button
                                        type="button"
                                        onClick={() => setPendingTomadorOverrides(prev => ({ ...prev, [rowKey]: "company" }))}
                                        className={`px-1.5 py-0.5 rounded text-[9px] font-bold border transition-all ${
                                          activeType === "company"
                                            ? "bg-indigo-600 text-white border-indigo-600"
                                            : "bg-background text-muted-foreground border-border hover:border-indigo-500/40"
                                        }`}
                                      >
                                        🏢 Empresa
                                      </button>
                                    )}
                                    {(res.agency || res.tomadorOptions?.agency) && (
                                      <button
                                        type="button"
                                        onClick={() => setPendingTomadorOverrides(prev => ({ ...prev, [rowKey]: "agency" }))}
                                        className={`px-1.5 py-0.5 rounded text-[9px] font-bold border transition-all ${
                                          activeType === "agency"
                                            ? "bg-violet-600 text-white border-violet-600"
                                            : "bg-background text-muted-foreground border-border hover:border-violet-500/40"
                                        }`}
                                      >
                                        🟣 Agência
                                      </button>
                                    )}
                                  </div>
                                </td>

                                <td className="p-3 space-y-1">
                                  {res.agency && (
                                    <div>
                                      <div className="font-bold text-violet-700 dark:text-violet-300 flex items-center gap-1">
                                        <span>🟣 {res.agency.tradeName || res.agency.corporateName || res.agency.name}</span>
                                      </div>
                                      <div className="text-[10px] text-muted-foreground font-mono">{res.agency.cnpj}</div>
                                    </div>
                                  )}
                                  {res.company && (
                                    <div>
                                      <div className="font-bold text-foreground">🏢 {res.company.corporateName || res.company.name}</div>
                                      <div className="text-[10px] text-muted-foreground font-mono">{res.company.cnpj}</div>
                                    </div>
                                  )}
                                  {!res.agency && !res.company && (
                                    <span className="text-muted-foreground">—</span>
                                  )}
                                </td>

                                <td className="p-3">
                                  <div className="whitespace-nowrap">{res.checkinDate} a {res.checkoutDate}</div>
                                  <div className="text-[10px] text-muted-foreground font-bold">{res.diarias} diárias</div>
                                </td>

                                <td className="p-3 font-black text-emerald-600 font-mono tabular-nums">
                                  <div className="whitespace-nowrap">R$ {Number(res.accommodationAmount || res.totalAmount || res.price || 0).toFixed(2)}</div>
                                  <div className="text-[9px] text-muted-foreground font-sans font-semibold">Só Hospedagem (NF)</div>
                                  {Number(res.consumptionAmount || 0) > 0 && (
                                    <Badge variant="outline" className="mt-0.5 text-[9px] h-4 px-1 border-amber-500/40 text-amber-600 bg-amber-500/10 font-mono">
                                      +R$ {Number(res.consumptionAmount).toFixed(2)} Consumo
                                    </Badge>
                                  )}
                                </td>

                                <td className="p-3">
                                  {displayHasDoc ? (
                                    <Badge className="bg-emerald-600 text-white text-[9px] h-4.5 px-1.5 gap-1">
                                      <Check className="w-2.5 h-2.5" aria-hidden="true" /> Pronto
                                    </Badge>
                                  ) : (
                                    <Badge variant="outline" className="border-amber-500/50 text-amber-600 text-[9px] h-4.5 px-1.5 gap-1">
                                      <AlertTriangle className="w-2.5 h-2.5" aria-hidden="true" /> Falta Doc
                                    </Badge>
                                  )}
                                </td>

                                <td className="p-3 text-right">
                                  <div className="flex items-center justify-end gap-1.5 flex-wrap">
                                    <Button
                                      size="sm"
                                      onClick={() => handleEmitPendingSingle(res)}
                                      disabled={!displayHasDoc || isEmitting}
                                      className="h-7 px-2 text-[11px] font-bold rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white gap-1 shadow-2xs"
                                      title="Emitir apenas NFS-e (Só Hospedagem) com 1 clique"
                                    >
                                      <Zap className="w-3 h-3" aria-hidden="true" />
                                      <span>1-Clique NF</span>
                                    </Button>

                                    <Button
                                      size="sm"
                                      onClick={() => handleOpenEmitBoletoModal(res)}
                                      className="h-7 px-2 text-[11px] font-bold rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white gap-1 shadow-2xs"
                                      title="Emitir NFS-e (Hospedagem) + Boleto(s) Faturado Banco Inter (1 ou 2 boletos)"
                                    >
                                      <Building2 className="w-3 h-3" aria-hidden="true" />
                                      <span>NF + Boleto</span>
                                    </Button>

                                    <Button
                                      size="sm"
                                      variant="outline"
                                      onClick={() => handleLoadToStudio(res)}
                                      className="h-7 px-2 text-[11px] font-bold rounded-lg text-primary border-primary/30 hover:bg-primary/10 gap-1"
                                      title="Carregar no Emissor Studio para revisar"
                                    >
                                      <Sparkles className="w-3 h-3" aria-hidden="true" />
                                      <span>Studio</span>
                                    </Button>
                                  </div>
                                </td>
                              </tr>
                            )
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>

            {/* Barra Flutuante de Ações em Lote no Celular (acima da bottom nav e do FAB z-40) */}
            {selectedPendingIds.length > 0 && !isFiscalModalOpen && (
              <div
                role="region"
                aria-label="Ações em lote para reservas selecionadas"
                className="md:hidden fixed bottom-[calc(4.5rem+env(safe-area-inset-bottom,0px))] left-3 right-3 z-[45] bg-card/95 backdrop-blur-md border-2 border-primary/30 rounded-2xl shadow-xl p-2.5 flex items-center justify-between gap-2"
              >
                <div className="flex items-center gap-1.5 min-w-0">
                  <button
                    type="button"
                    onClick={() => setSelectedPendingIds([])}
                    aria-label="Limpar seleção de reservas"
                    className="w-10 h-10 rounded-xl bg-muted/60 hover:bg-muted flex items-center justify-center text-muted-foreground hover:text-foreground shrink-0"
                  >
                    <X className="w-4 h-4" aria-hidden="true" />
                  </button>
                  <div className="text-xs leading-tight min-w-0">
                    <div className="font-black text-foreground tabular-nums">{selectedPendingIds.length} sel.</div>
                    <div className="text-[10px] text-muted-foreground truncate">em lote</div>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {selectedPendingIds.length >= 2 && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={handleOpenConsolidatedModal}
                      className="min-h-[42px] px-3 rounded-xl text-xs font-bold gap-1 border-indigo-500/40 text-indigo-700 dark:text-indigo-300 bg-background"
                    >
                      <Building2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span>B2B</span>
                    </Button>
                  )}
                  <Button
                    size="sm"
                    onClick={handleBatchEmitSelected}
                    disabled={batchEmitting}
                    className="min-h-[42px] px-3.5 rounded-xl text-xs font-black gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm"
                  >
                    <Zap className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>Emitir ({selectedPendingIds.length})</span>
                  </Button>
                </div>
              </div>
            )}
          </TabsContent>

          {/* ══════════════════════════════════════════════════════════════════════
              R4: ABA LIVRO FISCAL AVANÇADO + CONTINGÊNCIA INTEGRADA
             ══════════════════════════════════════════════════════════════════════ */}
          <TabsContent value="history" className="space-y-4 m-0 min-w-0">
            {/* Alerta & Fila de Contingência Integrada (exibida apenas quando houver falhas/retentativas pendentes) */}
            {retryQueue.length > 0 && (
              <Card className="rounded-2xl sm:rounded-3xl border border-rose-500/40 bg-rose-500/5 shadow-sm overflow-hidden min-w-0">
                <CardHeader className="p-3.5 sm:p-5 border-b border-rose-500/20 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="min-w-0">
                    <CardTitle className="fiscal-heading-balance text-base font-black text-rose-700 dark:text-rose-300 flex items-center gap-2">
                      <Clock className="w-4 h-4 text-rose-600 shrink-0" aria-hidden="true" />
                      <span>Fila de Contingência &amp; Retentativa ({retryQueue.length})</span>
                    </CardTitle>
                    <CardDescription className="fiscal-text-pretty text-xs mt-0.5">
                      Emissões aguardando reprocessamento automático ou manual junto à SEFIN Nacional (Gov.br)
                    </CardDescription>
                  </div>

                  <Button
                    variant="outline"
                    size="sm"
                    onClick={fetchRetryQueue}
                    className="w-full sm:w-auto min-h-[44px] sm:min-h-0 sm:h-9 px-3 rounded-xl text-xs font-bold gap-1.5 bg-background shrink-0"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 shrink-0 ${loadingRetryQueue ? "animate-spin" : ""}`} aria-hidden="true" />
                    <span>Atualizar Fila</span>
                  </Button>
                </CardHeader>

                <CardContent className="p-0">
                  <div className="fiscal-list-container">
                    {/* ── MOBILE / NARROW CONTAINER: CARDS DE CONTINGÊNCIA ── */}
                    <div className="fiscal-list-cards gap-3 p-3">
                      {retryQueue.map((item: any) => (
                        <article
                          key={item.id}
                          className="rounded-2xl border border-rose-500/25 bg-card p-3.5 shadow-2xs space-y-2.5 min-w-0"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0 space-y-0.5">
                              <div className="flex items-center gap-1.5 flex-wrap font-mono">
                                <span className="font-black text-sm text-foreground">#{item.id}</span>
                                <Badge variant="outline" className="text-[10px] font-bold">
                                  {item.attempts || 1} / {item.maxAttempts || 24} tent.
                                </Badge>
                              </div>
                              <div className="text-[11px] text-muted-foreground font-mono">
                                Criado: {item.createdAt ? new Date(item.createdAt).toLocaleTimeString("pt-BR") : "—"} • Próx.: {(item.nextRetryAt || item.nextRetry) ? new Date(item.nextRetryAt || item.nextRetry).toLocaleTimeString("pt-BR") : (item.status === "exhausted" ? "Esgotado" : "Em espera")}
                              </div>
                            </div>
                            <div className="font-black text-base text-foreground font-mono tabular-nums shrink-0">
                              R$ {Number(item.valorServico || item.payload?.valorServico || 0).toFixed(2)}
                            </div>
                          </div>

                          <div className="rounded-xl bg-muted/30 border border-border/60 p-2.5 space-y-0.5 min-w-0">
                            <div className="font-bold text-xs text-foreground break-words">
                              {item.tomadorNome || item.payload?.tomadorNome || "Tomador"}
                            </div>
                            <div className="text-[11px] text-muted-foreground font-mono fiscal-break-anywhere">
                              {item.tomadorCpfCnpj || item.payload?.tomadorCpfCnpj || "—"}
                            </div>
                          </div>

                          <div className="rounded-xl bg-rose-500/10 border border-rose-500/20 p-2.5 text-xs text-rose-700 dark:text-rose-300 font-medium break-words fiscal-break-anywhere leading-relaxed">
                            {item.lastError || item.error || "Aguardando liberação SEFIN Nacional (Gov.br)"}
                          </div>

                          <div className="flex items-center gap-2 pt-0.5">
                            <Button
                              size="sm"
                              onClick={() => handleRetryItem(item.id)}
                              disabled={reprocessingId === item.id}
                              className="flex-1 min-h-[44px] px-3 text-xs font-bold rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white gap-1.5"
                              aria-label={`Reprocessar item #${item.id} agora`}
                            >
                              {reprocessingId === item.id ? (
                                <RefreshCw className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
                              ) : (
                                <PlayCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
                              )}
                              <span>Reprocessar Agora</span>
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => handleRemoveRetryItem(item.id)}
                              className="min-h-[44px] px-3 text-xs font-bold rounded-xl text-rose-600 border-rose-500/30 hover:bg-rose-500/10 gap-1.5 shrink-0"
                              aria-label={`Remover item #${item.id} da fila de contingência`}
                            >
                              <Trash2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                              <span>Remover</span>
                            </Button>
                          </div>
                        </article>
                      ))}
                    </div>

                    {/* ── DESKTOP (>= 720px CONTAINER): TABELA DE CONTINGÊNCIA ── */}
                    <div
                      tabIndex={0}
                      role="region"
                      aria-label="Tabela da fila de contingência e retentativa de NFS-e"
                      className="fiscal-list-table overflow-x-auto overscroll-x-contain focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                    >
                      <table className="w-full text-xs text-left">
                        <thead className="sticky top-0 z-10 bg-rose-500/15 backdrop-blur-xs text-muted-foreground border-b border-rose-500/20 font-bold">
                          <tr>
                            <th scope="col" className="p-3.5">ID / Data</th>
                            <th scope="col" className="p-3.5">Tomador</th>
                            <th scope="col" className="p-3.5">Valor (R$)</th>
                            <th scope="col" className="p-3.5">Motivo da Falha / Detalhe</th>
                            <th scope="col" className="p-3.5">Tentativas</th>
                            <th scope="col" className="p-3.5">Próxima Tentativa</th>
                            <th scope="col" className="p-3.5 text-right">Ações</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border/60 bg-card">
                          {retryQueue.map((item: any) => (
                            <tr key={item.id} className="hover:bg-muted/20">
                              <td className="p-3.5 font-mono">
                                <div className="font-bold text-foreground">#{item.id}</div>
                                <div className="text-[10px] text-muted-foreground">{item.createdAt ? new Date(item.createdAt).toLocaleTimeString("pt-BR") : "—"}</div>
                              </td>
                              <td className="p-3.5">
                                <div className="font-bold text-foreground">{item.tomadorNome || item.payload?.tomadorNome || "Tomador"}</div>
                                <div className="text-[10px] text-muted-foreground font-mono">{item.tomadorCpfCnpj || item.payload?.tomadorCpfCnpj}</div>
                              </td>
                              <td className="p-3.5 font-black text-foreground font-mono tabular-nums">
                                R$ {Number(item.valorServico || item.payload?.valorServico || 0).toFixed(2)}
                              </td>
                              <td className="p-3.5 max-w-[260px]">
                                <div className="text-rose-500 font-medium text-[11px] truncate" title={item.lastError || item.error}>
                                  {item.lastError || item.error || "Aguardando liberação SEFIN Nacional (Gov.br)"}
                                </div>
                              </td>
                              <td className="p-3.5">
                                <Badge variant="outline" className="text-[10px] font-bold">
                                  {item.attempts || 1} / {item.maxAttempts || 24}
                                </Badge>
                              </td>
                              <td className="p-3.5 text-muted-foreground text-[11px]">
                                {(item.nextRetryAt || item.nextRetry) ? new Date(item.nextRetryAt || item.nextRetry).toLocaleTimeString("pt-BR") : (item.status === "exhausted" ? "Esgotado" : "Em espera")}
                              </td>
                              <td className="p-3.5 text-right">
                                <div className="flex items-center justify-end gap-1.5">
                                  <Button
                                    size="sm"
                                    onClick={() => handleRetryItem(item.id)}
                                    disabled={reprocessingId === item.id}
                                    className="h-7 px-2.5 text-[11px] font-bold rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white gap-1"
                                  >
                                    {reprocessingId === item.id ? <RefreshCw className="w-3 h-3 animate-spin" aria-hidden="true" /> : <PlayCircle className="w-3 h-3" aria-hidden="true" />}
                                    <span>Reprocessar Agora</span>
                                  </Button>
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    onClick={() => handleRemoveRetryItem(item.id)}
                                    className="h-7 px-2 text-[11px] font-bold rounded-lg text-rose-500 hover:bg-rose-500/10"
                                    title="Remover da fila"
                                    aria-label={`Remover item #${item.id} da fila de contingência`}
                                  >
                                    <Trash2 className="w-3 h-3" aria-hidden="true" />
                                  </Button>
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </CardContent>
              </Card>
            )}

            <Card className="rounded-2xl sm:rounded-3xl border border-border shadow-sm overflow-hidden min-w-0">
              <CardHeader className="p-3.5 sm:p-5 border-b border-border flex flex-col md:flex-row md:items-center justify-between gap-3">
                <div className="min-w-0">
                  <CardTitle className="fiscal-heading-balance text-base font-black text-foreground flex items-center gap-2">
                    <FileText className="w-4 h-4 text-primary shrink-0" aria-hidden="true" />
                    <span>Livro Fiscal Eletrônico &amp; Gestão Contábil</span>
                  </CardTitle>
                  <CardDescription className="fiscal-text-pretty text-xs mt-0.5">
                    Histórico completo de notas autorizadas, canceladas e substituídas com exportação para contabilidade
                  </CardDescription>
                </div>

                {/* Botões do Kit Contador */}
                <div className="grid grid-cols-2 sm:flex sm:items-center gap-2 sm:flex-wrap w-full md:w-auto">
                  <Button 
                    variant="outline" 
                    size="sm" 
                    onClick={handleExportAccountingCsv}
                    className="col-span-2 sm:col-span-1 min-h-[44px] sm:min-h-0 sm:h-9 px-3 rounded-xl text-xs font-bold gap-1.5 border-emerald-600/40 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/10 shadow-2xs"
                    title="Exportar Planilha Excel UTF-8 BOM com todas as colunas fiscais"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600 shrink-0" aria-hidden="true" />
                    <span>Kit Contador (CSV Excel)</span>
                  </Button>

                  <Button 
                    variant="outline" 
                    size="sm" 
                    onClick={handleExportAccountingJson}
                    className="min-h-[44px] sm:min-h-0 sm:h-9 px-3 rounded-xl text-xs font-bold gap-1.5 border-border shadow-2xs"
                    title="Exportar Pacote JSON Estruturado"
                  >
                    <Download className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>JSON</span>
                  </Button>

                  <Button 
                    variant="outline" 
                    size="sm" 
                    onClick={fetchInvoices}
                    className="min-h-[44px] sm:min-h-0 sm:h-9 px-3 rounded-xl text-xs font-bold gap-1.5"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 shrink-0 ${loadingInvoices ? 'animate-spin' : ''}`} aria-hidden="true" />
                    <span>Atualizar</span>
                  </Button>
                </div>
              </CardHeader>

              {/* Filtros Multi-Critério do Livro Fiscal */}
              <search
                aria-label="Filtrar notas emitidas no livro fiscal"
                className="p-3.5 sm:p-4 bg-muted/20 border-b border-border flex flex-col md:flex-row md:flex-wrap md:items-center gap-2.5 md:gap-3 text-xs"
              >
                <div className="relative w-full md:w-64">
                  <Search className="w-4 h-4 md:w-3.5 md:h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none" aria-hidden="true" />
                  <Input 
                    type="search"
                    inputMode="search"
                    autoCorrect="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    aria-label="Buscar tomador, CPF, número da nota ou flat"
                    placeholder="Buscar tomador, CPF, nota, flat..."
                    value={searchFilter}
                    onChange={e => setSearchFilter(e.target.value)}
                    className="pl-9 md:pl-8 pr-10 text-base md:text-xs h-11 md:h-8.5 rounded-xl bg-background"
                  />
                  {searchFilter && (
                    <button
                      type="button"
                      aria-label="Limpar busca do livro fiscal"
                      onClick={() => setSearchFilter("")}
                      className="absolute right-0.5 top-1/2 -translate-y-1/2 w-10 h-10 md:w-7 md:h-7 flex items-center justify-center rounded-lg text-muted-foreground hover:text-foreground"
                    >
                      <X className="w-4 h-4 md:w-3.5 md:h-3.5" aria-hidden="true" />
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-2 md:flex md:flex-wrap items-stretch md:items-center gap-2 w-full md:w-auto">
                  <div className="flex flex-col md:flex-row md:items-center gap-0.5 md:gap-1.5 bg-muted/60 px-2.5 py-1.5 md:py-1 rounded-xl border border-border min-w-0">
                    <label htmlFor="history-status-filter" className="text-[10px] md:text-xs text-muted-foreground font-bold shrink-0">
                      Status:
                    </label>
                    <select
                      id="history-status-filter"
                      value={livroStatusFilter}
                      onChange={e => setLivroStatusFilter(e.target.value)}
                      className="bg-transparent font-bold text-foreground text-base md:text-xs cursor-pointer focus:outline-hidden w-full md:w-auto min-w-0"
                    >
                      <option value="all">Todos os Status</option>
                      <option value="autorizada">Autorizadas</option>
                      <option value="cancelada">Canceladas</option>
                      <option value="substituida">Substituídas</option>
                    </select>
                  </div>

                  <div className="flex flex-col md:flex-row md:items-center gap-0.5 md:gap-1.5 bg-muted/60 px-2.5 py-1.5 md:py-1 rounded-xl border border-border min-w-0">
                    <label htmlFor="history-tomador-filter" className="text-[10px] md:text-xs text-muted-foreground font-bold shrink-0">
                      Tomador:
                    </label>
                    <select
                      id="history-tomador-filter"
                      value={livroTomadorFilter}
                      onChange={e => setLivroTomadorFilter(e.target.value)}
                      className="bg-transparent font-bold text-foreground text-base md:text-xs cursor-pointer focus:outline-hidden w-full md:w-auto min-w-0"
                    >
                      <option value="all">PF e PJ</option>
                      <option value="pf">Pessoa Física (PF)</option>
                      <option value="pj">Pessoa Jurídica (PJ)</option>
                    </select>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 md:contents">
                  <div className="flex items-center gap-1.5 bg-muted/60 px-2.5 py-1 rounded-xl border border-border text-[11px] sm:text-xs">
                    <span className="text-muted-foreground font-bold">Sistema:</span>
                    <span className="font-bold text-foreground">🇧🇷 Padrão Nacional</span>
                  </div>

                  <div className="md:ml-auto font-mono text-muted-foreground text-[11px] sm:text-xs">
                    {filteredInvoices.length} notas no livro
                  </div>
                </div>
              </search>

              {/* Barra de Subtotais do Período Filtrado */}
              <div className="bg-muted/40 px-3.5 sm:px-5 py-3 sm:py-2.5 border-b border-border flex flex-col sm:flex-row sm:flex-wrap sm:items-center justify-between gap-2.5 sm:gap-4 text-xs">
                <div className="grid grid-cols-3 sm:flex sm:items-center gap-2 sm:gap-4 sm:flex-wrap">
                  <div className="min-w-0">
                    <span className="text-[10px] sm:text-xs text-muted-foreground block sm:inline">Notas: </span>
                    <strong className="text-foreground font-black tabular-nums">{livroSubtotais.totalCount}</strong>
                  </div>
                  <div className="min-w-0">
                    <span className="text-[10px] sm:text-xs text-muted-foreground block sm:inline">Bruto: </span>
                    <strong className="text-emerald-600 font-black tabular-nums break-words">
                      R$ {livroSubtotais.faturamentoTotal.toLocaleString("pt-BR", { minimumFractionDigits: 2 })}
                    </strong>
                  </div>
                  <div className="min-w-0">
                    <span className="text-[10px] sm:text-xs text-muted-foreground block sm:inline">ISS: </span>
                    <strong className="text-foreground font-black tabular-nums break-words">
                      R$ {livroSubtotais.issTotal.toLocaleString("pt-BR", { minimumFractionDigits: 2 })}
                    </strong>
                  </div>
                </div>

                <div className="flex items-center gap-2 flex-wrap text-[11px] font-mono">
                  <span className="text-emerald-600 font-bold">{livroSubtotais.autorizadasCount} autorizadas</span>
                  {livroSubtotais.canceladasCount > 0 && (
                    <span className="text-rose-500 font-bold">• {livroSubtotais.canceladasCount} canceladas</span>
                  )}
                  {livroSubtotais.substituidasCount > 0 && (
                    <span className="text-purple-500 font-bold">• {livroSubtotais.substituidasCount} substituídas</span>
                  )}
                </div>
              </div>

              {/* Lista Responsiva do Livro Fiscal (Cards < 720px via @container | Tabela >= 720px) */}
              <CardContent className="p-0">
                {loadingInvoices ? (
                  <div className="p-10 sm:p-12 text-center text-xs text-muted-foreground">Carregando livro fiscal...</div>
                ) : filteredInvoices.length === 0 ? (
                  <div className="p-10 sm:p-12 text-center text-xs text-muted-foreground">Nenhuma nota fiscal encontrada no período.</div>
                ) : (
                  <div className="fiscal-list-container">
                    {/* ── MOBILE / NARROW CONTAINER: CARDS DO LIVRO FISCAL ── */}
                    <div className="fiscal-list-cards gap-3 p-3 bg-muted/10">
                      {filteredInvoices.map((inv: any) => {
                        const status = inv.status || "autorizada"
                        const isAuthorized = status === "autorizada"
                        const isCancelled = status === "cancelada"
                        const isReplaced = status === "substituida"
                        const invNum = inv.numeroNfse || inv.numeroNota || `#${inv.id}`
                        const isPjInv = (inv.tomadorCpfCnpj || "").replace(/\D/g, "").length === 14

                        return (
                          <article
                            key={inv.id || inv.numeroNfse}
                            className="rounded-2xl border border-border bg-card p-3.5 shadow-2xs space-y-2.5 min-w-0"
                          >
                            {/* Header do Card: Número + Status | Valor */}
                            <div className="flex items-start justify-between gap-2 min-w-0">
                              <div className="min-w-0 space-y-1">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <span className="font-black text-sm text-primary font-mono">
                                    NFS-e {invNum}
                                  </span>
                                  {isAuthorized && (
                                    <Badge className="bg-emerald-600 text-white text-[10px] px-2 py-0.5">
                                      Autorizada
                                    </Badge>
                                  )}
                                  {isCancelled && (
                                    <Badge className="bg-rose-600 text-white text-[10px] px-2 py-0.5">
                                      Cancelada
                                    </Badge>
                                  )}
                                  {isReplaced && (
                                    <Badge className="bg-purple-600 text-white text-[10px] px-2 py-0.5">
                                      Substituída
                                    </Badge>
                                  )}
                                </div>
                                <div className="flex items-center gap-1.5 flex-wrap text-[11px] text-muted-foreground">
                                  <span className="font-semibold text-foreground">
                                    {inv.flatNumber ? `Flat ${inv.flatNumber}` : "Avulsa"}
                                  </span>
                                  <span>•</span>
                                  <span>{inv.dataEmissao ? new Date(inv.dataEmissao).toLocaleDateString("pt-BR") : "—"}</span>
                                  <span>•</span>
                                  <span>🇧🇷 Nacional</span>
                                </div>
                              </div>

                              <div className="text-base font-black text-emerald-600 font-mono tabular-nums shrink-0">
                                R$ {Number(inv.valorServico || 0).toFixed(2)}
                              </div>
                            </div>

                            {/* Tomador & Chave */}
                            <div className="rounded-xl bg-muted/30 border border-border/60 p-2.5 space-y-1 min-w-0">
                              <div className="flex items-start justify-between gap-2 min-w-0">
                                <span className="font-bold text-xs text-foreground break-words min-w-0 flex-1">
                                  {inv.tomadorNome}
                                </span>
                                <Badge variant="outline" className="text-[10px] h-5 px-1.5 shrink-0">
                                  {isPjInv ? "🏢 PJ" : "👤 PF"}
                                </Badge>
                              </div>
                              <div className="text-[11px] text-muted-foreground font-mono fiscal-break-anywhere">
                                {inv.tomadorCpfCnpj || "—"}
                              </div>
                              {(inv.codigoVerificacao || inv.chaveAcesso) && (
                                <div className="text-[10px] text-muted-foreground font-mono fiscal-break-anywhere pt-0.5 border-t border-border/40">
                                  Chave: {inv.codigoVerificacao || inv.chaveAcesso}
                                </div>
                              )}
                              {isCancelled && inv.motivoCancelamento && (
                                <div className="text-[11px] text-rose-600 dark:text-rose-400 font-medium break-words pt-0.5">
                                  Motivo: {inv.motivoCancelamento}
                                </div>
                              )}
                            </div>

                            {/* Ações Fiscais em 2 Linhas Confortáveis */}
                            <div className="space-y-1.5 pt-0.5">
                              <div className="grid grid-cols-3 gap-1.5">
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={() => window.open(`/api/nfse/danfse/${inv.numeroNfse || inv.id}`, "_blank")}
                                  className="min-h-[42px] h-auto py-1.5 px-2 text-[11px] font-bold rounded-xl gap-1 text-emerald-700 dark:text-emerald-300 border-emerald-600/40 hover:bg-emerald-500/10 justify-center"
                                  aria-label={`Abrir DANFSE da NFS-e ${invNum}`}
                                >
                                  <ExternalLink className="w-3.5 h-3.5 text-emerald-600 shrink-0" aria-hidden="true" />
                                  <span>DANFSE</span>
                                </Button>

                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={() => window.open(`/api/nfse/pdf/${inv.numeroNfse || inv.id}`, "_blank")}
                                  className="min-h-[42px] h-auto py-1.5 px-2 text-[11px] font-bold rounded-xl gap-1 text-indigo-700 dark:text-indigo-300 border-indigo-600/40 hover:bg-indigo-500/10 justify-center"
                                  aria-label={`Abrir PDF da NFS-e ${invNum}`}
                                >
                                  <FileText className="w-3.5 h-3.5 text-indigo-600 shrink-0" aria-hidden="true" />
                                  <span>PDF</span>
                                </Button>

                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={() => handleOpenWaDispatchModal(inv)}
                                  className="min-h-[42px] h-auto py-1.5 px-2 text-[11px] font-bold rounded-xl gap-1 text-emerald-700 dark:text-emerald-300 border-emerald-500/40 hover:bg-emerald-500/10 justify-center"
                                  title="Escolher destinatário e enviar PDF via WhatsApp"
                                  aria-label={`Enviar NFS-e ${invNum} pelo WhatsApp`}
                                >
                                  <MessageSquare className="w-3.5 h-3.5 text-emerald-600 shrink-0" aria-hidden="true" />
                                  <span>WhatsApp</span>
                                </Button>
                              </div>

                              <div className="grid grid-cols-2 gap-1.5">
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={() => {
                                    const link = inv.linkPrefeitura || `https://www.nfse.gov.br/consultapublica/danfse?chave=${inv.chaveAcesso || inv.codigoVerificacao}`
                                    window.open(link, "_blank")
                                  }}
                                  className="min-h-[44px] w-full px-2.5 text-[11px] font-bold rounded-xl gap-1.5 text-blue-700 dark:text-blue-300 border-blue-600/30 hover:bg-blue-500/10 justify-center"
                                  aria-label={`Consultar NFS-e ${invNum} no Portal Gov.br`}
                                >
                                  <Globe className="w-3.5 h-3.5 text-blue-600 shrink-0" aria-hidden="true" />
                                  <span>Gov.br</span>
                                </Button>

                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={() => window.open(`/api/nfse/xml/${inv.id}`, "_blank")}
                                  className="min-h-[44px] w-full px-2.5 text-[11px] font-bold rounded-xl gap-1.5 text-muted-foreground hover:text-foreground justify-center"
                                  aria-label={`Baixar XML da NFS-e ${invNum}`}
                                >
                                  <Download className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                                  <span>XML</span>
                                </Button>

                                {isAuthorized && (
                                  <>
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      onClick={() => handleConfirmReplace(inv)}
                                      className="min-h-[44px] w-full px-2.5 text-[11px] font-bold rounded-xl gap-1.5 text-purple-600 border-purple-500/30 hover:bg-purple-500/10 justify-center"
                                      aria-label={`Substituir NFS-e ${invNum}`}
                                    >
                                      <RefreshCw className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                                      <span>Substituir</span>
                                    </Button>

                                    <Button
                                      size="sm"
                                      variant="outline"
                                      onClick={() => {
                                        setInvoiceToCancel(inv)
                                        setCancelModalOpen(true)
                                      }}
                                      className="min-h-[44px] w-full px-2.5 text-[11px] font-bold rounded-xl gap-1.5 text-rose-600 border-rose-500/30 hover:bg-rose-500/10 justify-center"
                                      aria-label={`Cancelar NFS-e ${invNum}`}
                                    >
                                      <Trash2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                                      <span>Cancelar</span>
                                    </Button>
                                  </>
                                )}
                              </div>
                            </div>
                          </article>
                        )
                      })}
                    </div>

                    {/* ── DESKTOP (>= 720px CONTAINER): TABELA DO LIVRO FISCAL INTACTA ── */}
                    <div
                      tabIndex={0}
                      role="region"
                      aria-label="Tabela do livro fiscal eletrônico"
                      className="fiscal-list-table overflow-x-auto overscroll-x-contain focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                    >
                      <table className="w-full text-xs text-left">
                        <thead className="sticky top-0 z-10 bg-muted/95 backdrop-blur-xs text-muted-foreground border-b border-border font-bold">
                          <tr>
                            <th scope="col" className="p-3.5">Número / Chave</th>
                            <th scope="col" className="p-3.5">Sistema</th>
                            <th scope="col" className="p-3.5">Tomador / Hóspede</th>
                            <th scope="col" className="p-3.5">Apartamento</th>
                            <th scope="col" className="p-3.5">Valor (R$)</th>
                            <th scope="col" className="p-3.5">Emissão</th>
                            <th scope="col" className="p-3.5">Status</th>
                            <th scope="col" className="p-3.5 text-right">Ações Fiscais</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border">
                          {filteredInvoices.map((inv: any) => {
                            const status = inv.status || "autorizada"
                            const isAuthorized = status === "autorizada"
                            const isCancelled = status === "cancelada"
                            const isReplaced = status === "substituida"
                            const invNum = inv.numeroNfse || inv.numeroNota || `#${inv.id}`

                            return (
                              <tr key={inv.id || inv.numeroNfse} className="hover:bg-muted/20 transition-colors">
                                <td className="p-3.5 font-mono">
                                  <div className="font-bold text-primary">{invNum}</div>
                                  <div className="text-[10px] text-muted-foreground truncate max-w-[120px]">{inv.codigoVerificacao || inv.chaveAcesso}</div>
                                </td>

                                <td className="p-3.5">
                                  <Badge variant="outline" className="text-[10px] font-semibold">
                                    🇧🇷 Padrão Nacional
                                  </Badge>
                                </td>

                                <td className="p-3.5">
                                  <div className="font-bold text-foreground flex items-center gap-1.5">
                                    <span>{inv.tomadorNome}</span>
                                    <Badge variant="outline" className="text-[9px] h-3.5 px-1">
                                      {(inv.tomadorCpfCnpj || "").replace(/\D/g, "").length === 14 ? "PJ" : "PF"}
                                    </Badge>
                                  </div>
                                  <div className="text-[10px] text-muted-foreground font-mono">{inv.tomadorCpfCnpj}</div>
                                </td>

                                <td className="p-3.5 font-semibold text-foreground">
                                  {inv.flatNumber ? `Flat ${inv.flatNumber}` : "—"}
                                </td>

                                <td className="p-3.5 font-black text-emerald-600 font-mono tabular-nums">
                                  R$ {Number(inv.valorServico || 0).toFixed(2)}
                                </td>

                                <td className="p-3.5 text-muted-foreground">
                                  {inv.dataEmissao ? new Date(inv.dataEmissao).toLocaleDateString("pt-BR") : "—"}
                                </td>

                                <td className="p-3.5">
                                  {isAuthorized && (
                                    <Badge className="bg-emerald-600 text-white text-[10px] px-2 py-0.5">
                                      Autorizada
                                    </Badge>
                                  )}
                                  {isCancelled && (
                                    <div>
                                      <Badge className="bg-rose-600 text-white text-[10px] px-2 py-0.5">
                                        Cancelada
                                      </Badge>
                                      {inv.motivoCancelamento && (
                                        <div className="text-[9px] text-rose-500 font-medium truncate max-w-[120px]" title={inv.motivoCancelamento}>
                                          {inv.motivoCancelamento}
                                        </div>
                                      )}
                                    </div>
                                  )}
                                  {isReplaced && (
                                    <Badge className="bg-purple-600 text-white text-[10px] px-2 py-0.5">
                                      Substituída
                                    </Badge>
                                  )}
                                </td>

                                <td className="p-3.5 text-right">
                                  <div className="flex items-center justify-end gap-1.5 flex-wrap">
                                    {/* Ver DANFSE */}
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      onClick={() => window.open(`/api/nfse/danfse/${inv.numeroNfse || inv.id}`, "_blank")}
                                      className="h-7 px-2 text-[11px] font-bold rounded-lg gap-1 text-emerald-700 dark:text-emerald-300 border-emerald-600/40 hover:bg-emerald-500/10 shadow-2xs"
                                      title="Visualizar e Imprimir Espelho DANFSE Oficial"
                                    >
                                      <ExternalLink className="w-3 h-3 text-emerald-600" aria-hidden="true" />
                                      <span>DANFSE</span>
                                    </Button>

                                    {/* Abrir PDF Oficial */}
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      onClick={() => window.open(`/api/nfse/pdf/${inv.numeroNfse || inv.id}`, "_blank")}
                                      className="h-7 px-2 text-[11px] font-bold rounded-lg gap-1 text-indigo-700 dark:text-indigo-300 border-indigo-600/40 hover:bg-indigo-500/10 shadow-2xs"
                                      title="Abrir Documento PDF Oficial da NFS-e"
                                    >
                                      <FileText className="w-3 h-3 text-indigo-600" aria-hidden="true" />
                                      <span>PDF</span>
                                    </Button>

                                    {/* Portal Gov.br */}
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      onClick={() => {
                                        const link = inv.linkPrefeitura || `https://www.nfse.gov.br/consultapublica/danfse?chave=${inv.chaveAcesso || inv.codigoVerificacao}`
                                        window.open(link, "_blank")
                                      }}
                                      className="h-7 px-2 text-[11px] font-bold rounded-lg gap-1 text-blue-700 dark:text-blue-300 border-blue-600/40 hover:bg-blue-500/10 shadow-2xs"
                                      title="Consultar no Portal Nacional da NFS-e (Gov.br)"
                                    >
                                      <Globe className="w-3 h-3 text-blue-600" aria-hidden="true" />
                                      <span>Gov.br</span>
                                    </Button>

                                    {/* Baixar XML */}
                                    <Button
                                      size="sm"
                                      variant="ghost"
                                      onClick={() => window.open(`/api/nfse/xml/${inv.id}`, "_blank")}
                                      className="h-7 px-1.5 text-[11px] font-bold rounded-lg text-muted-foreground hover:text-foreground"
                                      title="Baixar XML Assinado"
                                      aria-label={`Baixar XML da NFS-e ${invNum}`}
                                    >
                                      <Download className="w-3 h-3" aria-hidden="true" />
                                    </Button>

                                    {/* Modal Rápido de WhatsApp (pré-seleciona destinatários pela regra da Empresa/Reserva) */}
                                    <Button
                                      size="sm"
                                      variant="ghost"
                                      onClick={() => handleOpenWaDispatchModal(inv)}
                                      className="h-7 px-1.5 text-[11px] font-bold rounded-lg text-emerald-600 hover:bg-emerald-500/10"
                                      title="Escolher destinatário e enviar PDF via WhatsApp"
                                      aria-label={`Enviar NFS-e ${invNum} pelo WhatsApp`}
                                    >
                                      <MessageSquare className="w-3 h-3" aria-hidden="true" />
                                    </Button>

                                    {/* Ciclo de Vida: Substituir & Cancelar se Autorizada */}
                                    {isAuthorized && (
                                      <>
                                        <Button
                                          size="sm"
                                          variant="outline"
                                          onClick={() => handleConfirmReplace(inv)}
                                          className="h-7 px-2 text-[10px] font-bold rounded-lg text-purple-600 border-purple-500/30 hover:bg-purple-500/10"
                                          title="Substituir NFS-e por uma nova com correção"
                                        >
                                          <RefreshCw className="w-3 h-3" aria-hidden="true" />
                                          <span>Substituir</span>
                                        </Button>

                                        <Button
                                          size="sm"
                                          variant="ghost"
                                          onClick={() => {
                                            setInvoiceToCancel(inv)
                                            setCancelModalOpen(true)
                                          }}
                                          className="h-7 px-1.5 text-[10px] font-bold rounded-lg text-rose-500 hover:bg-rose-500/10"
                                          title="Cancelar NFS-e na Prefeitura"
                                          aria-label={`Cancelar NFS-e ${invNum}`}
                                        >
                                          <Trash2 className="w-3 h-3" aria-hidden="true" />
                                        </Button>
                                      </>
                                    )}
                                  </div>
                                </td>
                              </tr>
                            )
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>

          {/* ══════════════════════════════════════════════════════════════════════
              ABA 4: CONFIGURAÇÕES FISCAIS, AUTOMAÇÃO POR CANAL & CERTIFICADO A1
             ══════════════════════════════════════════════════════════════════════ */}
          <TabsContent value="settings" className="space-y-4 m-0 min-w-0">
            {/* Cofre do Certificado Digital A1 */}
            <Card className="rounded-2xl sm:rounded-3xl border border-border shadow-sm min-w-0">
              <CardHeader className="p-3.5 sm:p-5 border-b border-border flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="min-w-0">
                  <CardTitle className="fiscal-heading-balance text-base font-black text-foreground flex items-center gap-2">
                    <ShieldCheck className="w-5 h-5 text-emerald-600 shrink-0" aria-hidden="true" />
                    <span>Cofre do Certificado Digital A1</span>
                  </CardTitle>
                  <CardDescription className="fiscal-text-pretty text-xs mt-0.5">
                    Certificado ICP-Brasil utilizado na assinatura digital das emissões no Padrão Nacional (ADN)
                  </CardDescription>
                </div>

                <Button 
                  onClick={() => setCertModalOpen(true)}
                  className="w-full sm:w-auto min-h-[44px] sm:min-h-0 sm:h-9 px-3.5 rounded-xl text-xs font-bold gap-1.5 bg-primary text-primary-foreground shadow-xs shrink-0"
                >
                  <UploadCloud className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>Fazer Upload (.pfx / .p12)</span>
                </Button>
              </CardHeader>

              <CardContent className="p-3.5 sm:p-5">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4 text-xs">
                  <div className="p-3.5 rounded-2xl bg-muted/30 border border-border min-w-0">
                    <span className="text-[10px] uppercase font-bold text-muted-foreground tracking-wider">Status de Validade</span>
                    <div className="text-sm font-black text-emerald-600 mt-1 flex items-center gap-1.5 tabular-nums">
                      <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                      <span>{certStatus?.daysRemaining || 142} dias restantes</span>
                    </div>
                    <div className="text-[10px] text-muted-foreground mt-0.5">Expira em: {certStatus?.validade || "2027-03-12"}</div>
                  </div>

                  <div className="p-3.5 rounded-2xl bg-muted/30 border border-border min-w-0">
                    <span className="text-[10px] uppercase font-bold text-muted-foreground tracking-wider">Titular</span>
                    <div className="text-sm font-black text-foreground mt-1 break-words">
                      {certStatus?.titular || "RENTAL MILLER'S LTDA"}
                    </div>
                    <div className="text-[10px] text-muted-foreground mt-0.5">CNPJ: 47.964.813/0001-65</div>
                  </div>

                  <div className="p-3.5 rounded-2xl bg-muted/30 border border-border min-w-0">
                    <span className="text-[10px] uppercase font-bold text-muted-foreground tracking-wider">Autoridade Certificadora</span>
                    <div className="text-sm font-black text-foreground mt-1 break-words">
                      {certStatus?.emissor || "AC Serasa ICP-Brasil"}
                    </div>
                    <div className="text-[10px] text-muted-foreground mt-0.5">Tipo: A1 (Software / PFX)</div>
                  </div>

                  <div className="p-3.5 rounded-2xl bg-muted/30 border border-border min-w-0">
                    <span className="text-[10px] uppercase font-bold text-muted-foreground tracking-wider">Segurança</span>
                    <div className="text-sm font-black text-foreground mt-1 flex items-center gap-1.5">
                      <Lock className="w-3.5 h-3.5 text-primary shrink-0" aria-hidden="true" />
                      <span>Criptografia AES-256</span>
                    </div>
                    <div className="text-[10px] text-muted-foreground mt-0.5">Armazenado em cofre seguro</div>
                  </div>
                </div>
              </CardContent>
            </Card>

            {/* Regras de Automação por Canal (Unificado em Configurações) */}
            <Card className="rounded-2xl sm:rounded-3xl border border-border shadow-sm min-w-0">
              <CardHeader className="p-3.5 sm:p-5 border-b border-border">
                <CardTitle className="fiscal-heading-balance text-base font-black text-foreground flex items-center gap-2">
                  <Zap className="w-4 h-4 text-primary shrink-0" aria-hidden="true" />
                  <span>Automação de Emissão por Canal de Reserva</span>
                </CardTitle>
                <CardDescription className="fiscal-text-pretty text-xs mt-0.5">
                  Configure quais reservas disparam emissão fiscal automática e quais aguardam liberação manual
                </CardDescription>
              </CardHeader>

              <CardContent className="p-3.5 sm:p-5 space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 sm:gap-4">
                  {[
                    { key: "autoCheckout", title: "⚡ Auto-Emissão no Check-out (Chave Mestra)", desc: "Habilita disparo automático da NFS-e em todos os canais de check-out (PMS, Portaria, Link Digital, Frigobar, Governança e WhatsApp)", defaultVal: true },
                    { key: "direct", title: "Reservas Diretas (Site)", desc: "Auto-emissão no check-out para reservas do site (site_direto / direct)", defaultVal: true },
                    { key: "whatsapp", title: "Reservas WhatsApp / Balcão", desc: "Auto-emissão no check-out para reservas feitas pelo WhatsApp ou balcão", defaultVal: true },
                    { key: "b2b", title: "Reservas B2B Corporativo / Agências", desc: "Auto-emissão conforme Tomador do voucher (Agência, Empresa ou Hóspede)", defaultVal: true },
                    { key: "booking", title: "Reservas Booking.com", desc: "Auto-emissão no check-out para reservas Booking.com (ou quando marcado na reserva)", defaultVal: false },
                    { key: "airbnb", title: "Reservas Airbnb", desc: "Auto-emissão no check-out para reservas Airbnb (ou quando marcado na reserva)", defaultVal: false }
                  ].map(rule => {
                    const isChecked = channelRules[rule.key] !== undefined ? Boolean(channelRules[rule.key]) : rule.defaultVal
                    const switchId = `fiscal-channel-rule-${rule.key}`
                    return (
                      <label
                        key={rule.key}
                        htmlFor={switchId}
                        className={`p-3.5 sm:p-4 rounded-2xl border flex items-center justify-between gap-3 sm:gap-4 min-w-0 min-h-[44px] cursor-pointer ${rule.key === "autoCheckout" ? "bg-primary/5 border-primary/30" : "bg-muted/20 border-border"}`}
                      >
                        <div className="min-w-0 flex-1">
                          <h4 className="font-bold text-xs text-foreground break-words">{rule.title}</h4>
                          <p className="fiscal-text-pretty text-[11px] text-muted-foreground mt-0.5 break-words">{rule.desc}</p>
                        </div>
                        <Switch 
                          id={switchId}
                          checked={isChecked}
                          onCheckedChange={() => handleToggleChannelRule(rule.key, isChecked)}
                          disabled={savingChannelRules}
                          aria-label={rule.title}
                          className="shrink-0 relative after:content-[''] after:absolute after:-inset-y-3 after:-inset-x-1 md:after:inset-0"
                        />
                      </label>
                    )
                  })}
                </div>
              </CardContent>
            </Card>

            {/* Template de Tags & Parâmetros Fiscais da Empresa */}
            <Card className="rounded-2xl sm:rounded-3xl border border-border shadow-sm min-w-0">
              <CardHeader className="p-3.5 sm:p-5 border-b border-border">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="min-w-0">
                    <CardTitle className="fiscal-heading-balance text-base font-black text-foreground flex items-center gap-2">
                      <Sliders className="w-5 h-5 text-primary shrink-0" aria-hidden="true" />
                      <span>Configurações Fiscais &amp; Template de Discriminação</span>
                    </CardTitle>
                    <CardDescription className="fiscal-text-pretty text-xs mt-0.5">
                      Defina o modelo de texto padrão com tags dinâmicas e os parâmetros fiscais da empresa
                    </CardDescription>
                  </div>
                  {settingsSuccess && (
                    <Badge className="bg-emerald-600 text-white text-xs gap-1 py-1 self-start sm:self-auto shrink-0">
                      <Check className="w-3.5 h-3.5" aria-hidden="true" /> Salvo com sucesso!
                    </Badge>
                  )}
                </div>
              </CardHeader>

              <CardContent className="p-4 sm:p-6 space-y-5 sm:space-y-6">
                <form onSubmit={handleSaveSettings} className="space-y-5 sm:space-y-6">
                  {/* Editor do Template de Tags */}
                  <div className="space-y-3">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 sm:gap-2">
                      <Label className="text-xs font-bold text-foreground flex items-center gap-1.5">
                        <Code className="w-4 h-4 text-primary shrink-0" aria-hidden="true" />
                        <span>Texto Padrão da Discriminação do Serviço (com Tags Dinâmicas)</span>
                      </Label>
                      <span className="text-[11px] text-muted-foreground">Toque nas tags abaixo para inserir no texto</span>
                    </div>

                    {/* Botões de Tags Rápidas */}
                    <div className="fiscal-wrap-balance gap-1.5 p-2.5 rounded-2xl bg-muted/40 border border-border">
                      {[
                        { tag: "{nome_hospede}", label: "Nome do Hóspede" },
                        { tag: "{artigo}", label: "Artigo (do/da)" },
                        { tag: "{cpf_cnpj}", label: "CPF/CNPJ" },
                        { tag: "{flat}", label: "Número do Flat" },
                        { tag: "{flat_info}", label: "Texto do Flat" },
                        { tag: "{diarias}", label: "Qtd. Diárias" },
                        { tag: "{checkin_info}", label: "Linha Check-in" },
                        { tag: "{checkout_info}", label: "Linha Check-out" },
                        { tag: "{valor_total}", label: "Valor em R$" },
                        { tag: "{local_nome}", label: "Nome Local (CorpFlats)" },
                        { tag: "{local_endereco}", label: "Endereço Local" }
                      ].map(t => (
                        <button
                          key={t.tag}
                          type="button"
                          onClick={() => handleInsertTag(t.tag)}
                          className="min-h-[38px] sm:min-h-0 px-2.5 py-1.5 sm:py-1 rounded-xl bg-card hover:bg-primary hover:text-primary-foreground border border-border text-[11px] font-mono font-bold transition-all shadow-2xs text-left"
                        >
                          + {t.tag} ({t.label})
                        </button>
                      ))}
                    </div>

                    <Textarea 
                      value={fiscalSettings.descriptionTemplate || ""}
                      onChange={e => setFiscalSettings({ ...fiscalSettings, descriptionTemplate: e.target.value })}
                      rows={6}
                      className="text-base md:text-xs font-mono rounded-2xl leading-relaxed p-3.5 bg-background"
                      required
                    />
                  </div>

                  {/* Parâmetros Fiscais da Empresa */}
                  <div className="space-y-4 pt-2 border-t border-border">
                    <h3 className="fiscal-heading-balance text-xs font-black text-foreground uppercase tracking-wider flex items-center gap-1.5">
                      <Building2 className="w-4 h-4 text-[#0F3D4C] dark:text-[#C5A059] shrink-0" aria-hidden="true" /> Parâmetros Municipais &amp; Tributários (LC 116 / ADN)
                    </h3>

                    <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3.5 sm:gap-4 text-xs">
                      <div className="space-y-1.5 min-w-0">
                        <Label className="font-bold">Cód. Tributação Nacional (cTribNac)</Label>
                        <Input 
                          inputMode="decimal"
                          autoCorrect="off"
                          autoCapitalize="none"
                          spellCheck={false}
                          value={fiscalSettings.codigoTributacaoNacional || "09.01.04"}
                          onChange={e => setFiscalSettings({ ...fiscalSettings, codigoTributacaoNacional: e.target.value })}
                          className="text-base md:text-xs rounded-xl h-11 md:h-9.5 font-mono"
                        />
                        <p className="text-[10px] text-muted-foreground">09.01.04 = Flats / Apart-hotéis • 09.01.01 = Hotéis</p>
                      </div>

                      <div className="space-y-1.5 min-w-0">
                        <Label className="font-bold">Cód. Tributação Municipal ADN (cTribMun)</Label>
                        <Input 
                          inputMode="numeric"
                          autoCorrect="off"
                          autoCapitalize="none"
                          spellCheck={false}
                          value={fiscalSettings.codigoTributacaoMunicipal || "001"}
                          onChange={e => setFiscalSettings({ ...fiscalSettings, codigoTributacaoMunicipal: e.target.value })}
                          className="text-base md:text-xs rounded-xl h-11 md:h-9.5 font-mono"
                        />
                        <p className="text-[10px] text-muted-foreground">Campos dos Goytacazes (3301009): 001 (Apart-Hotéis)</p>
                      </div>

                      <div className="space-y-1.5 min-w-0">
                        <Label className="font-bold">Item da Lista de Serviço (LC 116)</Label>
                        <Input 
                          inputMode="decimal"
                          autoCorrect="off"
                          autoCapitalize="none"
                          spellCheck={false}
                          value={fiscalSettings.codigoServico || "09.01"}
                          onChange={e => setFiscalSettings({ ...fiscalSettings, codigoServico: e.target.value })}
                          className="text-base md:text-xs rounded-xl h-11 md:h-9.5 font-mono"
                        />
                      </div>

                      <div className="space-y-1.5 min-w-0">
                        <Label className="font-bold">CNAE Principal (Hospedagem)</Label>
                        <Input 
                          inputMode="numeric"
                          autoCorrect="off"
                          autoCapitalize="none"
                          spellCheck={false}
                          value={fiscalSettings.cnae || "5510802"}
                          onChange={e => setFiscalSettings({ ...fiscalSettings, cnae: e.target.value })}
                          className="text-base md:text-xs rounded-xl h-11 md:h-9.5 font-mono"
                        />
                        <p className="text-[10px] text-muted-foreground">5510802 = Apart-hotéis • 5510801 = Hotéis</p>
                      </div>

                      <div className="space-y-1.5 min-w-0">
                        <Label className="font-bold">Cód. Tributação Municipal (GISS 9 díg.)</Label>
                        <Input 
                          inputMode="numeric"
                          autoCorrect="off"
                          autoCapitalize="none"
                          spellCheck={false}
                          value={fiscalSettings.codigoTributacaoMunicipio || "551080200"}
                          onChange={e => setFiscalSettings({ ...fiscalSettings, codigoTributacaoMunicipio: e.target.value })}
                          className="text-base md:text-xs rounded-xl h-11 md:h-9.5 font-mono"
                        />
                      </div>

                      <div className="space-y-1.5 min-w-0">
                        <Label className="font-bold">Alíquota de ISS (%)</Label>
                        <Input 
                          type="number"
                          inputMode="decimal"
                          step="0.01"
                          value={fiscalSettings.aliquotaPadrao || "2.00"}
                          onChange={e => setFiscalSettings({ ...fiscalSettings, aliquotaPadrao: e.target.value })}
                          className="text-base md:text-xs rounded-xl h-11 md:h-9.5 font-mono"
                        />
                      </div>

                      <div className="space-y-1.5 min-w-0">
                        <Label className="font-bold">Inscrição Municipal (IM)</Label>
                        <Input 
                          value="142591"
                          disabled
                          className="text-base md:text-xs rounded-xl h-11 md:h-9.5 bg-muted/60 font-mono"
                        />
                      </div>

                      <div className="space-y-1.5 min-w-0 sm:col-span-2">
                        <Label className="font-bold">CNPJ Prestador</Label>
                        <Input 
                          value="47.964.813/0001-65 — Rental Miller's LTDA"
                          disabled
                          className="text-base md:text-xs rounded-xl h-11 md:h-9.5 bg-muted/60 font-mono"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Classificação Reforma Tributária (IBS/CBS & Simples Nacional — LC 214/2025 / NT 009) */}
                  <div className="space-y-4 pt-4 border-t border-[#C5A059]/30">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <h3 className="fiscal-heading-balance text-xs font-black text-foreground uppercase tracking-wider flex items-center gap-1.5">
                        <ShieldCheck className="w-4 h-4 text-[#C5A059] shrink-0" aria-hidden="true" /> Classificação Reforma Tributária (IBS/CBS &amp; Simples — LC 214/2025)
                      </h3>
                      <Badge className="bg-[#091E26] text-[#E5C98B] border border-[#C5A059]/40 text-[10px] font-bold self-start sm:self-auto">
                        Hotelaria / Flats • Redução 40% (Art. 281)
                      </Badge>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3.5 sm:gap-4 text-xs">
                      <div className="space-y-1.5 min-w-0">
                        <Label className="font-bold">Código NBS (9 dígitos)</Label>
                        <Input 
                          inputMode="numeric"
                          autoCorrect="off"
                          autoCapitalize="none"
                          spellCheck={false}
                          value={fiscalSettings.cNBS || "103031100"}
                          onChange={e => setFiscalSettings({ ...fiscalSettings, cNBS: e.target.value })}
                          className="text-base md:text-xs rounded-xl h-11 md:h-9.5 font-mono"
                        />
                        <p className="text-[10px] text-muted-foreground">103031100 (c/ faxina diária) • 103031200 (s/ faxina diária)</p>
                      </div>

                      <div className="space-y-1.5 min-w-0">
                        <Label className="font-bold">Indicador de Operação (cIndOp)</Label>
                        <Input 
                          inputMode="numeric"
                          autoCorrect="off"
                          autoCapitalize="none"
                          spellCheck={false}
                          value={fiscalSettings.cIndOp || "030101"}
                          onChange={e => setFiscalSettings({ ...fiscalSettings, cIndOp: e.target.value })}
                          className="text-base md:text-xs rounded-xl h-11 md:h-9.5 font-mono"
                        />
                        <p className="text-[10px] text-muted-foreground">030101 = Fruição presencial (Art. 11, III, LC 214/2025)</p>
                      </div>

                      <div className="space-y-1.5 min-w-0">
                        <Label className="font-bold">CST IBS/CBS</Label>
                        <Input 
                          inputMode="numeric"
                          autoCorrect="off"
                          autoCapitalize="none"
                          spellCheck={false}
                          value={fiscalSettings.cstIbsCbs || "200"}
                          onChange={e => setFiscalSettings({ ...fiscalSettings, cstIbsCbs: e.target.value })}
                          className="text-base md:text-xs rounded-xl h-11 md:h-9.5 font-mono"
                        />
                        <p className="text-[10px] text-muted-foreground">200 = Tributação com alíquota reduzida</p>
                      </div>

                      <div className="space-y-1.5 min-w-0">
                        <Label className="font-bold">Classificação Tributária (cClassTrib)</Label>
                        <Input 
                          inputMode="numeric"
                          autoCorrect="off"
                          autoCapitalize="none"
                          spellCheck={false}
                          value={fiscalSettings.cClassTrib || "200048"}
                          onChange={e => setFiscalSettings({ ...fiscalSettings, cClassTrib: e.target.value })}
                          className="text-base md:text-xs rounded-xl h-11 md:h-9.5 font-mono"
                        />
                        <p className="text-[10px] text-muted-foreground">200048 = Hotelaria, Parques de Diversão e Temáticos</p>
                      </div>

                      <div className="space-y-1.5 min-w-0 sm:col-span-2">
                        <Label className="font-bold">Código de Atividade Simples Nacional (cAtvSN — NT 009)</Label>
                        <Input 
                          inputMode="numeric"
                          autoCorrect="off"
                          autoCapitalize="none"
                          spellCheck={false}
                          value={fiscalSettings.cAtvSN || "07"}
                          onChange={e => setFiscalSettings({ ...fiscalSettings, cAtvSN: e.target.value })}
                          className="text-base md:text-xs rounded-xl h-11 md:h-9.5 font-mono"
                        />
                        <p className="text-[10px] text-muted-foreground">07 = Prestação de serviços com incidência de ISS tributados pelo Anexo III</p>
                      </div>
                    </div>
                  </div>

                  <div className="pt-2 flex justify-end">
                    <Button 
                      type="submit"
                      disabled={savingSettings}
                      className="w-full sm:w-auto min-h-[48px] sm:min-h-0 sm:h-11 px-8 rounded-2xl bg-primary hover:bg-primary/90 text-primary-foreground font-black text-xs gap-2 shadow-md"
                    >
                      {savingSettings ? <RefreshCw className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" /> : <Check className="w-4 h-4 shrink-0" aria-hidden="true" />}
                      <span>Salvar Configurações Fiscais</span>
                    </Button>
                  </div>
                </form>
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
            </>
          )}
        />

        {/* ══════════════════════════════════════════════════════════════════════
            MODAL DE EMISSÃO CONJUNTA: NFS-E + BOLETO(S) BANCO INTER
           ══════════════════════════════════════════════════════════════════════ */}

        {/* Modal 1: Emitir NFS-e (Só Hospedagem) + Boleto(s) Faturado Banco Inter */}
        <Dialog open={emitBoletoModalOpen} onOpenChange={setEmitBoletoModalOpen}>
          <DialogContent className="sm:max-w-2xl bg-card border border-border rounded-t-3xl sm:rounded-3xl max-h-[92dvh] overflow-y-auto overscroll-contain p-4 sm:p-6 pb-[max(1.25rem,env(safe-area-inset-bottom,0px))] sm:pb-6 shadow-2xl">
            <DialogHeader className="text-left">
              <DialogTitle className="fiscal-heading-balance text-base font-black flex items-center gap-2">
                <Building2 className="w-5 h-5 text-indigo-600 shrink-0" aria-hidden="true" />
                <span>Emitir Pacote Faturado: NFS-e + Boleto(s) Banco Inter</span>
              </DialogTitle>
              <DialogDescription className="fiscal-text-pretty text-xs">
                A NFS-e é emitida sempre apenas sobre a Hospedagem (consumo é faturado pela Anserve). Escolha abaixo se o boleto será unificado ou dividido em 2 boletos separados.
              </DialogDescription>
            </DialogHeader>

            {emitBoletoTargetRes && (
              <form onSubmit={handleConfirmEmitBoletoPackage} className="space-y-4 text-xs pt-2">
                <div className="p-3.5 rounded-2xl bg-indigo-500/10 border border-indigo-500/30 grid grid-cols-1 sm:grid-cols-3 gap-2.5 sm:gap-2">
                  <div>
                    <div className="text-[10px] font-bold uppercase text-muted-foreground">Valor Hospedagem (NFS-e)</div>
                    <div className="text-base font-black text-emerald-600 font-mono tabular-nums">
                      R$ {Number(emitBoletoTargetRes.accommodationAmount || emitBoletoTargetRes.totalAmount || 0).toFixed(2)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] font-bold uppercase text-muted-foreground">Consumo / Frigobar (Anserve)</div>
                    <div className="text-base font-black text-amber-600 font-mono tabular-nums">
                      R$ {Number(emitBoletoTargetRes.consumptionAmount || 0).toFixed(2)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] font-bold uppercase text-muted-foreground">
                      {ebConsumptionMode === "not_billed" ? "Total no Boleto (Só Hospedagem)" : "Total Geral (Hosp + Consumo)"}
                    </div>
                    <div className="text-base font-black text-indigo-600 font-mono tabular-nums">
                      R$ {Number(
                        (emitBoletoTargetRes.accommodationAmount || emitBoletoTargetRes.totalAmount || 0) +
                        (ebConsumptionMode === "not_billed" ? 0 : (emitBoletoTargetRes.consumptionAmount || 0))
                      ).toFixed(2)}
                    </div>
                  </div>
                </div>

                <label
                  htmlFor="eb-emit-nfse-switch"
                  className="flex items-center justify-between gap-3 p-3 rounded-xl bg-muted/40 border border-border min-h-[44px] cursor-pointer"
                >
                  <div className="min-w-0 flex-1">
                    <div className="font-bold text-foreground">Emitir também a NFS-e de Hospedagem agora?</div>
                    <div className="text-[11px] text-muted-foreground fiscal-text-pretty">Envia o PDF da NFS-e junto com o(s) PDF(s) do(s) Boleto(s) e Linha Digitável/PIX.</div>
                  </div>
                  <Switch
                    id="eb-emit-nfse-switch"
                    checked={ebEmitNfseToo}
                    onCheckedChange={setEbEmitNfseToo}
                    aria-label="Emitir também a NFS-e de Hospedagem agora"
                    className="shrink-0 relative after:content-[''] after:absolute after:-inset-y-3 after:-inset-x-1 md:after:inset-0"
                  />
                </label>

                {/* Consumo Faturado: Não vs Sim (1 ou 2 Boletos) */}
                <div className="space-y-1.5">
                  <Label className="font-bold">Consumo (Frigobar) e Composição dos Boletos</Label>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <button
                      type="button"
                      onClick={() => setEbConsumptionMode("not_billed")}
                      aria-pressed={ebConsumptionMode === "not_billed"}
                      className={`min-h-[48px] p-3 rounded-xl border text-left transition-all ${
                        ebConsumptionMode === "not_billed"
                          ? "bg-emerald-600 text-white border-emerald-600 font-bold"
                          : "bg-background border-border text-foreground"
                      }`}
                    >
                      <div className="text-xs font-black">Não Faturar Consumo</div>
                      <div className={`text-[10px] mt-0.5 ${ebConsumptionMode === "not_billed" ? "text-emerald-100" : "text-muted-foreground"}`}>
                        Boleto só Hospedagem • Hóspede paga via PIX/Cartão
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => setEbConsumptionMode("single")}
                      aria-pressed={ebConsumptionMode === "single"}
                      className={`min-h-[48px] p-3 rounded-xl border text-left transition-all ${
                        ebConsumptionMode === "single"
                          ? "bg-indigo-600 text-white border-indigo-600 font-bold"
                          : "bg-background border-border text-foreground"
                      }`}
                    >
                      <div className="text-xs font-black">1 Boleto Unificado (Hosp. + Consumo)</div>
                      <div className={`text-[10px] mt-0.5 ${ebConsumptionMode === "single" ? "text-indigo-100" : "text-muted-foreground"}`}>
                        Junta hospedagem e consumo no mesmo boleto
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => setEbConsumptionMode("separate")}
                      aria-pressed={ebConsumptionMode === "separate"}
                      className={`min-h-[48px] p-3 rounded-xl border text-left transition-all ${
                        ebConsumptionMode === "separate"
                          ? "bg-indigo-600 text-white border-indigo-600 font-bold"
                          : "bg-background border-border text-foreground"
                      }`}
                    >
                      <div className="text-xs font-black">2 Boletos Separados (1 Hosp. + 1 Consumo)</div>
                      <div className={`text-[10px] mt-0.5 ${ebConsumptionMode === "separate" ? "text-indigo-100" : "text-muted-foreground"}`}>
                        Permite mesmo pagador/prazo ou pagador/vencimento diferente p/ consumo
                      </div>
                    </button>
                  </div>
                </div>

                {/* Prazo, Vencimento e Multa/Juros */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  <div className="col-span-2 sm:col-span-1 space-y-1 min-w-0">
                    <Label className="font-bold text-[11px]">Prazo (Dias após Check-out)</Label>
                    <Input
                      type="number"
                      inputMode="numeric"
                      value={ebTermDays}
                      onChange={e => setEbTermDays(e.target.value)}
                      className="h-11 sm:h-8.5 text-base sm:text-xs rounded-xl font-mono"
                    />
                  </div>
                  <div className="col-span-2 sm:col-span-1 space-y-1 min-w-0">
                    <Label className="font-bold text-[11px]">Ou Vencimento Fixo</Label>
                    <Input
                      type="date"
                      value={ebCustomDueDate}
                      onChange={e => setEbCustomDueDate(e.target.value)}
                      className="h-11 sm:h-8.5 text-base sm:text-xs rounded-xl font-mono"
                    />
                  </div>
                  <div className="space-y-1 min-w-0">
                    <Label className="font-bold text-[11px]">Multa Atraso (%)</Label>
                    <Input
                      type="number"
                      inputMode="decimal"
                      step="0.1"
                      value={ebMultaPct}
                      onChange={e => setEbMultaPct(e.target.value)}
                      className="h-11 sm:h-8.5 text-base sm:text-xs rounded-xl font-mono"
                    />
                  </div>
                  <div className="space-y-1 min-w-0">
                    <Label className="font-bold text-[11px]">Juros ao Mês (%)</Label>
                    <Input
                      type="number"
                      inputMode="decimal"
                      step="0.1"
                      value={ebJurosMonthlyPct}
                      onChange={e => setEbJurosMonthlyPct(e.target.value)}
                      className="h-11 sm:h-8.5 text-base sm:text-xs rounded-xl font-mono"
                    />
                  </div>
                </div>

                {/* Regra do 2º Boleto de Consumo */}
                {ebConsumptionMode === "separate" && (
                  <div className="p-3 rounded-2xl bg-amber-500/10 border border-amber-500/30 space-y-2.5">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <span className="font-bold text-amber-800 dark:text-amber-200">
                        🍫 Configuração do 2º Boleto (Consumo)
                      </span>
                      <label className="flex items-center gap-2 min-h-[40px] sm:min-h-0 cursor-pointer text-xs sm:text-[11px] font-bold">
                        <input
                          type="checkbox"
                          checked={ebConsumptionPayerSame}
                          onChange={e => setEbConsumptionPayerSame(e.target.checked)}
                          className="w-4 h-4 shrink-0 rounded"
                        />
                        <span>Usar mesmo pagador e prazo do boleto principal</span>
                      </label>
                    </div>
                    {!ebConsumptionPayerSame && (
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        <Input
                          value={ebConsumptionPayerName}
                          onChange={e => setEbConsumptionPayerName(e.target.value)}
                          placeholder="Nome do Pagador do Consumo"
                          className="h-11 sm:h-8 text-base sm:text-xs rounded-xl"
                        />
                        <Input
                          inputMode="numeric"
                          autoCorrect="off"
                          autoCapitalize="none"
                          spellCheck={false}
                          value={ebConsumptionPayerDoc}
                          onChange={e => setEbConsumptionPayerDoc(e.target.value)}
                          placeholder="CPF/CNPJ do Pagador"
                          className="h-11 sm:h-8 text-base sm:text-xs rounded-xl font-mono"
                        />
                        <Input
                          type="date"
                          value={ebConsumptionDueDate}
                          onChange={e => setEbConsumptionDueDate(e.target.value)}
                          className="h-11 sm:h-8 text-base sm:text-xs rounded-xl font-mono"
                        />
                      </div>
                    )}
                  </div>
                )}

                {/* Responsável Financeiro */}
                <div className="p-3 rounded-2xl bg-muted/30 border border-border space-y-2">
                  <div className="font-bold text-foreground">💼 Responsável Financeiro (quando não for Hóspede nem Solicitante)</div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <Input
                      value={ebFinRespName}
                      onChange={e => setEbFinRespName(e.target.value)}
                      placeholder="Nome do Resp. Financeiro"
                      className="h-11 sm:h-8 text-base sm:text-xs rounded-xl"
                    />
                    <Input
                      type="text"
                      inputMode="email"
                      autoCorrect="off"
                      autoCapitalize="none"
                      spellCheck={false}
                      value={ebFinRespEmail}
                      onChange={e => setEbFinRespEmail(e.target.value)}
                      placeholder="E-mail(s) p/ Nota e Boleto (separe por ;)"
                      className="h-11 sm:h-8 text-base sm:text-xs rounded-xl"
                    />
                    <Input
                      type="tel"
                      inputMode="tel"
                      autoCorrect="off"
                      autoCapitalize="none"
                      spellCheck={false}
                      value={ebFinRespPhone}
                      onChange={e => setEbFinRespPhone(formatSmartPhone(e.target.value))}
                      placeholder="WhatsApp (DDD + Número)"
                      className="h-11 sm:h-8 text-base sm:text-xs rounded-xl font-mono"
                    />
                  </div>
                </div>

                {/* Destinatários e Canais */}
                <div className="p-3 rounded-2xl bg-muted/30 border border-border space-y-2.5">
                  <div className="font-bold text-foreground">📨 Destinatários do Pacote (PDF NFS-e + PDF Boleto + Linha Digitável + PIX)</div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    <label className="flex items-center gap-2 min-h-[44px] sm:min-h-0 p-2.5 sm:p-2 rounded-xl border border-border bg-background cursor-pointer font-semibold">
                      <input type="checkbox" checked={ebRecGuest} onChange={e => setEbRecGuest(e.target.checked)} className="w-4 h-4 shrink-0 rounded" />
                      <span className="truncate">👤 Hóspede</span>
                    </label>
                    <label className="flex items-center gap-2 min-h-[44px] sm:min-h-0 p-2.5 sm:p-2 rounded-xl border border-border bg-background cursor-pointer font-semibold">
                      <input type="checkbox" checked={ebRecRequester} onChange={e => setEbRecRequester(e.target.checked)} className="w-4 h-4 shrink-0 rounded" />
                      <span className="truncate">📋 Solicitante</span>
                    </label>
                    <label className="flex items-center gap-2 min-h-[44px] sm:min-h-0 p-2.5 sm:p-2 rounded-xl border border-border bg-background cursor-pointer font-semibold">
                      <input type="checkbox" checked={ebRecCompany} onChange={e => setEbRecCompany(e.target.checked)} className="w-4 h-4 shrink-0 rounded" />
                      <span className="truncate">🏢 Empresa</span>
                    </label>
                    <label className="flex items-center gap-2 min-h-[44px] sm:min-h-0 p-2.5 sm:p-2 rounded-xl border border-border bg-background cursor-pointer font-semibold">
                      <input type="checkbox" checked={ebRecFinResp} onChange={e => setEbRecFinResp(e.target.checked)} className="w-4 h-4 shrink-0 rounded" />
                      <span className="truncate">💼 Financeiro</span>
                    </label>
                  </div>
                  <div className="flex flex-col sm:flex-row sm:items-center flex-wrap gap-2 sm:gap-4 pt-1">
                    <label className="flex items-center gap-2 min-h-[40px] sm:min-h-0 cursor-pointer font-bold text-indigo-600">
                      <input type="checkbox" checked={ebRecSendEmail} onChange={e => setEbRecSendEmail(e.target.checked)} className="w-4 h-4 shrink-0 rounded" />
                      <span>📧 Enviar por E-mail (com PDFs anexos)</span>
                    </label>
                    <label className="flex items-center gap-2 min-h-[40px] sm:min-h-0 cursor-pointer font-bold text-emerald-600">
                      <input type="checkbox" checked={ebRecSendWhatsApp} onChange={e => setEbRecSendWhatsApp(e.target.checked)} className="w-4 h-4 shrink-0 rounded" />
                      <span>💬 Enviar por WhatsApp (Z-API)</span>
                    </label>
                  </div>
                </div>

                <DialogFooter className="gap-2 pt-1">
                  <Button type="button" variant="outline" onClick={() => setEmitBoletoModalOpen(false)} className="w-full sm:w-auto min-h-[44px] sm:min-h-0 sm:h-9 rounded-xl text-xs font-bold">
                    Cancelar
                  </Button>
                  <Button type="submit" disabled={emittingBoletoPackage} className="w-full sm:w-auto min-h-[44px] sm:min-h-0 sm:h-9 rounded-xl text-xs font-black bg-indigo-600 hover:bg-indigo-700 text-white gap-1.5">
                    {emittingBoletoPackage ? <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" aria-hidden="true" /> : <Zap className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
                    <span>{emittingBoletoPackage ? "Emitindo e Enviando..." : "Emitir e Disparar Agora"}</span>
                  </Button>
                </DialogFooter>
              </form>
            )}
          </DialogContent>
        </Dialog>

        {/* ══════════════════════════════════════════════════════════════════════
            MODAIS AUXILIARES
           ══════════════════════════════════════════════════════════════════════ */}

        {/* Modal de Cancelamento de NFS-e */}
        <Dialog open={cancelModalOpen} onOpenChange={setCancelModalOpen}>
          <DialogContent className="sm:max-w-md bg-card border border-border rounded-t-3xl sm:rounded-3xl max-h-[92dvh] overflow-y-auto overscroll-contain p-4 sm:p-6 pb-[max(1.25rem,env(safe-area-inset-bottom,0px))] sm:pb-6 shadow-2xl">
            <DialogHeader className="text-left pb-2">
              <div className="w-10 h-10 rounded-2xl bg-rose-500/10 text-rose-600 flex items-center justify-center mb-2">
                <AlertTriangle className="w-5 h-5" aria-hidden="true" />
              </div>
              <DialogTitle className="fiscal-heading-balance text-base font-black text-foreground">
                Cancelar NFS-e Nº {invoiceToCancel?.numeroNfse}
              </DialogTitle>
              <DialogDescription className="fiscal-text-pretty text-xs text-muted-foreground">
                O cancelamento será transmitido diretamente à Prefeitura de Campos dos Goytacazes. Esta ação é irreversível.
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-3 py-2 text-xs">
              <div className="p-3 rounded-xl bg-muted/30 border border-border space-y-1 min-w-0">
                <div className="break-words">Tomador: <strong>{invoiceToCancel?.tomadorNome}</strong></div>
                <div>Valor: <strong className="tabular-nums">R$ {Number(invoiceToCancel?.valorServico || 0).toFixed(2)}</strong></div>
                <div>Código de Verificação: <span className="font-mono fiscal-break-anywhere">{invoiceToCancel?.codigoVerificacao}</span></div>
              </div>

              <div className="space-y-1.5">
                <Label className="font-bold">Motivo do Cancelamento (Obrigatório)</Label>
                <Textarea 
                  placeholder="Ex: Erro no preenchimento do valor das diárias..."
                  value={cancelReason}
                  onChange={e => setCancelReason(e.target.value)}
                  rows={3}
                  className="text-base sm:text-xs rounded-xl"
                  required
                />
              </div>
            </div>

            <DialogFooter className="gap-2">
              <Button 
                variant="outline"
                onClick={() => setCancelModalOpen(false)}
                className="w-full sm:w-auto min-h-[44px] sm:min-h-0 sm:h-9.5 font-bold text-xs rounded-xl"
              >
                Voltar
              </Button>
              <Button 
                onClick={handleConfirmCancel}
                disabled={isCancelling || !cancelReason.trim()}
                className="w-full sm:w-auto min-h-[44px] sm:min-h-0 sm:h-9.5 bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs rounded-xl gap-1.5"
              >
                {isCancelling ? <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" aria-hidden="true" /> : <Trash2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
                <span>Confirmar Cancelamento</span>
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Modal de Faturamento B2B Consolidado */}
        <Dialog open={consolidatedModalOpen} onOpenChange={setConsolidatedModalOpen}>
          <DialogContent className="sm:max-w-lg bg-card border border-border rounded-t-3xl sm:rounded-3xl max-h-[92dvh] overflow-y-auto overscroll-contain p-4 sm:p-6 pb-[max(1.25rem,env(safe-area-inset-bottom,0px))] sm:pb-6 shadow-2xl">
            <DialogHeader className="text-left pb-2">
              <div className="w-10 h-10 rounded-2xl bg-indigo-500/10 text-indigo-600 flex items-center justify-center mb-2">
                <Building2 className="w-5 h-5" aria-hidden="true" />
              </div>
              <DialogTitle className="fiscal-heading-balance text-base font-black text-foreground">
                Faturamento Corporativo B2B Consolidado
              </DialogTitle>
              <DialogDescription className="fiscal-text-pretty text-xs text-muted-foreground">
                Emissão de 1 única NFS-e consolidando múltiplas estadias para uma Empresa Parceira ou Agência de Viagens B2B
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-3.5 py-2 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 sm:gap-2 p-1 rounded-xl bg-muted/50 border border-border">
                <button
                  type="button"
                  onClick={() => setConsolidatedTargetType("company")}
                  aria-pressed={consolidatedTargetType === "company"}
                  className={`min-h-[44px] sm:min-h-0 py-2 px-3 rounded-lg text-xs font-bold transition-all ${
                    consolidatedTargetType === "company"
                      ? "bg-indigo-600 text-white shadow-xs"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  🏢 Consolidar por Empresa
                </button>
                <button
                  type="button"
                  onClick={() => setConsolidatedTargetType("agency")}
                  aria-pressed={consolidatedTargetType === "agency"}
                  className={`min-h-[44px] sm:min-h-0 py-2 px-3 rounded-lg text-xs font-bold transition-all ${
                    consolidatedTargetType === "agency"
                      ? "bg-violet-600 text-white shadow-xs"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  🟣 Consolidar por Agência B2B
                </button>
              </div>

              {consolidatedTargetType === "agency" ? (
                <div className="space-y-1.5">
                  <Label htmlFor="consolidated-agency-select" className="font-bold text-violet-700 dark:text-violet-300">
                    Agência de Viagens B2B Tomadora da NFS-e
                  </Label>
                  <select
                    id="consolidated-agency-select"
                    value={consolidatedAgencyId}
                    onChange={e => setConsolidatedAgencyId(e.target.value)}
                    className="w-full h-11 sm:h-9.5 rounded-xl border border-violet-500/40 bg-background px-3 text-base sm:text-xs font-bold"
                  >
                    <option value="">Selecione a Agência B2B...</option>
                    {agencies.map(a => {
                      const cleanAgCnpj = String(a.cnpj || "").replace(/\D/g, "")
                      return (
                        <option key={a.id} value={String(a.id)}>
                          {a.tradeName || a.corporateName} • {cleanAgCnpj.length === 14 ? `CNPJ: ${a.cnpj}` : "⚠️ SEM CNPJ (Falta Doc)"}
                        </option>
                      )
                    })}
                  </select>
                  {consolidatedAgencyId && !selectedConsolidatedAgencyHasCnpj && (
                    <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-[11px] font-bold text-amber-700 dark:text-amber-300">
                      ⚠️ Falta Doc: A agência selecionada ainda não possui CNPJ de 14 dígitos cadastrado no CRM de Agências B2B. Cadastre o CNPJ antes de emitir a NFS-e.
                    </div>
                  )}
                </div>
              ) : (
                <div className="space-y-1.5">
                  <Label htmlFor="consolidated-company-select" className="font-bold">
                    Empresa Parceira Tomadora da NFS-e
                  </Label>
                  <select
                    id="consolidated-company-select"
                    value={consolidatedCompanyId}
                    onChange={e => setConsolidatedCompanyId(e.target.value)}
                    className="w-full h-11 sm:h-9.5 rounded-xl border border-border bg-background px-3 text-base sm:text-xs font-bold"
                  >
                    <option value="">Selecione a Empresa...</option>
                    {companies.map(c => {
                      const cleanCompCnpj = String(c.cnpj || "").replace(/\D/g, "")
                      return (
                        <option key={c.id} value={String(c.id)}>
                          {c.corporateName || c.name} • {cleanCompCnpj.length === 14 ? `CNPJ: ${c.cnpj}` : "⚠️ SEM CNPJ (Falta Doc)"}
                        </option>
                      )
                    })}
                  </select>
                  {consolidatedCompanyId && !selectedConsolidatedCompanyHasCnpj && (
                    <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-[11px] font-bold text-amber-700 dark:text-amber-300">
                      ⚠️ Falta Doc: A empresa selecionada ainda não possui CNPJ de 14 dígitos cadastrado no CRM.
                    </div>
                  )}
                </div>
              )}

              <div className="border border-border rounded-2xl p-3 bg-muted/20 space-y-2">
                <div className="flex justify-between items-center">
                  <span className="font-bold text-muted-foreground">Estadias Selecionadas:</span>
                  <strong className="text-foreground">{selectedB2BItems.length} estadias</strong>
                </div>
                <div className="max-h-44 overflow-y-auto overscroll-contain divide-y divide-border/60 text-[11px]">
                  {selectedB2BItems.map(i => (
                    <div key={i.id || i.code} className="py-1.5 flex items-start justify-between gap-2 min-w-0">
                      <div className="min-w-0 flex-1">
                        <strong className="text-foreground break-words block">{i.guestName}</strong>
                        <div className="text-[10px] text-muted-foreground break-words">
                          Flat {i.flatNumber} • {i.checkinDate} a {i.checkoutDate} ({i.diarias}d)
                          {i.b2bLocatorRloc ? ` • RLOC ${i.b2bLocatorRloc}` : ""}
                        </div>
                      </div>
                      <div className="font-mono font-bold text-emerald-600 tabular-nums shrink-0">
                        R$ {Number(i.totalAmount || 0).toFixed(2)}
                      </div>
                    </div>
                  ))}
                </div>
                <div className="pt-2 border-t border-border flex justify-between items-center text-xs font-black">
                  <span>Valor Total Consolidado:</span>
                  <span className="text-emerald-600 font-mono text-sm tabular-nums">
                    R$ {selectedB2BTotal.toFixed(2)}
                  </span>
                </div>
              </div>
            </div>

            <DialogFooter className="gap-2">
              <Button 
                variant="outline"
                onClick={() => setConsolidatedModalOpen(false)}
                className="w-full sm:w-auto min-h-[44px] sm:min-h-0 sm:h-9.5 font-bold text-xs rounded-xl"
              >
                Cancelar
              </Button>
              <Button 
                onClick={handleEmitConsolidatedB2B}
                disabled={
                  consolidatedEmitting ||
                  (consolidatedTargetType === "agency"
                    ? !selectedConsolidatedAgencyHasCnpj
                    : !selectedConsolidatedCompanyHasCnpj)
                }
                className={`w-full sm:w-auto min-h-[44px] sm:min-h-0 sm:h-9.5 ${consolidatedTargetType === "agency" ? "bg-violet-600 hover:bg-violet-700" : "bg-indigo-600 hover:bg-indigo-700"} text-white font-bold text-xs rounded-xl gap-1.5`}
              >
                {consolidatedEmitting ? <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" aria-hidden="true" /> : <Building2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
                <span>Emitir NFS-e Consolidada</span>
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Modal de Upload de Certificado A1 */}
        <Dialog open={certModalOpen} onOpenChange={setCertModalOpen}>
          <DialogContent className="sm:max-w-md bg-card border border-border rounded-t-3xl sm:rounded-3xl max-h-[92dvh] overflow-y-auto overscroll-contain p-4 sm:p-6 pb-[max(1.25rem,env(safe-area-inset-bottom,0px))] sm:pb-6 shadow-2xl">
            <DialogHeader className="text-left pb-2">
              <div className="w-10 h-10 rounded-2xl bg-primary/10 text-primary flex items-center justify-center mb-2">
                <ShieldCheck className="w-5 h-5" aria-hidden="true" />
              </div>
              <DialogTitle className="fiscal-heading-balance text-base font-black text-foreground">
                Upload de Certificado Digital A1
              </DialogTitle>
              <DialogDescription className="fiscal-text-pretty text-xs text-muted-foreground">
                Envie o arquivo .pfx ou .p12 do seu certificado ICP-Brasil e informe a senha para validação imediata
              </DialogDescription>
            </DialogHeader>

            <form onSubmit={handleUploadCertificate} className="space-y-3.5 py-2 text-xs">
              <div className="space-y-1.5">
                <Label className="font-bold">Arquivo do Certificado (.pfx / .p12)</Label>
                <Input 
                  type="file"
                  accept=".pfx,.p12"
                  onChange={e => setCertFile(e.target.files?.[0] || null)}
                  className="text-base sm:text-xs rounded-xl h-11 sm:h-10 cursor-pointer"
                  required
                />
              </div>

              <div className="space-y-1.5">
                <Label className="font-bold">Senha de Proteção do Certificado</Label>
                <Input 
                  type="password"
                  placeholder="Digite a senha do certificado..."
                  value={certPassphrase}
                  onChange={e => setCertPassphrase(e.target.value)}
                  className="text-base sm:text-xs rounded-xl h-11 sm:h-9.5"
                  required
                />
              </div>

              <div className="p-3 rounded-xl bg-muted/40 border border-border text-[11px] text-muted-foreground leading-relaxed fiscal-text-pretty">
                🔒 O arquivo e a senha serão armazenados com criptografia de ponta a ponta no servidor para assinatura digital dos lotes da prefeitura.
              </div>

              <DialogFooter className="gap-2 pt-2">
                <Button 
                  type="button"
                  variant="outline"
                  onClick={() => setCertModalOpen(false)}
                  className="w-full sm:w-auto min-h-[44px] sm:min-h-0 sm:h-9.5 font-bold text-xs rounded-xl"
                >
                  Cancelar
                </Button>
                <Button 
                  type="submit"
                  disabled={certUploading || !certFile || !certPassphrase}
                  className="w-full sm:w-auto min-h-[44px] sm:min-h-0 sm:h-9.5 bg-primary text-primary-foreground font-bold text-xs rounded-xl gap-1.5"
                >
                  {certUploading ? <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" aria-hidden="true" /> : <UploadCloud className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
                  <span>Instalar Certificado A1</span>
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>

        {/* Modal de Sucesso de Emissão */}
        <Dialog open={!!emissionSuccessData} onOpenChange={() => setEmissionSuccessData(null)}>
          <DialogContent className="sm:max-w-md bg-card border border-border rounded-t-3xl sm:rounded-3xl max-h-[92dvh] overflow-y-auto overscroll-contain p-4 sm:p-6 pb-[max(1.25rem,env(safe-area-inset-bottom,0px))] sm:pb-6 shadow-2xl">
            <DialogHeader className="text-center pb-2">
              <div className="w-12 h-12 rounded-2xl bg-emerald-100 dark:bg-emerald-950/60 text-emerald-600 flex items-center justify-center mx-auto mb-2">
                <CheckCircle2 className="w-7 h-7" aria-hidden="true" />
              </div>
              <DialogTitle className="fiscal-heading-balance text-lg font-black text-foreground">NFS-e Autorizada com Sucesso!</DialogTitle>
              <DialogDescription className="fiscal-text-pretty text-xs text-muted-foreground">
                A nota fiscal foi processada e autorizada pelo Emissor Nacional da NFS-e (Gov.br / ADN).
              </DialogDescription>
            </DialogHeader>

            {emissionSuccessData && (
              <div className="p-4 rounded-2xl bg-muted/50 border border-border text-xs space-y-2">
                <div className="flex flex-wrap justify-between gap-1"><span className="text-muted-foreground">Número da Nota:</span> <strong className="text-primary font-black text-sm">{emissionSuccessData.numeroNfse || emissionSuccessData.numeroNota || "Emitida"}</strong></div>
                <div className="flex flex-wrap justify-between gap-1"><span className="text-muted-foreground">Código de Verificação:</span> <strong className="font-mono fiscal-break-anywhere">{emissionSuccessData.codigoVerificacao}</strong></div>
                <div className="flex flex-wrap justify-between gap-1"><span className="text-muted-foreground">Data/Hora:</span> <span>{new Date().toLocaleString("pt-BR")}</span></div>
              </div>
            )}

            <DialogFooter className="flex flex-col sm:flex-row gap-2 pt-2">
              <Button 
                onClick={() => {
                  const target = emissionSuccessData?.danfseUrl || `/api/nfse/danfse/${emissionSuccessData?.numeroNfse || emissionSuccessData?.id || 'latest'}`
                  window.open(target, "_blank")
                }}
                className="w-full sm:flex-1 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded-xl min-h-[44px] sm:min-h-0 sm:h-10 gap-1.5 shadow-xs"
              >
                <ExternalLink className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>Ver DANFSE Oficial</span>
              </Button>

              <Button 
                variant="outline"
                onClick={() => window.open(`/api/nfse/pdf/${emissionSuccessData?.numeroNfse || emissionSuccessData?.id || 'latest'}`, "_blank")}
                className="w-full sm:flex-1 font-bold text-xs rounded-xl min-h-[44px] sm:min-h-0 sm:h-10 gap-1.5 border-emerald-600/30 text-emerald-700 dark:text-emerald-400"
              >
                <FileText className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>Abrir PDF Oficial</span>
              </Button>

              <Button 
                variant="outline"
                onClick={() => setEmissionSuccessData(null)}
                className="w-full sm:w-auto font-bold text-xs rounded-xl min-h-[44px] sm:min-h-0 sm:h-10 px-4"
              >
                Concluir
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Modal de Erro / Rejeição de Emissão */}
        <Dialog open={!!emissionErrorData} onOpenChange={() => setEmissionErrorData(null)}>
          <DialogContent className="sm:max-w-md bg-card border border-border rounded-t-3xl sm:rounded-3xl max-h-[92dvh] overflow-y-auto overscroll-contain p-4 sm:p-6 pb-[max(1.25rem,env(safe-area-inset-bottom,0px))] sm:pb-6 shadow-2xl">
            <DialogHeader className="text-center pb-2">
              <div className="w-12 h-12 rounded-2xl bg-rose-100 dark:bg-rose-950/60 text-rose-600 flex items-center justify-center mx-auto mb-2">
                <AlertCircle className="w-7 h-7" aria-hidden="true" />
              </div>
              <DialogTitle className="fiscal-heading-balance text-lg font-black text-foreground">Retorno do Validador</DialogTitle>
              <DialogDescription className="fiscal-text-pretty text-xs text-muted-foreground">
                Ocorreu uma rejeição ou inconsistência durante o envio da nota fiscal.
              </DialogDescription>
            </DialogHeader>

            <div className="p-4 rounded-2xl bg-rose-50/80 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 text-xs text-rose-900 dark:text-rose-200 space-y-1.5">
              <div className="font-bold">Detalhe da Rejeição:</div>
              <p className="font-mono text-xs sm:text-[11px] leading-relaxed fiscal-break-anywhere">
                {emissionErrorData?.error || emissionErrorData?.erros?.[0]?.Descricao || "Erro desconhecido na transmissão."}
              </p>
            </div>

            <DialogFooter className="pt-2">
              <Button 
                variant="outline"
                onClick={() => setEmissionErrorData(null)}
                className="w-full font-bold text-xs rounded-xl min-h-[44px] sm:h-10"
              >
                Voltar e Corrigir
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Modal de Resultado da Emissão em Lote (SEFIN + Entrega WhatsApp/E-mail por item) */}
        <Dialog open={batchModalOpen} onOpenChange={open => { if (!batchEmitting) setBatchModalOpen(open) }}>
          <DialogContent className="sm:max-w-2xl bg-card border border-border rounded-t-3xl sm:rounded-3xl max-h-[90dvh] overflow-y-auto overscroll-contain p-4 sm:p-6 shadow-2xl">
            <DialogHeader className="pb-2 border-b border-border">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-2xl bg-[#0F3D4C] text-[#E5C98B] flex items-center justify-center shrink-0 border border-[#C5A059]/40">
                  {batchEmitting ? <RefreshCw className="w-5 h-5 animate-spin" aria-hidden="true" /> : <Zap className="w-5 h-5" aria-hidden="true" />}
                </div>
                <div className="min-w-0">
                  <DialogTitle className="fiscal-heading-balance text-base sm:text-lg font-black text-foreground">
                    {batchEmitting ? "Emitindo Lote de NFS-e..." : "Resultado da Emissão em Massa"}
                  </DialogTitle>
                  <DialogDescription className="text-xs text-muted-foreground">
                    {batchEmitting
                      ? "Transmitindo notas à SEFIN Nacional e espaçando os envios de PDF no WhatsApp para evitar bloqueios."
                      : "Confira nota a nota a autorização SEFIN e exatamente quem recebeu o PDF no WhatsApp e E-mail."}
                  </DialogDescription>
                </div>
              </div>
            </DialogHeader>

            {batchEmitting && !batchResults ? (
              <div className="py-10 flex flex-col items-center justify-center gap-3 text-center">
                <RefreshCw className="w-8 h-8 animate-spin text-[#0F3D4C] dark:text-[#E5C98B]" aria-hidden="true" />
                <div className="text-sm font-bold text-foreground">Processando lote selecionado...</div>
                <p className="text-xs text-muted-foreground max-w-sm">
                  Aguarde sem fechar esta janela. Cada nota é autorizada na SEFIN e enviada aos destinatários liberados com intervalo seguro.
                </p>
              </div>
            ) : batchResults && (
              <div className="space-y-4 py-2">
                {/* Cards de Resumo */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <div className="p-2.5 rounded-2xl bg-emerald-500/10 border border-emerald-500/30">
                    <div className="text-[10px] font-bold uppercase text-emerald-700 dark:text-emerald-300">Autorizadas</div>
                    <div className="text-lg font-black text-emerald-700 dark:text-emerald-300">{batchResults.authorizedCount ?? 0}</div>
                  </div>
                  <div className="p-2.5 rounded-2xl bg-[#0F3D4C]/10 border border-[#0F3D4C]/30">
                    <div className="text-[10px] font-bold uppercase text-[#0F3D4C] dark:text-[#E5C98B]">WhatsApp OK</div>
                    <div className="text-lg font-black text-[#0F3D4C] dark:text-[#E5C98B]">
                      {batchResults.whatsappDeliveredCount ?? (Array.isArray(batchResults.results) ? batchResults.results.filter((x: any) => x.success && x.whatsappSent).length : 0)}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-2xl bg-amber-500/10 border border-amber-500/30">
                    <div className="text-[10px] font-bold uppercase text-amber-700 dark:text-amber-300">WA Pendente</div>
                    <div className="text-lg font-black text-amber-700 dark:text-amber-300">
                      {batchResults.whatsappPendingOrFailedCount ?? (Array.isArray(batchResults.results) ? batchResults.results.filter((x: any) => x.success && !x.alreadyEmitted && !x.whatsappSent).length : 0)}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-2xl bg-rose-500/10 border border-rose-500/30">
                    <div className="text-[10px] font-bold uppercase text-rose-700 dark:text-rose-300">Erros / Retry</div>
                    <div className="text-lg font-black text-rose-700 dark:text-rose-300">{batchResults.failedCount ?? batchResults.errorCount ?? 0}</div>
                  </div>
                </div>

                {/* Lista Linha a Linha */}
                <div className="space-y-2 max-h-[45dvh] overflow-y-auto pr-1">
                  {(Array.isArray(batchResults.results) ? batchResults.results : []).map((row: any, idx: number) => {
                    const invObj = row.invoice || row.data?.invoice || null
                    const numNfse = row.numeroNfse || invObj?.numeroNfse || row.data?.numeroNfse || null
                    const deliveries: any[] = Array.isArray(row.whatsappDeliveries) ? row.whatsappDeliveries : []
                    const sentDeliveries = deliveries.filter(d => d.sent)
                    const failedDeliveries = deliveries.filter(d => !d.sent)
                    return (
                      <div
                        key={row.reservationId || idx}
                        className={`p-3 rounded-2xl border text-xs space-y-1.5 ${
                          row.success
                            ? (row.whatsappSent ? "bg-card border-emerald-500/30" : "bg-amber-500/5 border-amber-500/35")
                            : "bg-rose-500/5 border-rose-500/35"
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                            <span className="font-black text-foreground">
                              {numNfse ? `NFS-e Nº ${numNfse}` : (row.reservationCode || `Reserva #${row.reservationId || idx + 1}`)}
                            </span>
                            {row.flatNumber && (
                              <Badge variant="outline" className="text-[10px] h-5 px-1.5">Flat {row.flatNumber}</Badge>
                            )}
                            {row.alreadyEmitted && (
                              <Badge variant="outline" className="text-[10px] h-5 px-1.5 border-[#0F3D4C]/40 text-[#0F3D4C] dark:text-[#E5C98B]">Já emitida antes</Badge>
                            )}
                            {row.retryQueued && (
                              <Badge variant="outline" className="text-[10px] h-5 px-1.5 border-amber-500/40 text-amber-700 bg-amber-500/10">⏳ Na fila SEFIN</Badge>
                            )}
                          </div>

                          <div className="flex items-center gap-1.5">
                            {row.success && invObj && (
                              <>
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={() => handleOpenWaDispatchModal(invObj)}
                                  className="h-7 px-2 text-[10.5px] font-bold rounded-lg gap-1 border-emerald-500/40 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/10"
                                >
                                  <MessageSquare className="w-3 h-3" aria-hidden="true" />
                                  <span>{row.whatsappSent ? "Reenviar WA" : "Enviar WA"}</span>
                                </Button>
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  onClick={() => window.open(`/api/nfse/pdf/${numNfse || invObj.id}`, "_blank")}
                                  className="h-7 px-2 text-[10.5px] font-bold rounded-lg gap-1"
                                >
                                  <FileText className="w-3 h-3" aria-hidden="true" />
                                  <span>PDF</span>
                                </Button>
                              </>
                            )}
                          </div>
                        </div>

                        <div className="text-[11px] text-muted-foreground flex flex-wrap gap-x-3 gap-y-0.5">
                          {row.tomadorNome && <span><strong>Tomador:</strong> {row.tomadorNome}</span>}
                          {row.guestName && row.guestName !== row.tomadorNome && <span><strong>Hóspede:</strong> {row.guestName}</span>}
                        </div>

                        {row.success ? (
                          <div className="flex flex-col gap-1 pt-0.5 text-[11px]">
                            {sentDeliveries.length > 0 ? (
                              <div className="text-emerald-700 dark:text-emerald-300 font-semibold">
                                ✓ WhatsApp enviado para: {sentDeliveries.map(d => `${d.name} (${formatSmartPhone(d.phone)})`).join(", ")}
                              </div>
                            ) : row.whatsappSent && row.whatsappPhone ? (
                              <div className="text-emerald-700 dark:text-emerald-300 font-semibold">
                                ✓ WhatsApp enviado para: {row.whatsappRecipientName || "Destinatário"} ({formatSmartPhone(row.whatsappPhone)})
                              </div>
                            ) : (
                              <div className="text-amber-700 dark:text-amber-300 font-semibold">
                                ⚠️ WhatsApp não enviado: {failedDeliveries[0]?.error || row.whatsappError || (row.alreadyEmitted ? "Nota já existia (clique em Enviar WA para reenviar)." : "Nenhum telefone elegível ou falha Z-API.")}
                              </div>
                            )}
                            {Array.isArray(row.emailsSent) && row.emailsSent.length > 0 && (
                              <div className="text-muted-foreground">
                                ✉️ E-mail enviado para: {row.emailsSent.join(", ")}
                              </div>
                            )}
                          </div>
                        ) : (
                          <div className="text-[11px] text-rose-700 dark:text-rose-300 font-semibold">
                            ❌ {row.error || "Falha na emissão da nota."}
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>
              </div>
            )}

            <DialogFooter className="pt-2 border-t border-border">
              <Button
                variant="outline"
                disabled={batchEmitting}
                onClick={() => setBatchModalOpen(false)}
                className="w-full sm:w-auto font-bold text-xs rounded-xl min-h-[42px] sm:h-9.5 border-[#0F3D4C]/30"
              >
                Fechar Resumo
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Modal Rápido de Envio / Reenvio Manual de NFS-e via WhatsApp */}
        <Dialog open={waModalOpen} onOpenChange={open => { if (!waModalSending) setWaModalOpen(open) }}>
          <DialogContent className="sm:max-w-lg bg-card border border-border rounded-t-3xl sm:rounded-3xl max-h-[90dvh] overflow-y-auto overscroll-contain p-4 sm:p-6 shadow-2xl">
            <DialogHeader className="pb-2 border-b border-border">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-2xl bg-[#0F3D4C] text-[#E5C98B] flex items-center justify-center shrink-0 border border-[#C5A059]/40">
                  <MessageSquare className="w-5 h-5" aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <DialogTitle className="fiscal-heading-balance text-base font-black text-foreground">
                    Enviar NFS-e Nº {waModalInvoice?.numeroNfse || waModalInvoice?.id} via WhatsApp
                  </DialogTitle>
                  <DialogDescription className="text-xs text-muted-foreground truncate">
                    {waModalInvoice?.tomadorNome || "Tomador"}
                    {waModalInvoice?.flatNumber ? ` • Flat ${waModalInvoice.flatNumber}` : ""}
                  </DialogDescription>
                </div>
              </div>
            </DialogHeader>

            {waModalLoading ? (
              <div className="py-8 flex flex-col items-center justify-center gap-2 text-xs text-muted-foreground">
                <RefreshCw className="w-6 h-6 animate-spin text-[#0F3D4C] dark:text-[#E5C98B]" aria-hidden="true" />
                <span>Carregando destinatários permitidos pela regra da empresa/reserva...</span>
              </div>
            ) : (
              <div className="space-y-3.5 py-2 text-xs">
                {waModalPlan?.isHiddenFromGuest && (
                  <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/40 text-amber-800 dark:text-amber-200 flex items-start gap-2">
                    <Lock className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" aria-hidden="true" />
                    <div className="leading-snug">
                      <strong>Sigilo Tarifário Ativo:</strong> o envio para o hóspede está bloqueado automaticamente. Somente Solicitante / Financeiro podem receber esta nota.
                    </div>
                  </div>
                )}

                <div className="space-y-1.5">
                  <Label className="text-[11px] font-bold text-[#0F3D4C] dark:text-[#E5C98B] uppercase tracking-wide">
                    Destinatários Encontrados
                  </Label>
                  {Array.isArray(waModalPlan?.candidates) && waModalPlan.candidates.length > 0 ? (
                    <div className="space-y-1.5">
                      {waModalPlan.candidates.map((cand: any) => {
                        const isChecked = !cand.blockedByPrivacy && waModalSelectedPhones.includes(cand.phone)
                        return (
                          <label
                            key={`${cand.role}-${cand.phone}`}
                            className={`flex items-center justify-between gap-2 p-2.5 rounded-xl border transition-colors ${
                              cand.blockedByPrivacy
                                ? "bg-muted/40 border-border opacity-60 cursor-not-allowed"
                                : isChecked
                                  ? "bg-[#0F3D4C]/10 border-[#0F3D4C]/40 cursor-pointer"
                                  : "bg-background border-border hover:border-[#0F3D4C]/30 cursor-pointer"
                            }`}
                          >
                            <div className="flex items-start gap-2.5 min-w-0">
                              <input
                                type="checkbox"
                                disabled={Boolean(cand.blockedByPrivacy)}
                                checked={isChecked}
                                onChange={e => {
                                  if (cand.blockedByPrivacy) return
                                  if (e.target.checked) {
                                    setWaModalSelectedPhones(prev => Array.from(new Set([...prev, cand.phone])))
                                  } else {
                                    setWaModalSelectedPhones(prev => prev.filter(p => p !== cand.phone))
                                  }
                                }}
                                className="mt-0.5 accent-[#0F3D4C]"
                              />
                              <div className="min-w-0">
                                <div className="font-bold text-foreground flex items-center gap-1.5 flex-wrap">
                                  <span>{cand.name}</span>
                                  <Badge variant="outline" className="text-[9.5px] h-4.5 px-1.5 border-[#C5A059]/45 text-[#0F3D4C] dark:text-[#E5C98B]">
                                    {cand.roleLabel || cand.role}
                                  </Badge>
                                </div>
                                <div className="font-mono text-[11px] text-muted-foreground">
                                  {formatSmartPhone(cand.phone)}
                                </div>
                                {cand.blockedByPrivacy && (
                                  <div className="text-[10.5px] font-semibold text-amber-700 dark:text-amber-300 mt-0.5">
                                    🔒 {cand.blockedReason || "Bloqueado por sigilo tarifário"}
                                  </div>
                                )}
                              </div>
                            </div>
                          </label>
                        )
                      })}
                    </div>
                  ) : (
                    <div className="p-3 rounded-xl bg-muted/40 border border-border text-muted-foreground text-[11px]">
                      Nenhum telefone vinculado automaticamente a esta nota. Informe um número abaixo para enviar.
                    </div>
                  )}
                </div>

                {/* Busca Rápida no CRM / WhatsApp + Telefone Adicional */}
                <div className="space-y-2 pt-2 border-t border-border">
                  <div className="space-y-1">
                    <Label className="text-[11px] font-bold text-[#0F3D4C] dark:text-[#E5C98B] flex items-center gap-1.5">
                      <Search className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Buscar Solicitante / Contato (CRM ou WhatsApp)</span>
                    </Label>
                    <Input
                      value={waModalContactQuery}
                      onChange={e => handleSearchWaModalContacts(e.target.value)}
                      placeholder="Digite o nome (ex: Marcella) ou telefone..."
                      className="h-9 text-xs rounded-xl"
                    />
                    {waModalContactHits.length > 0 && (
                      <div className="max-h-36 overflow-y-auto rounded-xl border border-[#0F3D4C]/25 bg-background divide-y divide-border">
                        {waModalContactHits.map(hit => (
                          <button
                            key={hit.phone}
                            type="button"
                            onClick={() => {
                              setWaModalCustomPhone(formatSmartPhone(hit.phone))
                              setWaModalCustomName(hit.name)
                              setWaModalContactQuery("")
                              setWaModalContactHits([])
                            }}
                            className="w-full text-left px-2.5 py-2 hover:bg-[#0F3D4C]/10 transition-colors flex items-center justify-between gap-2 cursor-pointer"
                          >
                            <div className="min-w-0">
                              <div className="font-bold text-foreground truncate">{hit.name}</div>
                              <div className="text-[10.5px] text-muted-foreground font-mono">
                                {formatSmartPhone(hit.phone)}
                                {hit.companyName ? ` • ${hit.companyName}` : ""}
                              </div>
                            </div>
                            <Badge variant="outline" className="text-[9.5px] shrink-0 border-[#C5A059]/45 text-[#0F3D4C] dark:text-[#E5C98B]">
                              {hit.sourceLabel}
                            </Badge>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="space-y-1">
                    <Label className="text-[11px] font-bold text-muted-foreground">
                      Ou informe o WhatsApp diretamente
                    </Label>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <Input
                        value={waModalCustomPhone}
                        onChange={e => setWaModalCustomPhone(e.target.value)}
                        placeholder="WhatsApp com DDD (ex: 22 99999-9999)"
                        className="h-9 text-xs rounded-xl font-mono"
                      />
                      <Input
                        value={waModalCustomName}
                        onChange={e => setWaModalCustomName(e.target.value)}
                        placeholder="Nome para saudação (ex: Marcella)"
                        className="h-9 text-xs rounded-xl"
                      />
                    </div>
                  </div>

                  {waModalCustomPhone.replace(/\D/g, "").length >= 10 && (
                    <label className="flex items-center gap-2 p-2 rounded-xl bg-[#0F3D4C]/5 border border-[#0F3D4C]/25 cursor-pointer text-[11px] font-semibold text-foreground">
                      <input
                        type="checkbox"
                        checked={waModalSaveAsRequester}
                        onChange={e => setWaModalSaveAsRequester(e.target.checked)}
                        className="accent-[#0F3D4C]"
                      />
                      <span>Salvar como Solicitante permanente desta Empresa / Reserva</span>
                    </label>
                  )}
                </div>
              </div>
            )}

            <DialogFooter className="flex flex-col sm:flex-row gap-2 pt-2 border-t border-border">
              <Button
                type="button"
                variant="outline"
                disabled={waModalSending}
                onClick={() => {
                  const invId = waModalInvoice?.numeroNfse || waModalInvoice?.id
                  const firstSelectedPhone = waModalSelectedPhones[0] || waModalCustomPhone.replace(/\D/g, "")
                  const matchedCand = (waModalPlan?.candidates || []).find((c: any) => c.phone === firstSelectedPhone)
                  const recName = matchedCand?.name || waModalCustomName.trim() || waModalInvoice?.tomadorNome || "Cliente"
                  const message = `Olá, ${recName}! Segue o PDF da sua Nota Fiscal de Hospedagem CorpFlats (NFS-e Nº ${waModalInvoice?.numeroNfse}): https://corpflats.com.br/api/nfse/pdf/${invId}`
                  const url = buildDirectWaWebUrl(firstSelectedPhone, message)
                  window.open(url, "_blank")
                }}
                className="w-full sm:w-auto font-bold text-xs rounded-xl min-h-[42px] sm:h-9.5 gap-1.5"
              >
                <ExternalLink className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>WhatsApp Web</span>
              </Button>
              <Button
                type="button"
                disabled={waModalSending || waModalLoading || (waModalSelectedPhones.length === 0 && waModalCustomPhone.replace(/\D/g, "").length < 10)}
                onClick={handleConfirmWaDispatch}
                className="w-full sm:flex-1 bg-[#0F3D4C] hover:bg-[#091E26] text-white border border-[#C5A059]/45 font-bold text-xs rounded-xl min-h-[42px] sm:h-9.5 gap-1.5"
              >
                {waModalSending ? <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" aria-hidden="true" /> : <Send className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
                <span>
                  {waModalSending
                    ? "Enviando PDF..."
                    : `Enviar PDF (${waModalSelectedPhones.length + (waModalCustomPhone.replace(/\D/g, "").length >= 10 ? 1 : 0)})`}
                </span>
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    </Shell>
  )
}
